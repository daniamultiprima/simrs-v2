-- =============================================================================
--  692 — SATUSEHAT TANDA TANGAN ELEKTRONIK (Playbook TTE v1.1, 19-10-2026; SANDBOX) — N2-16a
--  Dasar: UU 11/2008 jo. UU 19/2016 (ITE), PP 71/2019, Permenkes 24/2022 Ps. 13 (RME ber-TTE),
--  KMK HK.01.07/MENKES/1166/2023 (Infrastruktur Sertifikat Digital Kesehatan Nasional).
--
--  Alur teknis (playbook Gambar 4, SIMRS – SATUSEHAT FHIR – SSM):
--   1. SIMRS POST dokumen (Composition [+ Consent] / DocumentReference resep / DiagnosticReport /
--      ServiceRequest SPRI — memakai resource yang SUDAH terkirim bila ada)
--   2. POST Provenance (target = dokumen, agent = penanda tangan)
--   3. POST Task code electronic-sign-doc (input document-provenance → Provenance, extension
--      documentName) → SIMRS menampilkan QR berisi Task/{id}
--   4. Penanda tangan memindai QR di aplikasi SATUSEHAT Mobile (SSM) dan menandatangani (JWS)
--   5. SSM PATCH Provenance (+signature, contained Location & Device) & Task (output signed /
--      rejected / exception) → SIMRS memantau GET Task/{id}.
--  Satu baris per dokumen sumber (tte_dokumen atau consent). Fase NONAKTIF bawaan.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS satusehat_tte (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sumber           ENUM('TTE','CONSENT') NOT NULL COMMENT 'tte_dokumen | consent',
  sumber_id        BIGINT UNSIGNED NOT NULL,
  jenis            VARCHAR(40)  NOT NULL COMMENT 'Kode jenis dokumen playbook (lihat builders/tte.js JENIS_TTE)',
  pasien_id        BIGINT UNSIGNED NULL,
  kunjungan_id     BIGINT UNSIGNED NULL,
  target_type      VARCHAR(40)  NULL COMMENT 'Resource dokumen yang ditandatangani',
  target_id        VARCHAR(64)  NULL,
  composition_id   VARCHAR(64)  NULL,
  consent_id       VARCHAR(64)  NULL,
  provenance_id    VARCHAR(64)  NULL,
  task_id          VARCHAR(64)  NULL,
  penanda_tangan   JSON         NULL COMMENT '[{peran, resource, id, nama}] agen Provenance',
  status           ENUM('DRAFT','PROSES','MENUNGGU_TTD','DITANDATANGANI','DITOLAK','GAGAL_TTD','GAGAL') NOT NULL DEFAULT 'DRAFT',
  hasil_kode       VARCHAR(20)  NULL COMMENT 'Task.output.type: signed | rejected | exception',
  prasyarat        JSON         NULL,
  pesan            VARCHAR(1000) NULL,
  last_payload     MEDIUMTEXT   NULL,
  last_response    MEDIUMTEXT   NULL,
  dicek_at         DATETIME     NULL,
  selesai_at       DATETIME     NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ss_tte_sumber (sumber, sumber_id),
  KEY idx_ss_tte_status (status, dicek_at),
  KEY idx_ss_tte_task (task_id),
  CONSTRAINT fk_ss_tte_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_ss_tte_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
