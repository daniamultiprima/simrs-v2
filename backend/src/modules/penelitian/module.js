/**
 * REGISTRASI PENELITIAN & AKSES DATA RM UNTUK PENELITIAN — /api/v1/penelitian   (N2-23, migrasi 708)
 * Dasar: Permenkes 6/2026 Ps. 33 (izin pimpinan tertinggi RS; persetujuan etik bila melibatkan pasien/
 * spesimen), Ps. 34 (kerahasiaan data, registrasi penelitian pada sistem informasi terintegrasi SIKN,
 * hasil dilaporkan ke pimpinan RS); UU 27/2022 PDP (minimisasi, pseudonimisasi, jejak akses).
 *
 *   GET   /variabel                         daftar variabel dataset yang dapat dimohonkan
 *   GET   /pengguna-options?q=              cari akun peneliti (penelitian.ajukan/kelola)
 *   GET   /?status=&q=&page=                registrasi (penelitian.lihat/kelola/setujui; pengaju melihat miliknya)
 *   GET   /:id                              detail + ringkas jejak akses + ukuran populasi
 *   POST  /                                 ajukan (penelitian.ajukan)
 *   PATCH /:id                              ubah pengajuan (DIAJUKAN/DITOLAK; pengaju / penelitian.kelola)
 *   POST  /:id/putuskan { setuju, izin_direktur_no?, izin_direktur_tanggal?, catatan }  (penelitian.setujui; ≠ pengaju)
 *   PUT   /:id/etik { etik_komisi, etik_no, etik_tanggal, etik_berlaku_sampai, registrasi_eksternal? }  perpanjangan etik
 *   POST  /:id/status { status: SELESAI|DIHENTIKAN, alasan }
 *   GET   /:id/data?page=                   PRATINJAU dataset tersamar (penelitian.akses_data + terdaftar di pengguna_akses)
 *   GET   /:id/data/ekspor                  CSV dataset tersamar (dicatat)
 *   GET   /:id/akses-log                    jejak akses dataset (penelitian.kelola/setujui)
 *
 * Akses dataset hanya bila: status DISETUJUI, hari ini dalam masa penelitian, persetujuan etik masih
 * berlaku (bila disyaratkan), dan pengguna tercantum di `pengguna_akses`. Setiap akses tercatat di
 * penelitian_akses_log + jejak audit.
 */
import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { nextDailyNo } from '../../core/numbering.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { toCsv } from '../laporan/laporan.routes.js';
import { formatDate } from '../../utils/date.js';
import { VARIABEL, bangunDataset, hitungPopulasi } from './dataset.js';

const router = Router();
router.use(requireAuth);
const LIHAT = requirePermission('penelitian.lihat', 'penelitian.ajukan', 'penelitian.setujui', 'penelitian.kelola', 'penelitian.akses_data');
const json = (v) => (v == null ? null : typeof v === 'string' ? JSON.parse(v) : v);
const lihatSemua = (u) => ['penelitian.lihat', 'penelitian.setujui', 'penelitian.kelola'].some((k) => hasPermission(u.izin, k));
/** Persetujuan etik wajib kecuali penelitian KUALITATIF tanpa akses data RM (Ps. 33 ayat 3: melibatkan pasien/spesimen). */
const etikWajib = (p) => p.jenis !== 'KUALITATIF' || (json(p.variabel) ?? []).length > 0;

const lingkupSchema = z
  .object({
    periode_dari: zx.date(),
    periode_sampai: zx.date(),
    jenis_kunjungan: z.array(z.enum(['RJ', 'IGD', 'RI'])).max(3).default([]),
    icd10_awalan: z.array(z.string().trim().toUpperCase().regex(/^[A-Z][0-9A-Z.]{0,6}$/, 'Awalan ICD-10 tidak valid')).max(30).default([]),
    unit_ids: z.array(zx.id()).max(50).default([]),
  })
  .refine((l) => l.periode_sampai >= l.periode_dari, { path: ['periode_sampai'], message: 'Periode data tidak valid' });

