/**
 * ADAPTER XENDIT — Payments API v3 (Payment Request QRIS) + Payment Session (halaman bayar hosted).
 *
 * Referensi (diverifikasi Nov 2026 — Invoice/Payment Link lama sedang dimigrasikan ke Payment Session):
 *   - Base URL: https://api.xendit.co (mode uji/produksi ditentukan oleh API key: xnd_development_ / xnd_production_)
 *   - Otorisasi: Basic base64(SECRET_KEY + ":")
 *   - Buat QRIS: POST /v3/payment_requests  header api-version: 2024-11-11
 *       { reference_id, type:"PAY", country:"ID", currency:"IDR", request_amount, channel_code:"QRIS",
 *         channel_properties:{ expires_at } } → actions[{ type:"PRESENT_TO_CUSTOMER", descriptor:"QR_STRING", value }]
 *       docs.xendit.co/apidocs/create-payment-request
 *   - Status: GET /v3/payment_requests/{id} (ACCEPTING_PAYMENTS | REQUIRES_ACTION | AUTHORIZED | SUCCEEDED | FAILED | EXPIRED | CANCELED)
 *   - Batal: POST /v3/payment_requests/{id}/cancel
 *   - Payment Session: POST /sessions { session_type:"PAY", mode:"PAYMENT_LINK", ... } → payment_link_url
 *       GET /sessions/{id} (ACTIVE | COMPLETED | EXPIRED | CANCELED) · POST /sessions/{id}/cancel
 *       docs.xendit.co/apidocs/create-session
 *   - Webhook: event payment.capture / payment.failure / payment_session.completed / payment_session.expired,
 *       diverifikasi dengan header x-callback-token (token dari Dashboard → Settings → Webhooks)
 *       docs.xendit.co/docs/handling-webhooks · docs.xendit.co/apidocs/payment-webhook-notification
 */
import { AppError, Unauthorized } from '../../../core/errors.js';
import { basicAuth, gagal, hostResmi, keRupiah, panggil, samaAman } from './http.js';

const KODE = 'PG_XENDIT';
const NAMA = 'Xendit';
const BASE = 'https://api.xendit.co';
const API_VERSION = '2024-11-11';
const HOST_LINK = ['checkout.xendit.co', 'checkout-staging.xendit.co', 'xen.to', 'dev.xen.to'];

function secretKey(cfg) {
  const k = String(cfg.rahasia?.secret_key ?? '').trim();
  if (!k) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Secret API Key Xendit belum diisi di Konsol Sistem → Integrasi');
  // KEAMANAN: cegah kunci LIVE dipakai di mode DEV (uang sungguhan) dan sebaliknya.
  if (cfg.mode === 'PROD' && !k.startsWith('xnd_production_')) throw new AppError(503, 'KUNCI_SALAH_MODE', 'Mode PRODUKSI wajib memakai Secret Key xnd_production_...');
  if (cfg.mode !== 'PROD' && !k.startsWith('xnd_development_')) throw new AppError(503, 'KUNCI_SALAH_MODE', 'Mode DEV wajib memakai Secret Key uji xnd_development_...');
  return k;
}

const headers = (cfg, { v3 = false, idem = null } = {}) => ({
  Authorization: basicAuth(secretKey(cfg)),
  Accept: 'application/json',
  'Content-Type': 'application/json',
  ...(v3 ? { 'api-version': API_VERSION } : {}),
  // Idempotensi pembuatan: permintaan ulang (timeout jaringan) tidak membuat tagihan QR/sesi ganda.
  ...(idem ? { 'idempotency-key': idem } : {}),
});

/** Peta status Payment Request v3 → status SIMRS. */
export function petaStatusPR(s) {
  switch (String(s ?? '').toUpperCase()) {
    case 'SUCCEEDED':
      return 'DIBAYAR';
    case 'EXPIRED':
      return 'KEDALUWARSA';
    case 'CANCELED':
      return 'DIBATALKAN';
    case 'FAILED':
      return 'GAGAL';
    default:
      return 'MENUNGGU'; // ACCEPTING_PAYMENTS, REQUIRES_ACTION, AUTHORIZED
  }
}
/** Peta status Payment Session → status SIMRS. */
export function petaStatusSesi(s) {
  switch (String(s ?? '').toUpperCase()) {
    case 'COMPLETED':
      return 'DIBAYAR';
    case 'EXPIRED':
      return 'KEDALUWARSA';
    case 'CANCELED':
      return 'DIBATALKAN';
    default:
      return 'MENUNGGU';
  }
}

