-- =============================================================================
-- 723 — IZIN REGISTRI IMPLAN & RECALL ALKES (N2-38)
--
-- Izin baru (config/permissions/implan.js) untuk DATABASE YANG SUDAH BERJALAN; database baru
-- memperolehnya dari database/seeds/izin-peran/implan.js. Penarikan (recall) alat kesehatan/implan
-- butuh daftar pasien penerima per GTIN/lot/seri (praktik GS1 Healthcare / UDI) — dikoordinasikan
-- Komite Mutu & Instalasi Farmasi (pengelola alkes, BMHP), dipantau Manajemen.
-- Peran berizin "*" (Super Admin) dilewati; idempoten (JSON_CONTAINS).
-- =============================================================================
SET NAMES utf8mb4;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'implan.lihat') WHERE kode IN ('KOMITE_MUTU', 'KEPALA_FARMASI', 'MANAJEMEN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"implan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'implan.ekspor') WHERE kode IN ('KOMITE_MUTU', 'KEPALA_FARMASI', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"implan.ekspor"') AND NOT JSON_CONTAINS(izin, '"*"');
