/**
 * PENGGUNA & PERAN — dengan HIERARKI ("tangga") pengguna.
 *
 * Tingkatan peran (kolom peran.level):
 *   100 Super Admin  — pemilik sistem: konsol sistem, kredensial, semua akses
 *    80 Admin RS     — master data, pengguna, pengaturan RS
 *    60 Kepala Unit  — kepala instalasi/ruangan/bidang: memantau & menyetujui
 *    40 Staf         — petugas pelayanan / administrasi
 *    20 Terbatas     — akses minimal (mis. magang, tamu auditor)
 *
 * Aturan keamanan (dicek di SERVER):
 *  1. Pengguna hanya bisa mengelola peran & pengguna dengan level LEBIH RENDAH
 *     dari levelnya sendiri (Super Admin boleh semua).
 *  2. Tidak boleh memberikan izin yang ia sendiri tidak punya (anti eskalasi hak) — termasuk
 *     MENETAPKAN PERAN: seluruh izin peran tujuan wajib dimiliki aktor (kecuali Super Admin),
 *     dan reset password akun yang perannya memuat izin di luar milik aktor ditolak
 *     (mencegah "mengambil alih" akun berhak lebih tinggi).
 *  3. Tidak bisa menonaktifkan / menghapus akun sendiri.
 *
 * Setiap pengguna juga bisa diberi penyesuaian di atas perannya (seperti
 * pengaturan menu per user di v1): izin tambahan, izin dicabut, menu disembunyikan.
 *
 *   GET    /pengguna  POST /pengguna  PATCH /pengguna/:id  DELETE /pengguna/:id
 *   POST   /pengguna/:id/reset-password
 *   GET    /peran     GET /peran/izin   GET /peran/menu-katalog
 *   POST   /peran     PATCH /peran/:id  DELETE /peran/:id
 */
import { Router } from 'express';
import { z } from 'zod';
import { zs } from '../../core/standar/skema.js';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, parsePaging, pageMeta, likeParam, paramId } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx, partialUpdate } from '../../core/crud.js';
import { Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requireAuth, requirePermission, invalidateUserCache, invalidateSecurityCache } from '../../middlewares/auth.js';
import { PERMISSIONS, ALL_PERMISSION_CODES } from '../../config/permissions.js';
import { getAllMenus } from '../sistem/menu.service.js';
import { hashPassword } from '../auth/auth.service.js';
import { assertPasswordPolicy } from '../auth/password-policy.js';

export const LEVEL = { SUPERADMIN: 100, ADMIN: 80, KEPALA: 60, STAF: 40, TERBATAS: 20 };

const password = z
  .string()
  .min(8, 'Minimal 8 karakter')
  .max(100)
  .regex(/[A-Za-z]/, 'Harus mengandung huruf')
  .regex(/\d/, 'Harus mengandung angka');

const izinSchema = z
  .array(z.string())
  .refine((arr) => arr.every((c) => c === '*' || ALL_PERMISSION_CODES.includes(c)), 'Ada kode izin yang tidak dikenal');
const menuSchema = z.array(z.string().max(60)).max(500);

const penggunaSchema = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,50}$/, '3–50 karakter: huruf kecil, angka, titik, strip'),
  nama: zx.str(150),
  email: z.preprocess((v) => (v === '' ? null : v), z.email('Email tidak valid').nullable().optional()),
  no_hp: zs.telepon(),
  peran_id: zx.id('Peran wajib dipilih'),
  nakes_id: zx.optId(),
  atasan_id: zx.optId(),
  unit_ids: z.array(z.coerce.number().int().positive()).nullable().optional(),
  izin_tambah: izinSchema.nullable().optional(),
  izin_kurang: izinSchema.nullable().optional(),
  menu_sembunyi: menuSchema.nullable().optional(),
  aktif: zx.bool().default(true),
  password,
});

const peranSchema = z.object({
  kode: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,40}$/, 'Huruf besar, angka, garis bawah'),
  nama: zx.str(100),
  deskripsi: zx.optStr(255),
  level: zx.num(z.number().int().min(1).max(100)).default(LEVEL.STAF),
  izin: izinSchema,
  menu: menuSchema.nullable().optional(),
});

// ---- Helper hierarki -------------------------------------------------------
const isSuper = (user) => user.peran.level >= LEVEL.SUPERADMIN;

