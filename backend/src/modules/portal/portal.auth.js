/**
 * AUTENTIKASI PORTAL PASIEN (publik) — terpisah total dari login petugas.
 *
 * Alur: No. RM / NIK + tanggal lahir → OTP 6 digit (WA / email terdaftar) → sesi.
 *
 * Keamanan:
 *  - Tidak ada enumerasi data: identitas yang tidak cocok mendapat respons dengan
 *    bentuk & waktu yang sama (tujuan tersamar palsu yang stabil, request_id acak).
 *  - Kode OTP disimpan sebagai HMAC (bukan teks), berlaku 5 menit, maks 5 percobaan,
 *    jeda kirim ulang 60 detik, dan batas permintaan per identitas & per IP.
 *  - Sesi: token acak 256-bit (hanya hash yang disimpan), cookie `portal_session`
 *    httpOnly + SameSite=Strict, kedaluwarsa bila diam 30 menit, maks 12 jam.
 *  - Semua akses tercatat di audit_log (entitas 'portal', id pasien).
 */
import crypto from 'node:crypto';
import { env } from '../../config/env.js';
import { query, queryOne } from '../../db/pool.js';
import { AppError, Unauthorized } from '../../core/errors.js';
import { formatDateTime } from '../../utils/date.js';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { antrikan, kanalAktif, render, samarkan } from '../notifikasi/notifikasi.service.js';
import { SETTING_SCHEMAS, SETTING_PERMISSION, getSetting, invalidateSettingsCache } from '../pengaturan/pengaturan.routes.js';
import { teleponLokal, validSeluler } from '../../core/standar/index.js';
import { variasiNoRm } from '../pasien/no-rm.js';
import { aksesBerlaku } from './portal.keluarga.js';

export const PORTAL_COOKIE = 'portal_session';
const OTP_MENIT = 5;
const OTP_MAKS_COBA = 5;
const JEDA_KIRIM_DETIK = 60;
const IDLE_MENIT = 30;
const MAKS_JAM = 12;

const KEY = crypto.createHash('sha256').update(`${env.APP_KEY}:portal-otp`).digest();
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hmac = (s) => crypto.createHmac('sha256', KEY).update(s).digest('hex');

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

const GENERIC = 'Jika data cocok, kode masuk telah dikirim ke kontak yang terdaftar di rumah sakit. Bila tidak menerima kode, hubungi bagian pendaftaran.';

// =============================================================================
// METODE MASUK (Super Admin: Konsol Sistem → Keamanan → "Metode masuk portal pasien")
//   PASSWORD : password yang dibuat pasien sendiri (opsional) setelah pernah masuk dengan kode
//   WA       : kode sekali pakai via WhatsApp (nomor SELULER pasien)
//   EMAIL    : kode sekali pakai via email
// Tiap metode bisa dimatikan (mis. gateway WA bermasalah) — pasien hanya melihat cara yang aktif.
// =============================================================================
export const SKEMA_PORTAL_LOGIN = z.object({
  password: z.boolean().default(true),
  wa: z.boolean().default(true),
  email: z.boolean().default(true),
});
SETTING_SCHEMAS.portal_login = SKEMA_PORTAL_LOGIN;
SETTING_PERMISSION.portal_login = 'sistem.kelola';
invalidateSettingsCache();

export async function pengaturanLogin() {
  const r = SKEMA_PORTAL_LOGIN.safeParse((await getSetting('portal_login')) ?? {});
  return r.success ? r.data : SKEMA_PORTAL_LOGIN.parse({});
}

/**
 * Metode masuk untuk layar login (publik) = saklar Super Admin. `pengirim` = status kanal pengirim kode
 * (informasi untuk Konsol; kode tetap dibuat & diantrikan walau pengirim belum aktif, seperti perilaku lama).
 */
