-- =============================================================================
-- 732 — IZIN PAKET F2 (anggaran/RKAP/RBA, laporan SAP BLU/BLUD & SP3B, patient-level costing)
-- Database BARU memperoleh izin dari database/seeds/izin-peran/keuangan-blu.js; migrasi ini untuk
-- database yang SUDAH berjalan. Pemisahan tugas anggaran: KEUANGAN menyusun & memverifikasi,
-- MANAJEMEN mengesahkan.
-- =============================================================================
SET NAMES utf8mb4;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'blu.lihat') WHERE kode IN ('KEUANGAN', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"blu.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'blu.kelola') WHERE kode IN ('KEUANGAN') AND NOT JSON_CONTAINS(izin, '"blu.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'blu.sp3b') WHERE kode IN ('KEUANGAN') AND NOT JSON_CONTAINS(izin, '"blu.sp3b"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'anggaran.lihat') WHERE kode IN ('KEUANGAN', 'MANAJEMEN', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"anggaran.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'anggaran.susun') WHERE kode IN ('KEUANGAN') AND NOT JSON_CONTAINS(izin, '"anggaran.susun"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'anggaran.verifikasi') WHERE kode IN ('KEUANGAN') AND NOT JSON_CONTAINS(izin, '"anggaran.verifikasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'anggaran.setujui') WHERE kode IN ('MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"anggaran.setujui"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'costing.lihat') WHERE kode IN ('KEUANGAN', 'MANAJEMEN', 'KODER') AND NOT JSON_CONTAINS(izin, '"costing.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'costing.rinci') WHERE kode IN ('KEUANGAN') AND NOT JSON_CONTAINS(izin, '"costing.rinci"') AND NOT JSON_CONTAINS(izin, '"*"');
