/**
 * MENU PELAPORAN WAJIB & DOKUMEN ELEKTRONIK — surveilans program Kemenkes (SITB, SIHA,
 * SKDR W1/W2, MPDN, ekspor ASPAK/SIPNAP), imunisasi (SATUSEHAT/ASIK), TTE tersertifikasi.
 * Matriks dasar hukum & status: docs/INTEGRASI-WAJIB.md.
 */
export default [
  { kode: 'surveilans', induk: 'grp.integrasi-nasional', label: 'Pelaporan Program & Surveilans', ikon: 'siren', href: '/surveilans', izin: ['surveilans.lihat', 'surveilans.kelola', 'surveilans.ekspor'], urutan: 45, kata_kunci: 'sitb tbc siha hiv ims skdr ewars klb w1 w2 mpdn kematian ibu aspak sipnap narkotika' },
  { kode: 'imunisasi', induk: 'grp.pelayanan', label: 'Imunisasi', ikon: 'syringe', href: '/imunisasi', izin: ['imunisasi.lihat', 'imunisasi.catat'], urutan: 47, kata_kunci: 'vaksin imunisasi asik hb0 bcg polio kipi' },
  { kode: 'tte', induk: 'grp.rekam-medis', label: 'Tanda Tangan Elektronik', ikon: 'file-signature', href: '/tte', izin: ['tte.lihat', 'tte.unggah', 'tte.tandatangan', 'tte.kelola'], urutan: 50, kata_kunci: 'tte bsre psre tanda tangan digital resume verifikasi pdf' },
];
