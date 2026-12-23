/**
 * OPPE — ONGOING PROFESSIONAL PRACTICE EVALUATION per DPJP — /api/v1/sdm/oppe   (N2-18, migrasi 705)
 * Dasar: STARKES bab KPS (evaluasi praktik profesional berkelanjutan setiap tenaga medis sebagai dasar
 * rekredensial & penetapan ulang kewenangan klinis), Permenkes 755/2011 (Komite Medik: subkomite
 * kredensial & mutu profesi). Data otomatis dari RME (modules/mutu/luaran.service.js#metrikOppe).
 *
 *   GET  /oppe/indikator                       definisi + ambang (oppe.lihat/kelola)
 *   PUT  /oppe/indikator/:kode                 ubah ambang (oppe.kelola)
 *   GET  /oppe?status=&nakes_id=&pegawai_id=&page=   daftar (oppe.diri → hanya miliknya)
 *   GET  /oppe/:id                             detail indikator + status ambang + sejawat + kredensial/kewenangan
 *   POST /oppe { nakes_id, periode_dari, periode_sampai }      buat & hitung (oppe.kelola)
 *   POST /oppe/massal { periode_dari, periode_sampai }         semua dokter aktif yang punya aktivitas
 *   POST /oppe/:id/hitung-ulang                (DRAFT/REVIU)
 *   POST /oppe/:id/sejawat { aspek, catatan }  penilaian sejawat (oppe.nilai_sejawat; bukan dokter ybs.)
 *   POST /oppe/:id/reviu                       DRAFT → REVIU (diajukan ke rapat Komite Medik)
 *   POST /oppe/:id/final { rekomendasi, alasan_beda?, catatan_komite, tindak_lanjut? }   REVIU → FINAL
 *   POST /oppe/:id/batal { alasan }
 *
 * Rekomendasi otomatis: indikator KRITIS → FPPE (evaluasi terfokus); ≥ 2 PERHATIAN → PEMANTAUAN;
 * selain itu LANJUT (kewenangan klinis dilanjutkan). Komite Medik boleh berbeda dengan alasan tertulis.
 * REVIEW_KEWENANGAN = rekomendasi ke Direktur untuk meninjau surat penugasan/kewenangan klinis (sdm_kewenangan_klinis).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { metrikOppe, rekomendasiOtomatis, statusIndikator, tambahHari } from '../mutu/luaran.service.js';
import { NAMA_PEGAWAI_SQL } from './common.js';

export const oppeRouter = Router();
const LIHAT = requirePermission('oppe.lihat', 'oppe.kelola', 'oppe.diri', 'oppe.nilai_sejawat');
const KELOLA = requirePermission('oppe.kelola');

export const ASPEK_SEJAWAT = {
  PENGETAHUAN: 'Pengetahuan medis',
  KETERAMPILAN: 'Keterampilan klinis & prosedural',
  KOMUNIKASI: 'Komunikasi dengan pasien/keluarga',
  PROFESIONALISME: 'Profesionalisme & tanggung jawab',
  KERJA_SAMA: 'Kerja sama interprofesional',
  ETIKA: 'Etika & kepatuhan disiplin',
};
const MAKS_HARI = 400;
const json = (v) => (v == null ? null : typeof v === 'string' ? JSON.parse(v) : v);
const bolehKelola = (u) => hasPermission(u.izin, 'oppe.kelola');
const bolehLihatSemua = (u) => hasPermission(u.izin, 'oppe.kelola') || hasPermission(u.izin, 'oppe.lihat');

const skemaPeriode = (extra = {}) =>
  z
  .object({ periode_dari: zx.date(), periode_sampai: zx.date(), ...extra })
  .refine((b) => b.periode_sampai >= b.periode_dari, { path: ['periode_sampai'], message: 'Tanggal akhir sebelum tanggal awal' })
  .refine((b) => (new Date(b.periode_sampai) - new Date(b.periode_dari)) / 86_400_000 <= MAKS_HARI, { path: ['periode_dari'], message: `Rentang maksimal ${MAKS_HARI} hari` });
const periodeSchema = skemaPeriode();

async function indikatorAktif(conn) {
  return query('SELECT * FROM oppe_indikator WHERE aktif = 1 ORDER BY urutan, kode', [], conn);
}

/** Ringkasan penilaian sejawat (skor rata-rata tiap aspek & keseluruhan). */
async function ringkasSejawat(oppeId, conn) {
  const rows = await query('SELECT aspek, skor_rata FROM oppe_sejawat WHERE oppe_id = ?', [oppeId], conn);
  const perAspek = {};
  for (const k of Object.keys(ASPEK_SEJAWAT)) {
    const xs = rows.map((r) => Number(json(r.aspek)?.[k])).filter((x) => Number.isFinite(x));
    perAspek[k] = xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null;
  }
  const rata = rows.length ? Math.round((rows.reduce((a, r) => a + Number(r.skor_rata), 0) / rows.length) * 100) / 100 : null;
  return { jumlah: rows.length, rata, per_aspek: perAspek };
}

