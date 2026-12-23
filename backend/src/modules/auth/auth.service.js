/**
 * Logika autentikasi.
 *
 * Keamanan yang diterapkan:
 *  - Password di-hash dengan bcrypt (cost 12). v1 memakai MD5 yang sudah tidak aman.
 *    Password MD5 hasil migrasi (diawali "md5:") tetap bisa login, lalu
 *    langsung di-upgrade ke bcrypt → migrasi tanpa reset password massal.
 *  - Akun terkunci sementara setelah N kali salah password (N & lama kunci diatur
 *    Super Admin di Konsol Sistem → Keamanan; default 5x / 15 menit).
 *  - Pesan error login dibuat sama untuk "user tidak ada" & "password salah"
 *    agar penyerang tidak bisa menebak username yang valid.
 *  - Refresh token dirotasi setiap dipakai & disimpan sebagai hash.
 */
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { Unauthorized, AppError } from '../../core/errors.js';
import { invalidateUserCache, invalidateSecurityCache, loadUser } from '../../middlewares/auth.js';
import * as mfa from './mfa.service.js';
import { getKebijakan } from './password-policy.js';
import { ditolakIpAdmin } from '../../core/ip-izin.js';
import { securityLog } from '../../middlewares/request-context.js';

const BCRYPT_COST = 12;
/** Refresh token yang baru dirotasi masih diterima sebentar (balapan antar-tab, bukan pencurian). */
export const ROTASI_TOLERANSI_DETIK = 30;

// Hash palsu untuk menyamakan waktu respons saat username tidak ada
// (mencegah timing attack untuk menebak username).
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', BCRYPT_COST);

export const hashPassword = (plain) => bcrypt.hash(plain, BCRYPT_COST);

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

/** Putus koneksi realtime sesi yang dicabut (impor dinamis: hindari impor melingkar dengan realtime/socket.js). */
function putuskanRealtime(opt) {
  import('../../realtime/socket.js').then((m) => m.putuskanSesi(opt)).catch(() => {});
}

const md5Hex = (s) => crypto.createHash('md5').update(String(s)).digest('hex');

/**
 * Bungkus hash MD5 warisan v1 dengan bcrypt ("password hash wrapping"): `bmd5:` + bcrypt(md5hex).
 * Hasilnya tidak lagi menyimpan MD5 polos di database (lolos syarat hashing kuat bcrypt/Argon2/scrypt
 * SATUSEHAT Security Assessment), tanpa reset password massal. Saat pengguna login berikutnya hash
 * di-upgrade ke bcrypt murni atas password aslinya.
 * @param {string} md5 32 digit heksadesimal
 */
export async function bungkusMd5(md5) {
  if (!/^[0-9a-f]{32}$/i.test(String(md5))) throw new Error('Hash MD5 tidak valid');
  return `bmd5:${await bcrypt.hash(String(md5).toLowerCase(), BCRYPT_COST)}`;
}

/**
 * Verifikasi password. Format tersimpan yang dikenali:
 *   - bcrypt ($2a$/$2b$/$2y$)                       → standar
 *   - "bmd5:<bcrypt(md5hex)>"                       → MD5 v1 yang sudah dibungkus bcrypt (legacy → upgrade)
 *   - "md5:<md5hex>"                                → MD5 v1 polos; hanya masa transisi sebelum dibungkus
 *                                                     pekerja `bungkus-md5` (legacy → upgrade)
 *   - lainnya (mis. "disabled:…")                   → selalu gagal
 * Waktu respons dibuat setara bcrypt untuk semua cabang.
 * @returns {Promise<{ valid: boolean, legacy: boolean }>}
 */
export async function verifyPassword(plain, stored) {
  const s = String(stored ?? '');
  const p = String(plain ?? '');
  if (s.startsWith('bmd5:')) return { valid: await bcrypt.compare(md5Hex(p), s.slice(5)), legacy: true };
  if (s.startsWith('md5:')) {
    await bcrypt.compare(p, DUMMY_HASH); // samakan waktu respons dengan cabang bcrypt
    const expected = Buffer.from(s.slice(4).toLowerCase());
    const actual = Buffer.from(md5Hex(p));
    return { valid: expected.length === actual.length && crypto.timingSafeEqual(expected, actual), legacy: true };
  }
  if (!/^\$2[aby]\$\d{2}\$/.test(s)) {
    await bcrypt.compare(p, DUMMY_HASH);
    return { valid: false, legacy: false };
  }
  return { valid: await bcrypt.compare(p, s), legacy: false };
}

