/**
 * Izin PENGADAAN & ASET PEMERINTAH (N3-19, migrasi 753) — RS pemerintah (BLU/BLUD/satker).
 *  lihat   : melihat riwayat impor INAPROC & data BMN (ringkas)
 *  inaproc : kelola profil pemetaan kolom, pemetaan produk/penyedia, impor pesanan e-Katalog → PO
 *            (proses impor juga WAJIB logistik.beli)
 *  bmn     : kelola data BMN per aset (kode barang, NUP, kondisi, lokasi), mutasi, kode transaksi,
 *            ekspor SAKTI/SIMAK-BMN (membaca aset juga WAJIB aset.lihat / aset.kelola / akuntansi.lihat)
 */
export default {
  pengadaan_pemerintah: { label: 'Pengadaan & Aset Pemerintah (INAPROC, SAKTI/SIMAK-BMN)', grup: 'Logistik & Aset', aksi: ['lihat', 'inaproc', 'bmn'] },
};
