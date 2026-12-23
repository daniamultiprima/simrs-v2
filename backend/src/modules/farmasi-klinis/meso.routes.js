/**
 * MESO — PELAPORAN EFEK SAMPING OBAT (P2-07) — /api/v1/farmasi-klinis/meso
 *
 * Isian mengikuti "Formulir Pelaporan Efek Samping Obat" BPOM (formulir kuning) yang juga dipakai
 * portal e-MESO (https://e-meso.pom.go.id). e-MESO tidak menyediakan API publik untuk RS → laporan
 * dicetak / disalin ke portal, lalu nomor referensi e-MESO dicatat (status DILAPORKAN).
 *
 *   GET    /?status=&q=&dari=&sampai=&page=     daftar
 *   GET    /naranjo                              daftar pertanyaan Naranjo
 *   GET    /:id                                  detail (untuk form & cetak)
 *   POST   /                                     buat (DRAF) — meso.lapor
 *   PATCH  /:id                                  ubah selama DRAF — meso.lapor
 *   POST   /:id/final                            finalisasi (+ opsi catat sebagai alergi pasien) — meso.kelola
 *   POST   /:id/dilaporkan                       { bpom_referensi } — meso.kelola
 *   POST   /:id/batal                            { alasan } — meso.kelola / pelapor (DRAF)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { nextDailyNo } from '../../core/numbering.js';
import { maskPribadi } from '../../core/mask.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { formatDate } from '../../utils/date.js';
import { tambahAlergi } from '../alergi/alergi.service.js';
import { NARANJO, skorNaranjo } from './farmasi-klinis.rules.js';

export const mesoRouter = Router();
const LIHAT = ['meso.lihat', 'meso.lapor', 'meso.kelola'];
const KESUDAHAN = ['SEMBUH', 'SEMBUH_GEJALA_SISA', 'BELUM_SEMBUH', 'MENINGGAL', 'TIDAK_TAHU'];
const enumOpt = (list) => z.preprocess((v) => (v === '' ? null : v), z.enum(list).nullable().optional());

const obatSchema = z.object({
  barang_id: zx.optId(),
  nama: zx.str(200, 'Nama obat wajib diisi'),
  bentuk: zx.optStr(40),
  dicurigai: zx.bool().default(false),
  rute: zx.optStr(30),
  dosis: zx.optStr(60),
  frekuensi: zx.optStr(60),
  tanggal_mula: zx.optDate(),
  tanggal_akhir: zx.optDate(),
  indikasi: zx.optStr(150),
  no_batch: zx.optStr(40),
});

const dasar = {
  kunjungan_id: zx.optId(),
  emar_id: zx.optId(),
  berat_badan_kg: zx.optNum(z.number().min(0.3, 'Berat badan minimal 0,3 kg').max(400, 'Berat badan maksimal 400 kg')),
  hamil: enumOpt(['TIDAK', 'YA', 'TIDAK_TAHU']),
  penyakit_utama: zx.optStr(255),
  kondisi_lain: z.object({
    gangguan_ginjal: zx.bool().optional(),
    gangguan_hati: zx.bool().optional(),
    alergi: zx.bool().optional(),
    kondisi_medis_lain: zx.bool().optional(),
    lainnya: zx.optStr(255),
  }).nullable().optional(),
  kesudahan_penyakit: enumOpt(KESUDAHAN),
  manifestasi: zx.str(1000, 'Manifestasi ESO wajib diisi'),
  tanggal_mula: zx.dateLalu('Tanggal mula ESO wajib diisi'),
  tanggal_akhir: zx.optDate(),
  serius: zx.bool().default(false),
  kriteria_serius: z.array(z.enum(['KEMATIAN', 'MENGANCAM_JIWA', 'RAWAT_INAP', 'CACAT', 'KELAINAN_KONGENITAL', 'LAINNYA'])).max(6).nullable().optional(),
  kesudahan_eso: enumOpt(KESUDAHAN),
  riwayat_eso: zx.optStr(500),
  obat: z.array(obatSchema).min(1, 'Minimal satu obat').max(20),
  keterangan_tambahan: zx.optStr(1000),
  data_lab: zx.optStr(1000),
  naranjo: z.array(z.preprocess((v) => (v === '' ? null : v), z.enum(['YA', 'TIDAK', 'TIDAK_TAHU']).nullable())).length(10, 'Isi 10 jawaban Naranjo').nullable().optional(),
};
const buatSchema = z.object({ pasien_id: zx.id('Pasien wajib dipilih'), ...dasar });
// PATCH parsial: `serius` TANPA default — .partial() tetap menerapkan .default(false) pada kunci yang tidak
// dikirim (Zod 4), sehingga mengubah kolom lain diam-diam menurunkan laporan "serius" menjadi tidak serius.
const ubahSchema = z.object({ ...dasar, serius: zx.bool().optional() }).partial();

function cekLogika(d) {
  const err = {};
  if (d.obat && !d.obat.some((o) => o.dicurigai)) err.obat = 'Tandai minimal satu obat yang dicurigai';
  if (d.tanggal_akhir && d.tanggal_mula && d.tanggal_akhir < d.tanggal_mula) err.tanggal_akhir = 'Tanggal akhir sebelum tanggal mula';
  // Per obat: tanggal akhir pemberian tidak boleh sebelum tanggal mula (dulu lolos tanpa pesan) — QA3.
  const obatSalah = (Array.isArray(d.obat) ? d.obat : []).findIndex((o) => o.tanggal_akhir && o.tanggal_mula && o.tanggal_akhir < o.tanggal_mula);
  if (obatSalah >= 0) err[`obat.${obatSalah}.tanggal_akhir`] = `Obat ${d.obat[obatSalah].nama}: tanggal akhir pemberian sebelum tanggal mula`;
  if (d.serius && !(d.kriteria_serius?.length)) err.kriteria_serius = 'Pilih kriteria ESO serius';
  if (Object.keys(err).length) throw ValidationError(err);
}

const SELECT = `
  SELECT m.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.suku, p.pekerjaan, k.no_registrasi,
         u.nama AS pelapor_nama, n.profesi AS pelapor_profesi_nakes
    FROM meso_laporan m
    JOIN pasien p ON p.id = m.pasien_id
    LEFT JOIN kunjungan k ON k.id = m.kunjungan_id
    LEFT JOIN pengguna u ON u.id = m.pelapor_id
    LEFT JOIN nakes n ON n.id = u.nakes_id`;

function kolomData(d) {
  const out = { ...d };
  if (d.naranjo !== undefined) {
    const s = d.naranjo ? skorNaranjo(d.naranjo) : null;
    out.naranjo = d.naranjo ? JSON.stringify(d.naranjo) : null;
    out.naranjo_skor = s?.skor ?? null;
    out.naranjo_kategori = s?.kategori ?? null;
  }
  for (const k of ['kondisi_lain', 'kriteria_serius', 'obat']) if (d[k] !== undefined) out[k] = d[k] == null ? null : JSON.stringify(d[k]);
  if (d.serius !== undefined) out.serius = d.serius ? 1 : 0;
  return out;
}

mesoRouter.get('/naranjo', requirePermission(...LIHAT), (_req, res) => ok(res, NARANJO.map(([teks, ya, tidak], i) => ({ no: i + 1, teks, ya, tidak }))));

mesoRouter.get('/', requirePermission(...LIHAT), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 'm.tanggal_mula' }, defaultSort: 'm.created_at', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (['DRAF', 'FINAL', 'DILAPORKAN', 'BATAL'].includes(String(req.query.status))) {
    where.push('m.status = ?');
    params.push(String(req.query.status));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dari))) {
    where.push('m.tanggal_mula >= ?');
    params.push(String(req.query.dari));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.query.sampai))) {
    where.push('m.tanggal_mula <= ?');
    params.push(String(req.query.sampai));
  }
  if (paging.search) {
    where.push('(m.no_laporan LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ? OR m.manifestasi LIKE ?)');
    params.push(...Array(4).fill(likeParam(paging.search)));
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const [rows, total] = await Promise.all([
    query(`${SELECT} ${whereSql} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS n FROM meso_laporan m JOIN pasien p ON p.id = m.pasien_id ${whereSql}`, params),
  ]);
  return ok(res, maskPribadi(rows, req.user), pageMeta(paging, total.n));
});

/** Kunjungan & pemberian obat (eMAR) yang dirujuk laporan harus milik pasien laporan (POST & PATCH). */
async function cekRujukan(req, d, pasienId) {
  if (d.kunjungan_id) {
    const k = await kunjunganAkses(req, d.kunjungan_id, 'BACA');
    if (Number(k.pasien_id) !== Number(pasienId)) throw ValidationError({ kunjungan_id: 'Kunjungan bukan milik pasien ini' });
  }
  if (d.emar_id) {
    const e = await queryOne('SELECT e.id, k.pasien_id FROM emar e JOIN kunjungan k ON k.id = e.kunjungan_id WHERE e.id = ?', [d.emar_id]);
    if (!e || Number(e.pasien_id) !== Number(pasienId)) throw ValidationError({ emar_id: 'Data pemberian obat tidak sesuai pasien' });
  }
}

