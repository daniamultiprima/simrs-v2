-- =============================================================================
-- 707 — REKAM DOSIS RADIASI PASIEN & TINGKAT PANDUAN DIAGNOSTIK (DRL) (N1-12)
--
-- Dasar:
--   * Peraturan BAPETEN No. 4 Tahun 2020 tentang Keselamatan Radiasi pada Penggunaan Pesawat Sinar-X
--     dalam Radiologi Diagnostik dan Intervensional — optimisasi proteksi & keselamatan radiasi: rekaman
--     dosis pasien per pemeriksaan dan pembandingan dengan Tingkat Panduan Diagnostik (Diagnostic Reference
--     Level/DRL); data dosis dilaporkan melalui aplikasi Si-INTAN BAPETEN (Indonesian DRL).
--   * ICRP Publication 135 (DRL): pembanding = nilai MEDIAN dosis lokal per jenis pemeriksaan.
--   * Besaran dosis: CTDIvol (mGy) & DLP (mGy·cm) untuk CT; DAP/KAP (Gy·cm²), waktu fluoroskopi (detik)
--     & kerma udara titik referensi (mGy) untuk fluoroskopi/intervensional; kVp & mAs untuk radiografi.
--     Penerimaan otomatis dari DICOM RDSR (Radiation Dose Structured Report) / HL7 ORU lewat gateway.
--
-- Tabel:
--   radiasi_drl     nilai DRL (nasional/lokal) per jenis pemeriksaan/modalitas × kelompok usia × besaran
--   radiasi_dosis   rekaman dosis per item pemeriksaan radiologi (manual / RDSR / HL7 / MPPS)
-- CATATAN: nilai DRL TIDAK diisi bawaan — isi dari publikasi DRL BAPETEN/Si-INTAN atau DRL lokal RS.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS radiasi_drl (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama            VARCHAR(150) NOT NULL COMMENT 'Mis. CT kepala non-kontras dewasa',
  modalitas       VARCHAR(4)   NOT NULL COMMENT 'Kode modalitas DICOM: CT, DX, CR, MG, XA, RF, ...',
  layanan_id      BIGINT UNSIGNED NULL COMMENT 'Jenis pemeriksaan spesifik (master layanan RADIOLOGI); NULL = seluruh pemeriksaan modalitas ini',
  kelompok_usia   ENUM('DEWASA','ANAK','SEMUA') NOT NULL DEFAULT 'DEWASA',
  besaran         ENUM('CTDIVOL','DLP','DAP','WAKTU_FLUORO','KERMA_REF') NOT NULL,
  nilai           DECIMAL(12,3) NOT NULL COMMENT 'Satuan: CTDIVOL mGy · DLP mGy·cm · DAP Gy·cm² · WAKTU_FLUORO detik · KERMA_REF mGy',
  sumber          VARCHAR(150) NOT NULL COMMENT 'Mis. DRL nasional BAPETEN (Si-INTAN) 20xx / DRL lokal RS',
  aktif           TINYINT(1) NOT NULL DEFAULT 1,
  dibuat_oleh     BIGINT UNSIGNED NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_drl (modalitas, layanan_id, kelompok_usia, besaran),
  CONSTRAINT fk_drl_layanan FOREIGN KEY (layanan_id) REFERENCES layanan (id),
  CONSTRAINT fk_drl_user FOREIGN KEY (dibuat_oleh) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS radiasi_dosis (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_item_id       BIGINT UNSIGNED NOT NULL,
  order_id            BIGINT UNSIGNED NOT NULL,
  kunjungan_id        BIGINT UNSIGNED NOT NULL,
  pasien_id           BIGINT UNSIGNED NOT NULL,
  layanan_id          BIGINT UNSIGNED NOT NULL,
  modalitas           VARCHAR(4)   NOT NULL,
  waktu_pemeriksaan   DATETIME     NOT NULL,
  kelompok_usia       ENUM('DEWASA','ANAK') NOT NULL COMMENT 'ANAK = < 18 tahun saat pemeriksaan',
  berat_badan_kg      DECIMAL(5,1) NULL,
  ctdivol_mgy         DECIMAL(10,3) NULL COMMENT 'CT: CTDIvol rata-rata (mGy)',
  dlp_mgycm           DECIMAL(12,3) NULL COMMENT 'CT: DLP total (mGy·cm)',
  dap_gycm2           DECIMAL(12,4) NULL COMMENT 'DAP/KAP total (Gy·cm²)',
  kerma_ref_mgy       DECIMAL(10,3) NULL COMMENT 'Kerma udara di titik referensi pasien (mGy) — intervensional',
  waktu_fluoro_detik  DECIMAL(10,1) NULL,
  kvp                 DECIMAL(6,1)  NULL,
  mas                 DECIMAL(10,2) NULL,
  jumlah_eksposur     SMALLINT UNSIGNED NULL COMMENT 'Jumlah paparan/akuisisi (radiografi)',
  study_uid           VARCHAR(64)  NULL COMMENT 'StudyInstanceUID DICOM (bila dari RDSR)',
  sumber              ENUM('MANUAL','RDSR','HL7','MPPS') NOT NULL DEFAULT 'MANUAL',
  melebihi_drl        TINYINT(1) NOT NULL DEFAULT 0,
  peringatan          JSON NULL COMMENT '[{ besaran, nilai, drl, drl_id, persen }] saat disimpan',
  catatan             VARCHAR(500) NULL COMMENT 'Wajib bila melebihi DRL: justifikasi klinis/teknis',
  petugas_id          BIGINT UNSIGNED NULL COMMENT 'Pengguna yang mencatat / akun gateway',
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_dosis_item (order_item_id),
  KEY idx_dosis_pasien (pasien_id, waktu_pemeriksaan),
  KEY idx_dosis_waktu (waktu_pemeriksaan, modalitas),
  KEY idx_dosis_layanan (layanan_id, waktu_pemeriksaan),
  CONSTRAINT fk_dosis_item FOREIGN KEY (order_item_id) REFERENCES order_penunjang_item (id),
  CONSTRAINT fk_dosis_order FOREIGN KEY (order_id) REFERENCES order_penunjang (id),
  CONSTRAINT fk_dosis_kunj FOREIGN KEY (kunjungan_id) REFERENCES kunjungan (id),
  CONSTRAINT fk_dosis_pasien FOREIGN KEY (pasien_id) REFERENCES pasien (id),
  CONSTRAINT fk_dosis_layanan FOREIGN KEY (layanan_id) REFERENCES layanan (id),
  CONSTRAINT fk_dosis_user FOREIGN KEY (petugas_id) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
