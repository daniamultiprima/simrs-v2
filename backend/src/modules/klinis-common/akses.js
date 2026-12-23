/**
 * Helper bersama modul klinis lanjut (konsul, eMAR, BMHP, askep, visite, pathway).
 *
 * Setiap baca/tulis data per kunjungan WAJIB lewat kunjunganAkses() agar:
 *  - kunjungan pasti ada (404 jika tidak),
 *  - untuk TULIS: kunjungan masih aktif / dalam masa tenggang 2×24 jam,
 *  - aturan akses (pembatasan unit, pasien rahasia, log akses RM) diterapkan
 *    terpusat oleh assertAksesKunjungan() (modul keamanan).
 */
import { getKunjungan, assertKunjunganAktif, assertAksesKunjungan, isUnitRestricted } from '../kunjungan/kunjungan.helpers.js';
import { Forbidden, ValidationError } from '../../core/errors.js';
import { queryOne } from '../../db/pool.js';
import { hasPermission } from '../../config/permissions.js';

/**
 * @param {import('express').Request} req
 * @param {number} kunjunganId
 * @param {'BACA'|'TULIS'} [aksi]
 * @param {import('mysql2/promise').PoolConnection} [conn]
 */
export async function kunjunganAkses(req, kunjunganId, aksi = 'BACA', conn) {
  // Parameter kunjungan_id kosong/bukan angka (mis. Number(undefined) = NaN) → 400, bukan galat SQL 500.
  const idNum = Number(kunjunganId);
  if (!Number.isSafeInteger(idNum) || idNum <= 0) throw ValidationError({ kunjungan_id: 'Kunjungan wajib dipilih' });
  kunjunganId = idNum;
  const k = aksi === 'TULIS' ? await assertKunjunganAktif(kunjunganId, conn) : await getKunjungan(kunjunganId, conn);
  await assertAksesKunjungan(req.user, k, { aksi, req });
  return k;
}

/** Nakes pelaku: akun tertaut nakes dipakai otomatis; selain itu wajib memilih. */
export function nakesPelaku(req, fallbackId, label = 'Petugas') {
  const id = req.user.nakesId ?? fallbackId ?? null;
  if (!id) throw ValidationError({ petugas_id: `${label} wajib dipilih (akun Anda belum ditautkan ke data tenaga kesehatan)` });
  return Number(id);
}

/** Apakah superadmin. */
export const isSuperUser = (user) => Array.isArray(user?.izin) && user.izin.includes('*');

/**
 * Daftar per ruangan (worklist eMAR, visite): pengguna yang dibatasi unit
 * (pengguna.unit_ids) hanya boleh membuka ruangan unitnya sendiri.
 */
export function assertUnitDiizinkan(user, unitId) {
  if (isUnitRestricted(user) && !user.unitIds.map(Number).includes(Number(unitId))) {
    throw Object.assign(Forbidden('Ruangan ini bukan unit kerja Anda'), { code: 'BUKAN_UNIT' });
  }
}

// -----------------------------------------------------------------------------
// FARMASI KLINIS LINTAS RUANG RAWAT (PTO & UDD)
// Apoteker klinis melayani semua ruang rawat inap, sementara akunnya biasanya dibatasi ke unit
// farmasi (depo). Izin `farmasi_klinis.semua_ruang` membuka PTO/UDD untuk pasien di ruang rawat
// inap / intensif mana pun — HANYA di modul ini (tidak membuka RJ/IGD/modul lain). Aturan pasien
// rahasia (break-the-glass) & log akses rekam medis tetap berlaku.
// -----------------------------------------------------------------------------
export const IZIN_LINTAS_RUANG = 'farmasi_klinis.semua_ruang';
const JENIS_RUANG_RAWAT = ['RAWAT_INAP', 'ICU'];

/** Boleh lintas ruang rawat? (pengguna dibatasi unit + memiliki izin). */
export const lintasRuangRawat = (user) => isUnitRestricted(user) && hasPermission(user.izin, IZIN_LINTAS_RUANG);

/** Seperti assertUnitDiizinkan, ditambah pengecualian ruang rawat bagi pemilik izin lintas ruang. */
export async function assertRuangFarmasiKlinis(user, unitId, conn) {
  if (!isUnitRestricted(user) || user.unitIds.map(Number).includes(Number(unitId))) return;
  if (lintasRuangRawat(user)) {
    const u = await queryOne('SELECT jenis FROM unit WHERE id = ? AND deleted_at IS NULL', [unitId], conn);
    if (u && JENIS_RUANG_RAWAT.includes(u.jenis)) return;
  }
  throw Object.assign(Forbidden('Ruangan ini bukan unit kerja Anda'), { code: 'BUKAN_UNIT' });
}

/**
 * Seperti kunjunganAkses, tetapi pemilik izin lintas ruang boleh membuka kunjungan RAWAT INAP mana
 * pun (pembatasan unit dilewati; aturan rahasia, masa tulis & log akses tetap).
 */
export async function kunjunganAksesFarmasiKlinis(req, kunjunganId, aksi = 'BACA') {
  if (!lintasRuangRawat(req.user)) return kunjunganAkses(req, kunjunganId, aksi);
  const idNum = Number(kunjunganId);
  if (!Number.isSafeInteger(idNum) || idNum <= 0) throw ValidationError({ kunjungan_id: 'Kunjungan wajib dipilih' });
  const k = aksi === 'TULIS' ? await assertKunjunganAktif(idNum) : await getKunjungan(idNum);
  if (k.jenis !== 'RI') return kunjunganAkses(req, idNum, aksi);
  await assertAksesKunjungan({ ...req.user, unitIds: null }, k, { aksi, req, sumber: `Farmasi klinis lintas ruang: ${req.method} ${req.baseUrl}${req.route?.path ?? ''}` });
  return k;
}
