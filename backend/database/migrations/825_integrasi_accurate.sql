-- =============================================================================
-- 825 — INTEGRASI ACCURATE ONLINE (berkas Excel/CSV, tanpa API)
--
--  EKSPOR  SIMRS → Accurate : jurnal efektif (POSTED/DIBATALKAN + pembaliknya) dibuat menjadi berkas yang diimpor
--          lewat Accurate: Buku Besar → Jurnal Umum → Impor Data → Impor dari File. Setiap jurnal yang sudah masuk
--          batch ditandai (accurate_ekspor_jurnal, UNIQUE jurnal_id) → tidak mungkin terekspor dua kali, dan jurnal
--          bertanggal mundur (posting ulang / koreksi) tetap terjaring di batch berikutnya.
--          Tidak diekspor: jurnal PENUTUP (Accurate menutup laba-rugi sendiri), jurnal hasil impor dari Accurate
--          beserta pembaliknya (mencegah putaran ganda), dan — kecuali dipilih — jurnal SALDO_AWAL.
--  IMPOR   Accurate → SIMRS : berkas jurnal dari Accurate dibuat menjadi jurnal sumber IMPOR_ACCURATE berstatus
--          DRAFT/DIAJUKAN — tetap melewati persetujuan jurnal (pemisahan tugas). No. bukti yang sama tidak bisa
--          diimpor dua kali (UNIQUE no_bukti; baris terhapus otomatis bila jurnal DRAFT-nya dihapus).
--  akun_accurate: pemetaan akun SIMRS → No. Akun Accurate (kosong = pakai kode SIMRS bila diizinkan pengaturan).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS akun_accurate (
  akun_id     BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  no_akun     VARCHAR(30)  NOT NULL,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_aa_no (no_akun),
  CONSTRAINT fk_aa_akun FOREIGN KEY (akun_id) REFERENCES akun(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accurate_ekspor (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_batch         VARCHAR(30)  NOT NULL UNIQUE,
  dari             DATE         NOT NULL,
  sampai           DATE         NOT NULL,
  mode             ENUM('TRANSAKSI','RINGKAS') NOT NULL,
  saldo_awal       TINYINT(1)   NOT NULL DEFAULT 0,
  jumlah_jurnal    INT          NOT NULL DEFAULT 0 COMMENT 'Jurnal SIMRS yang tercakup',
  jumlah_bukti     INT          NOT NULL DEFAULT 0 COMMENT 'Bukti jurnal di berkas Accurate',
  jumlah_baris     INT          NOT NULL DEFAULT 0,
  total            DECIMAL(18,2) NOT NULL DEFAULT 0,
  kolom            JSON         NOT NULL COMMENT 'Judul kolom berkas (snapshot pengaturan)',
  baris            LONGTEXT     NOT NULL COMMENT 'JSON array baris berkas — unduhan ulang identik',
  bagian           JSON         NOT NULL COMMENT 'Pemecahan berkas [{dari,sampai}] tanpa memotong satu bukti',
  status           ENUM('AKTIF','DIBATALKAN') NOT NULL DEFAULT 'AKTIF',
  dibuat_oleh      BIGINT UNSIGNED NULL,
  dibuat_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  diunduh_at       DATETIME     NULL,
  dibatalkan_oleh  BIGINT UNSIGNED NULL,
  dibatalkan_at    DATETIME     NULL,
  alasan_batal     VARCHAR(255) NULL,
  KEY idx_ae_tgl (status, dibuat_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Penanda jurnal yang sudah diekspor (batch AKTIF). Batch dibatalkan → barisnya dihapus agar bisa diekspor ulang.
CREATE TABLE IF NOT EXISTS accurate_ekspor_jurnal (
  jurnal_id  BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  ekspor_id  BIGINT UNSIGNED NOT NULL,
  no_bukti   VARCHAR(60)  NOT NULL COMMENT 'Nomor bukti di berkas Accurate',
  KEY idx_aej_batch (ekspor_id),
  KEY idx_aej_bukti (no_bukti),
  CONSTRAINT fk_aej_jurnal FOREIGN KEY (jurnal_id) REFERENCES jurnal(id),
  CONSTRAINT fk_aej_ekspor FOREIGN KEY (ekspor_id) REFERENCES accurate_ekspor(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accurate_impor (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_batch       VARCHAR(30)  NOT NULL UNIQUE,
  nama_berkas    VARCHAR(200) NULL,
  status_jurnal  ENUM('DRAFT','DIAJUKAN') NOT NULL,
  jumlah_bukti   INT          NOT NULL DEFAULT 0 COMMENT 'Jurnal dibuat',
  jumlah_lewat   INT          NOT NULL DEFAULT 0 COMMENT 'Bukti dilewati (ganda / tidak valid)',
  total          DECIMAL(18,2) NOT NULL DEFAULT 0,
  hasil          JSON         NULL COMMENT 'Ringkasan bukti dilewati beserta alasannya',
  dibuat_oleh    BIGINT UNSIGNED NULL,
  dibuat_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accurate_impor_bukti (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  impor_id   BIGINT UNSIGNED NOT NULL,
  no_bukti   VARCHAR(60)  NOT NULL,
  jurnal_id  BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY uq_aib_bukti (no_bukti),
  UNIQUE KEY uq_aib_jurnal (jurnal_id),
  KEY idx_aib_impor (impor_id),
  CONSTRAINT fk_aib_impor FOREIGN KEY (impor_id) REFERENCES accurate_impor(id),
  CONSTRAINT fk_aib_jurnal FOREIGN KEY (jurnal_id) REFERENCES jurnal(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
