/**
 * Endpoint autentikasi:
 *   POST /api/v1/auth/login            → login (set cookie)
 *   POST /api/v1/auth/refresh          → perpanjang sesi
 *   POST /api/v1/auth/logout           → keluar
 *   GET  /api/v1/auth/me               → profil & izin pengguna login
 *   POST /api/v1/auth/change-password  → ganti password
 *   POST /api/v1/auth/login/2fa        → langkah ke-2 login (kode TOTP / kode pemulihan)
 *   GET  /api/v1/auth/2fa              → status 2FA saya
 *   POST /api/v1/auth/2fa/mulai | /aktifkan | /nonaktifkan | /kode-pemulihan
 *   GET  /api/v1/auth/sesi             → perangkat yang sedang login dengan akun saya
 *   DELETE /api/v1/auth/sesi/:keluarga → cabut satu perangkat
 *   POST /api/v1/auth/sesi/cabut-lainnya → logout dari semua perangkat lain
 */
import { Router } from 'express';
import { z } from 'zod';
import { zs } from '../../core/standar/skema.js';
import { env } from '../../config/env.js';
import { ok } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { validate } from '../../middlewares/validate.js';
import { loginLimiter } from '../../middlewares/security.js';
import { requireAuth, invalidateUserCache, ACCESS_COOKIE, REFRESH_COOKIE } from '../../middlewares/auth.js';
import { query, queryOne } from '../../db/pool.js';
import { Forbidden, NotFound, ValidationError } from '../../core/errors.js';
import { paramId } from '../../core/http.js';
import { transaction } from '../../db/pool.js';
import { securityLog } from '../../middlewares/request-context.js';
import { getSetting } from '../pengaturan/pengaturan.routes.js';
import { getKebijakan } from './password-policy.js';
import * as mfa from './mfa.service.js';
import { makeUploader, storeFile, streamFile } from '../../core/files.js';
import { assertPasswordPolicy } from './password-policy.js';
import * as service from './auth.service.js';

export const authRouter = Router();

// KEAMANAN: .strict() — field asing ditolak, bukan hanya dibuang.
const loginSchema = z
  .object({
    username: z.string().trim().min(1, 'Username wajib diisi').max(50),
    password: z.string().min(1, 'Password wajib diisi').max(200),
  })
  .strict();

const login2faSchema = z
  .object({
    tantangan: z.string().min(10).max(100),
    kode: z.string().trim().min(6, 'Kode wajib diisi').max(20),
  })
  .strict();

const kodeSchema = z.object({ kode: z.string().trim().min(6, 'Kode wajib diisi').max(20) }).strict();
const passwordKodeSchema = z
  .object({ password: z.string().min(1, 'Password wajib diisi').max(200), kode: z.string().trim().min(6, 'Kode wajib diisi').max(20) })
  .strict();
const passwordSchema = z.object({ password: z.string().min(1, 'Password wajib diisi').max(200) }).strict();

const changePasswordSchema = z
  .object({
    oldPassword: z.string().min(1, 'Password lama wajib diisi'),
    newPassword: z
      .string()
      .min(8, 'Minimal 8 karakter')
      .max(100)
      .regex(/[A-Za-z]/, 'Harus mengandung huruf')
      .regex(/\d/, 'Harus mengandung angka'),
  })
  .refine((d) => d.oldPassword !== d.newPassword, { path: ['newPassword'], message: 'Password baru harus berbeda' });

