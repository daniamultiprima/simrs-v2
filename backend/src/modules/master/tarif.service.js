/**
 * Pencarian tarif layanan yang berlaku.
 *
 * Aturan: cari tarif khusus kelas pasien lebih dulu; jika tidak ada, pakai
 * tarif umum (kelas_id NULL). Ambil yang `berlaku_mulai` paling baru namun
 * tidak melebihi tanggal layanan.
 */
import { queryOne } from '../../db/pool.js';
import { NotFound } from '../../core/errors.js';

/**
 * @param {number} layananId
 * @param {number|null} kelasId
 * @param {string} [tanggal] YYYY-MM-DD (default hari ini)
 * @returns {Promise<{ layanan_id:number, nama:string, kategori:string, tarif:number }>}
 */
export async function getTarif(layananId, kelasId = null, tanggal = null, conn) {
  const layanan = await queryOne('SELECT id, nama, kategori, aktif FROM layanan WHERE id = ? AND deleted_at IS NULL', [layananId], conn);
  if (!layanan) throw NotFound('Layanan');

  const row = await queryOne(
    `SELECT total FROM tarif_layanan
      WHERE layanan_id = ? AND (kelas_id = ? OR kelas_id IS NULL) AND berlaku_mulai <= COALESCE(?, CURDATE())
      ORDER BY (kelas_id IS NULL) ASC, berlaku_mulai DESC LIMIT 1`,
    [layananId, kelasId, tanggal],
    conn,
  );
  return { layanan_id: layanan.id, nama: layanan.nama, kategori: layanan.kategori, tarif: row ? Number(row.total) : 0 };
}
