/**
 * Menu: persetujuan berbasis nilai (modules/persetujuan) — kas keluar, bayar utang, PO, diskon kasir di atas batas.
 */
export default [
  {
    kode: 'persetujuan-nilai',
    induk: 'grp.keuangan',
    label: 'Persetujuan Transaksi',
    ikon: 'badge-check',
    href: '/keuangan/persetujuan',
    izin: ['akuntansi.setujui', 'logistik.setujui', 'kasir.diskon_setuju', 'kasbank.kelola', 'hutang.kelola', 'logistik.beli', 'kasir.final'],
    urutan: 13,
    kata_kunci: 'persetujuan approval otorisasi batas nilai kas keluar bayar utang po diskon maker checker',
  },
];
