/**
 * SATUSEHAT INTEROPERABILITAS LANJUTAN (paket B3) — /api/v1/satusehat-interop
 * Konfigurasi fase di Konsol → Integrasi → "SATUSEHAT Lanjutan" (semua NONAKTIF bawaan, playbook SANDBOX).
 *
 *   GET  /status                                   status fase (sandbox/aktif), Organization ID, tautan kop resep
 *   POST /worker                                   jalankan pekerja sekarang
 *   KEFARMASIAN (N2-15)
 *   GET  /kefarmasian?status=&q=                   dokumen resep + Nomor Resep Nasional
 *   GET  /kefarmasian/resep/:resepId               detail + pratinjau DocumentReference
 *   POST /kefarmasian/resep/:resepId/kirim         kirim/kirim ulang
 *   KLAIM BPJS (N2-16b)
 *   GET  /klaim?status=&q=   POST /klaim/antrekan {kunjungan_id}   GET /klaim/:kid
 *   POST /klaim/:kid/coverage · /klaim/:kid/eligibilitas · /klaim/:kid/eligibilitas/cek · /klaim/:kid/kirim · /klaim/:kid/claim-response
 *   MASTER FASKES (Master Sarana Index) & MAPPING KPTL
 *   GET  /faskes?q=   GET /faskes/msi?nama=&jenis=&kode_provinsi=&kode_kabkota=&page=   POST /faskes   PATCH /faskes/:id
 *   GET  /mapping-kptl?q=&belum=true   PUT /mapping-kptl/:layananId {kode}
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { zs } from '../../core/standar/skema.js';
import { cekTelepon, normalTelepon, validTelepon } from '../../core/standar/index.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesPasien } from '../kunjungan/kunjungan.helpers.js';
import { requireFase, statusFase } from './konfigurasi.js';
import * as farmasi from './kefarmasian.service.js';
import * as klaim from './klaim.service.js';
import * as faskes from './faskes.service.js';
import { parseJson } from './bersama.js';
import { jalankanSekali, mulaiPekerja } from './worker.js';

if (process.env.NODE_ENV !== 'test') mulaiPekerja();

const router = Router();
router.use(requireAuth);
const lihat = requirePermission('satusehat_interop.lihat', 'satusehat_interop.kirim', 'satusehat_interop.klaim', 'satusehat.lihat');
const kirim = requirePermission('satusehat_interop.kirim');
const klaimAkses = requirePermission('satusehat_interop.klaim');
const klaimLihat = requirePermission('satusehat_interop.klaim', 'satusehat_interop.lihat');

router.get('/status', async (_req, res) => ok(res, await statusFase()));
router.post('/worker', kirim, async (req, res) => {
  const hasil = await jalankanSekali();
  await audit(req, { aksi: 'SYNC', entitas: 'satusehat_interop', data: hasil });
  return ok(res, hasil);
});

// ---- Kefarmasian ----------------------------------------------------------------------------
const STATUS_ANTRIAN = ['PENDING', 'PROSES', 'TERKIRIM', 'GAGAL', 'DILEWATI'];
router.get('/kefarmasian', requirePermission('satusehat_interop.lihat', 'satusehat_interop.kirim', 'satusehat.lihat'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'd.updated_at', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  const st = String(req.query.status ?? '').toUpperCase();
  if (STATUS_ANTRIAN.includes(st)) {
    where.push('d.status = ?');
    params.push(st);
  }
  if (paging.search) {
    where.push('(r.no_resep LIKE ? OR d.nomor_resep_nasional LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ? OR k.no_registrasi LIKE ?)');
    const l = likeParam(paging.search);
    params.push(l, l, likeParam(paging.search.toUpperCase()), l, l);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const from = 'FROM satusehat_resep_dokumen d JOIN resep r ON r.id = d.resep_id JOIN kunjungan k ON k.id = d.kunjungan_id JOIN pasien p ON p.id = k.pasien_id';
  const [rows, count] = await Promise.all([
    query(
      `SELECT d.id, d.resep_id, d.kunjungan_id, d.status, d.document_reference_id, d.nomor_resep_nasional, d.attempts, d.next_attempt_at, d.prasyarat, d.catatan,
              d.last_error, d.terkirim_at, d.updated_at, r.no_resep, r.waktu_resep, k.no_registrasi, p.nama AS pasien_nama, p.no_rm
         ${from} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${from} ${w}`, params),
  ]);
  return ok(res, rows.map((r) => ({ ...r, prasyarat: parseJson(r.prasyarat), catatan: parseJson(r.catatan) })), pageMeta(paging, count.total));
});

// Antrekan resep yang MedicationRequest-nya sudah terkirim (30 hari) — untuk RS yang tidak memakai mode otomatis.
router.post('/kefarmasian/pindai', kirim, async (req, res) => {
  await requireFase('kefarmasian');
  const baru = await farmasi.pindaiResepBaru();
  await audit(req, { aksi: 'SYNC', entitas: 'satusehat_resep_dokumen', data: { baru } });
  return ok(res, { baru });
});

async function resepDenganAkses(req, aksi = 'BACA') {
  const id = paramId(req, 'resepId');
  const r = await queryOne('SELECT r.id, k.pasien_id FROM resep r JOIN kunjungan k ON k.id = r.kunjungan_id WHERE r.id = ?', [id]);
  if (!r) throw NotFound('Resep (dengan kunjungan)');
  await assertAksesPasien(req.user, r.pasien_id, { req, aksi, sumber: 'Kefarmasian SATUSEHAT' });
  return id;
}
router.get('/kefarmasian/resep/:resepId', requirePermission('satusehat_interop.lihat', 'satusehat_interop.kirim'), async (req, res) => {
  const id = await resepDenganAkses(req);
  const [row, pratinjau] = await Promise.all([queryOne('SELECT * FROM satusehat_resep_dokumen WHERE resep_id = ?', [id]), farmasi.pratinjau(id)]);
  return ok(res, { dokumen: row ? { ...row, prasyarat: parseJson(row.prasyarat), catatan: parseJson(row.catatan), last_payload: parseJson(row.last_payload), last_response: parseJson(row.last_response) } : null, pratinjau });
});
router.post('/kefarmasian/resep/:resepId/kirim', kirim, async (req, res) => {
  const id = await resepDenganAkses(req, 'TULIS');
  const out = await farmasi.kirimSekarang(id, req.user.id);
  await audit(req, { aksi: 'SEND', entitas: 'satusehat_resep_dokumen', entitasId: out.id, data: { resep_id: id, status: out.status, nrn: out.nomor_resep_nasional } });
  return ok(res, { ...out, prasyarat: parseJson(out.prasyarat), catatan: parseJson(out.catatan), last_payload: undefined, last_response: undefined });
});

// ---- Klaim BPJS -----------------------------------------------------------------------------
const STATUS_KLAIM = ['PENDING', 'PROSES', 'AKUN', 'TAGIHAN', 'SELESAI', 'GAGAL', 'DILEWATI'];
router.get('/klaim', klaimLihat, async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 's.updated_at', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  const st = String(req.query.status ?? '').toUpperCase();
  if (STATUS_KLAIM.includes(st)) {
    where.push('s.status = ?');
    params.push(st);
  }
  if (paging.search) {
    where.push('(k.no_registrasi LIKE ? OR k.no_sep LIKE ? OR p.nama LIKE ? OR p.no_rm LIKE ?)');
    const l = likeParam(paging.search);
    params.push(l, l, likeParam(paging.search.toUpperCase()), l);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const from = 'FROM satusehat_klaim s JOIN kunjungan k ON k.id = s.kunjungan_id JOIN pasien p ON p.id = k.pasien_id';
  const [rows, count] = await Promise.all([
    query(
      `SELECT s.kunjungan_id, s.status, s.coverage_id, s.account_id, s.invoice_id, s.invoice_total, s.no_sep AS no_sep_satusehat, s.eligibility_id, s.attempts,
              s.prasyarat, s.catatan, s.last_error, s.claim_response, s.updated_at, k.no_registrasi, k.jenis, k.status AS kunjungan_status, k.no_sep, p.nama AS pasien_nama, p.no_rm,
              (SELECT COUNT(*) FROM satusehat_chargeitem c WHERE c.kunjungan_id = s.kunjungan_id AND c.dibatalkan_at IS NULL) AS jumlah_chargeitem
         ${from} ${w} ${paging.orderSql} LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${from} ${w}`, params),
  ]);
  return ok(res, rows.map((r) => ({ ...r, prasyarat: parseJson(r.prasyarat), catatan: parseJson(r.catatan), claim_response: parseJson(r.claim_response) })), pageMeta(paging, count.total));
});

async function kunjunganDenganAkses(req, aksi = 'BACA', name = 'kid') {
  const id = name === 'body' ? req.body.kunjungan_id : paramId(req, name);
  const k = await queryOne('SELECT id, pasien_id FROM kunjungan WHERE id = ?', [id]);
  if (!k) throw NotFound('Kunjungan');
  await assertAksesPasien(req.user, k.pasien_id, { req, aksi, sumber: 'Klaim BPJS SATUSEHAT' });
  return id;
}

router.post(
  '/klaim/antrekan',
  klaimAkses,
  validate({ body: z.object({ kunjungan_id: zx.optId(), no_registrasi: zx.optStr(40) }).refine((b) => b.kunjungan_id || b.no_registrasi, { path: ['no_registrasi'], message: 'Isi No. registrasi kunjungan' }) }),
  async (req, res) => {
  if (!req.body.kunjungan_id) {
    const k = await queryOne('SELECT id FROM kunjungan WHERE no_registrasi = ?', [req.body.no_registrasi]);
    if (!k) throw NotFound('Kunjungan dengan No. registrasi tersebut');
    req.body.kunjungan_id = k.id;
  }
  const kid = await kunjunganDenganAkses(req, 'TULIS', 'body');
  const pj = await queryOne('SELECT pj.jenis FROM kunjungan k JOIN penjamin pj ON pj.id = k.penjamin_id WHERE k.id = ?', [kid]);
  if (pj?.jenis !== 'BPJS') throw BadRequest('Kunjungan bukan penjamin BPJS Kesehatan');
  await query('INSERT IGNORE INTO satusehat_klaim (kunjungan_id) VALUES (?)', [kid]);
  await audit(req, { aksi: 'CREATE', entitas: 'satusehat_klaim', entitasId: kid });
  return ok(res, await klaim.detail(kid));
  },
);
router.get('/klaim/:kid', klaimLihat, async (req, res) => ok(res, await klaim.detail(await kunjunganDenganAkses(req))));
router.post('/klaim/:kid/coverage', klaimAkses, async (req, res) => {
  const kid = await kunjunganDenganAkses(req, 'TULIS');
  const cov = await klaim.cariCoverage(kid, req.user.id);
  await audit(req, { aksi: 'SYNC', entitas: 'satusehat_klaim', entitasId: kid, data: { coverage: cov?.id ?? null } });
  return ok(res, { coverage: cov });
});

const tgl = zx.date();
const eligibilitasSchema = z.object({
  jenis_pelayanan: z.enum(['RI', 'RJ']),
  tanggal_sep: tgl,
  diagnosa_awal: z.string().trim().regex(/^[A-Z]\d{2}(\.\d{1,2})?$/, 'Kode ICD-10 tidak valid'),
  catatan: zx.optStr(200),
  rujukan: z
    .object({
      asal: z.enum(['FKTP', 'FKRTL']).optional(),
      tanggal: zx.optDate(),
      nomor: zx.str(40, 'Nomor rujukan wajib diisi'),
      ppk_org_id: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^[A-Za-z0-9\-.]{1,64}$/, 'Organization ID tidak valid').optional()),
      ppk_nama: zx.optStr(200),
    })
    .nullable()
    .optional(),
  poli: z.object({ kode: zx.str(20, 'Kode poli wajib diisi'), nama: zx.optStr(100), eksekutif: zx.bool().default(false) }).nullable().optional(),
  cob: zx.bool().default(false),
  katarak: zx.bool().default(false),
  kll: z
    .object({
      jaminan: zx.bool().default(false),
      penjamin_org_id: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^[A-Za-z0-9\-.]{1,64}$/).optional()),
      tanggal: zx.optDate(),
      keterangan: zx.optStr(200),
      suplesi: zx.bool().default(false),
      no_sep_suplesi: zx.optStr(30),
      provinsi: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d{2}$/, 'Kode provinsi 2 digit').optional()),
      kabupaten: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d{4}$/, 'Kode kabupaten 4 digit').optional()),
      kecamatan: z.preprocess((v) => (v === '' ? undefined : v), z.string().regex(/^\d{6}$/, 'Kode kecamatan 6 digit').optional()),
    })
    .nullable()
    .optional(),
  skdp: z.object({ nomor: zx.str(40, 'Nomor surat kontrol wajib diisi'), dpjp_id: zx.optId() }).nullable().optional(),
});
router.post('/klaim/:kid/eligibilitas', klaimAkses, validate({ body: eligibilitasSchema }), async (req, res) => {
  const kid = await kunjunganDenganAkses(req, 'TULIS');
  const out = await klaim.kirimEligibilitas(kid, req.body, req.user);
  await audit(req, { aksi: 'SEND', entitas: 'satusehat_klaim', entitasId: kid, data: { langkah: 'eligibilitas', no_sep: out.no_sep ?? null } });
  return ok(res, out);
});
router.post('/klaim/:kid/eligibilitas/cek', klaimAkses, async (req, res) => {
  const kid = await kunjunganDenganAkses(req, 'TULIS');
  const out = await klaim.cekEligibilitas(kid, req.user);
  if (out.dicatat_ke_kunjungan) await audit(req, { aksi: 'UPDATE', entitas: 'kunjungan', entitasId: kid, data: { no_sep: out.no_sep, sumber: 'CoverageEligibilityResponse SATUSEHAT' } });
  return ok(res, out);
});
router.post('/klaim/:kid/kirim', klaimAkses, async (req, res) => {
  const kid = await kunjunganDenganAkses(req, 'TULIS');
  await requireFase('klaim');
  await query('INSERT IGNORE INTO satusehat_klaim (kunjungan_id) VALUES (?)', [kid]);
  await query("UPDATE satusehat_klaim SET status = IF(status IN ('GAGAL','DILEWATI'), 'PENDING', status), attempts = 0, next_attempt_at = NOW() WHERE kunjungan_id = ? AND status <> 'PROSES'", [kid]);
  const status = await klaim.prosesKlaim(kid, { penggunaId: req.user.id, paksa: true });
  await audit(req, { aksi: 'SEND', entitas: 'satusehat_klaim', entitasId: kid, data: { status } });
  return ok(res, { status, ...(await klaim.detail(kid)) });
});
router.post('/klaim/:kid/claim-response', klaimAkses, async (req, res) => {
  const kid = await kunjunganDenganAkses(req);
  const out = await klaim.cekClaimResponse(kid, req.user.id);
  await audit(req, { aksi: 'SYNC', entitas: 'satusehat_klaim', entitasId: kid, data: { claim_response: out?.id ?? null } });
  return ok(res, out);
});

// ---- Master faskes (MSI) ----------------------------------------------------------------------
const faskesLihat = requirePermission('satusehat_interop.lihat', 'satusehat_interop.kirim', 'rujukan.lihat', 'rujukan.kelola');
const faskesKelola = requirePermission('satusehat_interop.kirim', 'rujukan.kelola');
router.get('/faskes', faskesLihat, async (req, res) => {
  const paging = parsePaging(req.query);
  const aktif = req.query.aktif === undefined ? undefined : req.query.aktif === 'true';
  const r = await faskes.daftarFaskes({ q: paging.search, aktif, paging });
  return ok(res, r.rows, pageMeta(paging, r.total));
});
// Opsi combobox (tujuan rujuk balik / rujukan): faskes aktif ber-Organization ID.
router.get('/faskes/options', faskesLihat, async (req, res) => {
  const q = String(req.query.q ?? '').trim().slice(0, 100);
  const rows = await query(
    `SELECT org_id, nama, jenis_nama, kabkota, kode_bpjs FROM faskes_satusehat WHERE aktif = 1 ${q ? 'AND (nama LIKE ? OR org_id LIKE ? OR kode_bpjs LIKE ?)' : ''} ORDER BY nama LIMIT 30`,
    q ? [likeParam(q), likeParam(q), likeParam(q)] : [],
  );
  return ok(res, rows.map((r) => ({ value: r.org_id, label: `${r.nama}${r.kabkota ? ` — ${r.kabkota}` : ''}`, ...r })));
});
router.get(
  '/faskes/msi',
  faskesKelola,
  validate({
    query: z.object({
      nama: z.string().trim().max(100).optional(),
      jenis: z.string().regex(/^(10[1-4])(,10[1-4])*$/, 'Jenis sarana tidak valid').optional(),
      kode_provinsi: z.string().regex(/^\d{2}$/).optional(),
      kode_kabkota: z.string().regex(/^\d{4}$/).optional(),
      kode_satusehat: z.string().regex(/^[A-Za-z0-9\-.]{1,64}$/).optional(),
      page: z.coerce.number().int().min(1).max(10_000).default(1),
    }),
  }),
  async (req, res) => {
    const q = req.validQuery;
    if (!q.nama && !q.kode_satusehat && !q.kode_kabkota) throw BadRequest('Isi nama faskes, kode kabupaten/kota, atau kode SATUSEHAT');
    return ok(res, await faskes.cariMsi({ nama: q.nama, jenis: q.jenis?.split(','), kodeProvinsi: q.kode_provinsi, kodeKabkota: q.kode_kabkota, kodeSatusehat: q.kode_satusehat, page: q.page }, req.user.id));
  },
);
const faskesSchema = z.object({
  org_id: z.string().trim().regex(faskes.ORG_ID_RE, 'Organization ID tidak valid'),
  nama: zx.str(200, 'Nama faskes wajib diisi'),
  kode_sarana: zx.optStr(40),
  kode_bpjs: zx.optStr(20),
  jenis_sarana: z.preprocess((v) => (v === '' ? null : v), z.enum(['101', '102', '103', '104']).nullable().optional()),
  jenis_nama: zx.optStr(80),
  subjenis_nama: zx.optStr(120),
  kelas: zx.optStr(40),
  strata: z.preprocess((v) => (v === '' ? null : v), z.enum(['dasar', 'madya', 'utama', 'paripurna']).nullable().optional()),
  alamat: zx.optStr(500),
  provinsi: zx.optStr(80),
  kabkota: zx.optStr(120),
  // Telepon dinormalisasi ke E.164 bila valid. Data MSI (Kemenkes) bisa berisi beberapa nomor/teks →
  // disimpan apa adanya; entri MANUAL wajib nomor telepon valid.
  telp: zx.optStr(60).transform((v) => (v ? (normalTelepon(v) ?? v) : v)),
  sumber: z.enum(['MSI', 'MANUAL']).default('MANUAL'),
}).superRefine((b, ctx) => {
  if (b.sumber === 'MANUAL' && b.telp && !validTelepon(b.telp)) ctx.addIssue({ code: 'custom', path: ['telp'], message: cekTelepon(b.telp).pesan ?? 'Nomor telepon tidak valid' });
});
router.post('/faskes', faskesKelola, validate({ body: faskesSchema }), async (req, res) => {
  const { sumber, ...data } = req.body;
  const row = await faskes.simpanFaskes(data, sumber);
  await audit(req, { aksi: 'UPDATE', entitas: 'faskes_satusehat', entitasId: row.id, data: { org_id: row.org_id, sumber } });
  return ok(res, row);
});
router.patch(
  '/faskes/:id',
  faskesKelola,
  validate({ body: z.object({ kode_bpjs: zx.optStr(20), strata: z.preprocess((v) => (v === '' ? null : v), z.enum(['dasar', 'madya', 'utama', 'paripurna']).nullable().optional()), telp: zs.telepon(), aktif: zx.bool().optional() }) }),
  async (req, res) => {
    const id = paramId(req);
    const row = await faskes.ubahFaskes(id, req.body);
    await audit(req, { aksi: 'UPDATE', entitas: 'faskes_satusehat', entitasId: id, data: req.body });
    return ok(res, row);
  },
);

// ---- Mapping KPTL (ChargeItem/Invoice) --------------------------------------------------------
const KPTL_RE = /^[0-9A-Za-z.\-]{2,20}$/;
router.get('/mapping-kptl', requirePermission('satusehat_interop.lihat', 'satusehat_interop.kirim', 'satusehat_interop.klaim', 'master.kelola'), async (req, res) => {
  const paging = parsePaging(req.query, { defaultSort: 'l.nama', defaultDir: 'ASC' });
  const where = ['l.aktif = 1', 'l.deleted_at IS NULL'];
  const params = [];
  if (req.query.belum === 'true') where.push("(l.kptl_kode IS NULL OR l.kptl_kode = '')");
  if (paging.search) {
    where.push('(l.nama LIKE ? OR l.kode LIKE ? OR l.kptl_kode LIKE ?)');
    const lk = likeParam(paging.search);
    params.push(lk, lk, lk);
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`SELECT l.id, l.kode, l.nama, l.kategori, l.icd9_kode, l.kptl_kode FROM layanan l ${w} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM layanan l ${w}`, params),
  ]);
  return ok(res, rows, pageMeta(paging, count.total));
});
router.put(
  '/mapping-kptl/:layananId',
  requirePermission('satusehat_interop.kirim', 'satusehat_interop.klaim', 'master.kelola'),
  validate({ body: z.object({ kode: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(KPTL_RE, 'Kode KPTL tidak valid').nullable()) }) }),
  async (req, res) => {
    const id = paramId(req, 'layananId');
    const r = await query('UPDATE layanan SET kptl_kode = ? WHERE id = ? AND deleted_at IS NULL', [req.body.kode, id]);
    if (!r.affectedRows) throw NotFound('Layanan');
    await audit(req, { aksi: 'UPDATE', entitas: 'layanan', entitasId: id, data: { kptl_kode: req.body.kode } });
    return ok(res, { id, kode: req.body.kode });
  },
);

export default { prefix: '/satusehat-interop', router };