/** Gabungkan metrik + ambang → daftar indikator berstatus & rekomendasi otomatis. */
function nilaiIndikator(defs, metrik, sejawat) {
  const list = defs.map((d) => {
    const m = d.kode === 'SEJAWAT' ? { num: null, den: sejawat.jumlah, nilai: sejawat.rata } : (metrik?.[d.kode] ?? null);
    return {
      kode: d.kode, nama: d.nama, kelompok: d.kelompok, satuan: d.satuan, arah: d.arah,
      target: d.target == null ? null : Number(d.target), ambang_kritis: d.ambang_kritis == null ? null : Number(d.ambang_kritis), minimal_kasus: Number(d.minimal_kasus),
      definisi: d.definisi, num: m?.num ?? null, den: m?.den ?? null, nilai: m?.nilai ?? null, status: statusIndikator(d, m),
    };
  });
  return { indikator: list, rekomendasi: rekomendasiOtomatis(list.map((i) => i.status)) };
}

const SELECT = `SELECT o.*, ${NAMA_NAKES_SQL('n')} AS dokter_nama, n.spesialisasi, n.profesi, n.no_sip, n.sip_berlaku,
       ${NAMA_PEGAWAI_SQL('pg')} AS pegawai_nama, pg.pengguna_id AS pegawai_pengguna_id, uf.nama AS difinalkan_nama, ub.nama AS dibuat_nama,
       kk.no_surat AS kewenangan_no_surat, kk.berlaku_sampai AS kewenangan_berlaku_sampai, kk.status AS kewenangan_status,
       (SELECT COUNT(*) FROM oppe_sejawat s WHERE s.oppe_id = o.id) AS jumlah_sejawat
  FROM oppe_penilaian o JOIN nakes n ON n.id = o.nakes_id LEFT JOIN sdm_pegawai pg ON pg.id = o.pegawai_id
  LEFT JOIN pengguna uf ON uf.id = o.difinalkan_oleh LEFT JOIN pengguna ub ON ub.id = o.dibuat_oleh
  LEFT JOIN sdm_kewenangan_klinis kk ON kk.id = o.kewenangan_id`;

/** Dokter yang dinilai boleh melihat OPPE-nya sendiri (oppe.diri); pengelola/peninjau melihat semua. */
function assertBolehLihat(user, o) {
  if (bolehLihatSemua(user)) return;
  if (hasPermission(user.izin, 'oppe.nilai_sejawat') && o.status !== 'FINAL' && o.status !== 'BATAL') return;
  if (hasPermission(user.izin, 'oppe.diri') && user.nakesId && Number(user.nakesId) === Number(o.nakes_id)) return;
  throw Forbidden('Anda hanya dapat melihat OPPE Anda sendiri');
}

async function ambil(id, conn) {
  const o = await queryOne(`${SELECT} WHERE o.id = ?`, [id], conn);
  if (!o) throw NotFound('OPPE');
  o.data_otomatis = json(o.data_otomatis);
  o.jumlah_sejawat = Number(o.jumlah_sejawat);
  return o;
}

