-- =============================================================================
-- 722 — BARCODE GS1 / UDI: obat, alat kesehatan & IMPLAN TERSTRUKTUR (N2-38)
--
-- Dasar:
--  - GS1 General Specifications (Application Identifier GTIN (01), kedaluwarsa (17), batch/lot (10),
--    nomor seri (21)) & praktik GS1 Healthcare: identifikasi produk + ketertelusuran batch/seri
--    untuk penarikan (recall) obat & alat kesehatan, termasuk Unique Device Identification (UDI)
--    implan. Kode KFA (Kamus Farmasi & Alat Kesehatan SATUSEHAT) tetap kolom kfa_kode; GTIN adalah
--    identitas kemasan dagang pada barcode.
--  - Keselamatan pasien (prinsip "benar obat" pada pemberian obat) & dokumentasi alat yang ditanam
--    dalam laporan operasi untuk ketertelusuran bila ada penarikan produk/korektif keamanan.
--
-- Isi:
--  1. barang.gtin CHAR(14) — GTIN-14 kemasan (EAN-8/UPC-A/EAN-13 dinormalkan dengan nol di depan);
--     UNIK agar satu pindaian mengarah ke tepat satu barang master.
--  2. emar.scan_gtin / scan_batch / scan_kedaluwarsa / scan_serial — data kemasan yang DIPINDAI saat
--     pemberian obat (dasar penelusuran pasien penerima bila suatu batch obat ditarik).
--  3. operasi_implan — daftar implan terstruktur per operasi (GTIN, UDI mentah, lot, seri, kedaluwarsa,
--     produsen, jumlah, lokasi & sisi pemasangan). Kolom lama laporan_operasi.implan (teks bebas)
--     TIDAK dihapus; setiap isinya yang tidak kosong disalin SEKALI menjadi satu baris berstatus
--     sumber MIGRASI_TEKS (idempoten: tidak dobel bila migrasi dijalankan ulang).
--
-- Setiap ADD COLUMN / ADD KEY dijaga information_schema sehingga aman dijalankan ulang.
-- =============================================================================
SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 1. GTIN pada master barang
-- -----------------------------------------------------------------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barang' AND COLUMN_NAME = 'gtin');
SET @sql := IF(@ada = 0,
  "ALTER TABLE barang ADD COLUMN gtin CHAR(14) NULL COMMENT 'GTIN-14 kemasan dagang (barcode GS1; EAN-13/UPC/EAN-8 diberi nol di depan)' AFTER kfa_kode",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barang' AND INDEX_NAME = 'uq_barang_gtin');
SET @sql := IF(@ada = 0, 'ALTER TABLE barang ADD UNIQUE KEY uq_barang_gtin (gtin)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- -----------------------------------------------------------------------------
-- 2. Data kemasan hasil pindai pada pemberian obat (eMAR)
-- -----------------------------------------------------------------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'emar' AND COLUMN_NAME = 'scan_gtin');
SET @sql := IF(@ada = 0,
  "ALTER TABLE emar
     ADD COLUMN scan_gtin CHAR(14) NULL COMMENT 'GTIN kemasan yang dipindai (GS1)' AFTER scan_obat,
     ADD COLUMN scan_batch VARCHAR(20) NULL COMMENT 'Batch/lot hasil pindai GS1 AI (10)' AFTER scan_gtin,
     ADD COLUMN scan_kedaluwarsa DATE NULL COMMENT 'Kedaluwarsa hasil pindai GS1 AI (17)' AFTER scan_batch,
     ADD COLUMN scan_serial VARCHAR(20) NULL COMMENT 'Nomor seri hasil pindai GS1 AI (21)' AFTER scan_kedaluwarsa",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'emar' AND INDEX_NAME = 'idx_emar_scan_batch');
SET @sql := IF(@ada = 0, 'ALTER TABLE emar ADD KEY idx_emar_scan_batch (scan_gtin, scan_batch)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- -----------------------------------------------------------------------------
-- 3. Implan terstruktur per operasi (registri implan untuk recall)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS operasi_implan (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jadwal_id          BIGINT UNSIGNED NOT NULL COMMENT 'Operasi (laporan_operasi 1:1 dengan jadwal_operasi)',
  kunjungan_id       BIGINT UNSIGNED NOT NULL,
  pasien_id          BIGINT UNSIGNED NOT NULL,
  barang_id          BIGINT UNSIGNED NULL COMMENT 'Barang master yang cocok dengan GTIN (bila terdaftar)',
  nama               VARCHAR(500) NOT NULL COMMENT 'Nama/deskripsi implan (teks lama hasil migrasi bisa panjang)',
  gtin               CHAR(14)     NULL COMMENT 'GTIN-14 (UDI-DI)',
  udi_mentah         VARCHAR(512) NULL COMMENT 'String UDI/GS1 apa adanya dari pemindai (pemisah GS disimpan sebagai karakter 0x1D)',
  lot                VARCHAR(20)  NULL COMMENT 'Batch/lot — GS1 AI (10)',
  serial             VARCHAR(20)  NULL COMMENT 'Nomor seri — GS1 AI (21)',
  kedaluwarsa        DATE         NULL COMMENT 'GS1 AI (17)',
  tgl_produksi       DATE         NULL COMMENT 'GS1 AI (11)',
  produsen           VARCHAR(150) NULL,
  jumlah             SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  lokasi             VARCHAR(120) NULL COMMENT 'Lokasi anatomis pemasangan',
  sisi               ENUM('KANAN','KIRI','BILATERAL','TIDAK_BERLAKU') NULL,
  sumber             ENUM('PINDAI','MANUAL','MIGRASI_TEKS') NOT NULL DEFAULT 'MANUAL',
  kedaluwarsa_saat_pasang TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = implan sudah kedaluwarsa pada tanggal operasi (dicatat dengan alasan, insiden)',
  alasan_kedaluwarsa VARCHAR(255) NULL,
  catatan            VARCHAR(255) NULL,
  dibuat_oleh        BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at         DATETIME     NULL,
  dihapus_oleh       BIGINT UNSIGNED NULL,
  alasan_hapus       VARCHAR(255) NULL,
  KEY idx_implan_jadwal (jadwal_id),
  KEY idx_implan_pasien (pasien_id),
  KEY idx_implan_gtin_lot (gtin, lot),
  KEY idx_implan_lot (lot),
  KEY idx_implan_serial (serial),
  KEY idx_implan_produsen (produsen),
  KEY idx_implan_created (created_at),
  CONSTRAINT fk_implan_jadwal    FOREIGN KEY (jadwal_id)    REFERENCES jadwal_operasi(id),
  CONSTRAINT fk_implan_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_implan_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_implan_barang    FOREIGN KEY (barang_id)    REFERENCES barang(id),
  CONSTRAINT chk_implan_jumlah   CHECK (jumlah BETWEEN 1 AND 999)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Migrasi data aman: teks bebas laporan_operasi.implan → satu baris MIGRASI_TEKS per operasi.
-- Idempoten: operasi yang sudah punya baris MIGRASI_TEKS (aktif maupun terhapus) dilewati.
INSERT INTO operasi_implan (jadwal_id, kunjungan_id, pasien_id, nama, sumber, jumlah, catatan, dibuat_oleh, created_at)
SELECT l.jadwal_id, j.kunjungan_id, j.pasien_id, TRIM(l.implan), 'MIGRASI_TEKS', 1,
       'Disalin dari isian teks bebas laporan operasi (migrasi 722) — lengkapi GTIN/lot/seri bila tersedia',
       l.dibuat_oleh, COALESCE(j.selesai_at, l.created_at)
  FROM laporan_operasi l
  JOIN jadwal_operasi j ON j.id = l.jadwal_id
 WHERE l.implan IS NOT NULL AND TRIM(l.implan) <> ''
   AND NOT EXISTS (SELECT 1 FROM operasi_implan oi WHERE oi.jadwal_id = l.jadwal_id AND oi.sumber = 'MIGRASI_TEKS');
