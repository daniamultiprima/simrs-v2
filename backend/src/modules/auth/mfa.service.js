/**
 * VERIFIKASI DUA LANGKAH (2FA / TOTP).
 *
 * Alur pendaftaran (halaman Akun → Keamanan):
 *   1. mulai()     → buat secret baru (tersimpan terenkripsi, status belum aktif),
 *                    kembalikan URI otpauth:// untuk dipindai aplikasi authenticator
 *   2. aktifkan()  → pengguna memasukkan kode 6 digit pertama → 2FA aktif +
 *                    10 kode pemulihan (ditampilkan SEKALI, disimpan sebagai hash)
 * Alur login:
 *   password benar → buatTantangan() → POST /auth/login/2fa → pakaiTantangan()
 *
 * Perlindungan:
 *  - secret dienkripsi AES-256-GCM (vault) — dump DB tidak membocorkan secret
 *  - tantangan: acak 256-bit, hanya hash yang disimpan, berlaku 5 menit,
 *    sekali pakai, maksimal 5 percobaan kode
 *  - anti replay: kode (time-step) yang sudah dipakai tidak diterima lagi
 *  - kode pemulihan sekali pakai
 */
import crypto from 'node:crypto';
import { query, queryOne, transaction } from '../../db/pool.js';
import { encryptSecret, decryptSecret } from '../../core/vault.js';
import { AppError, BadRequest, Unauthorized } from '../../core/errors.js';
import { generateSecret, verifyTotp, otpauthUri, generateRecoveryCodes, hashRecovery } from '../../core/totp.js';
import { invalidateSecurityCache } from '../../middlewares/auth.js';

const TANTANGAN_MENIT = 5;
const MAKS_PERCOBAAN = 5;
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export async function isAktif(userId, conn) {
  const row = await queryOne('SELECT aktif FROM pengguna_2fa WHERE pengguna_id = ?', [userId], conn);
  return Boolean(row?.aktif);
}

/** Status 2FA untuk ditampilkan (tanpa secret). */
export async function status(userId) {
  const row = await queryOne('SELECT aktif, diaktifkan_at, kode_pemulihan FROM pengguna_2fa WHERE pengguna_id = ?', [userId]);
  const sisa = Array.isArray(row?.kode_pemulihan) ? row.kode_pemulihan.filter(Boolean).length : 0;
  return { aktif: Boolean(row?.aktif), diaktifkan_at: row?.diaktifkan_at ?? null, sisa_kode_pemulihan: row?.aktif ? sisa : 0 };
}

/** Mulai pendaftaran: secret baru (menimpa pendaftaran yang belum selesai). */
export async function mulai(user, penerbit) {
  if (await isAktif(user.id)) throw new AppError(409, 'SUDAH_AKTIF', 'Verifikasi 2 langkah sudah aktif. Nonaktifkan dulu untuk mendaftar ulang.');
  const secret = generateSecret();
  await query(
    `INSERT INTO pengguna_2fa (pengguna_id, secret_enc, aktif) VALUES (?, ?, 0)
     ON DUPLICATE KEY UPDATE secret_enc = VALUES(secret_enc), aktif = 0, kode_pemulihan = NULL, langkah_terakhir = NULL`,
    [user.id, encryptSecret(secret)],
  );
  return { secret, otpauth: otpauthUri({ secret, akun: user.username, penerbit }) };
}

/** Konfirmasi kode pertama → aktif + kode pemulihan. */
export async function aktifkan(userId, kode) {
  const hasil = await transaction(async (conn) => {
    const row = await queryOne('SELECT secret_enc, aktif FROM pengguna_2fa WHERE pengguna_id = ? FOR UPDATE', [userId], conn);
    if (!row) throw BadRequest('Mulai pendaftaran 2FA terlebih dahulu');
    if (row.aktif) throw new AppError(409, 'SUDAH_AKTIF', 'Verifikasi 2 langkah sudah aktif');
    const step = verifyTotp(decryptSecret(row.secret_enc), kode);
    if (step == null) throw new AppError(422, 'KODE_SALAH', 'Kode tidak cocok. Pastikan jam HP sudah benar lalu coba lagi.', { kode: 'Kode salah' });
    const codes = generateRecoveryCodes();
    await query(
      'UPDATE pengguna_2fa SET aktif = 1, langkah_terakhir = ?, kode_pemulihan = ?, diaktifkan_at = NOW() WHERE pengguna_id = ?',
      [step, JSON.stringify(codes.map(hashRecovery)), userId],
      conn,
    );
    return { kode_pemulihan: codes };
  });
  // Setelah COMMIT: bila dibuang sebelum commit, request paralel bisa mengisi ulang
  // cache dengan status lama (belum aktif) → pengguna wajib-2FA tetap terblokir 30 detik.
  invalidateSecurityCache({ penggunaId: userId });
  return hasil;
}

/** Verifikasi kode TOTP atau kode pemulihan milik pengguna (dengan anti replay). */
export async function verifikasiKode(userId, kode, conn) {
  const row = await queryOne('SELECT secret_enc, aktif, langkah_terakhir, kode_pemulihan FROM pengguna_2fa WHERE pengguna_id = ? FOR UPDATE', [userId], conn);
  if (!row?.aktif) return false;
  const k = String(kode ?? '').trim();
  if (/^\d{6}$/.test(k.replace(/\s/g, ''))) {
    const step = verifyTotp(decryptSecret(row.secret_enc), k, { langkahTerakhir: row.langkah_terakhir });
    if (step == null) return false;
    await query('UPDATE pengguna_2fa SET langkah_terakhir = ? WHERE pengguna_id = ?', [step, userId], conn);
    return true;
  }
  // Kode pemulihan (format ABCD-EFGH), sekali pakai.
  const list = Array.isArray(row.kode_pemulihan) ? row.kode_pemulihan : [];
  const h = hashRecovery(k);
  const idx = list.findIndex((x) => x && crypto.timingSafeEqual(Buffer.from(x), Buffer.from(h)));
  if (idx < 0) return false;
  list[idx] = null;
  await query('UPDATE pengguna_2fa SET kode_pemulihan = ? WHERE pengguna_id = ?', [JSON.stringify(list), userId], conn);
  return true;
}