/** Pastikan aktor boleh mengelola peran dengan level tertentu. */
function assertLevelManageable(actor, targetLevel, what = 'peran') {
  if (isSuper(actor)) return;
  if (targetLevel >= actor.peran.level) {
    throw Forbidden(`Anda tidak dapat mengelola ${what} dengan tingkat setara atau lebih tinggi dari Anda`);
  }
}

/** Pastikan aktor tidak memberi izin yang tidak ia miliki. */
function assertGrantable(actor, izin) {
  if (!izin?.length || actor.izin.includes('*')) return;
  if (izin.includes('*')) throw Forbidden('Hanya Super Admin yang dapat memberikan akses penuh (*)');
  const missing = izin.filter((c) => !actor.izin.includes(c));
  if (missing.length) throw Forbidden(`Anda tidak dapat memberikan izin yang tidak Anda miliki: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''}`);
}

/** Izin peran yang TIDAK dimiliki aktor (kosong = boleh ditetapkan). */
function izinDiLuarAktor(actor, izinPeran) {
  if (isSuper(actor) || actor.izin.includes('*')) return [];
  const izin = Array.isArray(izinPeran) ? izinPeran : [];
  if (izin.includes('*')) return ['*'];
  return izin.filter((c) => !actor.izin.includes(c));
}

/**
 * KEAMANAN: aktor hanya boleh menetapkan peran yang (1) levelnya di bawah dirinya dan
 * (2) seluruh izinnya juga ia miliki. Super Admin dikecualikan.
 */
function assertPeranDapatDitetapkan(actor, peran, what = 'menetapkan peran') {
  const missing = izinDiLuarAktor(actor, peran.izin);
  if (!missing.length) return;
  const daftar = missing[0] === '*' ? 'akses penuh (*)' : `${missing.slice(0, 5).join(', ')}${missing.length > 5 ? `, … (+${missing.length - 5})` : ''}`;
  throw Object.assign(
    Forbidden(`Anda tidak dapat ${what} "${peran.nama ?? peran.kode}" karena peran itu memuat izin yang tidak Anda miliki: ${daftar}. Minta Super Admin melakukannya, atau minta izin tersebut ditambahkan ke peran Anda.`),
    { code: 'PERAN_MELEBIHI_IZIN', details: { izin_kurang: missing } },
  );
}

async function getPeran(id, conn) {
  const p = await queryOne('SELECT id, kode, nama, level, izin, is_sistem FROM peran WHERE id = ?', [id], conn);
  if (!p) throw NotFound('Peran');
  return p;
}

async function getTargetUser(id) {
  const u = await queryOne(
    'SELECT u.id, u.peran_id, u.nakes_id, u.unit_ids, u.izin_tambah, r.level, r.kode, r.nama, r.izin FROM pengguna u JOIN peran r ON r.id = u.peran_id WHERE u.id = ? AND u.deleted_at IS NULL',
    [id],
  );
  if (!u) throw NotFound('Pengguna');
  return u;
}

/** Putus koneksi realtime akun yang dicabut haknya (impor dinamis: hindari impor melingkar). */
const putuskanRealtime = (penggunaId) => import('../../realtime/socket.js').then((m) => m.putuskanSesi({ penggunaId })).catch(() => {});

const json = (v) => (v === undefined ? undefined : v === null ? null : JSON.stringify(v));

/** Bandingkan daftar id unit (urutan diabaikan; null/[] = semua unit). */
const samaUnit = (a, b) => {
  const x = [...new Set((a ?? []).map(Number))].sort((p, q) => p - q);
  const y = [...new Set((b ?? []).map(Number))].sort((p, q) => p - q);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};
/** Izin di `baru` yang belum ada di `lama` (yang benar-benar DIBERIKAN oleh perubahan ini). */
const izinBaru = (baru, lama) => (baru ?? []).filter((c) => !(Array.isArray(lama) ? lama : []).includes(c));

// =============================================================================
// PENGGUNA
// =============================================================================
export const penggunaRouter = Router();
penggunaRouter.use(requireAuth);

/**
 * Dropdown pengguna (nama + username) dipakai lintas modul: atasan (pengguna), PIC risiko (mutu),
 * akun pegawai (SDM), penandatangan TTE, filter sesi/akses keamanan. Wajib salah satu izin modul itu.
 */
