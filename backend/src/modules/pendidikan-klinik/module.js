/**
 * PENDIDIKAN KLINIK — REKAM KEGIATAN PESERTA DIDIK & PENDIDIKAN KLINIK — /api/v1/pendidikan   (N2-23, migrasi 708)
 * Dasar: Permenkes 6/2026 Ps. 30 — peserta didik memberi pelayanan sesuai kompetensi & kewenangan
 * kurikulum di bawah SUPERVISI pendidik klinis; pelayanan peserta didik dicatat dalam rekam kegiatan peserta
 * didik, supervisi dicatat dalam rekam kegiatan peserta didik & rekam kegiatan pendidikan klinik (digital).
 *
 *   /institusi                         institusi pendidikan (CRUD, pendidikan.kelola)
 *   GET /pengguna-options · GET /peserta-options   pencarian akun / peserta aktif
 *   GET/POST /peserta · GET/PATCH /peserta/:id · GET /saya          peserta didik (akun peserta → /saya)
 *   GET/POST /rotasi · PATCH /rotasi/:id · POST /rotasi/:id/selesai   rotasi/stase + supervisor
 *   GET/POST /logbook · PATCH/DELETE /logbook/:id                    logbook kasus/tindakan (peserta sendiri)
 *   POST /logbook/:id/verifikasi { setuju, catatan }                 verifikasi oleh SUPERVISOR rotasi
 *   GET/POST /kegiatan · DELETE /kegiatan/:id                        rekam kegiatan pendidikan klinik
 *   GET /rekap?peserta_id=                                           capaian kasus/tindakan terverifikasi vs target
 *
 * Izin: pendidikan.lihat · pendidikan.kelola (bagian diklat/komkordik) · pendidikan.logbook (peserta didik) ·
 * pendidikan.verifikasi (pendidik klinis/supervisor). Logbook tidak menyalin identitas pasien; tautan ke
 * kunjungan (opsional) diperiksa lewat aturan akses RME & tercatat di log akses RM.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { createCrudRouter, zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { NAMA_NAKES_SQL } from '../master/master.routes.js';
import { kunjunganAkses } from '../klinis-common/akses.js';
import { formatDate } from '../../utils/date.js';

const router = Router();
router.use(requireAuth);
const SEMUA = ['pendidikan.lihat', 'pendidikan.kelola', 'pendidikan.logbook', 'pendidikan.verifikasi'];
const LIHAT_APA_SAJA = requirePermission(...SEMUA);
const KELOLA = requirePermission('pendidikan.kelola');
const lihatSemua = (u) => hasPermission(u.izin, 'pendidikan.lihat') || hasPermission(u.izin, 'pendidikan.kelola');
const json = (v) => (v == null ? null : typeof v === 'string' ? JSON.parse(v) : v);
const paging = (q) => ({ limit: q.limit, offset: (q.page - 1) * q.limit });
const meta = (q, total) => ({ page: q.page, limit: q.limit, total: Number(total), totalPages: Math.max(1, Math.ceil(Number(total) / q.limit)) });
const PAGE = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(30) };

// ---- Institusi ---------------------------------------------------------------------------
router.use(
  '/institusi',
  createCrudRouter({
    table: 'didik_institusi',
    label: 'Institusi pendidikan',
    softDelete: false,
    permission: 'pendidikan.kelola',
    lihat: SEMUA,
    schema: z.object({
      nama: zx.str(150),
      jenis: z.enum(['KEDOKTERAN', 'KEDOKTERAN_GIGI', 'KEPERAWATAN', 'KEBIDANAN', 'FARMASI', 'KESEHATAN_LAIN'], { error: 'Pilih jenis institusi' }),
      no_perjanjian: zx.optStr(80),
      perjanjian_berlaku_sampai: zx.optDate(),
      aktif: zx.bool().default(true),
    }),
    searchable: ['t.nama', 't.no_perjanjian'],
    defaultSort: 't.nama ASC',
    filters: { jenis: 't.jenis', aktif: 't.aktif' },
    beforeSave: async (data, { id }) => {
      if (data.nama && (await queryOne('SELECT id FROM didik_institusi WHERE nama = ? AND (? IS NULL OR id <> ?)', [data.nama, id ?? null, id ?? null]))) throw Conflict('Nama institusi sudah terdaftar');
      return data;
    },
    beforeDelete: async (id) => {
      if (await queryOne('SELECT id FROM didik_peserta WHERE institusi_id = ? LIMIT 1', [id])) throw Conflict('Institusi masih memiliki peserta didik — nonaktifkan saja');
    },
  }),
);

// ---- Peserta -----------------------------------------------------------------------------
const pesertaSchema = z
  .object({
    nama: zx.str(150),
    no_induk: zx.str(40, 'NIM / nomor induk wajib diisi'),
    institusi_id: zx.id('Institusi wajib dipilih'),
    jenjang: z.enum(['PPDS', 'PPDGS', 'DOKTER_MUDA', 'DOKTER_GIGI_MUDA', 'NERS', 'BIDAN', 'APOTEKER', 'LAINNYA'], { error: 'Pilih jenjang' }),
    program: zx.str(150, 'Program pendidikan wajib diisi'),
    pengguna_id: zx.optId(),
    tanggal_mulai: zx.date(),
    tanggal_selesai: zx.date(),
    status: z.enum(['AKTIF', 'SELESAI', 'BERHENTI']).default('AKTIF'),
    catatan: zx.optStr(500),
  })
  .refine((b) => b.tanggal_selesai >= b.tanggal_mulai, { path: ['tanggal_selesai'], message: 'Tanggal selesai sebelum tanggal mulai' });

const SELECT_PESERTA = `SELECT ps.*, i.nama AS institusi_nama, u.username AS pengguna_username,
       (SELECT COUNT(*) FROM didik_rotasi r WHERE r.peserta_id = ps.id AND r.status = 'BERJALAN') AS rotasi_berjalan,
       (SELECT COUNT(*) FROM didik_logbook l WHERE l.peserta_id = ps.id AND l.status = 'MENUNGGU') AS logbook_menunggu
  FROM didik_peserta ps JOIN didik_institusi i ON i.id = ps.institusi_id LEFT JOIN pengguna u ON u.id = ps.pengguna_id`;

/** Peserta milik akun ini (atau null). */
const pesertaSaya = (user) => queryOne('SELECT * FROM didik_peserta WHERE pengguna_id = ?', [user.id]);

