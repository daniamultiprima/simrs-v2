/**
 * MONITOR INTEGRASI — log gabungan & analitik panggilan BPJS (VClaim, Antrean, Aplicares, Apotek,
 * E-Klaim) dan SATUSEHAT. Halaman /monitor-integrasi, API /api/v1/monitor-integrasi (baca saja).
 * Tiap pemegang izin hanya melihat layanannya: satusehat.lihat → SATUSEHAT, bpjs.lihat → BPJS,
 * sistem.integrasi → semua.
 */
export default [
  {
    kode: 'monitor-integrasi',
    induk: 'grp.integrasi-nasional',
    label: 'Monitor Integrasi',
    ikon: 'gauge',
    href: '/monitor-integrasi',
    izin: ['satusehat.lihat', 'bpjs.lihat', 'sistem.integrasi'],
    urutan: 5,
    kata_kunci: 'log bridging bpjs vclaim antrean aplicares apotek eklaim satusehat gagal latensi taskid',
  },
];
