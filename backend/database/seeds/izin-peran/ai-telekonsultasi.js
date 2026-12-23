/**
 * Izin paket G1 (AI & telekonsultasi) untuk peran bawaan — database BARU (seed.js memuat otomatis).
 * Database yang sudah berjalan: migrasi 743_izin_ai_telekonsultasi.sql.
 * Mengaktifkan fitur AI tetap memerlukan DPIA DISETUJUI DPO (izin pdp.dpo) — terpisah dari ai.kelola.
 */
export default {
  DOKTER: ['ai.klinis', 'telekonsultasi.lihat', 'telekonsultasi.layani', 'telekonsultasi.ekspertise'],
  KODER: ['ai.koding'],
  PENDAFTARAN: ['telekonsultasi.lihat', 'telekonsultasi.kelola'],
  KEPALA_UNIT: ['telekonsultasi.lihat'],
  KOMITE_MUTU: ['ai.audit'],
  MANAJEMEN: ['ai.audit', 'telekonsultasi.lihat'],
  // ADMIN memegang semua izin peran pelayanan yang dikelolanya (aturan peran berjenjang).
  ADMIN: ['ai.koding', 'ai.klinis', 'ai.kelola', 'ai.audit', 'telekonsultasi.lihat', 'telekonsultasi.layani', 'telekonsultasi.kelola', 'telekonsultasi.ekspertise', 'telekonsultasi.mitra'],
};
