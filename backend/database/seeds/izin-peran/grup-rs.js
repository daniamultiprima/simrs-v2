/**
 * Izin Grup RS / federasi multi-RS (N3-04) untuk peran bawaan — database BARU (seed.js memuat otomatis).
 * Database yang sudah berjalan memperoleh izin yang sama dari migrasi 759_izin_grup_rs.sql.
 * grup_rs.kelola sengaja hanya untuk Super Admin ("*") — kredensial M2M setara kredensial integrasi.
 */
export default {
  MANAJEMEN: ['grup_rs.lihat', 'grup_rs.sso'],
  ADMIN: ['grup_rs.lihat', 'grup_rs.master', 'grup_rs.rujukan'],
  DOKTER: ['grup_rs.rujukan'],
  PENDAFTARAN: ['grup_rs.rujukan'],
  REKAM_MEDIS: ['grup_rs.rujukan'],
};
