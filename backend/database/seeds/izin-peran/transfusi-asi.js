/**
 * Izin paket G2 N3-14 (transfusi di samping pasien & ASI perah) untuk peran bawaan — database BARU.
 * Database yang sudah berjalan: migrasi 748_transfusi_bedside_asi.sql (isi sama).
 */
export default {
  PERAWAT: ['transfusi.lihat', 'transfusi.verifikasi', 'asi.lihat', 'asi.catat'],
  DOKTER: ['transfusi.lihat', 'transfusi.verifikasi', 'asi.lihat'],
  LAB: ['transfusi.lihat', 'transfusi.kelola'],
  KEPALA_UNIT: ['transfusi.lihat', 'asi.lihat', 'asi.kelola'],
  KOMITE_MUTU: ['transfusi.lihat'],
  NUTRISIONIS: ['asi.lihat', 'asi.catat'],
  ADMIN: ['transfusi.lihat', 'transfusi.kelola', 'asi.kelola'],
};
