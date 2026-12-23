-- =============================================================================
--  210 — SATUSEHAT: siklus Encounter (arrived → in-progress → finished),
--  Organization sub-unit per unit layanan, status terakhir Encounter terkirim.
--
--  Dasar (dokumentasi resmi, dicek 2026-11):
--   - Playbook Interoperabilitas Rawat Jalan / IGD / Rawat Inap
--     https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rme-rawat-jalan/
--     Encounter dibuat saat pasien datang (POST "arrived"; RI langsung
--     "in-progress"), diperbarui (PUT) saat masuk ruang periksa, lalu PUT
--     "finished" beserta diagnosis saat pulang.
--   - Struktur Organisasi & Lokasi (Organization partOf + Location)
--     https://satusehat.kemkes.go.id/platform/docs/id/fhir/resources/organization/
-- =============================================================================

-- Fase baru ENCOUNTER (dikirim saat pendaftaran / mulai dilayani / batal).
ALTER TABLE satusehat_antrian
  MODIFY COLUMN resource ENUM('ENCOUNTER','INTI','LAB','RADIOLOGI','OBAT','ALERGI','RESUME') NOT NULL;

-- Status Encounter terakhir yang berhasil dikirim (arrived / triaged / in-progress /
-- finished / cancelled) — agar PUT hanya dikirim bila status berubah.
ALTER TABLE satusehat_resource
  ADD COLUMN status_terkirim VARCHAR(20) NULL COMMENT 'Status Encounter terakhir di SATUSEHAT' AFTER resource_id,
  ADD COLUMN updated_at DATETIME NULL ON UPDATE CURRENT_TIMESTAMP AFTER created_at;

-- Organization sub-unit (type dept, partOf Organization RS) untuk tiap unit.
ALTER TABLE satusehat_location
  ADD COLUMN organization_id VARCHAR(64) NULL COMMENT 'ID Organization sub-unit di SATUSEHAT (khusus baris unit)' AFTER location_id;
