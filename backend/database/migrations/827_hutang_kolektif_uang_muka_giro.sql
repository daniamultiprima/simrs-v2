-- =============================================================================
-- 827 — PEMBAYARAN UTANG KOLEKTIF, PEMBATALAN PEMBAYARAN, UANG MUKA PEMASOK, GIRO/CEK
--       (akuntansi/hutang-lanjut.js, akuntansi/giro.js)
--
--  VOUCHER       : satu jurnal pembayaran = satu voucher. Pembayaran tunggal, kolektif (banyak utang satu
--                  transfer), pemakaian uang muka & pencairan giro keluar semuanya menulis baris
--                  `hutang_pembayaran` dengan `jurnal_id` yang sama → dibatalkan utuh per jurnal.
--  BATAL         : baris tidak dihapus — `batal = 1`, `batal_tanggal` = tanggal jurnal pembalik (laporan umur utang
--                  per tanggal tetap konsisten dengan buku besar).
--  UANG MUKA     : Dr Uang Muka Pembelian (UANG_MUKA.PEMBELIAN, 1-1401) / Cr kas-bank; dipakai melunasi utang
--                  (Dr utang / Cr uang muka) atau dikembalikan pemasok (Dr kas-bank / Cr uang muka).
--  GIRO / CEK    : metode "dibukukan saat cair". Saat diterima/diterbitkan hanya dicatat di register + alokasi
--                  (utang/piutang) yang DICADANGKAN — tidak bisa dibayar ganda. Saat CAIR baru dijurnal
--                  (pembayaran utang kolektif / penerimaan piutang). DITOLAK / BATAL sebelum cair = lepas cadangan,
--                  tanpa jurnal.
-- =============================================================================
SET NAMES utf8mb4;

