/**
 * BRIDGING TPA / ASURANSI SWASTA HOST-TO-HOST — /api/v1/tpa  (ANALISIS-GAP-2026-NOV N3-05)
 *
 *   GET    /tpa/slot                              slot koneksi TPA_1..6 (status integrasi & pemakai)
 *   GET    /tpa/mitra  POST /tpa/mitra            master TPA
 *   GET    /tpa/mitra/:id  PATCH  DELETE          detail / ubah / hapus (soft)
 *   PUT    /tpa/mitra/:id/penjamin                petakan penjamin (kode payor) ke TPA
 *   DELETE /tpa/mitra/:id/penjamin/:pid
 *   GET    /tpa/penjamin/:penjaminId/info         penjamin lewat TPA? (pendaftaran/kasir)
 *   POST   /tpa/eligibilitas                      cek eligibilitas peserta
 *   GET    /tpa/eligibilitas/pasien/:pasienId     riwayat cek eligibilitas
 *   GET    /tpa/kasus  POST /tpa/kasus            worklist / buka kasus GL per kunjungan & penjamin
 *   GET    /tpa/kasus/:id                         detail + transaksi + angka tagihan/kontrak
 *   GET    /tpa/kunjungan/:kunjunganId            kasus TPA sebuah kunjungan (panel kasir)
 *   POST   /tpa/kasus/:id/gl-awal | tambahan | final | klaim | batal
 *   GET    /tpa/fast-track                        pasien RI lewat TPA: status GL/LOG final menjelang pulang
 *   GET    /tpa/transaksi                         log transaksi ke TPA
 *   POST   /tpa/transaksi/:id/cek-status          cek status ke TPA (host-to-host)
 *   POST   /tpa/transaksi/:id/keputusan           catat keputusan TPA manual (TPA tanpa koneksi)
 *   POST   /tpa/webhook/:slot                     PUBLIK — notifikasi TPA bertanda tangan HMAC (rate limit)
 *
 * Kontrak adapter & asumsi integrasi: tpa.adapter.js. Angka penjaminan dibaca dari modul kontrak/billing.
 */
import { Router } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { ok, created, paramId, pageMeta } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { AppError, Forbidden, NotFound } from '../../core/errors.js';
import { jadwalkanPekerja } from '../../core/pekerja.js';
import { query } from '../../db/pool.js';
import { hasPermission } from '../../config/permissions.js';
import { validate } from '../../middlewares/validate.js';
import { idempotent } from '../../middlewares/idempotency.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { SLOT } from './tpa.adapter.js';
import * as svc from './tpa.service.js';

const router = Router();

// =============================================================================
// WEBHOOK PUBLIK (sebelum requireAuth) — mesin-ke-mesin, diautentikasi HMAC per permintaan.
// =============================================================================
const webhookLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak notifikasi' } },
});

router.post('/webhook/:slot', webhookLimiter, async (req, res) => {
  const slot = String(req.params.slot);
  if (!SLOT.includes(slot)) throw NotFound('Webhook');
  if (!Buffer.isBuffer(req.rawBody) || req.rawBody.length === 0) throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Gunakan Content-Type: application/json');
  if (req.rawBody.length > 256 * 1024) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Notifikasi terlalu besar');
  const h = await svc.prosesWebhook(slot, { rawBody: req.rawBody, headers: req.headers, ip: req.ip });
  return ok(res, { diterima: true, hasil: h.hasil });
});

router.use(requireAuth);

const LIHAT = ['tpa.lihat', 'tpa.ajukan', 'tpa.klaim', 'tpa.kelola'];
const JENIS_LAYANAN = z.enum(['RJ', 'IGD', 'RI']);
const STATUS_KASUS = ['BARU', 'GL_MENUNGGU', 'GL_DISETUJUI', 'GL_DITOLAK', 'FINAL_MENUNGGU', 'FINAL_DISETUJUI', 'FINAL_DITOLAK', 'KLAIM_MENUNGGU', 'KLAIM_DITERIMA', 'KLAIM_DITOLAK', 'BATAL'];
const STATUS_TRX = ['MENGIRIM', 'MENUNGGU', 'DISETUJUI', 'DISETUJUI_SEBAGIAN', 'DITOLAK', 'GAGAL_KIRIM', 'DIBATALKAN'];
const uang = (pesan = 'Nominal wajib diisi') => zx.num(z.number().int('Nominal harus rupiah bulat').positive('Harus lebih dari 0').max(999_999_999_999), pesan);
const pagingQuery = { page: zx.numOr(1, z.number().int().min(1)), limit: zx.numOr(20, z.number().int().min(1).max(100)) };

