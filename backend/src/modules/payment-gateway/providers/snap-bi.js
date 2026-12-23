/**
 * ADAPTER BANK HOST-TO-HOST STANDAR SNAP BI — Virtual Account & QRIS MPM dinamis (N3-11).
 *
 * Referensi standar (diperiksa Nov 2026): Standar Nasional Open API Pembayaran — Bank Indonesia/ASPI
 *   apidevportal.aspi-indonesia.or.id (keamanan: token B2B layanan 73, tanda tangan simetris/asimetris)
 *   VA   : POST /v1.0/transfer-va/create-va (27) · /v1.0/transfer-va/status (26) · DELETE /v1.0/transfer-va/delete-va (31)
 *          notifikasi bank → RS: POST {url}/v1.0/transfer-va/payment (25), paymentFlagStatus "00" = sukses
 *   QRIS : POST /v1.0/qr/qr-mpm-generate (47) → qrContent · /v1.0/qr/qr-mpm-query (latestTransactionStatus
 *          "00" sukses, "04" refund, "05" batal, "06" gagal) · /v1.0/qr/qr-mpm-cancel · notifikasi /v1.0/qr/qr-mpm-notify
 * Implementasi tiap bank berbeda pada PREFIX path (mis. "/snap"), path query QR, & field tambahan — karena itu
 * Base URL, prefix & path layanan DAPAT DIKONFIGURASI (bawaan = path standar SNAP). URL bank diperiksa
 * assertUrlAman (anti SSRF; mode PROD wajib https & host publik). Aktif hanya bila dikonfigurasi Super Admin.
 *
 * Konfirmasi pembayaran: notifikasi bank (snap.webhook.js — token B2B yang DITERBITKAN SIMRS diverifikasi
 * SHA256withRSA dengan kunci publik bank, lalu HMAC_SHA512 per permintaan, X-EXTERNAL-ID unik/hari) HANYA
 * pemicu; status & nominal resmi selalu diambil ulang lewat API status bank (defense in depth), sama dengan
 * adapter Midtrans/Xendit/Stripe.
 */
import { AppError } from '../../../core/errors.js';
import { INTEGRASI_DEF } from '../../../core/integrasi.js';
import { assertUrlAman } from '../../../core/url-guard.js';
import { gagal, keRupiah, panggil } from './http.js';
import { customerNoDari, externalId, nilaiSnap, partnerServiceIdSnap, signAsimetris, signSimetris, waktuSnap } from './snap.crypto.js';

export const KODE = 'PG_SNAP_BI';
const NAMA = 'Bank (SNAP BI)';

INTEGRASI_DEF[KODE] = {
  nama: 'Pembayaran — Bank host-to-host standar SNAP BI (VA & QRIS)',
  deskripsi:
    'Virtual Account & QRIS MPM dinamis langsung ke bank (Standar Nasional Open API Pembayaran BI). Kredensial dari bank (client id/secret, kunci RSA). URL notifikasi untuk didaftarkan di bank: <URL publik>/api/v1/payment-gateway/webhook/snap (bank menambahkan /v1.0/...).',
  kategori: 'PEMBAYARAN',
  webhook_path: '/api/v1/payment-gateway/webhook/snap',
  fields: [
    { key: 'nama_bank', label: 'Nama bank (ditampilkan ke pasien)', type: 'text', placeholder: 'Bank Contoh' },
    { key: 'base_url', label: 'Base URL API bank (SNAP)', type: 'url', placeholder: 'https://sandbox.bank-anda.co.id' },
    { key: 'path_prefix', label: 'Prefix path (kosong = standar; mis. /snap)', type: 'text', placeholder: '' },
    { key: 'client_id', label: 'Client ID / X-CLIENT-KEY', type: 'text' },
    { key: 'partner_id', label: 'X-PARTNER-ID', type: 'text' },
    { key: 'channel_id', label: 'CHANNEL-ID (5 karakter)', type: 'text', placeholder: '95221' },
    { key: 'metode_va', label: 'Aktifkan Virtual Account', type: 'bool' },
    { key: 'partner_service_id', label: 'Kode biller / partnerServiceId VA (≤ 8 digit)', type: 'text', placeholder: '12345' },
    { key: 'panjang_customer_no', label: 'Panjang nomor pelanggan VA (6–20 digit)', type: 'number', placeholder: '12' },
    { key: 'metode_qris', label: 'Aktifkan QRIS MPM dinamis', type: 'bool' },
    { key: 'merchant_id', label: 'Merchant ID QRIS', type: 'text' },
    { key: 'terminal_id', label: 'Terminal ID QRIS (opsional)', type: 'text' },
    { key: 'path_qr_query', label: 'Path query status QRIS (kosong = /v1.0/qr/qr-mpm-query)', type: 'text' },
    { key: 'masa_berlaku_menit', label: 'Masa berlaku VA/QRIS (menit)', type: 'number', placeholder: '60' },
    { key: 'callback_client_id', label: 'Client ID bank saat memanggil notifikasi (X-CLIENT-KEY masuk)', type: 'text' },
    { key: 'callback_partner_id', label: 'X-PARTNER-ID bank pada notifikasi (opsional, dicocokkan bila diisi)', type: 'text' },
    { key: 'private_key', label: 'Kunci privat RSA RS (PKCS#8 PEM/base64) — tanda tangan token B2B', type: 'password', rahasia: true },
    { key: 'client_secret', label: 'Client secret (HMAC permintaan ke bank)', type: 'password', rahasia: true },
    { key: 'bank_public_key', label: 'Kunci publik RSA bank (verifikasi token notifikasi)', type: 'password', rahasia: true },
    { key: 'callback_client_secret', label: 'Secret HMAC notifikasi dari bank', type: 'password', rahasia: true },
  ],
};

