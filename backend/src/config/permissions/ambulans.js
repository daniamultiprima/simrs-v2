/**
 * Izin modul Ambulans / transportasi pasien.
 *   lihat     : papan armada, daftar order, laporan
 *   pesan     : membuat permintaan ambulans (unit/IGD/RI)
 *   tugaskan  : dispatch armada & kru, catat perjalanan, selesai (tagihan), batal
 *   kelola    : master armada, kru, tarif
 */
export default {
  ambulans: { label: 'Ambulans & Transportasi Pasien', grup: 'Penunjang', aksi: ['lihat', 'pesan', 'tugaskan', 'kelola'] },
};