const isSesi = (ref) => String(ref ?? '').startsWith('ps-');

export const xendit = {
  kode: 'XENDIT',
  integrasi: KODE,
  nama: NAMA,
  metode(cfg) {
    const k = cfg.konfigurasi ?? {};
    return [k.metode_qris && 'QRIS', k.metode_link && 'LINK'].filter(Boolean);
  },

  async createPayment(cfg, p, ctx = {}) {
    if (p.metode === 'QRIS') {
      const body = {
        reference_id: p.orderId,
        type: 'PAY',
        country: 'ID',
        currency: 'IDR',
        request_amount: p.jumlah,
        capture_method: 'AUTOMATIC',
        channel_code: 'QRIS',
        channel_properties: { expires_at: p.kedaluwarsa.toISOString() },
        description: p.deskripsi.slice(0, 200),
        metadata: { tagihan: p.noTagihan.slice(0, 100) },
      };
      const r = await panggil({
        kode: KODE, method: 'POST', url: `${BASE}/v3/payment_requests`, log: ctx.log,
        headers: headers(cfg, { v3: true, idem: `${p.orderId}-pr` }), body: JSON.stringify(body),
        ringkas: { channel_code: 'QRIS', reference_id: p.orderId, request_amount: p.jumlah },
      });
      const j = r.json ?? {};
      if (r.status >= 300 || !j.payment_request_id) throw gagal(NAMA, r.status, j.message ?? j.error_code);
      const qr = (j.actions ?? []).find((a) => a.descriptor === 'QR_STRING')?.value;
      if (typeof qr !== 'string' || !qr || qr.length > 1000) throw gagal(NAMA, r.status, 'respons tidak berisi QR_STRING');
      return { refProvider: j.payment_request_id, qrString: qr, qrUrl: null, redirectUrl: null, statusProvider: j.status ?? null };
    }

    const saluran = String(cfg.konfigurasi?.saluran_link ?? '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^[A-Z0-9_]{2,40}$/.test(s));
    const https = p.returnUrl && p.returnUrl.startsWith('https://');
    const body = {
      reference_id: p.orderId,
      session_type: 'PAY',
      mode: 'PAYMENT_LINK',
      amount: p.jumlah,
      currency: 'IDR',
      country: 'ID',
      capture_method: 'AUTOMATIC',
      expires_at: p.kedaluwarsa.toISOString(),
      locale: 'id',
      description: p.deskripsi.slice(0, 200),
      ...(saluran.length ? { allowed_payment_channels: saluran } : {}),
      // Xendit mewajibkan HTTPS untuk URL kembali — di DEV (http://localhost) dilewati.
      ...(https ? { success_return_url: p.returnUrl, cancel_return_url: p.returnUrl } : {}),
      metadata: { tagihan: p.noTagihan.slice(0, 100) },
    };
    const r = await panggil({
      kode: KODE, method: 'POST', url: `${BASE}/sessions`, log: ctx.log,
      headers: headers(cfg, { idem: `${p.orderId}-ps` }), body: JSON.stringify(body),
      ringkas: { session_type: 'PAY', reference_id: p.orderId, amount: p.jumlah, allowed_payment_channels: saluran },
    });
    const j = r.json ?? {};
    const link = hostResmi(j.payment_link_url, HOST_LINK);
    if (r.status >= 300 || !j.payment_session_id || !link) throw gagal(NAMA, r.status, j.message ?? j.error_code);
    return { refProvider: j.payment_session_id, qrString: null, qrUrl: null, redirectUrl: link, statusProvider: j.status ?? null };
  },

  async getStatus(cfg, trx, ctx = {}) {
    if (!trx.ref_provider) return { status: 'MENUNGGU', statusProvider: 'belum_ada', jumlah: null };
    const sesi = isSesi(trx.ref_provider);
    const url = sesi ? `${BASE}/sessions/${encodeURIComponent(trx.ref_provider)}` : `${BASE}/v3/payment_requests/${encodeURIComponent(trx.ref_provider)}`;
    const r = await panggil({ kode: KODE, method: 'GET', url, headers: headers(cfg, { v3: !sesi }), log: ctx.log });
    const j = r.json ?? {};
    if (r.status >= 300) throw gagal(NAMA, r.status, j.message ?? j.error_code);
    if (j.reference_id && j.reference_id !== trx.order_id) throw gagal(NAMA, r.status, 'reference_id respons tidak cocok');
    if (sesi) {
      return {
        status: petaStatusSesi(j.status),
        statusProvider: String(j.status ?? '').slice(0, 40),
        jumlah: keRupiah(j.amount),
        mataUang: String(j.currency ?? '').toUpperCase(),
        saluran: null,
        refProvider: j.payment_session_id,
        refProvider2: j.payment_request_id ?? j.latest_payment_request_id ?? null,
        dibayarAt: j.status === 'COMPLETED' ? j.updated ?? null : null,
      };
    }
    // Nominal terbayar = jumlah capture bila ada (lebih akurat daripada request_amount).
    const captured = Array.isArray(j.captures) && j.captures.length ? j.captures.reduce((a, c) => a + (Number(c.capture_amount) || 0), 0) : null;
    return {
      status: petaStatusPR(j.status),
      statusProvider: String(j.status ?? '').slice(0, 40),
      jumlah: keRupiah(captured ?? j.request_amount),
      mataUang: String(j.currency ?? '').toUpperCase(),
      saluran: String(j.channel_code ?? '').slice(0, 40) || null,
      refProvider: j.payment_request_id,
      dibayarAt: j.status === 'SUCCEEDED' ? j.updated ?? null : null,
    };
  },

  /** Verifikasi header x-callback-token (constant-time). */
  verifyWebhook(cfg, { rawBody, headers: h }) {
    const expected = String(cfg.rahasia?.webhook_token ?? '');
    if (!expected) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Webhook Verification Token Xendit belum diisi');
    if (!samaAman(h['x-callback-token'], expected)) throw Unauthorized('x-callback-token Xendit tidak valid');
    let b;
    try {
      b = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw Unauthorized('Body webhook bukan JSON');
    }
    const d = b?.data ?? {};
    const event = String(b?.event ?? '');
    const refProvider = event.startsWith('payment_session.') ? d.payment_session_id : d.payment_request_id;
    return { orderId: typeof d.reference_id === 'string' ? d.reference_id : null, refProvider: typeof refProvider === 'string' ? refProvider : null, event, body: b };
  },

  async cancel(cfg, trx, ctx = {}) {
    if (!trx.ref_provider) return { ok: true, statusProvider: 'belum_ada' };
    const sesi = isSesi(trx.ref_provider);
    const url = sesi ? `${BASE}/sessions/${encodeURIComponent(trx.ref_provider)}/cancel` : `${BASE}/v3/payment_requests/${encodeURIComponent(trx.ref_provider)}/cancel`;
    const r = await panggil({ kode: KODE, method: 'POST', url, headers: headers(cfg, { v3: !sesi }), body: '{}', log: ctx.log });
    if (r.status >= 300) return { ok: false, pesan: String(r.json?.message ?? `HTTP ${r.status}`).slice(0, 200) };
    return { ok: true, statusProvider: r.json?.status ?? 'CANCELED' };
  },

  async test(cfg, ctx = {}) {
    secretKey(cfg); // termasuk cek kecocokan mode ↔ jenis kunci
    if (!cfg.rahasia?.webhook_token) return { ok: false, pesan: 'Webhook Verification Token belum diisi (wajib untuk menerima konfirmasi pembayaran)' };
    const r = await panggil({ kode: KODE, method: 'GET', url: `${BASE}/v3/payment_requests/pr-00000000-0000-0000-0000-000000000000`, headers: headers(cfg, { v3: true }), log: ctx.log });
    if (r.status === 401 || r.status === 403) return { ok: false, pesan: `Secret Key ditolak Xendit (HTTP ${r.status}). Pastikan izin "Money-in: Write" aktif.` };
    if (r.status === 404 || r.status === 400) return { ok: true, pesan: `Terhubung ke Xendit (${cfg.mode === 'PROD' ? 'produksi' : 'mode uji'}); Secret Key diterima.` };
    return { ok: false, pesan: `Respons tidak terduga dari Xendit (HTTP ${r.status})` };
  },
};
