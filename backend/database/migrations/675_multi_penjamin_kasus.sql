-- =============================================================================
--  675 — MULTI-PENJAMIN / COB BERJENJANG (N2-03) & KASUS KECELAKAAN (N2-04)
--
--  Dasar:
--   - Koordinasi manfaat (COB) JKN: Perpres 82/2018 Ps. 51–52 (BPJS menjamin setelah penjamin
--     kecelakaan lalu lintas / kecelakaan kerja), PKS BPJS Kesehatan–Jasa Raharja (JR Care / GL),
--     PMK 16/PMK.010/2017 (santunan biaya perawatan korban luka-luka KLL s.d. Rp20 juta — nilai
--     dapat dikonfigurasi di penjamin_plafon_cob).
--   - Kecelakaan kerja: PP 44/2015 jo. PP 82/2019 (JKK BPJS Ketenagakerjaan, PLKK, laporan tahap I),
--     PP 70/2015 jo. PP 66/2017 (JKK ASN — Taspen), PP 102/2015 (Asabri). Tenggat klaim dicatat
--     per kasus (bawaan 12 bulan sejak kejadian, dapat diubah).
--
--  Perubahan inti billing (kompatibel mundur — kunjungan SATU penjamin tidak memakai tabel baru):
--   - kunjungan_penjamin_cob   : urutan penjamin per kunjungan (penjamin I, II, …) + plafon & no. jaminan.
--   - tagihan_porsi_penjamin   : hasil pembagian tagihan per penjamin saat finalisasi
--                                (Σ nominal = tagihan.ditanggung — diperiksa saat posting jurnal).
--   - piutang                  : kunci unik (tagihan, porsi) → (tagihan, porsi, penjamin) agar satu tagihan
--                                bisa punya piutang ke beberapa penjamin.
--   - invoice_penjamin_item    : + penjamin_id; kunci unik (tagihan) → (tagihan, penjamin) agar porsi
--                                tiap penjamin ditagihkan pada invoicenya masing-masing.
-- =============================================================================
SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 1. KASUS KECELAKAAN (KLL / KECELAKAAN KERJA)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS penjaminan_kasus (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_kasus               VARCHAR(30)  NOT NULL,
  pasien_id              BIGINT UNSIGNED NOT NULL,
  kunjungan_id           BIGINT UNSIGNED NULL COMMENT 'Kunjungan pertama karena kejadian ini',
  jenis                  ENUM('KLL','KK','KLL_KK') NOT NULL COMMENT 'KLL = kecelakaan lalu lintas; KK = kecelakaan kerja; KLL_KK = keduanya',
  tanggal_kejadian       DATE         NOT NULL,
  lokasi                 VARCHAR(255) NULL,
  kronologi              VARCHAR(1000) NULL,
  -- KLL (Jasa Raharja)
  no_lp                  VARCHAR(60)  NULL COMMENT 'No. laporan polisi',
  tanggal_lp             DATE         NULL,
  instansi_polisi        VARCHAR(150) NULL,
  no_gl_jr               VARCHAR(60)  NULL COMMENT 'No. surat jaminan / Guarantee Letter Jasa Raharja (JR Care)',
  tanggal_gl_jr          DATE         NULL,
  -- Kecelakaan kerja
  program_kk             ENUM('BPJS_TK','TASPEN','ASABRI') NULL,
  nama_perusahaan        VARCHAR(150) NULL COMMENT 'Pemberi kerja / instansi',
  alamat_perusahaan      VARCHAR(255) NULL,
  no_kepesertaan         VARCHAR(40)  NULL COMMENT 'KPJ (BPJS TK) / NIP (Taspen) / NRP (Asabri)',
  no_laporan_tahap1      VARCHAR(60)  NULL COMMENT 'Laporan kecelakaan kerja tahap I (≤ 2×24 jam)',
  tanggal_laporan_tahap1 DATE         NULL,
  no_surat_jaminan       VARCHAR(60)  NULL COMMENT 'Surat jaminan / GL penjamin kecelakaan kerja',
  tanggal_surat_jaminan  DATE         NULL,
  tenggat_klaim          DATE         NULL COMMENT 'Batas pengajuan klaim (bawaan KK: kejadian + 12 bulan)',
  status                 ENUM('AKTIF','KLAIM_DIAJUKAN','SELESAI','DITOLAK','BATAL') NOT NULL DEFAULT 'AKTIF',
  catatan                VARCHAR(500) NULL,
  created_by             BIGINT UNSIGNED NULL,
  updated_by             BIGINT UNSIGNED NULL,
  created_at             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pkasus_no (no_kasus),
  KEY idx_pkasus_pasien (pasien_id, tanggal_kejadian),
  KEY idx_pkasus_tenggat (status, tenggat_klaim),
  CONSTRAINT fk_pkasus_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_pkasus_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 2. URUTAN PENJAMIN PER KUNJUNGAN (COB)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kunjungan_penjamin_cob (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id           BIGINT UNSIGNED NOT NULL,
  urutan                 TINYINT UNSIGNED NOT NULL COMMENT '1 = penjamin I (dibebani lebih dulu)',
  penjamin_id            BIGINT UNSIGNED NOT NULL,
  kasus_id               BIGINT UNSIGNED NULL COMMENT 'Kasus KLL / kecelakaan kerja terkait',
  plafon                 DECIMAL(14,2) NULL COMMENT 'Batas tanggungan penjamin ini untuk kunjungan (NULL = tanpa batas selain kontrak)',
  kecuali_selisih_kelas  TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = tidak menanggung selisih naik kelas (JKN) → selisih ke penjamin berikutnya/pasien',
  no_jaminan             VARCHAR(60)  NULL COMMENT 'No. GL / surat jaminan / polis',
  tanggal_jaminan        DATE         NULL,
  keterangan             VARCHAR(255) NULL,
  created_by             BIGINT UNSIGNED NULL,
  created_at             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kcob_urutan (kunjungan_id, urutan),
  UNIQUE KEY uq_kcob_penjamin (kunjungan_id, penjamin_id),
  KEY idx_kcob_kasus (kasus_id),
  CONSTRAINT fk_kcob_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kcob_penjamin  FOREIGN KEY (penjamin_id)  REFERENCES penjamin(id),
  CONSTRAINT fk_kcob_kasus     FOREIGN KEY (kasus_id)     REFERENCES penjaminan_kasus(id),
  CONSTRAINT chk_kcob_urutan   CHECK (urutan BETWEEN 1 AND 9),
  CONSTRAINT chk_kcob_plafon   CHECK (plafon IS NULL OR plafon >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Plafon bawaan per penjamin & jenis kasus (mengisi otomatis baris COB baru).
CREATE TABLE IF NOT EXISTS penjamin_plafon_cob (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penjamin_id  BIGINT UNSIGNED NOT NULL,
  jenis_kasus  ENUM('KLL','KK','LAINNYA') NOT NULL,
  plafon       DECIMAL(14,2) NOT NULL,
  keterangan   VARCHAR(255) NULL,
  updated_by   BIGINT UNSIGNED NULL,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ppcob (penjamin_id, jenis_kasus),
  CONSTRAINT fk_ppcob_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id) ON DELETE CASCADE,
  CONSTRAINT chk_ppcob_plafon CHECK (plafon >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jasa Raharja: biaya perawatan korban luka-luka KLL paling banyak Rp20.000.000 (PMK 16/2017).
INSERT IGNORE INTO penjamin_plafon_cob (penjamin_id, jenis_kasus, plafon, keterangan)
  SELECT id, 'KLL', 20000000, 'Santunan biaya perawatan korban luka-luka KLL (PMK 16/PMK.010/2017) — sesuaikan bila berubah'
    FROM penjamin WHERE kode = 'JASARAHARJA' AND deleted_at IS NULL;

-- -----------------------------------------------------------------------------
-- 3. HASIL PEMBAGIAN TAGIHAN PER PENJAMIN
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tagihan_porsi_penjamin (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tagihan_id      BIGINT UNSIGNED NOT NULL,
  urutan          TINYINT UNSIGNED NOT NULL,
  penjamin_id     BIGINT UNSIGNED NOT NULL,
  cob_id          BIGINT UNSIGNED NULL,
  kontrak_id      BIGINT UNSIGNED NULL COMMENT 'Kontrak penjamin yang membatasi porsi (pemakaian plafon tahunan)',
  tahun           SMALLINT     NULL,
  nominal         DECIMAL(14,2) NOT NULL DEFAULT 0,
  risk_sharing    DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Porsi risiko peserta asuransi (POJK 36/2025) yang dialihkan ke pasien',
  rincian         JSON         NOT NULL,
  dihitung_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dihitung_by     BIGINT UNSIGNED NULL,
  UNIQUE KEY uq_tporsi (tagihan_id, penjamin_id),
  KEY idx_tporsi_penjamin (penjamin_id, tagihan_id),
  KEY idx_tporsi_kontrak (kontrak_id, tahun),
  CONSTRAINT fk_tporsi_tagihan  FOREIGN KEY (tagihan_id)  REFERENCES tagihan(id) ON DELETE CASCADE,
  CONSTRAINT fk_tporsi_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id),
  CONSTRAINT chk_tporsi_nominal CHECK (nominal >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 4. PIUTANG: satu tagihan → piutang PENJAMIN per penjamin
--    penjamin_kunci = COALESCE(penjamin_id, 0) → porsi PASIEN tetap satu baris per tagihan.
-- -----------------------------------------------------------------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'piutang' AND COLUMN_NAME = 'penjamin_kunci');
SET @sql := IF(@ada = 0, 'ALTER TABLE piutang ADD COLUMN penjamin_kunci BIGINT UNSIGNED AS (COALESCE(penjamin_id, 0)) STORED AFTER penjamin_id', 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'piutang' AND INDEX_NAME = 'uq_piutang_tagihan_pj');
SET @sql := IF(@ada = 0, 'ALTER TABLE piutang ADD UNIQUE KEY uq_piutang_tagihan_pj (tagihan_id, porsi, penjamin_kunci)', 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'piutang' AND INDEX_NAME = 'uq_piutang_tagihan');
SET @sql := IF(@ada > 0, 'ALTER TABLE piutang DROP INDEX uq_piutang_tagihan', 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- -----------------------------------------------------------------------------
-- 5. INVOICE PENJAMIN: item per (tagihan, penjamin)
-- -----------------------------------------------------------------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_penjamin_item' AND COLUMN_NAME = 'penjamin_id');
SET @sql := IF(@ada = 0, 'ALTER TABLE invoice_penjamin_item ADD COLUMN penjamin_id BIGINT UNSIGNED NULL AFTER tagihan_id', 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

UPDATE invoice_penjamin_item it JOIN invoice_penjamin i ON i.id = it.invoice_id SET it.penjamin_id = i.penjamin_id WHERE it.penjamin_id IS NULL;
ALTER TABLE invoice_penjamin_item MODIFY penjamin_id BIGINT UNSIGNED NOT NULL COMMENT 'Penjamin yang ditagih (sama dengan invoice_penjamin.penjamin_id)';

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_penjamin_item' AND INDEX_NAME = 'uq_invitem_tagihan_pj');
SET @sql := IF(@ada = 0, 'ALTER TABLE invoice_penjamin_item ADD UNIQUE KEY uq_invitem_tagihan_pj (tagihan_id, penjamin_id)', 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_penjamin_item' AND INDEX_NAME = 'tagihan_id' AND NON_UNIQUE = 0);
SET @sql := IF(@ada > 0, 'ALTER TABLE invoice_penjamin_item DROP INDEX tagihan_id', 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_penjamin_item' AND CONSTRAINT_NAME = 'fk_invitem_penjamin');
SET @sql := IF(@ada = 0, 'ALTER TABLE invoice_penjamin_item ADD CONSTRAINT fk_invitem_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id)', 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
