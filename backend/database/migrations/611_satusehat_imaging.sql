-- =============================================================================
--  611 — SATUSEHAT ImagingStudy: Accession Number (ACSN) per item order radiologi,
--  kode modalitas DICOM per layanan, dan PEMANTAUAN kedatangan ImagingStudy per order.
--
--  Dasar (dokumentasi resmi SATUSEHAT, dicek 2026-11-06):
--   - Arsitektur Sistem DICOM: SIMRS membuat order + Accession Number, menyimpannya ke
--     MWL (bila ada) dan pada saat yang sama mengirim ServiceRequest ber-ACSN ke SATUSEHAT.
--     DICOM Router menerima C-STORE, membaca Accession Number (0008,0050), mencari
--     ServiceRequest berdasar ACSN, lalu membuat ImagingStudy (basedOn ServiceRequest).
--     https://satusehat.kemkes.go.id/platform/docs/id/dicom-system/architecture/
--     https://satusehat.kemkes.go.id/platform/docs/id/dicom-system/dicom-router/
--   - ImagingStudy: identifier system http://sys-ids.kemkes.go.id/acsn/{org};
--     pencarian GET ImagingStudy?identifier=http://sys-ids.kemkes.go.id/acsn/{org}|{acsn}
--     https://satusehat.kemkes.go.id/platform/docs/id/fhir/resources/imaging-study/
--     https://satusehat.kemkes.go.id/platform/docs/id/api-catalogue/integrations/apis/imaging-study/
--  Panjang ACSN dibatasi 16 karakter: VR "SH" DICOM untuk Accession Number (PS3.5 §6.2).
-- =============================================================================

ALTER TABLE order_penunjang_item
  ADD COLUMN acsn VARCHAR(16) NULL COMMENT 'Accession Number (DICOM 0008,0050) — khusus radiologi, unik' AFTER kesan,
  ADD UNIQUE KEY uq_oitem_acsn (acsn);

ALTER TABLE layanan
  ADD COLUMN dicom_modalitas VARCHAR(4) NULL COMMENT 'Kode modalitas DICOM (CR, DX, CT, MR, US, MG, XA, NM, PT, RF, OT) untuk MWL/ORM' AFTER loinc;

CREATE TABLE IF NOT EXISTS imaging_pantau (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_item_id    BIGINT UNSIGNED NOT NULL,
  order_id         BIGINT UNSIGNED NOT NULL,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  acsn             VARCHAR(16)  NOT NULL,
  modalitas        VARCHAR(4)   NULL,
  -- ServiceRequest radiologi ke SATUSEHAT (wajib ADA sebelum DICOM Router memproses citra).
  sr_status        ENUM('PENDING','TERKIRIM','GAGAL','DILEWATI','BATAL') NOT NULL DEFAULT 'PENDING',
  sr_id            VARCHAR(64)  NULL,
  sr_error         VARCHAR(1000) NULL,
  sr_attempts      INT          NOT NULL DEFAULT 0,
  sr_terkirim_at   DATETIME     NULL,
  -- Order ke Modality Worklist lewat broker HL7 ORM^O01 (diisi gateway HL7, modules/hl7).
  mwl_status       ENUM('TIDAK_AKTIF','PENDING','TERKIRIM','DITOLAK','GAGAL','BATAL') NOT NULL DEFAULT 'TIDAK_AKTIF',
  mwl_error        VARCHAR(500) NULL,
  mwl_terkirim_at  DATETIME     NULL,
  -- Kedatangan ImagingStudy di SATUSEHAT (dibuat DICOM Router, dicari berdasar ACSN).
  is_status        ENUM('MENUNGGU','DITERIMA','BATAL') NOT NULL DEFAULT 'MENUNGGU',
  imagingstudy_id  VARCHAR(64)  NULL,
  is_ditemukan_at  DATETIME     NULL,
  jumlah_cek       INT          NOT NULL DEFAULT 0,
  cek_terakhir_at  DATETIME     NULL,
  cek_berikut_at   DATETIME     NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_imgpantau_item (order_item_id),
  UNIQUE KEY uq_imgpantau_acsn (acsn),
  KEY idx_imgpantau_cek (is_status, cek_berikut_at),
  KEY idx_imgpantau_sr (sr_status, updated_at),
  KEY idx_imgpantau_kunjungan (kunjungan_id),
  KEY idx_imgpantau_dibuat (created_at),
  CONSTRAINT fk_imgpantau_item  FOREIGN KEY (order_item_id) REFERENCES order_penunjang_item(id) ON DELETE CASCADE,
  CONSTRAINT fk_imgpantau_order FOREIGN KEY (order_id)      REFERENCES order_penunjang(id) ON DELETE CASCADE,
  CONSTRAINT fk_imgpantau_kunj  FOREIGN KEY (kunjungan_id)  REFERENCES kunjungan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