/** Kredensial (SIP/STR) & kewenangan klinis dari modul SDM untuk dokter ini. */
async function dataKredensial(o) {
  if (!o.pegawai_id) return { kredensial: [], kewenangan: [] };
  const [kred, kew] = await Promise.all([
    query(
      `SELECT jenis, nomor, DATE_FORMAT(berlaku_sampai, '%Y-%m-%d') AS berlaku_sampai, DATEDIFF(berlaku_sampai, CURDATE()) AS sisa_hari
         FROM sdm_kredensial WHERE pegawai_id = ? AND deleted_at IS NULL AND jenis IN ('STR','SIP','SERTIFIKAT_KOMPETENSI') ORDER BY jenis, berlaku_sampai DESC`,
      [o.pegawai_id],
    ),
    query(
      `SELECT id, no_surat, DATE_FORMAT(tanggal_mulai, '%Y-%m-%d') AS tanggal_mulai, DATE_FORMAT(berlaku_sampai, '%Y-%m-%d') AS berlaku_sampai, status, rincian
         FROM sdm_kewenangan_klinis WHERE pegawai_id = ? ORDER BY id DESC LIMIT 5`,
      [o.pegawai_id],
    ),
  ]);
  return { kredensial: kred, kewenangan: kew.map((k) => ({ ...k, rincian: json(k.rincian) ?? [] })) };
}

oppeRouter.get('/indikator', LIHAT, async (_req, res) => ok(res, await query('SELECT * FROM oppe_indikator ORDER BY urutan, kode')));

oppeRouter.put(
  '/indikator/:kode',
  KELOLA,
  validate({
    body: z.object({
      target: zx.optNum(z.number().min(0).max(100_000)),
      ambang_kritis: zx.optNum(z.number().min(0).max(100_000)),
      minimal_kasus: zx.num(z.number().int().min(0).max(10_000)),
      aktif: zx.bool(),
    }),
  }),
  async (req, res) => {
    const kode = String(req.params.kode).toUpperCase();
    const ind = await queryOne('SELECT * FROM oppe_indikator WHERE kode = ?', [kode]);
    if (!ind) throw NotFound('Indikator OPPE');
    const b = req.body;
    if (b.target != null && b.ambang_kritis != null) {
      if (ind.arah === 'NAIK' && b.ambang_kritis > b.target) throw BadRequest('Untuk indikator "makin tinggi makin baik", ambang kritis harus ≤ target');
      if (ind.arah === 'TURUN' && b.ambang_kritis < b.target) throw BadRequest('Untuk indikator "makin rendah makin baik", ambang kritis harus ≥ target');
    }
    if (ind.satuan === 'PERSEN' && ((b.target ?? 0) > 100 || (b.ambang_kritis ?? 0) > 100)) throw BadRequest('Nilai persen maksimal 100');
    if (ind.satuan === 'SKOR' && ((b.target ?? 0) > 5 || (b.ambang_kritis ?? 0) > 5)) throw BadRequest('Skor sejawat berskala 1–5');
    await query('UPDATE oppe_indikator SET target = ?, ambang_kritis = ?, minimal_kasus = ?, aktif = ?, updated_by = ? WHERE kode = ?', [
      b.target ?? null, b.ambang_kritis ?? null, b.minimal_kasus, b.aktif ? 1 : 0, req.user.id, kode,
    ]);
    await audit(req, { aksi: 'UPDATE', entitas: 'oppe_indikator', entitasId: kode, data: b });
    return ok(res, await queryOne('SELECT * FROM oppe_indikator WHERE kode = ?', [kode]));
  },
);

