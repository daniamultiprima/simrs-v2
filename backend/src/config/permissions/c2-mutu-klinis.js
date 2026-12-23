/**
 * Izin paket C2 — audit klinis & OPPE (N2-18), laporan PPRA format SIRS Rev.7 (N1-11), dosis radiasi
 * pasien (N1-12), registrasi penelitian (N2-23) & pendidikan klinik (N2-23).
 * Digabung otomatis oleh src/config/permissions.js. Pemberian ke peran bawaan: migrasi 709 +
 * database/seeds/izin-peran/c2-mutu-klinis.js.
 */
export default {
  // lihat: hasil audit · isi: menilai sampel kasus (auditor) · kelola: rencana, sampel, analisis, re-audit (Komite Mutu/Medik).
  audit_klinis: { label: 'Audit Klinis (topik, kriteria, sampel RME, re-audit)', grup: 'Mutu & Keselamatan', aksi: ['lihat', 'isi', 'kelola'] },
  // diri: dokter melihat OPPE-nya sendiri · nilai_sejawat: penilaian sejawat · kelola: Komite Medik (hitung, final, ambang).
  oppe: { label: 'OPPE per DPJP (evaluasi praktik profesional berkelanjutan)', grup: 'SDM', aksi: ['lihat', 'diri', 'nilai_sejawat', 'kelola'] },
  // lihat: laporan agregat RL 3.19.x PPRA · ekspor: CSV + line list isolat pseudonim untuk NCC/WHONET.
  ppra_sirs: { label: 'Laporan PPRA format SIRS (RL 3.19.x Rev.7) & line list AMR', grup: 'Manajemen', aksi: ['lihat', 'ekspor'] },
  // catat: radiografer · kelola: DRL & ekspor Si-INTAN (PPR) · impor: akun layanan gateway RDSR/HL7.
  dosis_radiasi: { label: 'Dosis Radiasi Pasien & DRL (Perba BAPETEN 4/2020)', grup: 'Penunjang', aksi: ['lihat', 'catat', 'kelola', 'impor'] },
  // ajukan: peneliti/staf · setujui: Direktur (izin pimpinan) · akses_data: peneliti terdaftar · kelola: unit penelitian.
  penelitian: { label: 'Registrasi Penelitian & Akses Data RM Penelitian', grup: 'Manajemen', aksi: ['lihat', 'ajukan', 'setujui', 'akses_data', 'kelola'] },
  // logbook: peserta didik · verifikasi: pendidik klinis/supervisor · kelola: bagian pendidikan (komkordik/diklat).
  pendidikan: { label: 'Pendidikan Klinik (peserta didik, rotasi, logbook)', grup: 'SDM', aksi: ['lihat', 'logbook', 'verifikasi', 'kelola'] },
};
