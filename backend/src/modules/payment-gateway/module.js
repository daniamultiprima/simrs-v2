/**
 * PEMBAYARAN ONLINE (PAYMENT GATEWAY) — /api/v1/payment-gateway
 *
 * Webhook (PUBLIK, dipanggil server provider — tanpa cookie, tanpa header CSRF):
 *   POST /payment-gateway/webhook/midtrans     signature_key SHA-512
 *   POST /payment-gateway/webhook/xendit       header x-callback-token
 *   POST /payment-gateway/webhook/stripe       header Stripe-Signature (HMAC body mentah)
 *   POST /payment-gateway/webhook/snap/v1.0/…   bank standar SNAP BI: token B2B (RSA) + HMAC_SHA512 (snap.webhook.js)
 * Kasir (login petugas):
 *   GET  /payment-gateway/opsi                       provider & metode yang aktif
 *   GET  /payment-gateway/transaksi?status=&tanggal=&provider=&tagihan_id=   monitoring
 *   POST /payment-gateway/tagihan/:id                { provider, metode } → buat QRIS / link (nominal = sisa tagihan)
 *   GET  /payment-gateway/transaksi/:id              status (cek ke provider bila masih menunggu)
 *   POST /payment-gateway/transaksi/:id/cek          paksa cek status ke provider
 *   POST /payment-gateway/transaksi/:id/batal        batalkan yang belum dibayar
 *   GET  /payment-gateway/transaksi/:id/qr           gambar QR (bila provider tidak memberi qr_string)
 * EDC/ECR kasir → edc.routes.js (/payment-gateway/edc/…): kirim nominal ke terminal, approval code otomatis.
 * Portal pasien → lihat pg.portal.js (dipasang di /portal/pembayaran-online karena cookie portal ber-path /api/v1/portal).
 *
 * KEAMANAN:
 *  - Kredensial hanya dari brankas integrasi (AES-256-GCM), tidak pernah dikirim ke browser / dicatat.
 *  - Nominal selalu dihitung server dari sisa tagihan.
 *  - Webhook: verifikasi tanda tangan/token constant-time → cari transaksi → status resmi diambil ulang
 *    dari API provider → putuskan() (idempoten, nominal wajib sama) → dicatat lewat jalur kasir.
 */
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { query, queryOne } from '../../db/pool.js';
import { ok, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { AppError, NotFound } from '../../core/errors.js';
import { onEvent } from '../../core/events.js';
import { getIntegrasi, logIntegrasi, registerTester } from '../../core/integrasi.js';
import { validate } from '../../middlewares/validate.js';
import { idempotent } from '../../middlewares/idempotency.js';
import { requireAuth, requirePermission } from '../../middlewares/auth.js';
import { guardKunjungan } from '../kunjungan/kunjungan.helpers.js';
import { PROVIDERS, WEBHOOK_PROVIDER, getProvider } from './providers/index.js';
import { POLA_ORDER } from './pg.core.js';
import * as svc from './pg.service.js';
import { buatSchema, createLimiter, kirimGambarQr } from './pg.shared.js';
import { snapRouter } from './snap.webhook.js';
import { edcRouter } from './edc.routes.js';

const router = Router();

// Respons pembayaran tidak boleh di-cache proxy/browser.
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Uji koneksi di Konsol Sistem → Integrasi.
for (const p of Object.values(PROVIDERS)) {
  registerTester(p.integrasi, async (cfg) => {
    if (!p.metode(cfg).length) return { ok: false, pesan: 'Belum ada metode yang diaktifkan (QRIS / halaman pembayaran)' };
    return p.test(cfg, { log: (e) => logIntegrasi(e) });
  });
}

// =============================================================================
// WEBHOOK
// =============================================================================
const webhookLimiter = rateLimit({
  windowMs: 60_000,
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, error: { code: 'TOO_MANY_REQUESTS', message: 'Terlalu banyak notifikasi' } },
});

const reqLite = (req) => ({ ip: req.ip, id: req.id, user: null });

// Notifikasi bank standar SNAP BI (VA & QRIS) — sebelum /webhook/:provider (path bertingkat /v1.0/…).
router.use('/webhook/snap', snapRouter);

