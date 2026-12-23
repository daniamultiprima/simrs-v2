-- =============================================================================
-- 233 — PEMETAAN DATA untuk RL SIRS 6.3
--   layanan.rl_baris           → RL 3.11 Gigi & Mulut, 3.13 Rehab Medik, 3.14 Pelayanan Khusus,
--                                 3.15 Kesehatan Jiwa. Format "<formulir>:<no baris>", mis. "RL3.13:2.1".
--                                 Diisi admin master data per layanan (Master → Layanan & Tindakan).
--   laporan_operasi.golongan_operasi / spesialisasi_rl → RL 3.12 Pembedahan.
--   barang.is_generik          → RL 3.17 / 3.18 golongan obat (NULL = tebakan: nama dagang diawali nama generik).
-- Setiap ADD COLUMN dijaga information_schema supaya aman dijalankan ulang.
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'layanan' AND COLUMN_NAME = 'rl_baris');
SET @sql := IF(@ada = 0,
  "ALTER TABLE layanan ADD COLUMN rl_baris VARCHAR(20) NULL COMMENT 'Pemetaan baris RL SIRS 6.3, mis. RL3.13:2.1' AFTER icd9_kode, ADD KEY idx_layanan_rl_baris (rl_baris)",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'laporan_operasi' AND COLUMN_NAME = 'golongan_operasi');
SET @sql := IF(@ada = 0,
  "ALTER TABLE laporan_operasi ADD COLUMN golongan_operasi ENUM('KHUSUS','BESAR','SEDANG','KECIL') NULL COMMENT 'Golongan operasi (RL 3.12; kebijakan RS)' AFTER icd9_kode",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'laporan_operasi' AND COLUMN_NAME = 'spesialisasi_rl');
SET @sql := IF(@ada = 0,
  "ALTER TABLE laporan_operasi ADD COLUMN spesialisasi_rl ENUM('BEDAH','OBGIN','BEDAH_SARAF','THT','MATA','KULIT_KELAMIN','GIGI_MULUT','BEDAH_ANAK','KARDIOVASKULAR','ORTHOPEDI','THORAKS','DIGESTIF','UROLOGI','BEDAH_SARAF_STROKE','KANKER','LAIN') NULL COMMENT 'Spesialisasi baris RL 3.12' AFTER golongan_operasi",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barang' AND COLUMN_NAME = 'is_generik');
SET @sql := IF(@ada = 0,
  "ALTER TABLE barang ADD COLUMN is_generik TINYINT(1) NULL COMMENT 'Obat generik (RL 3.17/3.18); NULL = otomatis dari nama' AFTER is_fornas",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Bawaan pemetaan: layanan berkategori ENDOSKOPI / HEMODIALISA → RL 3.14 baris 4 / 5 (bisa diubah admin).
UPDATE layanan SET rl_baris = 'RL3.14:4' WHERE rl_baris IS NULL AND kategori = 'ENDOSKOPI';
UPDATE layanan SET rl_baris = 'RL3.14:5' WHERE rl_baris IS NULL AND kategori = 'HEMODIALISA';
