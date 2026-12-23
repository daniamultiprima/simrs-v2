/**
 * Izin modul Bank Darah Rumah Sakit (BDRS) — Permenkes 91/2015.
 *   lihat  : melihat permintaan, stok & laporan stok
 *   minta  : membuat permintaan darah & memantau transfusi di ruangan (dokter/perawat)
 *   proses : periksa golongan, uji silang serasi, serah & terima kembali kantong (petugas BDRS)
 *   kelola : master komponen, penerimaan kantong dari UTD, pemusnahan / pengembalian
 */
export default {
  darah: { label: 'Bank Darah (BDRS)', grup: 'Penunjang', aksi: ['lihat', 'minta', 'proses', 'kelola'] },
};
