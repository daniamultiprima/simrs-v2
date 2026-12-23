/**
 * Izin modul Impor Data Massal (modules/impor).
 *  - lihat  : membuka halaman impor, mengunduh templat, melihat riwayat
 *  - proses : memeriksa, uji coba (dry-run), & menyimpan impor — tetap butuh izin modul
 *             tujuan (mis. pasien.tambah, master.kelola, sdm.kelola, akuntansi.master)
 *
 * Ekspor server (modules/ekspor) memakai izin halaman daftar masing-masing dataset.
 */
export default {
  impor: { label: 'Impor Data Massal (Excel/CSV)', grup: 'Pengaturan', aksi: ['lihat', 'proses'] },
};