oppeRouter.get(
  '/',
  LIHAT,
  validate({
    query: z.object({
      status: z.enum(['DRAFT', 'REVIU', 'FINAL', 'BATAL']).optional(),
      nakes_id: z.coerce.number().int().positive().optional(),
      pegawai_id: z.coerce.number().int().positive().optional(),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    }),
  }),
  async (req, res) => {
    const q = req.validQuery;
    const where = ['1=1'];
    const params = [];
    if (!bolehLihatSemua(req.user)) {
      // Penilai sejawat: OPPE yang masih terbuka (bukan miliknya); dokter ybs.: miliknya sendiri.
      const bagian = [];
      if (hasPermission(req.user.izin, 'oppe.nilai_sejawat')) {
        bagian.push("(o.status IN ('DRAFT','REVIU') AND o.nakes_id <> ?)");
        params.push(Number(req.user.nakesId ?? 0));
      }
      if (hasPermission(req.user.izin, 'oppe.diri') && req.user.nakesId) {
        bagian.push('o.nakes_id = ?');
        params.push(Number(req.user.nakesId));
      }
      where.push(bagian.length ? `(${bagian.join(' OR ')})` : '0');
    }
    for (const [k, col] of [['status', 'o.status'], ['nakes_id', 'o.nakes_id'], ['pegawai_id', 'o.pegawai_id']]) {
      if (q[k] != null) {
        where.push(`${col} = ?`);
        params.push(q[k]);
      }
    }
    const w = `WHERE ${where.join(' AND ')}`;
    const [rows, total] = await Promise.all([
      query(`${SELECT} ${w} ORDER BY o.periode_sampai DESC, FIELD(o.status,'REVIU','DRAFT','FINAL','BATAL'), o.id DESC LIMIT ? OFFSET ?`, [...params, q.limit, (q.page - 1) * q.limit]),
      queryOne(`SELECT COUNT(*) AS n FROM oppe_penilaian o ${w}`, params),
    ]);
    return ok(
      res,
      rows.map(({ data_otomatis: _d, ...r }) => ({ ...r, jumlah_sejawat: Number(r.jumlah_sejawat) })),
      { page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)) },
    );
  },
);

oppeRouter.get('/:id', LIHAT, async (req, res) => {
  const o = await ambil(paramId(req));
  assertBolehLihat(req.user, o);
  const defs = o.status === 'FINAL' && o.data_otomatis?.ambang ? o.data_otomatis.ambang : await indikatorAktif();
  const sejawat = await ringkasSejawat(o.id);
  const { indikator, rekomendasi } = nilaiIndikator(defs, o.data_otomatis?.metrik, sejawat);
  // Identitas penilai sejawat hanya untuk Komite Medik (oppe.kelola); dokter ybs. melihat skor tanpa nama.
  const daftarSejawat = await query(
    `SELECT s.id, s.penilai_id, u.nama AS penilai_nama, s.aspek, s.skor_rata, s.catatan, s.created_at, s.updated_at
       FROM oppe_sejawat s JOIN pengguna u ON u.id = s.penilai_id WHERE s.oppe_id = ? ORDER BY s.id`,
    [o.id],
  );
  const kelola = bolehKelola(req.user);
  const riwayat = await query('SELECT id, no_oppe, periode_dari, periode_sampai, status, rekomendasi FROM oppe_penilaian WHERE nakes_id = ? AND id <> ? ORDER BY periode_sampai DESC LIMIT 10', [o.nakes_id, o.id]);
  return ok(res, {
    ...o,
    indikator,
    rekomendasi_auto_kini: rekomendasi,
    sejawat,
    sejawat_daftar: daftarSejawat.map((s) => ({
      ...s, aspek: json(s.aspek), penilai_nama: kelola || Number(s.penilai_id) === Number(req.user.id) ? s.penilai_nama : 'Sejawat', penilai_id: kelola || Number(s.penilai_id) === Number(req.user.id) ? s.penilai_id : null, milik_saya: Number(s.penilai_id) === Number(req.user.id),
    })),
    aspek_sejawat: ASPEK_SEJAWAT,
    ...(await dataKredensial(o)),
    riwayat,
  });
});

