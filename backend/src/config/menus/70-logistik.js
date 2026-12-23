/**
 * MENU LOGISTIK & ASET — pengadaan umum (bukan PBJ pemerintah), gudang,
 * permintaan barang unit, serta inventaris & pemeliharaan alat.
 */
export default [
  { kode: 'grp.logistik', label: 'Logistik & Aset', urutan: 70 },
  { kode: 'logistik', induk: 'grp.logistik', label: 'Ringkasan Logistik', ikon: 'truck', href: '/logistik', izin: ['logistik.lihat'], urutan: 10 },
  { kode: 'logistik-persetujuan', induk: 'grp.logistik', label: 'Persetujuan', ikon: 'inbox', href: '/logistik/persetujuan', izin: ['logistik.setujui', 'logistik.minta'], urutan: 15, kata_kunci: 'approval setujui tolak' },
  { kode: 'logistik-permintaan-unit', induk: 'grp.logistik', label: 'Permintaan Barang Unit', ikon: 'clipboard-list', href: '/logistik/permintaan-unit', izin: ['logistik.minta', 'logistik.gudang', 'logistik.lihat'], urutan: 20, kata_kunci: 'amprahan permintaan unit distribusi ruangan' },
  { kode: 'logistik-pr', induk: 'grp.logistik', label: 'Permintaan Pembelian', ikon: 'file-plus-2', href: '/logistik/pr', izin: ['logistik.minta', 'logistik.lihat'], urutan: 30, kata_kunci: 'pr purchase request' },
  { kode: 'logistik-po', induk: 'grp.logistik', label: 'Pesanan Pembelian (PO)', ikon: 'shopping-cart', href: '/logistik/po', izin: ['logistik.beli', 'logistik.lihat'], urutan: 40, kata_kunci: 'po pesanan pembelian' },
  { kode: 'logistik-penerimaan', induk: 'grp.logistik', label: 'Penerimaan Barang', ikon: 'package-check', href: '/logistik/penerimaan', izin: ['logistik.terima', 'logistik.lihat'], urutan: 50, kata_kunci: 'grn faktur barang datang' },
  { kode: 'logistik-retur', induk: 'grp.logistik', label: 'Retur Pemasok', ikon: 'undo-2', href: '/logistik/retur', izin: ['logistik.terima', 'logistik.lihat'], urutan: 55 },
  { kode: 'logistik-gudang', induk: 'grp.logistik', label: 'Gudang & Stok', ikon: 'warehouse', href: '/logistik/gudang', izin: ['logistik.gudang', 'logistik.lihat'], urutan: 60, kata_kunci: 'kartu stok opname pemakaian bhp' },
  { kode: 'logistik-opname', induk: 'grp.logistik', label: 'Stock Opname', ikon: 'clipboard-check', href: '/logistik/opname', izin: ['farmasi.stok', 'farmasi.lihat', 'logistik.gudang', 'logistik.lihat', 'persediaan.setujui'], urutan: 62, kata_kunci: 'opname hitung fisik selisih stok berita acara depo gudang' },
  { kode: 'logistik-pemusnahan', induk: 'grp.logistik', label: 'Pemusnahan Persediaan', ikon: 'archive', href: '/logistik/pemusnahan', izin: ['farmasi.stok', 'farmasi.lihat', 'logistik.gudang', 'logistik.lihat', 'persediaan.setujui'], urutan: 64, kata_kunci: 'pemusnahan kedaluwarsa expired rusak recall berita acara narkotika psikotropika' },
  { kode: 'logistik-perencanaan', induk: 'grp.logistik', label: 'Perencanaan Kebutuhan', ikon: 'calculator', href: '/logistik/perencanaan', izin: ['logistik.lihat'], urutan: 70, kata_kunci: 'abc ven reorder rop' },
  { kode: 'logistik-pemasok', induk: 'grp.logistik', label: 'Pemasok & Barang Umum', ikon: 'building-2', href: '/logistik/pemasok', izin: ['logistik.pemasok', 'logistik.lihat'], urutan: 80, kata_kunci: 'supplier pbf vendor' },
  { kode: 'alat', induk: 'grp.logistik', label: 'Inventaris & Kalibrasi Alat', ikon: 'monitor-cog', href: '/alat', izin: ['alat.lihat', 'alat.kelola'], urutan: 90, kata_kunci: 'aset alat kesehatan kalibrasi pemeliharaan' },
  { kode: 'alat-perbaikan', induk: 'grp.logistik', label: 'Perbaikan Alat', ikon: 'wrench', href: '/alat/perbaikan', izin: ['alat.lihat', 'alat.kelola'], urutan: 95, kata_kunci: 'work order kerusakan teknisi ipsrs' },
];