/** Pengguna boleh melihat data peserta: pengelola/peninjau, peserta itu sendiri, atau supervisor salah satu rotasinya. */
async function assertLihatPeserta(user, pesertaId) {
  if (lihatSemua(user)) return;
  const p = await queryOne('SELECT pengguna_id FROM didik_peserta WHERE id = ?', [pesertaId]);
  if (!p) throw NotFound('Peserta didik');
  if (Number(p.pengguna_id) === Number(user.id)) return;
  if (user.nakesId && (await queryOne('SELECT id FROM didik_rotasi WHERE peserta_id = ? AND supervisor_nakes_id = ? LIMIT 1', [pesertaId, user.nakesId]))) return;
  throw Forbidden('Anda bukan pengelola, peserta, atau supervisor peserta didik ini');
}

async function cekPeserta(b, id = null, conn) {
  if (!(await queryOne('SELECT id FROM didik_institusi WHERE id = ? AND aktif = 1', [b.institusi_id], conn))) throw BadRequest('Institusi tidak ditemukan/nonaktif');
  if (await queryOne('SELECT id FROM didik_peserta WHERE institusi_id = ? AND no_induk = ? AND (? IS NULL OR id <> ?)', [b.institusi_id, b.no_induk, id, id], conn)) throw Conflict('NIM sudah terdaftar pada institusi ini');
  if (b.pengguna_id) {
    if (!(await queryOne('SELECT id FROM pengguna WHERE id = ? AND deleted_at IS NULL', [b.pengguna_id], conn))) throw BadRequest('Akun pengguna tidak ditemukan');
    if (await queryOne('SELECT id FROM didik_peserta WHERE pengguna_id = ? AND (? IS NULL OR id <> ?)', [b.pengguna_id, id, id], conn)) throw Conflict('Akun ini sudah tertaut ke peserta didik lain');
  }
}

/** Pencarian akun untuk ditautkan ke peserta didik (id, nama, username saja). */
router.get('/pengguna-options', KELOLA, async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  return ok(res, await query("SELECT id AS value, CONCAT(nama, ' (', username, ')') AS label FROM pengguna WHERE deleted_at IS NULL AND aktif = 1 AND (nama LIKE ? OR username LIKE ?) ORDER BY nama LIMIT 20", [likeParam(q), likeParam(q)]));
});

/** Opsi peserta aktif (untuk rotasi & kegiatan). */
router.get('/peserta-options', requirePermission('pendidikan.kelola', 'pendidikan.verifikasi'), async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 60);
  return ok(res, await query("SELECT ps.id AS value, CONCAT(ps.nama, ' — ', ps.program) AS label FROM didik_peserta ps WHERE ps.status = 'AKTIF' AND (ps.nama LIKE ? OR ps.no_induk LIKE ?) ORDER BY ps.nama LIMIT 30", [likeParam(q), likeParam(q)]));
});

router.get('/saya', LIHAT_APA_SAJA, async (req, res) => {
  const p = await pesertaSaya(req.user);
  if (!p) return ok(res, null);
  return ok(res, await queryOne(`${SELECT_PESERTA} WHERE ps.id = ?`, [p.id]));
});

