/**
 * Middleware autentikasi & otorisasi.
 *
 * Alur:
 *   1. Login → server menaruh access token (umur pendek, 15 menit) dan refresh
 *      token (7 hari) di cookie httpOnly. JavaScript di browser TIDAK bisa
 *      membaca cookie ini → aman dari pencurian token via XSS.
 *   2. Setiap request → `requireAuth` memverifikasi access token.
 *   3. `requirePermission('pasien.ubah')` memeriksa hak akses peran pengguna.
 *
 * Data pengguna (izin, dll) di-cache 30 detik di memori agar tidak query DB
 * di setiap request, tapi tetap cepat ter-update jika peran diubah.
 */
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { ditolakIpAdmin } from '../core/ip-izin.js';
import { securityLog } from './request-context.js';
import { hasPermission, ALL_PERMISSION_CODES } from '../config/permissions.js';
import { menusForUser } from '../modules/sistem/menu.service.js';
import { query, queryOne } from '../db/pool.js';
import { hitUserLimit } from './security.js';
import { AppError, Forbidden, Unauthorized } from '../core/errors.js';

export const ACCESS_COOKIE = 'simrs_at';
export const REFRESH_COOKIE = 'simrs_rt';

const CACHE_TTL_MS = 30_000;
/** @type {Map<number, { user: any, expires: number }>} */
const userCache = new Map();

/** Hapus cache pengguna (panggil setelah peran/izin/status pengguna berubah). */
export function invalidateUserCache(userId) {
  if (userId == null) userCache.clear();
  else userCache.delete(Number(userId));
}

/**
 * Izin efektif = izin peran ∪ izin tambahan pengguna − izin yang dicabut.
 * Jika peran punya "*" tetapi ada izin yang dicabut, "*" dijabarkan dulu.
 */
export function effectivePermissions(peranIzin, tambah, kurang) {
  const base = Array.isArray(peranIzin) ? peranIzin : [];
  const minus = new Set(Array.isArray(kurang) ? kurang : []);
  const plus = Array.isArray(tambah) ? tambah : [];
  if (base.includes('*')) return minus.size ? ALL_PERMISSION_CODES.filter((c) => !minus.has(c)) : ['*'];
  return [...new Set([...base, ...plus])].filter((c) => !minus.has(c));
}

/** Ambil data pengguna + izin + menu dari DB (dengan cache singkat). */
export async function loadUser(userId) {
  const cached = userCache.get(userId);
  if (cached && cached.expires > Date.now()) return cached.user;

  const row = await queryOne(
    `SELECT u.id, u.username, u.nama, u.email, u.nakes_id, u.unit_ids, u.aktif, u.token_versi,
            u.izin_tambah, u.izin_kurang, u.menu_sembunyi, u.atasan_id, u.foto_path,
            r.id AS peran_id, r.kode AS peran_kode, r.nama AS peran_nama, r.level AS peran_level, r.izin, r.menu AS peran_menu,
            n.profesi AS nakes_profesi
       FROM pengguna u
       JOIN peran r ON r.id = u.peran_id
       LEFT JOIN nakes n ON n.id = u.nakes_id
      WHERE u.id = ? AND u.deleted_at IS NULL`,
    [userId],
  );
  if (!row) return null;

  const izin = effectivePermissions(row.izin, row.izin_tambah, row.izin_kurang);
  const user = {
    id: row.id,
    username: row.username,
    nama: row.nama,
    email: row.email,
    nakesId: row.nakes_id,
    nakesProfesi: row.nakes_profesi,
    unitIds: row.unit_ids ?? null, // mysql2 otomatis parse kolom JSON
    atasanId: row.atasan_id,
    fotoPath: row.foto_path,
    aktif: Boolean(row.aktif),
    tokenVersi: row.token_versi,
    peran: { id: row.peran_id, kode: row.peran_kode, nama: row.peran_nama, level: row.peran_level },
    izin,
    menu: await menusForUser({ izin, peranMenu: row.peran_menu, menuSembunyi: row.menu_sembunyi }),
  };
  userCache.set(userId, { user, expires: Date.now() + CACHE_TTL_MS });
  return user;
}

// ---- Cache kecil untuk pemeriksaan per-request ------------------------------
const famCache = new Map(); // keluarga sesi → { revoked, exp }
const mfaCache = new Map(); // pengguna → { aktif, exp }

/** Hapus cache status sesi/2FA (dipanggil setelah cabut sesi atau ubah 2FA). */
export function invalidateSecurityCache({ keluarga, penggunaId } = {}) {
  if (keluarga != null) famCache.delete(Number(keluarga));
  if (penggunaId != null) mfaCache.delete(Number(penggunaId));
  if (keluarga == null && penggunaId == null) {
    famCache.clear();
    mfaCache.clear();
  }
}

export async function isFamilyRevoked(fam) {
  const c = famCache.get(fam);
  if (c && c.exp > Date.now()) return c.revoked;
  const row = await queryOne(
    "SELECT COUNT(*) AS n FROM sesi WHERE keluarga = ? AND revoked_alasan IN ('LOGOUT','DICABUT','PENCURIAN','PASSWORD')",
    [fam],
  );
  const revoked = Number(row?.n ?? 0) > 0;
  famCache.set(fam, { revoked, exp: Date.now() + 15_000 });
  if (famCache.size > 20_000) famCache.clear();
  return revoked;
}

async function has2fa(userId) {
  const c = mfaCache.get(userId);
  if (c && c.exp > Date.now()) return c.aktif;
  const rows = await query('SELECT aktif FROM pengguna_2fa WHERE pengguna_id = ?', [userId]);
  const aktif = Boolean(rows[0]?.aktif);
  mfaCache.set(userId, { aktif, exp: Date.now() + 30_000 });
  return aktif;
}

