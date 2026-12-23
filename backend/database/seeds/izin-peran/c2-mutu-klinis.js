/**
 * Izin paket C2 (audit klinis, OPPE, PPRA SIRS, dosis radiasi, penelitian, pendidikan klinik) untuk peran
 * bawaan — database BARU (seed.js memuat otomatis). Database yang sudah berjalan: migrasi 709_izin_c2_mutu_klinis.sql.
 * Peran baru KOMITE_MEDIK, PESERTA_DIDIK, PENELITI dibuat oleh migrasi 709.
 * `dosis_radiasi.impor` sengaja tidak diberikan ke peran manusia — berikan ke akun layanan gateway RDSR/HL7.
 */
export default {
  KOMITE_MEDIK: [
    'oppe.lihat', 'oppe.kelola', 'oppe.nilai_sejawat', 'audit_klinis.lihat', 'audit_klinis.isi', 'audit_klinis.kelola',
    'mutu.lihat', 'ppra_sirs.lihat', 'dosis_radiasi.lihat', 'penelitian.lihat', 'pendidikan.lihat',
  ],
  KOMITE_MUTU: ['audit_klinis.lihat', 'audit_klinis.isi', 'audit_klinis.kelola', 'oppe.lihat', 'ppra_sirs.lihat', 'dosis_radiasi.lihat', 'penelitian.lihat'],
  MANAJEMEN: ['oppe.lihat', 'audit_klinis.lihat', 'ppra_sirs.lihat', 'dosis_radiasi.lihat', 'penelitian.lihat', 'penelitian.setujui', 'pendidikan.lihat'],
  // Admin RS memegang seluruh izin peran pelayanan (DOKTER/PERAWAT) agar dapat membuat akunnya (tests/akses-berjenjang).
  ADMIN: ['penelitian.lihat', 'penelitian.kelola', 'penelitian.ajukan', 'pendidikan.lihat', 'pendidikan.kelola', 'pendidikan.verifikasi', 'oppe.diri', 'oppe.nilai_sejawat', 'dosis_radiasi.lihat'],
  SDM: ['oppe.lihat', 'pendidikan.lihat', 'pendidikan.kelola'],
  DOKTER: ['oppe.diri', 'oppe.nilai_sejawat', 'pendidikan.verifikasi', 'penelitian.ajukan', 'dosis_radiasi.lihat'],
  PERAWAT: ['pendidikan.verifikasi', 'penelitian.ajukan'],
  RADIOLOGI: ['dosis_radiasi.lihat', 'dosis_radiasi.catat', 'dosis_radiasi.kelola'],
  TIM_PPRA: ['ppra_sirs.lihat', 'ppra_sirs.ekspor'],
  KEPALA_FARMASI: ['ppra_sirs.lihat'],
  LAB: ['ppra_sirs.lihat', 'ppra_sirs.ekspor'],
  REKAM_MEDIS: ['ppra_sirs.lihat', 'penelitian.lihat'],
  PESERTA_DIDIK: ['pendidikan.logbook'],
  PENELITI: ['penelitian.ajukan', 'penelitian.akses_data'],
};
