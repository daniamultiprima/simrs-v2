/**
 * WEB PUSH — implementasi standar tanpa pustaka pihak ketiga (hanya node:crypto + fetch).
 *
 *  - RFC 8291 "Message Encryption for Web Push": ECDH P-256 (kunci efemeral server × kunci p256dh
 *    peramban) + auth secret 16 byte → HKDF-SHA256 → AES-128-GCM.
 *  - RFC 8188 "Encrypted Content-Encoding for HTTP" (aes128gcm): header salt(16) ‖ rs(4) ‖ idlen(1) ‖
 *    keyid(kunci publik efemeral 65 byte), satu record dengan pembatas 0x02.
 *  - RFC 8292 "VAPID": JWT ES256 {aud: origin endpoint, exp ≤ 24 jam, sub: mailto:/https:}
 *    → header `Authorization: vapid t=<jwt>, k=<kunci publik VAPID>`.
 *  - RFC 8030 "Generic Event Delivery Using HTTP Push": header TTL, Urgency, Topic; 201 = diterima,
 *    404/410 = langganan sudah tidak berlaku (wajib dihapus).
 *
 * Semua fungsi di berkas ini MURNI (kecuali kirimPush yang melakukan HTTP) agar bisa diuji dengan
 * vektor uji RFC 8291 Lampiran A.
 */
import crypto from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const unb64u = (s) => Buffer.from(String(s ?? ''), 'base64url');

/** HMAC-SHA256. */
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

/** Batas ukuran isi push (RFC 8030 menyarankan layanan push menerima ≥ 4096 byte terenkripsi). */
export const MAKS_ISI_BYTE = 3000;
const RECORD_SIZE = 4096;

/**
 * Bangkitkan pasangan kunci VAPID (P-256).
 * @returns {{ publicKey: string, privateKey: string }} base64url: publik 65 byte (tak terkompresi), privat 32 byte
 */
export function bangkitkanKunciVapid() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

/** Validasi pasangan kunci VAPID (publik cocok dengan privat). */
export function kunciVapidValid(publicKey, privateKey) {
  try {
    const priv = unb64u(privateKey);
    const pub = unb64u(publicKey);
    if (priv.length !== 32 || pub.length !== 65 || pub[0] !== 0x04) return false;
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(priv);
    return ecdh.getPublicKey().equals(pub);
  } catch {
    return false;
  }
}

/** Kunci publik p256dh peramban sah? (titik P-256 tak terkompresi, 65 byte) */
export function p256dhValid(p256dh) {
  try {
    const pub = unb64u(p256dh);
    if (pub.length !== 65 || pub[0] !== 0x04) return false;
    // computeSecret melempar bila titik tidak berada di kurva.
    const e = crypto.createECDH('prime256v1');
    e.generateKeys();
    e.computeSecret(pub);
    return true;
  } catch {
    return false;
  }
}

/**
 * Enkripsi isi push (RFC 8291 + RFC 8188 aes128gcm).
 * @param {Buffer|string} isi plaintext
 * @param {{ p256dh: string, auth: string }} langganan kunci dari PushSubscription (base64url)
 * @param {{ salt?: Buffer, asPrivate?: Buffer }} [uji] HANYA untuk uji vektor RFC (bawaan acak)
 * @returns {Buffer} badan permintaan HTTP
 */
export function enkripsiIsi(isi, { p256dh, auth }, uji = {}) {
  const data = Buffer.isBuffer(isi) ? isi : Buffer.from(String(isi), 'utf8');
  if (data.length > MAKS_ISI_BYTE) throw new Error('Isi notifikasi terlalu besar');
  const uaPublic = unb64u(p256dh);
  const authSecret = unb64u(auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error('Kunci p256dh langganan tidak valid');
  if (authSecret.length !== 16) throw new Error('Auth secret langganan harus 16 byte');

  const ecdh = crypto.createECDH('prime256v1');
  if (uji.asPrivate) ecdh.setPrivateKey(uji.asPrivate);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);
  const salt = uji.salt ?? crypto.randomBytes(16);

  // RFC 8291 §3.4: PRK_key = HMAC(auth_secret, ecdh_secret); IKM = HKDF-Expand(PRK_key, key_info, 32)
  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
  const ikm = hmac(prkKey, Buffer.concat([keyInfo, Buffer.from([1])]));
  // RFC 8188 §2.2: PRK = HMAC(salt, IKM); CEK & NONCE dari HKDF-Expand.
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'utf8')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'utf8')).subarray(0, 12);

  // Satu record (record terakhir): data ‖ 0x02 (tanpa padding tambahan).
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([cipher.update(Buffer.concat([data, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, ct]);
}

/**
 * Dekripsi badan aes128gcm (sisi peramban). Dipakai pengujian & server push tiruan.
 * @param {Buffer} body
 * @param {{ uaPrivate: Buffer, auth: string }} k
 */
export function dekripsiIsi(body, { uaPrivate, auth }) {
  const salt = body.subarray(0, 16);
  const idlen = body.readUInt8(20);
  const asPublic = body.subarray(21, 21 + idlen);
  const ct = body.subarray(21 + idlen);
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const uaPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(asPublic);
  const authSecret = unb64u(auth);
  const prkKey = hmac(authSecret, ecdhSecret);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'utf8')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'utf8')).subarray(0, 12);
  const decipher = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(ct.subarray(ct.length - 16));
  const padded = Buffer.concat([decipher.update(ct.subarray(0, ct.length - 16)), decipher.final()]);
  // Buang padding: cari pembatas 0x02 (record terakhir) dari belakang.
  let i = padded.length - 1;
  while (i >= 0 && padded[i] === 0) i -= 1;
  if (i < 0 || padded[i] !== 2) throw new Error('Pembatas record tidak valid');
  return padded.subarray(0, i);
}