const PATH = {
  token: '/v1.0/access-token/b2b',
  vaCreate: '/v1.0/transfer-va/create-va',
  vaStatus: '/v1.0/transfer-va/status',
  vaDelete: '/v1.0/transfer-va/delete-va',
  qrGenerate: '/v1.0/qr/qr-mpm-generate',
  qrQuery: '/v1.0/qr/qr-mpm-query',
  qrCancel: '/v1.0/qr/qr-mpm-cancel',
};
const POLA_PATH = /^(\/[A-Za-z0-9._~-]+)*$/;

function k(cfg) {
  return cfg.konfigurasi ?? {};
}

function wajib(cfg, field, label) {
  const v = String(k(cfg)[field] ?? cfg.rahasia?.[field] ?? '').trim();
  if (!v) throw new AppError(503, 'INTEGRASI_NONAKTIF', `SNAP BI: ${label} belum diisi di Konsol Sistem → Integrasi`);
  return v;
}

function jalur(cfg, kunci) {
  const prefix = String(k(cfg).path_prefix ?? '').trim().replace(/\/+$/, '');
  if (prefix && !POLA_PATH.test(prefix)) throw new AppError(503, 'KONFIGURASI_SALAH', 'SNAP BI: prefix path tidak valid');
  const khusus = kunci === 'qrQuery' ? String(k(cfg).path_qr_query ?? '').trim() : '';
  if (khusus && !/^\/[A-Za-z0-9._~\-/]+$/.test(khusus)) throw new AppError(503, 'KONFIGURASI_SALAH', 'SNAP BI: path query QRIS tidak valid');
  return `${prefix}${khusus || PATH[kunci]}`;
}

async function url(cfg, path) {
  const base = wajib(cfg, 'base_url', 'Base URL').replace(/\/+$/, '');
  const u = `${base}${path}`;
  await assertUrlAman(u, { label: 'SNAP BI', mode: cfg.mode });
  return u;
}

// ---- Token B2B (cache per kredensial) --------------------------------------------
const cacheToken = new Map();

export function resetCacheToken() {
  cacheToken.clear();
}

async function tokenB2B(cfg, ctx = {}) {
  const clientId = wajib(cfg, 'client_id', 'Client ID');
  const kunci = `${k(cfg).base_url}|${clientId}|${cfg.mode}`;
  const ada = cacheToken.get(kunci);
  if (ada && ada.exp > Date.now()) return ada.token;
  const privat = wajib(cfg, 'private_key', 'Kunci privat RSA');
  const ts = waktuSnap();
  let tanda;
  try {
    tanda = signAsimetris(privat, `${clientId}|${ts}`);
  } catch {
    throw new AppError(503, 'KONFIGURASI_SALAH', 'SNAP BI: kunci privat RSA tidak valid (gunakan PKCS#8 PEM)');
  }
  const path = jalur(cfg, 'token');
  const r = await panggil({
    kode: KODE, method: 'POST', url: await url(cfg, path), log: ctx.log,
    headers: { 'Content-Type': 'application/json', 'X-TIMESTAMP': ts, 'X-CLIENT-KEY': clientId, 'X-SIGNATURE': tanda },
    body: JSON.stringify({ grantType: 'client_credentials' }),
    ringkas: { grantType: 'client_credentials', client: clientId },
  });
  const j = r.json ?? {};
  if (r.status >= 300 || typeof j.accessToken !== 'string' || !j.accessToken) throw gagal(NAMA, r.status, j.responseMessage ?? j.responseCode);
  const detik = Math.max(60, Number(j.expiresIn) || 900);
  cacheToken.set(kunci, { token: j.accessToken, exp: Date.now() + (detik - 30) * 1000 });
  return j.accessToken;
}

