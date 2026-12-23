-- =============================================================================
-- 728 — BANK HOST-TO-HOST STANDAR SNAP BI (VA & QRIS) + INTEGRASI EDC/ECR KASIR (N3-11)
--
-- Dasar: PADG 23/15/PADG/2021 jo. Standar Nasional Open API Pembayaran (SNAP) Bank Indonesia —
-- keamanan: token B2B (SHA256withRSA atas "clientId|X-TIMESTAMP"), tanda tangan transaksi
-- HMAC_SHA512(clientSecret, METHOD:URL:token:lowerhex(SHA256(minify(body))):X-TIMESTAMP), X-EXTERNAL-ID
-- unik per hari (idempotensi, duplikat → 409); layanan VA (create-va 27, status 26, payment 25,
-- delete-va 31) & QRIS MPM (generate 47, query, notify).
--
--  1. pembayaran_online: penyedia SNAP_BI + metode VA (nomor VA ditampilkan di kasir/portal).
--  2. snap_token        : token akses B2B yang DITERBITKAN SIMRS untuk bank saat bank memanggil
--                         notifikasi (disimpan sebagai hash SHA-256).
--  3. snap_external_id  : X-EXTERNAL-ID notifikasi masuk per mitra per hari (anti replay/duplikat).
--  4. edc_terminal / edc_transaksi : terminal EDC kasir (protokol ECR yang dapat dikonfigurasi),
--                         nominal dikirim ke terminal, kode approval diterima otomatis lalu dicatat
--                         lewat jalur pembayaran kasir yang sama (kuitansi, jurnal).
-- =============================================================================
SET NAMES utf8mb4;

ALTER TABLE pembayaran_online
  MODIFY provider ENUM('MIDTRANS','XENDIT','STRIPE','SNAP_BI') NOT NULL,
  MODIFY metode ENUM('QRIS','LINK','VA') NOT NULL COMMENT 'QRIS = QR di layar; LINK = halaman provider; VA = nomor virtual account';

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pembayaran_online' AND COLUMN_NAME = 'va_nomor');
SET @sql := IF(@ada = 0,
  "ALTER TABLE pembayaran_online ADD COLUMN va_nomor VARCHAR(40) NULL COMMENT 'Nomor virtual account (SNAP BI)' AFTER redirect_url, ADD COLUMN va_bank VARCHAR(60) NULL AFTER va_nomor",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pembayaran_online' AND INDEX_NAME = 'idx_po_va');
SET @sql := IF(@ada = 0, 'ALTER TABLE pembayaran_online ADD INDEX idx_po_va (provider, va_nomor)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

CREATE TABLE IF NOT EXISTS snap_token (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  token_hash  CHAR(64)     NOT NULL,
  client_key  VARCHAR(100) NOT NULL,
  expires_at  DATETIME     NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_snap_token (token_hash),
  KEY idx_snap_token_exp (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS snap_external_id (
  partner_id   VARCHAR(64)  NOT NULL,
  external_id  VARCHAR(64)  NOT NULL,
  tanggal      DATE         NOT NULL,
  layanan      VARCHAR(60)  NOT NULL,
  hasil        VARCHAR(20)  NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (partner_id, external_id, tanggal)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS edc_terminal (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode           VARCHAR(20)  NOT NULL,
  nama           VARCHAR(100) NOT NULL,
  bank           VARCHAR(60)  NULL,
  unit_id        BIGINT UNSIGNED NULL COMMENT 'Loket/kasir lokasi terminal',
  protokol       ENUM('HTTP_JSON','TCP_JSON') NOT NULL DEFAULT 'HTTP_JSON',
  host           VARCHAR(100) NOT NULL COMMENT 'IP/nama host terminal atau jembatan ECR di jaringan lokal RS',
  port           INT UNSIGNED NOT NULL,
  path           VARCHAR(120) NULL COMMENT 'Path HTTP (protokol HTTP_JSON)',
  batas_waktu_detik SMALLINT UNSIGNED NOT NULL DEFAULT 120 COMMENT 'Lama menunggu pasien tap/gesek kartu',
  merchant_id    VARCHAR(40)  NULL,
  terminal_id    VARCHAR(40)  NULL,
  token_enc      TEXT         NULL COMMENT 'Token/API key jembatan ECR (terenkripsi brankas)',
  aktif          TINYINT(1)   NOT NULL DEFAULT 1,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_edc_kode (kode),
  CONSTRAINT fk_edc_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT chk_edc_port CHECK (port BETWEEN 1 AND 65535)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS edc_transaksi (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_ref         VARCHAR(30)  NOT NULL COMMENT 'Nomor transaksi ECR buatan SIMRS (dikirim ke terminal)',
  terminal_id    BIGINT UNSIGNED NOT NULL,
  tagihan_id     BIGINT UNSIGNED NOT NULL,
  metode         ENUM('DEBIT','KREDIT','QRIS') NOT NULL,
  jumlah         DECIMAL(14,2) NOT NULL,
  status         ENUM('MENUNGGU','DISETUJUI','DITOLAK','GAGAL','TIDAK_PASTI','PERLU_TINJAU','DIBATALKAN') NOT NULL DEFAULT 'MENUNGGU',
  approval_code  VARCHAR(20)  NULL,
  rrn            VARCHAR(30)  NULL,
  kartu          VARCHAR(30)  NULL COMMENT 'Nomor kartu tersamar dari terminal (tidak pernah PAN utuh)',
  pesan          VARCHAR(255) NULL,
  pembayaran_id  BIGINT UNSIGNED NULL,
  sumber_approval ENUM('TERMINAL','MANUAL') NULL,
  dibuat_oleh    BIGINT UNSIGNED NOT NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  selesai_at     DATETIME     NULL,
  -- Satu transaksi EDC berjalan per tagihan.
  tagihan_aktif  BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status IN ('MENUNGGU','TIDAK_PASTI'), tagihan_id, NULL)) STORED,
  UNIQUE KEY uq_edc_ref (no_ref),
  UNIQUE KEY uq_edc_pembayaran (pembayaran_id),
  UNIQUE KEY uq_edc_tagihan_aktif (tagihan_aktif),
  KEY idx_edc_status (status, created_at),
  CONSTRAINT fk_edctrx_terminal FOREIGN KEY (terminal_id) REFERENCES edc_terminal(id),
  CONSTRAINT fk_edctrx_tagihan FOREIGN KEY (tagihan_id) REFERENCES tagihan(id),
  CONSTRAINT fk_edctrx_pembayaran FOREIGN KEY (pembayaran_id) REFERENCES pembayaran(id),
  CONSTRAINT chk_edctrx_jumlah CHECK (jumlah > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
