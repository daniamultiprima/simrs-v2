-- =============================================================================
-- 810 — Fase SATUSEHAT KIA_LANJUT: Antenatal Care & nifas (use case ANC_PNC, data migrasi 805) dan
--       Bayi Baru Lahir — sampel SHK, vitamin K1, kunjungan neonatal (use case BBL, data migrasi 806).
--       Builder: modules/satusehat/builders/kia-lanjut.js. Kedua use case NONAKTIF bawaan sampai diuji
--       di sandbox SATUSEHAT (kode kustom ANC, system EpisodeOfCare, ekstensi Specimen).
-- Idempoten.
-- =============================================================================
SET NAMES utf8mb4;

SET @ct := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'satusehat_antrian' AND COLUMN_NAME = 'resource');
SET @ct := IF(INSTR(@ct, "'KIA_LANJUT'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'KIA_LANJUT')"), @ct);
SET @sql := CONCAT('ALTER TABLE satusehat_antrian MODIFY COLUMN resource ', @ct, ' NOT NULL');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

INSERT IGNORE INTO satusehat_usecase (kode, aktif) VALUES ('ANC_PNC', 0), ('BBL', 0);
