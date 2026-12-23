/** Menu paket F2: anggaran/RKAP/RBA, laporan basis SAP (BLU/BLUD) & SP3B, biaya per pasien. */
export default [
  { kode: 'akuntansi-anggaran', induk: 'grp.akuntansi', label: 'Anggaran & Realisasi', ikon: 'piggy-bank', href: '/akuntansi/anggaran', izin: ['anggaran.lihat', 'anggaran.susun', 'anggaran.verifikasi', 'anggaran.setujui'], urutan: 82, kata_kunci: 'anggaran rkap rba serapan realisasi pusat biaya pergeseran revisi ambang batas' },
  { kode: 'akuntansi-blu', induk: 'grp.akuntansi', label: 'Laporan SAP (BLU/BLUD)', ikon: 'landmark', href: '/akuntansi/blu', izin: ['blu.lihat', 'blu.kelola', 'blu.sp3b'], urutan: 83, kata_kunci: 'blu blud sap lra lo lpe sal neraca lak calk sp3b sp2b sipd sakti pemetaan bas' },
  { kode: 'akuntansi-costing', induk: 'grp.akuntansi', label: 'Biaya per Pasien', ikon: 'calculator', href: '/akuntansi/costing', izin: ['costing.lihat', 'costing.rinci'], urutan: 86, kata_kunci: 'costing biaya riil kasus episode ina-cbg idrg margin dpjp penjamin rcc' },
];
