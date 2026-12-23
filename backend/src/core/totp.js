/**
 * TOTP (Time-based One-Time Password, RFC 6238) — verifikasi dua langkah.
 * Kompatibel dengan Google Authenticator, Microsoft Authenticator, Authy, dsb.
 * Diimplementasikan dengan node:crypto (tanpa dependensi tambahan).
 *  - HMAC-SHA1, 6 digit, periode 30 detik (bawaan aplikasi authenticator)
 *  - toleransi ±1 langkah (jam HP sedikit berbeda)
 *  - anti replay: langkah yang sudah dipakai tidak boleh dipakai lagi
 */
import crypto from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    value = ((value << 5) | B32.indexOf(ch)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Buat secret acak 160-bit (base32), sesuai rekomendasi RFC 4226. */
export const generateSecret = () => base32Encode(crypto.randomBytes(20));

/** Kode HOTP (RFC 4226) untuk sebuah counter. */
export function hotp(secretBuf, counter, digits = 6, algo = 'sha1') {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac(algo, secretBuf).update(msg).digest();
  const off = h[h.length - 1] & 0x0f;
  const code = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(code % 10 ** digits).padStart(digits, '0');
}

export const currentStep = (nowMs = Date.now(), period = 30) => Math.floor(nowMs / 1000 / period);

/**
 * Verifikasi kode. Mengembalikan time-step yang cocok (untuk anti replay), atau null.
 * @param {string} secretB32
 * @param {string} kode
 * @param {{ window?: number, nowMs?: number, langkahTerakhir?: number|null }} [opt]
 */
export function verifyTotp(secretB32, kode, { window = 1, nowMs = Date.now(), langkahTerakhir = null } = {}) {
  const k = String(kode ?? '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(k)) return null;
  const secret = base32Decode(secretB32);
  const step = currentStep(nowMs);
  for (let d = -window; d <= window; d++) {
    const s = step + d;
    if (langkahTerakhir != null && s <= Number(langkahTerakhir)) continue; // langkah sudah dipakai (replay)
    const expected = Buffer.from(hotp(secret, s));
    if (crypto.timingSafeEqual(expected, Buffer.from(k))) return s;
  }
  return null;
}

/** URI otpauth:// untuk QR code aplikasi authenticator. */
export function otpauthUri({ secret, akun, penerbit }) {
  const label = encodeURIComponent(`${penerbit}:${akun}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(penerbit)}&algorithm=SHA1&digits=6&period=30`;
}

/** 10 kode pemulihan acak format "ABCD-EFGH" (huruf/angka yang mudah dibaca). */
export function generateRecoveryCodes(n = 10) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 karakter → modulo tanpa bias
  return Array.from({ length: n }, () => {
    const s = [...crypto.randomBytes(8)].map((x) => alphabet[x % alphabet.length]).join('');
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

export const hashRecovery = (code) =>
  crypto.createHash('sha256').update(String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');
