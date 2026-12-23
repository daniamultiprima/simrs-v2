/**
 * Menu paket G2 N3-14 — transfusi di samping pasien (closed-loop) & ASI perah. Grup Pelayanan.
 */
export default [
  { kode: 'transfusi-bedside', induk: 'grp.pelayanan', label: 'Transfusi di Samping Pasien', ikon: 'scan-line', href: '/transfusi', izin: ['transfusi.lihat', 'transfusi.verifikasi'], urutan: 62, kata_kunci: 'transfusi darah kantong gelang pindai barcode double check verifikasi samping pasien reaksi bdrs' },
  { kode: 'asi-perah', induk: 'grp.pelayanan', label: 'ASI Perah', ikon: 'milk', href: '/asi-perah', izin: ['asi.lihat', 'asi.catat'], urutan: 63, kata_kunci: 'asi perah laktasi bayi ibu label kulkas freezer perinatologi nicu' },
];
