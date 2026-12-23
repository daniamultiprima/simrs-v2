-- =============================================================================
-- 672 — BERITA ACARA KELENGKAPAN BERKAS & DENDA KETERLAMBATAN BAYAR BPJS (ANALISIS-GAP-2026-NOV N2-02)
--
-- Dasar: Perpres 82/2018 tentang Jaminan Kesehatan — BPJS Kesehatan wajib membayar FKRTL paling
-- lambat 15 hari sejak dokumen klaim diterima lengkap (dibuktikan Berita Acara kelengkapan berkas);
-- bila terlambat, BPJS wajib membayar ganti rugi 1% dari jumlah yang harus dibayarkan untuk setiap
-- 1 bulan keterlambatan. Jumlah hari, jenis hari (kerja/kalender), persentase & cara hitung bulan
-- disimpan sebagai ATURAN YANG DAPAT DIKONFIGURASI (pengaturan 'klaim_lanjut'.denda) — verifikasi
-- terhadap teks Perpres & PKS yang berlaku di RS sebelum dipakai untuk penagihan.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS klaim_ba (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_ba              VARCHAR(60)  NOT NULL COMMENT 'Nomor Berita Acara kelengkapan berkas dari BPJS',
  tgl_ba             DATE         NOT NULL COMMENT 'Tanggal dokumen klaim dinyatakan lengkap',
  jenis_rawat        ENUM('RJ','RI','SEMUA') NOT NULL DEFAULT 'SEMUA',
  periode            CHAR(7)      NULL COMMENT 'Bulan pelayanan YYYY-MM',
  keterangan         VARCHAR(500) NULL,
  denda_diterima     DECIMAL(14,2) NULL COMMENT 'Ganti rugi keterlambatan yang benar-benar dibayar BPJS',
  tgl_denda_diterima DATE         NULL,
  created_by         BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_klaim_ba_no (no_ba),
  KEY idx_klaim_ba_tgl (tgl_ba),
  CONSTRAINT fk_klaim_ba_oleh FOREIGN KEY (created_by) REFERENCES pengguna(id),
  CONSTRAINT chk_klaim_ba_periode CHECK (periode IS NULL OR periode REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'klaim' AND COLUMN_NAME = 'ba_id');
SET @sql := IF(@ada = 0, "ALTER TABLE klaim
  ADD COLUMN ba_id BIGINT UNSIGNED NULL COMMENT 'Berita Acara kelengkapan berkas (klaim_ba)',
  ADD KEY idx_klaim_ba (ba_id),
  ADD CONSTRAINT fk_klaim_ba FOREIGN KEY (ba_id) REFERENCES klaim_ba(id)", 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