export async function metodeLogin() {
  const cfg = await pengaturanLogin();
  const [wa, email] = await Promise.all([kanalAktif('WA'), kanalAktif('EMAIL')]);
  return { password: cfg.password, wa: cfg.wa, email: cfg.email, pengirim: { wa: Boolean(wa), email: Boolean(email) } };
}

const NONAKTIF = (nama) => new AppError(403, 'METODE_LOGIN_NONAKTIF', `Masuk dengan ${nama} sedang dinonaktifkan rumah sakit. Silakan pilih cara masuk lain.`);

/** Tujuan tersamar palsu yang stabil untuk identitas yang tidak ditemukan (bentuk sama dengan tujuan asli). */
function samaranPalsu(identitas, kanal = 'WA') {
  const h = sha256(`fake:${env.APP_KEY}:${kanal}:${identitas}`);
  if (kanal === 'EMAIL') {
    const domain = ['gmail.com', 'yahoo.com', 'gmail.com', 'yahoo.co.id', 'outlook.com', 'gmail.com'][parseInt(h.slice(6, 8), 16) % 6];
    const huruf = (i) => 'abcdefghijklmnopqrstuvwxyz'[parseInt(h.slice(i, i + 2), 16) % 26];
    return `${huruf(0)}${huruf(2)}***@${domain}`;
  }
  return `08${h.slice(0, 2).replace(/\D/g, '1')}****${String(parseInt(h.slice(2, 6), 16) % 1000).padStart(3, '0')}`;
}

/**
 * Cari pasien dari identitas (No. RM tanpa nol di depan / No. kartu BPJS / NIK) + tanggal lahir.
 * No. RM lama dari data ganda yang sudah digabung → pasien tujuan penggabungan.
 */
async function cariPasienPortal(id, tanggalLahir) {
  const rmVar = /^\d{1,10}$/.test(id) ? variasiNoRm(id) : [];
  let pasien = await queryOne(
    `SELECT id, nama, no_hp, email, no_rm, nik, tanggal_lahir FROM pasien
      WHERE deleted_at IS NULL AND is_meninggal = 0 AND tanggal_lahir = ?
        AND (${rmVar.length ? 'no_rm IN (?) OR ' : ''}(nik IS NOT NULL AND nik = ?) OR (no_bpjs IS NOT NULL AND no_bpjs = ?)) LIMIT 1`,
    [tanggalLahir, ...(rmVar.length ? [rmVar] : []), id, id],
  );
  if (!pasien && rmVar.length) {
    pasien = await queryOne(
      `SELECT t.id, t.nama, t.no_hp, t.email, t.no_rm, t.nik, t.tanggal_lahir FROM pasien g JOIN pasien t ON t.id = g.digabung_ke_id
        WHERE g.digabung_ke_id IS NOT NULL AND g.no_rm IN (?) AND (g.tanggal_lahir = ? OR t.tanggal_lahir = ?)
          AND t.deleted_at IS NULL AND t.is_meninggal = 0 LIMIT 1`,
      [rmVar, tanggalLahir, tanggalLahir],
    );
  }
  return pasien ?? null;
}

/** Buat sesi portal (cookie httpOnly) untuk pasien. */
async function buatSesi(pasienId, metode, { ip, userAgent }) {
  const token = crypto.randomBytes(32).toString('base64url');
  const idle = new Date(Date.now() + IDLE_MENIT * 60_000);
  const maks = new Date(Date.now() + MAKS_JAM * 3_600_000);
  await query('INSERT INTO portal_sesi (pasien_id, token_hash, idle_sampai, maks_sampai, ip, user_agent, metode) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    pasienId, sha256(token), formatDateTime(idle), formatDateTime(maks), ip ?? null, String(userAgent ?? '').slice(0, 255), metode,
  ]);
  return { token, pasienId, maks };
}

/**
 * Minta OTP. `kanal` dipilih pasien ('WA' | 'EMAIL'); tanpa kanal → otomatis (WA bila nomor seluler ada,
 * selain itu email) di antara metode yang diaktifkan.
 * @returns {Promise<{ request_id:string, kanal:'WA'|'EMAIL', tujuan:string, pesan:string, kode_debug?:string }>}
 */