// =============================================================================
// MASTER TPA
// =============================================================================
const mitraSchema = z.object({
  kode: z.string({ error: 'Kode wajib diisi' }).trim().toUpperCase().regex(/^[A-Z0-9_-]{2,20}$/, 'Kode 2–20 huruf besar/angka/-/_'),
  nama: zx.str(120, 'Nama TPA wajib diisi'),
  slot_integrasi: z.preprocess((v) => (v === '' ? null : v), z.enum(SLOT).nullable().optional()).default(null),
  metode_status: z.enum(['WEBHOOK', 'POLLING', 'KEDUANYA']).default('KEDUANYA'),
  interval_polling_menit: zx.numOr(15, z.number().int().min(1, 'Minimal 1 menit').max(1440, 'Maksimal 1440 menit')),
  ambang_tambahan_persen: zx.numOr(80, z.number().int().min(50, 'Minimal 50%').max(100, 'Maksimal 100%')),
  wajib_gl_ri: zx.bool().default(true),
  kontak: zx.optStr(255),
  catatan: zx.optStr(500),
  aktif: zx.bool().default(true),
});

router.get('/slot', requirePermission('tpa.kelola', 'tpa.lihat'), async (_req, res) => {
  const [integrasi, mitra] = await Promise.all([
    query('SELECT kode, aktif, mode FROM integrasi WHERE kode IN (?)', [SLOT]),
    query('SELECT id, nama, slot_integrasi FROM tpa_mitra WHERE slot_integrasi IS NOT NULL AND deleted_at IS NULL'),
  ]);
  return ok(
    res,
    SLOT.map((s) => {
      const i = integrasi.find((r) => r.kode === s);
      const m = mitra.find((r) => r.slot_integrasi === s);
      return { slot: s, aktif: Boolean(i?.aktif), mode: i?.mode ?? null, dipakai: m ? { id: m.id, nama: m.nama } : null };
    }),
  );
});

router.get('/mitra', requirePermission(...LIHAT), async (_req, res) => ok(res, await svc.daftarMitra()));
router.post('/mitra', requirePermission('tpa.kelola'), validate({ body: mitraSchema }), async (req, res) => {
  const id = await svc.buatMitra(req.body, req.user.id);
  await audit(req, { aksi: 'CREATE', entitas: 'tpa_mitra', entitasId: id, data: req.body });
  return created(res, await svc.getMitra(id));
});
router.get('/mitra/:id', requirePermission(...LIHAT), async (req, res) => ok(res, await svc.getMitra(paramId(req))));
router.patch('/mitra/:id', requirePermission('tpa.kelola'), validate({ body: partialUpdate(mitraSchema) }), async (req, res) => {
  await svc.ubahMitra(paramId(req), req.body, req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'tpa_mitra', entitasId: paramId(req), data: req.body });
  return ok(res, await svc.getMitra(paramId(req)));
});
router.delete('/mitra/:id', requirePermission('tpa.kelola'), async (req, res) => {
  await svc.hapusMitra(paramId(req));
  await audit(req, { aksi: 'DELETE', entitas: 'tpa_mitra', entitasId: paramId(req) });
  return ok(res, { id: paramId(req) });
});

