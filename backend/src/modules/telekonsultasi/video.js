/**
 * INTEGRASI RUANG VIDEO TELEKONSULTASI (Konsol Super Admin → Integrasi).
 *
 * penyedia:
 *   BAWAAN        Panggilan video BAWAAN SIMRS (WebRTC peer-to-peer) — dipakai OTOMATIS bila integrasi
 *                 TELEMEDIS_VIDEO belum aktif, sehingga telekonsultasi langsung jalan tanpa server video.
 *                 Media (audio/video) mengalir langsung antar-peramban (terenkripsi DTLS-SRTP); server SIMRS
 *                 hanya merelai sinyal (SDP/ICE) lewat Socket.IO namespace /tele (realtime/tele.js) dengan
 *                 token bergabung berumur pendek (sinyal.js). Jendela video melayang tetap tampil saat dokter
 *                 membuka RME / pasien membuka menu portal lain. Tidak ada perekaman.
 *                 NAT traversal: STUN (`stun_urls`) cukup untuk sebagian besar jaringan; jaringan seluler /
 *                 NAT simetris / firewall kantor butuh TURN (relai media):
 *                   turn_mode NONE       hanya STUN.
 *                   turn_mode COTURN     coturn milik RS (`use-auth-secret` + `static-auth-secret`): kredensial
 *                                        REST sementara username = `${kedaluwarsaUnix}:${noSesi}`,
 *                                        credential = base64(HMAC-SHA1(turn_secret, username)), TTL 2 jam.
 *                                        Server coturn WAJIB bisa dijangkau dari internet: port forwarding
 *                                        NAT 40000 UDP+TCP (listening-port) dan rentang relai (min/max-port).
 *                   turn_mode CLOUDFLARE Cloudflare Realtime TURN — tanpa membuka port apa pun di server RS;
 *                                        kredensial dibuat per peserta lewat API Cloudflare (TTL 2 jam). Gagal
 *                                        → otomatis STUN saja (tercatat di log integrasi).
 *   JITSI         Jitsi Meet — self-host (data tidak keluar dari infrastruktur RS) atau meet.jit.si.
 *                 Tautan = {base_url}/{ruang}. Bila `jwt_app_id` + `jwt_app_secret` diisi (Jitsi self-host
 *                 dengan autentikasi token / prosody "token" auth), setiap peserta diberi JWT HS256 per ruang
 *                 (claims aud "jitsi", iss = app_id, sub = domain, room = nama ruang, context.user.name,
 *                 context.user.moderator; kedaluwarsa `masa_token_menit`) → ruang tidak bisa dimasuki tanpa
 *                 token. Tanpa JWT (mis. meet.jit.si), keamanan bertumpu pada nama ruang acak 128-bit yang
 *                 hanya diberikan ke peserta sah lewat endpoint berautentikasi.
 *   URL_TEMPLATE  Penyedia lain: template tautan dengan placeholder {ruang}, {token}, {nama} (URL-encoded).
 *
 * JITSI/URL_TEMPLATE dibuka di tab/jendela baru (CSP aplikasi tidak mengizinkan iframe pihak ketiga);
 * dokumentasi klinis (CPPT/e-resep) tetap di RME SIMRS. Tidak ada perekaman video oleh SIMRS.
 */
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { INTEGRASI_DEF, getIntegrasi, logIntegrasi, registerTester } from '../../core/integrasi.js';
import { INTEGRASI_LOKAL } from '../../core/url-guard.js';
import { AppError } from '../../core/errors.js';

export const KODE_VIDEO = 'TELEMEDIS_VIDEO';

export const STUN_BAWAAN = 'stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478';
export const PENYEDIA_VIDEO = ['BAWAAN', 'JITSI', 'URL_TEMPLATE'];

