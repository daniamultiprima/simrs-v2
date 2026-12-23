-- =============================================================================
-- 709 — IZIN PAKET C2: AUDIT KLINIS & OPPE (N2-18), PPRA SIRS (N1-11), DOSIS RADIASI (N1-12),
--       PENELITIAN & PENDIDIKAN KLINIK (N2-23)
--
-- Izin baru (config/permissions/c2-mutu-klinis.js) untuk DATABASE YANG SUDAH BERJALAN; database baru
-- memperolehnya dari database/seeds/izin-peran/c2-mutu-klinis.js (berkas ini dibangkitkan dari peta yang sama).
-- Peran baru:
--   KOMITE_MEDIK   Komite Medik — OPPE/kredensial (Permenkes 755/2011), audit klinis/audit medis.
--   PESERTA_DIDIK  Peserta didik (PPDS/dokter muda/ners, dst.) — mengisi logbook (Permenkes 6/2026 Ps. 30).
--   PENELITI       Peneliti — registrasi penelitian & akses dataset tersamar yang disetujui (Ps. 33–34).
-- `dosis_radiasi.impor` tidak diberikan ke peran manusia (khusus akun layanan gateway RDSR/HL7).
-- Peran berizin "*" (Super Admin) dilewati; idempoten (JSON_CONTAINS).
-- =============================================================================
SET NAMES utf8mb4;

INSERT IGNORE INTO peran (kode, nama, level, deskripsi, izin, is_sistem) VALUES
  ('KOMITE_MEDIK', 'Komite Medik', 60, 'OPPE per DPJP, penilaian sejawat, rekomendasi kewenangan klinis, audit klinis/medis', JSON_ARRAY('dashboard.lihat'), 1),
  ('PESERTA_DIDIK', 'Peserta Didik (Pendidikan Klinik)', 10, 'Mengisi logbook kasus/tindakan di bawah supervisi pendidik klinis', JSON_ARRAY('dashboard.lihat'), 1),
  ('PENELITI', 'Peneliti', 10, 'Registrasi penelitian & akses dataset RM tersamar yang disetujui', JSON_ARRAY('dashboard.lihat'), 1);

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'audit_klinis.isi') WHERE kode IN ('KOMITE_MEDIK', 'KOMITE_MUTU') AND NOT JSON_CONTAINS(izin, '"audit_klinis.isi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'audit_klinis.kelola') WHERE kode IN ('KOMITE_MEDIK', 'KOMITE_MUTU') AND NOT JSON_CONTAINS(izin, '"audit_klinis.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'audit_klinis.lihat') WHERE kode IN ('KOMITE_MEDIK', 'KOMITE_MUTU', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"audit_klinis.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'dosis_radiasi.catat') WHERE kode IN ('RADIOLOGI') AND NOT JSON_CONTAINS(izin, '"dosis_radiasi.catat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'dosis_radiasi.kelola') WHERE kode IN ('RADIOLOGI') AND NOT JSON_CONTAINS(izin, '"dosis_radiasi.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'dosis_radiasi.lihat') WHERE kode IN ('KOMITE_MEDIK', 'KOMITE_MUTU', 'MANAJEMEN', 'DOKTER', 'RADIOLOGI', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"dosis_radiasi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mutu.lihat') WHERE kode IN ('KOMITE_MEDIK') AND NOT JSON_CONTAINS(izin, '"mutu.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'oppe.diri') WHERE kode IN ('DOKTER', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"oppe.diri"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'oppe.kelola') WHERE kode IN ('KOMITE_MEDIK') AND NOT JSON_CONTAINS(izin, '"oppe.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'oppe.lihat') WHERE kode IN ('KOMITE_MEDIK', 'KOMITE_MUTU', 'MANAJEMEN', 'SDM') AND NOT JSON_CONTAINS(izin, '"oppe.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'oppe.nilai_sejawat') WHERE kode IN ('KOMITE_MEDIK', 'DOKTER', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"oppe.nilai_sejawat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pendidikan.kelola') WHERE kode IN ('ADMIN', 'SDM') AND NOT JSON_CONTAINS(izin, '"pendidikan.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pendidikan.lihat') WHERE kode IN ('KOMITE_MEDIK', 'MANAJEMEN', 'ADMIN', 'SDM') AND NOT JSON_CONTAINS(izin, '"pendidikan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pendidikan.logbook') WHERE kode IN ('PESERTA_DIDIK') AND NOT JSON_CONTAINS(izin, '"pendidikan.logbook"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pendidikan.verifikasi') WHERE kode IN ('DOKTER', 'PERAWAT', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"pendidikan.verifikasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penelitian.ajukan') WHERE kode IN ('DOKTER', 'PERAWAT', 'PENELITI', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"penelitian.ajukan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penelitian.akses_data') WHERE kode IN ('PENELITI') AND NOT JSON_CONTAINS(izin, '"penelitian.akses_data"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penelitian.kelola') WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"penelitian.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penelitian.lihat') WHERE kode IN ('KOMITE_MEDIK', 'KOMITE_MUTU', 'MANAJEMEN', 'ADMIN', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"penelitian.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penelitian.setujui') WHERE kode IN ('MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"penelitian.setujui"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra_sirs.ekspor') WHERE kode IN ('TIM_PPRA', 'LAB') AND NOT JSON_CONTAINS(izin, '"ppra_sirs.ekspor"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra_sirs.lihat') WHERE kode IN ('KOMITE_MEDIK', 'KOMITE_MUTU', 'MANAJEMEN', 'TIM_PPRA', 'KEPALA_FARMASI', 'LAB', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"ppra_sirs.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