const ajuSchema = z
  .object({
    judul: zx.str(300),
    jenis: z.enum(['OBSERVASIONAL', 'RETROSPEKTIF_RM', 'UJI_KLINIS', 'INTERVENSI', 'KUALITATIF', 'LAINNYA'], { error: 'Pilih jenis penelitian' }),
    ringkasan: z.string({ error: 'Ringkasan wajib diisi' }).trim().min(30, 'Ringkasan minimal 30 karakter').max(10_000),
    peneliti_utama: zx.str(150),
    institusi: zx.str(150),
    kategori_peneliti: z.enum(['STAF_RS', 'PENDIDIK', 'PESERTA_DIDIK', 'EKSTERNAL'], { error: 'Pilih kategori peneliti' }),
    anggota: zx.optStr(1000),
    sponsor: zx.optStr(150),
    pengguna_akses: z.array(zx.id()).max(20).default([]),
    etik_komisi: zx.optStr(150),
    etik_no: zx.optStr(80),
    etik_tanggal: zx.optDate(),
    etik_berlaku_sampai: zx.optDate(),
    registrasi_eksternal: zx.optStr(80),
    tanggal_mulai: zx.date(),
    tanggal_selesai: zx.date(),
    lingkup_data: lingkupSchema,
    variabel: z.array(z.enum(Object.keys(VARIABEL))).max(Object.keys(VARIABEL).length).default([]),
  })
  .refine((b) => b.tanggal_selesai >= b.tanggal_mulai, { path: ['tanggal_selesai'], message: 'Tanggal selesai sebelum tanggal mulai' })
  .refine((b) => !b.variabel.length || b.pengguna_akses.length, { path: ['pengguna_akses'], message: 'Tentukan akun peneliti yang akan mengakses data' })
  .refine((b) => !b.etik_berlaku_sampai || !b.etik_tanggal || b.etik_berlaku_sampai >= b.etik_tanggal, { path: ['etik_berlaku_sampai'], message: 'Masa berlaku etik sebelum tanggal terbit' });

const SELECT = `SELECT p.*, ua.nama AS diajukan_nama, ud.nama AS diputuskan_nama,
       (SELECT COUNT(*) FROM penelitian_akses_log l WHERE l.penelitian_id = p.id) AS jumlah_akses,
       (SELECT MAX(l.created_at) FROM penelitian_akses_log l WHERE l.penelitian_id = p.id) AS akses_terakhir
  FROM penelitian p LEFT JOIN pengguna ua ON ua.id = p.diajukan_oleh LEFT JOIN pengguna ud ON ud.id = p.diputuskan_oleh`;

function bentuk(p, user) {
  const { salt: _s, ...r } = p;
  const hariIni = formatDate();
  const akses = json(p.pengguna_akses) ?? [];
  return {
    ...r,
    pengguna_akses: akses,
    lingkup_data: json(p.lingkup_data),
    variabel: json(p.variabel) ?? [],
    jumlah_akses: Number(p.jumlah_akses ?? 0),
    etik_wajib: etikWajib(p),
    etik_kedaluwarsa: Boolean(p.etik_berlaku_sampai && String(p.etik_berlaku_sampai).slice(0, 10) < hariIni),
    boleh_akses_data: user ? alasanTolakAkses(p, user) === null : undefined,
    alasan_tidak_bisa_akses: user ? alasanTolakAkses(p, user) : undefined,
  };
}

/** null = boleh mengakses dataset; selain itu alasan penolakan. */
function alasanTolakAkses(p, user) {
  const hariIni = formatDate();
  if (!hasPermission(user.izin, 'penelitian.akses_data')) return 'Akun tidak memiliki izin akses data penelitian';
  if (!(json(p.pengguna_akses) ?? []).map(Number).includes(Number(user.id))) return 'Akun Anda tidak terdaftar sebagai peneliti yang berhak mengakses data penelitian ini';
  if (p.status !== 'DISETUJUI') return `Penelitian berstatus ${p.status}`;
  if (hariIni < String(p.tanggal_mulai).slice(0, 10) || hariIni > String(p.tanggal_selesai).slice(0, 10)) return 'Di luar masa penelitian yang disetujui';
  if (etikWajib(p) && (!p.etik_berlaku_sampai || String(p.etik_berlaku_sampai).slice(0, 10) < hariIni)) return 'Persetujuan etik sudah tidak berlaku — perpanjang persetujuan etik';
  if (!(json(p.variabel) ?? []).length) return 'Tidak ada variabel data RM yang disetujui';
  return null;
}

