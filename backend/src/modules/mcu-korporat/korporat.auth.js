/**
 * AUTENTIKASI PORTAL MCU KORPORAT (N3-16) — terpisah total dari login petugas (`pengguna`) dan
 * portal pasien (`portal_sesi`).
 *
 * Dua faktor: (1) email + kata sandi (bcrypt cost 12) → (2) kode OTP 6 digit yang dikirim ke
 * email/WA terdaftar pengguna HR. Sesi baru diterbitkan SETELAH kode benar.
 *
 * Keamanan:
 *  - Email tidak terdaftar / kata sandi salah → respons sama "Email atau kata sandi salah" + waktu
 *    pemeriksaan bcrypt tetap (hash tiruan) → tidak ada enumerasi akun.
 *  - Salah kata sandi berturut-turut (kebijakan keamanan RS, bawaan 5×) → akun terkunci (bawaan 15 menit).
 *  - Batas permintaan per IP & per email (di memori) untuk login & verifikasi.
 *  - OTP disimpan sebagai HMAC (kunci turunan APP_KEY), berlaku 5 menit, maks 5 percobaan, sekali pakai.
 *  - Sesi: token acak 256-bit (hanya SHA-256 tersimpan), cookie `korporat_session` httpOnly +
 *    SameSite=Strict, path /api/v1/mcu-korporat/portal, idle 30 menit, maks 10 jam.
 *  - Akun korporat / pengguna dinonaktifkan atau kata sandi direset → semua sesi dicabut.
 *  - Mode uji (bukan produksi) + env KORPORAT_OTP_DEBUG=1 → kode dikembalikan agar tes otomatis jalan.
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { env } from '../../config/env.js';
import { query, queryOne } from '../../db/pool.js';
import { AppError, Unauthorized } from '../../core/errors.js';
import { formatDateTime } from '../../utils/date.js';
import { antrikan, samarkan } from '../notifikasi/notifikasi.service.js';
import { getKebijakan } from '../auth/password-policy.js';

export const KORPORAT_COOKIE = 'korporat_session';
export const COOKIE_PATH = '/api/v1/mcu-korporat/portal';
export const HAK = ['PESERTA', 'PENGAJUAN', 'REKAP', 'TAGIHAN'];
const BCRYPT_COST = 12;
const OTP_MENIT = 5;
const OTP_MAKS_COBA = 5;
const IDLE_MENIT = 30;
const MAKS_JAM = 10;

const KEY = crypto.createHash('sha256').update(`${env.APP_KEY}:mcu-korporat-otp`).digest();
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const hmac = (s) => crypto.createHmac('sha256', KEY).update(String(s)).digest('hex');
const DUMMY_HASH = bcrypt.hashSync('dummy-korporat-timing', BCRYPT_COST);
const waktu = (v) => new Date(String(v).replace(' ', 'T'));

export const hashPassword = (plain) => bcrypt.hash(String(plain), BCRYPT_COST);

/** Kata sandi sementara acak (ditampilkan SEKALI ke petugas) — 14 karakter, huruf besar/kecil + angka. */
export function buatPasswordSementara() {
  const abjad = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  while (!(/[A-Z]/.test(s) && /[a-z]/.test(s) && /\d/.test(s))) {
    s = Array.from(crypto.randomBytes(14), (b) => abjad[b % abjad.length]).join('');
  }
  return s;
}

/** Batas sederhana di memori: maks `limit` kejadian per `windowMs` per kunci. */
const buckets = new Map();
function hit(key, limit, windowMs) {
  const now = Date.now();
  const arr = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 5000) for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  return arr.length <= limit;
}
const terlaluBanyak = (pesan) => new AppError(429, 'TOO_MANY_REQUESTS', pesan);

const SALAH_LOGIN = () => Unauthorized('Email atau kata sandi salah');

