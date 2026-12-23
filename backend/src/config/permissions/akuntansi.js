/** Izin modul Akuntansi & Keuangan (SAK EP). */
export default {
  akuntansi: { label: 'Akuntansi (jurnal, laporan, tutup buku)', grup: 'Keuangan', aksi: ['lihat', 'jurnal', 'setujui', 'tutup_buku', 'master', 'laporan'] },
  piutang: { label: 'Piutang (pasien, penjamin, klaim)', grup: 'Keuangan', aksi: ['lihat', 'kelola', 'hapus'] },
  hutang: { label: 'Utang pemasok', grup: 'Keuangan', aksi: ['lihat', 'kelola'] },
  kasbank: { label: 'Kas & Bank', grup: 'Keuangan', aksi: ['lihat', 'kelola'] },
  kaskecil: { label: 'Kas kecil (imprest): bon pengeluaran, pengisian kembali, opname', grup: 'Keuangan', aksi: ['lihat', 'kelola'] },
  aset: { label: 'Aset tetap & penyusutan', grup: 'Keuangan', aksi: ['lihat', 'kelola'] },
};