-- ---- hutang_pembayaran: status batal + tautan voucher -------------------------------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hutang_pembayaran' AND COLUMN_NAME = 'batal');
SET @sql := IF(@ada = 0, 'ALTER TABLE hutang_pembayaran
  MODIFY rekening_id BIGINT UNSIGNED NULL COMMENT ''NULL = dilunasi dengan uang muka pemasok'',
  ADD COLUMN kolektif_id BIGINT UNSIGNED NULL AFTER referensi,
  ADD COLUMN uang_muka_id BIGINT UNSIGNED NULL AFTER kolektif_id,
  ADD COLUMN batal TINYINT(1) NOT NULL DEFAULT 0 AFTER uang_muka_id,
  ADD COLUMN batal_tanggal DATE NULL COMMENT ''Tanggal jurnal pembalik'' AFTER batal,
  ADD COLUMN batal_at DATETIME NULL AFTER batal_tanggal,
  ADD COLUMN batal_oleh BIGINT UNSIGNED NULL AFTER batal_at,
  ADD COLUMN alasan_batal VARCHAR(255) NULL AFTER batal_oleh,
  ADD KEY idx_hp_jurnal (jurnal_id),
  ADD KEY idx_hp_kolektif (kolektif_id),
  ADD KEY idx_hp_uang_muka (uang_muka_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---- Pembayaran kolektif (satu pemasok, banyak utang, satu transfer) -----------------------------
CREATE TABLE IF NOT EXISTS hutang_bayar_kolektif (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_bukti      VARCHAR(30)  NOT NULL UNIQUE,
  tanggal       DATE         NOT NULL,
  pemasok       VARCHAR(150) NOT NULL,
  rekening_id   BIGINT UNSIGNED NOT NULL,
  total         DECIMAL(16,2) NOT NULL,
  referensi     VARCHAR(80)  NULL,
  keterangan    VARCHAR(255) NULL,
  jurnal_id     BIGINT UNSIGNED NULL,
  giro_id       BIGINT UNSIGNED NULL COMMENT 'Dari pencairan giro/cek keluar',
  status        ENUM('AKTIF','BATAL') NOT NULL DEFAULT 'AKTIF',
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  batal_at      DATETIME     NULL,
  batal_oleh    BIGINT UNSIGNED NULL,
  alasan_batal  VARCHAR(255) NULL,
  KEY idx_hbk_tanggal (tanggal),
  KEY idx_hbk_jurnal (jurnal_id),
  CONSTRAINT fk_hbk_rek FOREIGN KEY (rekening_id) REFERENCES rekening_kas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Uang muka pemasok --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS uang_muka_pemasok (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_uang_muka  VARCHAR(30)  NOT NULL UNIQUE,
  tanggal       DATE         NOT NULL,
  pemasok       VARCHAR(150) NOT NULL,
  rekening_id   BIGINT UNSIGNED NOT NULL,
  akun_id       BIGINT UNSIGNED NOT NULL COMMENT 'Akun uang muka pembelian saat dicatat',
  nominal       DECIMAL(16,2) NOT NULL,
  terpakai      DECIMAL(16,2) NOT NULL DEFAULT 0,
  dikembalikan  DECIMAL(16,2) NOT NULL DEFAULT 0,
  sisa          DECIMAL(16,2) AS (nominal - terpakai - dikembalikan) STORED,
  referensi     VARCHAR(80)  NULL,
  keterangan    VARCHAR(255) NULL,
  jurnal_id     BIGINT UNSIGNED NULL,
  status        ENUM('TERBUKA','HABIS','BATAL') NOT NULL DEFAULT 'TERBUKA',
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  batal_at      DATETIME     NULL,
  batal_oleh    BIGINT UNSIGNED NULL,
  alasan_batal  VARCHAR(255) NULL,
  KEY idx_ump_pemasok (pemasok, status),
  CONSTRAINT fk_ump_rek FOREIGN KEY (rekening_id) REFERENCES rekening_kas(id),
  CONSTRAINT fk_ump_akun FOREIGN KEY (akun_id) REFERENCES akun(id),
  CONSTRAINT chk_ump_nominal CHECK (nominal > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS uang_muka_pemasok_mutasi (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  uang_muka_id  BIGINT UNSIGNED NOT NULL,
  jenis         ENUM('PAKAI','KEMBALI') NOT NULL,
  tanggal       DATE         NOT NULL,
  jumlah        DECIMAL(16,2) NOT NULL,
  rekening_id   BIGINT UNSIGNED NULL COMMENT 'KEMBALI: rekening penerima pengembalian',
  jurnal_id     BIGINT UNSIGNED NULL,
  referensi     VARCHAR(80)  NULL,
  batal         TINYINT(1)   NOT NULL DEFAULT 0,
  batal_at      DATETIME     NULL,
  batal_oleh    BIGINT UNSIGNED NULL,
  alasan_batal  VARCHAR(255) NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_umm_um (uang_muka_id),
  KEY idx_umm_jurnal (jurnal_id),
  CONSTRAINT fk_umm_um FOREIGN KEY (uang_muka_id) REFERENCES uang_muka_pemasok(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Register giro / cek ------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS giro (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_registrasi  VARCHAR(30)  NOT NULL UNIQUE,
  arah           ENUM('MASUK','KELUAR') NOT NULL COMMENT 'MASUK = diterima dari penjamin/pelanggan; KELUAR = diterbitkan ke pemasok',
  jenis          ENUM('GIRO','CEK') NOT NULL DEFAULT 'GIRO',
  no_warkat      VARCHAR(40)  NOT NULL,
  bank           VARCHAR(80)  NOT NULL COMMENT 'Bank penerbit warkat',
  tanggal        DATE         NOT NULL COMMENT 'Tanggal diterima / diterbitkan',
  jatuh_tempo    DATE         NOT NULL COMMENT 'Tanggal efektif — paling cepat dapat dicairkan',
  nominal        DECIMAL(16,2) NOT NULL,
  pihak          VARCHAR(150) NOT NULL COMMENT 'Pemasok (KELUAR) / pembayar (MASUK)',
  rekening_id    BIGINT UNSIGNED NOT NULL COMMENT 'KELUAR: rekening yang didebit bank; MASUK: rekening setoran kliring',
  keterangan     VARCHAR(255) NULL,
  status         ENUM('TERDAFTAR','CAIR','DITOLAK','BATAL') NOT NULL DEFAULT 'TERDAFTAR',
  tanggal_cair   DATE         NULL,
  jurnal_id      BIGINT UNSIGNED NULL,
  alasan         VARCHAR(255) NULL COMMENT 'Alasan ditolak / dibatalkan',
  diputus_oleh   BIGINT UNSIGNED NULL,
  diputus_at     DATETIME     NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_giro_status (status, jatuh_tempo),
  KEY idx_giro_warkat (arah, no_warkat),
  KEY idx_giro_jurnal (jurnal_id),
  CONSTRAINT fk_giro_rek FOREIGN KEY (rekening_id) REFERENCES rekening_kas(id),
  CONSTRAINT chk_giro_nominal CHECK (nominal > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS giro_alokasi (
  id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  giro_id   BIGINT UNSIGNED NOT NULL,
  ref_tipe  ENUM('hutang','piutang') NOT NULL,
  ref_id    BIGINT UNSIGNED NOT NULL,
  jumlah    DECIMAL(16,2) NOT NULL,
  UNIQUE KEY uq_giro_alokasi (giro_id, ref_tipe, ref_id),
  KEY idx_ga_ref (ref_tipe, ref_id),
  CONSTRAINT fk_ga_giro FOREIGN KEY (giro_id) REFERENCES giro(id) ON DELETE CASCADE,
  CONSTRAINT chk_ga_jumlah CHECK (jumlah > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Pemetaan akun uang muka pembelian (instalasi berjalan; DB baru dari coa.default.js) ----------
INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT 'UANG_MUKA.PEMBELIAN', 0, a.id, 'Uang muka / DP ke pemasok sebelum faktur diterima'
  FROM akun a WHERE a.kode = '1-1401' AND a.is_header = 0;
