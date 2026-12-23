/**
 * Menu Pelindungan Data Pribadi, Pelepasan Informasi RM, Mode Downtime, Asesmen Keamanan.
 * Dasar: UU 27/2022 + PP 33/2026 (berlaku 16-01-2027), Permenkes 24/2022, STARKES MRMIK 13.1,
 * kriteria kredensialing FKRTL 2026 (self security assessment & pentest).
 */
export default [
  {
    kode: 'pelindungan-data',
    induk: 'grp.sistem',
    label: 'Pelindungan Data Pribadi',
    ikon: 'lock',
    href: '/pelindungan-data',
    izin: ['pdp.lihat', 'pdp.kelola', 'pdp.dpo', 'pdp.insiden'],
    urutan: 22,
    kata_kunci: 'pdp uu 27 2022 pp 33 2026 ropa dpia dpo prosesor pks insiden kebocoran notifikasi privasi',
  },
  {
    kode: 'pelepasan-informasi',
    induk: 'grp.rekam-medis',
    label: 'Permintaan Data & Salinan RM',
    ikon: 'file-down',
    href: '/pelepasan-informasi',
    izin: ['permintaan_data.lihat', 'permintaan_data.kelola', 'permintaan_data.setujui', 'permintaan_data.serahkan'],
    urutan: 47,
    kata_kunci: 'hak subjek data salinan rekam medis pelepasan informasi akses koreksi penghapusan keberatan 3x24 jam',
  },
  {
    kode: 'downtime',
    induk: 'grp.sistem',
    label: 'Mode Downtime',
    ikon: 'siren',
    href: '/downtime',
    izin: ['downtime.lihat', 'downtime.kelola', 'downtime.snapshot'],
    urutan: 24,
    kata_kunci: 'gangguan sistem mati offline snapshot formulir kertas input susulan pemulihan mrmik',
  },
  {
    kode: 'asesmen-keamanan',
    induk: 'grp.sistem',
    label: 'Asesmen Keamanan & Pentest',
    ikon: 'shield-question',
    href: '/asesmen-keamanan',
    izin: ['asesmen_keamanan.lihat', 'asesmen_keamanan.kelola'],
    urutan: 26,
    kata_kunci: 'self security assessment owasp asvs uji penetrasi temuan remediasi kredensialing',
  },
];