let kebijakanCache = null;
/** Hapus cache kebijakan keamanan (dipanggil saat pengaturan disimpan → IP admin & wajib 2FA langsung berlaku). */
export function invalidateKebijakanCache() {
  kebijakanCache = null;
}
async function getKebijakanCached() {
  if (kebijakanCache && kebijakanCache.exp > Date.now()) return kebijakanCache.val;
  const { getKebijakan } = await import('../modules/auth/password-policy.js');
  const val = await getKebijakan();
  kebijakanCache = { val, exp: Date.now() + 30_000 };
  return val;
}

/**
 * Validasi access token di luar Express (dipakai Socket.IO).
 * Aturan sama dengan requireAuth: akun aktif, token_versi cocok, sesi (family)
 * belum dicabut. `maksUmurDetik`: token kedaluwarsa masih diterima selama umurnya
 * (sejak iat) di bawah batas ini — tab yang lama terbuka tetap bisa tersambung
 * ulang, tetapi sesi yang dicabut/password diganti tetap DITOLAK.
 * @returns {Promise<{ user: any, payload: any } | null>}
 */
export async function userDariAccessToken(token, { maksUmurDetik = 0 } = {}) {
  if (!token || typeof token !== 'string') return null;
  let payload;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'], ignoreExpiration: maksUmurDetik > 0 });
  } catch {
    return null;
  }
  if (maksUmurDetik > 0 && (!payload.iat || Date.now() / 1000 - payload.iat > maksUmurDetik)) return null;
  const user = await loadUser(Number(payload.sub));
  if (!user || !user.aktif || user.tokenVersi !== payload.ver) return null;
  if (payload.fam && (await isFamilyRevoked(Number(payload.fam)))) return null;
  return { user, payload };
}

/** Wajib login. Mengisi `req.user`. */
export async function requireAuth(req, _res, next) {
  const token = req.cookies?.[ACCESS_COOKIE];
  if (!token) return next(Unauthorized());

  let payload;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    return next(
      err.name === 'TokenExpiredError'
        ? Object.assign(Unauthorized('Sesi berakhir'), { code: 'TOKEN_EXPIRED' })
        : Unauthorized('Sesi tidak valid'),
    );
  }

  const user = await loadUser(Number(payload.sub));
  // token_versi dinaikkan saat password diganti / akun dinonaktifkan
  // → semua token lama langsung tidak berlaku.
  if (!user || !user.aktif || user.tokenVersi !== payload.ver) {
    return next(Unauthorized('Sesi tidak berlaku, silakan login ulang'));
  }
  // KEAMANAN: perangkat yang sesinya dicabut (logout / dicabut admin / dicurigai
  // dicuri) langsung kehilangan akses, walau access token belum kedaluwarsa.
  if (payload.fam && (await isFamilyRevoked(Number(payload.fam)))) {
    return next(Unauthorized('Sesi ini sudah dicabut, silakan login ulang'));
  }
  // KEAMANAN: batas laju per akun (selain per IP).
  if (!hitUserLimit(user.id)) {
    return next(new AppError(429, 'TOO_MANY_REQUESTS', 'Terlalu banyak permintaan dari akun Anda. Tunggu sebentar.'));
  }
  // KEAMANAN: wajib 2FA bagi level tertentu — selama belum mendaftar, hanya
  // endpoint /auth (profil, pendaftaran 2FA, logout) yang boleh diakses.
  if (!payload.mfa && !req.originalUrl.startsWith('/api/v1/auth/')) {
    const { wajib_2fa_level } = await getKebijakanCached();
    if (wajib_2fa_level > 0 && user.peran.level >= wajib_2fa_level && !(await has2fa(user.id))) {
      return next(new AppError(403, 'WAJIB_2FA', 'Akun Anda wajib mengaktifkan verifikasi 2 langkah sebelum melanjutkan.'));
    }
  }
  // KEAMANAN (SATUSEHAT Security Assessment): akun ber-hak tinggi hanya dari alamat IP yang diizinkan
  // (Konsol Super Admin → Keamanan → Pembatasan IP akun admin). Berlaku juga untuk sesi yang sudah login.
  {
    const kebijakan = await getKebijakanCached();
    if (ditolakIpAdmin(kebijakan, user.peran.level, req.ip)) {
      securityLog('AKSES_ADMIN_IP_DITOLAK', req, { pengguna_id: user.id, username: user.username }, { throttleKey: `ipadm:${user.id}:${req.ip}` });
      return next(new AppError(403, 'IP_TIDAK_DIIZINKAN', 'Akun dengan hak akses administratif tidak dapat dipakai dari alamat jaringan ini. Hubungi Super Admin.'));
    }
  }
  req.sessionFamily = payload.fam ? Number(payload.fam) : null;

  // Mode pemeliharaan: hanya Super Admin (level 100) yang tetap bisa bekerja.
  if (user.peran.level < 100) {
    const { getSetting } = await import('../modules/pengaturan/pengaturan.routes.js');
    const app = await getSetting('aplikasi');
    if (app?.mode_pemeliharaan) {
      return next(new AppError(503, 'MAINTENANCE', app.pesan_pemeliharaan || 'Sistem sedang dalam pemeliharaan. Silakan coba beberapa saat lagi.'));
    }
  }

  req.user = user;
  next();
}

/**
 * Wajib punya salah satu izin yang disebutkan.
 * @param {...string} codes mis. requirePermission('rme.tulis')
 */
export function requirePermission(...codes) {
  return (req, _res, next) => {
    if (!req.user) return next(Unauthorized());
    const allowed = codes.some((c) => hasPermission(req.user.izin, c));
    return allowed ? next() : next(Forbidden());
  };
}
