/**
 * Izin rujuk ke RS lain (rujukan keluar RJ/IGD/RI) untuk peran bawaan — database BARU.
 * Database yang sudah berjalan: migrasi 818_rujukan_keluar_lengkap.sql.
 * Dokter menerbitkan nomor rujukan keluar BPJS (VClaim Rujukan/2.0/insert) dari layar pemeriksaan,
 * setara bpjs.kontrol untuk surat kontrol. ADMIN sudah memegang bpjs.rujukan (warisan PENDAFTARAN).
 */
export default {
  DOKTER: ['bpjs.rujukan'],
};