const IZIN_PENGGUNA_OPTIONS = ['pengguna.lihat', 'pengguna.kelola', 'sdm.kelola', 'kasbank.kelola', 'risiko.kelola', 'mutu.kelola', 'tte.kelola', 'tte.unggah', 'keamanan.sesi', 'keamanan.akses_log', 'keamanan.btg_tinjau', 'keamanan.reset_2fa'];
penggunaRouter.get('/options', requirePermission(...IZIN_PENGGUNA_OPTIONS), async (req, res) => {
  const rows = await query(
    `SELECT u.id AS value, CONCAT(u.nama, ' (', u.username, ')') AS label FROM pengguna u
      WHERE u.deleted_at IS NULL AND u.aktif = 1 AND (u.nama LIKE ? OR u.username LIKE ?) ORDER BY u.nama LIMIT 30`,
    [likeParam(String(req.query.q ?? '')), likeParam(String(req.query.q ?? ''))],
  );
  return ok(res, rows);
});

penggunaRouter.use(requirePermission('pengguna.lihat', 'pengguna.kelola'));

const SELECT_PENGGUNA = `
  SELECT u.id, u.username, u.nama, u.email, u.no_hp, u.peran_id, u.nakes_id, u.atasan_id, u.unit_ids,
         u.izin_tambah, u.izin_kurang, u.menu_sembunyi, u.aktif, u.login_terakhir, u.created_at,
         r.nama AS peran_nama, r.level AS peran_level, n.nama AS nakes_nama, a.nama AS atasan_nama
    FROM pengguna u
    JOIN peran r ON r.id = u.peran_id
    LEFT JOIN nakes n ON n.id = u.nakes_id
    LEFT JOIN pengguna a ON a.id = u.atasan_id`;

penggunaRouter.get('/', async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { nama: 'u.nama', username: 'u.username', login: 'u.login_terakhir', level: 'r.level' }, defaultSort: 'u.nama', defaultDir: 'ASC' });
  const where = ['u.deleted_at IS NULL'];
  const params = [];
  if (paging.search) {
    where.push('(u.nama LIKE ? OR u.username LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search));
  }
  const peranId = Number(req.query.peran_id);
  if (req.query.peran_id && Number.isSafeInteger(peranId) && peranId > 0) {
    where.push('u.peran_id = ?');
    params.push(peranId);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const [rows, count] = await Promise.all([
    query(`${SELECT_PENGGUNA} ${whereSql} ${paging.orderSql} LIMIT ? OFFSET ?`, [...params, paging.limit, paging.offset]),
    queryOne(`SELECT COUNT(*) AS total FROM pengguna u JOIN peran r ON r.id = u.peran_id ${whereSql}`, params),
  ]);
  // Tandai baris yang boleh dikelola aktor (untuk menonaktifkan tombol di UI).
  const lvl = req.user.peran.level;
  return ok(res, rows.map((r) => ({ ...r, bisa_dikelola: isSuper(req.user) || r.peran_level < lvl })), pageMeta(paging, count.total));
});