INTEGRASI_DEF[KODE_VIDEO] = {
  nama: 'Telekonsultasi — Ruang Video (bawaan WebRTC / Jitsi Meet / penyedia lain)',
  deskripsi:
    'Ruang video telekonsultasi pasien–dokter. Tanpa integrasi aktif, SIMRS memakai panggilan video BAWAAN (WebRTC peer-to-peer, STUN publik). ' +
    'BAWAAN: video melayang di dalam SIMRS — dokter tetap bisa menulis RME, pasien tetap bisa membuka menu portal. Untuk jaringan seluler/NAT ketat isi TURN: ' +
    'CLOUDFLARE (Cloudflare Realtime TURN — tidak perlu membuka port apa pun di server RS; isi Key ID & API token) atau COTURN (server coturn milik RS dengan use-auth-secret; ' +
    'WAJIB port forwarding NAT 40000 UDP+TCP dan rentang port relai). JITSI: base URL server Jitsi (self-host disarankan; isi App ID & secret bila memakai token JWT). ' +
    'URL_TEMPLATE: penyedia lain dengan placeholder {ruang} {token} {nama}. JITSI/URL_TEMPLATE dibuka di tab baru.',
  kategori: 'TELEMEDIS',
  fields: [
    { key: 'penyedia', label: 'Penyedia: BAWAAN (WebRTC di SIMRS) | JITSI | URL_TEMPLATE', type: 'text', placeholder: 'BAWAAN' },
    // ---- BAWAAN (WebRTC) ----
    { key: 'stun_urls', label: 'BAWAAN — server STUN (pisahkan koma)', type: 'text', placeholder: STUN_BAWAAN },
    { key: 'turn_mode', label: 'BAWAAN — TURN: NONE | COTURN | CLOUDFLARE', type: 'text', placeholder: 'NONE' },
    { key: 'turn_urls', label: 'BAWAAN — URL TURN coturn (pisahkan koma; port 40000 UDP+TCP di-forward dari NAT)', type: 'text', placeholder: 'turn:203.0.113.10:40000?transport=udp,turn:203.0.113.10:40000?transport=tcp' },
    { key: 'cloudflare_turn_key_id', label: 'BAWAAN — Cloudflare TURN Key ID (turn_mode CLOUDFLARE)', type: 'text' },
    { key: 'turn_secret', label: 'BAWAAN — coturn static-auth-secret (turn_mode COTURN)', type: 'password', rahasia: true },
    { key: 'cloudflare_turn_api_token', label: 'BAWAAN — Cloudflare TURN API token (turn_mode CLOUDFLARE)', type: 'password', rahasia: true },
    // ---- JITSI / URL_TEMPLATE ----
    { key: 'base_url', label: 'JITSI — base URL server Jitsi', type: 'url', placeholder: 'https://meet.rs-anda.id' },
    { key: 'url_template', label: 'URL_TEMPLATE — template tautan, mis. https://video.rs.id/r/{ruang}?t={token}', type: 'text' },
    { key: 'awalan_ruang', label: 'Awalan nama ruang (huruf/angka/-)', type: 'text', placeholder: 'rs-tele' },
    { key: 'jwt_app_id', label: 'JITSI — JWT App ID (token auth, opsional)', type: 'text' },
    { key: 'masa_token_menit', label: 'Masa berlaku token peserta (menit)', type: 'number', placeholder: '120' },
    { key: 'jwt_app_secret', label: 'JITSI — JWT App Secret (opsional)', type: 'password', rahasia: true },
  ],
};
// Server Jitsi self-host lazimnya di jaringan RS/DMZ.
INTEGRASI_LOKAL.add(KODE_VIDEO);

/** Nama ruang acak (128 bit) — tidak dapat ditebak & tidak memuat data pasien. */
export function buatNamaRuang(awalan) {
  const a = String(awalan ?? '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 20) || 'rs-tele';
  return `${a}-${crypto.randomBytes(16).toString('hex')}`;
}

const domainDari = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
};

/**
 * Bangun tautan peserta.
 * @param {{ konfigurasi:object, rahasia:object }} cfg integrasi aktif
 * @param {{ ruang:string, nama:string, moderator:boolean, masaMenit?:number }} p
 */