router.get('/peserta', LIHAT_APA_SAJA, validate({ query: z.object({ status: z.enum(['AKTIF', 'SELESAI', 'BERHENTI']).optional(), institusi_id: z.coerce.number().int().positive().optional(), q: z.string().trim().max(100).optional(), ...PAGE }) }), async (req, res) => {
  const q = req.validQuery;
  const where = ['1=1'];
  const params = [];
  if (!lihatSemua(req.user)) {
    // Supervisor: peserta yang pernah/sedang ia supervisi; peserta: dirinya sendiri.
    where.push('(ps.pengguna_id = ? OR EXISTS (SELECT 1 FROM didik_rotasi r WHERE r.peserta_id = ps.id AND r.supervisor_nakes_id = ?))');
    params.push(req.user.id, Number(req.user.nakesId ?? 0));
  }
  for (const [k, col] of [['status', 'ps.status'], ['institusi_id', 'ps.institusi_id']]) {
    if (q[k] != null) {
      where.push(`${col} = ?`);
      params.push(q[k]);
    }
  }
  if (q.q) {
    where.push('(ps.nama LIKE ? OR ps.no_induk LIKE ? OR ps.program LIKE ?)');
    params.push(likeParam(q.q), likeParam(q.q), likeParam(q.q));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const { limit, offset } = paging(q);
  const [rows, total] = await Promise.all([
    query(`${SELECT_PESERTA} ${w} ORDER BY FIELD(ps.status,'AKTIF','SELESAI','BERHENTI'), ps.nama LIMIT ? OFFSET ?`, [...params, limit, offset]),
    queryOne(`SELECT COUNT(*) AS n FROM didik_peserta ps ${w}`, params),
  ]);
  return ok(res, rows.map((r) => ({ ...r, rotasi_berjalan: Number(r.rotasi_berjalan), logbook_menunggu: Number(r.logbook_menunggu) })), meta(q, total.n));
});

router.get('/peserta/:id', LIHAT_APA_SAJA, async (req, res) => {
  const id = paramId(req);
  await assertLihatPeserta(req.user, id);
  const p = await queryOne(`${SELECT_PESERTA} WHERE ps.id = ?`, [id]);
  if (!p) throw NotFound('Peserta didik');
  return ok(res, { ...p, rekap: await rekapPeserta(id) });
});

router.post('/peserta', KELOLA, validate({ body: pesertaSchema }), async (req, res) => {
  const b = req.body;
  const id = await transaction(async (conn) => {
    await cekPeserta(b, null, conn);
    const r = await query(
      'INSERT INTO didik_peserta (nama, no_induk, institusi_id, jenjang, program, pengguna_id, tanggal_mulai, tanggal_selesai, status, catatan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [b.nama, b.no_induk, b.institusi_id, b.jenjang, b.program, b.pengguna_id ?? null, b.tanggal_mulai, b.tanggal_selesai, b.status, b.catatan ?? null],
      conn,
    );
    await audit(req, { aksi: 'CREATE', entitas: 'didik_peserta', entitasId: r.insertId, data: b }, conn);
    return r.insertId;
  });
  return created(res, await queryOne(`${SELECT_PESERTA} WHERE ps.id = ?`, [id]));
});

router.patch('/peserta/:id', KELOLA, validate({ body: pesertaSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    if (!(await queryOne('SELECT id FROM didik_peserta WHERE id = ? FOR UPDATE', [id], conn))) throw NotFound('Peserta didik');
    await cekPeserta(b, id, conn);
    await query(
      'UPDATE didik_peserta SET nama = ?, no_induk = ?, institusi_id = ?, jenjang = ?, program = ?, pengguna_id = ?, tanggal_mulai = ?, tanggal_selesai = ?, status = ?, catatan = ? WHERE id = ?',
      [b.nama, b.no_induk, b.institusi_id, b.jenjang, b.program, b.pengguna_id ?? null, b.tanggal_mulai, b.tanggal_selesai, b.status, b.catatan ?? null, id],
      conn,
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'didik_peserta', entitasId: id, data: b }, conn);
  });
  return ok(res, await queryOne(`${SELECT_PESERTA} WHERE ps.id = ?`, [id]));
});

// ---- Rotasi ------------------------------------------------------------------------------
const rotasiSchema = z
  .object({
    peserta_id: zx.id('Peserta wajib dipilih'),
    unit_id: zx.id('Unit wajib dipilih'),
    stase: zx.str(150, 'Nama stase wajib diisi'),
    supervisor_nakes_id: zx.id('Supervisor (pendidik klinis) wajib dipilih'),
    tanggal_mulai: zx.date(),
    tanggal_selesai: zx.date(),
    target_kasus: zx.numOr(0, z.number().int().min(0).max(5000)),
    target_tindakan: zx.numOr(0, z.number().int().min(0).max(5000)),
  })
  .refine((b) => b.tanggal_selesai >= b.tanggal_mulai, { path: ['tanggal_selesai'], message: 'Tanggal selesai sebelum tanggal mulai' });

