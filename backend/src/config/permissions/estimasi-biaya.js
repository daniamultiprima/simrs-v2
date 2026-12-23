/**
 * Izin ESTIMASI BIAYA SEBELUM LAYANAN (N2-27, migrasi 715).
 *   lihat : daftar & detail estimasi, cetak lembar estimasi, pembanding estimasi vs biaya berjalan di kasir
 *   buat  : susun/hitung/ubah DRAF, terbitkan, catat persetujuan pasien/wali, tautkan ke kunjungan, revisi
 *   batal : batalkan estimasi (dengan alasan, beraudit)
 */
export default {
  estimasi_biaya: { label: 'Estimasi Biaya', grup: 'Keuangan', aksi: ['lihat', 'buat', 'batal'] },
};