/** Kunci privat VAPID (raw 32 byte base64url) → KeyObject untuk tanda tangan ES256. */
function kunciPrivatObj(publicKey, privateKey) {
  const pub = unb64u(publicKey);
  return crypto.createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', d: b64u(unb64u(privateKey)), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
  });
}

/**
 * Token VAPID (RFC 8292 §2): JWT ES256.
 * @param {{ audience: string, subject: string, publicKey: string, privateKey: string, expDetik?: number, sekarang?: number }} o
 */
export function tokenVapid({ audience, subject, publicKey, privateKey, expDetik = 12 * 3600, sekarang = Date.now() }) {
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  // RFC 8292: exp TIDAK boleh lebih dari 24 jam ke depan.
  const exp = Math.floor(sekarang / 1000) + Math.min(Math.max(60, expDetik), 24 * 3600);
  const klaim = b64u(JSON.stringify({ aud: audience, exp, sub: subject }));
  const data = `${header}.${klaim}`;
  const sig = crypto.sign('sha256', Buffer.from(data), { key: kunciPrivatObj(publicKey, privateKey), dsaEncoding: 'ieee-p1363' });
  return `${data}.${b64u(sig)}`;
}

/** Verifikasi token VAPID (untuk pengujian / server tiruan). */
export function verifikasiTokenVapid(token, publicKey) {
  const [h, c, s] = String(token).split('.');
  if (!h || !c || !s) return null;
  const pub = unb64u(publicKey);
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) } });
  const ok = crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, unb64u(s));
  return ok ? JSON.parse(unb64u(c).toString('utf8')) : null;
}

/**
 * Kirim satu pesan push ke satu langganan.
 * @param {{ endpoint: string, p256dh: string, auth: string }} langganan
 * @param {object} isi objek JSON (sudah minimal — tanpa data pasien rinci)
 * @param {{ publicKey: string, privateKey: string, subject: string, ttl?: number, urgency?: 'very-low'|'low'|'normal'|'high', topic?: string|null, timeoutMs?: number }} vapid
 * @returns {Promise<{ status: number, ok: boolean, kedaluwarsa: boolean, pesan: string|null }>}
 */
export async function kirimPush(langganan, isi, vapid) {
  const url = new URL(langganan.endpoint);
  const body = enkripsiIsi(JSON.stringify(isi), langganan);
  const jwt = tokenVapid({ audience: url.origin, subject: vapid.subject, publicKey: vapid.publicKey, privateKey: vapid.privateKey });
  const headers = {
    'Content-Type': 'application/octet-stream',
    'Content-Encoding': 'aes128gcm',
    TTL: String(Math.max(0, Math.min(Number(vapid.ttl ?? 3600) || 0, 28 * 24 * 3600))),
    Urgency: vapid.urgency ?? 'normal',
    Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
  };
  // Topic (RFC 8030 §5.4): maks 32 karakter base64url — pesan lama bertopik sama digantikan.
  if (vapid.topic && /^[A-Za-z0-9_-]{1,32}$/.test(vapid.topic)) headers.Topic = vapid.topic;
  const res = await fetch(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(vapid.timeoutMs ?? 10_000) });
  const teks = await res.text().catch(() => '');
  return {
    status: res.status,
    ok: res.status >= 200 && res.status < 300,
    kedaluwarsa: res.status === 404 || res.status === 410,
    pesan: teks ? teks.slice(0, 200) : null,
  };
}
