-- =============================================================================
-- 654 — IZIN FARMASI KLINIS & KESELAMATAN OBAT (alergi, formularium, PPRA, MESO, PTO, UDD, PROGNAS)
--
-- Izin baru (config/permissions/farmasi-klinis.js) diberikan ke peran bawaan untuk DATABASE
-- YANG SUDAH BERJALAN (database baru memperolehnya dari database/seeds/seed.js, blok 1c-bis).
-- Peran baru TIM_PPRA: memutuskan permintaan antibiotik Reserve (ppra.setujui) — dikelola
-- Super Admin (pemisahan tugas: peresep ≠ pemberi persetujuan).
-- =============================================================================
INSERT IGNORE INTO peran (kode, nama, level, deskripsi, izin, is_sistem) VALUES
  ('TIM_PPRA', 'Tim PPRA', 40, 'Program Pengendalian Resistensi Antimikroba: persetujuan antibiotik Reserve, evaluasi Gyssens',
   JSON_ARRAY('dashboard.lihat', 'pasien.lihat', 'rme.lihat', 'alergi.lihat', 'formularium.lihat', 'ppra.lihat', 'ppra.setujui', 'ppra.evaluasi', 'prognas.lihat', 'laporan.lihat'), 1);

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.lihat') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"alergi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.catat') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"alergi.catat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.verifikasi') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"alergi.verifikasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'formularium.lihat') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"formularium.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.lihat') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"ppra.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.ajukan') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"ppra.ajukan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lihat') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"meso.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lapor') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"meso.lapor"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pto.lihat') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"pto.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.lihat') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"alergi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.catat') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"alergi.catat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lihat') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"meso.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lapor') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"meso.lapor"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'udd.lihat') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"udd.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'udd.terima') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"udd.terima"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.lihat') WHERE kode = 'PENDAFTARAN' AND NOT JSON_CONTAINS(izin, '"alergi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.catat') WHERE kode = 'PENDAFTARAN' AND NOT JSON_CONTAINS(izin, '"alergi.catat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.lihat') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"alergi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.catat') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"alergi.catat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.verifikasi') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"alergi.verifikasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'formularium.lihat') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"formularium.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.lihat') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"ppra.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.evaluasi') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"ppra.evaluasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lihat') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"meso.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lapor') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"meso.lapor"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.kelola') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"meso.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pto.lihat') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"pto.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pto.tulis') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"pto.tulis"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'udd.lihat') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"udd.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'udd.siapkan') WHERE kode = 'APOTEKER' AND NOT JSON_CONTAINS(izin, '"udd.siapkan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.lihat') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"alergi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.catat') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"alergi.catat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.verifikasi') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"alergi.verifikasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'formularium.lihat') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"formularium.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'formularium.kelola') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"formularium.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.lihat') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"ppra.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.evaluasi') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"ppra.evaluasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.kelola') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"ppra.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lihat') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"meso.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lapor') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"meso.lapor"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.kelola') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"meso.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pto.lihat') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"pto.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pto.tulis') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"pto.tulis"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'udd.lihat') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"udd.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'udd.siapkan') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"udd.siapkan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'prognas.lihat') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"prognas.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'prognas.ekspor') WHERE kode = 'KEPALA_FARMASI' AND NOT JSON_CONTAINS(izin, '"prognas.ekspor"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.lihat') WHERE kode = 'NUTRISIONIS' AND NOT JSON_CONTAINS(izin, '"alergi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'prognas.lihat') WHERE kode = 'NUTRISIONIS' AND NOT JSON_CONTAINS(izin, '"prognas.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.lihat') WHERE kode = 'REKAM_MEDIS' AND NOT JSON_CONTAINS(izin, '"alergi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'prognas.lihat') WHERE kode = 'REKAM_MEDIS' AND NOT JSON_CONTAINS(izin, '"prognas.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'prognas.ekspor') WHERE kode = 'REKAM_MEDIS' AND NOT JSON_CONTAINS(izin, '"prognas.ekspor"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.lihat') WHERE kode = 'KOMITE_MUTU' AND NOT JSON_CONTAINS(izin, '"ppra.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lihat') WHERE kode = 'KOMITE_MUTU' AND NOT JSON_CONTAINS(izin, '"meso.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'prognas.lihat') WHERE kode = 'KOMITE_MUTU' AND NOT JSON_CONTAINS(izin, '"prognas.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.lihat') WHERE kode = 'MANAJEMEN' AND NOT JSON_CONTAINS(izin, '"ppra.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'prognas.lihat') WHERE kode = 'MANAJEMEN' AND NOT JSON_CONTAINS(izin, '"prognas.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.lihat') WHERE kode = 'KEPALA_UNIT' AND NOT JSON_CONTAINS(izin, '"alergi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.lihat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"alergi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.catat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"alergi.catat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'alergi.verifikasi') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"alergi.verifikasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'formularium.lihat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"formularium.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'formularium.kelola') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"formularium.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.lihat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"ppra.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.ajukan') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"ppra.ajukan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.evaluasi') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"ppra.evaluasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ppra.kelola') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"ppra.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lihat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"meso.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.lapor') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"meso.lapor"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'meso.kelola') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"meso.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pto.lihat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"pto.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pto.tulis') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"pto.tulis"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'udd.lihat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"udd.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'udd.siapkan') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"udd.siapkan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'udd.terima') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"udd.terima"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'prognas.lihat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"prognas.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'prognas.ekspor') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"prognas.ekspor"') AND NOT JSON_CONTAINS(izin, '"*"');
