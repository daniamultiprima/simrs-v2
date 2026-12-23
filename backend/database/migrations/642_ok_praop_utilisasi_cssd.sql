-- =============================================================================
-- 642 — KAMAR OPERASI: CHECKLIST PRA-OPERASI, WAKTU MASUK/KELUAR OK, KETERTELUSURAN CSSD (P2-04)
--
-- jadwal_operasi.pra_operasi : checklist kesiapan pra-operasi & serah terima ruangan → OK
--                              (JSON: butir, puasa, penyerah, penerima, waktu). Pelengkap WHO
--                              Surgical Safety Checklist (Sign In/Time Out/Sign Out) yang sudah ada.
-- jadwal_operasi.masuk_ok_at / keluar_ok_at : pasien masuk & keluar kamar operasi ("wheels in/out")
--                              → dasar utilisasi ruang, turnover, dan ketepatan mulai kasus pertama.
-- ok_paket_steril            : paket CSSD (cssd_paket) yang dipindai/dipakai pada operasi pasien.
--                              Satu paket steril hanya untuk SATU operasi (UNIQUE paket_id).
--                              Recall load (indikator biologis gagal) → daftar pasien terdampak.
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jadwal_operasi' AND COLUMN_NAME = 'pra_operasi');
SET @sql := IF(@ada = 0,
  "ALTER TABLE jadwal_operasi ADD COLUMN pra_operasi JSON NULL COMMENT 'Checklist pra-operasi & serah terima ruangan → OK' AFTER checklist",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jadwal_operasi' AND COLUMN_NAME = 'masuk_ok_at');
SET @sql := IF(@ada = 0,
  "ALTER TABLE jadwal_operasi ADD COLUMN masuk_ok_at DATETIME NULL COMMENT 'Pasien masuk kamar operasi (wheels in)' AFTER insisi_at, ADD COLUMN keluar_ok_at DATETIME NULL COMMENT 'Pasien keluar kamar operasi (wheels out)' AFTER selesai_at",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

CREATE TABLE IF NOT EXISTS ok_paket_steril (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jadwal_id    BIGINT UNSIGNED NOT NULL,
  paket_id     BIGINT UNSIGNED NOT NULL,
  dipindai_at  DATETIME     NOT NULL,
  dipindai_oleh BIGINT UNSIGNED NULL,
  catatan      VARCHAR(255) NULL,
  UNIQUE KEY uq_ok_paket (paket_id),
  KEY idx_ok_paket_jadwal (jadwal_id),
  CONSTRAINT fk_ok_paket_jadwal FOREIGN KEY (jadwal_id) REFERENCES jadwal_operasi(id),
  CONSTRAINT fk_ok_paket_paket FOREIGN KEY (paket_id) REFERENCES cssd_paket(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