async function ambil(req, id, aksi = 'BACA') {
  const row = await queryOne(`${SELECT} WHERE m.id = ?`, [id]);
  if (!row) throw NotFound('Laporan MESO');
  await assertAksesPasien(req.user, row.pasien_id, { req, aksi, sumber: 'Laporan MESO' });
  return row;
}

mesoRouter.get('/:id', requirePermission(...LIHAT), async (req, res) => ok(res, await ambil(req, paramId(req))));

mesoRouter.post('/', requirePermission('meso.lapor'), validate({ body: buatSchema }), async (req, res) => {
  const d = req.body;
  cekLogika(d);
  await assertAksesPasien(req.user, d.pasien_id, { req, aksi: 'TULIS', sumber: 'Laporan MESO' });
  await cekRujukan(req, d, d.pasien_id);
  const id = await transaction(async (conn) => {
    const no = await nextDailyNo(conn, 'MESO');
    const v = kolomData(d);
    const n = await queryOne('SELECT n.profesi FROM pengguna u LEFT JOIN nakes n ON n.id = u.nakes_id WHERE u.id = ?', [req.user.id], conn);
    const cols = Object.keys(v).filter((c) => v[c] !== undefined);
    const r = await query(
      `INSERT INTO meso_laporan (no_laporan, ${cols.join(', ')}, pelapor_id, pelapor_profesi) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?)`,
      [no, ...cols.map((c) => v[c]), req.user.id, n?.profesi ?? null],
      conn,
    );
    return r.insertId;
  });
  await audit(req, { aksi: 'CREATE', entitas: 'meso_laporan', entitasId: id, data: { pasien_id: d.pasien_id, manifestasi: d.manifestasi } });
  return created(res, await ambil(req, id));
});

