/**
 * Izin Registri Implan & Recall (N2-38) untuk peran bawaan — database BARU (seed.js memuat otomatis).
 * Database yang sudah berjalan: migrasi 723_izin_registri_implan.sql.
 * Komite Mutu (koordinasi recall & keselamatan pasien), Kepala Instalasi Farmasi (pengelola alkes/BMHP),
 * Manajemen (lihat), Admin RS (mengikuti aturan: izin peran pelayanan juga diberikan ke ADMIN).
 */
export default {
  KOMITE_MUTU: ['implan.lihat', 'implan.ekspor'],
  KEPALA_FARMASI: ['implan.lihat', 'implan.ekspor'],
  MANAJEMEN: ['implan.lihat'],
  ADMIN: ['implan.lihat', 'implan.ekspor'],
};
