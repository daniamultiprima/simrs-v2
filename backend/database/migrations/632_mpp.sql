-- =============================================================================
-- 632 — MANAJER PELAYANAN PASIEN (MPP / case manager) — backlog P1-08
--       STARKES (KMK HK.01.07/MENKES/1596/2024, standar akses & kesinambungan pelayanan)
--
--   mpp_kasus    satu kasus per kunjungan rawat inap = FORMULIR A (evaluasi awal MPP):
--                skrining → asesmen → identifikasi masalah → perencanaan (termasuk
--                discharge planning & estimasi LOS) → terminasi.
--   mpp_catatan  FORMULIR B (catatan implementasi): monitoring, fasilitasi, koordinasi,
--                komunikasi & kolaborasi, advokasi, hasil pelayanan, rencana pulang.
-- Kode butir skrining/asesmen/masalah ada di backend/src/modules/mpp/mpp.konstanta.js.
-- Estimasi LOS/tanggal pulang disinkronkan ke ri_rencana_pulang (bed management, migrasi 631).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS mpp_kasus (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id         BIGINT UNSIGNED NOT NULL,
  pasien_id            BIGINT UNSIGNED NOT NULL,
  status               ENUM('SKRINING','ASESMEN','PERENCANAAN','MONITORING','TERMINASI','TIDAK_PERLU') NOT NULL DEFAULT 'SKRINING',
  mpp_pengguna_id      BIGINT UNSIGNED NULL COMMENT 'MPP penanggung jawab kasus',
  mpp_nama             VARCHAR(150) NULL,
  skrining             JSON         NULL COMMENT 'Array kode kriteria skrining yang terpenuhi',
  skrining_skor        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  skrining_catatan     VARCHAR(500) NULL,
  skrining_at          DATETIME     NULL,
  perlu_mpp            TINYINT(1)   NOT NULL DEFAULT 0,
  asesmen              JSON         NULL COMMENT '{ kode_aspek: "temuan" }',
  asesmen_at           DATETIME     NULL,
  masalah              JSON         NULL COMMENT 'Array kode identifikasi masalah',
  masalah_catatan      VARCHAR(1000) NULL,
  rencana              TEXT         NULL COMMENT 'Perencanaan manajemen pelayanan pasien',
  tujuan               VARCHAR(1000) NULL COMMENT 'Sasaran/tujuan terukur',
  estimasi_los_hari    SMALLINT UNSIGNED NULL,
  estimasi_pulang      DATE         NULL,
  rencana_pulang       JSON         NULL COMMENT 'Butir discharge planning (kebutuhan pasca rawat)',
  terminasi_at         DATETIME     NULL,
  terminasi_alasan     ENUM('PULANG','DIRUJUK','MENINGGAL','PAPS','TUJUAN_TERCAPAI','LAINNYA') NULL,
  terminasi_kepuasan   ENUM('PUAS','TIDAK_PUAS','ABSTAIN') NULL,
  terminasi_catatan    VARCHAR(1000) NULL,
  created_by           BIGINT UNSIGNED NULL,
  updated_by           BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mpp_kunjungan (kunjungan_id),
  KEY idx_mpp_status (status, updated_at),
  KEY idx_mpp_pengguna (mpp_pengguna_id, status),
  CONSTRAINT fk_mpp_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_mpp_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mpp_catatan (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kasus_id      BIGINT UNSIGNED NOT NULL,
  waktu         DATETIME     NOT NULL,
  jenis         ENUM('MONITORING','FASILITASI','KOORDINASI','KOMUNIKASI','ADVOKASI','EDUKASI','RENCANA_PULANG','HASIL','LAINNYA') NOT NULL,
  isi           TEXT         NOT NULL,
  petugas_id    BIGINT UNSIGNED NULL,
  petugas_nama  VARCHAR(150) NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_mpp_catatan_kasus (kasus_id, waktu),
  CONSTRAINT fk_mpp_catatan_kasus FOREIGN KEY (kasus_id) REFERENCES mpp_kasus(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
