/**
 * MENU PENGADAAN & ASET PEMERINTAH (N3-19) — impor pesanan e-Katalog/INAPROC ke PO dan
 * ekspor aset tetap & mutasi untuk SAKTI/SIMAK-BMN (RS pemerintah).
 */
export default [
  { kode: 'logistik-inaproc', induk: 'grp.logistik', label: 'Impor e-Katalog / INAPROC', ikon: 'file-down', href: '/logistik/inaproc', izin: ['pengadaan_pemerintah.inaproc', 'pengadaan_pemerintah.lihat'], urutan: 45, kata_kunci: 'inaproc e-katalog katalog elektronik lkpp e-purchasing paket pesanan po pemerintah' },
  { kode: 'logistik-bmn', induk: 'grp.logistik', label: 'BMN (SAKTI / SIMAK-BMN)', ikon: 'landmark', href: '/logistik/bmn', izin: ['pengadaan_pemerintah.bmn', 'pengadaan_pemerintah.lihat'], urutan: 92, kata_kunci: 'bmn barang milik negara sakti simak nup kode barang aset satker mutasi' },
];
