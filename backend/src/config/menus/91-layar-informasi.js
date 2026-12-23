/**
 * Menu: Layar Informasi (TV antrean, jadwal dokter, ketersediaan kamar, dsb.).
 */
export default [
  {
    kode: 'layar-informasi',
    induk: 'grp.pengaturan',
    label: 'Layar Informasi (TV)',
    ikon: 'monitor-play',
    href: '/pengaturan/layar-informasi',
    izin: ['layar_informasi.kelola', 'pengaturan.ubah'],
    urutan: 35,
    kata_kunci: 'tv display signage pengumuman slide jadwal dokter kamar kosong antrean farmasi teks berjalan',
  },
];
