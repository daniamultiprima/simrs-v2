/**
 * KUNCI SUMBER DAYA (advisory row lock, tabel kunci_sumber_daya — migrasi 814).
 *
 * Menyerialkan pemesanan sumber daya ber-slot (ruang OK, jadwal dokter operator/anestesi, dsb.)
 * di dalam transaksi: dua permintaan bersamaan untuk kunci yang sama → yang kedua MENUNGGU
 * sampai yang pertama commit/rollback, lalu memeriksa bentrok terhadap data terbaru.
 *
 * Kenapa bukan `SELECT ... FROM unit/nakes ... FOR UPDATE`? Baris master dirujuk banyak FK
 * (kunjungan.dokter_id, tindakan.unit_id, ...) — insert di tabel lain mengambil S-lock pada baris
 * induk, sehingga mengunci baris master menahan pendaftaran yang tidak berhubungan.
 *
 * PENTING (InnoDB REPEATABLE READ): panggil SEBELUM pembacaan biasa (non-locking) pertama di
 * transaksi. Snapshot baca dibuat pada SELECT biasa pertama; bila snapshot sudah terbentuk sebelum
 * kunci didapat, pemeriksaan bentrok berikutnya membaca data basi dan tidak melihat baris yang baru
 * di-commit transaksi pesaing.
 *
 * @param {import('mysql2/promise').PoolConnection} conn  koneksi transaksi
 * @param {string[]} kunci  mis. ['ok-ruang:5', 'ok-nakes:12']
 */
import { query } from '../db/pool.js';

export async function kunciSumberDaya(conn, kunci) {
  // Urutan tetap (terurut) → dua transaksi dengan himpunan kunci beririsan tidak saling deadlock.
  const daftar = [...new Set(kunci.filter(Boolean).map(String))].sort();
  for (const k of daftar) {
    // INSERT .. ON DUPLICATE KEY UPDATE mengambil X-lock baris (baru maupun lama) sampai commit.
    await query('INSERT INTO kunci_sumber_daya (kunci) VALUES (?) ON DUPLICATE KEY UPDATE dipakai_at = NOW()', [k.slice(0, 80)], conn);
  }
}
