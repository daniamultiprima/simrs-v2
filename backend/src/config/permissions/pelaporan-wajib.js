/**
 * Izin pelaporan wajib program Kemenkes (surveilans SITB/SIHA/SKDR/MPDN, ekspor ASPAK/SIPNAP),
 * imunisasi (SATUSEHAT/ASIK), tanda tangan elektronik tersertifikasi (PSrE).
 * Verifikasi NIK Dukcapil memakai izin pasien.ubah / pendaftaran.tambah.
 */
export default {
  surveilans: { label: 'Pelaporan Surveilans (SITB, SKDR, MPDN)', grup: 'Integrasi Nasional', aksi: ['lihat', 'kelola', 'siha', 'ekspor'] },
  imunisasi: { label: 'Imunisasi (SATUSEHAT / ASIK)', grup: 'Pelayanan', aksi: ['lihat', 'catat'] },
  tte: { label: 'Tanda Tangan Elektronik Tersertifikasi', grup: 'Rekam Medis', aksi: ['lihat', 'unggah', 'tandatangan', 'kelola'] },
};
