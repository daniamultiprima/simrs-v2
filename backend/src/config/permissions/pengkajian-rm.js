/**
 * Izin modul Pengkajian Rekam Medis (audit sampel RM berkala — STARKES MRMIK 12).
 *   pengkajian_rm.lihat  : daftar putaran, hasil & laporan (tanpa membuka isi RM)
 *   pengkajian_rm.kaji   : membuka rekam medis sampel (tercatat di log akses RM) & mengisi instrumen
 *   pengkajian_rm.kelola : membuat putaran & mengambil sampel, mengambil ulang, menutup, menghapus
 */
export default {
  pengkajian_rm: { label: 'Pengkajian Rekam Medis', grup: 'Rekam Medis', aksi: ['lihat', 'kaji', 'kelola'] },
};
