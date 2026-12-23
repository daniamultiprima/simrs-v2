/**
 * SSO GRUP RS (N3-04) — opsional, NONAKTIF bawaan di setiap anggota.
 *
 *  HUB      : pengguna berizin grup_rs.sso meminta token untuk satu anggota → JWT HS256 berumur 60 dtk,
 *             sekali pakai (jti), kunci = HKDF(rahasia kunci HUB milik anggota itu, "simrs-grup-sso") —
 *             token untuk anggota A tidak berlaku di anggota B. Klaim: iss = kode hub, aud = kode anggota,
 *             sub = id pengguna hub, usr, nama, peran (kode peran hub), mfa (sesi hub lolos 2FA).
 *             Browser diarahkan ke <url_web anggota>/login/grup#token=… (fragmen: tidak masuk log server/Referer).
 *  ANGGOTA  : POST /grup-rs/sso/masuk {token} (publik, batas laju) → verifikasi tanda tangan/iss/aud/umur/jti →
 *             pemetaan peran hub → peran LOKAL (grup_sso_pemetaan; anggota yang memutuskan izin; peran
 *             level ≥ 100 / "*" tidak boleh) → akun bayangan lokal per pengguna hub (grup_sso_akun; jejak audit
 *             per orang, password acak tak diketahui siapa pun) → sesi lokal biasa.
 *             2FA dihormati: akun lokal ber-2FA aktif → tantangan TOTP lokal (/auth/login/2fa) kecuali
 *             anggota memilih "percaya 2FA hub" DAN sesi hub lolos 2FA; wajib 2FA (kebijakan lokal per level
 *             peran atau pemetaan) tanpa 2FA → ditolak.
 */
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { AppError, BadRequest, Conflict, Forbidden, NotFound, Unauthorized } from '../../core/errors.js';
import { invalidateUserCache } from '../../middlewares/auth.js';
import { hashPassword, loginTerverifikasi, cabutSemua } from '../auth/auth.service.js';
import * as mfa from '../auth/mfa.service.js';
import { getKebijakan } from '../auth/password-policy.js';
import { bacaKonfigurasi, rahasiaAnggota, wajibPeran } from './konfigurasi.js';
import { kunciAnggota } from './hub.service.js';

export const SSO_TTL_DETIK = 60;
const kunciSso = (secret) => Buffer.from(crypto.hkdfSync('sha256', Buffer.from(String(secret), 'utf8'), Buffer.from('simrs-grup-v1'), Buffer.from('simrs-grup-sso'), 32));

// =============================================================================
// HUB
// =============================================================================
export async function tujuanSso() {
  await wajibPeran('HUB');
  return query("SELECT id, kode, nama, url_web FROM grup_anggota WHERE status = 'AKTIF' AND url_web IS NOT NULL ORDER BY nama");
}

export async function terbitkanToken(user, anggotaId, sessionFamily) {
  const konf = await wajibPeran('HUB');
  const a = await queryOne('SELECT * FROM grup_anggota WHERE id = ?', [anggotaId]);
  if (!a) throw NotFound('Anggota');
  if (a.status !== 'AKTIF') throw Conflict(`Anggota berstatus ${a.status}`);
  if (!a.url_web) throw Conflict('URL web anggota belum diisi');
  const k = kunciAnggota(a);
  if (!k) throw Conflict('Kunci anggota tidak tersedia');
  const sesi = sessionFamily ? await queryOne('SELECT is_2fa FROM sesi WHERE keluarga = ? ORDER BY id DESC LIMIT 1', [sessionFamily]) : null;
  const jti = crypto.randomUUID();
  const token = jwt.sign(
    { usr: user.username, nama: String(user.nama ?? '').slice(0, 150), peran: user.peran.kode, mfa: sesi?.is_2fa ? 1 : 0 },
    kunciSso(k.hub.secret),
    { algorithm: 'HS256', expiresIn: SSO_TTL_DETIK, issuer: konf.kode_rs, audience: a.kode, subject: String(user.id), jwtid: jti },
  );
  return { url: `${a.url_web.replace(/\/+$/, '')}/login/grup#token=${encodeURIComponent(token)}`, jti, kode: a.kode, berlaku_detik: SSO_TTL_DETIK };
}

