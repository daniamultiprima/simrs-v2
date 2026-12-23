-- =============================================================================
-- 582 — Sidik jari cache laporan keuangan (modules/akuntansi/cache-saldo.js)
--
-- Cache agregat jurnal divalidasi dengan MAX(jurnal.updated_at) di setiap permintaan →
-- indeks pada updated_at membuatnya O(1) (tanpa indeks: pindai ±600 rb jurnal).
-- Idempoten (dijaga information_schema).
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jurnal' AND INDEX_NAME = 'idx_jurnal_update');
SET @sql := IF(@ada = 0, 'ALTER TABLE jurnal ADD INDEX idx_jurnal_update (updated_at)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