async function ambil(id, conn) {
  const p = await queryOne(`${SELECT} WHERE p.id = ?`, [id], conn);
  if (!p) throw NotFound('Penelitian');
  return p;
}

function assertBolehLihat(user, p) {
  if (lihatSemua(user)) return;
  if (Number(p.diajukan_oleh) === Number(user.id)) return;
  if ((json(p.pengguna_akses) ?? []).map(Number).includes(Number(user.id))) return;
  throw Forbidden('Anda tidak terkait dengan penelitian ini');
}

async function cekPengguna(ids, conn) {
  if (!ids.length) return;
  const r = await queryOne('SELECT COUNT(*) AS n FROM pengguna WHERE id IN (?) AND deleted_at IS NULL AND aktif = 1', [ids], conn);
  if (Number(r.n) !== new Set(ids).size) throw ValidationError({ pengguna_akses: 'Sebagian akun peneliti tidak ditemukan/nonaktif' });
}

router.get('/variabel', LIHAT, (_req, res) => ok(res, Object.entries(VARIABEL).map(([kode, label]) => ({ kode, label }))));

router.get(
  '/',
  LIHAT,
  validate({ query: z.object({ status: z.enum(['DIAJUKAN', 'DISETUJUI', 'DITOLAK', 'DIHENTIKAN', 'SELESAI']).optional(), q: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) }) }),
  async (req, res) => {
    const q = req.validQuery;
    const where = ['1=1'];
    const params = [];
    if (!lihatSemua(req.user)) {
      where.push('(p.diajukan_oleh = ? OR JSON_CONTAINS(p.pengguna_akses, ?))');
      params.push(req.user.id, JSON.stringify(Number(req.user.id)));
    }
    if (q.status) {
      where.push('p.status = ?');
      params.push(q.status);
    }
    if (q.q) {
      where.push('(p.judul LIKE ? OR p.no_registrasi LIKE ? OR p.peneliti_utama LIKE ?)');
      params.push(likeParam(q.q), likeParam(q.q), likeParam(q.q));
    }
    const w = `WHERE ${where.join(' AND ')}`;
    const [rows, total] = await Promise.all([
      query(`${SELECT} ${w} ORDER BY FIELD(p.status,'DIAJUKAN','DISETUJUI','DITOLAK','SELESAI','DIHENTIKAN'), p.created_at DESC LIMIT ? OFFSET ?`, [...params, q.limit, (q.page - 1) * q.limit]),
      queryOne(`SELECT COUNT(*) AS n FROM penelitian p ${w}`, params),
    ]);
    return ok(res, rows.map((r) => bentuk(r, req.user)), { page: q.page, limit: q.limit, total: Number(total.n), totalPages: Math.max(1, Math.ceil(Number(total.n) / q.limit)) });
  },
);

/** Pencarian akun peneliti (id, nama, username saja) untuk isian `pengguna_akses`. */
router.get('/pengguna-options', requirePermission('penelitian.ajukan', 'penelitian.kelola'), async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  return ok(res, await query("SELECT id AS value, CONCAT(nama, ' (', username, ')') AS label FROM pengguna WHERE deleted_at IS NULL AND aktif = 1 AND (nama LIKE ? OR username LIKE ?) ORDER BY nama LIMIT 20", [likeParam(q), likeParam(q)]));
});

