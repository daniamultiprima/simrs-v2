/**
 * Izin kas kecil / imprest (migrasi 828) untuk peran bawaan — database BARU. Database berjalan: 828_kas_kecil.sql.
 * kaskecil.kelola = pemegang kas kecil (catat bon pengeluaran, ajukan pengisian kembali, opname kas).
 * Pengisian kembali disetujui pengguna LAIN ber-izin kasbank.kelola.
 */
export default {
  KEUANGAN: ['kaskecil.lihat', 'kaskecil.kelola'],
};
