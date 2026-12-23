/**
 * Menu KIA OBSTETRI (migrasi 809) — laporan Klasifikasi Robson (alat mutu WHO) & kepatuhan
 * decision-to-incision SC (PONEK). Pencatatan per pasien ada di RME → KIA & KB (Ringkasan Persalinan).
 * Grup induk grp.mutu ada di 35-pelayanan-lanjut.js.
 */
export default [
  { kode: 'kia-robson', induk: 'grp.mutu', label: 'Robson & Persalinan (SC)', ikon: 'chart-column', href: '/kia/robson', izin: ['pelaporan.lihat', 'mutu.lihat'], urutan: 25, kata_kunci: 'robson sectio caesarea sc persalinan obstetri kia rsia decision to incision ponek angka sc kala' },
];
