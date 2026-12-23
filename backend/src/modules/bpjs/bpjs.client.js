/**
 * KLIEN HTTP BRIDGING BPJS KESEHATAN (VClaim 2.0, Antrean RS, Aplicares, Apotek Online).
 *
 * Kredensial TIDAK lagi diambil dari .env, melainkan dari brankas terenkripsi
 * yang diisi Super Admin (Konsol Sistem → Integrasi & Kredensial):
 *   BPJS_VCLAIM   : base_url, kode_ppk, cons_id, secret_key*, user_key*
 *   BPJS_ANTREAN  : base_url, cons_id?, secret_key*?, user_key*  (cons/secret kosong = pakai VClaim)
 *   BPJS_APLICARES: base_url, kode_ppk, cons_id?, secret_key*?
 *   BPJS_APOTEK   : base_url, kode_apotek, user_key*
 *
 * Aturan teknis BPJS:
 *  - Header: X-cons-id, X-timestamp (detik UTC), X-signature = base64(HMAC-SHA256("consId&timestamp", secret)), user_key
 *  - POST/PUT/DELETE VClaim: body JSON tetapi Content-Type "Application/x-www-form-urlencoded"
 *  - Respons terenkripsi (AES-256-CBC + LZString) → didekripsi di bpjs.crypto.js
 *  - metaData.code "200" (VClaim) / metadata.code 200 atau 1 (Antrean) = sukses
 *
 * Setiap panggilan dicatat di integrasi_log (tanpa kredensial).
 */
import { AppError } from '../../core/errors.js';
import { requireIntegrasi, getIntegrasi, logIntegrasi } from '../../core/integrasi.js';
import { makeSignature, decryptResponse } from './bpjs.crypto.js';

const TIMEOUT_MS = 15_000;

// ---- Penyamaran data pribadi untuk integrasi_log (UU 27/2022 PDP) -------------
/** Kunci objek berisi data pribadi pasien/peserta → nilainya disamarkan di log. */
const KUNCI_PII = new Set([
  'nik', 'nokartu', 'nomorkartu', 'noka', 'nopeserta', 'nomor_kartu', 'nomorkk', 'noktp',
  'nama', 'namapeserta', 'namapasien', 'nama_pasien', 'tgllahir', 'tanggallahir', 'tgl_lahir',
  'notelp', 'notelepon', 'nohp', 'no_hp', 'telepon', 'alamat', 'email',
]);
const samarTeks = (v) => {
  const t = String(v ?? '');
  if (!t) return t;
  return t.length <= 4 ? '***' : `${t.slice(0, 2)}***${t.slice(-2)}`;
};
/**
 * Samarkan data pribadi (NIK 16 digit, No. kartu 13 digit, nama, tgl lahir, telepon, alamat)
 * sebelum ditulis ke integrasi_log. Objek disalin (aslinya tidak diubah).
 */
export function samarkanPii(v, depth = 0) {
  if (v == null || depth > 8) return v;
  if (typeof v === 'string') {
    return v
      .replace(/(?<!\d)\d{16}(?!\d)/g, (m) => `${m.slice(0, 4)}********${m.slice(-4)}`)
      .replace(/(?<!\d)\d{13}(?!\d)/g, (m) => `${m.slice(0, 3)}*******${m.slice(-3)}`);
  }
  if (Array.isArray(v)) return v.map((x) => samarkanPii(x, depth + 1));
  if (typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k, KUNCI_PII.has(k.toLowerCase()) && (typeof x === 'string' || typeof x === 'number') ? samarTeks(x) : samarkanPii(x, depth + 1)]),
    );
  }
  return v;
}

// ---- Cegah kirim ganda (klik dua kali / dua tab) -------------------------------
const sedangJalan = new Set();
/**
 * Jalankan `fn` hanya bila tidak ada proses lain dengan kunci yang sama sedang berjalan
 * (mis. terbitkan SEP untuk kunjungan yang sama). Proses kedua ditolak 409.
 */
export async function sekaliJalan(kunci, fn, pesan = 'Permintaan yang sama sedang diproses, tunggu sebentar') {
  if (sedangJalan.has(kunci)) throw new AppError(409, 'SEDANG_DIPROSES', pesan);
  sedangJalan.add(kunci);
  try {
    return await fn();
  } finally {
    sedangJalan.delete(kunci);
  }
}

