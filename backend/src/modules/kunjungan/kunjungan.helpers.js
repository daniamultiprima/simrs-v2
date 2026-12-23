/**
 * Helper kunjungan yang dipakai lintas modul (RME, penunjang, farmasi, billing).
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { hasPermission } from '../../config/permissions.js';

/** Ambil kunjungan ringkas + data pasien. Lempar 404 jika tidak ada. */
export async function getKunjungan(id, conn) {
  const k = await queryOne(
    `SELECT k.*, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?`,
    [id],
    conn,
  );
  if (!k) throw NotFound('Kunjungan');
  return k;
}

/**
 * Pastikan kunjungan masih aktif (belum selesai/batal) sebelum menambah data
 * pelayanan. Data RME kunjungan yang sudah selesai masih boleh dilengkapi
 * dalam batas waktu tertentu (default 2×24 jam) untuk kelengkapan resume.
 */
export async function assertKunjunganAktif(id, conn, { graceHours = 48 } = {}) {
  const k = await getKunjungan(id, conn);
  if (k.status === 'BATAL') throw Conflict('Kunjungan sudah dibatalkan');
  if (k.status === 'SELESAI' && k.waktu_selesai) {
    const selesai = new Date(k.waktu_selesai.replace(' ', 'T'));
    if (Date.now() - selesai.getTime() > graceHours * 3_600_000) {
      throw Conflict(`Kunjungan sudah selesai lebih dari ${graceHours} jam dan terkunci`);
    }
  }
  return k;
}

/** Peta status internal → FHIR Encounter.status (untuk integrasi SATUSEHAT). */
export const STATUS_FHIR = {
  TERDAFTAR: 'planned',
  MENUNGGU: 'arrived',
  TRIASE: 'triaged',
  DILAYANI: 'in-progress',
  SELESAI: 'finished',
  BATAL: 'cancelled',
};

/** Transisi status yang diizinkan (mencegah lompatan status yang tidak logis). */
export const STATUS_TRANSITIONS = {
  TERDAFTAR: ['MENUNGGU', 'BATAL'],
  MENUNGGU: ['TRIASE', 'DILAYANI', 'BATAL'],
  TRIASE: ['DILAYANI', 'BATAL'],
  DILAYANI: ['SELESAI'],
  SELESAI: [],
  BATAL: [],
};

export function assertTransition(from, to) {
  if (!STATUS_TRANSITIONS[from]?.includes(to)) {
    throw Conflict(`Status kunjungan tidak bisa diubah dari ${from} ke ${to}`);
  }
}

// =============================================================================
// KONTROL AKSES DATA KLINIS (Permenkes 24/2022: kerahasiaan rekam medis;
// UU 27/2022 PDP: akses sesuai kebutuhan / need-to-know)
// =============================================================================

/** Tabel "konsul" dibuat modul klinis lanjutan — dicek sekali apakah sudah ada. */
let adaTabelKonsul = null;
async function cekTabelKonsul() {
  if (adaTabelKonsul !== null) return adaTabelKonsul;
  const r = await queryOne("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'konsul'");
  adaTabelKonsul = Number(r?.n ?? 0) > 0;
  return adaTabelKonsul;
}

/** Apakah pengguna dibatasi unit kerja? (unit_ids terisi & tanpa izin akses.semua_unit) */
export function isUnitRestricted(user) {
  if (!user || hasPermission(user.izin, 'akses.semua_unit')) return false;
  return Array.isArray(user.unitIds) && user.unitIds.length > 0;
}

/**
 * Pastikan `user` boleh mengakses data klinis kunjungan ini. Lempar 403 bila tidak.
 *
 * 1. Pembatasan unit — pengguna yang `unit_ids`-nya diisi hanya boleh membuka
 *    pasien unitnya, ATAU pasien yang sedang punya pekerjaan untuk unitnya:
 *    order penunjang ke unitnya, resep ke depo-nya, konsul ke unitnya, tindakan
 *    di unitnya, pernah dirawat di ruang unitnya, atau kunjungan asal (IGD→RI).
 * 2. Pasien rahasia (VIP / kasus sensitif) — hanya pemilik izin `akses.rahasia`
 *    atau yang sedang memiliki akses darurat (break-the-glass) aktif.
 *    Kode error 'RAHASIA' → frontend menawarkan dialog break-the-glass.
 * 3. Setiap BACA dicatat di `akses_rm_log` (maks 1x/5 menit per pengguna+kunjungan).
 *
 * @param {object} user  req.user
 * @param {object} kunjungan  hasil getKunjungan() (cukup id, pasien_id, unit_id)
 * @param {{ aksi?: 'BACA'|'TULIS'|'CETAK', req?: import('express').Request, sumber?: string }} [opts]
 */
