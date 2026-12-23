-- =============================================================================
--  683 — GATEWAY HL7: ADT KELUAR ke LIS / RIS / broker PACS (backlog N2-37) — melengkapi migrasi 614.
--
--  Acuan: HL7 v2.3.1 bab 3 "Patient Administration": ADT^A01 (admisi RI), ADT^A04 (registrasi RJ/IGD),
--  ADT^A08 (pembaruan data), ADT^A03 (pulang), ADT^A40 (gabung pasien — struktur ADT_A39, segmen MRG);
--  IHE Radiology RAD-1 "Patient Registration" & RAD-12 "Patient Update" (ADT ke DSS/OF & image manager).
--  Pesan dibangun ulang dari data terkini saat dikirim (sama seperti ORM), disimpan TERSAMAR di hl7_pesan.
--  Pemicu: event kunjungan.dibuat / kunjungan.selesai / pasien.diubah / pasien.digabung (modules/hl7).
-- =============================================================================
SET NAMES utf8mb4;

ALTER TABLE hl7_pesan
  ADD COLUMN pasien_id    BIGINT UNSIGNED NULL COMMENT 'ADT: pasien subjek pesan' AFTER no_order,
  ADD COLUMN kunjungan_id BIGINT UNSIGNED NULL COMMENT 'ADT: kunjungan (kosong untuk A08 data pasien / A40)' AFTER pasien_id,
  ADD COLUMN konteks      JSON NULL COMMENT 'ADT A40: { mrg_no_rm } No. RM duplikat yang digabung' AFTER kunjungan_id,
  ADD KEY idx_hl7_pasien (pasien_id),
  ADD KEY idx_hl7_kunjungan (kunjungan_id);
