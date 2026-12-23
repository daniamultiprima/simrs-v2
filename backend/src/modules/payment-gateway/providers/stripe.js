/**
 * ADAPTER STRIPE — Checkout Sessions (halaman pembayaran hosted Stripe).
 *
 * Referensi (diverifikasi Nov 2026):
 *   - Versi API dipatok: Stripe-Version 2026-10-28.endive         docs.stripe.com/api/versioning
 *   - Buat: POST /v1/checkout/sessions (form-urlencoded) mode=payment, line_items[0][price_data][currency]=idr,
 *       expires_at 30 menit–24 jam                               docs.stripe.com/api/checkout/sessions/create
 *   - Status: GET /v1/checkout/sessions/{id} (status open|complete|expired, payment_status paid|unpaid)
 *   - Hentikan: POST /v1/checkout/sessions/{id}/expire               docs.stripe.com/api/checkout/sessions/expire
 *   - Webhook: header Stripe-Signature "t=…,v1=…", HMAC-SHA256(secret, `${t}.${body mentah}`),
 *       abaikan skema selain v1, toleransi waktu 5 menit, bandingkan constant-time   docs.stripe.com/webhooks
 *   - IDR adalah mata uang 2 desimal di Stripe → unit_amount = rupiah × 100 (harga harus berakhir .00)
 *                                                                  docs.stripe.com/currencies
 *   - QRIS di Stripe masih PREVIEW & perlu persetujuan; akun bisnis Indonesia juga masih preview
 *       (stripe.com/global) — lihat docs/PEMBAYARAN-ONLINE.md.     docs.stripe.com/payments/qris
 */
import crypto from 'node:crypto';
import { AppError, BadRequest, Unauthorized } from '../../../core/errors.js';
import { gagal, hostResmi, keRupiah, panggil } from './http.js';

const KODE = 'PG_STRIPE';
const NAMA = 'Stripe';
const BASE = 'https://api.stripe.com';
export const STRIPE_VERSION = '2026-10-28.endive';
export const TOLERANSI_DETIK = 300;
const HOST_CHECKOUT = ['checkout.stripe.com'];

function secretKey(cfg) {
  const k = String(cfg.rahasia?.secret_key ?? '').trim();
  if (!k) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Secret key Stripe belum diisi di Konsol Sistem → Integrasi');
  const live = /^(sk|rk)_live_/.test(k);
  const testKey = /^(sk|rk)_test_/.test(k);
  // KEAMANAN: kunci live hanya di mode PRODUKSI; mode DEV wajib kunci uji.
  if (cfg.mode === 'PROD' && !live) throw new AppError(503, 'KUNCI_SALAH_MODE', 'Mode PRODUKSI wajib memakai kunci sk_live_ / rk_live_');
  if (cfg.mode !== 'PROD' && !testKey) throw new AppError(503, 'KUNCI_SALAH_MODE', 'Mode DEV wajib memakai kunci uji sk_test_ / rk_test_');
  return k;
}

const headers = (cfg, idem) => ({
  Authorization: `Bearer ${secretKey(cfg)}`,
  'Stripe-Version': STRIPE_VERSION,
  'Content-Type': 'application/x-www-form-urlencoded',
  ...(idem ? { 'Idempotency-Key': idem } : {}),
});

/** Peta Checkout Session → status SIMRS. */
export function petaStatus(status, paymentStatus) {
  if (status === 'complete' && (paymentStatus === 'paid' || paymentStatus === 'no_payment_required')) return 'DIBAYAR';
  if (status === 'expired') return 'KEDALUWARSA';
  return 'MENUNGGU'; // open, atau complete+unpaid (metode asinkron masih diproses)
}

/**
 * Verifikasi header Stripe-Signature terhadap body MENTAH.
 * @returns {boolean}
 */