export async function assertAksesKunjungan(user, kunjungan, opts = {}) {
  if (!user || !kunjungan) throw Forbidden();
  const aksi = opts.aksi ?? 'BACA';
  const restricted = isUnitRestricted(user);
  const units = restricted ? user.unitIds.map(Number) : [0];
  const konsul = restricted && (await cekTabelKonsul());

  // Satu query: status rahasia + hasil pemeriksaan unit + akses darurat aktif.
  const row = await queryOne(
    `SELECT p.is_rahasia,
            ${
              restricted
                ? `(k.unit_id IN (?)
                    OR EXISTS (SELECT 1 FROM kunjungan ka WHERE ka.id = k.kunjungan_asal_id AND ka.unit_id IN (?))
                    OR EXISTS (SELECT 1 FROM order_penunjang o WHERE o.kunjungan_id = k.id AND o.unit_tujuan_id IN (?) AND o.status <> 'BATAL')
                    OR EXISTS (SELECT 1 FROM resep r WHERE r.kunjungan_id = k.id AND r.depo_id IN (?) AND r.status <> 'BATAL')
                    OR EXISTS (SELECT 1 FROM tindakan t WHERE t.kunjungan_id = k.id AND t.unit_id IN (?) AND t.deleted_at IS NULL)
                    OR EXISTS (SELECT 1 FROM kunjungan_bed kb JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id
                                WHERE kb.kunjungan_id = k.id AND km.unit_id IN (?))
                    ${
                      // [klinis-lanjut] konsul ke unit saya ATAU langsung ke saya (dokter tujuan), selama belum dibatalkan.
                      konsul ? "OR EXISTS (SELECT 1 FROM konsul ks WHERE ks.kunjungan_id = k.id AND ks.status <> 'BATAL' AND (ks.ke_unit_id IN (?) OR ks.ke_nakes_id = ?))" : ''
                    })`
                : '1'
            } AS boleh_unit,
            EXISTS (SELECT 1 FROM akses_darurat ad WHERE ad.pengguna_id = ? AND ad.pasien_id = k.pasien_id AND ad.berlaku_sampai > NOW()) AS btg_aktif
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id
      WHERE k.id = ?`,
    [...(restricted ? [...Array(konsul ? 7 : 6).fill(units), ...(konsul ? [Number(user.nakesId ?? 0)] : [])] : []), user.id, kunjungan.id],
  );
  if (!row) throw NotFound('Kunjungan');

  const btg = Boolean(row.btg_aktif);
  if (!row.boleh_unit && !btg) {
    throw Object.assign(Forbidden('Pasien ini bukan pasien unit Anda'), { code: 'BUKAN_UNIT' });
  }
  if (row.is_rahasia && !hasPermission(user.izin, 'akses.rahasia') && !btg) {
    throw Object.assign(Forbidden('Rekam medis pasien ini bersifat rahasia. Gunakan akses darurat (break-the-glass) dengan alasan yang jelas.'), {
      code: 'RAHASIA',
      details: { pasien_id: kunjungan.pasien_id, kunjungan_id: kunjungan.id },
    });
  }
  await catatAksesRm(user, { pasienId: kunjungan.pasien_id, kunjunganId: kunjungan.id, aksi, isBtg: btg && (Boolean(row.is_rahasia) || !row.boleh_unit), req: opts.req, sumber: opts.sumber });
}

/**
 * Pastikan `user` boleh membuka DATA PASIEN (tanpa konteks kunjungan) —
 * dipakai detail pasien & surat. Hanya aturan rahasia (unit tidak relevan).
 */
