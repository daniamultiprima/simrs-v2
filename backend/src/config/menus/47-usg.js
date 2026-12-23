/**
 * Menu USG terstruktur (migrasi 819) — daftar laporan USG obstetri/ginekologi/abdomen.
 * Pengisian dari RME (tab USG / KIA & KB → Kehamilan & ANC) dan dari worklist radiologi (layanan USG).
 */
export default [
  { kode: 'usg', induk: 'grp.pelayanan', label: 'USG', ikon: 'scan-line', href: '/usg', izin: ['rme.lihat', 'radiologi.lihat', 'radiologi.proses', 'radiologi.validasi'], urutan: 46, kata_kunci: 'usg ultrasonografi obstetri ginekologi abdomen biometri janin tbj hpl rsia kehamilan' },
];
