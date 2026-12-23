/**
 * REHABILITASI MEDIK (KFR) — /api/v1/rehab-medik
 *
 *   GET    /rehab-medik/layanan                   pilihan layanan KFR (kode KFR-* / kategori tindakan)
 *   GET    /rehab-medik/program?status=&q=&page=  daftar program (worklist)
 *   POST   /rehab-medik/program                   asesmen awal → program baru (rehab.asesmen)
 *   GET    /rehab-medik/program/:id               detail + sesi + evaluasi + progres
 *   PATCH  /rehab-medik/program/:id               ubah asesmen/program (hanya AKTIF)
 *   POST   /rehab-medik/program/:id/hentikan      { alasan }
 *   POST   /rehab-medik/program/:id/jadwal        { tanggal_mulai, hari[], jumlah, jam? } jadwal berulang
 *   POST   /rehab-medik/program/:id/sesi          catat sesi langsung (tanpa jadwal) → SELESAI + tagihan
 *   POST   /rehab-medik/program/:id/evaluasi      evaluasi ulang dokter
 *   GET    /rehab-medik/pasien/:pid/program       program milik pasien (panel RME)
 *   GET    /rehab-medik/pasien/:pid/kunjungan     pilihan kunjungan untuk menagih sesi
 *   GET    /rehab-medik/sesi?tanggal=             papan jadwal sesi harian
 *   POST   /rehab-medik/sesi/:id/selesai          sesi terjadwal → SELESAI + tagihan
 *   POST   /rehab-medik/sesi/:id/batal            { status: BATAL|TIDAK_HADIR, alasan }
 *   GET    /rehab-medik/rekap?dari=&sampai=
 *
 * Izin: rehab.lihat · rehab.asesmen (dokter SpKFR: program & evaluasi) ·
 *       rehab.terapi (terapis: jadwal & sesi).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne } from '../../db/pool.js';
import { ok, created, paramId, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { BadRequest, NotFound } from '../../core/errors.js';
import { maskPribadi } from '../../core/mask.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { assertAksesKunjungan, assertAksesPasien, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { formatDate } from '../../utils/date.js';
import * as svc from './rehab.service.js';

const router = Router();
router.use(requireAuth);
const lihat = requirePermission('rehab.lihat', 'rehab.asesmen', 'rehab.terapi');
const asesmen = requirePermission('rehab.asesmen');
const terapi = requirePermission('rehab.terapi', 'rehab.asesmen');
const scopeUnit = (req) => (isUnitRestricted(req.user) ? req.user.unitIds.map(Number) : null);

/** Akses program = akses kunjungan asesmennya (pasien rahasia, pembatasan unit, log akses). */
async function aksesProgram(req, id, aksi) {
  const pr = await queryOne('SELECT pr.kunjungan_id, k.pasien_id, k.unit_id FROM kfr_program pr JOIN kunjungan k ON k.id = pr.kunjungan_id WHERE pr.id = ?', [id]);
  if (!pr) throw NotFound('Program rehabilitasi medik');
  await assertAksesKunjungan(req.user, { id: pr.kunjungan_id, pasien_id: pr.pasien_id, unit_id: pr.unit_id }, { aksi, req, sumber: 'Rehabilitasi medik' });
}

const JENIS_TERAPI = z.enum(['FISIOTERAPI', 'OKUPASI', 'WICARA', 'ORTOTIK_PROSTETIK', 'PSIKOLOGI', 'SOSIAL_MEDIK', 'LAINNYA']);
const itemTerapi = z.object({ jenis: JENIS_TERAPI, modalitas: zx.str(150, 'Modalitas/latihan wajib diisi'), dosis: zx.optStr(150), layanan_id: zx.optId() });
const nyeri = zx.optNum(z.number().int().min(0).max(10));
const numOpt = (min, max) => zx.optNum(z.number().int().min(min).max(max));

router.get('/layanan', lihat, async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 60) : '';
  const rows = await query(
    `SELECT id AS value, CONCAT(kode, ' — ', nama) AS label, kode, nama, kategori FROM layanan
      WHERE aktif = 1 AND deleted_at IS NULL AND (kode LIKE 'KFR-%' OR kategori = 'TINDAKAN') ${q ? 'AND (kode LIKE ? OR nama LIKE ?)' : ''}
      ORDER BY (kode LIKE 'KFR-%') DESC, nama LIMIT 50`,
    q ? [`%${q}%`, `%${q}%`] : [],
  );
  return ok(res, rows);
});

