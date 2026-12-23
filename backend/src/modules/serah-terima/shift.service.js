/**
 * SHIFT DINAS KEPERAWATAN — master shift SDM (sdm_shift) yang dipetakan ke periode Douglas
 * (keperawatan_shift, migrasi 749). Satu shift dinas per periode PAGI/SIANG/MALAM.
 */
import { query, queryOne } from '../../db/pool.js';
import { NotFound, ValidationError } from '../../core/errors.js';
import { JENIS_UNIT_RAWAT } from '../rawat-inap/jenis-unit.js';
import { intervalDinas, shiftBerikutnya, shiftSaatIni } from './sbar.calc.js';

/** Shift dinas aktif, urut pagi → siang → malam. */
export async function daftarShift(conn) {
  return query(
    `SELECT ks.shift_id, ks.periode, s.kode, s.nama, TIME_FORMAT(s.jam_mulai, '%H:%i') AS jam_mulai, TIME_FORMAT(s.jam_selesai, '%H:%i') AS jam_selesai
       FROM keperawatan_shift ks JOIN sdm_shift s ON s.id = ks.shift_id
      WHERE ks.aktif = 1 AND s.aktif = 1 AND s.is_libur = 0 AND s.jam_mulai IS NOT NULL AND s.jam_selesai IS NOT NULL
      ORDER BY FIELD(ks.periode, 'PAGI', 'SIANG', 'MALAM')`,
    [],
    conn,
  );
}

/** Shift dinas yang sedang berjalan (null bila pemetaan kosong / ada celah jam). */
export async function shiftSekarang(sekarang = new Date()) {
  const shifts = await daftarShift();
  const s = shiftSaatIni(shifts, sekarang);
  return { shifts, saat_ini: s };
}

/**
 * Resolusi (tanggal dinas, shift) → interval, periode & shift penerima.
 * @param {{ bolehMendatang?: boolean }} opt  false (bawaan) → shift yang belum dimulai (toleransi 60 menit) ditolak
 */
export async function resolveShift(tanggal, shiftId, { bolehMendatang = false, sekarang = new Date() } = {}) {
  const shifts = await daftarShift();
  const shift = shifts.find((s) => Number(s.shift_id) === Number(shiftId));
  if (!shift) throw ValidationError({ shift_id: 'Shift bukan shift dinas keperawatan yang aktif (atur pemetaan shift terlebih dahulu)' });
  const iv = intervalDinas(tanggal, shift);
  if (!iv) throw ValidationError({ shift_id: 'Jam shift belum diatur di master shift SDM' });
  if (!bolehMendatang && iv.mulai.getTime() > sekarang.getTime() + 60 * 60_000) throw ValidationError({ shift_id: 'Shift ini belum dimulai' });
  const berikut = shiftBerikutnya(shifts, tanggal, shift.shift_id);
  return { shift, shifts, mulai: iv.mulai, selesai: iv.selesai, berikut };
}

/** Unit harus ruang rawat (punya tempat tidur) atau IGD. */
export async function getUnitPelayanan(unitId, { hanyaRawat = false } = {}) {
  const u = await queryOne('SELECT id, kode, nama, jenis FROM unit WHERE id = ? AND deleted_at IS NULL', [unitId]);
  if (!u) throw NotFound('Ruangan');
  const boleh = hanyaRawat ? JENIS_UNIT_RAWAT : [...JENIS_UNIT_RAWAT, 'IGD'];
  if (!boleh.includes(u.jenis)) throw ValidationError({ unit_id: hanyaRawat ? 'Pilih ruang rawat inap / intensif' : 'Pilih ruang rawat inap, intensif, atau IGD' });
  return u;
}