// =============================================================================
// ANGGOTA — pemetaan
// =============================================================================
export const pemetaanSchema = z
  .object({
    peran_hub: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,40}$/, 'Kode peran hub: huruf besar/angka/_'),
    username_hub: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(50).nullable().optional()),
    peran_id: z.coerce.number().int().positive('Peran lokal wajib dipilih'),
    wajib_2fa: z.boolean().default(false),
    aktif: z.boolean().default(true),
    catatan: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(255).nullable().optional()),
  })
  .strict();

/** KEAMANAN: peran lokal tujuan tidak boleh Super Admin/"*" dan izinnya harus dimiliki aktor (KEAMANAN.md §2.2a). */
async function cekPeranLokal(peranId, user, conn) {
  const p = await queryOne('SELECT id, kode, level, izin FROM peran WHERE id = ?', [peranId], conn);
  if (!p) throw new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { peran_id: 'Peran tidak ditemukan' });
  const izin = Array.isArray(p.izin) ? p.izin : JSON.parse(p.izin ?? '[]');
  if (Number(p.level) >= 100 || izin.includes('*')) throw new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { peran_id: 'Peran Super Admin tidak boleh diberikan lewat SSO grup' });
  if (!user.izin.includes('*')) {
    if (Number(p.level) >= Number(user.peran.level)) throw new AppError(422, 'VALIDATION_ERROR', 'Data yang diisi belum benar', { peran_id: 'Level peran harus di bawah level Anda' });
    const kurang = izin.filter((i) => !user.izin.includes(i));
    if (kurang.length) throw new AppError(422, 'PERAN_MELEBIHI_IZIN', 'Peran ini memuat izin yang tidak Anda miliki', { peran_id: `Izin kurang: ${kurang.slice(0, 5).join(', ')}` });
  }
  return p;
}

export async function daftarPemetaan() {
  return query(
    `SELECT m.*, p.kode AS peran_kode, p.nama AS peran_nama, (SELECT COUNT(*) FROM grup_sso_akun a WHERE a.pemetaan_id = m.id) AS jumlah_akun
       FROM grup_sso_pemetaan m JOIN peran p ON p.id = m.peran_id ORDER BY m.peran_hub, m.username_hub`,
  );
}

async function cekDuplikat(d, id, conn) {
  const dup = await queryOne('SELECT id FROM grup_sso_pemetaan WHERE peran_hub = ? AND username_hub <=> ? AND id <> ?', [d.peran_hub, d.username_hub ?? null, id ?? 0], conn);
  if (dup) throw new AppError(409, 'CONFLICT', 'Pemetaan untuk peran/pengguna hub ini sudah ada', { peran_hub: 'Sudah dipetakan' });
}

export async function simpanPemetaan(id, d, user) {
  await wajibPeran('ANGGOTA');
  return transaction(async (conn) => {
    const lama = id ? await queryOne('SELECT * FROM grup_sso_pemetaan WHERE id = ? FOR UPDATE', [id], conn) : null;
    if (id && !lama) throw NotFound('Pemetaan SSO');
    const v = { ...(lama ?? {}), ...Object.fromEntries(Object.entries(d).filter(([, x]) => x !== undefined)) };
    await cekPeranLokal(v.peran_id, user, conn);
    await cekDuplikat(v, id, conn);
    if (lama) {
      await query('UPDATE grup_sso_pemetaan SET peran_hub = ?, username_hub = ?, peran_id = ?, wajib_2fa = ?, aktif = ?, catatan = ? WHERE id = ?', [v.peran_hub, v.username_hub ?? null, v.peran_id, v.wajib_2fa ? 1 : 0, v.aktif ? 1 : 0, v.catatan ?? null, id], conn);
      // Peran/aktif berubah → sesi akun bayangan dicabut agar hak baru berlaku seketika.
      if (Number(lama.peran_id) !== Number(v.peran_id) || Boolean(lama.aktif) !== Boolean(v.aktif)) return { id, cabutAkun: true };
      return { id, cabutAkun: false };
    }
    const r = await query('INSERT INTO grup_sso_pemetaan (peran_hub, username_hub, peran_id, wajib_2fa, aktif, catatan, dibuat_oleh) VALUES (?, ?, ?, ?, ?, ?, ?)', [v.peran_hub, v.username_hub ?? null, v.peran_id, v.wajib_2fa ? 1 : 0, v.aktif ? 1 : 0, v.catatan ?? null, user.id], conn);
    return { id: r.insertId, cabutAkun: false };
  }).then(async (r) => {
    if (r.cabutAkun) await cabutAkunPemetaan(r.id);
    return r;
  });
}