/**
 * Langkah 1: email + kata sandi → kirim OTP.
 * @returns {Promise<{ tantangan:string, kanal:'EMAIL'|'WA', tujuan:string, kode_debug?:string }>}
 */
export async function masuk({ email, password }, { ip }) {
  const em = String(email).trim().toLowerCase();
  if (!hit(`ip:${ip}`, 20, 15 * 60_000) || !hit(`em:${sha256(em)}`, 10, 15 * 60_000)) {
    throw terlaluBanyak('Terlalu banyak percobaan masuk. Coba lagi 15 menit lagi.');
  }
  const u = await queryOne(
    `SELECT u.*, a.aktif AS akun_aktif FROM mcu_korporat_pengguna u JOIN mcu_korporat_akun a ON a.id = u.akun_id WHERE u.email = ?`,
    [em],
  );
  // Waktu pemeriksaan tetap sama walau email tidak terdaftar (bcrypt tiruan).
  const cocok = await bcrypt.compare(String(password), u?.password_hash ?? DUMMY_HASH);
  if (!u) throw SALAH_LOGIN();
  if (u.terkunci_sampai && waktu(u.terkunci_sampai) > new Date()) {
    throw new AppError(423, 'AKUN_TERKUNCI', 'Akun terkunci sementara karena terlalu banyak percobaan salah. Coba lagi nanti atau hubungi rumah sakit.');
  }
  if (!cocok) {
    const { maks_gagal_login: maks, kunci_menit: menit } = await getKebijakan();
    await query(
      `UPDATE mcu_korporat_pengguna SET gagal_login = gagal_login + 1,
              terkunci_sampai = IF(gagal_login + 1 >= ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), terkunci_sampai)
        WHERE id = ?`,
      [Number(maks) || 5, Number(menit) || 15, u.id],
    );
    throw SALAH_LOGIN();
  }
  if (!u.aktif || !u.akun_aktif) throw new AppError(403, 'AKUN_NONAKTIF', 'Akun portal korporat tidak aktif. Hubungi rumah sakit.');

  const kanal = u.kanal_otp === 'WA' && u.no_hp ? 'WA' : 'EMAIL';
  const tujuan = kanal === 'WA' ? u.no_hp : u.email;
  const tantangan = crypto.randomBytes(24).toString('base64url');
  const kode = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  await query('UPDATE mcu_korporat_pengguna SET gagal_login = 0, terkunci_sampai = NULL WHERE id = ?', [u.id]);
  await query('INSERT INTO mcu_korporat_otp (tantangan_hash, pengguna_id, kode_hash, kanal, expired_at, ip) VALUES (?, ?, ?, ?, ?, ?)', [
    sha256(tantangan), u.id, hmac(`${tantangan}:${kode}`), kanal, formatDateTime(new Date(Date.now() + OTP_MENIT * 60_000)), ip ?? null,
  ]);
  const rs = await queryOne("SELECT JSON_UNQUOTE(JSON_EXTRACT(nilai, '$.nama')) AS nama FROM pengaturan WHERE kunci = 'rumah_sakit'");
  const kirim = await antrikan({
    kanal,
    tujuan,
    subjek: 'Kode masuk Portal MCU Korporat',
    isi: `Kode masuk Portal MCU Korporat ${rs?.nama ?? 'Rumah Sakit'}: ${kode}. Berlaku ${OTP_MENIT} menit. Jangan berikan kode ini kepada siapa pun.`,
    refTipe: 'mcu_korporat_otp',
    wajibIzin: false,
  });
  const debug = !env.isProduction && process.env.KORPORAT_OTP_DEBUG === '1';
  if (!kirim.id && !debug) {
    throw new AppError(503, 'OTP_GAGAL_KIRIM', `Kode masuk tidak dapat dikirim (${kirim.alasan ?? 'kanal notifikasi belum siap'}). Hubungi rumah sakit.`);
  }
  const out = { tantangan, kanal, tujuan: samarkan(tujuan) };
  if (debug) out.kode_debug = kode;
  return out;
}