export async function mintaOtp({ identitas, tanggal_lahir, kanal: kanalMinta = null }, { ip }) {
  const id = String(identitas).trim();
  const metode = await metodeLogin();
  if (kanalMinta === 'WA' && !metode.wa) throw NONAKTIF('kode WhatsApp');
  if (kanalMinta === 'EMAIL' && !metode.email) throw NONAKTIF('kode email');
  if (!kanalMinta && !metode.wa && !metode.email) throw NONAKTIF('kode (WhatsApp/email)');
  if (!hit(`ip:${ip}`, 10, 15 * 60_000) || !hit(`id:${sha256(id)}`, 5, 15 * 60_000)) {
    throw new AppError(429, 'TOO_MANY_REQUESTS', 'Terlalu banyak permintaan kode. Coba lagi 15 menit lagi.');
  }
  // Jeda kirim ulang per IDENTITAS (berlaku sama untuk identitas terdaftar maupun tidak) —
  // sebelumnya jeda hanya dicek untuk pasien yang ditemukan sehingga respons 429 membocorkan
  // bahwa No. RM/NIK + tanggal lahir tsb terdaftar (enumerasi).
  if (!hit(`jeda:${sha256(`${id}|${tanggal_lahir}`)}`, 1, JEDA_KIRIM_DETIK * 1000)) {
    throw new AppError(429, 'TOO_MANY_REQUESTS', `Tunggu ${JEDA_KIRIM_DETIK} detik sebelum meminta kode baru.`);
  }
  const requestId = crypto.randomBytes(24).toString('base64url');
  const pasien = await cariPasienPortal(id, tanggal_lahir);

  // WhatsApp hanya ke nomor SELULER (telepon rumah tidak bisa menerima WA).
  const hpSeluler = pasien?.no_hp && validSeluler(pasien.no_hp) ? pasien.no_hp : null;
  const kanal = kanalMinta ?? (metode.wa && (hpSeluler || !pasien?.email || !metode.email) ? 'WA' : 'EMAIL');
  const tujuanAsli = kanal === 'WA' ? hpSeluler : (pasien?.email ?? null);
  // Samaran tujuan asli memakai bentuk yang SAMA dengan samaranPalsu ("0812****890" / "ab***@gmail.com"),
  // agar respons tidak membocorkan apakah identitas terdaftar / punya kontak di kanal itu.
  const tujuanTampil = tujuanAsli ? samarkan(kanal === 'WA' ? teleponLokal(tujuanAsli) : tujuanAsli) : samaranPalsu(id, kanal);
  const response = { request_id: requestId, kanal, tujuan: tujuanTampil, pesan: GENERIC };
  if (!pasien || !tujuanAsli) return response; // bentuk respons tetap sama

  // Jeda kirim ulang per pasien (mis. diminta lewat No. RM lalu NIK) — diam-diam tidak mengirim
  // kode baru, bentuk respons tetap sama agar tidak membocorkan keberadaan pasien.
  const last = await queryOne('SELECT created_at FROM portal_otp WHERE pasien_id = ? ORDER BY id DESC LIMIT 1', [pasien.id]);
  if (last && Date.now() - new Date(String(last.created_at).replace(' ', 'T')).getTime() < JEDA_KIRIM_DETIK * 1000) {
    return response;
  }

  const kode = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const expired = new Date(Date.now() + OTP_MENIT * 60_000);
  await query('INSERT INTO portal_otp (request_hash, pasien_id, kode_hash, kanal, expired_at, ip) VALUES (?, ?, ?, ?, ?, ?)', [
    sha256(requestId), pasien.id, hmac(`${requestId}:${kode}`), kanal, formatDateTime(expired), ip ?? null,
  ]);

  // Kirim via template OTP (tanpa syarat persetujuan karena diminta pasien sendiri).
  const t = await queryOne("SELECT * FROM notifikasi_template WHERE pemicu = 'OTP_PORTAL' AND kanal = ? AND aktif = 1 LIMIT 1", [kanal]);
  const rs = await queryOne("SELECT JSON_UNQUOTE(JSON_EXTRACT(nilai, '$.nama')) AS nama FROM pengaturan WHERE kunci = 'rumah_sakit'");
  const vars = { kode, nama: pasien.nama, rs: rs?.nama ?? 'Rumah Sakit' };
  await antrikan({
    templateKode: t?.kode ?? null,
    kanal,
    tujuan: tujuanAsli,
    pasienId: pasien.id,
    subjek: t ? render(t.subjek, vars) : 'Kode masuk portal pasien',
    isi: t ? render(t.isi, vars) : `Kode masuk portal pasien ${vars.rs}: ${kode}. Berlaku ${OTP_MENIT} menit. Jangan berikan kepada siapa pun.`,
    refTipe: 'portal_otp',
    refId: null,
    wajibIzin: false,
  });

  // Mode uji (TIDAK PERNAH di produksi): kode dikembalikan agar tes otomatis bisa berjalan.
  if (!env.isProduction && process.env.PORTAL_OTP_DEBUG === '1') response.kode_debug = kode;
  return response;
}

