/**
 * Izin bridging TPA (N3-05) untuk peran bawaan — database BARU (seed.js memuat otomatis).
 * Database yang sudah berjalan memperoleh izin yang sama dari migrasi 745_tpa_bridging.sql.
 */
export default {
  PENDAFTARAN: ['tpa.lihat', 'tpa.eligibilitas', 'tpa.ajukan'],
  KASIR: ['tpa.lihat', 'tpa.eligibilitas', 'tpa.ajukan', 'tpa.klaim'],
  MPP: ['tpa.lihat', 'tpa.eligibilitas', 'tpa.ajukan'],
  KEUANGAN: ['tpa.lihat', 'tpa.klaim', 'tpa.kelola'],
  KODER: ['tpa.lihat', 'tpa.klaim'],
  PERAWAT: ['tpa.lihat'],
  KEPALA_UNIT: ['tpa.lihat'],
  MANAJEMEN: ['tpa.lihat'],
  ADMIN: ['tpa.lihat', 'tpa.eligibilitas', 'tpa.ajukan', 'tpa.kelola'],
};
