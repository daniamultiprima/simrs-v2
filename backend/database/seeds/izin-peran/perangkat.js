/**
 * Izin gateway perangkat medis & nurse call (N3-13) untuk peran bawaan — database BARU
 * (seed.js memuat otomatis). Database yang sudah berjalan: migrasi 747_perangkat_nurse_call.sql.
 */
export default {
  PERAWAT: ['perangkat.lihat', 'perangkat.validasi', 'nurse_call.lihat', 'nurse_call.tanggapi'],
  KEPALA_UNIT: ['perangkat.lihat', 'perangkat.validasi', 'nurse_call.lihat', 'nurse_call.tanggapi', 'nurse_call.laporan'],
  DOKTER: ['perangkat.lihat', 'nurse_call.lihat'],
  ADMIN: ['perangkat.lihat', 'perangkat.kelola', 'nurse_call.lihat', 'nurse_call.laporan', 'nurse_call.kelola'],
  MANAJEMEN: ['nurse_call.lihat', 'nurse_call.laporan'],
  KOMITE_MUTU: ['nurse_call.lihat', 'nurse_call.laporan'],
};