/** Nonaktifkan 2FA (setelah verifikasi password & kode di route). */
export async function nonaktifkan(userId) {
  await query('DELETE FROM pengguna_2fa WHERE pengguna_id = ?', [userId]);
  invalidateSecurityCache({ penggunaId: userId });
}

/** Buat ulang 10 kode pemulihan (yang lama tidak berlaku). */
export async function buatUlangKodePemulihan(userId) {
  const codes = generateRecoveryCodes();
  const r = await query('UPDATE pengguna_2fa SET kode_pemulihan = ? WHERE pengguna_id = ? AND aktif = 1', [JSON.stringify(codes.map(hashRecovery)), userId]);
  if (!r.affectedRows) throw BadRequest('Verifikasi 2 langkah belum aktif');
  return { kode_pemulihan: codes };
}

// ---- Tantangan login -----------------------------------------------------------
export async function buatTantangan(userId, meta, conn) {
  const token = crypto.randomBytes(32).toString('base64url');
  await query(
    'INSERT INTO login_tantangan (pengguna_id, token_hash, ip, user_agent, expired_at) VALUES (?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))',
    [userId, sha256(token), meta.ip ?? null, meta.userAgent?.slice(0, 255) ?? null, TANTANGAN_MENIT],
    conn,
  );
  // Bersihkan tantangan lama sesekali.
  if (Math.random() < 0.05) query('DELETE FROM login_tantangan WHERE expired_at < NOW() - INTERVAL 1 DAY').catch(() => {});
  return token;
}

/**
 * Pakai tantangan: kembalikan id pengguna bila kode benar.
 * Percobaan gagal tetap tercatat (tidak ikut rollback).
 */
export async function pakaiTantangan(token, kode, { maksGagal = 5, kunciMenit = 15 } = {}) {
  if (!token || typeof token !== 'string' || token.length > 100) throw Unauthorized('Tantangan login tidak valid');
  return transaction(async (conn) => {
    const t = await queryOne('SELECT * FROM login_tantangan WHERE token_hash = ? FOR UPDATE', [sha256(token)], conn);
    if (!t || t.dipakai_at || new Date(String(t.expired_at).replace(' ', 'T')) < new Date()) {
      throw Unauthorized('Waktu verifikasi habis. Silakan login ulang.');
    }
    // Akun terkunci (kode 2FA / password salah berulang) → tantangan yang masih terbuka ikut ditolak.
    const akun = await queryOne('SELECT terkunci_sampai > NOW() AS terkunci FROM pengguna WHERE id = ?', [t.pengguna_id], conn);
    if (akun?.terkunci) {
      await query('UPDATE login_tantangan SET dipakai_at = NOW() WHERE id = ?', [t.id], conn);
      return { terkunci: true };
    }
    if (t.percobaan >= MAKS_PERCOBAAN) {
      await query('UPDATE login_tantangan SET dipakai_at = NOW() WHERE id = ?', [t.id], conn);
      throw Unauthorized('Terlalu banyak kode salah. Silakan login ulang.');
    }
    const okKode = await verifikasiKode(t.pengguna_id, kode, conn);
    if (!okKode) {
      await query('UPDATE login_tantangan SET percobaan = percobaan + 1 WHERE id = ?', [t.id], conn);
      // Kode salah dihitung sama dengan password salah (kebijakan penguncian akun RS).
      await query(
        `UPDATE pengguna
            SET terkunci_sampai = IF(gagal_login + 1 >= ?, DATE_ADD(NOW(), INTERVAL ? MINUTE), terkunci_sampai),
                gagal_login = IF(gagal_login + 1 >= ?, 0, gagal_login + 1)
          WHERE id = ?`,
        [maksGagal, kunciMenit, maksGagal, t.pengguna_id],
        conn,
      );
      const kini = await queryOne('SELECT terkunci_sampai > NOW() AS terkunci FROM pengguna WHERE id = ?', [t.pengguna_id], conn);
      if (kini?.terkunci) {
        await query('UPDATE login_tantangan SET dipakai_at = NOW() WHERE id = ?', [t.id], conn);
        return { terkunci: true };
      }
      // Kembalikan error SETELAH penambahan percobaan ter-commit.
      return { gagal: true, sisa: MAKS_PERCOBAAN - t.percobaan - 1 };
    }
    await query('UPDATE login_tantangan SET dipakai_at = NOW() WHERE id = ?', [t.id], conn);
    return { userId: t.pengguna_id };
  }).then((r) => {
    if (r.terkunci) throw new AppError(423, 'LOCKED', 'Akun terkunci sementara karena terlalu banyak kode/password salah. Silakan login ulang nanti.');
    if (r.gagal) {
      throw new AppError(401, 'KODE_SALAH', r.sisa > 0 ? `Kode verifikasi salah. Sisa ${r.sisa} percobaan.` : 'Kode verifikasi salah. Silakan login ulang.');
    }
    return r.userId;
  });
}
