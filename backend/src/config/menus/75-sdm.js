/**
 * Menu SDM & Kepegawaian (non-PNS) + Penggajian + Layanan Mandiri Pegawai.
 */
export default [
  // Layanan mandiri tampil untuk semua pengguna login (halaman memeriksa tautan data pegawai).
  { kode: 'saya', induk: 'grp.utama', label: 'Layanan Mandiri Pegawai', ikon: 'user-round-check', href: '/saya', urutan: 20, kata_kunci: 'slip gaji cuti jadwal saya' },

  { kode: 'grp.sdm', label: 'SDM & Kepegawaian', urutan: 75 },
  { kode: 'sdm-dashboard', induk: 'grp.sdm', label: 'Dashboard SDM', ikon: 'users-round', href: '/sdm', izin: ['sdm.lihat'], urutan: 10 },
  { kode: 'sdm-pegawai', induk: 'grp.sdm', label: 'Data Pegawai', ikon: 'id-card', href: '/sdm/pegawai', izin: ['sdm.lihat'], urutan: 20, kata_kunci: 'karyawan pegawai nip' },
  { kode: 'sdm-kredensial', induk: 'grp.sdm', label: 'Kredensial & Kewenangan Klinis', ikon: 'badge-check', href: '/sdm/kredensial', izin: ['sdm.lihat'], urutan: 30, kata_kunci: 'str sip komite medik' },
  { kode: 'sdm-jadwal', induk: 'grp.sdm', label: 'Jadwal Dinas', ikon: 'calendar-days', href: '/sdm/jadwal', izin: ['sdm.jadwal', 'sdm.lihat'], urutan: 40, kata_kunci: 'shift roster' },
  { kode: 'sdm-presensi', induk: 'grp.sdm', label: 'Presensi', ikon: 'fingerprint', href: '/sdm/presensi', izin: ['sdm.presensi', 'sdm.lihat'], urutan: 50, kata_kunci: 'absensi kehadiran' },
  { kode: 'sdm-pengajuan', induk: 'grp.sdm', label: 'Cuti, Lembur & Tukar Dinas', ikon: 'calendar-check', href: '/sdm/pengajuan', izin: ['sdm.setujui', 'sdm.kelola', 'sdm.lihat'], urutan: 60 },
  { kode: 'sdm-pengembangan', induk: 'grp.sdm', label: 'Diklat & Penilaian Kinerja', ikon: 'graduation-cap', href: '/sdm/pengembangan', izin: ['sdm.lihat'], urutan: 70 },
  { kode: 'penggajian', induk: 'grp.sdm', label: 'Penggajian', ikon: 'wallet', href: '/penggajian', izin: ['gaji.lihat', 'gaji.proses'], urutan: 80, kata_kunci: 'gaji payroll pph21 bpjs slip' },
  { kode: 'penggajian-parameter', induk: 'grp.sdm', label: 'Parameter Gaji & Pajak', ikon: 'percent', href: '/penggajian/parameter', izin: ['gaji.proses'], urutan: 90, kata_kunci: 'ter ptkp bpjs komponen' },
  { kode: 'sdm-master', induk: 'grp.sdm', label: 'Master SDM', ikon: 'list-tree', href: '/sdm/master', izin: ['sdm.kelola'], urutan: 99, kata_kunci: 'jabatan grade shift libur jenis cuti' },
];