/** Langkah 2: verifikasi OTP → sesi. */
export async function verifikasi({ tantangan, kode }, { ip, userAgent }) {
  if (!hit(`v:${ip}`, 30, 15 * 60_000)) throw terlaluBanyak('Terlalu banyak percobaan. Coba lagi nanti.');
  const salah = () => Unauthorized('Kode salah atau sudah kedaluwarsa');
  const row = await queryOne('SELECT * FROM mcu_korporat_otp WHERE tantangan_hash = ?', [sha256(tantangan)]);
  if (!row || row.used_at || waktu(row.expired_at) < new Date() || row.percobaan >= OTP_MAKS_COBA) throw salah();
  const expect = Buffer.from(row.kode_hash, 'hex');
  const got = Buffer.from(hmac(`${tantangan}:${String(kode).trim()}`), 'hex');
  if (!crypto.timingSafeEqual(expect, got)) {
    await query('UPDATE mcu_korporat_otp SET percobaan = percobaan + 1, used_at = IF(percobaan + 1 >= ?, NOW(), used_at) WHERE id = ?', [OTP_MAKS_COBA, row.id]);
    throw salah();
  }
  const pakai = await query('UPDATE mcu_korporat_otp SET used_at = NOW() WHERE id = ? AND used_at IS NULL', [row.id]);
  if (!pakai.affectedRows) throw salah();
  const u = await queryOne(
    'SELECT u.id, u.aktif, a.aktif AS akun_aktif FROM mcu_korporat_pengguna u JOIN mcu_korporat_akun a ON a.id = u.akun_id WHERE u.id = ?',
    [row.pengguna_id],
  );
  if (!u?.aktif || !u.akun_aktif) throw new AppError(403, 'AKUN_NONAKTIF', 'Akun portal korporat tidak aktif. Hubungi rumah sakit.');
  const token = crypto.randomBytes(32).toString('base64url');
  const maks = new Date(Date.now() + MAKS_JAM * 3_600_000);
  await query('INSERT INTO mcu_korporat_sesi (pengguna_id, token_hash, idle_sampai, maks_sampai, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)', [
    u.id, sha256(token), formatDateTime(new Date(Date.now() + IDLE_MENIT * 60_000)), formatDateTime(maks), ip ?? null, String(userAgent ?? '').slice(0, 255),
  ]);
  await query('UPDATE mcu_korporat_pengguna SET login_terakhir_at = NOW() WHERE id = ?', [u.id]);
  return { token, penggunaId: u.id, maks };
}

export function cookieOpts(expires) {
  return { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'strict', path: COOKIE_PATH, expires };
}

export const hakPengguna = (u) => {
  const h = Array.isArray(u?.hak) ? u.hak : (() => {
    try {
      return JSON.parse(u?.hak ?? '[]');
    } catch {
      return [];
    }
  })();
  return h.filter((x) => HAK.includes(x));
};

/**
 * Middleware: wajib sesi korporat aktif → req.korporat = { penggunaId, akunId, penjaminId, nama, email, hak, harusGanti, sesiId }.
 * Pengguna/akun yang dinonaktifkan langsung kehilangan akses (diperiksa tiap permintaan).
 */