export function tautanPeserta(cfg, { ruang, nama, moderator }) {
  const k = cfg.konfigurasi ?? {};
  const penyedia = String(k.penyedia ?? 'JITSI').trim().toUpperCase() || 'JITSI';
  const masa = Math.min(Math.max(Number(k.masa_token_menit) || 120, 10), 24 * 60);
  const appId = String(k.jwt_app_id ?? '').trim();
  const secret = cfg.rahasia?.jwt_app_secret ?? '';
  const namaTampil = String(nama ?? 'Peserta').slice(0, 60);
  let token = '';
  const sumberDomain = penyedia === 'JITSI' ? k.base_url : k.url_template?.replace(/\{[a-z]+\}/g, 'x');
  if (appId && secret) {
    token = jwt.sign(
      { aud: 'jitsi', iss: appId, sub: domainDari(sumberDomain) ?? '*', room: ruang, context: { user: { name: namaTampil, moderator: Boolean(moderator) } } },
      secret,
      { algorithm: 'HS256', expiresIn: `${masa}m`, notBefore: -60 },
    );
  }
  if (penyedia === 'JITSI') {
    const base = String(k.base_url ?? '').replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(base)) throw new AppError(503, 'INTEGRASI_KONFIGURASI', 'Base URL server video belum diisi dengan benar');
    // Nama tampilan diisikan lewat fragmen konfigurasi Jitsi (tidak dikirim ke server dalam URL path).
    const frag = `#userInfo.displayName=${encodeURIComponent(JSON.stringify(namaTampil))}&config.prejoinConfig.enabled=true`;
    return { url: `${base}/${encodeURIComponent(ruang)}${token ? `?jwt=${encodeURIComponent(token)}` : ''}${frag}`, berToken: Boolean(token), kedaluwarsa_menit: token ? masa : null };
  }
  if (penyedia === 'URL_TEMPLATE') {
    const t = String(k.url_template ?? '');
    if (!/^https?:\/\/[^\s]+$/i.test(t) || !t.includes('{ruang}')) throw new AppError(503, 'INTEGRASI_KONFIGURASI', 'Template tautan video wajib https:// dan memuat {ruang}');
    const url = t.replaceAll('{ruang}', encodeURIComponent(ruang)).replaceAll('{token}', encodeURIComponent(token)).replaceAll('{nama}', encodeURIComponent(namaTampil));
    return { url, berToken: Boolean(token), kedaluwarsa_menit: token ? masa : null };
  }
  throw new AppError(503, 'INTEGRASI_KONFIGURASI', `Penyedia video "${penyedia}" tidak dikenal (JITSI / URL_TEMPLATE)`);
}


// =============================================================================
// PENYEDIA & ICE (BAWAAN)
// =============================================================================

/**
 * Penyedia efektif. Integrasi NONAKTIF / belum ada → BAWAAN (telekonsultasi langsung jalan).
 * Integrasi aktif tanpa `penyedia` → JITSI bila base_url terisi (kompatibel konfigurasi lama), selain itu BAWAAN.
 * @param {{ aktif:boolean, konfigurasi?:object }} cfg
 * @returns {'BAWAAN'|'JITSI'|'URL_TEMPLATE'}
 */
export function penyediaVideo(cfg) {
  if (!cfg?.aktif) return 'BAWAAN';
  const k = cfg.konfigurasi ?? {};
  const p = String(k.penyedia ?? '').trim().toUpperCase();
  if (!p) return String(k.base_url ?? '').trim() ? 'JITSI' : 'BAWAAN';
  if (!PENYEDIA_VIDEO.includes(p)) throw new AppError(503, 'INTEGRASI_KONFIGURASI', `Penyedia video "${p}" tidak dikenal (BAWAAN / JITSI / URL_TEMPLATE)`);
  return /** @type {'BAWAAN'|'JITSI'|'URL_TEMPLATE'} */ (p);
}

/** Konfigurasi integrasi video (TIDAK melempar bila nonaktif — BAWAAN dipakai). */
export async function konfigurasiVideo() {
  const cfg = await getIntegrasi(KODE_VIDEO);
  return { ...cfg, penyedia: penyediaVideo(cfg) };
}

const daftarUrl = (teks, skema) =>
  String(teks ?? '')
    .split(/[\s,]+/)
    .map((u) => u.trim())
    .filter((u) => u && skema.test(u) && u.length <= 255)
    .slice(0, 10);