/** Hitung & simpan metrik otomatis + rekomendasi otomatis. */
async function hitung(o, conn) {
  const defs = await indikatorAktif(conn);
  const metrik = await metrikOppe(Number(o.nakes_id), { dari: String(o.periode_dari).slice(0, 10), sampaiEks: tambahHari(String(o.periode_sampai).slice(0, 10), 1) });
  const sejawat = await ringkasSejawat(o.id, conn);
  const { rekomendasi } = nilaiIndikator(defs, metrik, sejawat);
  await query('UPDATE oppe_penilaian SET data_otomatis = ?, dihitung_at = NOW(), rekomendasi_auto = ? WHERE id = ?', [JSON.stringify({ metrik }), rekomendasi, o.id], conn);
}

async function buat(req, nakesId, periode, conn) {
  const n = await queryOne("SELECT id, nama FROM nakes WHERE id = ? AND deleted_at IS NULL AND profesi LIKE 'DOKTER%'", [nakesId], conn);
  if (!n) throw BadRequest('Tenaga medis (dokter) tidak ditemukan');
  if (await queryOne('SELECT id FROM oppe_penilaian WHERE nakes_id = ? AND periode_dari = ? AND periode_sampai = ?', [nakesId, periode.periode_dari, periode.periode_sampai], conn)) {
    throw Conflict(`OPPE ${n.nama} untuk periode ini sudah ada`);
  }
  const pg = await queryOne('SELECT id FROM sdm_pegawai WHERE nakes_id = ? AND deleted_at IS NULL ORDER BY aktif DESC, id DESC LIMIT 1', [nakesId], conn);
  const kew = pg
    ? await queryOne(
        "SELECT id FROM sdm_kewenangan_klinis WHERE pegawai_id = ? AND status = 'DISETUJUI' AND tanggal_mulai <= ? ORDER BY (berlaku_sampai >= ?) DESC, berlaku_sampai DESC, id DESC LIMIT 1",
        [pg.id, periode.periode_sampai, periode.periode_sampai],
        conn,
      )
    : null;
  const no = await nextDailyNo(conn, 'OPPE');
  const r = await query(
    'INSERT INTO oppe_penilaian (no_oppe, nakes_id, pegawai_id, kewenangan_id, periode_dari, periode_sampai, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [no, nakesId, pg?.id ?? null, kew?.id ?? null, periode.periode_dari, periode.periode_sampai, req.user.id],
    conn,
  );
  const o = { id: r.insertId, nakes_id: nakesId, periode_dari: periode.periode_dari, periode_sampai: periode.periode_sampai };
  await hitung(o, conn);
  await audit(req, { aksi: 'CREATE', entitas: 'oppe_penilaian', entitasId: r.insertId, data: { no_oppe: no, nakes_id: nakesId, ...periode } }, conn);
  return r.insertId;
}

oppeRouter.post('/', KELOLA, validate({ body: skemaPeriode({ nakes_id: zx.id('Dokter wajib dipilih') }) }), async (req, res) => {
  const { nakes_id, periode_dari, periode_sampai } = req.body;
  const id = await transaction((conn) => buat(req, nakes_id, { periode_dari, periode_sampai }, conn));
  return created(res, await ambil(id));
});

oppeRouter.post('/massal', KELOLA, validate({ body: periodeSchema }), async (req, res) => {
  const p = req.body;
  const sampaiEks = tambahHari(p.periode_sampai, 1);
  // Dokter aktif yang punya aktivitas pada periode (DPJP kunjungan selesai atau operator operasi).
  const dokter = await query(
    `SELECT n.id FROM nakes n
      WHERE n.deleted_at IS NULL AND n.aktif = 1 AND n.profesi LIKE 'DOKTER%'
        AND (EXISTS (SELECT 1 FROM kunjungan k WHERE k.dokter_id = n.id AND k.status = 'SELESAI' AND k.waktu_selesai >= ? AND k.waktu_selesai < ?)
          OR EXISTS (SELECT 1 FROM jadwal_operasi jo WHERE jo.dokter_operator_id = n.id AND jo.status = 'SELESAI' AND jo.tanggal_operasi >= ? AND jo.tanggal_operasi < ?))
        AND NOT EXISTS (SELECT 1 FROM oppe_penilaian o WHERE o.nakes_id = n.id AND o.periode_dari = ? AND o.periode_sampai = ?)
      ORDER BY n.nama LIMIT 300`,
    [p.periode_dari, sampaiEks, p.periode_dari, sampaiEks, p.periode_dari, p.periode_sampai],
  );
  const dibuat = [];
  for (const d of dokter) {
    // Satu transaksi per dokter — galat satu dokter tidak membatalkan yang lain.
    try {
      dibuat.push(await transaction((conn) => buat(req, Number(d.id), p, conn)));
    } catch (e) {
      if (e?.status !== 409) throw e;
    }
  }
  return ok(res, { dibuat: dibuat.length, ids: dibuat });
});

