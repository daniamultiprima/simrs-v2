/**
 * Menu klinis kritis (grup Pelayanan): ICU/HCU flowsheet, kinerja IGD, RRT/Code Blue,
 * dan utilisasi kamar operasi. Lihat migrasi 640–643 & docs/ALUR-PASIEN.md.
 */
export default [
  { kode: 'icu', induk: 'grp.pelayanan', label: 'ICU / HCU', ikon: 'activity', href: '/icu', izin: ['icu.lihat'], urutan: 35, kata_kunci: 'icu hcu intensif flowsheet ventilator balans cairan titrasi sofa apache' },
  { kode: 'igd-kinerja', induk: 'grp.pelayanan', label: 'Kinerja IGD', ikon: 'gauge', href: '/igd/kinerja', izin: ['igd.lihat', 'mutu.lihat'], urutan: 21, kata_kunci: 'igd response time waktu tanggap door to doctor los boarding' },
  { kode: 'rrt', induk: 'grp.pelayanan', label: 'RRT / Code Blue', ikon: 'siren', href: '/rrt', izin: ['rrt.lihat', 'rrt.respon'], urutan: 36, kata_kunci: 'rrt code blue tim reaksi cepat news2 resusitasi' },
  { kode: 'ok-utilisasi', induk: 'grp.pelayanan', label: 'Utilisasi Kamar Operasi', ikon: 'chart-column', href: '/kamar-operasi/utilisasi', izin: ['ok.lihat'], urutan: 41, kata_kunci: 'utilisasi ok turnover first case on time pembatalan operasi' },
];
