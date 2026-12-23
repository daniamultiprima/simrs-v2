/**
 * Izin REGISTRI IMPLAN & RECALL ALKES (N2-38, migrasi 722–723).
 *   lihat  : cari implan terpasang per GTIN / lot / seri / produsen / periode → daftar pasien penerima
 *            (untuk penarikan produk / korektif keamanan alkes). Tiap pencarian tercatat di audit.
 *   ekspor : unduh daftar penerima (xlsx/csv) — data pribadi disamarkan tanpa akses.lihat_lengkap.
 * Pencatatan implan pada laporan operasi memakai izin kamar operasi yang ada (ok.lihat / ok.layani).
 */
export default {
  implan: { label: 'Registri Implan & Recall Alkes', grup: 'Mutu & Keselamatan', aksi: ['lihat', 'ekspor'] },
};
