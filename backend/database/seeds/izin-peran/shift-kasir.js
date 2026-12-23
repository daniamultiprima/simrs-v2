/**
 * Izin shift kasir (migrasi 822) untuk peran bawaan — database BARU. Database berjalan: 822_shift_kasir_bukti_kas.sql.
 * Kasir membuka/menutup shift-nya sendiri dengan kasir.bayar; Keuangan (supervisor) melihat & mengelola shift
 * semua kasir (buka kembali shift yang salah hitung, setor ke bank) dengan kasir.shift_kelola.
 */
export default {
  KEUANGAN: ['kasir.shift_kelola'],
};
