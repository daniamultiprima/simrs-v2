/**
 * BRANKAS KREDENSIAL — enkripsi rahasia integrasi (BPJS, SATUSEHAT, E-Klaim, SMTP, ...).
 *
 * Kredensial diisi Super Admin dari menu Konsol Sistem → Integrasi, lalu
 * disimpan di tabel `integrasi` dalam bentuk TERENKRIPSI (AES-256-GCM).
 *  - Kunci enkripsi berasal dari APP_KEY di .env (tidak pernah ada di database),
 *    jadi dump database yang bocor tidak membuka kredensial.
 *  - GCM juga mendeteksi jika ciphertext diubah orang (integritas).
 *  - Rahasia TIDAK PERNAH dikirim balik ke browser — hanya status "terisi".
 */
import crypto from 'node:crypto';
import { env } from '../config/env.js';

// Turunkan kunci 32 byte dari APP_KEY (berapa pun panjangnya).
const KEY = crypto.createHash('sha256').update(env.APP_KEY).digest();

/** Enkripsi objek/teks → string "v1:<iv>:<tag>:<data>" (base64). */
export function encryptSecret(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const plain = Buffer.from(JSON.stringify(value), 'utf8');
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${data.toString('base64')}`;
}

/** Dekripsi hasil encryptSecret. Lempar error jika APP_KEY berubah / data rusak. */
export function decryptSecret(payload) {
  if (!payload) return null;
  const [ver, ivB64, tagB64, dataB64] = String(payload).split(':');
  if (ver !== 'v1') throw new Error('Format rahasia tidak dikenal');
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}

/** Tampilkan rahasia tersamar untuk UI: "••••••1234". */
export function maskSecret(s) {
  if (!s) return '';
  const str = String(s);
  return str.length <= 4 ? '••••' : `••••••${str.slice(-4)}`;
}
