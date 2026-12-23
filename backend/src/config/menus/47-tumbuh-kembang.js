/**
 * Menu TUMBUH KEMBANG ANAK (migrasi 808) — register risiko stunting/wasting/underweight/gizi buruk dari pengukuran
 * dengan z-skor WHO otomatis. Grafik pertumbuhan & skrining SDIDTK per anak ada di RME (tab KIA & KB) dan detail pasien.
 */
export default [
  { kode: 'tumbuh-kembang', induk: 'grp.pelayanan', label: 'Register Tumbuh Kembang', ikon: 'chart-line', href: '/tumbuh-kembang', izin: ['rme.lihat', 'rme.tulis'], urutan: 64, kata_kunci: 'tumbuh kembang anak stunting wasting underweight gizi buruk z skor who antropometri kpsp sdidtk grafik pertumbuhan kms' },
];
