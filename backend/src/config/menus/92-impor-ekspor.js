/**
 * Menu Impor Data & Pusat Ekspor (modules/impor, modules/ekspor).
 */
export default [
  { kode: 'impor-data', induk: 'grp.pengaturan', label: 'Impor Data', ikon: 'file-up', href: '/impor', izin: ['impor.lihat', 'impor.proses'], urutan: 15, kata_kunci: 'import excel csv migrasi templat pasien obat tarif icd pegawai pemasok coa saldo awal' },
  { kode: 'ekspor-data', induk: 'grp.keuangan', label: 'Pusat Ekspor Data', ikon: 'file-down', href: '/ekspor', izin: ['laporan.lihat', 'laporan.ekspor', 'pasien.lihat', 'kasir.lihat', 'farmasi.lihat', 'master.lihat', 'sdm.lihat', 'audit.lihat'], urutan: 35, kata_kunci: 'export excel csv unduh data' },
];