const pemetaanSchema = z.object({
  penjamin_id: zx.id('Penjamin wajib dipilih'),
  kode_payor: z.string({ error: 'Kode payor wajib diisi' }).trim().min(1, 'Kode payor wajib diisi').max(40).regex(/^[A-Za-z0-9._\-/]+$/, 'Kode payor hanya huruf/angka/.-_/'),
  kode_provider: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(40).regex(/^[A-Za-z0-9._\-/]+$/, 'Kode provider hanya huruf/angka/.-_/').nullable().optional()),
  aktif: zx.bool().default(true),
});
router.put('/mitra/:id/penjamin', requirePermission('tpa.kelola'), validate({ body: pemetaanSchema }), async (req, res) => {
  await svc.simpanPemetaan(paramId(req), req.body);
  await audit(req, { aksi: 'UPDATE', entitas: 'tpa_penjamin', entitasId: paramId(req), data: req.body });
  return ok(res, await svc.getMitra(paramId(req)));
});
router.delete('/mitra/:id/penjamin/:pid', requirePermission('tpa.kelola'), async (req, res) => {
  await svc.hapusPemetaan(paramId(req), paramId(req, 'pid'));
  await audit(req, { aksi: 'DELETE', entitas: 'tpa_penjamin', entitasId: paramId(req, 'pid'), data: { tpa_id: paramId(req) } });
  return ok(res, await svc.getMitra(paramId(req)));
});

// =============================================================================
// ELIGIBILITAS
// =============================================================================
router.get('/penjamin/:penjaminId/info', requirePermission(...LIHAT, 'tpa.eligibilitas', 'pendaftaran.lihat', 'kasir.lihat'), async (req, res) =>
  ok(res, await svc.infoPenjamin(paramId(req, 'penjaminId'))),
);

const eligibilitasSchema = z.object({
  pasien_id: zx.id('Pasien wajib dipilih'),
  penjamin_id: zx.id('Penjamin wajib dipilih'),
  kunjungan_id: zx.optId(),
  jenis_layanan: JENIS_LAYANAN,
  no_peserta: zx.optStr(60),
  // TPA tanpa koneksi host-to-host: hasil cek dari portal/telepon TPA dicatat petugas.
  manual: z
    .object({
      eligible: zx.bool(),
      ref_tpa: zx.optStr(80),
      plan: zx.optStr(150),
      sisa_limit: zx.optNum(z.number().int().min(0).max(999_999_999_999)),
      catatan: zx.optStr(255),
    })
    .optional(),
});
router.post('/eligibilitas', requirePermission('tpa.eligibilitas'), validate({ body: eligibilitasSchema }), async (req, res) => ok(res, await svc.cekEligibilitas(req, req.body)));
router.get('/eligibilitas/pasien/:pasienId', requirePermission(...LIHAT, 'tpa.eligibilitas'), async (req, res) => ok(res, await svc.riwayatEligibilitas(req, paramId(req, 'pasienId'))));

// =============================================================================
// KASUS & PENGAJUAN
// =============================================================================
const worklistQuery = z.object({
  ...pagingQuery,
  status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(STATUS_KASUS).optional()),
  tpa_id: zx.optId(),
  jenis_layanan: z.preprocess((v) => (v === '' ? undefined : v), JENIS_LAYANAN.optional()),
  aktif: zx.bool().optional(),
  q: z.string().trim().max(100).optional(),
});
router.get('/kasus', requirePermission(...LIHAT), validate({ query: worklistQuery }), async (req, res) => {
  const { rows, total } = await svc.worklist(req.user, req.validQuery);
  return ok(res, rows, pageMeta(req.validQuery, total));
});

const kasusSchema = z.object({ kunjungan_id: zx.id('Kunjungan wajib dipilih'), penjamin_id: zx.optId(), no_peserta: zx.optStr(60), catatan: zx.optStr(500) });
router.post('/kasus', requirePermission('tpa.ajukan'), validate({ body: kasusSchema }), async (req, res) => created(res, await svc.bukaKasus(req, req.body)));
router.get('/kasus/:id', requirePermission(...LIHAT), async (req, res) => ok(res, await svc.detailKasus(req, paramId(req))));
router.get('/kunjungan/:kunjunganId', requirePermission(...LIHAT, 'kasir.lihat'), async (req, res) => ok(res, await svc.kasusKunjungan(req, paramId(req, 'kunjunganId'))));

const glAwalSchema = z.object({ estimasi_biaya: uang('Estimasi biaya wajib diisi'), estimasi_id: zx.optId(), catatan: zx.optStr(500) });
const tambahanSchema = z.object({ nilai_tambahan: uang('Nilai tambahan wajib diisi'), alasan: zx.str(500, 'Alasan tambahan wajib diisi') });
const finalSchema = z.object({ tanggal_pulang: zx.optDate(), catatan: zx.optStr(500) });
const klaimSchema = z.object({ catatan: zx.optStr(500) });

