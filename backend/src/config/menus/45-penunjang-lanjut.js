/**
 * Menu penunjang lanjut (Patologi Anatomi, Mikrobiologi, Endoskopi),
 * Hemodialisis & MCU (grup Pelayanan), serta Paket Layanan (Pengaturan RS).
 */
export default [
  { kode: 'patologi-anatomi', induk: 'grp.penunjang', label: 'Patologi Anatomi', ikon: 'microscope', href: '/patologi-anatomi', izin: ['pa.lihat', 'pa.proses'], urutan: 22, kata_kunci: 'pa histopatologi sitologi biopsi' },
  { kode: 'mikrobiologi', induk: 'grp.penunjang', label: 'Mikrobiologi', ikon: 'bug', href: '/mikrobiologi', izin: ['mikro.lihat', 'mikro.proses'], urutan: 24, kata_kunci: 'kultur sensitivitas antibiotik antibiogram' },
  { kode: 'endoskopi', induk: 'grp.penunjang', label: 'Endoskopi', ikon: 'camera', href: '/endoskopi', izin: ['endoskopi.lihat', 'endoskopi.proses'], urutan: 26, kata_kunci: 'egd kolonoskopi' },
  { kode: 'hemodialisa', induk: 'grp.pelayanan', label: 'Hemodialisis', ikon: 'droplets', href: '/hemodialisa', izin: ['hd.lihat', 'hd.layani'], urutan: 40, kata_kunci: 'hd cuci darah dialisis hemodialisa' },
  { kode: 'mcu', induk: 'grp.pelayanan', label: 'Medical Check Up', ikon: 'clipboard-check', href: '/mcu', izin: ['mcu.lihat', 'mcu.daftar', 'mcu.periksa'], urutan: 45, kata_kunci: 'mcu medical check up perusahaan karyawan' },
  { kode: 'paket-layanan', induk: 'grp.pengaturan', label: 'Paket Layanan', ikon: 'package', href: '/paket', izin: ['paket.lihat', 'paket.kelola'], urutan: 15, kata_kunci: 'paket bundle mcu lab' },
];
