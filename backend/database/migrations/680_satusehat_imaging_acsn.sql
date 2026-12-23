-- =============================================================================
--  680 — SATUSEHAT ImagingStudy end-to-end (backlog N1-04) — melengkapi migrasi 611.
--
--  Dasar (dokumentasi resmi SATUSEHAT, dicek 2026-11-17):
--   - Arsitektur DICOM: SIMRS membuat order + Accession Number (ACSN), menyimpannya ke MWL dan
--     PADA SAAT YANG SAMA mengirim ServiceRequest ber-ACSN; DICOM Router mencocokkan ACSN citra
--     (0008,0050) dengan ServiceRequest lalu membuat ImagingStudy (basedOn ServiceRequest).
--     https://satusehat.kemkes.go.id/platform/docs/id/dicom-system/architecture/
--     https://satusehat.kemkes.go.id/platform/docs/id/dicom-system/dicom-router/
--   - Playbook Rawat Inap v6.0 Tabel 12: ServiceRequest radiologi identifier ACSN
--     (type v2-0203#ACSN, system http://sys-ids.kemkes.go.id/acsn/{org}).
--   - SE Menkes 971/2026 (5 modul wajib: Encounter, Condition, Medication, Specimen, ImagingStudy).
--  ACSN ≤ 16 karakter (VR SH DICOM PS3.5 §6.2), unik per fasyankes.
--
--  Isi:
--   1. Kolom jadwal kirim ulang ServiceRequest, penanda pencabutan (order batal), galat & ringkasan
--      ImagingStudy pada imaging_pantau.
--   2. ACSN untuk item radiologi lama (pola sama dengan builders/imaging.js#buatAcsn: "R"+YYMMDD+ID 7 digit),
--      menggantikan nomor sementara "{no_order}-{id}" yang > 16 karakter.
--   3. Baris pemantauan untuk order radiologi 90 hari terakhir yang tidak batal (ServiceRequest yang sudah
--      terkirim lewat fase RADIOLOGI langsung dipantau kedatangan ImagingStudy-nya).
--   4. Indeks kepatuhan (satusehat_resource per kunjungan & tipe).
-- =============================================================================
SET NAMES utf8mb4;

ALTER TABLE imaging_pantau
  ADD COLUMN sr_berikut_at DATETIME NULL COMMENT 'Jadwal coba ulang ServiceRequest (PENDING/DILEWATI)' AFTER sr_terkirim_at,
  ADD COLUMN sr_dicabut TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = ServiceRequest sudah di-PUT revoked setelah order batal' AFTER sr_berikut_at,
  ADD COLUMN is_error VARCHAR(500) NULL COMMENT 'Galat pencarian ImagingStudy terakhir' AFTER cek_berikut_at,
  ADD COLUMN is_ringkas JSON NULL COMMENT 'Ringkasan ImagingStudy: modalitas, jumlah series/instance, started' AFTER is_error,
  ADD KEY idx_imgpantau_srjadwal (sr_status, sr_berikut_at),
  ADD KEY idx_imgpantau_order (order_id);

-- ACSN item radiologi lama (termasuk yang batal agar tidak ada nomor sementara tersisa).
UPDATE order_penunjang_item oi
  JOIN order_penunjang o ON o.id = oi.order_id
   SET oi.acsn = CONCAT('R', DATE_FORMAT(o.waktu_order, '%y%m%d'), LPAD(oi.id, 7, '0'))
 WHERE o.jenis = 'RADIOLOGI' AND oi.acsn IS NULL AND oi.id < 1000000000;

-- Pemantauan order radiologi 90 hari terakhir yang tidak batal.
INSERT IGNORE INTO imaging_pantau (order_item_id, order_id, kunjungan_id, acsn, modalitas, sr_status, sr_id, sr_terkirim_at, cek_berikut_at)
SELECT oi.id, o.id, o.kunjungan_id, oi.acsn, l.dicom_modalitas,
       IF(sr.resource_id IS NULL, 'PENDING', 'TERKIRIM'), sr.resource_id, sr.created_at, IF(sr.resource_id IS NULL, NULL, NOW())
  FROM order_penunjang_item oi
  JOIN order_penunjang o ON o.id = oi.order_id
  JOIN layanan l ON l.id = oi.layanan_id
  LEFT JOIN satusehat_resource sr ON sr.entitas = 'order_item' AND sr.entitas_id = oi.id AND sr.resource_type = 'ServiceRequest'
 WHERE o.jenis = 'RADIOLOGI' AND o.status <> 'BATAL' AND oi.status <> 'BATAL' AND oi.acsn IS NOT NULL
   AND o.waktu_order >= DATE_SUB(NOW(), INTERVAL 90 DAY);

ALTER TABLE satusehat_resource ADD KEY idx_ssres_kunj_tipe (kunjungan_id, resource_type);
