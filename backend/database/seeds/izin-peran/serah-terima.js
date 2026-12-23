/**
 * Izin serah terima dinas SBAR & klasifikasi ketergantungan (N3-15) untuk peran bawaan — database BARU
 * (seed.js memuat otomatis). Database yang sudah berjalan: migrasi 749_serah_terima_ketergantungan.sql.
 */
export default {
  PERAWAT: ['serah_terima.lihat', 'serah_terima.tulis', 'serah_terima.terima', 'ketergantungan.lihat', 'ketergantungan.nilai'],
  KEPALA_UNIT: ['serah_terima.lihat', 'serah_terima.tulis', 'serah_terima.terima', 'serah_terima.kelola', 'ketergantungan.lihat', 'ketergantungan.nilai', 'ketergantungan.rekap'],
  DOKTER: ['serah_terima.lihat'],
  MPP: ['serah_terima.lihat'],
  KOMITE_MUTU: ['serah_terima.lihat'],
  MANAJEMEN: ['serah_terima.lihat', 'ketergantungan.lihat', 'ketergantungan.rekap'],
  SDM: ['ketergantungan.lihat', 'ketergantungan.rekap'],
  ADMIN: ['serah_terima.kelola'],
};
