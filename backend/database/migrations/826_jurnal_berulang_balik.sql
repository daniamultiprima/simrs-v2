-- =============================================================================
-- 826 — JURNAL BERULANG & JURNAL BALIK OTOMATIS (akuntansi/jurnal-berulang.js)
--
--  BALIK OTOMATIS : jurnal manual (UMUM / PENYESUAIAN) boleh diberi `balik_tanggal`. Setelah POSTED, pada tanggal
--                   itu dibuat jurnal kebalikan (sumber BALIK_OTOMATIS) — jurnal asal TETAP POSTED (beda dengan
--                   pembatalan). Dipakai untuk akrual akhir bulan yang dibalik awal bulan berikutnya.
--                   `jurnal_balik_id` diisi sekali & tidak pernah dikosongkan → jurnal balik tidak dibuat dua kali,
--                   walau jurnal baliknya kemudian dibatalkan.
--  BERULANG       : templat jurnal (sewa, gaji tetap, amortisasi, akrual) yang dibuat otomatis tiap periode.
--                   Templat wajib disetujui pengguna lain (akuntansi.setujui) sebelum AKTIF; jurnal yang dibuat
--                   langsung POSTED (penyetuju templat = penyetuju jurnal) atau DIAJUKAN bila `perlu_persetujuan`.
--                   Satu tanggal jadwal = satu baris `jurnal_berulang_jalan` (UNIQUE) → tidak ganda.
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jurnal' AND COLUMN_NAME = 'balik_tanggal');
SET @sql := IF(@ada = 0, 'ALTER TABLE jurnal ADD COLUMN balik_tanggal DATE NULL COMMENT ''Tanggal jurnal kebalikan otomatis'' AFTER jurnal_asal_id, ADD COLUMN jurnal_balik_id BIGINT UNSIGNED NULL COMMENT ''Jurnal kebalikan otomatis yang sudah dibuat'' AFTER balik_tanggal, ADD INDEX idx_jurnal_balik (status, balik_tanggal)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

CREATE TABLE IF NOT EXISTS jurnal_berulang (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama               VARCHAR(150) NOT NULL,
  jenis              ENUM('UMUM','PENYESUAIAN') NOT NULL DEFAULT 'UMUM',
  keterangan         VARCHAR(255) NOT NULL COMMENT 'Boleh memuat {bulan} {periode} {tanggal}',
  frekuensi          ENUM('MINGGUAN','BULANAN','TRIWULANAN','TAHUNAN') NOT NULL DEFAULT 'BULANAN',
  hari_ke            TINYINT      NOT NULL DEFAULT 1 COMMENT 'Bulanan/triwulanan/tahunan: tgl 1–28, 0 = akhir bulan; mingguan: 1 = Senin … 7 = Minggu',
  mulai              DATE         NOT NULL,
  berakhir           DATE         NULL,
  berikut            DATE         NULL COMMENT 'Tanggal jadwal berikutnya (diisi saat disetujui)',
  balik_otomatis     TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Jurnal yang dibuat dibalik otomatis tanggal 1 bulan berikutnya',
  perlu_persetujuan  TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = jurnal dibuat DIAJUKAN, bukan langsung POSTED',
  total              DECIMAL(16,2) NOT NULL DEFAULT 0,
  status             ENUM('DRAFT','DIAJUKAN','AKTIF','NONAKTIF','DITOLAK','SELESAI') NOT NULL DEFAULT 'DRAFT',
  dibuat_oleh        BIGINT UNSIGNED NULL,
  disetujui_oleh     BIGINT UNSIGNED NULL,
  disetujui_at       DATETIME     NULL,
  catatan_review     VARCHAR(255) NULL,
  galat_terakhir     VARCHAR(500) NULL,
  jalan_terakhir     DATETIME     NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_jb_jadwal (status, berikut)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jurnal_berulang_baris (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  berulang_id  BIGINT UNSIGNED NOT NULL,
  urutan       SMALLINT     NOT NULL DEFAULT 0,
  akun_id      BIGINT UNSIGNED NOT NULL,
  unit_id      BIGINT UNSIGNED NULL,
  debit        DECIMAL(16,2) NOT NULL DEFAULT 0,
  kredit       DECIMAL(16,2) NOT NULL DEFAULT 0,
  keterangan   VARCHAR(255) NULL,
  KEY idx_jbb (berulang_id),
  CONSTRAINT fk_jbb_berulang FOREIGN KEY (berulang_id) REFERENCES jurnal_berulang(id) ON DELETE CASCADE,
  CONSTRAINT fk_jbb_akun FOREIGN KEY (akun_id) REFERENCES akun(id),
  CONSTRAINT chk_jbb_nilai CHECK (debit >= 0 AND kredit >= 0 AND NOT (debit > 0 AND kredit > 0) AND (debit > 0 OR kredit > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jurnal_berulang_jalan (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  berulang_id  BIGINT UNSIGNED NOT NULL,
  tanggal      DATE         NOT NULL,
  jurnal_id    BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_jbj (berulang_id, tanggal),
  CONSTRAINT fk_jbj_berulang FOREIGN KEY (berulang_id) REFERENCES jurnal_berulang(id) ON DELETE CASCADE,
  CONSTRAINT fk_jbj_jurnal FOREIGN KEY (jurnal_id) REFERENCES jurnal(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
