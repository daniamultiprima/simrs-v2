/**
 * Izin PENJAMINAN LANJUTAN (ANALISIS-GAP-2026-NOV N1-09, N2-03 s.d. N2-06):
 *   lihat      — daftar JKN tertunda, kasus KLL/kecelakaan kerja, multi-penjamin, klaim alat bantu
 *   kelola     — catat/ubah JKN tertunda (surat Dinsos, konversi ke JKN), kasus kecelakaan, urutan
 *                penjamin per kunjungan (COB), plafon bawaan COB
 *   alat_bantu — catat klaim alat bantu kesehatan non-INA-CBG & kelola master jenis/plafon
 */
export default {
  penjaminan: { label: 'Penjaminan Lanjutan (JKN tertunda, multi-penjamin, kecelakaan, alat bantu)', grup: 'Keuangan', aksi: ['lihat', 'kelola', 'alat_bantu'] },
};