/**
 * Kredensial REST sementara coturn (`use-auth-secret` / `static-auth-secret`, draft-uberti-behave-turn-rest):
 *   username   = `${kedaluwarsaUnix}:${label}`
 *   credential = base64(HMAC-SHA1(secret, username))
 * @param {string} secret  static-auth-secret coturn
 * @param {string} label   pengenal (mis. no sesi) — hanya huruf/angka/-_.
 * @param {{ ttlDetik?:number, kiniMs?:number }} [o]
 */
export function kredensialCoturn(secret, label, { ttlDetik = 7200, kiniMs = Date.now() } = {}) {
  const exp = Math.floor(kiniMs / 1000) + Math.max(60, Math.floor(ttlDetik));
  const username = `${exp}:${String(label ?? 'tele').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40) || 'tele'}`;
  const credential = crypto.createHmac('sha1', String(secret)).update(username).digest('base64');
  return { username, credential, kedaluwarsa: exp };
}

const CF_TURN_API = 'https://rtc.live.cloudflare.com/v1/turn/keys';

/** Normalisasi respons Cloudflare (generate-ice-servers → { iceServers: [...] }; API lama → { iceServers: {...} }). */
export function normalisasiIceCloudflare(json) {
  const raw = json?.iceServers;
  const arr = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  const hasil = [];
  for (const s of arr) {
    const urls = (Array.isArray(s?.urls) ? s.urls : [s?.urls]).filter((u) => typeof u === 'string' && /^(stun|turns?):/i.test(u));
    // Port 53 (turn:…:53) diblokir sebagian peramban/jaringan & memperlambat pengumpulan ICE (saran Cloudflare).
    const sah = urls.filter((u) => !/:53(\?|$)/.test(u));
    if (!sah.length) continue;
    hasil.push(s.username ? { urls: sah, username: String(s.username), credential: String(s.credential ?? '') } : { urls: sah });
  }
  return hasil;
}

