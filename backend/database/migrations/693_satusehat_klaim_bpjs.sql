-- =============================================================================
--  693 — SATUSEHAT PEMBIAYAAN: KLAIM BPJS KESEHATAN (Playbook Klaim BPJS-K V2, 24-08-2026; SANDBOX) — N2-16b
--  Dasar: Peraturan BPJS Kesehatan 7/2018 (administrasi klaim), Juknis Integrasi E-Klaim – V-Klaim
--  (23-09-2024), Permenkes 24/2022.
--
--  Alur playbook (Bab C): GET Coverage (dikirim BPJS-K) → [CoverageEligibilityRequest +
--  QuestionnaireResponse Q0006 → CoverageEligibilityResponse (No. SEP, jkn-claim-number)] →
--  Encounter → Account (PBILLACCT) + PATCH Encounter.account → data klinis → ChargeItem per item
--  tindakan/obat (KPTL / KFA, extension unitPrice & totalPrice) → Invoice saat pulang (lineItem
--  surcharge, totalNet). Pengajuan Claim dilakukan E-Klaim; hasil purifikasi/verifikasi = ClaimResponse.
--  Fase NONAKTIF bawaan.
-- =============================================================================
SET NAMES utf8mb4;

-- Kode KPTL (Klasifikasi Prosedur & Tindakan Layanan, http://terminology.kemkes.go.id/CodeSystem/kptl)
-- untuk ChargeItem.code tindakan/layanan.
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'layanan' AND COLUMN_NAME = 'kptl_kode');
SET @sql := IF(@ada = 0,
  "ALTER TABLE layanan ADD COLUMN kptl_kode VARCHAR(20) NULL COMMENT 'Kode KPTL Kemkes (ChargeItem/Invoice SATUSEHAT)' AFTER loinc",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Status klaim SATUSEHAT per kunjungan.
CREATE TABLE IF NOT EXISTS satusehat_klaim (
  kunjungan_id          BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  coverage_id           VARCHAR(64)  NULL,
  eligibility_id        VARCHAR(64)  NULL COMMENT 'CoverageEligibilityRequest',
  eligibility_resp_id   VARCHAR(64)  NULL COMMENT 'CoverageEligibilityResponse',
  no_sep                VARCHAR(40)  NULL COMMENT 'No. SEP dari CoverageEligibilityResponse (jkn-claim-number)',
  account_id            VARCHAR(64)  NULL,
  encounter_ok_at       DATETIME     NULL COMMENT 'Encounter.account terverifikasi berisi Account',
  invoice_id            VARCHAR(64)  NULL,
  invoice_total         DECIMAL(14,2) NULL,
  status                ENUM('PENDING','PROSES','AKUN','TAGIHAN','SELESAI','GAGAL','DILEWATI') NOT NULL DEFAULT 'PENDING',
  attempts              INT          NOT NULL DEFAULT 0,
  next_attempt_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  prasyarat             JSON         NULL,
  catatan               JSON         NULL,
  last_error            VARCHAR(2000) NULL,
  last_payload          MEDIUMTEXT   NULL,
  last_response         MEDIUMTEXT   NULL,
  claim_response        JSON         NULL COMMENT 'Ringkasan ClaimResponse terakhir (purifikasi/verifikasi, excess)',
  claim_response_at     DATETIME     NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_ss_klaim_worker (status, next_attempt_at),
  CONSTRAINT fk_ss_klaim_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ChargeItem yang sudah terkirim per item tagihan (idempotensi).
CREATE TABLE IF NOT EXISTS satusehat_chargeitem (
  tagihan_item_id  BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  chargeitem_id    VARCHAR(64)  NOT NULL,
  kode_sistem      ENUM('KPTL','KFA') NOT NULL,
  kode             VARCHAR(30)  NOT NULL,
  qty              DECIMAL(10,2) NOT NULL,
  harga            DECIMAL(14,2) NOT NULL,
  dibatalkan_at    DATETIME     NULL COMMENT 'Item tagihan dihapus → ChargeItem di-PUT entered-in-error',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_ss_ci_kunjungan (kunjungan_id),
  CONSTRAINT fk_ss_ci_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
