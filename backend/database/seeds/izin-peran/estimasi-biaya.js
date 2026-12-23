/**
 * Izin Estimasi Biaya (N2-27) untuk peran bawaan — database BARU (seed.js memuat otomatis).
 * Database yang sudah berjalan: migrasi 715_estimasi_biaya.sql.
 * Petugas pendaftaran/admisi & kasir menyusun estimasi; MPP mendampingi pasien RI; dokter/perawat,
 * keuangan, manajemen & kepala unit melihat; ADMIN mengikuti aturan (izin peran pelayanan juga ke ADMIN).
 */
export default {
  PENDAFTARAN: ['estimasi_biaya.lihat', 'estimasi_biaya.buat', 'estimasi_biaya.batal'],
  KASIR: ['estimasi_biaya.lihat', 'estimasi_biaya.buat', 'estimasi_biaya.batal'],
  MPP: ['estimasi_biaya.lihat', 'estimasi_biaya.buat', 'estimasi_biaya.batal'],
  ADMIN: ['estimasi_biaya.lihat', 'estimasi_biaya.buat', 'estimasi_biaya.batal'],
  DOKTER: ['estimasi_biaya.lihat'],
  PERAWAT: ['estimasi_biaya.lihat'],
  KEUANGAN: ['estimasi_biaya.lihat'],
  MANAJEMEN: ['estimasi_biaya.lihat'],
  KEPALA_UNIT: ['estimasi_biaya.lihat'],
};
