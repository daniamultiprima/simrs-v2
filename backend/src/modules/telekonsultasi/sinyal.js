/**
 * TOKEN BERGABUNG PANGGILAN VIDEO BAWAAN (WebRTC) — telekonsultasi pasien–RS.
 *
 * Namespace Socket.IO `/tele` (realtime/tele.js) TIDAK memakai cookie: sesi portal pasien ber-path
 * /api/v1/portal sehingga tidak ikut pada handshake /socket.io. Sebagai gantinya peserta sah
 * (dokter sesi lewat POST /telekonsultasi/sesi/:id/buka|gabung; pasien pemilik lewat
 * POST /portal/telekonsultasi/sesi/:id/gabung) menerima token bertanda tangan berumur pendek:
 *
 *   JWT HS256, kunci = HMAC-SHA256(APP_KEY, "simrs:tele-sinyal:v1") (terpisah dari kunci JWT login),
 *   aud "simrs-tele", typ "tele", klaim:
 *     sid  id sesi telekonsultasi           peran  DOKTER | PASIEN
 *     nama nama tampilan peserta             pl     pelaku log (PETUGAS | PASIEN | WALI)
 *     uid  id pengguna petugas (dokter)      rh     16 hex pertama SHA-256 nama ruang saat token dibuat
 *   exp ±2 jam. `rh` mengikat token ke pembukaan ruang tertentu: ruang dikosongkan saat sesi
 *   selesai/batal, sehingga token lama tidak berlaku lagi walau belum kedaluwarsa.
 * Tidak ada media yang melewati server — hanya sinyal (SDP/ICE) yang direlai.
 */
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';

export const AUD_TELE = 'simrs-tele';
export const MASA_TOKEN_DETIK = 2 * 3600;
export const PERAN_TELE = ['DOKTER', 'PASIEN'];

let kunciCache = null;
function kunci() {
  if (!kunciCache) kunciCache = crypto.createHmac('sha256', String(env.APP_KEY)).update('simrs:tele-sinyal:v1').digest();
  return kunciCache;
}

/** Sidik nama ruang (16 hex) — token terikat pada satu pembukaan ruang. */
export const sidikRuang = (ruang) => crypto.createHash('sha256').update(String(ruang ?? '')).digest('hex').slice(0, 16);

/**
 * @param {{ sesiId:number, peran:'DOKTER'|'PASIEN', nama:string, ruang:string, pelaku?:string, penggunaId?:number|null, masaDetik?:number }} p
 */
export function terbitkanTokenTele({ sesiId, peran, nama, ruang, pelaku = 'PETUGAS', penggunaId = null, masaDetik = MASA_TOKEN_DETIK }) {
  if (!PERAN_TELE.includes(peran)) throw new Error(`Peran tele tidak dikenal: ${peran}`);
  if (!Number.isSafeInteger(Number(sesiId)) || Number(sesiId) <= 0) throw new Error('sesiId tidak valid');
  return jwt.sign(
    { typ: 'tele', sid: Number(sesiId), peran, nama: String(nama ?? '').slice(0, 80) || (peran === 'DOKTER' ? 'Dokter' : 'Pasien'), pl: pelaku, uid: penggunaId ?? null, rh: sidikRuang(ruang) },
    kunci(),
    { algorithm: 'HS256', audience: AUD_TELE, expiresIn: Math.max(60, Math.min(Number(masaDetik) || MASA_TOKEN_DETIK, 12 * 3600)), jwtid: crypto.randomBytes(9).toString('base64url') },
  );
}

/**
 * Verifikasi token (lempar Error ber-`kode`: TOKEN_KOSONG | TOKEN_KEDALUWARSA | TOKEN_TIDAK_SAH).
 * @returns {{ sid:number, peran:'DOKTER'|'PASIEN', nama:string, pl:string, uid:number|null, rh:string, exp:number }}
 */