oppeRouter.post('/:id/hitung-ulang', KELOLA, async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const o = await queryOne('SELECT * FROM oppe_penilaian WHERE id = ? FOR UPDATE', [id], conn);
    if (!o) throw NotFound('OPPE');
    if (!['DRAFT', 'REVIU'].includes(o.status)) throw Conflict('OPPE yang sudah final/batal tidak dapat dihitung ulang');
    await hitung(o, conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'oppe_penilaian', entitasId: id, data: { hitung_ulang: true } }, conn);
  });
  return ok(res, await ambil(id));
});

const skor = zx.num(z.number().int('Skor bulat 1–5').min(1, 'Skor 1–5').max(5, 'Skor 1–5'));
oppeRouter.post(
  '/:id/sejawat',
  requirePermission('oppe.nilai_sejawat', 'oppe.kelola'),
  validate({ body: z.object({ aspek: z.object(Object.fromEntries(Object.keys(ASPEK_SEJAWAT).map((k) => [k, skor]))), catatan: zx.optStr(1000) }) }),
  async (req, res) => {
    const id = paramId(req);
    await transaction(async (conn) => {
      const o = await queryOne('SELECT * FROM oppe_penilaian WHERE id = ? FOR UPDATE', [id], conn);
      if (!o) throw NotFound('OPPE');
      if (!['DRAFT', 'REVIU'].includes(o.status)) throw Conflict('Penilaian sejawat ditutup (OPPE sudah final/batal)');
      if (req.user.nakesId && Number(req.user.nakesId) === Number(o.nakes_id)) throw Forbidden('Tidak dapat menilai diri sendiri');
      const pg = o.pegawai_id ? await queryOne('SELECT pengguna_id FROM sdm_pegawai WHERE id = ?', [o.pegawai_id], conn) : null;
      if (pg?.pengguna_id && Number(pg.pengguna_id) === Number(req.user.id)) throw Forbidden('Tidak dapat menilai diri sendiri');
      const nilai = Object.values(req.body.aspek).map(Number);
      const rata = Math.round((nilai.reduce((a, b) => a + b, 0) / nilai.length) * 100) / 100;
      await query(
        `INSERT INTO oppe_sejawat (oppe_id, penilai_id, aspek, skor_rata, catatan) VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE aspek = VALUES(aspek), skor_rata = VALUES(skor_rata), catatan = VALUES(catatan)`,
        [id, req.user.id, JSON.stringify(req.body.aspek), rata, req.body.catatan ?? null],
        conn,
      );
      // Rekomendasi otomatis ikut memperhitungkan skor sejawat terbaru.
      const defs = await indikatorAktif(conn);
      const { rekomendasi } = nilaiIndikator(defs, json(o.data_otomatis)?.metrik, await ringkasSejawat(id, conn));
      await query('UPDATE oppe_penilaian SET rekomendasi_auto = ? WHERE id = ?', [rekomendasi, id], conn);
      await audit(req, { aksi: 'UPDATE', entitas: 'oppe_sejawat', entitasId: id, data: { skor_rata: rata } }, conn);
    });
    return ok(res, await ambil(id));
  },
);

oppeRouter.post('/:id/reviu', KELOLA, async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const o = await queryOne('SELECT status FROM oppe_penilaian WHERE id = ? FOR UPDATE', [id], conn);
    if (!o) throw NotFound('OPPE');
    if (o.status !== 'DRAFT') throw Conflict('Hanya OPPE draf yang dapat diajukan ke rapat Komite Medik');
    await query("UPDATE oppe_penilaian SET status = 'REVIU' WHERE id = ?", [id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'oppe_penilaian', entitasId: id, data: { status: 'REVIU' } }, conn);
  });
  return ok(res, await ambil(id));
});