/**
 * Bentuk konfigurasi siap pakai dari baris integrasi.
 * Antrean/Aplicares/Apotek boleh "meminjam" cons_id & secret VClaim.
 */
export async function loadConfig(kode, { cfg: given = null } = {}) {
  // `given` dipakai uji koneksi (boleh belum diaktifkan); selain itu wajib aktif.
  const cfg = given ?? (await requireIntegrasi(kode));
  let consId = cfg.konfigurasi.cons_id;
  let secret = cfg.rahasia.secret_key;
  let userKey = cfg.rahasia.user_key ?? null;
  if ((!consId || !secret || !userKey) && kode !== 'BPJS_VCLAIM') {
    const v = await getIntegrasi('BPJS_VCLAIM');
    // Cons ID & secret dipinjam berpasangan (signature harus dari pasangan yang sama).
    if (!consId || !secret) {
      consId = v?.konfigurasi.cons_id;
      secret = v?.rahasia.secret_key;
    }
    // Aplicares: user_key opsional — bila kosong pakai user key VClaim.
    if (!userKey && kode === 'BPJS_APLICARES') userKey = v?.rahasia.user_key ?? null;
  }
  return {
    kode,
    baseUrl: String(cfg.konfigurasi.base_url ?? '').replace(/\/+$/, ''),
    kodePpk: cfg.konfigurasi.kode_ppk ?? null,
    kodeApotek: cfg.konfigurasi.kode_apotek ?? null,
    consId,
    secret,
    userKey,
    mode: cfg.mode,
    konfigurasi: cfg.konfigurasi,
  };
}

/** Opsi default per layanan. */
/**
 * Opsi default per layanan (katalog trust-mark):
 *  - VClaim & Apotek Online: Content-Type "Application/x-www-form-urlencoded" (body tetap JSON), respons terenkripsi.
 *  - Antrean RS: body JSON, respons terenkripsi (kecuali dashboard → { encrypted:false }).
 *  - Aplicares: application/json, respons TIDAK terenkripsi, user_key dikirim bila tersedia.
 * userKey: true = wajib, false = tidak dikirim, 'opsional' = dikirim bila ada.
 */
export const SERVICE_DEFAULTS = {
  BPJS_VCLAIM: { contentType: 'form', encrypted: true, userKey: true },
  BPJS_ANTREAN: { contentType: 'json', encrypted: true, userKey: true },
  BPJS_APLICARES: { contentType: 'json', encrypted: false, userKey: 'opsional' },
  BPJS_APOTEK: { contentType: 'form', encrypted: true, userKey: true },
};

/** Pastikan field wajib konfigurasi ada (pesan jelas untuk Super Admin). */
function assertConfig(c, { needUserKey = true } = {}) {
  const kurang = [];
  if (!c.baseUrl) kurang.push('Base URL');
  if (!c.consId) kurang.push('Consumer ID');
  if (!c.secret) kurang.push('Consumer Secret');
  if (needUserKey && !c.userKey) kurang.push('User Key');
  if (kurang.length) throw new AppError(503, 'INTEGRASI_NONAKTIF', `Konfigurasi ${c.kode} belum lengkap: ${kurang.join(', ')}`);
}

/**
 * Inti pemanggilan — menerima konfigurasi langsung (dipakai juga oleh unit test
 * dengan server tiruan, tanpa database).
 *
 * @param {object} c hasil loadConfig()
 * @param {{ method:'GET'|'POST'|'PUT'|'DELETE', path:string, body?:any, contentType?:'form'|'json',
 *           encrypted?:boolean, userKey?:boolean, penggunaId?:number|null }} req
 * @returns {Promise<{ meta:{ code:string, message:string }, response:any }>}
 */
