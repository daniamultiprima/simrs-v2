/**
 * Utilitas bersama adapter payment gateway: panggilan HTTP (dengan batas waktu),
 * perbandingan constant-time, dan pembersih data sebelum disimpan / dicatat.
 *
 * KEAMANAN:
 *  - Header Authorization TIDAK PERNAH ikut dicatat ke integrasi_log.
 *  - bersihkan() membuang field bertanda tangan / token sebelum disimpan
 *    (mis. signature_key Midtrans) dan memotong data yang terlalu besar.
 *  - Host respons (URL gambar QR / halaman bayar) diperiksa terhadap daftar host resmi
 *    provider sebelum dipakai (lihat hostResmi()).
 */
import crypto from 'node:crypto';
import { AppError } from '../../../core/errors.js';
import { alihkanUjiLokal } from '../../../core/url-guard.js';

const BATAS_WAKTU_MS = 15_000;
const KUNCI_SENSITIF = /(signature|secret|password|token|api_?key|server_?key|authorization)/i;

/** Hapus field sensitif secara rekursif + batasi ukuran (untuk disimpan/dicatat). */
export function bersihkan(v, depth = 0) {
  if (v == null || typeof v !== 'object') return typeof v === 'string' ? v.slice(0, 2000) : v;
  if (depth > 6) return '[terlalu dalam]';
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => bersihkan(x, depth + 1));
  const out = {};
  for (const [k, val] of Object.entries(v)) {
    if (KUNCI_SENSITIF.test(k)) continue;
    out[k] = bersihkan(val, depth + 1);
  }
  return out;
}

/**
 * Bandingkan dua string secara constant-time. Keduanya di-hash SHA-256 dulu sehingga
 * panjangnya selalu sama (timingSafeEqual tidak bocor informasi panjang/isi).
 */
export function samaAman(a, b) {
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  if (!sa || !sb) return false;
  const ha = crypto.createHash('sha256').update(sa, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(sb, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb) && sa === sb;
}

/** Header Basic auth "username:" (password kosong) — dipakai Midtrans & Xendit. */
export const basicAuth = (username) => `Basic ${Buffer.from(`${username}:`, 'utf8').toString('base64')}`;

/** Ubah nominal provider ("275000.00" / 275000) → rupiah bulat, atau null bila tidak valid. */
export function keRupiah(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.round(n);
}

/** Pastikan URL dari respons provider memang menuju host resmi provider. */
export function hostResmi(url, hosts) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' && hosts.includes(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Panggil API provider.
 * @param {{ method:string, url:string, headers?:Record<string,string>, body?:string, log?:Function, kode:string, ringkas?:any }} p
 *   `ringkas` = ringkasan request yang aman dicatat (tanpa rahasia).
 * @returns {Promise<{ status:number, json:any }>}
 */
export async function panggil({ method, url, headers = {}, body, log, kode, ringkas }) {
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), BATAS_WAKTU_MS);
  let res;
  let json = null;
  try {
    // alihkanUjiLokal: hanya aktif di DEV/QA dengan INTEGRASI_IZINKAN_LOKAL (server tiruan), selain itu URL tetap.
    res = await globalThis.fetch(alihkanUjiLokal(url), { method, headers, body, signal: ctrl.signal, redirect: 'error' });
    const text = await res.text();
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { _teks: text.slice(0, 500) };
    }
  } catch (err) {
    await log?.({ kode, method, endpoint: url, statusHttp: 0, pesan: `Gagal terhubung: ${err.name === 'AbortError' ? 'batas waktu habis' : err.message}`, durasiMs: Date.now() - started, request: ringkas });
    throw new AppError(502, 'GATEWAY_TIDAK_TERHUBUNG', 'Penyedia pembayaran tidak dapat dihubungi. Coba lagi sebentar.');
  } finally {
    clearTimeout(timer);
  }
  await log?.({ kode, method, endpoint: url, statusHttp: res.status, durasiMs: Date.now() - started, request: ringkas, response: bersihkan(json) });
  return { status: res.status, json };
}

/** Lempar error yang ramah dari respons gagal provider (pesan provider dipotong, tanpa data sensitif). */
export function gagal(nama, status, pesan) {
  const p = String(pesan ?? '').replace(/\s+/g, ' ').slice(0, 200);
  return new AppError(502, 'GATEWAY_GAGAL', `${nama} menolak permintaan (HTTP ${status})${p ? `: ${p}` : ''}`);
}

/** Format waktu "YYYY-MM-DD HH:mm:ss +0700" (WIB) — format yang diminta Midtrans. */
export function waktuWib(date) {
  const d = new Date(date.getTime() + 7 * 3600_000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0700`;
}