async function cabutAkunPemetaan(pemetaanId) {
  const akun = await query('SELECT pengguna_id FROM grup_sso_akun WHERE pemetaan_id = ?', [pemetaanId]);
  for (const a of akun) {
    await query('UPDATE pengguna SET token_versi = token_versi + 1 WHERE id = ?', [a.pengguna_id]);
    invalidateUserCache(a.pengguna_id);
    await cabutSemua(a.pengguna_id, { alasan: 'DICABUT' });
  }
  return akun.length;
}

export async function hapusPemetaan(id) {
  await wajibPeran('ANGGOTA');
  const m = await queryOne('SELECT id FROM grup_sso_pemetaan WHERE id = ?', [id]);
  if (!m) throw NotFound('Pemetaan SSO');
  const n = await cabutAkunPemetaan(id);
  await query('DELETE FROM grup_sso_pemetaan WHERE id = ?', [id]);
  return { id, akun_dicabut: n };
}

export async function daftarAkun() {
  return query(
    `SELECT a.pengguna_id, a.hub_kode, a.hub_pengguna_id, a.username_hub, a.terakhir_masuk_at, a.created_at, u.username, u.nama, u.aktif, p.kode AS peran_kode, p.nama AS peran_nama
       FROM grup_sso_akun a JOIN pengguna u ON u.id = a.pengguna_id JOIN peran p ON p.id = u.peran_id ORDER BY a.terakhir_masuk_at DESC`,
  );
}

export async function nonaktifkanAkun(penggunaId) {
  const a = await queryOne('SELECT pengguna_id FROM grup_sso_akun WHERE pengguna_id = ?', [penggunaId]);
  if (!a) throw NotFound('Akun SSO grup');
  await query('UPDATE pengguna SET aktif = 0, token_versi = token_versi + 1 WHERE id = ?', [penggunaId]);
  invalidateUserCache(penggunaId);
  await cabutSemua(penggunaId, { alasan: 'DICABUT' });
  return { pengguna_id: penggunaId, aktif: false };
}

// =============================================================================
// ANGGOTA — masuk
// =============================================================================
/** Username akun bayangan: g.<hub>.<username hub> (≤ 50, unik). */
function usernameBayangan(hubKode, usr, hubUserId) {
  const dasar = `g.${hubKode}.${usr}`.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  return dasar.length <= 50 ? dasar : `g.${hubKode.toLowerCase()}.${hubUserId}`.slice(0, 50);
}

/**
 * Verifikasi token & buat sesi lokal.
 * @returns {Promise<{ perlu2fa: true, tantangan: string } | { user, accessToken, refreshToken, refreshExpiredAt, info }>}
 */