// ---- Program ------------------------------------------------------------------
const programSchema = z.object({
  kunjungan_id: zx.id('Kunjungan wajib dipilih'),
  dokter_id: zx.optId(),
  tanggal_asesmen: z.preprocess((v) => (v === '' ? undefined : v), zx.datetimeLalu().optional()),
  anamnesis: zx.optStr(5000),
  pemeriksaan_fisik: zx.optStr(5000),
  icd10_kode: z.preprocess((v) => (v === '' ? null : v), z.string().trim().toUpperCase().max(10).nullable().optional()),
  diagnosis_medis: zx.optStr(255),
  diagnosis_fungsi: zx.str(5000, 'Diagnosis fungsi wajib diisi'),
  keterbatasan_aktivitas: zx.optStr(5000),
  hambatan_partisipasi: zx.optStr(5000),
  faktor_lingkungan: zx.optStr(5000),
  pemeriksaan_penunjang: zx.optStr(5000),
  tujuan_jangka_pendek: zx.str(5000, 'Tujuan jangka pendek wajib diisi'),
  tujuan_jangka_panjang: zx.optStr(5000),
  program_terapi: z.array(itemTerapi).min(1, 'Minimal satu program terapi').max(20),
  tata_laksana_icd9: z.preprocess((v) => (v === '' ? null : v), z.string().trim().regex(/^\d{2}(\.\d{1,2})?(\s*,\s*\d{2}(\.\d{1,2})?)*$/, 'Kode ICD-9-CM dipisah koma, mis. 93.39, 93.11').max(100).nullable().optional()),
  frekuensi_per_minggu: zx.num(z.number().int().min(1).max(14)).default(2),
  jumlah_sesi_rencana: zx.num(z.number().int().min(1).max(200)).default(8),
  evaluasi_tiap_sesi: zx.num(z.number().int().min(0).max(100)).default(8),
  edukasi: zx.optStr(5000),
  perhatian: zx.optStr(500),
  suspek_pak: zx.bool().default(false),
});

router.get('/program', lihat, validate({ query: z.object({ status: z.enum(['AKTIF', 'SELESAI', 'DIHENTIKAN']).optional(), q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).default(1) }) }), async (req, res) => {
  const { status, q, page } = req.validQuery;
  const limit = 50;
  const { rows, total } = await svc.listProgram({ status, q, page, limit, unitIdsScope: scopeUnit(req) });
  return ok(res, maskPribadi(rows, req.user), pageMeta({ page, limit }, total));
});

router.post('/program', asesmen, validate({ body: programSchema }), async (req, res) => {
  const k = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [req.body.kunjungan_id]);
  if (!k) throw NotFound('Kunjungan');
  await assertAksesKunjungan(req.user, k, { aksi: 'TULIS', req, sumber: 'Asesmen KFR' });
  const id = await svc.buatProgram(req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'kfr_program', entitasId: id, data: req.body });
  return created(res, await svc.getProgram(id));
});

router.get('/program/:id', lihat, async (req, res) => {
  const id = paramId(req);
  await aksesProgram(req, id, 'BACA');
  return ok(res, await svc.getProgram(id));
});

const { kunjungan_id: _abaikan, ...ubahShape } = programSchema.shape;
router.patch('/program/:id', asesmen, validate({ body: partialUpdate(z.object(ubahShape)) }), async (req, res) => {
  const id = paramId(req);
  await aksesProgram(req, id, 'TULIS');
  await svc.ubahProgram(id, req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'kfr_program', entitasId: id, data: req.body });
  return ok(res, await svc.getProgram(id));
});

const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((s) => s.length >= 3, 'Alasan minimal 3 karakter') });
router.post('/program/:id/hentikan', asesmen, validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  await aksesProgram(req, id, 'TULIS');
  await svc.hentikanProgram(id, req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'kfr_program', entitasId: id, data: { status: 'DIHENTIKAN', alasan: req.body.alasan } });
  return ok(res, await svc.getProgram(id));
});

const jadwalSchema = z.object({
  tanggal_mulai: zx.date(),
  hari: z.array(zx.num(z.number().int().min(1).max(7))).min(1, 'Pilih minimal satu hari').max(7),
  jumlah: zx.num(z.number().int().min(1).max(60)),
  jam: z.preprocess((v) => (v === '' ? null : v), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Format jam HH:mm (00:00–23:59)').nullable().optional()),
});
router.post('/program/:id/jadwal', terapi, validate({ body: jadwalSchema }), async (req, res) => {
  const id = paramId(req);
  await aksesProgram(req, id, 'TULIS');
  if (req.body.tanggal_mulai < formatDate()) throw BadRequest('Tanggal mulai tidak boleh sebelum hari ini');
  const out = await svc.buatJadwal(id, req.body);
  await audit(req, { aksi: 'CREATE', entitas: 'kfr_sesi', data: { program_id: id, ...out } });
  return ok(res, out);
});

const sesiSchema = z
  .object({
    kunjungan_id: zx.id('Kunjungan pelayanan wajib dipilih'),
    terapis_id: zx.optId(),
    layanan_id: zx.optId(),
    tindakan: z.array(z.object({ jenis: JENIS_TERAPI, modalitas: zx.str(150), durasi_menit: numOpt(1, 240) })).min(1, 'Minimal satu tindakan/modalitas').max(20),
    durasi_menit: numOpt(1, 480),
    skala_nyeri: z.enum(['NRS', 'VAS']).default('NRS'),
    nyeri_sebelum: nyeri,
    nyeri_sesudah: nyeri,
    respon: z.enum(['MEMBAIK', 'TETAP', 'MEMBURUK']).nullable().optional(),
    catatan: zx.optStr(5000),
  });

router.post('/program/:id/sesi', terapi, validate({ body: sesiSchema }), async (req, res) => {
  const id = paramId(req);
  await aksesProgram(req, id, 'TULIS');
  const out = await svc.selesaikanSesi(id, null, req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'kfr_sesi', entitasId: out.id, data: { program_id: id, ...req.body, ...out } });
  return created(res, await svc.getProgram(id));
});