/** Verifikasi OTP → buat sesi. */
export async function verifikasiOtp({ request_id, kode }, { ip, userAgent }) {
  if (!hit(`v:${ip}`, 20, 15 * 60_000)) throw new AppError(429, 'TOO_MANY_REQUESTS', 'Terlalu banyak percobaan. Coba lagi nanti.');
  const salah = () => Unauthorized('Kode salah atau sudah kedaluwarsa');
  const row = await queryOne('SELECT * FROM portal_otp WHERE request_hash = ?', [sha256(String(request_id))]);
  if (!row || row.used_at || new Date(String(row.expired_at).replace(' ', 'T')) < new Date() || row.percobaan >= OTP_MAKS_COBA) throw salah();
  // Metode dimatikan Super Admin setelah kode dikirim → kode tidak bisa dipakai lagi.
  const cfg = await pengaturanLogin();
  if (row.kanal === 'WA' && !cfg.wa) throw NONAKTIF('kode WhatsApp');
  if (row.kanal === 'EMAIL' && !cfg.email) throw NONAKTIF('kode email');

  const expect = Buffer.from(row.kode_hash, 'hex');
  const got = Buffer.from(hmac(`${request_id}:${String(kode).trim()}`), 'hex');
  if (expect.length !== got.length || !crypto.timingSafeEqual(expect, got)) {
    // Percobaan ke-5 yang salah langsung mematikan kode.
    await query('UPDATE portal_otp SET percobaan = percobaan + 1, used_at = IF(percobaan + 1 >= ?, NOW(), used_at) WHERE id = ?', [OTP_MAKS_COBA, row.id]);
    throw salah();
  }
  // Tandai terpakai secara atomik (cegah dua sesi dari satu kode).
  const used = await query('UPDATE portal_otp SET used_at = NOW() WHERE id = ? AND used_at IS NULL', [row.id]);
  if (!used.affectedRows) throw salah();
  return buatSesi(row.pasien_id, row.kanal === 'EMAIL' ? 'OTP_EMAIL' : 'OTP_WA', { ip, userAgent });
}

// =============================================================================
// PASSWORD (opsional, dibuat pasien setelah masuk dengan kode)
// =============================================================================
const PW_MAKS_GAGAL = 5;
const PW_KUNCI_MENIT = 15;
// Hash bcrypt tiruan → waktu proses sama walau akun/pasien tidak ada (cegah enumerasi lewat waktu respons).
const HASH_TIRUAN = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10);
const PESAN_GAGAL_PW = 'Identitas, tanggal lahir, atau password salah. Lupa password? Masuk dengan kode WhatsApp/email lalu buat password baru.';

