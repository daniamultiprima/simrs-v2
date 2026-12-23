/**
 * Izin paket B2 — registri KJSU (N1-13) untuk database BARU.
 * Database yang sudah berjalan memperoleh izin yang sama dari migrasi 688 & 689.
 */
export default {
  ADMIN: ['registri.lihat', 'registri.tulis', 'registri.verifikasi', 'registri.ekspor'],
  REKAM_MEDIS: ['registri.lihat', 'registri.tulis', 'registri.ekspor'],
  KODER: ['registri.lihat', 'registri.tulis'],
  DOKTER: ['registri.lihat', 'registri.verifikasi'],
  MANAJEMEN: ['registri.lihat', 'registri.ekspor'],
  KOMITE_MUTU: ['registri.lihat'],
};
