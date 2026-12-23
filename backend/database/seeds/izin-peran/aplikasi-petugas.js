/**
 * Izin Aplikasi Petugas & "Pasien saya" (N2-30) untuk peran bawaan — database BARU (seed.js memuat otomatis).
 * Database yang sudah berjalan: migrasi 718_aplikasi_petugas_push.sql.
 * DPJP/dokter & perawat (PPJA) memakai worklist lintas unit; Kepala Ruangan & MPP memantau;
 * petugas lab menerima notifikasi (mis. konfirmasi nilai kritis). ADMIN mengikuti aturan izin pelayanan.
 */
export default {
  DOKTER: ['pasien_saya.lihat', 'notifikasi_push.terima'],
  PERAWAT: ['pasien_saya.lihat', 'notifikasi_push.terima'],
  KEPALA_UNIT: ['pasien_saya.lihat', 'notifikasi_push.terima'],
  MPP: ['pasien_saya.lihat', 'notifikasi_push.terima'],
  LAB: ['notifikasi_push.terima'],
  ADMIN: ['pasien_saya.lihat', 'notifikasi_push.terima'],
};
