/**
 * KRIPTOGRAFI BRIDGING BPJS (VClaim & Antrean Online).
 *
 * Di v1 proses dekripsi dilakukan dengan memanggil file PHP terpisah
 * (decryptResponseBPJS.php). Di v2 semuanya dilakukan langsung di Node.js:
 *
 *   1. Signature header : HMAC-SHA256( "<consId>&<timestamp>", secretKey ) → base64
 *   2. Kunci dekripsi   : consId + secretKey + timestamp
 *      key  = SHA-256(kunci)            (32 byte, untuk AES-256)
 *      iv   = 16 byte pertama dari key
 *      teks = AES-256-CBC-decrypt(base64(response))
 *   3. Hasil dekripsi masih terkompres LZString → decompressFromEncodedURIComponent → JSON
 */
import crypto from 'node:crypto';
import LZString from 'lz-string';

/** Buat signature untuk header X-signature. */
export function makeSignature(consId, secretKey, timestamp) {
  return crypto.createHmac('sha256', secretKey).update(`${consId}&${timestamp}`).digest('base64');
}

/** Derivasi kunci & IV AES dari consId + secret + timestamp. */
export function deriveKey(consId, secretKey, timestamp) {
  const key = crypto.createHash('sha256').update(`${consId}${secretKey}${timestamp}`, 'utf8').digest();
  return { key, iv: key.subarray(0, 16) };
}

/**
 * Dekripsi field `response` dari BPJS.
 * @returns {any} objek JSON hasil dekripsi (atau string jika bukan JSON)
 */
export function decryptResponse(cipherBase64, consId, secretKey, timestamp) {
  const { key, iv } = deriveKey(consId, secretKey, timestamp);
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  const plain = Buffer.concat([decipher.update(Buffer.from(cipherBase64, 'base64')), decipher.final()]).toString('utf8');
  const text = LZString.decompressFromEncodedURIComponent(plain);
  if (text == null || text === '') throw new Error('Dekompresi respons BPJS gagal');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Kebalikan dari decryptResponse — HANYA untuk pengujian (unit test round-trip).
 * BPJS sendiri yang mengenkripsi respons di sisi server mereka.
 */
export function encryptForTest(data, consId, secretKey, timestamp) {
  const { key, iv } = deriveKey(consId, secretKey, timestamp);
  const compressed = LZString.compressToEncodedURIComponent(typeof data === 'string' ? data : JSON.stringify(data));
  const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([cipher.update(compressed, 'utf8'), cipher.final()]).toString('base64');
}