export function verifikasiTokenTele(token) {
  if (!token || typeof token !== 'string' || token.length > 2048) throw Object.assign(new Error('Token panggilan wajib'), { kode: 'TOKEN_KOSONG' });
  let p;
  try {
    p = jwt.verify(token, kunci(), { algorithms: ['HS256'], audience: AUD_TELE });
  } catch (err) {
    throw Object.assign(new Error(err?.name === 'TokenExpiredError' ? 'Token panggilan kedaluwarsa' : 'Token panggilan tidak sah'), { kode: err?.name === 'TokenExpiredError' ? 'TOKEN_KEDALUWARSA' : 'TOKEN_TIDAK_SAH' });
  }
  if (p?.typ !== 'tele' || !PERAN_TELE.includes(p.peran) || !Number.isSafeInteger(p.sid) || typeof p.rh !== 'string') {
    throw Object.assign(new Error('Token panggilan tidak sah'), { kode: 'TOKEN_TIDAK_SAH' });
  }
  return p;
}

// =============================================================================
// TOKEN CHAT TELEKONSULTASI (namespace Socket.IO `/tele-chat`, realtime/tele-chat.js)
// =============================================================================
// Kunci & audiens TERPISAH dari token video (token video tidak dapat dipakai untuk chat dan sebaliknya).
//   PASIEN: { typ:'tele-chat', peran:'PASIEN', sid, pid, pl }   — terikat SATU sesi chat milik pasien
//   DOKTER: { typ:'tele-chat', peran:'DOKTER', uid }             — kotak masuk dokter; room sesi diikuti per
//           permintaan `chat:gabung` setelah diperiksa server (dokter sesi / superuser)
export const AUD_CHAT = 'simrs-tele-chat';
export const MASA_TOKEN_CHAT_DETIK = 2 * 3600;
let kunciChatCache = null;
function kunciChat() {
  if (!kunciChatCache) kunciChatCache = crypto.createHmac('sha256', String(env.APP_KEY)).update('simrs:tele-chat:v1').digest();
  return kunciChatCache;
}

/** @param {{ peran:'DOKTER'|'PASIEN', sesiId?:number, pasienId?:number, penggunaId?:number, pelaku?:string }} p */
export function terbitkanTokenChat({ peran, sesiId = null, pasienId = null, penggunaId = null, pelaku = null }) {
  if (peran === 'PASIEN') {
    if (!Number.isSafeInteger(Number(sesiId)) || !Number.isSafeInteger(Number(pasienId))) throw new Error('sesiId/pasienId tidak valid');
    return jwt.sign({ typ: 'tele-chat', peran, sid: Number(sesiId), pid: Number(pasienId), pl: pelaku ?? 'PASIEN' }, kunciChat(), { algorithm: 'HS256', audience: AUD_CHAT, expiresIn: MASA_TOKEN_CHAT_DETIK, jwtid: crypto.randomBytes(9).toString('base64url') });
  }
  if (peran === 'DOKTER') {
    if (!Number.isSafeInteger(Number(penggunaId)) || Number(penggunaId) <= 0) throw new Error('penggunaId tidak valid');
    return jwt.sign({ typ: 'tele-chat', peran, uid: Number(penggunaId) }, kunciChat(), { algorithm: 'HS256', audience: AUD_CHAT, expiresIn: MASA_TOKEN_CHAT_DETIK, jwtid: crypto.randomBytes(9).toString('base64url') });
  }
  throw new Error(`Peran chat tidak dikenal: ${peran}`);
}

/** Verifikasi token chat (lempar Error ber-`kode`: TOKEN_KOSONG | TOKEN_KEDALUWARSA | TOKEN_TIDAK_SAH). */
export function verifikasiTokenChat(token) {
  if (!token || typeof token !== 'string' || token.length > 2048) throw Object.assign(new Error('Token chat wajib'), { kode: 'TOKEN_KOSONG' });
  let p;
  try {
    p = jwt.verify(token, kunciChat(), { algorithms: ['HS256'], audience: AUD_CHAT });
  } catch (err) {
    throw Object.assign(new Error(err?.name === 'TokenExpiredError' ? 'Token chat kedaluwarsa' : 'Token chat tidak sah'), { kode: err?.name === 'TokenExpiredError' ? 'TOKEN_KEDALUWARSA' : 'TOKEN_TIDAK_SAH' });
  }
  const sah = p?.typ === 'tele-chat' && ((p.peran === 'PASIEN' && Number.isSafeInteger(p.sid) && Number.isSafeInteger(p.pid)) || (p.peran === 'DOKTER' && Number.isSafeInteger(p.uid)));
  if (!sah) throw Object.assign(new Error('Token chat tidak sah'), { kode: 'TOKEN_TIDAK_SAH' });
  return p;
}