/** Opsi cookie: httpOnly (tidak bisa dibaca JS), SameSite=Lax (anti CSRF). */
const cookieBase = () => ({ httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax' });

// Diekspor untuk SSO grup RS (modules/grup-rs) — cookie sesi harus identik dengan login biasa.
export function setAuthCookies(res, { accessToken, refreshToken, refreshExpiredAt }) {
  res.cookie(ACCESS_COOKIE, accessToken, { ...cookieBase(), path: '/', maxAge: env.ACCESS_TOKEN_MINUTES * 60_000 });
  // Refresh token hanya dikirim ke endpoint auth → memperkecil risiko bocor.
  res.cookie(REFRESH_COOKIE, refreshToken, { ...cookieBase(), path: '/api/v1/auth', expires: refreshExpiredAt });
  // Cookie penanda (bukan rahasia) agar frontend tahu ada sesi — dipakai proxy Next.js.
  res.cookie('simrs_session', '1', { secure: env.COOKIE_SECURE, sameSite: 'lax', path: '/', expires: refreshExpiredAt });
}

function clearAuthCookies(res) {
  res.clearCookie(ACCESS_COOKIE, { ...cookieBase(), path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...cookieBase(), path: '/api/v1/auth' });
  res.clearCookie('simrs_session', { path: '/' });
}

/** Data pengguna yang aman dikirim ke frontend. */
const publicUser = (u, extra = {}) => ({
  ...extra,
  id: u.id,
  username: u.username,
  nama: u.nama,
  email: u.email,
  nakesId: u.nakesId,
  nakesProfesi: u.nakesProfesi,
  unitIds: u.unitIds,
  atasanId: u.atasanId,
  fotoPath: u.fotoPath,
  peran: u.peran,
  izin: u.izin,
  menu: u.menu,
});

const meta = (req) => ({ ip: req.ip, userAgent: req.get('user-agent') });

/** Status kewajiban 2FA pengguna (untuk diarahkan ke halaman pendaftaran). */
async function info2fa(user) {
  const st = await mfa.status(user.id);
  const { wajib_2fa_level } = await getKebijakan();
  return { mfa_aktif: st.aktif, wajib_2fa: wajib_2fa_level > 0 && user.peran.level >= wajib_2fa_level };
}

authRouter.post('/login', loginLimiter, validate({ body: loginSchema }), async (req, res) => {
  try {
    const result = await service.login(req.body.username, req.body.password, meta(req));
    if (result.perlu2fa) {
      // Password benar, tapi sesi BELUM diberikan sebelum kode 2FA diverifikasi.
      securityLog('LOGIN_PERLU_2FA', req, { username: req.body.username });
      return ok(res, { perlu_2fa: true, tantangan: result.tantangan });
    }
    setAuthCookies(res, result);
    req.user = result.user;
    await audit(req, { aksi: 'LOGIN', entitas: 'pengguna', entitasId: result.user.id });
    return ok(res, publicUser(result.user, await info2fa(result.user)));
  } catch (err) {
    await audit(req, { aksi: 'LOGIN_GAGAL', entitas: 'pengguna', data: { username: req.body.username } });
    securityLog('LOGIN_GAGAL', req, { username: req.body.username, code: err.code });
    throw err;
  }
});

authRouter.post('/login/2fa', loginLimiter, validate({ body: login2faSchema }), async (req, res) => {
  try {
    const result = await service.login2fa(req.body.tantangan, req.body.kode, meta(req));
    setAuthCookies(res, result);
    req.user = result.user;
    await audit(req, { aksi: 'LOGIN', entitas: 'pengguna', entitasId: result.user.id, data: { metode: '2FA' } });
    return ok(res, publicUser(result.user, await info2fa(result.user)));
  } catch (err) {
    await audit(req, { aksi: 'LOGIN_GAGAL', entitas: 'pengguna', data: { tahap: '2FA' } });
    securityLog('LOGIN_2FA_GAGAL', req, { code: err.code });
    throw err;
  }
});

authRouter.post('/refresh', async (req, res) => {
  try {
    const result = await service.refresh(req.cookies?.[REFRESH_COOKIE], meta(req));
    setAuthCookies(res, result);
    return ok(res, publicUser(result.user));
  } catch (err) {
    clearAuthCookies(res);
    throw err;
  }
});

authRouter.post('/logout', async (req, res) => {
  await service.logout(req.cookies?.[REFRESH_COOKIE]);
  clearAuthCookies(res);
  return ok(res, null);
});

authRouter.get('/me', requireAuth, async (req, res) => ok(res, publicUser(req.user, await info2fa(req.user))));

// -----------------------------------------------------------------------------
// VERIFIKASI 2 LANGKAH (TOTP)
// -----------------------------------------------------------------------------
authRouter.get('/2fa', requireAuth, async (req, res) => ok(res, { ...(await mfa.status(req.user.id)), ...(await info2fa(req.user)) }));

authRouter.post('/2fa/mulai', requireAuth, async (req, res) => {
  const app = await getSetting('aplikasi').catch(() => null);
  const rs = await getSetting('rumah_sakit').catch(() => null);
  const penerbit = [app?.nama_aplikasi || 'SIMRS', rs?.nama_singkat].filter(Boolean).join(' ').slice(0, 60);
  const r = await mfa.mulai(req.user, penerbit);
  return ok(res, r);
});

authRouter.post('/2fa/aktifkan', requireAuth, validate({ body: kodeSchema }), async (req, res) => {
  const r = await mfa.aktifkan(req.user.id, req.body.kode);
  await audit(req, { aksi: 'UPDATE', entitas: 'pengguna_2fa', entitasId: req.user.id, data: { aktif: true } });
  securityLog('2FA_DIAKTIFKAN', req);
  // Sesi yang sedang dipakai dibuat ulang dengan tanda mfa → tidak perlu login ulang.
  await service.cabutSemua(req.user.id, { kecualiKeluarga: req.sessionFamily, alasan: 'DICABUT' });
  return ok(res, r);
});

authRouter.post('/2fa/nonaktifkan', requireAuth, validate({ body: passwordKodeSchema }), async (req, res) => {
  // Cek kebijakan DULU — jangan sampai kode pemulihan sekali pakai terbuang lalu ditolak.
  const { wajib_2fa_level } = await getKebijakan();
  if (wajib_2fa_level > 0 && req.user.peran.level >= wajib_2fa_level) throw Forbidden('Kebijakan RS mewajibkan 2FA untuk akun Anda');
  if (!(await service.checkPassword(req.user.id, req.body.password))) throw ValidationError({ password: 'Password salah' });
  const valid = await transaction((conn) => mfa.verifikasiKode(req.user.id, req.body.kode, conn));
  if (!valid) throw ValidationError({ kode: 'Kode salah' });
  await mfa.nonaktifkan(req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'pengguna_2fa', entitasId: req.user.id, data: { aktif: false } });
  securityLog('2FA_DINONAKTIFKAN', req);
  return ok(res, { aktif: false });
});

authRouter.post('/2fa/kode-pemulihan', requireAuth, validate({ body: passwordSchema }), async (req, res) => {
  if (!(await service.checkPassword(req.user.id, req.body.password))) throw ValidationError({ password: 'Password salah' });
  const r = await mfa.buatUlangKodePemulihan(req.user.id);
  await audit(req, { aksi: 'UPDATE', entitas: 'pengguna_2fa', entitasId: req.user.id, data: { kode_pemulihan: 'dibuat ulang' } });
  return ok(res, r);
});

// -----------------------------------------------------------------------------
// SESI / PERANGKAT SAYA
// -----------------------------------------------------------------------------
authRouter.get('/sesi', requireAuth, async (req, res) => {
  const rows = await service.daftarSesi(req.user.id);
  return ok(res, rows.map((r) => ({ ...r, saat_ini: Number(r.keluarga) === req.sessionFamily })));
});

authRouter.delete('/sesi/:keluarga', requireAuth, async (req, res) => {
  const keluarga = paramId(req, 'keluarga');
  const own = await queryOne('SELECT 1 AS ada FROM sesi WHERE keluarga = ? AND pengguna_id = ? LIMIT 1', [keluarga, req.user.id]);
  if (!own) throw NotFound('Sesi');
  await service.cabutKeluarga(keluarga, 'DICABUT');
  await audit(req, { aksi: 'UPDATE', entitas: 'sesi', entitasId: keluarga, data: { dicabut: true } });
  return ok(res, { keluarga });
});

authRouter.post('/sesi/cabut-lainnya', requireAuth, async (req, res) => {
  await service.cabutSemua(req.user.id, { kecualiKeluarga: req.sessionFamily, alasan: 'DICABUT' });
  await audit(req, { aksi: 'UPDATE', entitas: 'sesi', entitasId: req.user.id, data: { cabut: 'semua perangkat lain' } });
  return ok(res, null);
});

authRouter.post('/change-password', requireAuth, validate({ body: changePasswordSchema }), async (req, res) => {
  await assertPasswordPolicy(req.body.newPassword, 'newPassword');
  await service.changePassword(req.user.id, req.body.oldPassword, req.body.newPassword);
  await audit(req, { aksi: 'UPDATE', entitas: 'pengguna', entitasId: req.user.id, data: { field: 'password' } });
  clearAuthCookies(res);
  return ok(res, { message: 'Password berhasil diganti. Silakan login ulang.' });
});

// -----------------------------------------------------------------------------
// PROFIL SENDIRI (halaman /akun) — pengguna mengubah data kontaknya & foto.
// Hak akses (peran/izin) TIDAK bisa diubah dari sini.
// -----------------------------------------------------------------------------
const profilSchema = z.object({
  nama: z.string().trim().min(1, 'Nama wajib diisi').max(150).optional(),
  email: z.preprocess((v) => (v === '' ? null : v), z.email('Email tidak valid').nullable().optional()),
  no_hp: zs.telepon(),
});

authRouter.get('/me/profil', requireAuth, async (req, res) => {
  const row = await queryOne(
    `SELECT u.username, u.nama, u.email, u.no_hp, u.foto_path, u.login_terakhir, u.created_at, r.nama AS peran_nama, r.level,
            a.nama AS atasan_nama, n.nama AS nakes_nama
       FROM pengguna u JOIN peran r ON r.id = u.peran_id
       LEFT JOIN pengguna a ON a.id = u.atasan_id LEFT JOIN nakes n ON n.id = u.nakes_id
      WHERE u.id = ?`,
    [req.user.id],
  );
  // `v` = id lampiran: foto baru (dari perangkat lain) tidak tertahan cache browser.
  const ver = /^lampiran:(\d+)$/.exec(row?.foto_path ?? '')?.[1];
  return ok(res, { ...row, foto_url: row?.foto_path ? `/api/v1/auth/foto/${req.user.id}${ver ? `?v=${ver}` : ''}` : null });
});

authRouter.patch('/me', requireAuth, validate({ body: profilSchema }), async (req, res) => {
  const entries = Object.entries(req.body).filter(([, v]) => v !== undefined);
  if (entries.length) {
    await query(`UPDATE pengguna SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), req.user.id]);
    invalidateUserCache(req.user.id);
    await audit(req, { aksi: 'UPDATE', entitas: 'pengguna', entitasId: req.user.id, data: { profil: req.body } });
  }
  return ok(res, { id: req.user.id });
});

/** Unggah foto profil (JPG/PNG/WEBP ≤ 2 MB). Disimpan sebagai lampiran entitas "pengguna". */
authRouter.post('/me/foto', requireAuth, makeUploader(['image'], 2), async (req, res) => {
  const lamp = await storeFile({ file: req.file, entitas: 'pengguna', entitasId: req.user.id, keterangan: 'foto profil', userId: req.user.id });
  await query('UPDATE pengguna SET foto_path = ? WHERE id = ?', [`lampiran:${lamp.id}`, req.user.id]);
  invalidateUserCache(req.user.id);
  return ok(res, { foto_url: `/api/v1/auth/foto/${req.user.id}?v=${lamp.id}` });
});

authRouter.delete('/me/foto', requireAuth, async (req, res) => {
  await query('UPDATE pengguna SET foto_path = NULL WHERE id = ?', [req.user.id]);
  invalidateUserCache(req.user.id);
  return ok(res, null);
});

/** Foto profil pengguna mana pun (untuk avatar) — cukup login. */
authRouter.get('/foto/:id', requireAuth, async (req, res) => {
  const u = await queryOne('SELECT foto_path FROM pengguna WHERE id = ? AND deleted_at IS NULL', [paramId(req)]);
  const m = /^lampiran:(\d+)$/.exec(u?.foto_path ?? '');
  if (!m) throw NotFound('Foto');
  const row = await queryOne("SELECT * FROM lampiran WHERE id = ? AND entitas = 'pengguna' AND deleted_at IS NULL", [Number(m[1])]);
  if (!row) throw NotFound('Foto');
  streamFile(res, row);
});