penggunaRouter.post('/', requirePermission('pengguna.kelola'), validate({ body: penggunaSchema }), async (req, res) => {
  const b = req.body;
  const peran = await getPeran(b.peran_id);
  assertLevelManageable(req.user, peran.level, 'pengguna');
  assertPeranDapatDitetapkan(req.user, peran);
  assertGrantable(req.user, b.izin_tambah);
  await assertPasswordPolicy(b.password);
  const sudah = await queryOne('SELECT id, deleted_at FROM pengguna WHERE username = ?', [b.username]);
  // Username akun yang sudah dihapus tetap dicadangkan (jejak audit) — beri tahu agar admin tidak bingung karena akunnya tidak tampil di daftar.
  if (sudah) throw Object.assign(Conflict(sudah.deleted_at ? `Username "${b.username}" pernah dipakai akun yang sudah dihapus — gunakan username lain` : `Username "${b.username}" sudah dipakai`), { details: { username: 'Sudah dipakai' } });

  const r = await query(
    `INSERT INTO pengguna (username, nama, email, no_hp, password_hash, peran_id, nakes_id, atasan_id, unit_ids,
                           izin_tambah, izin_kurang, menu_sembunyi, aktif)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [b.username, b.nama, b.email ?? null, b.no_hp ?? null, await hashPassword(b.password), b.peran_id, b.nakes_id ?? null, b.atasan_id ?? null,
      json(b.unit_ids ?? null), json(b.izin_tambah ?? null), json(b.izin_kurang ?? null), json(b.menu_sembunyi ?? null), b.aktif ? 1 : 0],
  );
  await audit(req, { aksi: 'CREATE', entitas: 'pengguna', entitasId: r.insertId, data: { ...b, password: undefined } });
  return created(res, await queryOne(`${SELECT_PENGGUNA} WHERE u.id = ?`, [r.insertId]));
});

penggunaRouter.patch(
  '/:id',
  requirePermission('pengguna.kelola'),
  validate({ body: partialUpdate(penggunaSchema.omit({ password: true, username: true })) }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    const target = await getTargetUser(id);
    const gantiPeran = b.peran_id !== undefined && Number(b.peran_id) !== Number(target.peran_id);
    if (id === req.user.id) {
      if (b.aktif === false) throw Forbidden('Tidak bisa menonaktifkan akun sendiri');
      if (gantiPeran || b.izin_tambah !== undefined || b.izin_kurang !== undefined) throw Forbidden('Tidak bisa mengubah hak akses akun sendiri');
      // KEAMANAN: pembatasan unit (termasuk penugasan depo farmasi) & tautan tenaga kesehatan
      // juga hak akses — melepas batas unit sendiri / menautkan diri ke dokter lain = eskalasi.
      if (b.unit_ids !== undefined && !samaUnit(b.unit_ids, target.unit_ids)) throw Forbidden('Tidak bisa mengubah pembatasan unit akun sendiri');
      if (b.nakes_id !== undefined && (b.nakes_id ?? null) !== (target.nakes_id ?? null)) throw Forbidden('Tidak bisa mengubah tautan tenaga kesehatan akun sendiri');
    } else {
      assertLevelManageable(req.user, target.level, 'pengguna');
    }
    // Hanya PERUBAHAN peran yang diperiksa: menyimpan ulang peran yang sama (mis. sekadar
    // mengubah nama/email) tidak "menetapkan" peran baru.
    if (gantiPeran) {
      const peranBaru = await getPeran(b.peran_id);
      assertLevelManageable(req.user, peranBaru.level, 'pengguna');
      assertPeranDapatDitetapkan(req.user, peranBaru);
    }
    // Hanya izin tambahan yang BARU diberikan yang wajib dimiliki aktor (yang sudah ada boleh tetap).
    if (b.izin_tambah) assertGrantable(req.user, izinBaru(b.izin_tambah, target.izin_tambah));
    if (b.atasan_id === id) throw Forbidden('Atasan tidak boleh diri sendiri');

    const map = {
      nama: b.nama, email: b.email, no_hp: b.no_hp, peran_id: b.peran_id, nakes_id: b.nakes_id, atasan_id: b.atasan_id,
      unit_ids: json(b.unit_ids), izin_tambah: json(b.izin_tambah), izin_kurang: json(b.izin_kurang), menu_sembunyi: json(b.menu_sembunyi),
      aktif: b.aktif === undefined ? undefined : b.aktif ? 1 : 0,
    };
    const entries = Object.entries(map).filter(([, v]) => v !== undefined);
    if (entries.length) {
      // Perubahan hak akses / status → semua token lama pengguna itu tidak berlaku.
      const berubahHak =
        ['peran_id', 'aktif', 'izin_tambah', 'izin_kurang'].some((k) => b[k] !== undefined) ||
        (b.unit_ids !== undefined && !samaUnit(b.unit_ids, target.unit_ids)) ||
        (b.nakes_id !== undefined && (b.nakes_id ?? null) !== (target.nakes_id ?? null));
      const bump = berubahHak ? ', token_versi = token_versi + 1' : '';
      await query(`UPDATE pengguna SET ${entries.map(([k]) => `${k} = ?`).join(', ')}${bump} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
      invalidateUserCache(id);
      if (b.aktif === false) putuskanRealtime(id);
      await audit(req, { aksi: 'UPDATE', entitas: 'pengguna', entitasId: id, data: b });
    }
    return ok(res, await queryOne(`${SELECT_PENGGUNA} WHERE u.id = ?`, [id]));
  },
);

