/**
 * Menu keselamatan obat & farmasi klinis (P1-09, P1-10, P2-07, P1-16) — migrasi 650–654.
 * Alergi terstruktur tidak punya menu sendiri: dikelola dari detail pasien, pendaftaran & RME.
 */
export default [
  { kode: 'formularium-rs', induk: 'grp.penunjang', label: 'Formularium & Keselamatan Obat', ikon: 'book-open', href: '/farmasi/formularium', izin: ['formularium.lihat', 'formularium.kelola'], urutan: 41, kata_kunci: 'formularium rs restriksi non formularium lasa norum tall man alergen reaksi silang fornas serah obat lunas' },
  { kode: 'ppra', induk: 'grp.penunjang', label: 'PPRA (Antibiotik)', ikon: 'shield-question', href: '/farmasi/ppra', izin: ['ppra.lihat', 'ppra.ajukan', 'ppra.setujui', 'ppra.evaluasi', 'ppra.kelola'], urutan: 42, kata_kunci: 'ppra antibiotik aware access watch reserve ddd gyssens resistensi antimikroba persetujuan' },
  { kode: 'meso', induk: 'grp.penunjang', label: 'Pelaporan ESO (MESO)', ikon: 'triangle-alert', href: '/farmasi/meso', izin: ['meso.lihat', 'meso.lapor', 'meso.kelola'], urutan: 43, kata_kunci: 'meso e-meso efek samping obat bpom naranjo formulir kuning adr' },
  { kode: 'pto', induk: 'grp.penunjang', label: 'PTO & Visite Apoteker', ikon: 'clipboard-check', href: '/farmasi/pto', izin: ['pto.lihat', 'pto.tulis'], urutan: 44, kata_kunci: 'pemantauan terapi obat visite apoteker farmasi klinik drp pcne' },
  { kode: 'udd', induk: 'grp.penunjang', label: 'Unit Dose (UDD)', ikon: 'package-check', href: '/farmasi/udd', izin: ['udd.lihat', 'udd.siapkan', 'udd.terima'], urutan: 45, kata_kunci: 'udd unit dose dispensing dosis rawat inap emar retur' },
  { kode: 'gizi-kasus-anak', induk: 'grp.penunjang', label: 'Register Gizi Buruk & Stunting', ikon: 'chart-line', href: '/gizi/kasus-anak', izin: ['gizi.lihat', 'gizi.kelola'], urutan: 51, kata_kunci: 'gizi buruk stunting balita sigizi z skor antropometri' },
  { kode: 'prognas', induk: 'grp.integrasi-nasional', label: 'Laporan PROGNAS', ikon: 'file-spreadsheet', href: '/prognas', izin: ['prognas.lihat', 'prognas.ekspor'], urutan: 46, kata_kunci: 'prognas starkes ppra sigizi pkbrs siga kb keluarga berencana gizi buruk stunting ddd' },
];
