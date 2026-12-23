/**
 * Izin APLIKASI PETUGAS (PWA) & WORKLIST "PASIEN SAYA" (N2-30, migrasi 718).
 *   pasien_saya.lihat      : worklist pasien aktif saya (DPJP, konsulen, PPJA/penugasan) lintas unit RI/RJ/IGD
 *                            beserta tugas tertunda; menandai/melepas penugasan diri ke pasien.
 *   notifikasi_push.terima : berlangganan notifikasi push di perangkat (nilai kritis, konsul masuk,
 *                            verifikasi CPPT, dokumen TTE, aktivasi RRT). Isi notifikasi tanpa data pasien rinci.
 * Kunci VAPID dikelola Super Admin lewat izin sistem.integrasi (Konsol → Integrasi "WEB_PUSH").
 */
export default {
  pasien_saya: { label: 'Pasien Saya (worklist DPJP / perawat)', grup: 'Pelayanan', aksi: ['lihat'] },
  notifikasi_push: { label: 'Notifikasi Push Perangkat (aplikasi petugas)', grup: 'Umum', aksi: ['terima'] },
};
