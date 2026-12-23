/**
 * KRIPTOGRAFI STANDAR SNAP BANK INDONESIA (fungsi murni, diuji di tests/snap-edc-f1.test.js).
 *
 * Standar Nasional Open API Pembayaran (SNAP) — Keamanan (apidevportal.aspi-indonesia.or.id, layanan 73):
 *   Token B2B  : X-SIGNATURE = base64( SHA256withRSA( privateKey, clientId + "|" + X-TIMESTAMP ) )
 *   Transaksi  : X-SIGNATURE = base64( HMAC_SHA512( clientSecret,
 *                  HTTPMethod + ":" + EndpointUrl + ":" + AccessToken + ":" +
 *                  Lowercase(HexEncode(SHA-256(minify(RequestBody)))) + ":" + X-TIMESTAMP ) )
 *   X-TIMESTAMP: yyyy-MM-ddTHH:mm:ssTZD (mis. 2026-11-17T10:15:30+07:00)
 *   X-EXTERNAL-ID: string numerik ≤ 36, unik dalam hari yang sama (duplikat → 409 Conflict).
 */
import crypto from 'node:crypto';

/** Waktu SNAP dalam WIB: 2026-11-17T10:15:30+07:00. */
export function waktuSnap(date = new Date()) {
  const d = new Date(date.getTime() + 7 * 3600_000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}+07:00`;
}

/** Apakah X-TIMESTAMP valid & dalam toleransi (anti replay). */
export function timestampSah(ts, { toleransiMs = 5 * 60_000, now = Date.now() } = {}) {
  if (typeof ts !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.test(ts)) return false;
  const t = Date.parse(ts);
  return Number.isFinite(t) && Math.abs(now - t) <= toleransiMs;
}

/**
 * Minify JSON MENTAH tanpa mengubah urutan/representasi nilai: buang spasi/baris baru di luar string.
 * (JSON.parse → JSON.stringify bisa mengubah angka "10000.00" → 10000 sehingga hash berbeda.)
 */
export function minifyJson(raw) {
  const s = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw ?? '');
  let out = '';
  let dalam = false;
  let escape = false;
  for (const ch of s) {
    if (dalam) {
      out += ch;
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') dalam = false;
      continue;
    }
    if (ch === '"') {
      dalam = true;
      out += ch;
    } else if (!/\s/.test(ch)) out += ch;
  }
  return out;
}

export const hashBody = (raw) => crypto.createHash('sha256').update(minifyJson(raw), 'utf8').digest('hex').toLowerCase();

export function stringToSignTransaksi({ method, path, token, body, timestamp }) {
  return `${String(method).toUpperCase()}:${path}:${token}:${hashBody(body ?? '')}:${timestamp}`;
}

export function signSimetris(secret, p) {
  return crypto.createHmac('sha512', String(secret)).update(stringToSignTransaksi(p), 'utf8').digest('base64');
}

/** Normalisasi kunci PEM: menerima PEM utuh, PEM dengan "\n" literal, atau isi base64 saja. */
export function pem(kunci, jenis) {
  let k = String(kunci ?? '').trim().replace(/\\n/g, '\n');
  if (!k) return null;
  if (!k.includes('-----BEGIN')) {
    const isi = k.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') ?? '';
    k = `-----BEGIN ${jenis}-----\n${isi}\n-----END ${jenis}-----\n`;
  }
  return k;
}

export function signAsimetris(privateKeyPem, data) {
  return crypto.sign('RSA-SHA256', Buffer.from(data, 'utf8'), pem(privateKeyPem, 'PRIVATE KEY')).toString('base64');
}

export function verifyAsimetris(publicKeyPem, data, signatureB64) {
  try {
    return crypto.verify('RSA-SHA256', Buffer.from(data, 'utf8'), pem(publicKeyPem, 'PUBLIC KEY'), Buffer.from(String(signatureB64 ?? ''), 'base64'));
  } catch {
    return false;
  }
}

/** Perbandingan constant-time dua string base64/teks. */
export function samaAman(a, b) {
  const ha = crypto.createHash('sha256').update(String(a ?? ''), 'utf8').digest();
  const hb = crypto.createHash('sha256').update(String(b ?? ''), 'utf8').digest();
  return Boolean(a) && Boolean(b) && crypto.timingSafeEqual(ha, hb);
}

/** X-EXTERNAL-ID numerik unik (≤ 36 digit). */
export const externalId = () => `${Date.now()}${crypto.randomInt(0, 1e9).toString().padStart(9, '0')}`;

/** Nomor pelanggan VA deterministik dari order_id (angka, panjang tetap). */
export function customerNoDari(orderId, panjang = 12) {
  const n = Math.min(20, Math.max(6, Number(panjang) || 12));
  const h = BigInt(`0x${crypto.createHash('sha256').update(String(orderId)).digest('hex')}`);
  return (h % 10n ** BigInt(n)).toString().padStart(n, '0');
}

/** partnerServiceId SNAP: 8 karakter, rata kanan dengan spasi di kiri. */
export const partnerServiceIdSnap = (v) => String(v ?? '').trim().slice(0, 8).padStart(8, ' ');

/** Nominal SNAP: "150000.00". */
export const nilaiSnap = (n) => `${Math.round(Number(n) || 0)}.00`;