router.get('/:id', LIHAT, async (req, res) => {
  const p = await ambil(paramId(req));
  assertBolehLihat(req.user, p);
  const lingkup = json(p.lingkup_data);
  const pengguna = (json(p.pengguna_akses) ?? []).length ? await query('SELECT id, nama, username FROM pengguna WHERE id IN (?)', [json(p.pengguna_akses)]) : [];
  return ok(res, { ...bentuk(p, req.user), pengguna_akses_detail: pengguna, populasi: (json(p.variabel) ?? []).length ? await hitungPopulasi(lingkup) : 0 });
});

router.post('/', requirePermission('penelitian.ajukan', 'penelitian.kelola'), validate({ body: ajuSchema }), async (req, res) => {
  const b = req.body;
  const id = await transaction(async (conn) => {
    await cekPengguna(b.pengguna_akses, conn);
    const no = await nextDailyNo(conn, 'PNL');
    const r = await query(
      `INSERT INTO penelitian (no_registrasi, judul, jenis, ringkasan, peneliti_utama, institusi, kategori_peneliti, anggota, sponsor, pengguna_akses,
                               etik_komisi, etik_no, etik_tanggal, etik_berlaku_sampai, registrasi_eksternal, tanggal_mulai, tanggal_selesai, lingkup_data, variabel, salt, diajukan_oleh)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.judul, b.jenis, b.ringkasan, b.peneliti_utama, b.institusi, b.kategori_peneliti, b.anggota ?? null, b.sponsor ?? null, JSON.stringify([...new Set(b.pengguna_akses)]),
        b.etik_komisi ?? null, b.etik_no ?? null, b.etik_tanggal ?? null, b.etik_berlaku_sampai ?? null, b.registrasi_eksternal ?? null, b.tanggal_mulai, b.tanggal_selesai,
        JSON.stringify(b.lingkup_data), JSON.stringify([...new Set(b.variabel)]), crypto.randomBytes(16).toString('hex'), req.user.id],
      conn,
    );
    await audit(req, { aksi: 'CREATE', entitas: 'penelitian', entitasId: r.insertId, data: { no_registrasi: no, judul: b.judul, variabel: b.variabel } }, conn);
    return r.insertId;
  });
  return created(res, bentuk(await ambil(id), req.user));
});

router.patch('/:id', requirePermission('penelitian.ajukan', 'penelitian.kelola'), validate({ body: ajuSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const p = await queryOne('SELECT * FROM penelitian WHERE id = ? FOR UPDATE', [id], conn);
    if (!p) throw NotFound('Penelitian');
    if (!['DIAJUKAN', 'DITOLAK'].includes(p.status)) throw Conflict('Penelitian yang sudah disetujui/selesai tidak dapat diubah — ajukan amandemen sebagai registrasi baru');
    if (Number(p.diajukan_oleh) !== Number(req.user.id) && !hasPermission(req.user.izin, 'penelitian.kelola')) throw Forbidden('Hanya pengaju atau pengelola penelitian yang dapat mengubah');
    await cekPengguna(b.pengguna_akses, conn);
    await query(
      `UPDATE penelitian SET judul = ?, jenis = ?, ringkasan = ?, peneliti_utama = ?, institusi = ?, kategori_peneliti = ?, anggota = ?, sponsor = ?, pengguna_akses = ?,
              etik_komisi = ?, etik_no = ?, etik_tanggal = ?, etik_berlaku_sampai = ?, registrasi_eksternal = ?, tanggal_mulai = ?, tanggal_selesai = ?, lingkup_data = ?, variabel = ?,
              status = 'DIAJUKAN', diputuskan_oleh = NULL, diputuskan_at = NULL WHERE id = ?`,
      [b.judul, b.jenis, b.ringkasan, b.peneliti_utama, b.institusi, b.kategori_peneliti, b.anggota ?? null, b.sponsor ?? null, JSON.stringify([...new Set(b.pengguna_akses)]),
        b.etik_komisi ?? null, b.etik_no ?? null, b.etik_tanggal ?? null, b.etik_berlaku_sampai ?? null, b.registrasi_eksternal ?? null, b.tanggal_mulai, b.tanggal_selesai,
        JSON.stringify(b.lingkup_data), JSON.stringify([...new Set(b.variabel)]), id],
      conn,
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'penelitian', entitasId: id, data: { judul: b.judul, variabel: b.variabel, diajukan_ulang: p.status === 'DITOLAK' } }, conn);
  });
  return ok(res, bentuk(await ambil(id), req.user));
});

router.post(
  '/:id/putuskan',
  requirePermission('penelitian.setujui'),
  validate({
    body: z
      .object({ setuju: zx.bool(), izin_direktur_no: zx.optStr(80), izin_direktur_tanggal: zx.optDate(), catatan: zx.optStr(1000) })
      .refine((b) => !b.setuju || (b.izin_direktur_no && b.izin_direktur_tanggal), { path: ['izin_direktur_no'], message: 'Nomor & tanggal izin Direktur wajib diisi saat menyetujui (Ps. 33 ayat 2)' })
      .refine((b) => b.setuju || (b.catatan && b.catatan.length >= 5), { path: ['catatan'], message: 'Isi alasan penolakan (min. 5 karakter)' }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    await transaction(async (conn) => {
      const p = await queryOne('SELECT * FROM penelitian WHERE id = ? FOR UPDATE', [id], conn);
      if (!p) throw NotFound('Penelitian');
      if (p.status !== 'DIAJUKAN') throw Conflict(`Penelitian berstatus ${p.status} — tidak menunggu keputusan`);
      if (Number(p.diajukan_oleh) === Number(req.user.id) || (json(p.pengguna_akses) ?? []).map(Number).includes(Number(req.user.id))) {
        throw Forbidden('Pengaju/peneliti tidak dapat memutuskan penelitiannya sendiri (pemisahan tugas)');
      }
      if (b.setuju && etikWajib(p)) {
        if (!p.etik_no || !p.etik_berlaku_sampai) throw BadRequest('Penelitian yang melibatkan pasien/data RM wajib memiliki persetujuan etik (nomor & masa berlaku) — Ps. 33 ayat 3');
        if (String(p.etik_berlaku_sampai).slice(0, 10) < formatDate()) throw BadRequest('Persetujuan etik sudah kedaluwarsa');
      }
      await query('UPDATE penelitian SET status = ?, izin_direktur_no = ?, izin_direktur_tanggal = ?, diputuskan_oleh = ?, diputuskan_at = NOW(), catatan_keputusan = ? WHERE id = ?', [
        b.setuju ? 'DISETUJUI' : 'DITOLAK', b.setuju ? b.izin_direktur_no : null, b.setuju ? b.izin_direktur_tanggal : null, req.user.id, b.catatan ?? null, id,
      ], conn);
      await audit(req, { aksi: 'UPDATE', entitas: 'penelitian', entitasId: id, data: { keputusan: b.setuju ? 'DISETUJUI' : 'DITOLAK', izin: b.izin_direktur_no ?? null } }, conn);
    });
    return ok(res, bentuk(await ambil(id), req.user));
  },
);

router.put(
  '/:id/etik',
  requirePermission('penelitian.kelola'),
  validate({
    body: z
      .object({ etik_komisi: zx.str(150), etik_no: zx.str(80), etik_tanggal: zx.date(), etik_berlaku_sampai: zx.date(), registrasi_eksternal: zx.optStr(80) })
      .refine((b) => b.etik_berlaku_sampai >= b.etik_tanggal, { path: ['etik_berlaku_sampai'], message: 'Masa berlaku sebelum tanggal terbit' }),
  }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    const p = await ambil(id);
    if (['DITOLAK', 'SELESAI', 'DIHENTIKAN'].includes(p.status)) throw Conflict(`Penelitian berstatus ${p.status}`);
    await query('UPDATE penelitian SET etik_komisi = ?, etik_no = ?, etik_tanggal = ?, etik_berlaku_sampai = ?, registrasi_eksternal = COALESCE(?, registrasi_eksternal) WHERE id = ?', [
      b.etik_komisi, b.etik_no, b.etik_tanggal, b.etik_berlaku_sampai, b.registrasi_eksternal ?? null, id,
    ]);
    await audit(req, { aksi: 'UPDATE', entitas: 'penelitian', entitasId: id, data: { etik: b } });
    return ok(res, bentuk(await ambil(id), req.user));
  },
);

router.post(
  '/:id/status',
  requirePermission('penelitian.kelola', 'penelitian.setujui'),
  validate({ body: z.object({ status: z.enum(['SELESAI', 'DIHENTIKAN']), alasan: z.string({ error: 'Alasan/keterangan wajib' }).trim().min(5, 'Minimal 5 karakter').max(1000) }) }),
  async (req, res) => {
    const id = paramId(req);
    await transaction(async (conn) => {
      const p = await queryOne('SELECT status FROM penelitian WHERE id = ? FOR UPDATE', [id], conn);
      if (!p) throw NotFound('Penelitian');
      if (p.status !== 'DISETUJUI') throw Conflict('Hanya penelitian yang sedang berjalan (disetujui) yang dapat diselesaikan/dihentikan');
      await query("UPDATE penelitian SET status = ?, catatan_keputusan = CONCAT_WS(' · ', catatan_keputusan, ?) WHERE id = ?", [req.body.status, `${req.body.status}: ${req.body.alasan}`, id], conn);
      await audit(req, { aksi: 'UPDATE', entitas: 'penelitian', entitasId: id, data: req.body }, conn);
    });
    return ok(res, bentuk(await ambil(id), req.user));
  },
);

async function aksesDataset(req, aksi, opt) {
  const p = await ambil(paramId(req));
  const alasan = alasanTolakAkses(p, req.user);
  if (alasan) throw Forbidden(alasan);
  const ds = await bangunDataset({ salt: p.salt, lingkup_data: json(p.lingkup_data), variabel: json(p.variabel) ?? [] }, opt);
  await query('INSERT INTO penelitian_akses_log (penelitian_id, pengguna_id, aksi, jumlah_baris, variabel, ip) VALUES (?, ?, ?, ?, ?, ?)', [
    p.id, req.user.id, aksi, ds.rows.length, JSON.stringify(json(p.variabel) ?? []), req.ip ?? null,
  ]);
  await audit(req, { aksi: aksi === 'EKSPOR' ? 'EXPORT' : 'READ', entitas: 'penelitian_dataset', entitasId: p.id, data: { baris: ds.rows.length, offset: opt.offset ?? 0 } });
  return { p, ds };
}

router.get('/:id/data', requirePermission('penelitian.akses_data'), validate({ query: z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50) }) }), async (req, res) => {
  const q = req.validQuery;
  const { ds } = await aksesDataset(req, 'PRATINJAU', { limit: q.limit, offset: (q.page - 1) * q.limit });
  return ok(res, { columns: ds.columns, rows: ds.rows }, { page: q.page, limit: q.limit, total: ds.total, totalPages: Math.max(1, Math.ceil(ds.total / q.limit)) });
});

const MAKS_EKSPOR = 50_000;
router.get('/:id/data/ekspor', requirePermission('penelitian.akses_data'), async (req, res) => {
  const { p, ds } = await aksesDataset(req, 'EKSPOR', { limit: MAKS_EKSPOR, offset: 0 });
  if (ds.total > MAKS_EKSPOR) res.setHeader('X-Terpotong', `${MAKS_EKSPOR}/${ds.total}`);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${p.no_registrasi}-dataset-${formatDate()}.csv"`);
  return res.send(toCsv({ columns: ds.columns, rows: ds.rows }));
});

router.get('/:id/akses-log', requirePermission('penelitian.kelola', 'penelitian.setujui'), async (req, res) => {
  const p = await ambil(paramId(req));
  return ok(res, await query('SELECT l.*, u.nama AS pengguna_nama FROM penelitian_akses_log l JOIN pengguna u ON u.id = l.pengguna_id WHERE l.penelitian_id = ? ORDER BY l.id DESC LIMIT 500', [p.id]));
});

export default { prefix: '/penelitian', router };