/** Masuk dengan password. Salah 5× → akun dikunci 15 menit (pesan tetap umum agar tidak membocorkan akun). */
export async function loginPassword({ identitas, tanggal_lahir, password }, { ip, userAgent }) {
  if (!(await pengaturanLogin()).password) throw NONAKTIF('password');
  const id = String(identitas).trim();
  if (!hit(`pw-ip:${ip}`, 10, 15 * 60_000) || !hit(`pw-id:${sha256(id)}`, 10, 15 * 60_000)) {
    throw new AppError(429, 'TOO_MANY_REQUESTS', 'Terlalu banyak percobaan masuk. Coba lagi 15 menit lagi.');
  }
  const pasien = await cariPasienPortal(id, tanggal_lahir);
  const akun = pasien ? await queryOne('SELECT * FROM portal_akun WHERE pasien_id = ?', [pasien.id]) : null;
  const cocok = await bcrypt.compare(String(password), akun?.password_hash ?? HASH_TIRUAN);
  const terkunci = Boolean(akun?.terkunci_sampai && new Date(String(akun.terkunci_sampai).replace(' ', 'T')) > new Date());
  if (!akun || !cocok || terkunci) {
    if (akun && !terkunci && !cocok) {
      const gagal = Number(akun.gagal_login) + 1;
      await query('UPDATE portal_akun SET gagal_login = ?, terkunci_sampai = ? WHERE pasien_id = ?', [
        gagal >= PW_MAKS_GAGAL ? 0 : gagal,
        gagal >= PW_MAKS_GAGAL ? formatDateTime(new Date(Date.now() + PW_KUNCI_MENIT * 60_000)) : akun.terkunci_sampai ?? null,
        akun.pasien_id,
      ]);
    }
    throw Unauthorized(PESAN_GAGAL_PW);
  }
  await query('UPDATE portal_akun SET gagal_login = 0, terkunci_sampai = NULL, login_terakhir = NOW() WHERE pasien_id = ?', [akun.pasien_id]);
  const sesi = await buatSesi(akun.pasien_id, 'PASSWORD', { ip, userAgent });
  // Password sementara dari RS (reset Super Admin) → portal mengarahkan pasien untuk menggantinya.
  return { ...sesi, wajibGanti: Boolean(akun.wajib_ganti) };
}

/** Aturan password: 8–72 byte, huruf + angka, bukan data pribadi yang mudah ditebak. @returns {string|null} pesan galat */
export function cekPasswordBaru(pw, pasien = {}) {
  const s = String(pw ?? '');
  if (s.length < 8) return 'Password minimal 8 karakter';
  if (Buffer.byteLength(s, 'utf8') > 72) return 'Password maksimal 72 karakter';
  if (!/[A-Za-z]/.test(s) || !/\d/.test(s)) return 'Password harus memuat huruf dan angka';
  const kecil = s.toLowerCase();
  const tgl = String(pasien.tanggal_lahir ?? '').slice(0, 10);
  const pribadi = [pasien.no_rm, pasien.nik, tgl.replace(/-/g, ''), tgl.length === 10 ? `${tgl.slice(8, 10)}${tgl.slice(5, 7)}${tgl.slice(0, 4)}` : null]
    .filter((x) => x && String(x).length >= 6)
    .map((x) => String(x).toLowerCase());
  if (pribadi.some((x) => kecil.includes(x))) return 'Jangan memakai No. RM, NIK, atau tanggal lahir sebagai password';
  if (/^(password|passw0rd|qwerty|abcd|rumahsakit|admin)\d*$/i.test(s) || /^(.)\1+$/.test(s) || /^(0123456789|1234567890|12345678)/.test(s)) return 'Password terlalu mudah ditebak';
  return null;
}