const evaluasiSchema = z.object({
  dokter_id: zx.optId(),
  hasil: zx.str(5000, 'Hasil evaluasi wajib diisi'),
  capaian_tujuan: z.enum(['TERCAPAI', 'SEBAGIAN', 'BELUM']),
  keputusan: z.enum(['LANJUT', 'MODIFIKASI', 'SELESAI', 'RUJUK']),
  tambahan_sesi: numOpt(0, 100),
  program_baru: z.array(itemTerapi).max(20).optional(),
  catatan: zx.optStr(5000),
});
router.post('/program/:id/evaluasi', asesmen, validate({ body: evaluasiSchema }), async (req, res) => {
  const id = paramId(req);
  await aksesProgram(req, id, 'TULIS');
  const eid = await svc.evaluasi(id, req.body, req.user);
  await audit(req, { aksi: 'CREATE', entitas: 'kfr_evaluasi', entitasId: eid, data: req.body });
  return created(res, await svc.getProgram(id));
});

router.get('/pasien/:pid/program', lihat, async (req, res) => {
  const pid = paramId(req, 'pid');
  await assertAksesPasien(req.user, pid, { req, sumber: 'Program rehabilitasi medik' });
  return ok(res, await svc.programPasien(pid));
});

/** Pilihan kunjungan pasien yang masih bisa ditagih sesi (belum batal; selesai ≤ 48 jam). */
router.get('/pasien/:pid/kunjungan', lihat, async (req, res) => {
  const pid = paramId(req, 'pid');
  await assertAksesPasien(req.user, pid, { req, sumber: 'Program rehabilitasi medik' });
  const rows = await query(
    `SELECT k.id AS value, CONCAT(k.no_registrasi, ' — ', u.nama, ' (', k.jenis, ', ', k.status, ')') AS label
       FROM kunjungan k JOIN unit u ON u.id = k.unit_id
      WHERE k.pasien_id = ? AND k.status <> 'BATAL' AND (k.status <> 'SELESAI' OR k.waktu_selesai >= NOW() - INTERVAL 48 HOUR)
      ORDER BY k.waktu_daftar DESC LIMIT 20`,
    [pid],
  );
  return ok(res, rows);
});

// ---- Sesi ---------------------------------------------------------------------
router.get('/sesi', lihat, validate({ query: z.object({ tanggal: zx.optDate() }) }), async (req, res) =>
  ok(res, maskPribadi(await svc.sesiHarian(req.validQuery.tanggal ?? formatDate(), scopeUnit(req)), req.user)),
);

async function programDariSesi(req, sesiId) {
  const s = await queryOne('SELECT program_id FROM kfr_sesi WHERE id = ?', [sesiId]);
  if (!s) throw NotFound('Sesi terapi');
  await aksesProgram(req, s.program_id, 'TULIS');
  return s.program_id;
}

router.post('/sesi/:id/selesai', terapi, validate({ body: sesiSchema }), async (req, res) => {
  const sid = paramId(req);
  const pid = await programDariSesi(req, sid);
  const out = await svc.selesaikanSesi(pid, sid, req.body, req.user);
  await audit(req, { aksi: 'UPDATE', entitas: 'kfr_sesi', entitasId: sid, data: { status: 'SELESAI', ...req.body, ...out } });
  return ok(res, await svc.getProgram(pid));
});

router.post('/sesi/:id/batal', terapi, validate({ body: alasanSchema.extend({ status: z.enum(['BATAL', 'TIDAK_HADIR']).default('BATAL') }) }), async (req, res) => {
  const sid = paramId(req);
  const pid = await programDariSesi(req, sid);
  await svc.batalSesi(sid, req.body.status, req.body.alasan);
  await audit(req, { aksi: 'UPDATE', entitas: 'kfr_sesi', entitasId: sid, data: req.body });
  return ok(res, await svc.getProgram(pid));
});

router.get('/rekap', lihat, validate({ query: z.object({ dari: zx.date(), sampai: zx.date() }) }), async (req, res) => {
  const { dari, sampai } = req.validQuery;
  if (sampai < dari) throw BadRequest('Tanggal akhir sebelum tanggal awal');
  return ok(res, await svc.rekap(dari, sampai));
});

export default { prefix: '/rehab-medik', router };
