-- =============================================================================
-- 828 — KAS KECIL (IMPREST) — akuntansi/kas-kecil.js
--
--  Dana tetap (imprest) per rekening KAS. Setiap bon pengeluaran langsung dijurnal sebagai BKK
--  (Dr beban / Cr kas kecil) — saldo buku = uang fisik yang seharusnya ada. Bon menunggu "diganti".
--  PENGISIAN KEMBALI: pemegang mengajukan (bon yang belum diganti diklaim), pengguna LAIN ber-izin
--  kasbank.kelola menyetujui → transfer rekening sumber (bank) → kas kecil sebesar
--  dana tetap − saldo buku saat disetujui (bon yang jurnalnya dibatalkan otomatis dilepas).
--  OPNAME: hitung fisik vs saldo buku; selisih dijurnal (KAS.SELISIH_KURANG / KAS.SELISIH_LEBIH)
--  berstatus DIAJUKAN → wajib disetujui di Persetujuan Jurnal.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS kas_kecil (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  rekening_id         BIGINT UNSIGNED NOT NULL UNIQUE COMMENT 'Rekening jenis KAS yang menjadi kas kecil',
  nama                VARCHAR(120) NOT NULL,
  dana_tetap          DECIMAL(16,2) NOT NULL COMMENT 'Plafon imprest',
  batas_transaksi     DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Maksimal satu bon; 0 = tanpa batas',
  rekening_sumber_id  BIGINT UNSIGNED NOT NULL COMMENT 'Rekening (bank) sumber pengisian kembali',
  pemegang_id         BIGINT UNSIGNED NULL COMMENT 'Pengguna pemegang kas kecil (informasi & tanda tangan)',
  unit_id             BIGINT UNSIGNED NULL COMMENT 'Unit bawaan bon pengeluaran',
  aktif               TINYINT(1)   NOT NULL DEFAULT 1,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_kk_rek FOREIGN KEY (rekening_id) REFERENCES rekening_kas(id),
  CONSTRAINT fk_kk_sumber FOREIGN KEY (rekening_sumber_id) REFERENCES rekening_kas(id),
  CONSTRAINT chk_kk_dana CHECK (dana_tetap > 0 AND batas_transaksi >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kas_kecil_pengisian (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_pengisian     VARCHAR(30)  NOT NULL UNIQUE,
  kas_kecil_id     BIGINT UNSIGNED NOT NULL,
  tanggal          DATE         NOT NULL,
  dana_tetap       DECIMAL(16,2) NOT NULL,
  saldo_buku       DECIMAL(16,2) NOT NULL COMMENT 'Saldo kas kecil saat diajukan / disetujui',
  jumlah_bukti     INT          NOT NULL DEFAULT 0,
  total_bukti      DECIMAL(16,2) NOT NULL DEFAULT 0,
  jumlah_isi       DECIMAL(16,2) NOT NULL COMMENT 'dana tetap − saldo buku',
  status           ENUM('DIAJUKAN','DISETUJUI','DITOLAK','BATAL') NOT NULL DEFAULT 'DIAJUKAN',
  catatan          VARCHAR(255) NULL,
  catatan_review   VARCHAR(255) NULL,
  diajukan_oleh    BIGINT UNSIGNED NULL,
  diputus_oleh     BIGINT UNSIGNED NULL,
  diputus_at       DATETIME     NULL,
  transaksi_kas_id BIGINT UNSIGNED NULL COMMENT 'Transfer pengisian kembali',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_kkp (kas_kecil_id, status),
  CONSTRAINT fk_kkp_kk FOREIGN KEY (kas_kecil_id) REFERENCES kas_kecil(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kas_kecil_opname (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_opname     VARCHAR(30)  NOT NULL UNIQUE,
  kas_kecil_id  BIGINT UNSIGNED NOT NULL,
  tanggal       DATE         NOT NULL,
  saldo_buku    DECIMAL(16,2) NOT NULL,
  fisik         DECIMAL(16,2) NOT NULL,
  selisih       DECIMAL(16,2) AS (fisik - saldo_buku) STORED,
  pecahan       JSON         NULL COMMENT '{ "100000": 3, "500": 4, ... }',
  catatan       VARCHAR(255) NULL,
  jurnal_id     BIGINT UNSIGNED NULL COMMENT 'Jurnal selisih (DIAJUKAN)',
  dibuat_oleh   BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_kko (kas_kecil_id, tanggal),
  CONSTRAINT fk_kko_kk FOREIGN KEY (kas_kecil_id) REFERENCES kas_kecil(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transaksi_kas' AND COLUMN_NAME = 'kas_kecil_id');
SET @sql := IF(@ada = 0, 'ALTER TABLE transaksi_kas ADD COLUMN kas_kecil_id BIGINT UNSIGNED NULL COMMENT ''Bon kas kecil (KELUAR) / pengisian kembali (TRANSFER)'' AFTER shift_id, ADD COLUMN pengisian_id BIGINT UNSIGNED NULL COMMENT ''Bon sudah diklaim pada pengisian kembali'' AFTER kas_kecil_id, ADD KEY idx_tk_kas_kecil (kas_kecil_id, pengisian_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---- Izin: pemegang kas kecil (Keuangan) ----------------------------------------------------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kaskecil.lihat')
 WHERE kode = 'KEUANGAN' AND NOT JSON_CONTAINS(izin, '"kaskecil.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kaskecil.kelola')
 WHERE kode = 'KEUANGAN' AND NOT JSON_CONTAINS(izin, '"kaskecil.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