const SELECT_ROTASI = `SELECT r.*, ps.nama AS peserta_nama, ps.program, u.nama AS unit_nama, ${NAMA_NAKES_SQL('n')} AS supervisor_nama,
       (SELECT COUNT(*) FROM didik_logbook l WHERE l.rotasi_id = r.id AND l.jenis = 'KASUS' AND l.status = 'DIVERIFIKASI') AS kasus_terverifikasi,
       (SELECT COUNT(*) FROM didik_logbook l WHERE l.rotasi_id = r.id AND l.jenis = 'TINDAKAN' AND l.status = 'DIVERIFIKASI') AS tindakan_terverifikasi,
       (SELECT COUNT(*) FROM didik_logbook l WHERE l.rotasi_id = r.id AND l.status = 'MENUNGGU') AS menunggu_verifikasi
  FROM didik_rotasi r JOIN didik_peserta ps ON ps.id = r.peserta_id JOIN unit u ON u.id = r.unit_id JOIN nakes n ON n.id = r.supervisor_nakes_id`;
const angkaRotasi = (r) => ({ ...r, kasus_terverifikasi: Number(r.kasus_terverifikasi), tindakan_terverifikasi: Number(r.tindakan_terverifikasi), menunggu_verifikasi: Number(r.menunggu_verifikasi) });

async function cekRotasi(b, id, conn) {
  const ps = await queryOne('SELECT id, status, tanggal_mulai, tanggal_selesai FROM didik_peserta WHERE id = ?', [b.peserta_id], conn);
  if (!ps) throw BadRequest('Peserta didik tidak ditemukan');
  if (ps.status !== 'AKTIF') throw BadRequest('Peserta didik tidak aktif');
  if (b.tanggal_mulai < String(ps.tanggal_mulai).slice(0, 10) || b.tanggal_selesai > String(ps.tanggal_selesai).slice(0, 10)) throw BadRequest('Rotasi harus dalam masa pendidikan peserta');
  if (!(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id], conn))) throw BadRequest('Unit tidak ditemukan');
  if (!(await queryOne('SELECT id FROM nakes WHERE id = ? AND deleted_at IS NULL AND aktif = 1', [b.supervisor_nakes_id], conn))) throw BadRequest('Supervisor tidak ditemukan/nonaktif');
  const bentrok = await queryOne(
    "SELECT id FROM didik_rotasi WHERE peserta_id = ? AND status <> 'BATAL' AND tanggal_mulai <= ? AND tanggal_selesai >= ? AND (? IS NULL OR id <> ?)",
    [b.peserta_id, b.tanggal_selesai, b.tanggal_mulai, id, id],
    conn,
  );
  if (bentrok) throw Conflict('Periode rotasi bertumpang tindih dengan rotasi lain peserta ini');
}