export async function masuk(token, meta) {
  const konf = await bacaKonfigurasi();
  if (konf.peran !== 'ANGGOTA' || konf.status !== 'AKTIF') throw Forbidden('SSO grup tidak tersedia di instalasi ini');
  if (!konf.sso_aktif) throw new AppError(403, 'SSO_NONAKTIF', 'SSO grup belum diaktifkan di RS ini. Silakan login dengan akun RS ini.');
  if (typeof token !== 'string' || token.length > 4000) throw BadRequest('Token tidak valid');
  const kandidat = [rahasiaAnggota(konf)];
  const lama = await queryOne('SELECT rahasia_lama_sampai > NOW() AS berlaku FROM grup_rs_konfigurasi WHERE id = 1');
  if (Number(lama?.berlaku)) kandidat.push(rahasiaAnggota(konf, 'rahasia_lama'));
  let klaim = null;
  for (const r of kandidat.filter(Boolean)) {
    try {
      klaim = jwt.verify(token, kunciSso(r.hub.secret), { algorithms: ['HS256'], issuer: konf.hub_kode, audience: konf.kode_rs, maxAge: `${SSO_TTL_DETIK + 30}s` });
      break;
    } catch {
      klaim = null;
    }
  }
  if (!klaim || typeof klaim.jti !== 'string' || !/^[0-9a-f-]{36}$/.test(klaim.jti) || !/^\d+$/.test(String(klaim.sub)) || typeof klaim.usr !== 'string' || typeof klaim.peran !== 'string') {
    throw Unauthorized('Token SSO tidak valid atau kedaluwarsa');
  }
  try {
    await query('INSERT INTO grup_sso_jti (jti, kedaluwarsa_at) VALUES (?, DATE_ADD(NOW(), INTERVAL 10 MINUTE))', [klaim.jti]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw Unauthorized('Token SSO sudah pernah dipakai');
    throw err;
  }
  const peta =
    (await queryOne('SELECT * FROM grup_sso_pemetaan WHERE aktif = 1 AND peran_hub = ? AND username_hub = ? LIMIT 1', [klaim.peran, klaim.usr])) ??
    (await queryOne('SELECT * FROM grup_sso_pemetaan WHERE aktif = 1 AND peran_hub = ? AND username_hub IS NULL LIMIT 1', [klaim.peran]));
  if (!peta) throw new AppError(403, 'SSO_BELUM_DIPETAKAN', `Peran hub "${klaim.peran}" belum dipetakan ke peran lokal di RS ini. Hubungi admin RS.`);
  const peran = await queryOne('SELECT id, level, izin FROM peran WHERE id = ?', [peta.peran_id]);
  const izinPeran = Array.isArray(peran?.izin) ? peran.izin : JSON.parse(peran?.izin ?? '[]');
  if (!peran || Number(peran.level) >= 100 || izinPeran.includes('*')) throw Forbidden('Pemetaan peran SSO tidak sah');

  const hubUserId = Number(klaim.sub);
  const penggunaId = await transaction(async (conn) => {
    const ada = await queryOne('SELECT a.pengguna_id, u.aktif FROM grup_sso_akun a JOIN pengguna u ON u.id = a.pengguna_id WHERE a.hub_kode = ? AND a.hub_pengguna_id = ? FOR UPDATE', [konf.hub_kode, hubUserId], conn);
    const nama = `${String(klaim.nama || klaim.usr).slice(0, 135)} (Grup)`;
    if (ada) {
      if (!Number(ada.aktif)) throw Forbidden('Akun SSO grup Anda dinonaktifkan di RS ini');
      await query('UPDATE pengguna SET peran_id = ?, nama = ? WHERE id = ?', [peta.peran_id, nama, ada.pengguna_id], conn);
      await query('UPDATE grup_sso_akun SET pemetaan_id = ?, username_hub = ?, terakhir_masuk_at = NOW() WHERE pengguna_id = ?', [peta.id, klaim.usr.slice(0, 50), ada.pengguna_id], conn);
      return ada.pengguna_id;
    }
    let username = usernameBayangan(konf.hub_kode, klaim.usr, hubUserId);
    if (await queryOne('SELECT id FROM pengguna WHERE username = ?', [username], conn)) username = `g.${konf.hub_kode.toLowerCase()}.${hubUserId}.${crypto.randomBytes(3).toString('hex')}`.slice(0, 50);
    // Password acak 256-bit yang tidak pernah diketahui siapa pun → akun hanya bisa dipakai lewat SSO.
    const r = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id, aktif) VALUES (?, ?, ?, ?, 1)', [username, nama, await hashPassword(crypto.randomBytes(32).toString('base64url')), peta.peran_id], conn);
    await query('INSERT INTO grup_sso_akun (pengguna_id, hub_kode, hub_pengguna_id, username_hub, pemetaan_id, terakhir_masuk_at) VALUES (?, ?, ?, ?, ?, NOW())', [r.insertId, konf.hub_kode, hubUserId, klaim.usr.slice(0, 50), peta.id], conn);
    return r.insertId;
  });
  invalidateUserCache(penggunaId);

  // 2FA dihormati.
  const mfaHub = Number(klaim.mfa) === 1 && Boolean(konf.sso_percaya_2fa_hub);
  const lokal2fa = await mfa.isAktif(penggunaId);
  const { wajib_2fa_level } = await getKebijakan();
  const wajib = Boolean(peta.wajib_2fa) || (wajib_2fa_level > 0 && Number(peran.level) >= wajib_2fa_level);
  if (lokal2fa && !mfaHub) return { perlu2fa: true, tantangan: await mfa.buatTantangan(penggunaId, meta), penggunaId, klaim };
  if (wajib && !mfaHub) throw new AppError(403, 'WAJIB_2FA_HUB', 'Akses ini mewajibkan verifikasi 2 langkah. Login di hub grup dengan 2FA, lalu buka kembali RS ini.');
  const sesi = await loginTerverifikasi(penggunaId, meta, { is2fa: mfaHub });
  return { ...sesi, penggunaId, klaim };
}

/** Bersihkan jti kedaluwarsa (pekerja). */
export async function bersihkanJti() {
  const r = await query('DELETE FROM grup_sso_jti WHERE kedaluwarsa_at < NOW() LIMIT 5000');
  return r.affectedRows ?? 0;
}
