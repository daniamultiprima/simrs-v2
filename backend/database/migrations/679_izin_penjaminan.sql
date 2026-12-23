-- =============================================================================
-- 679 — IZIN PENJAMINAN LANJUTAN (N1-09, N2-03 s.d. N2-06)
--
-- Izin baru (config/permissions/penjaminan.js) diberikan ke peran bawaan untuk DATABASE YANG
-- SUDAH BERJALAN (database baru: database/seeds/izin-peran/penjaminan.js).
-- =============================================================================
SET NAMES utf8mb4;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penjaminan.lihat') WHERE kode = 'PENDAFTARAN' AND NOT JSON_CONTAINS(izin, '"penjaminan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penjaminan.kelola') WHERE kode = 'PENDAFTARAN' AND NOT JSON_CONTAINS(izin, '"penjaminan.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penjaminan.lihat') WHERE kode = 'KASIR' AND NOT JSON_CONTAINS(izin, '"penjaminan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penjaminan.lihat') WHERE kode = 'KEUANGAN' AND NOT JSON_CONTAINS(izin, '"penjaminan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penjaminan.kelola') WHERE kode = 'KEUANGAN' AND NOT JSON_CONTAINS(izin, '"penjaminan.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penjaminan.alat_bantu') WHERE kode = 'KEUANGAN' AND NOT JSON_CONTAINS(izin, '"penjaminan.alat_bantu"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penjaminan.lihat') WHERE kode = 'KODER' AND NOT JSON_CONTAINS(izin, '"penjaminan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penjaminan.kelola') WHERE kode = 'KODER' AND NOT JSON_CONTAINS(izin, '"penjaminan.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penjaminan.alat_bantu') WHERE kode = 'KODER' AND NOT JSON_CONTAINS(izin, '"penjaminan.alat_bantu"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'penjaminan.lihat') WHERE kode = 'MANAJEMEN' AND NOT JSON_CONTAINS(izin, '"penjaminan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
