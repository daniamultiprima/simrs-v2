/**
 * Izin paket F1 (pajak Coretax, e-Meterai, cicilan, EDC) untuk peran bawaan — database BARU (seed.js memuat
 * otomatis). Database yang sudah berjalan: migrasi 729_akun_izin_f1.sql.
 * Keuangan mengelola pajak, meterai, persetujuan cicilan & terminal EDC; Kasir mengajukan cicilan & membubuhkan
 * meterai kuitansi; Manajemen melihat. Bukan izin pelayanan → tidak ditambahkan ke ADMIN.
 */
export default {
  KEUANGAN: ['pajak.lihat', 'pajak.kelola', 'emeterai.lihat', 'emeterai.kelola', 'cicilan.lihat', 'cicilan.ajukan', 'cicilan.setujui', 'edc.kelola'],
  KASIR: ['emeterai.lihat', 'emeterai.kelola', 'cicilan.lihat', 'cicilan.ajukan'],
  MANAJEMEN: ['pajak.lihat', 'emeterai.lihat', 'cicilan.lihat'],
};
