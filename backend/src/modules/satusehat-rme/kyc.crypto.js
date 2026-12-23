/**
 * KRIPTOGRAFI PESAN KYC SATUSEHAT — fungsi MURNI (diuji di tests/satusehat-rme.test.js).
 *
 * Sumber: Juknis Implementasi KYC di Fasyankes v6.4 (Mei 2025) hlm. 24–37 & ReST API KYC
 * (https://satusehat.kemkes.go.id/platform/docs/id/kyc/kyc-doc/rest-api-kyc/):
 *   - Body terenkripsi: baris "-----BEGIN ENCRYPTED MESSAGE-----" diakhiri \r\n, payload Base64
 *     (RFC 2045), baris "-----END ENCRYPTED MESSAGE-----".
 *   - Alur library: (1) pasangan RSA klien, (2) kunci simetris AES, (3) public key klien disematkan
 *     di pesan lalu pesan dienkripsi AES, (4) kunci AES dienkripsi dengan RSA public key SATUSEHAT,
 *     (5) payload = gabungan (4) & (3); respons: kunci AES dibuka dengan RSA private key klien, lalu
 *     pesan dibuka dengan kunci AES.
 *
 * ASUMSI (detail algoritma TIDAK tertulis di juknis/halaman API — hanya di "Library KYC" PHP 5.6 +
 * phpseclib yang diunduh dari link.kemkes.go.id/librarykyc). Diterapkan sesuai library tsb dan WAJIB
 * diverifikasi dengan kredensial sandbox sebelum produksi (mode JSON tak-terenkripsi tetap tersedia):
 *   - RSA 2048-bit, padding OAEP dengan hash & MGF1 SHA-256; public key format PEM SPKI.
 *   - AES-256-GCM, nonce/IV 12 byte, tag 16 byte.
 *   - Payload biner = kunciAesTerbungkus (panjang = ukuran modulus RSA penerima) ‖ IV ‖ ciphertext ‖ tag.
 *   - Base64 dipecah per 76 karakter dengan CRLF (contoh di juknis hlm. 27 & 30 memakai baris 76 karakter).
 */
import crypto from 'node:crypto';

export const ARMOR_AWAL = '-----BEGIN ENCRYPTED MESSAGE-----';
export const ARMOR_AKHIR = '-----END ENCRYPTED MESSAGE-----';
const IV_BYTE = 12;
const TAG_BYTE = 16;

/** Pasangan kunci RSA 2048 klien (sekali pakai per permintaan). */
export function buatPasanganKunci() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

/**
 * Validasi & normalisasi PEM public key. Menerima "\n" literal (salinan dari JSON) dan PEM tanpa
 * baris baru (isian satu baris di Konsol Integrasi) — badan Base64 dibungkus ulang per 64 karakter.
 */
export function normalPem(pem) {
  const m = /-----BEGIN PUBLIC KEY-----([\s\S]+?)-----END PUBLIC KEY-----/.exec(String(pem ?? '').replace(/\\n/g, '\n'));
  if (!m) return null;
  const badan = m[1].replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+=*$/.test(badan)) return null;
  const teks = `-----BEGIN PUBLIC KEY-----\n${badan.match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`;
  try {
    const k = crypto.createPublicKey(teks);
    if (k.asymmetricKeyType !== 'rsa') return null;
    return teks;
  } catch {
    return null;
  }
}

/** Bungkus Base64 dalam armor (baris 76 karakter, CRLF). */
export function armor(base64) {
  const baris = String(base64).match(/.{1,76}/g) ?? [];
  return `${ARMOR_AWAL}\r\n${baris.join('\r\n')}\r\n${ARMOR_AKHIR}`;
}

/** Lepas armor → Buffer (null bila bukan pesan terenkripsi). */
export function lepasArmor(teks) {
  const s = String(teks ?? '').trim();
  const a = s.indexOf(ARMOR_AWAL);
  const b = s.indexOf(ARMOR_AKHIR);
  if (a !== 0 || b < 0) return null;
  const isi = s.slice(ARMOR_AWAL.length, b).replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+=*$/.test(isi)) return null;
  return Buffer.from(isi, 'base64');
}

export const tampakTerenkripsi = (teks) => String(teks ?? '').trimStart().startsWith(ARMOR_AWAL);

/**
 * Enkripsi pesan untuk penerima ber-public key `publicKeyPem`.
 * @param {string} pesan teks (JSON)
 * @returns {string} teks ber-armor
 */
export function enkripsi(pesan, publicKeyPem) {
  const kunci = crypto.randomBytes(32);
  const iv = crypto.randomBytes(IV_BYTE);
  const c = crypto.createCipheriv('aes-256-gcm', kunci, iv);
  const ct = Buffer.concat([c.update(Buffer.from(String(pesan), 'utf8')), c.final()]);
  const tag = c.getAuthTag();
  const terbungkus = crypto.publicEncrypt({ key: publicKeyPem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, kunci);
  return armor(Buffer.concat([terbungkus, iv, ct, tag]).toString('base64'));
}

/**
 * Dekripsi pesan ber-armor dengan private key penerima.
 * @returns {string} teks asli
 * @throws Error bila format/tanda tangan GCM tidak cocok
 */
export function dekripsi(teks, privateKeyPem) {
  const buf = lepasArmor(teks);
  if (!buf) throw new Error('Bukan pesan terenkripsi KYC');
  const kunciPriv = crypto.createPrivateKey(privateKeyPem);
  const n = Math.ceil(Number(kunciPriv.asymmetricKeyDetails?.modulusLength ?? 2048) / 8);
  if (buf.length < n + IV_BYTE + TAG_BYTE + 1) throw new Error('Pesan terenkripsi terlalu pendek');
  const kunci = crypto.privateDecrypt({ key: kunciPriv, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, buf.subarray(0, n));
  if (kunci.length !== 32) throw new Error('Panjang kunci AES tidak valid');
  const iv = buf.subarray(n, n + IV_BYTE);
  const tag = buf.subarray(buf.length - TAG_BYTE);
  const ct = buf.subarray(n + IV_BYTE, buf.length - TAG_BYTE);
  const d = crypto.createDecipheriv('aes-256-gcm', kunci, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}