router.get('/rotasi', LIHAT_APA_SAJA, validate({ query: z.object({ peserta_id: z.coerce.number().int().positive().optional(), status: z.enum(['BERJALAN', 'SELESAI', 'BATAL']).optional(), supervisi_saya: z.enum(['0', '1']).optional(), ...PAGE }) }), async (req, res) => {
  const q = req.validQuery;
  const where = ['1=1'];
  const params = [];
  if (!lihatSemua(req.user) || q.supervisi_saya === '1') {
    where.push(q.supervisi_saya === '1' ? 'r.supervisor_nakes_id = ?' : '(r.supervisor_nakes_id = ? OR ps.pengguna_id = ?)');
    params.push(Number(req.user.nakesId ?? 0));
    if (q.supervisi_saya !== '1') params.push(req.user.id);
  }
  for (const [k, col] of [['peserta_id', 'r.peserta_id'], ['status', 'r.status']]) {
    if (q[k] != null) {
      where.push(`${col} = ?`);
      params.push(q[k]);
    }
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const { limit, offset } = paging(q);
  const [rows, total] = await Promise.all([
    query(`${SELECT_ROTASI} ${w} ORDER BY FIELD(r.status,'BERJALAN','SELESAI','BATAL'), r.tanggal_mulai DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    queryOne(`SELECT COUNT(*) AS n FROM didik_rotasi r JOIN didik_peserta ps ON ps.id = r.peserta_id ${w}`, params),
  ]);
  return ok(res, rows.map(angkaRotasi), meta(q, total.n));
});

router.post('/rotasi', KELOLA, validate({ body: rotasiSchema }), async (req, res) => {
  const b = req.body;
  const id = await transaction(async (conn) => {
    await cekRotasi(b, null, conn);
    const r = await query(
      'INSERT INTO didik_rotasi (peserta_id, unit_id, stase, supervisor_nakes_id, tanggal_mulai, tanggal_selesai, target_kasus, target_tindakan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [b.peserta_id, b.unit_id, b.stase, b.supervisor_nakes_id, b.tanggal_mulai, b.tanggal_selesai, b.target_kasus, b.target_tindakan],
      conn,
    );
    await audit(req, { aksi: 'CREATE', entitas: 'didik_rotasi', entitasId: r.insertId, data: b }, conn);
    return r.insertId;
  });
  return created(res, angkaRotasi(await queryOne(`${SELECT_ROTASI} WHERE r.id = ?`, [id])));
});

router.patch('/rotasi/:id', KELOLA, validate({ body: rotasiSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const r = await queryOne('SELECT * FROM didik_rotasi WHERE id = ? FOR UPDATE', [id], conn);
    if (!r) throw NotFound('Rotasi');
    if (r.status !== 'BERJALAN') throw Conflict('Rotasi yang sudah selesai/batal tidak dapat diubah');
    if (Number(r.peserta_id) !== Number(b.peserta_id)) throw BadRequest('Peserta rotasi tidak dapat diganti — batalkan & buat rotasi baru');
    await cekRotasi(b, id, conn);
    await query('UPDATE didik_rotasi SET unit_id = ?, stase = ?, supervisor_nakes_id = ?, tanggal_mulai = ?, tanggal_selesai = ?, target_kasus = ?, target_tindakan = ? WHERE id = ?', [
      b.unit_id, b.stase, b.supervisor_nakes_id, b.tanggal_mulai, b.tanggal_selesai, b.target_kasus, b.target_tindakan, id,
    ], conn);
    await audit(req, { aksi: 'UPDATE', entitas: 'didik_rotasi', entitasId: id, data: b }, conn);
  });
  return ok(res, angkaRotasi(await queryOne(`${SELECT_ROTASI} WHERE r.id = ?`, [id])));
});

router.post(
  '/rotasi/:id/selesai',
  requirePermission('pendidikan.verifikasi', 'pendidikan.kelola'),
  validate({ body: z.object({ status: z.enum(['SELESAI', 'BATAL']).default('SELESAI'), penilaian_akhir: z.string({ error: 'Penilaian/catatan wajib diisi' }).trim().min(5, 'Minimal 5 karakter').max(1000) }) }),
  async (req, res) => {
    const id = paramId(req);
    await transaction(async (conn) => {
      const r = await queryOne('SELECT * FROM didik_rotasi WHERE id = ? FOR UPDATE', [id], conn);
      if (!r) throw NotFound('Rotasi');
      if (r.status !== 'BERJALAN') throw Conflict(`Rotasi sudah ${r.status}`);
      const supervisor = req.user.nakesId && Number(req.user.nakesId) === Number(r.supervisor_nakes_id);
      if (req.body.status === 'SELESAI' && !supervisor) throw Forbidden('Penilaian akhir rotasi diberikan oleh supervisor rotasi');
      if (req.body.status === 'BATAL' && !hasPermission(req.user.izin, 'pendidikan.kelola')) throw Forbidden('Pembatalan rotasi oleh pengelola pendidikan');
      await query('UPDATE didik_rotasi SET status = ?, penilaian_akhir = ? WHERE id = ?', [req.body.status, req.body.penilaian_akhir, id], conn);
      await audit(req, { aksi: 'UPDATE', entitas: 'didik_rotasi', entitasId: id, data: req.body }, conn);
    });
    return ok(res, angkaRotasi(await queryOne(`${SELECT_ROTASI} WHERE r.id = ?`, [id])));
  },
);

// ---- Logbook -----------------------------------------------------------------------------
const logSchema = z
  .object({
    rotasi_id: zx.id('Rotasi wajib dipilih'),
    tanggal: zx.dateLalu(),
    jenis: z.enum(['KASUS', 'TINDAKAN'], { error: 'Pilih jenis' }),
    kunjungan_id: zx.optId(),
    icd10_kode: z.preprocess((v) => (v === '' ? null : typeof v === 'string' ? v.trim().toUpperCase() : v), z.string().regex(/^[A-Z]\d{2}(\.\d{1,2})?$/, 'Kode ICD-10 tidak valid').nullable().optional()),
    icd9_kode: z.preprocess((v) => (v === '' ? null : typeof v === 'string' ? v.trim() : v), z.string().regex(/^\d{2}(\.\d{1,2})?$/, 'Kode ICD-9-CM tidak valid').nullable().optional()),
    uraian: z.string({ error: 'Uraian wajib diisi' }).trim().min(5, 'Uraian minimal 5 karakter').max(1000),
    peran: z.enum(['OBSERVASI', 'ASISTEN', 'DISUPERVISI', 'MANDIRI'], { error: 'Pilih peran' }),
  })
  .refine((b) => b.jenis !== 'KASUS' || b.icd10_kode, { path: ['icd10_kode'], message: 'Kasus wajib berkode diagnosis ICD-10' })
  .refine((b) => b.jenis !== 'TINDAKAN' || b.icd9_kode, { path: ['icd9_kode'], message: 'Tindakan wajib berkode ICD-9-CM' });

const SELECT_LOG = `SELECT l.*, r.stase, r.supervisor_nakes_id, ${NAMA_NAKES_SQL('n')} AS supervisor_nama, ps.nama AS peserta_nama, ps.pengguna_id AS peserta_pengguna_id,
       v.nama AS verifikator_nama, i10.nama AS icd10_nama, i9.nama AS icd9_nama, k.no_registrasi
  FROM didik_logbook l JOIN didik_rotasi r ON r.id = l.rotasi_id JOIN didik_peserta ps ON ps.id = l.peserta_id JOIN nakes n ON n.id = r.supervisor_nakes_id
  LEFT JOIN pengguna v ON v.id = l.verifikator_id LEFT JOIN icd10 i10 ON i10.kode = l.icd10_kode LEFT JOIN icd9cm i9 ON i9.kode = l.icd9_kode
  LEFT JOIN kunjungan k ON k.id = l.kunjungan_id`;

/** Validasi isian logbook: rotasi milik peserta, berjalan, tanggal dalam periode, kode ada, kunjungan boleh diakses. */
async function cekLog(req, b, peserta, conn) {
  const r = await queryOne('SELECT * FROM didik_rotasi WHERE id = ?', [b.rotasi_id], conn);
  if (!r || Number(r.peserta_id) !== Number(peserta.id)) throw BadRequest('Rotasi bukan milik Anda');
  if (r.status !== 'BERJALAN') throw Conflict('Rotasi sudah selesai/batal — logbook ditutup');
  if (b.tanggal < String(r.tanggal_mulai).slice(0, 10) || b.tanggal > String(r.tanggal_selesai).slice(0, 10)) throw BadRequest('Tanggal di luar periode rotasi');
  if (b.icd10_kode && !(await queryOne('SELECT kode FROM icd10 WHERE kode = ?', [b.icd10_kode], conn))) throw BadRequest('Kode ICD-10 tidak dikenal');
  if (b.icd9_kode && !(await queryOne('SELECT kode FROM icd9cm WHERE kode = ?', [b.icd9_kode], conn))) throw BadRequest('Kode ICD-9-CM tidak dikenal');
  if (b.kunjungan_id) await kunjunganAkses(req, b.kunjungan_id, 'BACA'); // aturan akses RME + log akses RM
  return r;
}

router.get('/logbook', LIHAT_APA_SAJA, validate({ query: z.object({ peserta_id: z.coerce.number().int().positive().optional(), rotasi_id: z.coerce.number().int().positive().optional(), status: z.enum(['MENUNGGU', 'DIVERIFIKASI', 'DITOLAK']).optional(), verifikasi_saya: z.enum(['0', '1']).optional(), ...PAGE }) }), async (req, res) => {
  const q = req.validQuery;
  const where = ['1=1'];
  const params = [];
  if (!lihatSemua(req.user) || q.verifikasi_saya === '1') {
    where.push(q.verifikasi_saya === '1' ? 'r.supervisor_nakes_id = ?' : '(r.supervisor_nakes_id = ? OR ps.pengguna_id = ?)');
    params.push(Number(req.user.nakesId ?? 0));
    if (q.verifikasi_saya !== '1') params.push(req.user.id);
  }
  for (const [k, col] of [['peserta_id', 'l.peserta_id'], ['rotasi_id', 'l.rotasi_id'], ['status', 'l.status']]) {
    if (q[k] != null) {
      where.push(`${col} = ?`);
      params.push(q[k]);
    }
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const { limit, offset } = paging(q);
  const [rows, total] = await Promise.all([
    query(`${SELECT_LOG} ${w} ORDER BY l.tanggal DESC, l.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    queryOne(`SELECT COUNT(*) AS n FROM didik_logbook l JOIN didik_rotasi r ON r.id = l.rotasi_id JOIN didik_peserta ps ON ps.id = l.peserta_id ${w}`, params),
  ]);
  return ok(res, rows, meta(q, total.n));
});

router.post('/logbook', requirePermission('pendidikan.logbook'), validate({ body: logSchema }), async (req, res) => {
  const peserta = await pesertaSaya(req.user);
  if (!peserta) throw Forbidden('Akun Anda belum tertaut ke data peserta didik');
  if (peserta.status !== 'AKTIF') throw Forbidden('Status peserta didik tidak aktif');
  const b = req.body;
  await cekLog(req, b, peserta);
  const r = await query(
    'INSERT INTO didik_logbook (peserta_id, rotasi_id, tanggal, jenis, kunjungan_id, icd10_kode, icd9_kode, uraian, peran) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [peserta.id, b.rotasi_id, b.tanggal, b.jenis, b.kunjungan_id ?? null, b.icd10_kode ?? null, b.icd9_kode ?? null, b.uraian, b.peran],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'didik_logbook', entitasId: r.insertId, data: { ...b, peserta_id: peserta.id } });
  return created(res, await queryOne(`${SELECT_LOG} WHERE l.id = ?`, [r.insertId]));
});

async function logMilikSaya(req, id, conn) {
  const peserta = await pesertaSaya(req.user);
  const l = await queryOne('SELECT * FROM didik_logbook WHERE id = ? FOR UPDATE', [id], conn);
  if (!l) throw NotFound('Logbook');
  if (!peserta || Number(l.peserta_id) !== Number(peserta.id)) throw Forbidden('Hanya peserta pemilik logbook yang dapat mengubahnya');
  if (l.status === 'DIVERIFIKASI') throw Conflict('Logbook yang sudah diverifikasi tidak dapat diubah/dihapus');
  return { l, peserta };
}

router.patch('/logbook/:id', requirePermission('pendidikan.logbook'), validate({ body: logSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  await transaction(async (conn) => {
    const { peserta } = await logMilikSaya(req, id, conn);
    await cekLog(req, b, peserta, conn);
    await query(
      "UPDATE didik_logbook SET rotasi_id = ?, tanggal = ?, jenis = ?, kunjungan_id = ?, icd10_kode = ?, icd9_kode = ?, uraian = ?, peran = ?, status = 'MENUNGGU', verifikator_id = NULL, verifikasi_at = NULL WHERE id = ?",
      [b.rotasi_id, b.tanggal, b.jenis, b.kunjungan_id ?? null, b.icd10_kode ?? null, b.icd9_kode ?? null, b.uraian, b.peran, id],
      conn,
    );
    await audit(req, { aksi: 'UPDATE', entitas: 'didik_logbook', entitasId: id, data: b }, conn);
  });
  return ok(res, await queryOne(`${SELECT_LOG} WHERE l.id = ?`, [id]));
});

router.delete('/logbook/:id', requirePermission('pendidikan.logbook'), async (req, res) => {
  const id = paramId(req);
  await transaction(async (conn) => {
    await logMilikSaya(req, id, conn);
    await query('DELETE FROM didik_logbook WHERE id = ?', [id], conn);
    await audit(req, { aksi: 'DELETE', entitas: 'didik_logbook', entitasId: id }, conn);
  });
  return ok(res, { id });
});

router.post(
  '/logbook/:id/verifikasi',
  requirePermission('pendidikan.verifikasi'),
  validate({ body: z.object({ setuju: zx.bool(), catatan: zx.optStr(500) }).refine((b) => b.setuju || (b.catatan && b.catatan.length >= 5), { path: ['catatan'], message: 'Isi alasan penolakan (min. 5 karakter)' }) }),
  async (req, res) => {
    const id = paramId(req);
    await transaction(async (conn) => {
      const l = await queryOne('SELECT l.*, r.supervisor_nakes_id, ps.pengguna_id AS peserta_pengguna_id FROM didik_logbook l JOIN didik_rotasi r ON r.id = l.rotasi_id JOIN didik_peserta ps ON ps.id = l.peserta_id WHERE l.id = ? FOR UPDATE', [id], conn);
      if (!l) throw NotFound('Logbook');
      if (!req.user.nakesId || Number(req.user.nakesId) !== Number(l.supervisor_nakes_id)) throw Forbidden('Hanya supervisor rotasi ini yang dapat memverifikasi');
      if (Number(l.peserta_pengguna_id) === Number(req.user.id)) throw Forbidden('Tidak dapat memverifikasi logbook sendiri');
      if (l.status !== 'MENUNGGU') throw Conflict(`Logbook sudah ${l.status.toLowerCase()}`);
      await query('UPDATE didik_logbook SET status = ?, verifikator_id = ?, verifikasi_at = NOW(), catatan_verifikasi = ? WHERE id = ?', [req.body.setuju ? 'DIVERIFIKASI' : 'DITOLAK', req.user.id, req.body.catatan ?? null, id], conn);
      await audit(req, { aksi: 'VERIFIKASI', entitas: 'didik_logbook', entitasId: id, data: req.body }, conn);
    });
    return ok(res, await queryOne(`${SELECT_LOG} WHERE l.id = ?`, [id]));
  },
);

// ---- Kegiatan pendidikan klinik -------------------------------------------------------------
const JENIS_KEGIATAN = ['BEDSIDE_TEACHING', 'LAPORAN_KASUS', 'LAPORAN_JAGA', 'JOURNAL_READING', 'UJIAN', 'SUPERVISI_TINDAKAN', 'KULIAH', 'LAINNYA'];
router.get('/kegiatan', LIHAT_APA_SAJA, validate({ query: z.object({ dari: zx.date().optional(), sampai: zx.date().optional(), unit_id: z.coerce.number().int().positive().optional(), ...PAGE }) }), async (req, res) => {
  const q = req.validQuery;
  const sampai = q.sampai ?? formatDate();
  const dari = q.dari ?? `${sampai.slice(0, 8)}01`;
  const where = ['g.tanggal BETWEEN ? AND ?'];
  const params = [dari, sampai];
  if (q.unit_id) {
    where.push('g.unit_id = ?');
    params.push(q.unit_id);
  }
  if (!lihatSemua(req.user)) {
    const ps = await pesertaSaya(req.user);
    where.push('(g.pendidik_nakes_id = ? OR JSON_CONTAINS(g.peserta_ids, ?))');
    params.push(Number(req.user.nakesId ?? 0), JSON.stringify(Number(ps?.id ?? 0)));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const { limit, offset } = paging(q);
  const [rows, total] = await Promise.all([
    query(`SELECT g.*, u.nama AS unit_nama, ${NAMA_NAKES_SQL('n')} AS pendidik_nama FROM didik_kegiatan g JOIN unit u ON u.id = g.unit_id JOIN nakes n ON n.id = g.pendidik_nakes_id ${w} ORDER BY g.tanggal DESC, g.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    queryOne(`SELECT COUNT(*) AS n FROM didik_kegiatan g ${w}`, params),
  ]);
  const semuaPeserta = [...new Set(rows.flatMap((r) => json(r.peserta_ids) ?? []))];
  const nama = semuaPeserta.length ? await query('SELECT id, nama FROM didik_peserta WHERE id IN (?)', [semuaPeserta]) : [];
  const map = new Map(nama.map((x) => [Number(x.id), x.nama]));
  return ok(res, rows.map((r) => ({ ...r, peserta_ids: json(r.peserta_ids) ?? [], peserta: (json(r.peserta_ids) ?? []).map((id) => ({ id, nama: map.get(Number(id)) ?? `#${id}` })) })), meta(q, total.n));
});

router.post(
  '/kegiatan',
  requirePermission('pendidikan.kelola', 'pendidikan.verifikasi'),
  validate({
    body: z.object({
      unit_id: zx.id('Unit wajib dipilih'),
      tanggal: zx.dateLalu(),
      jenis: z.enum(JENIS_KEGIATAN, { error: 'Pilih jenis kegiatan' }),
      topik: zx.str(255, 'Topik wajib diisi'),
      pendidik_nakes_id: zx.optId(),
      peserta_ids: z.array(zx.id()).min(1, 'Pilih minimal satu peserta').max(100),
      durasi_menit: zx.num(z.number().int().min(5, 'Minimal 5 menit').max(1440)),
      catatan: zx.optStr(1000),
    }),
  }),
  async (req, res) => {
    const b = req.body;
    // Pendidik klinis mencatat kegiatannya sendiri; pengelola boleh mencatat atas nama pendidik.
    const pendidik = hasPermission(req.user.izin, 'pendidikan.kelola') ? (b.pendidik_nakes_id ?? req.user.nakesId) : req.user.nakesId;
    if (!pendidik) throw BadRequest('Pendidik klinis wajib dipilih (akun Anda belum tertaut data tenaga kesehatan)');
    if (!(await queryOne('SELECT id FROM nakes WHERE id = ? AND deleted_at IS NULL', [pendidik]))) throw BadRequest('Pendidik tidak ditemukan');
    if (!(await queryOne('SELECT id FROM unit WHERE id = ? AND deleted_at IS NULL', [b.unit_id]))) throw BadRequest('Unit tidak ditemukan');
    const ids = [...new Set(b.peserta_ids)];
    const aktif = await queryOne("SELECT COUNT(*) AS n FROM didik_peserta WHERE id IN (?) AND status = 'AKTIF'", [ids]);
    if (Number(aktif.n) !== ids.length) throw BadRequest('Sebagian peserta tidak ditemukan/tidak aktif');
    const r = await query('INSERT INTO didik_kegiatan (unit_id, tanggal, jenis, topik, pendidik_nakes_id, peserta_ids, durasi_menit, catatan, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      b.unit_id, b.tanggal, b.jenis, b.topik, pendidik, JSON.stringify(ids), b.durasi_menit, b.catatan ?? null, req.user.id,
    ]);
    await audit(req, { aksi: 'CREATE', entitas: 'didik_kegiatan', entitasId: r.insertId, data: { ...b, pendidik_nakes_id: pendidik } });
    return created(res, await queryOne('SELECT * FROM didik_kegiatan WHERE id = ?', [r.insertId]));
  },
);

router.delete('/kegiatan/:id', KELOLA, async (req, res) => {
  const id = paramId(req);
  const r = await query('DELETE FROM didik_kegiatan WHERE id = ?', [id]);
  if (!r.affectedRows) throw NotFound('Kegiatan');
  await audit(req, { aksi: 'DELETE', entitas: 'didik_kegiatan', entitasId: id });
  return ok(res, { id });
});

// ---- Rekap -------------------------------------------------------------------------------
async function rekapPeserta(pesertaId) {
  const rot = await query(`${SELECT_ROTASI} WHERE r.peserta_id = ? ORDER BY r.tanggal_mulai`, [pesertaId]);
  const keg = await queryOne('SELECT COUNT(*) AS n, COALESCE(SUM(durasi_menit), 0) AS menit FROM didik_kegiatan WHERE JSON_CONTAINS(peserta_ids, ?)', [JSON.stringify(Number(pesertaId))]);
  return {
    rotasi: rot.map((r) => {
      const a = angkaRotasi(r);
      return { ...a, capaian_kasus: a.target_kasus ? Math.round((a.kasus_terverifikasi / a.target_kasus) * 1000) / 10 : null, capaian_tindakan: a.target_tindakan ? Math.round((a.tindakan_terverifikasi / a.target_tindakan) * 1000) / 10 : null };
    }),
    kegiatan: { jumlah: Number(keg.n), jam: Math.round((Number(keg.menit) / 60) * 10) / 10 },
  };
}

router.get('/rekap', LIHAT_APA_SAJA, validate({ query: z.object({ peserta_id: z.coerce.number().int().positive() }) }), async (req, res) => {
  await assertLihatPeserta(req.user, req.validQuery.peserta_id);
  return ok(res, await rekapPeserta(req.validQuery.peserta_id));
});

export default { prefix: '/pendidikan', router };