penggunaRouter.post('/:id/reset-password', requirePermission('pengguna.kelola'), validate({ body: z.object({ password }) }), async (req, res) => {
  const id = paramId(req);
  // Password sendiri diganti lewat Akun → Ganti Password (wajib password lama). Lewat jalur
  // reset, sesi yang dicuri bisa mengambil alih akun tanpa mengetahui password lama.
  if (id === req.user.id) throw Forbidden('Untuk akun sendiri gunakan menu Ganti Password (memerlukan password lama)');
  const target = await getTargetUser(id);
  {
    assertLevelManageable(req.user, target.level, 'pengguna');
    // Reset password = bisa login sebagai akun itu → izinnya (peran + tambahan) wajib dimiliki aktor.
    assertPeranDapatDitetapkan(req.user, { ...target, izin: [...(target.izin ?? []), ...(target.izin_tambah ?? [])] }, 'mereset password akun berperan');
  }
  await assertPasswordPolicy(req.body.password);
  await transaction(async (conn) => {
    await query('UPDATE pengguna SET password_hash = ?, token_versi = token_versi + 1, gagal_login = 0, terkunci_sampai = NULL WHERE id = ?', [await hashPassword(req.body.password), id], conn);
    // revoked_alasan WAJIB diisi: tanpa alasan, refresh token lama yang dipakai lagi dianggap
    // "pencurian" (log keamanan palsu) & cache status sesi tidak tahu sesi sudah dicabut.
    await query(
      "UPDATE sesi SET revoked_at = COALESCE(revoked_at, NOW()), revoked_alasan = 'PASSWORD' WHERE pengguna_id = ? AND (revoked_alasan IS NULL OR revoked_alasan = 'ROTASI')",
      [id],
      conn,
    );
  });
  invalidateUserCache(id);
  invalidateSecurityCache();
  putuskanRealtime(id);
  await audit(req, { aksi: 'UPDATE', entitas: 'pengguna', entitasId: id, data: { field: 'reset_password' } });
  return ok(res, { id });
});

penggunaRouter.delete('/:id', requirePermission('pengguna.kelola'), async (req, res) => {
  const id = paramId(req);
  if (id === req.user.id) throw Forbidden('Tidak bisa menghapus akun sendiri');
  const target = await getTargetUser(id);
  assertLevelManageable(req.user, target.level, 'pengguna');
  await query('UPDATE pengguna SET deleted_at = NOW(), aktif = 0, token_versi = token_versi + 1 WHERE id = ?', [id]);
  invalidateUserCache(id);
  putuskanRealtime(id);
  await audit(req, { aksi: 'DELETE', entitas: 'pengguna', entitasId: id });
  return ok(res, { id });
});

// =============================================================================
// PERAN
// =============================================================================
export const peranRouter = Router();
peranRouter.use(requireAuth);

/** Katalog izin dikelompokkan per grup & modul (untuk matriks di UI). */
peranRouter.get('/izin', (_req, res) =>
  ok(res, Object.entries(PERMISSIONS).map(([modul, v]) => ({ modul, label: v.label, grup: v.grup ?? 'Lainnya', aksi: v.aksi.map((a) => ({ kode: `${modul}.${a}`, aksi: a })) }))),
);

/** Katalog menu (grup → item) untuk memilih menu per peran / per pengguna. */
peranRouter.get('/menu-katalog', requirePermission('pengguna.lihat', 'pengguna.kelola'), async (_req, res) => {
  const rows = (await getAllMenus()).filter((m) => m.aktif);
  const groups = rows.filter((m) => !m.induk_kode && !m.href);
  return ok(res, groups.map((g) => ({ kode: g.kode, label: g.label, items: rows.filter((m) => m.induk_kode === g.kode).map((m) => ({ kode: m.kode, label: m.label, izin: m.izin })) })));
});

peranRouter.get('/', requirePermission('pengguna.lihat', 'pengguna.kelola'), async (req, res) => {
  const rows = await query(
    `SELECT r.*, (SELECT COUNT(*) FROM pengguna u WHERE u.peran_id = r.id AND u.deleted_at IS NULL) AS jumlah_pengguna
       FROM peran r ORDER BY r.level DESC, r.nama`,
  );
  return ok(
    res,
    rows.map((r) => {
      const bisa = isSuper(req.user) || r.level < req.user.peran.level;
      return { ...r, bisa_dikelola: bisa, bisa_ditetapkan: bisa && !izinDiLuarAktor(req.user, r.izin).length };
    }),
  );
});

