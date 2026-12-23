-- Pencarian pasien dengan nomor HP (Data Pasien, wizard pendaftaran, daftar kunjungan).
-- Nomor HP disimpan E.164 (+62812…); pencarian mencocokkan beberapa bentuk (E.164, 0812…, 62812…)
-- dengan `no_hp IN (...)` → butuh indeks agar tidak memindai seluruh tabel pasien. Idempoten.
SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pasien' AND INDEX_NAME = 'idx_pasien_no_hp');
SET @sql := IF(@ada = 0, 'ALTER TABLE pasien ADD INDEX idx_pasien_no_hp (no_hp)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
