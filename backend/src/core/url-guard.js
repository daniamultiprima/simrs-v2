/**
 * PENJAGA URL INTEGRASI (anti SSRF — OWASP API7).
 *
 * URL integrasi diisi Super Admin. Tanpa pemeriksaan, URL bisa diarahkan ke
 * layanan internal (mis. http://127.0.0.1:3306, metadata cloud 169.254.169.254)
 * dan tombol "Uji koneksi" disalahgunakan untuk memindai jaringan internal.
 *
 * Aturan:
 *  - hanya http:// atau https://, tanpa kredensial di URL (user:pass@)
 *  - mode PROD: wajib https:// dan host harus alamat publik
 *  - alamat privat/loopback hanya boleh untuk integrasi yang memang berada di
 *    jaringan lokal RS (E-Klaim, WhatsApp gateway lokal, LIS) atau mode DEV
 *    (server tiruan saat pengujian)
 *  - alamat link-local / metadata cloud (169.254.x.x), 0.0.0.0, multicast SELALU ditolak
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { BadRequest } from './errors.js';

/** Integrasi yang memang lazim berada di jaringan lokal RS. */
export const INTEGRASI_LOKAL = new Set(['EKLAIM', 'WHATSAPP', 'LIS', 'DUKCAPIL', 'TTE']);

function ipv4Kind(ip) {
  const [a, b] = ip.split('.').map(Number);
  if (a === 0 || (a === 169 && b === 254) || a >= 224) return 'terlarang';
  if (a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return 'privat';
  return 'publik';
}

/**
 * Alamat IPv4 yang "dibungkus" IPv6: ::ffff:a.b.c.d / ::ffff:7f00:1 (mapped),
 * ::a.b.c.d / ::7f00:1 (compatible, usang), 64:ff9b::a.b.c.d (NAT64).
 * PENTING: `new URL('http://[::ffff:127.0.0.1]/')` menormalkan host ke bentuk HEKSA
 * (::ffff:7f00:1) — tanpa penanganan ini loopback/metadata lolos sebagai "publik".
 */
function ipv4DalamIpv6(v) {
  const m = /^(?:::ffff:(?:0:)?|::|64:ff9b::)(.+)$/.exec(v);
  if (!m) return null;
  const sisa = m[1];
  if (net.isIPv4(sisa)) return sisa;
  const hx = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(sisa);
  if (!hx) return null;
  const a = parseInt(hx[1], 16);
  const b = parseInt(hx[2], 16);
  return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
}

/** Golongkan alamat IP: 'publik' | 'privat' | 'terlarang'. */
export function ipKind(ip) {
  if (net.isIPv4(ip)) return ipv4Kind(ip);
  const v = String(ip).toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (v === '::') return 'terlarang';
  if (v === '::1') return 'privat';
  const v4 = ipv4DalamIpv6(v);
  if (v4) return ipv4Kind(v4);
  if (v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb')) return 'terlarang';
  if (v.startsWith('fc') || v.startsWith('fd')) return 'privat';
  return 'publik';
}

/**
 * Validasi URL integrasi. Lempar 400 bila tidak aman.
 * @param {string} raw
 * @param {{ label: string, mode: 'DEV'|'PROD', izinkanPrivat?: boolean }} opt
 */
export async function assertUrlAman(raw, { label, mode, izinkanPrivat = false }) {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    throw BadRequest(`${label}: URL tidak valid`);
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw BadRequest(`${label}: hanya http:// atau https://`);
  if (u.username || u.password) throw BadRequest(`${label}: jangan menaruh username/password di URL`);
  if (mode === 'PROD' && u.protocol !== 'https:' && !izinkanPrivat) throw BadRequest(`${label}: mode PROD wajib memakai https://`);

  const host = u.hostname.replace(/^\[|\]$/g, '');
  let addrs;
  try {
    addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  } catch {
    // Host belum bisa di-resolve (mis. DNS internal RS belum aktif) — hanya boleh di DEV.
    if (mode === 'DEV') return;
    throw BadRequest(`${label}: nama host "${host}" tidak dapat ditemukan`);
  }
  for (const ip of addrs) {
    const kind = ipKind(ip);
    if (kind === 'terlarang') throw BadRequest(`${label}: alamat ${ip} tidak diizinkan`);
    if (kind === 'privat' && !izinkanPrivat && mode === 'PROD') {
      throw BadRequest(`${label}: alamat jaringan lokal (${ip}) tidak diizinkan untuk integrasi publik pada mode PROD`);
    }
  }
}

// =============================================================================
// PENGUJIAN LOKAL DENGAN SERVER TIRUAN (HANYA DEV/TEST — DITOLAK DI PRODUKSI)
// =============================================================================
/**
 * Integrasi yang URL-nya bisa diisi dari UI (BPJS, SATUSEHAT, SIRANAP, dst.) sudah boleh
 * diarahkan ke 127.0.0.1 pada mode DEV. Payment gateway (Midtrans/Xendit/Stripe) sengaja
 * memakai host resmi yang TERTANAM di kode, sehingga alur pembayaran tidak bisa diuji
 * dengan server tiruan. Untuk pengembangan/QA saja:
 *
 *   INTEGRASI_IZINKAN_LOKAL=true
 *   INTEGRASI_TIRUAN_URL=http://127.0.0.1:4990     (hanya loopback, tanpa path)
 *
 * → panggilan ke host resmi provider pada DAFTAR di bawah dialihkan ke
 *   `${INTEGRASI_TIRUAN_URL}/__host/<host-asli><path>` (lihat scripts/mock-integrasi).
 * Diabaikan bila NODE_ENV=production (dan config/env.js menolak start bila flag ini
 * diset di produksi). Hanya host provider pada daftar di bawah yang dialihkan.
 */
export const HOST_DAPAT_DITIRU = new Set([
  'api.midtrans.com', 'app.midtrans.com', 'api.sandbox.midtrans.com', 'app.sandbox.midtrans.com',
  'api.xendit.co', 'api.stripe.com',
]);

/** Origin server tiruan lokal (string) bila pengalihan uji aktif & sah; selain itu null. */
export function urlTiruanLokal(e = process.env) {
  if (String(e.INTEGRASI_IZINKAN_LOKAL ?? '').toLowerCase() !== 'true') return null;
  if (e.NODE_ENV === 'production') return null;
  let u;
  try {
    u = new URL(String(e.INTEGRASI_TIRUAN_URL ?? ''));
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const loopback = host === 'localhost' || host === '::1' || (net.isIPv4(host) && host.startsWith('127.'));
  if (!['http:', 'https:'].includes(u.protocol) || !loopback || u.username || u.password || (u.pathname !== '/' && u.pathname !== '')) return null;
  return u.origin;
}

/**
 * Alihkan URL provider ke server tiruan lokal (hanya bila urlTiruanLokal() aktif dan host
 * termasuk HOST_DAPAT_DITIRU). Selain itu URL dikembalikan apa adanya.
 */
export function alihkanUjiLokal(url, e = process.env) {
  const tiruan = urlTiruanLokal(e);
  if (!tiruan) return url;
  let u;
  try {
    u = new URL(String(url));
  } catch {
    return url;
  }
  if (!HOST_DAPAT_DITIRU.has(u.hostname)) return url;
  return `${tiruan}/__host/${u.hostname}${u.pathname}${u.search}`;
}
