/**
 * Menu Keamanan & Audit (grup Sistem).
 */
export default [
  {
    kode: 'keamanan',
    induk: 'grp.sistem',
    label: 'Keamanan & Audit',
    ikon: 'shield-alert',
    href: '/keamanan',
    izin: ['keamanan.sesi', 'keamanan.akses_log', 'keamanan.btg_tinjau', 'keamanan.integritas', 'keamanan.backup'],
    urutan: 20,
    kata_kunci: 'sesi 2fa akses rekam medis break the glass integritas audit backup',
  },
];