/**
 * Bungkus semua hash "md5:" polos yang masih ada (dipanggil pekerja saat server mulai & harian;
 * idempoten — baris yang sudah berubah di antara SELECT & UPDATE tidak ditimpa).
 * @returns {Promise<{ dibungkus: number }>}
 */
export async function bungkusSemuaMd5({ batas = 500 } = {}) {
  let dibungkus = 0;
  for (;;) {
    const rows = await query("SELECT id, password_hash FROM pengguna WHERE password_hash LIKE 'md5:%' ORDER BY id LIMIT ?", [batas]);
    if (!rows.length) break;
    let maju = 0;
    for (const r of rows) {
      const md5 = String(r.password_hash).slice(4);
      if (!/^[0-9a-f]{32}$/i.test(md5)) {
        // Hash rusak tidak mungkin dipakai login — nonaktifkan agar tidak tersisa sebagai MD5 "polos".
        const x = await query('UPDATE pengguna SET password_hash = ? WHERE id = ? AND password_hash = ?', [`disabled:md5-rusak:${Date.now()}`, r.id, r.password_hash]);
        maju += x.affectedRows;
        continue;
      }
      const x = await query('UPDATE pengguna SET password_hash = ? WHERE id = ? AND password_hash = ?', [await bungkusMd5(md5), r.id, r.password_hash]);
      dibungkus += x.affectedRows;
      maju += x.affectedRows;
    }
    if (!maju) break; // tidak ada kemajuan (balapan) — hindari putaran tanpa akhir
  }
  return { dibungkus };
}

/**
 * Access token (JWT HS256, umur pendek). Klaim:
 *   sub = id pengguna · ver = token_versi · fam = keluarga sesi (untuk pencabutan
 *   per perangkat) · mfa = 1 bila login melewati verifikasi 2 langkah.
 */
function signAccessToken(user, sesi) {
  return jwt.sign({ sub: String(user.id), ver: user.tokenVersi, fam: sesi.keluarga, mfa: sesi.is2fa ? 1 : 0 }, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256',
    expiresIn: `${env.ACCESS_TOKEN_MINUTES}m`,
  });
}

/**
 * Buat refresh token acak (bukan JWT) & simpan hash-nya.
 * `keluarga` = id sesi pertama perangkat ini (rotasi tetap satu keluarga).
 */
async function createSession(userId, meta, conn, { keluarga = null, is2fa = false } = {}) {
  const token = crypto.randomBytes(48).toString('base64url');
  const expiredAt = new Date(Date.now() + env.REFRESH_TOKEN_DAYS * 86_400_000);
  const r = await query(
    'INSERT INTO sesi (pengguna_id, keluarga, token_hash, user_agent, ip, last_used_at, expired_at, is_2fa) VALUES (?, ?, ?, ?, ?, NOW(), ?, ?)',
    [userId, keluarga, sha256(token), meta.userAgent?.slice(0, 255) ?? null, meta.ip ?? null, expiredAt, is2fa ? 1 : 0],
    conn,
  );
  const fam = keluarga ?? r.insertId;
  if (!keluarga) await query('UPDATE sesi SET keluarga = ? WHERE id = ?', [fam, r.insertId], conn);
  return { token, expiredAt, keluarga: fam, is2fa };
}

/** Selesaikan login: catat waktu login, buat sesi & token. */
async function issueLogin(userId, meta, conn, { is2fa }) {
  await query('UPDATE pengguna SET gagal_login = 0, terkunci_sampai = NULL, login_terakhir = NOW() WHERE id = ?', [userId], conn);
  invalidateUserCache(userId);
  const user = await loadUser(userId);
  // Akun bisa dinonaktifkan/dihapus di antara langkah password & kode 2FA.
  if (!user || !user.aktif) throw Unauthorized('Akun dinonaktifkan. Hubungi admin.');
  // KEAMANAN (SATUSEHAT Security Assessment): akun ber-hak tinggi hanya boleh login dari IP yang diizinkan.
  if (ditolakIpAdmin(await getKebijakan(), user.peran.level, meta?.ip)) {
    securityLog('LOGIN_ADMIN_IP_DITOLAK', null, { pengguna_id: user.id, username: user.username, ip: meta?.ip ?? null });
    throw new AppError(403, 'IP_TIDAK_DIIZINKAN', 'Akun dengan hak akses administratif tidak dapat login dari alamat jaringan ini. Hubungi Super Admin.');
  }
  const sesi = await createSession(userId, meta, conn, { is2fa });
  return { user, accessToken: signAccessToken(user, sesi), refreshToken: sesi.token, refreshExpiredAt: sesi.expiredAt };
}

