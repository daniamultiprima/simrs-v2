/**
 * Menu SERAH TERIMA DINAS (SBAR) & KETERGANTUNGAN PASIEN (N3-15) — grup Pelayanan.
 */
export default [
  { kode: 'serah-terima', induk: 'grp.pelayanan', label: 'Serah Terima Dinas', ikon: 'handshake', href: '/serah-terima', izin: ['serah_terima.lihat', 'serah_terima.tulis', 'serah_terima.terima', 'ketergantungan.lihat', 'ketergantungan.nilai'], urutan: 37, kata_kunci: 'sbar operan handover serah terima shift dinas perawat ketergantungan douglas orem minimal parsial total care' },
  { kode: 'kebutuhan-perawat', induk: 'grp.pelayanan', label: 'Kebutuhan Tenaga Perawat', ikon: 'users', href: '/serah-terima/kebutuhan-perawat', izin: ['ketergantungan.rekap'], urutan: 38, kata_kunci: 'douglas kebutuhan perawat ketenagaan jadwal dinas rasio staffing ketergantungan pasien' },
];
