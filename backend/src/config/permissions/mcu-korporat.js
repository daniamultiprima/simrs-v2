/**
 * Izin Portal MCU Korporat (N3-16, migrasi 750).
 *   lihat       : daftar akun korporat, pengguna HR, pengajuan peserta
 *   proses      : memproses / menolak pengajuan peserta MCU dari HR
 *   persetujuan : mencatat persetujuan (tertulis) karyawan agar HR melihat hasil rinci
 *   kelola      : membuat/mengubah akun korporat & pengguna HR (reset kata sandi, buka kunci)
 */
export default {
  mcu_korporat: { label: 'Portal MCU Korporat', grup: 'Pelayanan', aksi: ['lihat', 'proses', 'persetujuan', 'kelola'] },
};
