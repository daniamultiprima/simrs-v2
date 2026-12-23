-- =============================================================================
--  691 — SATUSEHAT KEFARMASIAN (Playbook Pelayanan Kefarmasian v1.3, 28-11-2024; SANDBOX) — N2-15
--  Dasar: Permenkes 5/2026 Ps. 78 (resep elektronik bagian RME), Permenkes 24/2022.
--
--  Alur RS (playbook Gambar 3): Encounter → Observation BB & TB → MedicationRequest (+Dispense)
--  → POST DocumentReference dokumen resep (type LOINC 57833-6, identifier jenis pembiayaan
--  coverage-type + No. SEP, custodian Organization, content homepage/kontak emergensi/konfirmasi
--  resep documentformat DF000001–DF000003, context.related MedicationRequest)
--  → GET DocumentReference/{id} → Nomor Resep Nasional (NRN).
--  Satu baris per resep (status kirim + NRN). Fase NONAKTIF bawaan (Konsol → SATUSEHAT Lanjutan).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS satusehat_resep_dokumen (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  resep_id               BIGINT UNSIGNED NOT NULL,
  kunjungan_id           BIGINT UNSIGNED NOT NULL,
  status                 ENUM('PENDING','PROSES','TERKIRIM','GAGAL','DILEWATI') NOT NULL DEFAULT 'PENDING',
  document_reference_id  VARCHAR(64)  NULL,
  nomor_resep_nasional   VARCHAR(80)  NULL,
  nrn_system             VARCHAR(255) NULL COMMENT 'identifier.system tempat NRN ditemukan pada balikan',
  attempts               INT          NOT NULL DEFAULT 0,
  next_attempt_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  prasyarat              JSON         NULL,
  catatan                JSON         NULL,
  last_error             VARCHAR(2000) NULL,
  last_payload           MEDIUMTEXT   NULL,
  last_response          MEDIUMTEXT   NULL,
  terkirim_at            DATETIME     NULL,
  created_at             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ss_resep_dok (resep_id),
  KEY idx_ss_resep_dok_worker (status, next_attempt_at),
  KEY idx_ss_resep_dok_kunjungan (kunjungan_id),
  CONSTRAINT fk_ss_resep_dok_resep FOREIGN KEY (resep_id) REFERENCES resep(id) ON DELETE CASCADE,
  CONSTRAINT fk_ss_resep_dok_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
