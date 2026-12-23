/**
 * MENU PAKET G3:
 *  - Portal MCU Korporat (N3-16): akun perusahaan & pengguna HR, pengajuan peserta dari HR.
 *  - SATUSEHAT RME (N3-17): persetujuan pasien, KYC SATUSEHAT Mobile, log akses riwayat lintas fasyankes.
 *    Panel "Riwayat SATUSEHAT" sendiri ada di ruang kerja RME (tab).
 */
export default [
  { kode: 'mcu-korporat', induk: 'grp.pelayanan', label: 'Portal MCU Korporat', ikon: 'building-2', href: '/mcu/korporat', izin: ['mcu_korporat.lihat', 'mcu_korporat.proses', 'mcu_korporat.kelola'], urutan: 46, kata_kunci: 'mcu korporat perusahaan hr karyawan portal pengajuan peserta' },
  { kode: 'satusehat-rme', induk: 'grp.integrasi-nasional', label: 'SATUSEHAT RME & KYC', ikon: 'badge-check', href: '/satusehat/rme', izin: ['satusehat_rme.persetujuan', 'satusehat_rme.kyc', 'satusehat_rme.log'], urutan: 16, kata_kunci: 'kyc verifikasi profil satusehat mobile riwayat lintas fasyankes persetujuan kode verifikasi' },
];
