/**
 * MENU INTEGRASI NASIONAL — SATUSEHAT, SIRANAP, rujukan berbasis kompetensi,
 * pelaporan RL (SIRS). Dasar: Permenkes 24/2022, Permenkes 6/2026 Ps. 74,
 * Permenkes 16/2024.
 */
export default [
  { kode: 'grp.integrasi-nasional', label: 'Integrasi Nasional', urutan: 57 },
  { kode: 'satusehat', induk: 'grp.integrasi-nasional', label: 'SATUSEHAT', ikon: 'cloud-upload', href: '/satusehat', izin: ['satusehat.lihat'], urutan: 10, kata_kunci: 'fhir kemenkes rekam medis kirim ihs kfa loinc' },
  { kode: 'rujukan', induk: 'grp.integrasi-nasional', label: 'Rujukan', ikon: 'send', href: '/rujukan', izin: ['rujukan.lihat'], urutan: 20, kata_kunci: 'rujuk balik rujukan keluar masuk kompetensi' },
  { kode: 'kompetensi-rs', induk: 'grp.integrasi-nasional', label: 'Kompetensi Layanan RS', ikon: 'award', href: '/rujukan/kompetensi', izin: ['rujukan.lihat', 'master.lihat'], urutan: 30, kata_kunci: 'dasar madya utama paripurna klasifikasi' },
  { kode: 'pelaporan-rl', induk: 'grp.integrasi-nasional', label: 'Pelaporan RL (SIRS)', ikon: 'file-spreadsheet', href: '/pelaporan', izin: ['pelaporan.lihat'], urutan: 40, kata_kunci: 'rl sirs kemenkes morbiditas bor' },
  { kode: 'siranap', induk: 'grp.integrasi-nasional', label: 'SIRANAP (Tempat Tidur)', ikon: 'bed', href: '/satusehat/siranap', izin: ['satusehat.mapping', 'rawat_inap.kelola_bed'], urutan: 50, kata_kunci: 'ketersediaan tempat tidur kemkes' },
];
