/**
 * Izin modul KEAMANAN & pembatasan akses data klinis.
 */
export default {
  keamanan: {
    label: 'Keamanan & Audit',
    grup: 'Sistem',
    // sesi: lihat & cabut sesi pengguna lain · akses_log: laporan siapa membuka RM
    // btg_tinjau: meninjau akses darurat · integritas: verifikasi rantai audit
    // backup: lihat status cadangan data · reset_2fa: reset 2FA pengguna lain
    aksi: ['sesi', 'akses_log', 'btg_tinjau', 'integritas', 'backup', 'reset_2fa'],
  },
  akses: {
    label: 'Akses Data Pasien',
    grup: 'Sistem',
    // semua_unit: tidak dibatasi unit kerja · rahasia: membuka RM pasien rahasia/VIP
    // tanpa break-the-glass · lihat_lengkap: melihat NIK/HP/alamat tanpa disamarkan
    aksi: ['semua_unit', 'rahasia', 'lihat_lengkap'],
  },
};
