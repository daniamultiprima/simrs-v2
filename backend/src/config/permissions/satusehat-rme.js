/**
 * Izin SATUSEHAT RME (N3-17, migrasi 751).
 *   lihat       : membaca panel "Riwayat SATUSEHAT" (riwayat lintas fasyankes) di RME
 *   persetujuan : mencatat / mencabut persetujuan pasien untuk pembacaan riwayat SATUSEHAT
 *   kyc         : menjalankan Verifikasi Profil (KYC) SATUSEHAT Mobile (URL validasi & kode verifikasi)
 *   log         : melihat log akses riwayat & log KYC
 */
export default {
  satusehat_rme: { label: 'SATUSEHAT RME (riwayat lintas fasyankes & KYC)', grup: 'Integrasi Nasional', aksi: ['lihat', 'persetujuan', 'kyc', 'log'] },
};
