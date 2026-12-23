/**
 * CEK KODING ICD-10 SATU KUNJUNGAN (akses database → aturan murni di icd.rules.js).
 * Dipakai oleh: RME (tambah/ubah diagnosis → peringatan) dan audit klaim pra-kirim.
 */
import { query, queryOne } from '../../db/pool.js';
import { cekKoding, flagEfektif } from './icd.rules.js';

/**
 * @param {number} kunjunganId
 * @param {Array<{kode:string, tipe?:string}>} [diagnosa] default: diagnosis RME kunjungan tsb.
 * @returns {Promise<Array<{ kode, aturan, severity, pesan }>>}
 */
export async function cekKodingKunjungan(kunjunganId, diagnosa = null, conn) {
  const k = await queryOne(
    `SELECT k.waktu_daftar, p.jenis_kelamin, p.tanggal_lahir FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?`,
    [kunjunganId],
    conn,
  );
  if (!k) return [];
  const dx = diagnosa ?? (await query(`SELECT icd10_kode AS kode, tipe FROM diagnosa WHERE kunjungan_id = ? ORDER BY tipe = 'PRIMER' DESC, id`, [kunjunganId], conn));
  if (!dx.length) return [];
  const rows = await query('SELECT * FROM icd10 WHERE kode IN (?)', [dx.map((d) => d.kode)], conn);
  const byKode = Object.fromEntries(rows.map((r) => [r.kode, r]));
  return cekKoding({
    diagnosa: dx.map((d) => ({ kode: d.kode, tipe: d.tipe, flag: flagEfektif(byKode[d.kode] ?? { kode: d.kode }) })),
    pasien: { jenis_kelamin: k.jenis_kelamin, tanggal_lahir: k.tanggal_lahir }, // dateStrings: 'YYYY-MM-DD'
    tanggal: k.waktu_daftar ? new Date(String(k.waktu_daftar).replace(' ', 'T').slice(0, 19)) : new Date(),
  });
}