peranRouter.post('/', requirePermission('pengguna.kelola'), validate({ body: peranSchema }), async (req, res) => {
  const b = req.body;
  assertLevelManageable(req.user, b.level);
  assertGrantable(req.user, b.izin);
  const r = await query('INSERT INTO peran (kode, nama, level, deskripsi, izin, menu) VALUES (?, ?, ?, ?, ?, ?)', [b.kode, b.nama, b.level, b.deskripsi ?? null, JSON.stringify(b.izin), json(b.menu ?? null)]);
  await audit(req, { aksi: 'CREATE', entitas: 'peran', entitasId: r.insertId, data: b });
  return created(res, await queryOne('SELECT * FROM peran WHERE id = ?', [r.insertId]));
});

peranRouter.patch('/:id', requirePermission('pengguna.kelola'), validate({ body: partialUpdate(peranSchema) }), async (req, res) => {
  const id = paramId(req);
  const peran = await getPeran(id);
  if (req.user.peran.id === id && !isSuper(req.user)) throw Forbidden('Tidak bisa mengubah peran Anda sendiri');
  assertLevelManageable(req.user, peran.level);
  const b = req.body;
  if (b.level !== undefined) assertLevelManageable(req.user, b.level);
  // Hanya izin yang BARU ditambahkan ke peran yang wajib dimiliki aktor: mengganti nama /
  // deskripsi / mencabut izin peran yang memuat izin di luar milik aktor tetap boleh.
  if (b.izin) assertGrantable(req.user, izinBaru(b.izin, peran.izin));
  if (peran.is_sistem && b.kode && b.kode !== peran.kode) throw Forbidden('Kode peran bawaan tidak boleh diubah');
  if (peran.kode === 'SUPERADMIN' && (b.level !== undefined && b.level < LEVEL.SUPERADMIN)) throw Forbidden('Level Super Admin tidak boleh diturunkan');

  const map = { kode: b.kode, nama: b.nama, level: b.level, deskripsi: b.deskripsi, izin: json(b.izin), menu: json(b.menu) };
  const entries = Object.entries(map).filter(([, v]) => v !== undefined);
  if (entries.length) {
    await query(`UPDATE peran SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([, v]) => v), id]);
    invalidateUserCache();
    await audit(req, { aksi: 'UPDATE', entitas: 'peran', entitasId: id, data: b });
  }
  return ok(res, await queryOne('SELECT * FROM peran WHERE id = ?', [id]));
});

peranRouter.delete('/:id', requirePermission('pengguna.kelola'), async (req, res) => {
  const id = paramId(req);
  const peran = await getPeran(id);
  assertLevelManageable(req.user, peran.level);
  if (peran.is_sistem) throw Forbidden('Peran bawaan sistem tidak boleh dihapus');
  const used = await queryOne('SELECT COUNT(*) AS n FROM pengguna WHERE peran_id = ? AND deleted_at IS NULL', [id]);
  if (used.n > 0) throw Conflict(`Peran masih dipakai ${used.n} pengguna`);
  // Akun yang SUDAH DIHAPUS (soft delete) masih mereferensikan peran ini (FK) sehingga
  // DELETE gagal 409 "masih dipakai data lain" walau daftar menampilkan 0 pengguna.
  // Akun terhapus tidak bisa login (aktif = 0, token dicabut), jadi pindahkan ke peran
  // bawaan dengan izin paling sedikit; peran asal dicatat di audit.
  const terhapus = await query('SELECT id FROM pengguna WHERE peran_id = ? AND deleted_at IS NOT NULL', [id]);
  await transaction(async (conn) => {
    if (terhapus.length) {
      const pengganti = await queryOne(
        'SELECT id FROM peran WHERE is_sistem = 1 AND id <> ? ORDER BY level ASC, JSON_LENGTH(izin) ASC, id ASC LIMIT 1',
        [id],
        conn,
      );
      if (!pengganti) throw Conflict('Peran masih dipakai akun yang sudah dihapus');
      await query('UPDATE pengguna SET peran_id = ? WHERE peran_id = ? AND deleted_at IS NOT NULL', [pengganti.id, id], conn);
    }
    await query('DELETE FROM peran WHERE id = ?', [id], conn);
  });
  await audit(req, { aksi: 'DELETE', entitas: 'peran', entitasId: id, data: terhapus.length ? { akun_terhapus_dipindah: terhapus.map((u) => u.id) } : undefined });
  return ok(res, { id });
});