/**
 * KEAMANAN (cegah enumerasi akun): username yang TIDAK terdaftar diperlakukan sama dengan akun nyata —
 * setelah `maks_gagal_login` kali gagal, dijawab "terkunci" (423) selama `kunci_menit`. Tanpa ini,
 * hanya username terdaftar yang pernah terkunci sehingga penyerang dapat memilah username valid.
 * Disimpan di memori proses (dibatasi 10.000 entri).
 */
const gagalTakDikenal = new Map(); // username (huruf kecil) → { n, sampai }
const BATAS_TAK_DIKENAL = 10_000;
const pesanTerkunci = (sampaiMs) =>
  `Akun terkunci sementara karena terlalu banyak salah password. Coba lagi dalam ${Math.max(1, Math.ceil((sampaiMs - Date.now()) / 60_000))} menit.`;

/**
 * Proses login.
 * @returns {Promise<{ user, accessToken, refreshToken, refreshExpiredAt }>}
 */
export async function login(username, password, meta) {
  const row = await queryOne(
    `SELECT id, password_hash, aktif, gagal_login, terkunci_sampai
       FROM pengguna WHERE username = ? AND deleted_at IS NULL`,
    [username],
  );

  const { maks_gagal_login: MAX_FAILED, kunci_menit: LOCK_MINUTES } = await getKebijakan();
  if (!row) {
    const kunci = String(username ?? '').toLowerCase();
    const g = gagalTakDikenal.get(kunci);
    if (g?.sampai > Date.now()) throw new AppError(423, 'LOCKED', pesanTerkunci(g.sampai));
    await bcrypt.compare(password, DUMMY_HASH); // samakan waktu respons
    const n = (g?.n ?? 0) + 1;
    gagalTakDikenal.delete(kunci); // sisip ulang → urutan Map = urutan terakhir dipakai
    gagalTakDikenal.set(kunci, n >= MAX_FAILED ? { n: 0, sampai: Date.now() + LOCK_MINUTES * 60_000 } : { n, sampai: 0 });
    if (gagalTakDikenal.size > BATAS_TAK_DIKENAL) gagalTakDikenal.delete(gagalTakDikenal.keys().next().value);
    throw Unauthorized('Username atau password salah');
  }
  if (row.terkunci_sampai && new Date(row.terkunci_sampai) > new Date()) {
    throw new AppError(423, 'LOCKED', pesanTerkunci(new Date(row.terkunci_sampai).getTime()));
  }

  const { valid, legacy } = await verifyPassword(password, row.password_hash);
  if (!valid) {
    // ATOMIK: hitung dari nilai di database (bukan nilai yang dibaca di awal) agar
    // percobaan paralel tidak saling menimpa & lolos dari penguncian.
    // Urutan SET penting: MySQL mengevaluasi kiri → kanan, jadi terkunci_sampai
    // dihitung memakai gagal_login LAMA sebelum kolom itu diperbarui.
    await query(
      `UPDATE pengguna
          SET terkunci_sampai = IF(gagal_login + 1 >= ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), NULL),
              gagal_login = IF(gagal_login + 1 >= ?, 0, gagal_login + 1)
        WHERE id = ?`,
      [MAX_FAILED, LOCK_MINUTES, MAX_FAILED, row.id],
    );
    throw Unauthorized('Username atau password salah');
  }
  // Status nonaktif baru diungkap SETELAH password benar — tanpa password, akun nonaktif tidak
  // bisa dibedakan dari username yang tidak ada (cegah enumerasi akun).
  if (!row.aktif) throw Unauthorized('Akun dinonaktifkan. Hubungi admin.');

  return transaction(async (conn) => {
    if (legacy) await query('UPDATE pengguna SET password_hash = ? WHERE id = ?', [await hashPassword(password), row.id], conn);
    // Verifikasi 2 langkah aktif → JANGAN beri sesi dulu; kirim tantangan.
    if (await mfa.isAktif(row.id, conn)) {
      // KEAMANAN: penghitung gagal TIDAK direset di sini — kode 2FA yang salah ikut dihitung
      // (lihat catatGagal2fa). Bila direset tiap password benar, pencuri password bisa menebak
      // kode 2FA tanpa batas (5 tebakan per tantangan × login ulang berkali-kali).
      return { perlu2fa: true, tantangan: await mfa.buatTantangan(row.id, meta, conn) };
    }
    return issueLogin(row.id, meta, conn, { is2fa: false });
  });
}