/** Panggilan layanan bertanda tangan simetris. */
async function layanan(cfg, method, kunciPath, body, ctx = {}, ringkas = null) {
  const token = await tokenB2B(cfg, ctx);
  const path = jalur(cfg, kunciPath);
  const ts = waktuSnap();
  const teks = JSON.stringify(body);
  const secret = wajib(cfg, 'client_secret', 'Client secret');
  const r = await panggil({
    kode: KODE, method, url: await url(cfg, path), log: ctx.log,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-TIMESTAMP': ts,
      'X-SIGNATURE': signSimetris(secret, { method, path, token, body: teks, timestamp: ts }),
      'X-PARTNER-ID': wajib(cfg, 'partner_id', 'X-PARTNER-ID'),
      'X-EXTERNAL-ID': externalId(),
      'CHANNEL-ID': wajib(cfg, 'channel_id', 'CHANNEL-ID'),
    },
    body: teks,
    ringkas: ringkas ?? body,
  });
  if (r.status === 401) cacheToken.clear(); // token kedaluwarsa/dicabut di sisi bank → minta ulang berikutnya
  return r;
}

const sukses = (r) => r.status >= 200 && r.status < 300 && /^2\d\d/.test(String(r.json?.responseCode ?? '200'));

/** Data VA deterministik dari transaksi (order_id → customerNo). */
export function dataVa(cfg, orderId) {
  const psi = partnerServiceIdSnap(wajib(cfg, 'partner_service_id', 'partnerServiceId VA'));
  if (!/^\s*\d{1,8}$/.test(psi)) throw new AppError(503, 'KONFIGURASI_SALAH', 'SNAP BI: partnerServiceId harus angka ≤ 8 digit');
  const customerNo = customerNoDari(orderId, k(cfg).panjang_customer_no);
  return { partnerServiceId: psi, customerNo, virtualAccountNo: `${psi}${customerNo}`, nomor: `${psi.trim()}${customerNo}` };
}

/** Peta latestTransactionStatus QRIS (SNAP) → status SIMRS. */
export function petaStatusQr(s) {
  switch (String(s ?? '')) {
    case '00':
      return 'DIBAYAR';
    case '04':
      return 'REFUND';
    case '05':
      return 'DIBATALKAN';
    case '06':
      return 'GAGAL';
    default:
      return 'MENUNGGU'; // 01 initiated, 02 paying, 03 pending, 07 not found
  }
}

