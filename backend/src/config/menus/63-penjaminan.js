/**
 * Menu: Penjaminan lanjutan (ANALISIS-GAP-2026-NOV N1-09, N2-03 s.d. N2-06) — di bawah grup
 * "Penjamin & Jaminan" (62-penjamin.js).
 */
export default [
  { kode: 'jkn-tertunda', induk: 'grp.penjamin', label: 'JKN Tertunda (Reaktivasi)', ikon: 'shield-alert', href: '/kontrak-penjamin/jkn-tertunda', izin: ['penjaminan.lihat', 'penjaminan.kelola'], urutan: 25, kata_kunci: 'jkn nonaktif sementara pbi dinsos reaktivasi se 539 sep backdate' },
  { kode: 'kasus-kecelakaan', induk: 'grp.penjamin', label: 'Kasus KLL & Kecelakaan Kerja', ikon: 'siren', href: '/kontrak-penjamin/kasus', izin: ['penjaminan.lihat', 'penjaminan.kelola'], urutan: 26, kata_kunci: 'jasa raharja laporan polisi gl bpjs ketenagakerjaan plkk kpj taspen asabri multi penjamin cob' },
  { kode: 'alat-bantu-jkn', induk: 'grp.penjamin', label: 'Klaim Alat Bantu JKN', ikon: 'accessibility', href: '/kontrak-penjamin/alat-bantu', izin: ['penjaminan.lihat', 'penjaminan.alat_bantu'], urutan: 27, kata_kunci: 'kacamata alat bantu dengar protesa korset collar kruk non ina-cbg' },
];