/**
 * Langkah ke-2 login: tukar tantangan + kode TOTP / kode pemulihan dengan sesi.
 * Tantangan berlaku 5 menit, sekali pakai, maks 5 percobaan.
 */
export async function login2fa(tantangan, kode, meta) {
  const { maks_gagal_login, kunci_menit } = await getKebijakan();
  const userId = await mfa.pakaiTantangan(tantangan, kode, { maksGagal: maks_gagal_login, kunciMenit: kunci_menit });
  return transaction(async (conn) => issueLogin(userId, meta, conn, { is2fa: true }));
}

/**
 * Sesi untuk login TANPA password — HANYA untuk SSO grup RS (modules/grup-rs/sso.service.js).
 * KEAMANAN: pemanggil WAJIB sudah memverifikasi token SSO bertanda tangan (sekali pakai, umur pendek),
 * pemetaan peran lokal, dan aturan 2FA. Akun nonaktif tetap ditolak (issueLogin).
 */
export async function loginTerverifikasi(userId, meta, { is2fa = false } = {}) {
  return transaction(async (conn) => issueLogin(userId, meta, conn, { is2fa: Boolean(is2fa) }));
}

/**
 * Tukar refresh token lama dengan pasangan token baru (rotasi).
 * Jika token yang SUDAH dicabut dipakai lagi → indikasi pencurian token,
 * semua sesi pengguna tersebut dicabut.
 */
export async function refresh(refreshToken, meta) {
  if (!refreshToken) throw Unauthorized();
  const hash = sha256(refreshToken);

  const hasil = await transaction(async (conn) => {
    const sesi = await queryOne(
      'SELECT *, TIMESTAMPDIFF(SECOND, revoked_at, NOW()) AS detik_sejak_cabut FROM sesi WHERE token_hash = ? FOR UPDATE',
      [hash],
      conn,
    );
    if (!sesi) throw Unauthorized('Sesi tidak ditemukan');

    if (sesi.revoked_at && sesi.revoked_alasan === 'ROTASI' && Number(sesi.detik_sejak_cabut) <= ROTASI_TOLERANSI_DETIK) {
      // BALAPAN WAJAR, bukan pencurian: beberapa tab di browser yang sama memakai
      // cookie refresh yang sama lalu me-refresh hampir bersamaan. Tab pertama
      // merotasi token; tab berikutnya (beberapa detik kemudian) mendapat token baru
      // di keluarga sesi yang SAMA. Tanpa toleransi ini, seluruh sesi pengguna
      // dicabut setiap kali dua tab kedaluwarsa bersamaan ("logout acak").
      if (new Date(sesi.expired_at) < new Date()) throw Unauthorized('Sesi berakhir, silakan login ulang');
      const user = await loadUser(sesi.pengguna_id);
      if (!user || !user.aktif) throw Unauthorized('Akun tidak aktif');
      const baru = await createSession(user.id, meta, conn, { keluarga: sesi.keluarga ?? sesi.id, is2fa: Boolean(sesi.is_2fa) });
      return { user, accessToken: signAccessToken(user, baru), refreshToken: baru.token, refreshExpiredAt: baru.expiredAt };
    }
    if (sesi.revoked_at) {
      // Refresh token lama dipakai lagi → kemungkinan dicuri. Cabut SEMUA sesi pengguna.
      await query(
        "UPDATE sesi SET revoked_at = COALESCE(revoked_at, NOW()), revoked_alasan = 'PENCURIAN' WHERE pengguna_id = ? AND (revoked_alasan IS NULL OR revoked_alasan = 'ROTASI')",
        [sesi.pengguna_id],
        conn,
      );
      // JANGAN melempar di sini: lemparan di dalam transaksi = ROLLBACK, sehingga
      // pencabutan sesi (respon atas dugaan pencurian) ikut dibatalkan. Kembalikan
      // penanda, lalu lempar setelah COMMIT.
      return { dicuri: true };
    }
    if (new Date(sesi.expired_at) < new Date()) throw Unauthorized('Sesi berakhir, silakan login ulang');

    const user = await loadUser(sesi.pengguna_id);
    if (!user || !user.aktif) throw Unauthorized('Akun tidak aktif');

    await query("UPDATE sesi SET revoked_at = NOW(), revoked_alasan = 'ROTASI' WHERE id = ?", [sesi.id], conn);
    const baru = await createSession(user.id, meta, conn, { keluarga: sesi.keluarga ?? sesi.id, is2fa: Boolean(sesi.is_2fa) });
    return { user, accessToken: signAccessToken(user, baru), refreshToken: baru.token, refreshExpiredAt: baru.expiredAt };
  });
  if (hasil.dicuri) {
    invalidateSecurityCache();
    throw Unauthorized('Sesi tidak berlaku, silakan login ulang');
  }
  return hasil;
}