export async function assertAksesPasien(user, pasienId, opts = {}) {
  const row = await queryOne(
    `SELECT p.is_rahasia,
            EXISTS (SELECT 1 FROM akses_darurat ad WHERE ad.pengguna_id = ? AND ad.pasien_id = p.id AND ad.berlaku_sampai > NOW()) AS btg_aktif
       FROM pasien p WHERE p.id = ?`,
    [user.id, pasienId],
  );
  if (!row) throw NotFound('Pasien');
  if (row.is_rahasia && !hasPermission(user.izin, 'akses.rahasia') && !row.btg_aktif) {
    throw Object.assign(Forbidden('Data pasien ini bersifat rahasia. Gunakan akses darurat (break-the-glass).'), {
      code: 'RAHASIA',
      details: { pasien_id: pasienId },
    });
  }
  await catatAksesRm(user, { pasienId, kunjunganId: null, aksi: opts.aksi ?? 'BACA', isBtg: Boolean(row.btg_aktif && row.is_rahasia), req: opts.req, sumber: opts.sumber });
}

// ---- Log akses (dengan pembatas duplikat 5 menit) --------------------------------
const lastAkses = new Map();

export async function catatAksesRm(user, { pasienId, kunjunganId = null, aksi = 'BACA', isBtg = false, req = null, sumber = null }) {
  const key = `${user.id}:${pasienId}:${kunjunganId ?? '-'}:${aksi}`;
  const now = Date.now();
  if (!isBtg && aksi === 'BACA' && now - (lastAkses.get(key) ?? 0) < 5 * 60_000) return;
  lastAkses.set(key, now);
  if (lastAkses.size > 50_000) lastAkses.clear();
  try {
    await query(
      'INSERT INTO akses_rm_log (pengguna_id, pasien_id, kunjungan_id, aksi, sumber, is_btg, ip) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [user.id, pasienId, kunjunganId, aksi, (sumber ?? (req ? `${req.method} ${req.baseUrl}${req.route?.path ?? ''}` : null))?.slice(0, 80) ?? null, isBtg ? 1 : 0, req?.ip ?? null],
    );
  } catch (err) {
    console.error('[akses_rm_log] gagal:', err.message);
  }
}

/**
 * Middleware Express: periksa akses untuk route dengan parameter kunjungan.
 *   router.get('/kunjungan/:kid', guardKunjungan('kid'), handler)
 * `resolve` opsional: fungsi (req) → id kunjungan (mis. dari id order/resep).
 */
export function guardKunjungan(param = 'kid', { resolve, aksi } = {}) {
  return async (req, _res, next) => {
    const id = resolve ? await resolve(req) : Number(req.params[param]);
    if (!id || !Number.isSafeInteger(Number(id))) return next(); // biarkan handler yang melempar 404/400
    const k = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [Number(id)]);
    if (!k) return next();
    await assertAksesKunjungan(req.user, k, { aksi: aksi ?? (req.method === 'GET' ? 'BACA' : 'TULIS'), req });
    next();
  };
}

/**
 * Handler `router.param()` — periksa akses untuk SEMUA route yang memakai
 * parameter tertentu dalam satu router, sehingga tidak ada route yang terlewat.
 *
 *   router.param('kid', paramKunjungan());                        // :kid = id kunjungan
 *   router.param('id', paramDariTabel('consent', { pasienCol: 'pasien_id' }));
 *
 * `table`/kolom berasal dari kode program (bukan input pengguna).
 */
export function paramKunjungan() {
  return async (req, _res, next, value) => {
    try {
      const k = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [Number(value)]);
      if (k) await assertAksesKunjungan(req.user, k, { aksi: req.method === 'GET' ? 'BACA' : 'TULIS', req });
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function paramDariTabel(table, { idCol = 'id', kunjunganCol = 'kunjungan_id', pasienCol = null, hanyaJikaPath } = {}) {
  if (!/^[a-z_]+$/.test(table)) throw new Error('nama tabel tidak valid');
  return async (req, _res, next, value) => {
    try {
      // Untuk router yang memakai :id di beberapa jenis data, batasi ke path tertentu.
      if (hanyaJikaPath && !hanyaJikaPath.test(req.path)) return next();
      const cols = [kunjunganCol, pasienCol].filter(Boolean).join(', ');
      const row = await queryOne(`SELECT ${cols} FROM ${table} WHERE ${idCol} = ?`, [Number(value)]);
      if (row?.[kunjunganCol]) {
        const k = await queryOne('SELECT id, pasien_id, unit_id FROM kunjungan WHERE id = ?', [row[kunjunganCol]]);
        if (k) await assertAksesKunjungan(req.user, k, { aksi: req.method === 'GET' ? 'BACA' : 'TULIS', req });
      } else if (pasienCol && row?.[pasienCol]) {
        await assertAksesPasien(req.user, row[pasienCol], { req, sumber: table });
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}
