/**
 * Izin penjaminan lanjutan (N1-09, N2-03 s.d. N2-06) untuk database BARU.
 * Database yang sudah berjalan memperoleh izin yang sama dari migrasi 679.
 */
export default {
  PENDAFTARAN: ['penjaminan.lihat', 'penjaminan.kelola'],
  KASIR: ['penjaminan.lihat'],
  KEUANGAN: ['penjaminan.lihat', 'penjaminan.kelola', 'penjaminan.alat_bantu'],
  KODER: ['penjaminan.lihat', 'penjaminan.kelola', 'penjaminan.alat_bantu'],
  MANAJEMEN: ['penjaminan.lihat'],
};
