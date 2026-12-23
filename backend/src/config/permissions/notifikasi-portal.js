/**
 * Izin paket D1 — waktu tunggu & kekosongan obat, notifikasi proaktif, WhatsApp, portal lanjutan
 * (migrasi 710–714):
 *   obat_kosong : lihat (daftar & laporan kekosongan obat) · verifikasi (setujui/tolak penggantian
 *                 biaya obat pasien JKN) · bayar (kasir menyerahkan pengembalian dana)
 *                 — pencatatan kekosongan saat penyiapan memakai izin farmasi.serah.
 *   wa_inbox    : lihat (kotak masuk percakapan WhatsApp) · balas (ambil alih & membalas pasien)
 *   resep_ulang : lihat · validasi (dokter/apoteker menyetujui/menolak permintaan resep ulang portal)
 *   edukasi     : kelola (materi edukasi portal pasien)
 * Waktu tunggu obat (GET /farmasi/waktu-tunggu) memakai izin farmasi.* atau laporan.operasional.
 */
export default {
  obat_kosong: { label: 'Kekosongan Obat & Penggantian Biaya JKN', grup: 'Penunjang', aksi: ['lihat', 'verifikasi', 'bayar'] },
  wa_inbox: { label: 'Kotak Masuk WhatsApp (Chatbot)', grup: 'Pendaftaran', aksi: ['lihat', 'balas'] },
  resep_ulang: { label: 'Resep Ulang dari Portal Pasien', grup: 'Penunjang', aksi: ['lihat', 'validasi'] },
  edukasi: { label: 'Materi Edukasi Portal Pasien', grup: 'Pendaftaran', aksi: ['kelola'] },
};