export function verifikasiSignature(rawBody, header, secret, nowDetik = Math.floor(Date.now() / 1000), toleransi = TOLERANSI_DETIK) {
  if (!header || !secret || !Buffer.isBuffer(rawBody)) return false;
  let t = null;
  const v1 = [];
  for (const part of String(header).split(',')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === 't') t = v;
    else if (k === 'v1') v1.push(v.toLowerCase()); // skema lain (v0, dst.) diabaikan — anti downgrade
  }
  if (!t || !/^\d{1,12}$/.test(t) || !v1.length) return false;
  if (Math.abs(nowDetik - Number(t)) > toleransi) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.`, 'utf8').update(rawBody).digest();
  return v1.some((s) => /^[0-9a-f]{64}$/.test(s) && crypto.timingSafeEqual(Buffer.from(s, 'hex'), expected));
}

const form = (obj) => new URLSearchParams(Object.entries(obj).map(([k, v]) => [k, String(v)])).toString();

export const stripe = {
  kode: 'STRIPE',
  integrasi: KODE,
  nama: NAMA,
  metode(cfg) {
    return cfg.konfigurasi?.metode_link ? ['LINK'] : [];
  },

  async createPayment(cfg, p, ctx = {}) {
    if (p.metode !== 'LINK') throw BadRequest('Stripe hanya mendukung halaman pembayaran (Checkout). QRIS Stripe tampil di halaman itu bila sudah disetujui Stripe.');
    if (!p.returnUrl) throw BadRequest('Isi "URL publik SIMRS" pada integrasi Stripe (wajib untuk halaman kembali setelah bayar).');
    // Stripe: expires_at minimal 30 menit, maksimal 24 jam.
    const exp = Math.floor(Math.min(Math.max(p.kedaluwarsa.getTime(), Date.now() + 31 * 60_000), Date.now() + 23.9 * 3600_000) / 1000);
    const body = form({
      mode: 'payment',
      client_reference_id: p.orderId,
      'metadata[order_id]': p.orderId,
      'payment_intent_data[metadata][order_id]': p.orderId,
      'line_items[0][quantity]': 1,
      'line_items[0][price_data][currency]': 'idr',
      'line_items[0][price_data][unit_amount]': p.jumlah * 100,
      'line_items[0][price_data][product_data][name]': p.deskripsi.slice(0, 200),
      success_url: p.returnUrl,
      cancel_url: p.returnUrl,
      expires_at: exp,
      locale: 'id',
    });
    const r = await panggil({
      kode: KODE, method: 'POST', url: `${BASE}/v1/checkout/sessions`, log: ctx.log, headers: headers(cfg, `${p.orderId}-cs`), body,
      ringkas: { mode: 'payment', client_reference_id: p.orderId, currency: 'idr', unit_amount: p.jumlah * 100 },
    });
    const j = r.json ?? {};
    const url = hostResmi(j.url, HOST_CHECKOUT);
    if (r.status >= 300 || !j.id || !url) throw gagal(NAMA, r.status, j.error?.message);
    return { refProvider: j.id, qrString: null, qrUrl: null, redirectUrl: url, statusProvider: j.status ?? 'open', kedaluwarsa: new Date(exp * 1000) };
  },

  async getStatus(cfg, trx, ctx = {}) {
    if (!trx.ref_provider) return { status: 'MENUNGGU', statusProvider: 'belum_ada', jumlah: null };
    const r = await panggil({ kode: KODE, method: 'GET', url: `${BASE}/v1/checkout/sessions/${encodeURIComponent(trx.ref_provider)}`, headers: headers(cfg), log: ctx.log });
    const j = r.json ?? {};
    if (r.status >= 300) throw gagal(NAMA, r.status, j.error?.message);
    if (j.client_reference_id && j.client_reference_id !== trx.order_id) throw gagal(NAMA, r.status, 'client_reference_id respons tidak cocok');
    const minor = Number(j.amount_total);
    return {
      status: petaStatus(j.status, j.payment_status),
      statusProvider: `${j.status ?? ''}/${j.payment_status ?? ''}`.slice(0, 40),
      // IDR 2 desimal di Stripe → bagi 100.
      jumlah: Number.isFinite(minor) ? keRupiah(minor / 100) : null,
      mataUang: String(j.currency ?? '').toUpperCase(),
      saluran: Array.isArray(j.payment_method_types) && j.payment_method_types.length === 1 ? j.payment_method_types[0] : null,
      refProvider: j.id,
      refProvider2: typeof j.payment_intent === 'string' ? j.payment_intent : j.payment_intent?.id ?? null,
      dibayarAt: null,
    };
  },

  verifyWebhook(cfg, { rawBody, headers: h }) {
    const secret = String(cfg.rahasia?.webhook_secret ?? '');
    if (!secret) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Signing secret webhook Stripe belum diisi');
    if (!verifikasiSignature(rawBody, h['stripe-signature'], secret)) throw Unauthorized('Stripe-Signature tidak valid / kedaluwarsa');
    let b;
    try {
      b = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw Unauthorized('Body webhook bukan JSON');
    }
    const type = String(b?.type ?? '');
    const o = b?.data?.object ?? {};
    if (!type.startsWith('checkout.session.')) return { orderId: null, refProvider: null, event: type, body: b };
    return { orderId: typeof o.client_reference_id === 'string' ? o.client_reference_id : null, refProvider: typeof o.id === 'string' ? o.id : null, event: type, body: b };
  },

  async cancel(cfg, trx, ctx = {}) {
    if (!trx.ref_provider) return { ok: true, statusProvider: 'belum_ada' };
    const r = await panggil({ kode: KODE, method: 'POST', url: `${BASE}/v1/checkout/sessions/${encodeURIComponent(trx.ref_provider)}/expire`, headers: headers(cfg, `${trx.order_id}-expire`), body: '', log: ctx.log });
    if (r.status >= 300) return { ok: false, pesan: String(r.json?.error?.message ?? `HTTP ${r.status}`).slice(0, 200) };
    return { ok: true, statusProvider: 'expired' };
  },

  async test(cfg, ctx = {}) {
    secretKey(cfg);
    if (!cfg.rahasia?.webhook_secret) return { ok: false, pesan: 'Signing secret webhook (whsec_...) belum diisi (wajib untuk menerima konfirmasi pembayaran)' };
    if (!cfg.konfigurasi?.url_publik) return { ok: false, pesan: 'URL publik SIMRS belum diisi (wajib untuk halaman kembali Stripe Checkout)' };
    const r = await panggil({ kode: KODE, method: 'GET', url: `${BASE}/v1/balance`, headers: headers(cfg), log: ctx.log });
    if (r.status === 200) {
      const idr = (r.json?.available ?? []).some((b) => b.currency === 'idr');
      return { ok: true, pesan: `Terhubung ke Stripe (${cfg.mode === 'PROD' ? 'live' : 'test'}).${idr ? '' : ' Catatan: saldo IDR belum terlihat — pastikan akun mendukung IDR.'}` };
    }
    if (r.status === 401 || r.status === 403) return { ok: false, pesan: `Kunci ditolak Stripe (HTTP ${r.status}). Restricted key butuh izin baca Balance & tulis Checkout Sessions.` };
    return { ok: false, pesan: `Respons tidak terduga dari Stripe (HTTP ${r.status})` };
  },
};
