-- =============================================================================
-- 634 — IZIN PERAN: Manajemen Bed, Kepatuhan KRIS, MPP (P1-07, P1-08, P2-03)
--   bed.lihat / bed.permintaan / bed.kebersihan / bed.pulang · kris.lihat / kris.kelola · mpp.lihat / mpp.tulis
--   Peran baru: MPP (Manajer Pelayanan Pasien) & PETUGAS_KEBERSIHAN (housekeeping bed).
--   Union idempoten — penyesuaian izin oleh Admin RS tidak dihapus. Untuk database baru,
--   pemberian yang sama dilakukan database/seeds/seed.js (blok "1e").
-- =============================================================================
SET NAMES utf8mb4;

INSERT IGNORE INTO peran (kode, nama, level, deskripsi, izin, is_sistem) VALUES
  ('MPP', 'Manajer Pelayanan Pasien (MPP)', 40, 'Skrining, asesmen, perencanaan & monitoring kasus; discharge planning', JSON_ARRAY('dashboard.lihat', 'pasien.lihat', 'rme.lihat', 'rawat_inap.lihat', 'bed.lihat', 'bed.pulang', 'mpp.lihat', 'mpp.tulis'), 1),
  ('PETUGAS_KEBERSIHAN', 'Petugas Kebersihan Ruang Rawat', 40, 'Tugas kebersihan bed (housekeeping) & status siap pakai', JSON_ARRAY('dashboard.lihat', 'bed.lihat', 'bed.kebersihan'), 1);

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.lihat') WHERE kode = 'PENDAFTARAN' AND NOT JSON_CONTAINS(izin, '"bed.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.permintaan') WHERE kode = 'PENDAFTARAN' AND NOT JSON_CONTAINS(izin, '"bed.permintaan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.lihat') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"bed.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.permintaan') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"bed.permintaan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.pulang') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"bed.pulang"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mpp.lihat') WHERE kode = 'DOKTER' AND NOT JSON_CONTAINS(izin, '"mpp.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.lihat') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"bed.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.permintaan') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"bed.permintaan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.kebersihan') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"bed.kebersihan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.pulang') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"bed.pulang"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mpp.lihat') WHERE kode = 'PERAWAT' AND NOT JSON_CONTAINS(izin, '"mpp.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.lihat') WHERE kode = 'KEPALA_UNIT' AND NOT JSON_CONTAINS(izin, '"bed.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.pulang') WHERE kode = 'KEPALA_UNIT' AND NOT JSON_CONTAINS(izin, '"bed.pulang"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kris.lihat') WHERE kode = 'KEPALA_UNIT' AND NOT JSON_CONTAINS(izin, '"kris.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mpp.lihat') WHERE kode = 'KEPALA_UNIT' AND NOT JSON_CONTAINS(izin, '"mpp.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mpp.tulis') WHERE kode = 'KEPALA_UNIT' AND NOT JSON_CONTAINS(izin, '"mpp.tulis"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.lihat') WHERE kode = 'MANAJEMEN' AND NOT JSON_CONTAINS(izin, '"bed.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kris.lihat') WHERE kode = 'MANAJEMEN' AND NOT JSON_CONTAINS(izin, '"kris.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mpp.lihat') WHERE kode = 'MANAJEMEN' AND NOT JSON_CONTAINS(izin, '"mpp.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kris.lihat') WHERE kode = 'KOMITE_MUTU' AND NOT JSON_CONTAINS(izin, '"kris.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mpp.lihat') WHERE kode = 'KOMITE_MUTU' AND NOT JSON_CONTAINS(izin, '"mpp.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kris.lihat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"kris.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kris.kelola') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"kris.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.lihat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"bed.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.permintaan') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"bed.permintaan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.kebersihan') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"bed.kebersihan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bed.pulang') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"bed.pulang"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mpp.lihat') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"mpp.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mpp.tulis') WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"mpp.tulis"') AND NOT JSON_CONTAINS(izin, '"*"');