router.post('/kasus/:id/gl-awal', requirePermission('tpa.ajukan'), idempotent(), validate({ body: glAwalSchema }), async (req, res) => ok(res, await svc.ajukan(req, paramId(req), 'GL_AWAL', req.body)));
router.post('/kasus/:id/tambahan', requirePermission('tpa.ajukan'), idempotent(), validate({ body: tambahanSchema }), async (req, res) => ok(res, await svc.ajukan(req, paramId(req), 'TAMBAHAN', req.body)));
router.post('/kasus/:id/final', requirePermission('tpa.ajukan'), idempotent(), validate({ body: finalSchema }), async (req, res) => ok(res, await svc.ajukan(req, paramId(req), 'FINAL', req.body)));
router.post('/kasus/:id/klaim', requirePermission('tpa.klaim'), idempotent(), validate({ body: klaimSchema }), async (req, res) => ok(res, await svc.ajukan(req, paramId(req), 'KLAIM', req.body)));
router.post(
  '/kasus/:id/batal',
  requirePermission('tpa.ajukan'),
  validate({ body: z.object({ alasan: z.string({ error: 'Alasan wajib diisi' }).trim().min(5, 'Alasan minimal 5 karakter').max(255) }) }),
  async (req, res) => ok(res, await svc.batalKasus(req, paramId(req), req.body.alasan)),
);

router.get('/fast-track', requirePermission(...LIHAT), validate({ query: z.object({ hanya_rencana_pulang: zx.bool().optional() }) }), async (req, res) => ok(res, await svc.fastTrack(req.user, req.validQuery)));

const logQuery = z.object({
  ...pagingQuery,
  status: z.preprocess((v) => (v === '' ? undefined : v), z.enum(STATUS_TRX).optional()),
  jenis: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['GL_AWAL', 'TAMBAHAN', 'FINAL', 'KLAIM', 'BATAL']).optional()),
  tpa_id: zx.optId(),
});
router.get('/transaksi', requirePermission(...LIHAT), validate({ query: logQuery }), async (req, res) => {
  const { rows, total } = await svc.logTransaksi(req.user, req.validQuery);
  return ok(res, rows, pageMeta(req.validQuery, total));
});

router.post('/transaksi/:id/cek-status', requirePermission('tpa.ajukan', 'tpa.klaim'), async (req, res) => {
  const id = paramId(req);
  const t = await svc.transaksiDenganAkses(req, id);
  const h = await svc.cekStatus(t.id, { sumber: 'CEK_MANUAL', userId: req.user.id });
  return ok(res, h);
});

const keputusanSchema = z
  .object({
    status: z.enum(['DISETUJUI', 'DITOLAK']),
    ref_tpa: zx.optStr(80),
    nilai_disetujui: zx.optNum(z.number().int('Nominal harus rupiah bulat').min(0).max(999_999_999_999)),
    catatan: zx.optStr(500),
  })
  .refine((d) => d.status !== 'DITOLAK' || (d.catatan && d.catatan.length >= 3), { path: ['catatan'], message: 'Alasan penolakan wajib diisi' });
router.post('/transaksi/:id/keputusan', requirePermission('tpa.ajukan', 'tpa.klaim'), validate({ body: keputusanSchema }), async (req, res) => {
  const t = await svc.transaksiDenganAkses(req, paramId(req));
  // Keputusan klaim hanya oleh pemegang izin klaim; GL/LOG oleh pemegang izin ajukan.
  if (!hasPermission(req.user.izin, t.jenis === 'KLAIM' ? 'tpa.klaim' : 'tpa.ajukan')) throw Forbidden();
  return ok(res, await svc.keputusanManual(req, t.id, req.body));
});

// Polling status ke TPA (metode POLLING/KEDUANYA) — satu instans per putaran (kunci MySQL).
if (process.env.NODE_ENV !== 'test') jadwalkanPekerja('tpa-status', 60_000, () => svc.putaranPolling(), { awalMs: 30_000 });

export default { prefix: '/tpa', router };
