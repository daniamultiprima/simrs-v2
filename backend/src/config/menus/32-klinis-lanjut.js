/**
 * Menu modul klinis lanjut (fase 3).
 */
export default [
  { kode: 'konsul', induk: 'grp.pelayanan', label: 'Konsultasi Dokter', ikon: 'messages-square', href: '/konsul', izin: ['konsul.jawab', 'konsul.minta'], urutan: 35, kata_kunci: 'konsul jawaban konsul rawat bersama alih rawat' },
  { kode: 'emar', induk: 'grp.pelayanan', label: 'Pemberian Obat (eMAR)', ikon: 'syringe', href: '/emar', izin: ['emar.lihat', 'emar.beri'], urutan: 36, kata_kunci: 'mar pemberian obat 6 benar scan gelang perawat' },
  { kode: 'visite', induk: 'grp.pelayanan', label: 'Visite & Kehadiran Dokter', ikon: 'user-round-check', href: '/visite', izin: ['visite.kelola', 'rawat_inap.lihat'], urutan: 37, kata_kunci: 'visite dpjp lembar visite kehadiran dokter cuti' },
  { kode: 'verifikasi-cppt', induk: 'grp.pelayanan', label: 'Verifikasi CPPT', ikon: 'badge-check', href: '/verifikasi-cppt', izin: ['rme.verifikasi'], urutan: 38, kata_kunci: 'verif cppt dpjp tanda tangan read back tbak' },
  { kode: 'clinical-pathway', induk: 'grp.pelayanan', label: 'Clinical Pathway', ikon: 'route', href: '/clinical-pathway', izin: ['pathway.kelola', 'rme.lihat'], urutan: 39, kata_kunci: 'cp alur klinis varian inm 10' },
  { kode: 'cdss', induk: 'grp.pengaturan', label: 'Aturan Keamanan Obat (CDSS)', ikon: 'shield-plus', href: '/cdss', izin: ['cdss.kelola'], urutan: 25, kata_kunci: 'interaksi obat dosis maksimum duplikasi alergi' },
  { kode: 'koreksi-data', induk: 'grp.pengaturan', label: 'Koreksi Data', ikon: 'file-pen-line', href: '/koreksi-data', izin: ['rm.koreksi'], urutan: 26, kata_kunci: 'edit tanggal registrasi tindakan koreksi' },
];