mesoRouter.patch('/:id', requirePermission('meso.lapor'), validate({ body: ubahSchema }), async (req, res) => {
  const id = paramId(req);
  const lama = await ambil(req, id, 'TULIS');
  if (lama.status !== 'DRAF') throw Conflict('Laporan yang sudah final tidak dapat diubah');
  if (Number(lama.pelapor_id) !== Number(req.user.id) && !hasPermission(req.user.izin, 'meso.kelola')) throw Forbidden('Hanya pelapor atau pengelola MESO yang dapat mengubah draf');
  const d = Object.fromEntries(Object.entries(req.body).filter(([, v]) => v !== undefined));
  cekLogika({ ...lama, obat: lama.obat, ...d, serius: d.serius ?? Boolean(lama.serius), kriteria_serius: d.kriteria_serius ?? lama.kriteria_serius });
  await cekRujukan(req, d, lama.pasien_id);
  const v = kolomData(d);
  const cols = Object.keys(v);
  if (cols.length) await query(`UPDATE meso_laporan SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...cols.map((c) => v[c]), id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'meso_laporan', entitasId: id, data: d });
  return ok(res, await ambil(req, id));
});

mesoRouter.post(
  '/:id/final',
  requirePermission('meso.kelola'),
  validate({
    body: z.object({
      catat_alergi: zx.bool().default(false),
      keparahan: enumOpt(['RINGAN', 'SEDANG', 'BERAT']),
      kritikalitas: enumOpt(['RENDAH', 'TINGGI', 'TIDAK_DAPAT_DINILAI']),
    }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const lama = await ambil(req, id, 'TULIS');
    if (lama.status !== 'DRAF') throw Conflict(`Laporan berstatus ${lama.status}`);
    if (!lama.naranjo) throw ValidationError({ naranjo: 'Lengkapi penilaian kausalitas Naranjo sebelum finalisasi' });
    const alergiIds = await transaction(async (conn) => {
      const ids = [];
      if (req.body.catat_alergi) {
        const obat = (typeof lama.obat === 'string' ? JSON.parse(lama.obat) : lama.obat) ?? [];
        for (const o of obat.filter((x) => x.dicurigai)) {
          const ada = await queryOne(
            "SELECT id FROM pasien_alergi WHERE pasien_id = ? AND status_verifikasi NOT IN ('SALAH_INPUT','DISANGKAL') AND (LOWER(nama_zat) = LOWER(?) OR (? IS NOT NULL AND barang_id = ?))",
            [lama.pasien_id, o.nama, o.barang_id ?? null, o.barang_id ?? null],
            conn,
          );
          if (ada) continue;
          ids.push(await tambahAlergi(conn, lama.pasien_id, {
            kategori: 'OBAT', nama_zat: o.barang_id ? undefined : o.nama, barang_id: o.barang_id ?? undefined, reaksi: String(lama.manifestasi).slice(0, 255),
            keparahan: req.body.keparahan ?? null, kritikalitas: req.body.kritikalitas ?? null, sumber: 'MESO',
            catatan: `Dari laporan MESO ${lama.no_laporan} (Naranjo: ${lama.naranjo_kategori ?? '-'})`, kunjungan_id: lama.kunjungan_id ?? undefined,
            status_verifikasi: hasPermission(req.user.izin, 'alergi.verifikasi') ? 'TERKONFIRMASI' : 'BELUM_TERKONFIRMASI',
          }, { userId: req.user.id, bolehVerifikasi: hasPermission(req.user.izin, 'alergi.verifikasi') }));
        }
      }
      await query("UPDATE meso_laporan SET status = 'FINAL', tanggal_lapor = ?, alergi_id = COALESCE(?, alergi_id) WHERE id = ?", [formatDate(), ids[0] ?? null, id], conn);
      return ids;
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'meso_laporan', entitasId: id, data: { status: 'FINAL', alergi_ids: alergiIds } });
    return ok(res, { ...(await ambil(req, id)), alergi_dibuat: alergiIds.length });
  },
);

mesoRouter.post(
  '/:id/dilaporkan',
  requirePermission('meso.kelola'),
  validate({ body: z.object({ bpom_referensi: zx.str(60, 'Nomor/ID laporan e-MESO wajib diisi') }) }),
  async (req, res) => {
    const id = paramId(req);
    const lama = await ambil(req, id, 'TULIS');
    if (!['FINAL', 'DILAPORKAN'].includes(lama.status)) throw Conflict('Finalkan laporan sebelum ditandai terkirim ke e-MESO');
    await query("UPDATE meso_laporan SET status = 'DILAPORKAN', bpom_referensi = ?, dilaporkan_at = NOW(), dilaporkan_oleh = ? WHERE id = ?", [req.body.bpom_referensi, req.user.id, id]);
    await audit(req, { aksi: 'UPDATE', entitas: 'meso_laporan', entitasId: id, data: { status: 'DILAPORKAN', bpom_referensi: req.body.bpom_referensi } });
    return ok(res, await ambil(req, id));
  },
);

mesoRouter.post('/:id/batal', requirePermission('meso.lapor', 'meso.kelola'), validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') }) }), async (req, res) => {
  const id = paramId(req);
  const lama = await ambil(req, id, 'TULIS');
  if (lama.status === 'BATAL' || lama.status === 'DILAPORKAN') throw Conflict(`Laporan berstatus ${lama.status}`);
  const pengelola = hasPermission(req.user.izin, 'meso.kelola');
  if (!pengelola && (lama.status !== 'DRAF' || Number(lama.pelapor_id) !== Number(req.user.id))) throw Forbidden('Hanya pengelola MESO yang dapat membatalkan laporan final');
  await query("UPDATE meso_laporan SET status = 'BATAL', alasan_batal = ? WHERE id = ?", [req.body.alasan, id]);
  await audit(req, { aksi: 'UPDATE', entitas: 'meso_laporan', entitasId: id, data: { status: 'BATAL', alasan: req.body.alasan } });
  return ok(res, await ambil(req, id));
});
