/**
 * ADAPTER MIDTRANS — Core API (QRIS) + Snap (halaman pembayaran: VA, e-wallet, kartu).
 *
 * Referensi (diverifikasi Nov 2026):
 *   - Otorisasi: Authorization: Basic base64(SERVER_KEY + ":")      docs.midtrans.com/docs/api-authorization-headers
 *   - QRIS charge: POST {api}/v2/charge  payment_type "qris", qris.acquirer   docs.midtrans.com/reference/qris
 *       respons: actions[name=generate-qr-code].url (gambar QR); sebagian akun juga mengirim qr_string
 *   - Snap: POST {app}/snap/v1/transactions → { token, redirect_url }  docs.midtrans.com/reference/backend-integration
 *   - Status: GET {api}/v2/{order_id}/status                          docs.midtrans.com/reference/get-transaction-status
 *   - Expire: POST {api}/v2/{order_id}/expire                         docs.midtrans.com/reference/expire-transaction
 *   - Notifikasi: signature_key = SHA512(order_id + status_code + gross_amount + ServerKey)
 *                                                                     docs.midtrans.com/docs/https-notification-webhooks
 *   - Sandbox: api.sandbox.midtrans.com / app.sandbox.midtrans.com; Produksi: api.midtrans.com / app.midtrans.com
 *
 * Mode integrasi DEV → sandbox, PROD → produksi (URL tidak bisa diubah dari UI → anti salah arah / SSRF).
 */
import crypto from 'node:crypto';
import { AppError, Unauthorized } from '../../../core/errors.js';
import { alihkanUjiLokal } from '../../../core/url-guard.js';
import { basicAuth, gagal, hostResmi, keRupiah, panggil, waktuWib } from './http.js';

const KODE = 'PG_MIDTRANS';
const NAMA = 'Midtrans';

export function baseUrl(mode) {
  return mode === 'PROD'
    ? { api: 'https://api.midtrans.com', app: 'https://app.midtrans.com' }
    : { api: 'https://api.sandbox.midtrans.com', app: 'https://app.sandbox.midtrans.com' };
}
// Host gambar QR / halaman Snap yang sah (termasuk domain lama veritrans pada sandbox).
const HOST_QR = ['api.midtrans.com', 'api.sandbox.midtrans.com', 'api.veritrans.co.id', 'api.sandbox.veritrans.co.id'];
const HOST_SNAP = ['app.midtrans.com', 'app.sandbox.midtrans.com'];
const ACQUIRER = new Set(['gopay', 'airpay shopee']);

function serverKey(cfg) {
  const k = String(cfg.rahasia?.server_key ?? '').trim();
  if (!k) throw new AppError(503, 'INTEGRASI_NONAKTIF', 'Server Key Midtrans belum diisi di Konsol Sistem → Integrasi');
  return k;
}

const headers = (cfg, extra = {}) => ({
  Authorization: basicAuth(serverKey(cfg)),
  Accept: 'application/json',
  'Content-Type': 'application/json',
  ...extra,
});

/** Signature notifikasi resmi Midtrans. */
export function hitungSignature(orderId, statusCode, grossAmount, key) {
  return crypto.createHash('sha512').update(`${orderId}${statusCode}${grossAmount}${key}`, 'utf8').digest('hex');
}

/** Peta transaction_status Midtrans → status SIMRS. */
export function petaStatus(trxStatus, fraudStatus) {
  const s = String(trxStatus ?? '').toLowerCase();
  const f = fraudStatus == null ? 'accept' : String(fraudStatus).toLowerCase();
  if (s === 'settlement') return f === 'deny' ? 'GAGAL' : 'DIBAYAR';
  if (s === 'capture') return f === 'accept' ? 'DIBAYAR' : f === 'deny' ? 'GAGAL' : 'MENUNGGU';
  if (s === 'pending' || s === 'authorize') return 'MENUNGGU';
  if (s === 'expire') return 'KEDALUWARSA';
  if (s === 'cancel') return 'DIBATALKAN';
  if (s === 'deny' || s === 'failure') return 'GAGAL';
  if (s === 'refund' || s === 'partial_refund' || s === 'chargeback' || s === 'partial_chargeback') return 'REFUND';
  return 'MENUNGGU';
}

