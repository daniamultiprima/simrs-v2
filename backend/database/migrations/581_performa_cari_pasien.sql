-- =============================================================================
-- 581 — CARI NAMA PASIEN: indeks penutup (nama, deleted_at)  (lihat docs/PERFORMA.md)
--
-- `p.nama LIKE '%teks%' AND p.deleted_at IS NULL` dievaluasi langsung pada indeks sempit ini
-- (±10 MB untuk 200 rb pasien) alih-alih memindai baris pasien yang lebar. Menggantikan
-- idx_pasien_nama (nama) — awalan yang sama, jadi urut/awalan nama tetap terlayani.
-- FULLTEXT ngram dari versi awal 580 (bila sempat dibuat) dilepas: frasa ngram dengan bigram
-- umum ("an", "in") justru lebih lambat daripada pindai indeks penutup.
-- Idempoten (dijaga information_schema).
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pasien' AND INDEX_NAME = 'idx_pasien_nama_hapus');
SET @sql := IF(@ada = 0, 'ALTER TABLE pasien ADD INDEX idx_pasien_nama_hapus (nama, deleted_at)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pasien' AND INDEX_NAME = 'idx_pasien_nama');
SET @sql := IF(@ada > 0, 'ALTER TABLE pasien DROP INDEX idx_pasien_nama', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pasien' AND INDEX_NAME = 'ft_pasien_nama');
SET @sql := IF(@ada > 0, 'ALTER TABLE pasien DROP INDEX ft_pasien_nama', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