export const snapBi = {
  kode: 'SNAP_BI',
  integrasi: KODE,
  nama: NAMA,
  metode(cfg) {
    return [k(cfg).metode_va && 'VA', k(cfg).metode_qris && 'QRIS'].filter(Boolean);
  },

  async createPayment(cfg, p, ctx = {}) {
    const exp = waktuSnap(p.kedaluwarsa);
    if (p.metode === 'VA') {
      const va = dataVa(cfg, p.orderId);
      const body = {
        partnerServiceId: va.partnerServiceId,
        customerNo: va.customerNo,
        virtualAccountNo: va.virtualAccountNo,
        virtualAccountName: String(p.deskripsi).slice(0, 255),
        trxId: p.orderId,
        totalAmount: { value: nilaiSnap(p.jumlah), currency: 'IDR' },
        virtualAccountTrxType: 'C', // closed amount — nominal harus persis
        expiredDate: exp,
        additionalInfo: {},
      };
      const r = await layanan(cfg, 'POST', 'vaCreate', body, ctx);
      if (!sukses(r)) throw gagal(NAMA, r.status, r.json?.responseMessage ?? r.json?.responseCode);
      const nomor = String(r.json?.virtualAccountData?.virtualAccountNo ?? va.virtualAccountNo).replace(/\s+/g, '');
      if (!/^\d{6,30}$/.test(nomor)) throw gagal(NAMA, r.status, 'respons tidak berisi nomor VA yang sah');
      return { refProvider: `VA${nomor}`, vaNomor: nomor, vaBank: String(k(cfg).nama_bank ?? '').slice(0, 60) || null, qrString: null, qrUrl: null, redirectUrl: null, statusProvider: r.json?.responseCode ?? null };
    }
    const body = {
      partnerReferenceNo: p.orderId,
      amount: { value: nilaiSnap(p.jumlah), currency: 'IDR' },
      merchantId: wajib(cfg, 'merchant_id', 'Merchant ID QRIS'),
      ...(k(cfg).terminal_id ? { terminalId: String(k(cfg).terminal_id) } : {}),
      validityPeriod: exp,
    };
    const r = await layanan(cfg, 'POST', 'qrGenerate', body, ctx);
    const j = r.json ?? {};
    if (!sukses(r) || typeof j.qrContent !== 'string' || !j.qrContent || j.qrContent.length > 1000) throw gagal(NAMA, r.status, j.responseMessage ?? 'respons tidak berisi qrContent');
    return { refProvider: String(j.referenceNo ?? p.orderId).slice(0, 100), qrString: j.qrContent, qrUrl: null, redirectUrl: null, statusProvider: j.responseCode ?? null };
  },

  async getStatus(cfg, trx, ctx = {}) {
    if (trx.metode === 'VA') {
      const va = dataVa(cfg, trx.order_id);
      const r = await layanan(cfg, 'POST', 'vaStatus', { partnerServiceId: va.partnerServiceId, customerNo: va.customerNo, virtualAccountNo: va.virtualAccountNo, inquiryRequestId: trx.order_id }, ctx);
      const j = r.json ?? {};
      if (r.status === 404) return { status: 'MENUNGGU', statusProvider: String(j.responseCode ?? '404'), jumlah: null, mataUang: 'IDR', saluran: 'VA' };
      if (!sukses(r)) throw gagal(NAMA, r.status, j.responseMessage ?? j.responseCode);
      const d = j.virtualAccountData ?? {};
      const flag = String(d.paymentFlagStatus ?? j.additionalInfo?.paymentFlagStatus ?? '');
      const paid = d.paidAmount ?? d.totalAmount ?? null;
      return {
        status: flag === '00' ? 'DIBAYAR' : 'MENUNGGU',
        statusProvider: flag ? `FLAG_${flag}` : String(j.responseCode ?? ''),
        jumlah: paid ? keRupiah(paid.value) : null,
        mataUang: paid?.currency ?? 'IDR',
        saluran: 'VA',
        refProvider: null,
      };
    }
    const r = await layanan(cfg, 'POST', 'qrQuery', {
      originalReferenceNo: trx.ref_provider ?? undefined,
      originalPartnerReferenceNo: trx.order_id,
      serviceCode: '47',
      merchantId: wajib(cfg, 'merchant_id', 'Merchant ID QRIS'),
    }, ctx);
    const j = r.json ?? {};
    if (!sukses(r)) throw gagal(NAMA, r.status, j.responseMessage ?? j.responseCode);
    return {
      status: petaStatusQr(j.latestTransactionStatus),
      statusProvider: `QR_${j.latestTransactionStatus ?? '-'}`,
      jumlah: j.amount ? keRupiah(j.amount.value) : null,
      mataUang: j.amount?.currency ?? 'IDR',
      saluran: 'QRIS',
      refProvider: null,
    };
  },

  async cancel(cfg, trx, ctx = {}) {
    if (trx.metode === 'VA') {
      const va = dataVa(cfg, trx.order_id);
      const r = await layanan(cfg, 'DELETE', 'vaDelete', { partnerServiceId: va.partnerServiceId, customerNo: va.customerNo, virtualAccountNo: va.virtualAccountNo, trxId: trx.order_id }, ctx);
      return sukses(r) || r.status === 404 ? { ok: true, statusProvider: r.json?.responseCode ?? null } : { ok: false, pesan: String(r.json?.responseMessage ?? r.status) };
    }
    const r = await layanan(cfg, 'POST', 'qrCancel', {
      originalPartnerReferenceNo: trx.order_id,
      originalReferenceNo: trx.ref_provider ?? undefined,
      merchantId: wajib(cfg, 'merchant_id', 'Merchant ID QRIS'),
      reason: 'Dibatalkan kasir',
    }, ctx);
    return sukses(r) ? { ok: true, statusProvider: r.json?.responseCode ?? null } : { ok: false, pesan: String(r.json?.responseMessage ?? r.status) };
  },

  verifyWebhook() {
    // Notifikasi SNAP memakai alur token B2B + HMAC tersendiri (snap.webhook.js), bukan /webhook/:provider.
    throw new AppError(404, 'NOT_FOUND', 'Gunakan endpoint notifikasi SNAP');
  },

  async test(cfg, ctx = {}) {
    cacheToken.clear();
    await tokenB2B(cfg, ctx);
    return { ok: true, pesan: 'Token B2B SNAP berhasil diperoleh dari bank' };
  },
};
