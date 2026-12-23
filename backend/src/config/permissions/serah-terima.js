/**
 * Izin SERAH TERIMA DINAS (SBAR) & KLASIFIKASI KETERGANTUNGAN PASIEN (N3-15, migrasi 749).
 *   serah_terima.lihat   : melihat daftar & lembar serah terima ruang
 *   serah_terima.tulis   : menyusun draf SBAR, menyerahkan, menarik kembali, menulis adendum
 *   serah_terima.terima  : menerima serah terima (autentikasi ulang akun penerima) / mengembalikan ke draf
 *   serah_terima.kelola  : pemetaan shift dinas keperawatan (pagi/siang/malam) ke master shift SDM
 *   ketergantungan.lihat : melihat klasifikasi ketergantungan pasien per ruang/shift
 *   ketergantungan.nilai : menilai kriteria ketergantungan (Douglas/Orem) per pasien per shift
 *   ketergantungan.rekap : rekap kebutuhan perawat (Douglas) dibanding jadwal dinas SDM, tren & ekspor
 */
export default {
  serah_terima: { label: 'Serah Terima Dinas (SBAR)', grup: 'Pelayanan', aksi: ['lihat', 'tulis', 'terima', 'kelola'] },
  ketergantungan: { label: 'Klasifikasi Ketergantungan Pasien', grup: 'Pelayanan', aksi: ['lihat', 'nilai', 'rekap'] },
};