/** Status keamanan akun portal (pemilik sesi). */
export async function infoKeamanan(pasienId, sesiId) {
  const [akun, sesi] = await Promise.all([
    queryOne('SELECT password_diubah_at, login_terakhir, wajib_ganti FROM portal_akun WHERE pasien_id = ?', [pasienId]),
    queryOne('SELECT metode FROM portal_sesi WHERE id = ?', [sesiId]),
  ]);
  return {
    punya_password: Boolean(akun),
    password_diubah_at: akun?.password_diubah_at ?? null,
    wajib_ganti: Boolean(akun?.wajib_ganti),
    metode_sesi: sesi?.metode ?? null,
    metode_login: await metodeLogin(),
  };
}

const galatField = (field, pesan) => new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { [field]: pesan });

/**
 * Buat / ganti password. Bila sudah punya password dan sesi ini masuk DENGAN PASSWORD → wajib password lama.
 * Sesi dari kode WA/email (bukti memegang kontak pasien) boleh membuat password baru tanpa password lama
 * (alur "lupa password"). Sesi lain milik pasien ini dicabut setelah password berubah.
 */
export async function aturPassword(pasienId, sesiId, { password_baru, password_lama }) {
  const pasien = await queryOne('SELECT id, no_rm, nik, tanggal_lahir FROM pasien WHERE id = ?', [pasienId]);
  const pesan = cekPasswordBaru(password_baru, pasien ?? {});
  if (pesan) throw galatField('password_baru', pesan);
  const [akun, sesi] = await Promise.all([
    queryOne('SELECT password_hash, wajib_ganti FROM portal_akun WHERE pasien_id = ?', [pasienId]),
    queryOne('SELECT metode FROM portal_sesi WHERE id = ?', [sesiId]),
  ]);
  // Password sementara dari RS: sesi ini baru saja masuk dengannya → tidak perlu diketik ulang.
  if (akun && sesi?.metode === 'PASSWORD' && !akun.wajib_ganti && !(password_lama && (await bcrypt.compare(String(password_lama), akun.password_hash)))) {
    throw galatField('password_lama', 'Password lama salah');
  }
  if (akun?.wajib_ganti && (await bcrypt.compare(String(password_baru), akun.password_hash))) {
    throw galatField('password_baru', 'Buat password baru yang berbeda dari password sementara dari rumah sakit');
  }
  const hash = await bcrypt.hash(String(password_baru), 12);
  await query(
    `INSERT INTO portal_akun (pasien_id, password_hash, password_diubah_at, wajib_ganti) VALUES (?, ?, NOW(), 0)
     ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), password_diubah_at = NOW(), wajib_ganti = 0, gagal_login = 0, terkunci_sampai = NULL`,
    [pasienId, hash],
  );
  await query('UPDATE portal_sesi SET revoked_at = NOW() WHERE pasien_id = ? AND id <> ? AND revoked_at IS NULL', [pasienId, sesiId]);
  return { ok: true, baru: !akun };
}

/** Hapus password (kembali masuk hanya dengan kode). Sesi PASSWORD wajib konfirmasi password lama. */
export async function hapusPassword(pasienId, sesiId, { password_lama }) {
  const [akun, sesi] = await Promise.all([
    queryOne('SELECT password_hash FROM portal_akun WHERE pasien_id = ?', [pasienId]),
    queryOne('SELECT metode FROM portal_sesi WHERE id = ?', [sesiId]),
  ]);
  if (!akun) return { ok: true };
  if (sesi?.metode === 'PASSWORD' && !(password_lama && (await bcrypt.compare(String(password_lama), akun.password_hash)))) {
    throw galatField('password_lama', 'Password lama salah');
  }
  await query('DELETE FROM portal_akun WHERE pasien_id = ?', [pasienId]);
  return { ok: true };
}

export function cookieOpts(expires) {
  return { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'strict', path: '/api/v1/portal', expires };
}

/**
 * Middleware: wajib sesi portal aktif. Mengisi req.portal = { pasienId, sesiId, pemilikId, akses }.
 *  - pemilikId = pemilik akun yang login;
 *  - pasienId  = data yang sedang dibuka (sendiri, atau pasien lain lewat akses keluarga AKTIF);
 *  - akses     = { id, pasien_id, hak[], hubungan } bila memakai akses keluarga (divalidasi ulang tiap permintaan).
 */
