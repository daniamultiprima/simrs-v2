/**
 * Menu klaim elektronik JKN (Analisis Gap 2026: P1-01 berkas E-Klaim, P1-02 TTE resume, P1-12 biometrik SEP).
 * Grup induk sudah ada di 50-bpjs.js (grp.bpjs & grp.rekam-medis).
 */
export default [
  { kode: 'bpjs-biometrik', induk: 'grp.bpjs', label: 'Kepatuhan Biometrik SEP', ikon: 'fingerprint', href: '/bpjs/biometrik', izin: ['bpjs.monitoring', 'bpjs.sep', 'bpjs.lihat'], urutan: 25, kata_kunci: 'sidik jari frista wajah validasi biometrik pengecualian' },
  { kode: 'klaim-berkas', induk: 'grp.rekam-medis', label: 'Berkas Klaim Elektronik', ikon: 'cloud-upload', href: '/klaim/berkas', izin: ['klaim.lihat', 'klaim.koding', 'klaim.kelola'], urutan: 25, kata_kunci: 'e-klaim file upload berkas pendukung resume tte no emr no claim' },
];