export async function requireKorporat(req, _res, next) {
  try {
    const token = req.cookies?.[KORPORAT_COOKIE];
    if (!token || typeof token !== 'string' || token.length > 100) return next(Unauthorized('Silakan masuk ke Portal MCU Korporat'));
    const s = await queryOne(
      `SELECT s.id, s.idle_sampai, s.maks_sampai, s.revoked_at, u.id AS pengguna_id, u.nama, u.email, u.hak, u.aktif, u.harus_ganti_password,
              a.id AS akun_id, a.aktif AS akun_aktif, a.penjamin_id
         FROM mcu_korporat_sesi s JOIN mcu_korporat_pengguna u ON u.id = s.pengguna_id JOIN mcu_korporat_akun a ON a.id = u.akun_id
        WHERE s.token_hash = ?`,
      [sha256(token)],
    );
    const now = new Date();
    if (!s || s.revoked_at || waktu(s.idle_sampai) < now || waktu(s.maks_sampai) < now || !s.aktif || !s.akun_aktif) {
      return next(Unauthorized('Sesi portal korporat berakhir, silakan masuk kembali'));
    }
    if (waktu(s.idle_sampai).getTime() - now.getTime() < (IDLE_MENIT - 1) * 60_000) {
      await query('UPDATE mcu_korporat_sesi SET idle_sampai = ? WHERE id = ?', [formatDateTime(new Date(Date.now() + IDLE_MENIT * 60_000)), s.id]);
    }
    req.korporat = {
      sesiId: s.id,
      penggunaId: s.pengguna_id,
      akunId: s.akun_id,
      penjaminId: s.penjamin_id,
      nama: s.nama,
      email: s.email,
      hak: hakPengguna(s),
      harusGanti: Boolean(s.harus_ganti_password),
    };
    next();
  } catch (err) {
    next(err);
  }
}

/** Middleware: pengguna wajib memiliki hak tertentu. */
export const perluHak = (hak) => (req, _res, next) =>
  next(req.korporat?.hak.includes(hak) ? undefined : new AppError(403, 'HAK_TIDAK_ADA', 'Akun Anda tidak memiliki akses ke fitur ini. Hubungi admin perusahaan / rumah sakit.'));

/** Middleware: kata sandi sementara wajib diganti dulu. */
export const wajibSudahGanti = (req, _res, next) =>
  next(req.korporat?.harusGanti ? new AppError(403, 'GANTI_PASSWORD', 'Ganti kata sandi sementara Anda terlebih dahulu.') : undefined);

export async function keluar(token) {
  if (token) await query('UPDATE mcu_korporat_sesi SET revoked_at = NOW() WHERE token_hash = ? AND revoked_at IS NULL', [sha256(String(token))]);
}

/** Cabut semua sesi aktif seorang pengguna (atau seluruh pengguna sebuah akun). */
export async function cabutSesi({ penggunaId, akunId }, conn) {
  if (penggunaId) await query('UPDATE mcu_korporat_sesi SET revoked_at = NOW() WHERE pengguna_id = ? AND revoked_at IS NULL', [penggunaId], conn);
  if (akunId) {
    await query(
      'UPDATE mcu_korporat_sesi s JOIN mcu_korporat_pengguna u ON u.id = s.pengguna_id SET s.revoked_at = NOW() WHERE u.akun_id = ? AND s.revoked_at IS NULL',
      [akunId],
      conn,
    );
  }
}

/** Ganti kata sandi sendiri (cek kata sandi lama). Sesi lain dicabut, sesi sekarang dipertahankan. */
export async function gantiPassword(penggunaId, sesiId, { lama, baru }) {
  const u = await queryOne('SELECT password_hash FROM mcu_korporat_pengguna WHERE id = ?', [penggunaId]);
  if (!u || !(await bcrypt.compare(String(lama), u.password_hash))) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { lama: 'Kata sandi lama salah' });
  }
  if (await bcrypt.compare(String(baru), u.password_hash)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Data tidak valid', { baru: 'Kata sandi baru harus berbeda dari kata sandi lama' });
  }
  await query('UPDATE mcu_korporat_pengguna SET password_hash = ?, harus_ganti_password = 0, password_diubah_at = NOW() WHERE id = ?', [await hashPassword(baru), penggunaId]);
  await query('UPDATE mcu_korporat_sesi SET revoked_at = NOW() WHERE pengguna_id = ? AND id <> ? AND revoked_at IS NULL', [penggunaId, sesiId]);
}