/** Logout: cabut refresh token yang sedang dipakai. */
export async function logout(refreshToken) {
  if (!refreshToken) return;
  const sesi = await queryOne('SELECT keluarga FROM sesi WHERE token_hash = ?', [sha256(refreshToken)]);
  if (!sesi?.keluarga) return;
  // Cabut seluruh keluarga sesi perangkat ini → access token yang masih ada ikut tidak berlaku.
  await cabutKeluarga(sesi.keluarga, 'LOGOUT');
}

/** Cabut satu keluarga sesi (satu perangkat). */
export async function cabutKeluarga(keluarga, alasan = 'DICABUT') {
  await query(
    "UPDATE sesi SET revoked_at = COALESCE(revoked_at, NOW()), revoked_alasan = ? WHERE keluarga = ? AND (revoked_alasan IS NULL OR revoked_alasan = 'ROTASI')",
    [alasan, keluarga],
  );
  invalidateSecurityCache({ keluarga });
  putuskanRealtime({ keluarga });
}

/** Cabut semua sesi seorang pengguna (opsional kecuali satu keluarga, mis. perangkat yang sedang dipakai). */
export async function cabutSemua(penggunaId, { kecualiKeluarga = null, alasan = 'DICABUT' } = {}) {
  await query(
    `UPDATE sesi SET revoked_at = COALESCE(revoked_at, NOW()), revoked_alasan = ?
      WHERE pengguna_id = ? AND (revoked_alasan IS NULL OR revoked_alasan = 'ROTASI') ${kecualiKeluarga ? 'AND keluarga <> ?' : ''}`,
    kecualiKeluarga ? [alasan, penggunaId, kecualiKeluarga] : [alasan, penggunaId],
  );
  invalidateSecurityCache();
  putuskanRealtime({ penggunaId, kecualiKeluarga });
}

/** Daftar perangkat (keluarga sesi) yang masih aktif milik seorang pengguna. */
export async function daftarSesi(penggunaId) {
  const rows = await query(
    `SELECT s.keluarga, s.user_agent, s.ip, s.is_2fa, s.last_used_at, s.expired_at,
            (SELECT MIN(x.created_at) FROM sesi x WHERE x.keluarga = s.keluarga) AS login_at
       FROM sesi s
      WHERE s.pengguna_id = ? AND s.revoked_at IS NULL AND s.expired_at > NOW()
      ORDER BY s.last_used_at DESC, s.id DESC`,
    [penggunaId],
  );
  // Satu baris per perangkat (keluarga): bisa ada >1 token aktif dalam satu keluarga
  // (refresh paralel antar-tab) → ambil yang paling baru dipakai.
  const seen = new Set();
  return rows.filter((r) => (seen.has(Number(r.keluarga)) ? false : seen.add(Number(r.keluarga))));
}

/** Cek password pengguna (untuk konfirmasi aksi sensitif, mis. menonaktifkan 2FA). */
export async function checkPassword(userId, password) {
  const row = await queryOne('SELECT password_hash FROM pengguna WHERE id = ?', [userId]);
  if (!row) return false;
  return (await verifyPassword(String(password ?? ''), row.password_hash)).valid;
}

/** Ganti password sendiri. Semua sesi lain otomatis tidak berlaku. */
export async function changePassword(userId, oldPassword, newPassword) {
  const row = await queryOne('SELECT password_hash FROM pengguna WHERE id = ?', [userId]);
  const { valid } = await verifyPassword(oldPassword, row.password_hash);
  if (!valid) throw new AppError(422, 'VALIDATION_ERROR', 'Password lama salah', { oldPassword: 'Password lama salah' });

  await transaction(async (conn) => {
    await query('UPDATE pengguna SET password_hash = ?, token_versi = token_versi + 1 WHERE id = ?', [await hashPassword(newPassword), userId], conn);
    await query(
      "UPDATE sesi SET revoked_at = COALESCE(revoked_at, NOW()), revoked_alasan = 'PASSWORD' WHERE pengguna_id = ? AND (revoked_alasan IS NULL OR revoked_alasan = 'ROTASI')",
      [userId],
      conn,
    );
  });
  invalidateUserCache(userId);
  invalidateSecurityCache();
  putuskanRealtime({ penggunaId: userId });
}
