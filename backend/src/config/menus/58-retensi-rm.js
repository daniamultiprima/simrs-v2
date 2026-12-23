/**
 * Menu Retensi & Pemusnahan RM serta Peminjaman Berkas (grup Rekam Medis & Klaim).
 * Dasar: Permenkes 24/2022 Pasal 39 (RME ≥ 25 tahun sejak kunjungan terakhir).
 */
export default [
  { kode: 'retensi-rm', induk: 'grp.rekam-medis', label: 'Retensi & Pemusnahan RM', ikon: 'archive', href: '/retensi-rm', izin: ['retensi_rm.lihat', 'retensi_rm.kelola'], urutan: 40, kata_kunci: 'retensi pemusnahan inaktif jra arsip berita acara pertelaan' },
  { kode: 'berkas-rm', induk: 'grp.rekam-medis', label: 'Peminjaman Berkas RM', ikon: 'folder-open', href: '/berkas-rm', izin: ['berkas_rm.lihat', 'berkas_rm.kelola'], urutan: 45, kata_kunci: 'tracer pinjam berkas map rekam medis fisik kembali terlambat' },
];
