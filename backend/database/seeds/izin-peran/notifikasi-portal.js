/** Izin paket D1 (migrasi 714) untuk peran bawaan — lihat src/config/permissions/notifikasi-portal.js. */
export default {
  APOTEKER: ['obat_kosong.lihat', 'resep_ulang.lihat', 'resep_ulang.validasi'],
  KEPALA_FARMASI: ['obat_kosong.lihat', 'obat_kosong.verifikasi', 'resep_ulang.lihat', 'resep_ulang.validasi'],
  DOKTER: ['resep_ulang.lihat', 'resep_ulang.validasi'],
  KASIR: ['obat_kosong.bayar'],
  KEUANGAN: ['obat_kosong.lihat'],
  MANAJEMEN: ['obat_kosong.lihat'],
  KOMITE_MUTU: ['obat_kosong.lihat'],
  PENDAFTARAN: ['wa_inbox.lihat', 'wa_inbox.balas'],
  // ADMIN memegang semua izin peran bawaan (aturan peran berjenjang — tests/akses-berjenjang.test.js).
  ADMIN: ['obat_kosong.lihat', 'obat_kosong.verifikasi', 'obat_kosong.bayar', 'wa_inbox.lihat', 'wa_inbox.balas', 'resep_ulang.lihat', 'resep_ulang.validasi', 'edukasi.kelola'],
};