router.post('/webhook/:provider', webhookLimiter, async (req, res) => {
  const started = Date.now();
  const kodeProvider = Object.hasOwn(WEBHOOK_PROVIDER, req.params.provider) ? WEBHOOK_PROVIDER[req.params.provider] : null;
  if (!kodeProvider) throw NotFound('Webhook');
  const adapter = getProvider(kodeProvider);
  const log = (e) => logIntegrasi({ kode: adapter.integrasi, arah: 'MASUK', method: 'POST', endpoint: req.originalUrl, durasiMs: Date.now() - started, ...e });

  const cfg = await getIntegrasi(adapter.integrasi);
  if (!cfg.aktif) {
    await log({ statusHttp: 503, pesan: 'Integrasi nonaktif' });
    throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Integrasi pembayaran tidak aktif');
  }
  if (!Buffer.isBuffer(req.rawBody) || req.rawBody.length === 0) {
    await log({ statusHttp: 415, pesan: 'Body bukan application/json' });
    throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Gunakan Content-Type: application/json');
  }
  if (req.rawBody.length > 256 * 1024) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Notifikasi terlalu besar');

  let v;
  try {
    v = adapter.verifyWebhook(cfg, { rawBody: req.rawBody, headers: req.headers });
  } catch (err) {
    // Jangan catat isi body/header (bisa berisi tanda tangan) — cukup alasan & IP.
    await log({ statusHttp: err.status ?? 401, pesan: `Ditolak: ${err.message} (IP ${req.ip})` });
    throw err;
  }

  // Cari transaksi milik SIMRS: utamakan order_id buatan kita, lalu ref provider.
  let trx = null;
  if (v.orderId && POLA_ORDER.test(v.orderId)) trx = await queryOne('SELECT * FROM pembayaran_online WHERE order_id = ? AND provider = ?', [v.orderId, adapter.kode]);
  if (!trx && v.refProvider) trx = await queryOne('SELECT * FROM pembayaran_online WHERE provider = ? AND ref_provider = ?', [adapter.kode, String(v.refProvider).slice(0, 100)]);
  if (!trx) {
    // Event bukan milik SIMRS (akun provider dipakai aplikasi lain / event non-pembayaran) → akui agar tidak diulang.
    await log({ statusHttp: 200, kodeRespon: 'ABAIKAN', pesan: `Event ${v.event || '-'} tanpa transaksi SIMRS yang cocok` });
    return ok(res, { diterima: true });
  }
  if (adapter.kode !== 'XENDIT' && v.refProvider && trx.ref_provider && v.refProvider !== trx.ref_provider) {
    await log({ statusHttp: 200, kodeRespon: 'ABAIKAN', pesan: `Ref provider tidak cocok untuk ${trx.order_id}` });
    return ok(res, { diterima: true });
  }

  // DEFENSE IN DEPTH: isi webhook hanya pemicu — status & nominal resmi diambil dari API provider.
  let h;
  try {
    h = await adapter.getStatus(cfg, trx, { log: (e) => logIntegrasi(e) });
  } catch (err) {
    await log({ statusHttp: 503, pesan: `Cek status gagal: ${err.message}` });
    throw new AppError(503, 'CEK_STATUS_GAGAL', 'Status belum dapat dipastikan, kirim ulang nanti');
  }
  const r = await svc.terapkanStatus(trx.id, h, { sumber: 'WEBHOOK', webhook: v.body, req: reqLite(req) });
  await log({ statusHttp: 200, kodeRespon: r.aksi, pesan: `${trx.order_id}: ${v.event || '-'} → ${r.status}${r.alasan ? ` (${r.alasan})` : ''}` });
  return ok(res, { diterima: true });
});

// =============================================================================
// KASIR
// =============================================================================
const kasir = Router();
kasir.use(requireAuth);

// KEAMANAN: akses tagihan mengikuti akses kunjungannya (sama dengan modul billing).
const guardTagihan = guardKunjungan('id', {
  resolve: async (req) => (await queryOne('SELECT kunjungan_id FROM tagihan WHERE id = ?', [Number(req.params.id)]))?.kunjungan_id,
});
const guardTrx = guardKunjungan('id', {
  resolve: async (req) =>
    (await queryOne('SELECT t.kunjungan_id FROM pembayaran_online po JOIN tagihan t ON t.id = po.tagihan_id WHERE po.id = ?', [Number(req.params.id)]))?.kunjungan_id,
});

kasir.get('/opsi', requirePermission('kasir.lihat'), async (_req, res) => ok(res, await svc.opsi()));

kasir.get('/transaksi', requirePermission('kasir.lihat'), async (req, res) => ok(res, await svc.daftar(req.query)));

kasir.post('/tagihan/:id', requirePermission('kasir.bayar'), createLimiter, idempotent(), guardTagihan, validate({ body: buatSchema }), async (req, res) => {
  const t = await svc.buatTransaksi({ tagihanId: paramId(req), provider: req.body.provider, metode: req.body.metode, sumber: 'KASIR', penggunaId: req.user.id, req });
  return ok(res, svc.publik(t, { lengkap: true }));
});

kasir.get('/transaksi/:id', requirePermission('kasir.lihat'), guardTrx, async (req, res) => {
  const t = await svc.cekStatus(await svc.getTrx(paramId(req)), { penggunaId: req.user.id });
  return ok(res, svc.publik(t, { lengkap: true }));
});

kasir.post('/transaksi/:id/cek', requirePermission('kasir.bayar'), guardTrx, async (req, res) => {
  const t = await svc.cekStatus(await svc.getTrx(paramId(req)), { paksa: true, penggunaId: req.user.id });
  await audit(req, { aksi: 'UPDATE', entitas: 'pembayaran_online', entitasId: t.id, data: { cek_status: t.status } });
  return ok(res, svc.publik(t, { lengkap: true }));
});

kasir.post('/transaksi/:id/batal', requirePermission('kasir.bayar'), guardTrx, async (req, res) => {
  const t = await svc.batalkan(paramId(req), { req, penggunaId: req.user.id, alasan: 'Dibatalkan kasir' });
  return ok(res, svc.publik(t, { lengkap: true }));
});

kasir.get('/transaksi/:id/qr', requirePermission('kasir.lihat'), guardTrx, async (req, res) => kirimGambarQr(await svc.getTrx(paramId(req)), res));

// EDC/ECR kasir (perlu login).
kasir.use(edcRouter);

router.use(kasir);

// Pembayaran kasir GATEWAY dibatalkan (koreksi) → tandai transaksi online untuk ditinjau (refund manual).
onEvent('pembayaran.batal', async ({ pembayaranId }) => {
  const r = await query(
    "UPDATE pembayaran_online SET status = 'PERLU_TINJAU', catatan = 'Pembayaran kasir dibatalkan — lakukan refund di dashboard provider bila dana dikembalikan' WHERE pembayaran_id = ? AND status = 'DIBAYAR'",
    [pembayaranId],
  );
  if (r.affectedRows) await audit(null, { aksi: 'UPDATE', entitas: 'pembayaran_online', data: { pembayaran_id: pembayaranId, status: 'PERLU_TINJAU', alasan: 'pembayaran dibatalkan' } });
});

svc.startWorker();

export default { prefix: '/payment-gateway', router };