export const midtrans = {
  kode: 'MIDTRANS',
  integrasi: KODE,
  nama: NAMA,
  /** Metode yang diaktifkan Super Admin. */
  metode(cfg) {
    const k = cfg.konfigurasi ?? {};
    return [k.metode_qris && 'QRIS', k.metode_link && 'LINK'].filter(Boolean);
  },

  /**
   * @param {{ orderId:string, jumlah:number, metode:'QRIS'|'LINK', kedaluwarsa:Date, menit:number, deskripsi:string, noTagihan:string, returnUrl?:string|null }} p
   */
  async createPayment(cfg, p, ctx = {}) {
    const { api, app } = baseUrl(cfg.mode);
    const item = [{ id: p.noTagihan.slice(0, 50), price: p.jumlah, quantity: 1, name: p.deskripsi.slice(0, 50) }];
    const details = { order_id: p.orderId, gross_amount: p.jumlah };

    if (p.metode === 'QRIS') {
      const acquirer = ACQUIRER.has(String(cfg.konfigurasi?.qris_acquirer ?? '').toLowerCase()) ? String(cfg.konfigurasi.qris_acquirer).toLowerCase() : 'gopay';
      const body = {
        payment_type: 'qris',
        transaction_details: details,
        item_details: item,
        qris: { acquirer },
        custom_expiry: { order_time: waktuWib(new Date()), expiry_duration: p.menit, unit: 'minute' },
      };
      const r = await panggil({
        kode: KODE, method: 'POST', url: `${api}/v2/charge`, log: ctx.log,
        headers: headers(cfg, { 'Idempotency-Key': `${p.orderId}-charge`.slice(0, 46) }),
        body: JSON.stringify(body), ringkas: { payment_type: 'qris', order_id: p.orderId, gross_amount: p.jumlah },
      });
      const j = r.json ?? {};
      if (r.status >= 300 || String(j.status_code) !== '201') throw gagal(NAMA, r.status, j.status_message ?? j.error_messages?.join(', '));
      const qrUrl = hostResmi((j.actions ?? []).find((a) => a.name === 'generate-qr-code')?.url, HOST_QR);
      const qrString = typeof j.qr_string === 'string' && j.qr_string.length < 1000 ? j.qr_string : null;
      if (!qrString && !qrUrl) throw gagal(NAMA, r.status, 'respons QRIS tidak berisi QR');
      return { refProvider: j.transaction_id ?? null, qrString, qrUrl, redirectUrl: null, statusProvider: j.transaction_status ?? 'pending' };
    }

    // LINK → Snap (halaman pembayaran hosted Midtrans).
    const enabled = String(cfg.konfigurasi?.snap_metode ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[a-z_]{2,30}$/.test(s));
    const body = {
      transaction_details: details,
      item_details: item,
      expiry: { start_time: waktuWib(new Date()), unit: 'minute', duration: p.menit },
      page_expiry: { duration: Math.max(5, p.menit), unit: 'minutes' },
      ...(enabled.length ? { enabled_payments: enabled } : {}),
      ...(p.returnUrl ? { callbacks: { finish: p.returnUrl } } : {}),
    };
    const r = await panggil({
      kode: KODE, method: 'POST', url: `${app}/snap/v1/transactions`, log: ctx.log,
      headers: headers(cfg, { 'Idempotency-Key': `${p.orderId}-snap`.slice(0, 46) }),
      body: JSON.stringify(body), ringkas: { snap: true, order_id: p.orderId, gross_amount: p.jumlah, enabled_payments: enabled },
    });
    const j = r.json ?? {};
    const redirect = hostResmi(j.redirect_url, HOST_SNAP);
    if (r.status >= 300 || !redirect) throw gagal(NAMA, r.status, j.error_messages?.join(', '));
    return { refProvider: null, qrString: null, qrUrl: null, redirectUrl: redirect, statusProvider: 'snap_created' };
  },

  async getStatus(cfg, trx, ctx = {}) {
    const { api } = baseUrl(cfg.mode);
    const r = await panggil({ kode: KODE, method: 'GET', url: `${api}/v2/${encodeURIComponent(trx.order_id)}/status`, headers: headers(cfg), log: ctx.log });
    const j = r.json ?? {};
    // Snap yang belum dipilih metodenya → transaksi belum ada di Midtrans (404) = masih menunggu.
    if (r.status === 404 || String(j.status_code) === '404') return { status: 'MENUNGGU', statusProvider: 'belum_ada', jumlah: null };
    if (r.status === 401 || String(j.status_code) === '401') throw gagal(NAMA, 401, 'Server Key tidak valid');
    if (r.status >= 300 || !j.transaction_status) throw gagal(NAMA, r.status, j.status_message);
    if (j.order_id && j.order_id !== trx.order_id) throw gagal(NAMA, r.status, 'order_id respons tidak cocok');
    return {
      status: petaStatus(j.transaction_status, j.fraud_status),
      statusProvider: String(j.transaction_status).slice(0, 40),
      jumlah: keRupiah(j.gross_amount),
      mataUang: String(j.currency ?? 'IDR').toUpperCase(),
      saluran: String(j.payment_type ?? '').slice(0, 40) || null,
      refProvider: j.transaction_id ?? null,
      dibayarAt: j.settlement_time ?? j.transaction_time ?? null,
    };
  },

  /**
   * Verifikasi notifikasi (HTTP POST dari Midtrans). Lempar 401 bila tanda tangan salah.
   * @returns {{ orderId:string, refProvider:string|null, event:string, body:any }}
   */
  verifyWebhook(cfg, { rawBody }) {
    let b;
    try {
      b = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw Unauthorized('Body notifikasi bukan JSON');
    }
    const { order_id: orderId, status_code: statusCode, gross_amount: gross, signature_key: sig } = b ?? {};
    if (![orderId, statusCode, gross, sig].every((v) => typeof v === 'string' && v.length > 0 && v.length <= 200)) {
      throw Unauthorized('Notifikasi Midtrans tidak lengkap');
    }
    const expected = hitungSignature(orderId, statusCode, gross, serverKey(cfg));
    const s = sig.toLowerCase();
    const okSig = /^[0-9a-f]{128}$/.test(s) && crypto.timingSafeEqual(Buffer.from(s, 'hex'), Buffer.from(expected, 'hex'));
    if (!okSig) throw Unauthorized('Signature notifikasi Midtrans tidak valid');
    return { orderId, refProvider: typeof b.transaction_id === 'string' ? b.transaction_id : null, event: String(b.transaction_status ?? ''), body: b };
  },

  /** Hentikan transaksi yang belum dibayar (expire). Snap yang belum dipilih metodenya cukup dibiarkan kedaluwarsa. */
  async cancel(cfg, trx, ctx = {}) {
    const { api } = baseUrl(cfg.mode);
    const r = await panggil({
      kode: KODE, method: 'POST', url: `${api}/v2/${encodeURIComponent(trx.order_id)}/expire`, log: ctx.log,
      headers: headers(cfg, { 'Idempotency-Key': `${trx.order_id}-expire`.slice(0, 46) }), body: '{}',
    });
    const code = String(r.json?.status_code ?? r.status);
    if (code === '404' || r.status === 404) return { ok: true, statusProvider: 'belum_ada' };
    if (r.status >= 300 || !['200', '407'].includes(code)) return { ok: false, pesan: String(r.json?.status_message ?? `HTTP ${r.status}`).slice(0, 200) };
    return { ok: true, statusProvider: 'expire' };
  },

  /** QR gambar (bila respons tidak berisi qr_string) — diambil server lalu diteruskan ke browser. */
  async ambilGambarQr(cfg, trx) {
    const url = hostResmi(trx.qr_url, HOST_QR);
    if (!url) return null;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await globalThis.fetch(alihkanUjiLokal(url), { headers: { Authorization: basicAuth(serverKey(cfg)) }, signal: ctrl.signal, redirect: 'error' });
      const type = res.headers.get('content-type') ?? '';
      if (!res.ok || !/^image\/(png|jpeg)/.test(type)) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length > 0 && buf.length < 500_000 ? { type: type.split(';')[0], buf } : null;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  },

  /** Uji koneksi: cek status order yang pasti tidak ada → 404 berarti kunci diterima. */
  async test(cfg, ctx = {}) {
    const key = serverKey(cfg);
    const peringatan = cfg.mode === 'DEV' && !key.startsWith('SB-') ? ' (Perhatian: Server Key sandbox biasanya diawali "SB-Mid-server-")' : cfg.mode === 'PROD' && key.startsWith('SB-') ? ' (Perhatian: ini tampaknya Server Key SANDBOX, padahal mode PRODUKSI)' : '';
    const { api } = baseUrl(cfg.mode);
    const r = await panggil({ kode: KODE, method: 'GET', url: `${api}/v2/simrs-uji-${Date.now()}/status`, headers: headers(cfg), log: ctx.log });
    const code = String(r.json?.status_code ?? r.status);
    if (code === '401' || r.status === 401) return { ok: false, pesan: `Server Key ditolak Midtrans (401)${peringatan}` };
    if (code === '404') return { ok: !peringatan.includes('SANDBOX'), pesan: `Terhubung ke Midtrans ${cfg.mode === 'PROD' ? 'produksi' : 'sandbox'}; Server Key diterima.${peringatan}` };
    return { ok: false, pesan: `Respons tidak terduga dari Midtrans (HTTP ${r.status}, kode ${code})` };
  },
};