export async function requirePortal(req, _res, next) {
  const token = req.cookies?.[PORTAL_COOKIE];
  if (!token || typeof token !== 'string' || token.length > 100) return next(Unauthorized('Silakan masuk ke portal pasien'));
  const s = await queryOne('SELECT * FROM portal_sesi WHERE token_hash = ?', [sha256(token)]);
  const now = new Date();
  if (!s || s.revoked_at || new Date(String(s.idle_sampai).replace(' ', 'T')) < now || new Date(String(s.maks_sampai).replace(' ', 'T')) < now) {
    return next(Unauthorized('Sesi portal berakhir, silakan masuk kembali'));
  }
  // Perpanjang masa idle (maks 1× per menit agar hemat tulis).
  if (new Date(String(s.idle_sampai).replace(' ', 'T')).getTime() - now.getTime() < (IDLE_MENIT - 1) * 60_000) {
    await query('UPDATE portal_sesi SET idle_sampai = ? WHERE id = ?', [formatDateTime(new Date(Date.now() + IDLE_MENIT * 60_000)), s.id]);
  }
  let akses = null;
  if (s.konteks_akses_id) {
    akses = await aksesBerlaku(s.konteks_akses_id, s.pasien_id);
    if (!akses) {
      // Akses dicabut / kedaluwarsa → sesi kembali ke akun sendiri; permintaan ini ditolak agar tampilan tidak tertukar.
      await query('UPDATE portal_sesi SET konteks_akses_id = NULL WHERE id = ?', [s.id]);
      return next(new AppError(403, 'AKSES_KELUARGA_BERAKHIR', 'Akses keluarga sudah tidak berlaku. Anda kembali ke akun sendiri.'));
    }
  }
  // Hak subjek data (UU PDP — modul pdp-portal) hanya dapat dijalankan pemilik data sendiri, bukan keluarga.
  if (akses && String(req.originalUrl ?? '').startsWith('/api/v1/portal/pdp')) {
    return next(new AppError(403, 'HANYA_PEMILIK', 'Hak atas data pribadi hanya dapat diajukan pasien sendiri. Kembali ke akun Anda.'));
  }
  req.portal = { pasienId: akses ? akses.pasien_id : s.pasien_id, sesiId: s.id, pemilikId: s.pasien_id, akses };
  next();
}

export async function logoutPortal(token) {
  if (token) await query('UPDATE portal_sesi SET revoked_at = NOW() WHERE token_hash = ? AND revoked_at IS NULL', [sha256(String(token))]);
}

// =============================================================================
// SUPER ADMIN: reset password portal pasien (lupa password & tidak bisa menerima kode WA/email)
// =============================================================================
// Huruf/angka yang tidak mudah tertukar saat dibacakan/ditulis (tanpa 0/O, 1/l/I).
const HURUF_SEMENTARA = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
const ANGKA_SEMENTARA = '23456789';

/** Password sementara acak 10 karakter (huruf + angka), mis. "Kp7mR4xQ2t". */
export function buatPasswordSementara() {
  const pilih = (set) => set[crypto.randomInt(0, set.length)];
  const isi = [pilih(HURUF_SEMENTARA), pilih(ANGKA_SEMENTARA)];
  while (isi.length < 10) isi.push(pilih(HURUF_SEMENTARA + ANGKA_SEMENTARA));
  for (let i = isi.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [isi[i], isi[j]] = [isi[j], isi[i]];
  }
  return isi.join('');
}