oppeRouter.post(
  '/:id/final',
  KELOLA,
  validate({
    body: z.object({
      rekomendasi: z.enum(['LANJUT', 'PEMANTAUAN', 'FPPE', 'REVIEW_KEWENANGAN'], { error: 'Pilih rekomendasi' }),
      alasan_beda: zx.optStr(1000),
      catatan_komite: z.string({ error: 'Catatan Komite Medik wajib diisi' }).trim().min(10, 'Catatan minimal 10 karakter').max(10_000),
      tindak_lanjut: zx.optStr(1000),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    await transaction(async (conn) => {
      const o = await queryOne('SELECT * FROM oppe_penilaian WHERE id = ? FOR UPDATE', [id], conn);
      if (!o) throw NotFound('OPPE');
      if (o.status !== 'REVIU') throw Conflict('OPPE harus diajukan ke rapat Komite Medik (status REVIU) sebelum difinalkan');
      if (req.user.nakesId && Number(req.user.nakesId) === Number(o.nakes_id)) throw Forbidden('Tidak dapat memfinalkan OPPE diri sendiri');
      const defs = await indikatorAktif(conn);
      const data = json(o.data_otomatis) ?? {};
      const sejawat = await ringkasSejawat(id, conn);
      const { rekomendasi } = nilaiIndikator(defs, data.metrik, sejawat);
      if (b.rekomendasi !== rekomendasi && !(b.alasan_beda && b.alasan_beda.length >= 10)) {
        throw Object.assign(BadRequest(`Rekomendasi berbeda dari hasil ambang (${rekomendasi}) — isi alasan (min. 10 karakter)`), { details: { alasan_beda: 'Wajib diisi bila rekomendasi berbeda' } });
      }
      if (['FPPE', 'REVIEW_KEWENANGAN'].includes(b.rekomendasi) && !b.tindak_lanjut) {
        throw Object.assign(BadRequest('Isi tindak lanjut (rencana FPPE / peninjauan kewenangan)'), { details: { tindak_lanjut: 'Wajib diisi' } });
      }
      // Snapshot ambang yang dipakai saat final agar penilaian tidak berubah bila ambang diubah kemudian.
      await query(
        `UPDATE oppe_penilaian SET status = 'FINAL', rekomendasi = ?, rekomendasi_auto = ?, alasan_beda = ?, catatan_komite = ?, tindak_lanjut = ?,
                difinalkan_oleh = ?, difinalkan_at = NOW(), data_otomatis = ? WHERE id = ?`,
        [b.rekomendasi, rekomendasi, b.rekomendasi === rekomendasi ? null : b.alasan_beda, b.catatan_komite, b.tindak_lanjut ?? null, req.user.id,
          JSON.stringify({ ...data, ambang: defs, sejawat }), id],
        conn,
      );
      await audit(req, { aksi: 'UPDATE', entitas: 'oppe_penilaian', entitasId: id, data: { status: 'FINAL', rekomendasi: b.rekomendasi, otomatis: rekomendasi } }, conn);
    });
    return ok(res, await ambil(id));
  },
);

oppeRouter.post('/:id/batal', KELOLA, validate({ body: z.object({ alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(5, 'Alasan minimal 5 karakter').max(500) }) }), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    const o = await queryOne('SELECT status FROM oppe_penilaian WHERE id = ? FOR UPDATE', [id], conn);
    if (!o) throw NotFound('OPPE');
    if (['FINAL', 'BATAL'].includes(o.status)) throw Conflict(`OPPE berstatus ${o.status} tidak dapat dibatalkan`);
    await query("UPDATE oppe_penilaian SET status = 'BATAL', catatan_komite = ? WHERE id = ?", [`Dibatalkan: ${req.body.alasan}`, id], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'oppe_penilaian', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } }, conn);
  });
  return ok(res, await ambil(id));
});
