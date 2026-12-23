/**
 * Izin N3-12 (verifikasi wajah Dukcapil, pembaca e-KTP / QR IKD) untuk peran bawaan — database BARU.
 * Database yang sudah berjalan: migrasi 746_dukcapil_biometrik_ektp.sql.
 */
export default {
  PENDAFTARAN: ['dukcapil.identitas', 'dukcapil.wajah'],
  ADMIN: ['dukcapil.identitas', 'dukcapil.wajah', 'dukcapil.kelola'],
  REKAM_MEDIS: ['dukcapil.identitas', 'dukcapil.wajah', 'dukcapil.kelola'],
};
