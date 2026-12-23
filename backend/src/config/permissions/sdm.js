/**
 * Izin modul SDM & Penggajian.
 *  sdm.lihat     lihat data pegawai, kredensial, jadwal, presensi
 *  sdm.kelola    tambah/ubah pegawai, master SDM, kredensial, diklat
 *  sdm.setujui   menyetujui cuti/lembur/tukar dinas & kewenangan klinis (selain atasan langsung)
 *  sdm.jadwal    menyusun & menerbitkan jadwal dinas
 *  sdm.presensi  impor & koreksi presensi
 *  sdm.diri      layanan mandiri pegawai (cukup login + akun terhubung data pegawai)
 *  gaji.lihat    lihat periode & slip gaji semua pegawai
 *  gaji.proses   hitung gaji, input komponen, parameter
 *  gaji.setujui  menyetujui & mengunci periode gaji
 */
export default {
  sdm: { label: 'SDM & Kepegawaian', grup: 'SDM', aksi: ['lihat', 'kelola', 'setujui', 'jadwal', 'presensi', 'diri'] },
  gaji: { label: 'Penggajian', grup: 'SDM', aksi: ['lihat', 'proses', 'setujui'] },
};