async function iceCloudflare(cfg, ttlDetik, fetchFn) {
  const keyId = String(cfg.konfigurasi?.cloudflare_turn_key_id ?? '').trim();
  const token = cfg.rahasia?.cloudflare_turn_api_token ?? '';
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(keyId) || !token) throw new Error('Key ID / API token Cloudflare TURN belum diisi');
  const mulai = Date.now();
  const res = await fetchFn(`${CF_TURN_API}/${keyId}/credentials/generate-ice-servers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: ttlDetik }),
    signal: AbortSignal.timeout(8_000),
  });
  const json = await res.json().catch(() => null);
  await logIntegrasi({ kode: KODE_VIDEO, method: 'POST', endpoint: `${CF_TURN_API}/{key}/credentials/generate-ice-servers`, statusHttp: res.status, durasiMs: Date.now() - mulai, pesan: res.ok ? 'Kredensial TURN Cloudflare dibuat' : 'Gagal membuat kredensial TURN Cloudflare' });
  if (!res.ok) throw new Error(`Cloudflare TURN HTTP ${res.status}`);
  const ice = normalisasiIceCloudflare(json);
  if (!ice.some((s) => s.username)) throw new Error('Respons Cloudflare TURN tanpa server TURN');
  return ice;
}

/**
 * Daftar RTCIceServer untuk peserta sah (BAWAAN). Tidak pernah melempar: TURN gagal → STUN saja (dicatat).
 * Konfigurasi STUN/TURN hanya dibaca bila integrasi AKTIF; nonaktif = STUN bawaan saja.
 * @param {{ aktif:boolean, konfigurasi?:object, rahasia?:object }} cfg  integrasi TELEMEDIS_VIDEO (boleh nonaktif)
 * @param {{ label?:string, ttlDetik?:number, fetchFn?:typeof fetch }} [o]
 * @returns {Promise<{ iceServers: Array<{urls:string[], username?:string, credential?:string}>, turn: 'NONE'|'COTURN'|'CLOUDFLARE', galatTurn: string|null }>}
 */
export async function iceServersUntuk(cfg, { label = 'tele', ttlDetik = 7200, fetchFn = fetch } = {}) {
  const k = cfg?.aktif ? cfg.konfigurasi ?? {} : {};
  const stun = daftarUrl(k.stun_urls || STUN_BAWAAN, /^stuns?:[^\s]+$/i);
  const iceServers = stun.length ? [{ urls: stun }] : [];
  const mode = String(k.turn_mode ?? '').trim().toUpperCase() || 'NONE';
  if (mode === 'COTURN') {
    const urls = daftarUrl(k.turn_urls, /^turns?:[^\s]+$/i);
    const secret = cfg.rahasia?.turn_secret ?? '';
    if (!urls.length || !secret) return { iceServers, turn: 'NONE', galatTurn: 'URL TURN / static-auth-secret coturn belum diisi' };
    const { username, credential } = kredensialCoturn(secret, label, { ttlDetik });
    return { iceServers: [...iceServers, { urls, username, credential }], turn: 'COTURN', galatTurn: null };
  }
  if (mode === 'CLOUDFLARE') {
    try {
      const cf = await iceCloudflare(cfg, ttlDetik, fetchFn);
      return { iceServers: [...iceServers, ...cf], turn: 'CLOUDFLARE', galatTurn: null };
    } catch (err) {
      const pesan = String(err?.message ?? err).slice(0, 200);
      console.warn(`[telekonsultasi] TURN Cloudflare gagal — memakai STUN saja: ${pesan}`);
      await logIntegrasi({ kode: KODE_VIDEO, method: 'POST', endpoint: `${CF_TURN_API}/{key}/credentials/generate-ice-servers`, pesan: `TURN Cloudflare gagal, fallback STUN: ${pesan}` });
      return { iceServers, turn: 'NONE', galatTurn: pesan };
    }
  }
  return { iceServers, turn: 'NONE', galatTurn: null };
}

registerTester(KODE_VIDEO, async (cfg) => {
  const k = cfg.konfigurasi ?? {};
  const penyedia = penyediaVideo({ ...cfg, aktif: true });
  if (penyedia === 'BAWAAN') {
    const mode = String(k.turn_mode ?? '').trim().toUpperCase() || 'NONE';
    const r = await iceServersUntuk({ ...cfg, aktif: true }, { label: 'uji', ttlDetik: 600 });
    const stun = r.iceServers.filter((s) => !s.username).flatMap((s) => s.urls).length;
    if (mode !== 'NONE' && r.turn === 'NONE') return { ok: false, pesan: `BAWAAN: TURN ${mode} gagal (${r.galatTurn}) — panggilan tetap jalan dengan STUN saja (${stun} server), tetapi bisa gagal di jaringan seluler/NAT ketat` };
    return {
      ok: true,
      pesan:
        r.turn === 'CLOUDFLARE'
          ? `BAWAAN: kredensial TURN Cloudflare berhasil dibuat (+${stun} STUN). Tidak perlu membuka port di server RS.`
          : r.turn === 'COTURN'
            ? 'BAWAAN: kredensial coturn dibuat. Keterjangkauan server TURN hanya dapat dibuktikan dari peramban (kandidat "relay") — pastikan port 40000 UDP/TCP & rentang relai di-forward dari NAT.'
            : `BAWAAN: ${stun} server STUN, tanpa TURN — cukup untuk sebagian besar jaringan; jaringan seluler/NAT simetris mungkin butuh TURN.`,
    };
  }
  const contoh = tautanPeserta({ ...cfg, konfigurasi: { ...k, penyedia } }, { ruang: buatNamaRuang(k.awalan_ruang), nama: 'Uji', moderator: false });
  const target = penyedia === 'URL_TEMPLATE' ? new URL(contoh.url).origin : String(k.base_url).replace(/\/+$/, '');
  const mulai = Date.now();
  const res = await fetch(target, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(10_000) });
  await logIntegrasi({ kode: KODE_VIDEO, method: 'GET', endpoint: target, statusHttp: res.status, durasiMs: Date.now() - mulai });
  return { ok: res.status < 500, pesan: `Server video merespons HTTP ${res.status}${contoh.berToken ? ' — token JWT peserta aktif' : ' — tanpa token (keamanan = nama ruang acak)'}` };
});