export async function callWithConfig(c, { method, path, body, contentType = 'form', encrypted = true, userKey = true, penggunaId = null }) {
  assertConfig(c, { needUserKey: userKey === true });
  const timestamp = String(Math.floor(Date.now() / 1000)); // detik UTC (epoch)
  const headers = {
    'X-cons-id': String(c.consId),
    'X-timestamp': timestamp,
    'X-signature': makeSignature(c.consId, c.secret, timestamp),
    Accept: 'application/json',
  };
  if (userKey === true || (userKey === 'opsional' && c.userKey)) headers.user_key = c.userKey;
  // Katalog VClaim/Apotek mencantumkan Content-Type form untuk SEMUA method (termasuk GET).
  if (contentType === 'form') headers['Content-Type'] = 'Application/x-www-form-urlencoded';
  else if (method !== 'GET') headers['Content-Type'] = 'application/json';

  const started = Date.now();
  const url = `${c.baseUrl}${path}`;
  const bodyStr = body === undefined || method === 'GET' ? undefined : JSON.stringify(body);
  // Log tanpa data pribadi: No. kartu/NIK di path & isian pribadi di body/respons disamarkan.
  const logPath = samarkanPii(path);
  const logReq = bodyStr === undefined ? undefined : samarkanPii(body);
  let res;
  let json;
  try {
    // redirect 'error': server tujuan tidak boleh membelokkan permintaan ke host lain (anti SSRF).
    res = await fetch(url, { method, headers, body: bodyStr, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const timeout = err?.name === 'TimeoutError';
    const pesan = timeout ? `Server BPJS tidak merespons (timeout ${TIMEOUT_MS / 1000} detik)` : 'Tidak dapat terhubung ke server BPJS';
    await logIntegrasi({ kode: c.kode, method, endpoint: logPath, pesan, durasiMs: Date.now() - started, request: logReq, penggunaId });
    throw new AppError(504, 'BPJS_UNREACHABLE', pesan);
  }

  try {
    json = await res.json();
  } catch {
    await logIntegrasi({ kode: c.kode, method, endpoint: logPath, statusHttp: res.status, pesan: 'Respons bukan JSON', durasiMs: Date.now() - started, request: logReq, penggunaId });
    throw new AppError(502, 'BPJS_BAD_RESPONSE', `Respons BPJS tidak valid (HTTP ${res.status})`);
  }

  // VClaim memakai "metaData", Antrean/Aplicares memakai "metadata".
  const meta = json.metaData ?? json.metadata ?? {};
  const code = String(meta.code ?? res.status);
  const message = String(meta.message ?? '');
  const sukses = code === '200' || code === '1' || code === '201' && /ok|berhasil|sukses/i.test(message);

  let response = json.response ?? null;
  if (sukses && encrypted && typeof response === 'string' && response.length > 0) {
    try {
      response = decryptResponse(response, c.consId, c.secret, timestamp);
    } catch {
      await logIntegrasi({ kode: c.kode, method, endpoint: logPath, statusHttp: res.status, kodeRespon: code, pesan: 'Gagal dekripsi', durasiMs: Date.now() - started, request: logReq, penggunaId });
      throw new AppError(502, 'BPJS_DECRYPT', 'Gagal mendekripsi respons BPJS (periksa Consumer ID / Secret)');
    }
  }

  await logIntegrasi({ kode: c.kode, method, endpoint: logPath, statusHttp: res.status, kodeRespon: code, pesan: message, durasiMs: Date.now() - started, request: logReq, response: samarkanPii(response), penggunaId });

  if (!sukses) {
    // Pesan BPJS diteruskan apa adanya agar petugas tahu apa yang salah
    // (mis. "Peserta tidak aktif", "Rujukan sudah digunakan").
    const status = res.status >= 500 ? 502 : 422;
    throw new AppError(status, 'BPJS_ERROR', `BPJS: ${message || 'permintaan ditolak'}`, { bpjsCode: code });
  }
  return { meta: { code, message: message || 'OK' }, response };
}

/**
 * Panggil layanan BPJS berdasarkan kode integrasi.
 * @param {'BPJS_VCLAIM'|'BPJS_ANTREAN'|'BPJS_APLICARES'|'BPJS_APOTEK'} kode
 */
export async function bpjsCall(kode, req) {
  const c = await loadConfig(kode);
  return callWithConfig(c, { ...SERVICE_DEFAULTS[kode], ...req });
}

/** Singkatan VClaim. */
export const vclaim = (method, path, body, penggunaId) => bpjsCall('BPJS_VCLAIM', { method, path, body, penggunaId });

/** Encode komponen path agar input pengguna tidak bisa menyisipkan "/../". */
export const seg = (v) => encodeURIComponent(String(v ?? '').trim());
