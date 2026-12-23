/**
 * Izin Anjungan SEP Mandiri (N2-29) untuk peran bawaan — database BARU (seed.js memuat otomatis).
 * Database yang sudah berjalan: migrasi 717_apm_sep_mandiri.sql.
 * Petugas pendaftaran memantau transaksi anjungan; Admin RS mendaftarkan perangkat & mengelola token.
 */
export default {
  PENDAFTARAN: ['apm.lihat'],
  MANAJEMEN: ['apm.lihat'],
  ADMIN: ['apm.lihat', 'apm.kelola'],
};
