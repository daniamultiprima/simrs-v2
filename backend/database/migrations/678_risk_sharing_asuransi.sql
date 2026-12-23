-- =============================================================================
--  678 — RISK SHARING ASURANSI KESEHATAN SWASTA (N2-05)
--
--  Dasar: POJK 36/2025 (berlaku 22 Maret 2026) — produk asuransi kesehatan komersial wajib
--  memuat porsi risiko yang ditanggung pemegang polis/peserta (co-payment) paling sedikit 5% dari
--  total klaim, dengan batas maksimum Rp300.000 per klaim rawat jalan dan Rp3.000.000 per klaim
--  rawat inap. Nilai dapat diatur per kontrak dan per produk/tingkat peserta (NULL = ikut kontrak).
--  NONAKTIF secara bawaan (rs_aktif = 0) → kontrak lama berperilaku sama persis.
--  Dihitung otomatis saat tagihan difinalkan: porsi risiko dialihkan dari bagian ditanggung
--  asuransi ke bagian pasien (kontrak.calc.js → hitungKontrak, rincian.risk_sharing).
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kontrak_penjamin' AND COLUMN_NAME = 'rs_aktif');
SET @sql := IF(@ada = 0, "ALTER TABLE kontrak_penjamin
  ADD COLUMN rs_aktif TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Risk sharing peserta (POJK 36/2025) aktif' AFTER plafon_tahunan,
  ADD COLUMN rs_persen DECIMAL(5,2) NOT NULL DEFAULT 5.00 COMMENT 'Porsi peserta (% dari klaim)' AFTER rs_aktif,
  ADD COLUMN rs_maks_rj DECIMAL(14,2) NULL DEFAULT 300000 COMMENT 'Maks. porsi peserta per klaim rawat jalan/IGD (NULL = tanpa batas)' AFTER rs_persen,
  ADD COLUMN rs_maks_ri DECIMAL(14,2) NULL DEFAULT 3000000 COMMENT 'Maks. porsi peserta per klaim rawat inap (NULL = tanpa batas)' AFTER rs_maks_rj,
  ADD COLUMN rs_berlaku_mulai DATE NOT NULL DEFAULT '2026-03-22' COMMENT 'Berlaku untuk kunjungan sejak tanggal ini' AFTER rs_maks_ri,
  ADD CONSTRAINT chk_kontrak_rs CHECK (rs_persen BETWEEN 0 AND 100 AND (rs_maks_rj IS NULL OR rs_maks_rj >= 0) AND (rs_maks_ri IS NULL OR rs_maks_ri >= 0))", 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kontrak_tingkat' AND COLUMN_NAME = 'rs_persen');
SET @sql := IF(@ada = 0, "ALTER TABLE kontrak_tingkat
  ADD COLUMN rs_persen DECIMAL(5,2) NULL COMMENT 'Override risk sharing per produk (NULL = ikut kontrak)' AFTER plafon_tahunan,
  ADD COLUMN rs_maks_rj DECIMAL(14,2) NULL AFTER rs_persen,
  ADD COLUMN rs_maks_ri DECIMAL(14,2) NULL AFTER rs_maks_rj,
  ADD CONSTRAINT chk_ktingkat_rs CHECK ((rs_persen IS NULL OR rs_persen BETWEEN 0 AND 100) AND (rs_maks_rj IS NULL OR rs_maks_rj >= 0) AND (rs_maks_ri IS NULL OR rs_maks_ri >= 0))", 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
