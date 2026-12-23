/**
 * MENU PAKET C2 — indikator luaran & audit klinis (N2-18), OPPE (N2-18), laporan PPRA SIRS Rev.7 (N1-11),
 * dosis radiasi & DRL (N1-12), pendidikan klinik & penelitian (N2-23).
 * Klasifikasi RS model baru (N2-19) berada di tab Pengaturan → Identitas & Dokumen RS (tanpa menu baru).
 */
export default [
  { kode: 'mutu-luaran', induk: 'grp.mutu', label: 'Indikator Luaran Klinis', ikon: 'chart-line', href: '/mutu/luaran', izin: ['mutu.lihat', 'oppe.lihat', 'oppe.kelola', 'audit_klinis.lihat'], urutan: 25, kata_kunci: 'luaran outcome mortalitas readmisi ilo ido infeksi luka operasi komplikasi los pathway dpjp' },
  { kode: 'mutu-audit-klinis', induk: 'grp.mutu', label: 'Audit Klinis', ikon: 'clipboard-check', href: '/mutu/audit-klinis', izin: ['audit_klinis.lihat', 'audit_klinis.isi', 'audit_klinis.kelola'], urutan: 27, kata_kunci: 'audit klinis audit medis kriteria standar sampel re-audit komite medik' },
  { kode: 'sdm-oppe', induk: 'grp.sdm', label: 'OPPE Dokter (Komite Medik)', ikon: 'user-round-check', href: '/sdm/oppe', izin: ['oppe.lihat', 'oppe.kelola', 'oppe.diri', 'oppe.nilai_sejawat'], urutan: 35, kata_kunci: 'oppe fppe evaluasi praktik profesional kewenangan klinis rekredensial komite medik penilaian sejawat' },
  { kode: 'radiologi-dosis', induk: 'grp.penunjang', label: 'Dosis Radiasi & DRL', ikon: 'gauge', href: '/radiologi/dosis', izin: ['dosis_radiasi.lihat', 'dosis_radiasi.catat', 'dosis_radiasi.kelola'], urutan: 21, kata_kunci: 'dosis radiasi ctdivol dlp dap kvp mas fluoroskopi drl bapeten si-intan rdsr' },
  { kode: 'pelaporan-ppra', induk: 'grp.integrasi-nasional', label: 'Laporan PPRA (SIRS RL 3.19.x)', ikon: 'file-spreadsheet', href: '/pelaporan/ppra', izin: ['ppra_sirs.lihat', 'ppra_sirs.ekspor', 'pelaporan.lihat', 'ppra.lihat', 'ppra.kelola'], urutan: 42, kata_kunci: 'ppra sirs rl 3.19 antibiotik ddd gyssens pola kuman mdro whonet ncc kepatuhan empiris' },
  { kode: 'grp.akademik', label: 'Pendidikan & Penelitian', urutan: 77 },
  { kode: 'pendidikan-klinik', induk: 'grp.akademik', label: 'Pendidikan Klinik', ikon: 'graduation-cap', href: '/pendidikan', izin: ['pendidikan.lihat', 'pendidikan.kelola', 'pendidikan.logbook', 'pendidikan.verifikasi'], urutan: 10, kata_kunci: 'peserta didik ppds koas dokter muda logbook rotasi stase supervisor pendidik klinis' },
  { kode: 'penelitian', induk: 'grp.akademik', label: 'Registrasi Penelitian', ikon: 'microscope', href: '/penelitian', izin: ['penelitian.lihat', 'penelitian.ajukan', 'penelitian.setujui', 'penelitian.kelola', 'penelitian.akses_data'], urutan: 20, kata_kunci: 'penelitian riset izin etik dataset tersamar unit penelitian klinis' },
];
