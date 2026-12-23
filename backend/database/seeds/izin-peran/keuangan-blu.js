/** Izin paket F2 (anggaran, laporan SAP BLU/BLUD, costing) untuk peran bawaan — lihat migrasi 732. */
export default {
  KEUANGAN: ['blu.lihat', 'blu.kelola', 'blu.sp3b', 'anggaran.lihat', 'anggaran.susun', 'anggaran.verifikasi', 'costing.lihat', 'costing.rinci'],
  MANAJEMEN: ['blu.lihat', 'anggaran.lihat', 'anggaran.setujui', 'costing.lihat'],
  KEPALA_UNIT: ['anggaran.lihat'],
  KODER: ['costing.lihat'],
};