/** Status akun portal seorang pasien (untuk layar petugas — tanpa hash). */
export async function statusAkunAdmin(pasienId) {
  const [akun, sesi, metode] = await Promise.all([
    queryOne(
      `SELECT a.password_diubah_at, a.wajib_ganti, a.gagal_login, a.terkunci_sampai, a.login_terakhir, a.direset_at,
              pg.nama AS direset_oleh_nama
         FROM portal_akun a LEFT JOIN pengguna pg ON pg.id = a.direset_oleh WHERE a.pasien_id = ?`,
      [pasienId],
    ),
    queryOne('SELECT COUNT(*) AS n, MAX(created_at) AS terakhir FROM portal_sesi WHERE pasien_id = ? AND revoked_at IS NULL AND maks_sampai > NOW() AND idle_sampai > NOW()', [pasienId]),
    pengaturanLogin(),
  ]);
  const terkunci = Boolean(akun?.terkunci_sampai && new Date(String(akun.terkunci_sampai).replace(' ', 'T')) > new Date());
  return {
    punya_password: Boolean(akun),
    password_diubah_at: akun?.password_diubah_at ?? null,
    wajib_ganti: Boolean(akun?.wajib_ganti),
    terkunci,
    terkunci_sampai: terkunci ? akun.terkunci_sampai : null,
    gagal_login: Number(akun?.gagal_login ?? 0),
    login_terakhir: akun?.login_terakhir ?? null,
    direset_at: akun?.direset_at ?? null,
    direset_oleh_nama: akun?.direset_oleh_nama ?? null,
    sesi_aktif: Number(sesi?.n ?? 0),
    metode_password_aktif: metode.password,
  };
}

/**
 * Super Admin mengatur password SEMENTARA pasien: diketik petugas atau dibuat acak oleh sistem.
 * Pasien wajib menggantinya setelah masuk. Semua sesi portal pasien dicabut, kunci salah-password dibuka.
 * @returns {{ password: string|null }} password dikembalikan SEKALI hanya bila dibuat sistem
 */
export async function resetPasswordAdmin(pasienId, { password_baru = null }, userId) {
  const pasien = await queryOne('SELECT id, no_rm, nik, tanggal_lahir FROM pasien WHERE id = ? AND deleted_at IS NULL', [pasienId]);
  if (!pasien) throw new AppError(404, 'NOT_FOUND', 'Pasien tidak ditemukan');
  const dibuatSistem = !password_baru;
  const pw = dibuatSistem ? buatPasswordSementara() : String(password_baru);
  if (!dibuatSistem) {
    const pesan = cekPasswordBaru(pw, pasien);
    if (pesan) throw galatField('password_baru', pesan);
  }
  const hash = await bcrypt.hash(pw, 12);
  await query(
    `INSERT INTO portal_akun (pasien_id, password_hash, password_diubah_at, wajib_ganti, direset_oleh, direset_at) VALUES (?, ?, NOW(), 1, ?, NOW())
     ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), password_diubah_at = NOW(), wajib_ganti = 1,
       direset_oleh = VALUES(direset_oleh), direset_at = NOW(), gagal_login = 0, terkunci_sampai = NULL`,
    [pasienId, hash, userId ?? null],
  );
  await query('UPDATE portal_sesi SET revoked_at = NOW() WHERE pasien_id = ? AND revoked_at IS NULL', [pasienId]);
  return { password: dibuatSistem ? pw : null };
}

/** Super Admin membuka kunci salah-password (tanpa mengubah password). */
export async function bukaKunciAdmin(pasienId) {
  const r = await query('UPDATE portal_akun SET gagal_login = 0, terkunci_sampai = NULL WHERE pasien_id = ?', [pasienId]);
  return { ok: r.affectedRows > 0 };
}

/** Super Admin menghapus password pasien (pasien kembali masuk hanya dengan kode) + cabut semua sesi. */
export async function hapusPasswordAdmin(pasienId) {
  await query('DELETE FROM portal_akun WHERE pasien_id = ?', [pasienId]);
  await query('UPDATE portal_sesi SET revoked_at = NOW() WHERE pasien_id = ? AND revoked_at IS NULL', [pasienId]);
  return { ok: true };
}
