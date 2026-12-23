-- =============================================================================
-- 731 — ANGGARAN / RKAP & RBA PER PUSAT BIAYA (N3-20)
--
-- Dasar & praktik:
--  - RS swasta: RKAP (rencana kerja & anggaran perusahaan) — pengendalian biaya per pusat biaya.
--  - BLUD: Permendagri 79/2018 Ps. 58–59 (RBA memuat ringkasan & rincian pendapatan/belanja/
--    pembiayaan, perkiraan harga, persentase AMBANG BATAS, perkiraan maju), Ps. 74–75 (belanja
--    fleksibel dalam ambang batas; melampaui ambang batas perlu persetujuan kepala daerah).
--  - BLU: PMK 129/2020 (RBA BLU) — format sama secara substansi.
--
-- Model:
--  anggaran            dokumen per tahun & VERSI (revisi = versi baru). Persetujuan berjenjang:
--                      DRAFT → DIAJUKAN → DIVERIFIKASI → DISETUJUI (pembuat ≠ verifikator ≠ penyetuju);
--                      DITOLAK kembali bisa diedit. Hanya SATU versi DISETUJUI per tahun (versi
--                      lama → DIGANTI saat versi baru disetujui).
--  anggaran_baris      per akun SAK × pusat biaya (unit; NULL = tingkat RS), nilai 12 bulan (fasering).
--  anggaran_pergeseran pergeseran antar-baris pada anggaran DISETUJUI (diajukan → disetujui pihak lain).
--  anggaran_riwayat    jejak status & pergeseran (selain audit_log).
-- REALISASI tidak disimpan: dihitung dari jurnal (tanpa input ganda).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS anggaran (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tahun               SMALLINT      NOT NULL,
  versi               SMALLINT UNSIGNED NOT NULL,
  jenis               ENUM('RKAP','RBA') NOT NULL DEFAULT 'RKAP',
  nama                VARCHAR(150)  NOT NULL,
  status              ENUM('DRAFT','DIAJUKAN','DIVERIFIKASI','DISETUJUI','DITOLAK','DIGANTI') NOT NULL DEFAULT 'DRAFT',
  dasar_id            BIGINT UNSIGNED NULL COMMENT 'Versi asal (revisi)',
  alasan_revisi       VARCHAR(500)  NULL,
  ambang_batas_persen DECIMAL(5,2)  NULL COMMENT 'RBA BLU/BLUD: % belanja boleh melampaui anggaran (Permendagri 79/2018 Ps. 74)',
  catatan             VARCHAR(500)  NULL,
  catatan_review      VARCHAR(500)  NULL,
  dibuat_oleh         BIGINT UNSIGNED NOT NULL,
  diajukan_oleh       BIGINT UNSIGNED NULL,
  diajukan_at         DATETIME      NULL,
  diverifikasi_oleh   BIGINT UNSIGNED NULL,
  diverifikasi_at     DATETIME      NULL,
  disetujui_oleh      BIGINT UNSIGNED NULL,
  disetujui_at        DATETIME      NULL,
  created_at          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  kunci_aktif         SMALLINT AS (IF(status = 'DISETUJUI', tahun, NULL)) STORED,
  kunci_terbuka       SMALLINT AS (IF(status IN ('DRAFT','DIAJUKAN','DIVERIFIKASI','DITOLAK'), tahun, NULL)) STORED,
  UNIQUE KEY uq_anggaran_versi (tahun, versi),
  UNIQUE KEY uq_anggaran_aktif (kunci_aktif),
  UNIQUE KEY uq_anggaran_terbuka (kunci_terbuka),
  KEY idx_anggaran_status (status, tahun),
  CONSTRAINT fk_anggaran_dasar     FOREIGN KEY (dasar_id)          REFERENCES anggaran(id),
  CONSTRAINT fk_anggaran_dibuat    FOREIGN KEY (dibuat_oleh)       REFERENCES pengguna(id),
  CONSTRAINT fk_anggaran_diajukan  FOREIGN KEY (diajukan_oleh)     REFERENCES pengguna(id),
  CONSTRAINT fk_anggaran_verif     FOREIGN KEY (diverifikasi_oleh) REFERENCES pengguna(id),
  CONSTRAINT fk_anggaran_setuju    FOREIGN KEY (disetujui_oleh)    REFERENCES pengguna(id),
  CONSTRAINT chk_anggaran_tahun    CHECK (tahun BETWEEN 2000 AND 2100),
  CONSTRAINT chk_anggaran_ambang   CHECK (ambang_batas_persen IS NULL OR (ambang_batas_persen >= 0 AND ambang_batas_persen <= 100))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS anggaran_baris (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  anggaran_id     BIGINT UNSIGNED NOT NULL,
  akun_id         BIGINT UNSIGNED NOT NULL,
  unit_id         BIGINT UNSIGNED NULL COMMENT 'Pusat biaya; NULL = tingkat RS (menampung realisasi akun ini dari unit tanpa baris sendiri)',
  unit_kunci      BIGINT UNSIGNED AS (IFNULL(unit_id, 0)) STORED,
  uraian          VARCHAR(255)  NULL,
  volume          DECIMAL(14,2) NULL COMMENT 'RBA: perkiraan volume',
  satuan          VARCHAR(30)   NULL,
  harga_satuan    DECIMAL(16,2) NULL COMMENT 'RBA: perkiraan harga (standar satuan harga)',
  b01 DECIMAL(16,2) NOT NULL DEFAULT 0, b02 DECIMAL(16,2) NOT NULL DEFAULT 0, b03 DECIMAL(16,2) NOT NULL DEFAULT 0,
  b04 DECIMAL(16,2) NOT NULL DEFAULT 0, b05 DECIMAL(16,2) NOT NULL DEFAULT 0, b06 DECIMAL(16,2) NOT NULL DEFAULT 0,
  b07 DECIMAL(16,2) NOT NULL DEFAULT 0, b08 DECIMAL(16,2) NOT NULL DEFAULT 0, b09 DECIMAL(16,2) NOT NULL DEFAULT 0,
  b10 DECIMAL(16,2) NOT NULL DEFAULT 0, b11 DECIMAL(16,2) NOT NULL DEFAULT 0, b12 DECIMAL(16,2) NOT NULL DEFAULT 0,
  total           DECIMAL(16,2) AS (b01 + b02 + b03 + b04 + b05 + b06 + b07 + b08 + b09 + b10 + b11 + b12) STORED,
  prakiraan_maju  DECIMAL(16,2) NULL COMMENT 'RBA: perkiraan maju (forward estimate) tahun berikutnya',
  created_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_anggaran_baris (anggaran_id, akun_id, unit_kunci),
  KEY idx_anggaran_baris_akun (akun_id, unit_id),
  CONSTRAINT fk_abaris_anggaran FOREIGN KEY (anggaran_id) REFERENCES anggaran(id) ON DELETE CASCADE,
  CONSTRAINT fk_abaris_akun     FOREIGN KEY (akun_id)     REFERENCES akun(id),
  CONSTRAINT fk_abaris_unit     FOREIGN KEY (unit_id)     REFERENCES unit(id),
  CONSTRAINT chk_abaris_nilai   CHECK (b01 >= 0 AND b02 >= 0 AND b03 >= 0 AND b04 >= 0 AND b05 >= 0 AND b06 >= 0
                                       AND b07 >= 0 AND b08 >= 0 AND b09 >= 0 AND b10 >= 0 AND b11 >= 0 AND b12 >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS anggaran_pergeseran (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  anggaran_id     BIGINT UNSIGNED NOT NULL,
  dari_baris_id   BIGINT UNSIGNED NOT NULL,
  ke_baris_id     BIGINT UNSIGNED NOT NULL,
  bulan           TINYINT       NOT NULL COMMENT 'Bulan fasering yang digeser (1–12)',
  nilai           DECIMAL(16,2) NOT NULL,
  alasan          VARCHAR(500)  NOT NULL,
  status          ENUM('DIAJUKAN','DISETUJUI','DITOLAK') NOT NULL DEFAULT 'DIAJUKAN',
  diajukan_oleh   BIGINT UNSIGNED NOT NULL,
  diajukan_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  diputus_oleh    BIGINT UNSIGNED NULL,
  diputus_at      DATETIME      NULL,
  catatan         VARCHAR(500)  NULL,
  KEY idx_ageser_anggaran (anggaran_id, status),
  CONSTRAINT fk_ageser_anggaran FOREIGN KEY (anggaran_id)   REFERENCES anggaran(id) ON DELETE CASCADE,
  CONSTRAINT fk_ageser_dari     FOREIGN KEY (dari_baris_id) REFERENCES anggaran_baris(id),
  CONSTRAINT fk_ageser_ke       FOREIGN KEY (ke_baris_id)   REFERENCES anggaran_baris(id),
  CONSTRAINT fk_ageser_pengaju  FOREIGN KEY (diajukan_oleh) REFERENCES pengguna(id),
  CONSTRAINT fk_ageser_pemutus  FOREIGN KEY (diputus_oleh)  REFERENCES pengguna(id),
  CONSTRAINT chk_ageser_nilai   CHECK (nilai > 0),
  CONSTRAINT chk_ageser_bulan   CHECK (bulan BETWEEN 1 AND 12),
  CONSTRAINT chk_ageser_beda    CHECK (dari_baris_id <> ke_baris_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS anggaran_riwayat (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  anggaran_id   BIGINT UNSIGNED NOT NULL,
  aksi          VARCHAR(30)   NOT NULL,
  dari_status   VARCHAR(20)   NULL,
  ke_status     VARCHAR(20)   NULL,
  catatan       VARCHAR(500)  NULL,
  pengguna_id   BIGINT UNSIGNED NULL,
  created_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ariwayat_anggaran (anggaran_id, id),
  CONSTRAINT fk_ariwayat_anggaran FOREIGN KEY (anggaran_id) REFERENCES anggaran(id) ON DELETE CASCADE,
  CONSTRAINT fk_ariwayat_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
