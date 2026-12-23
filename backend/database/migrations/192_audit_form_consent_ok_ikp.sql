-- =============================================================================
-- 192 — Audit formulir: CONSENT, LAPORAN OPERASI, LAPORAN INSIDEN (IKP)
--
-- 1) Consent (Permenkes 290/2008 Pasal 7 ayat 3): penjelasan tindakan kedokteran
--    SEKURANG-KURANGNYA mencakup diagnosis & tata cara, tujuan, alternatif & risikonya,
--    risiko & komplikasi, prognosis, dan PERKIRAAN PEMBIAYAAN. Sebelumnya "tata cara"
--    dan "perkiraan biaya" opsional. Formulir penolakan (Pasal 16) juga harus memuat
--    penjelasan yang diberikan → diagnosis wajib, alternatif dicatat.
--    Kolom `fields` tidak bisa diubah dari layar (hanya teks/nama), jadi aman di-UPDATE.
-- 2) Laporan operasi (STARKES 2024 PAB — isi laporan operasi): nama dokter bedah
--    & ASISTEN, perdarahan & JUMLAH TRANSFUSI. Kolom baru `asisten`, `transfusi_ml`.
-- 3) IKP (PMK 11/2017, formulir laporan insiden internal): "tindakan segera
--    dilakukan oleh" dan "orang pertama yang melaporkan insiden".
-- =============================================================================

UPDATE consent_template SET fields = JSON_ARRAY(
  JSON_OBJECT('key','diagnosis','label','Diagnosis (kerja & banding)','wajib',true),
  JSON_OBJECT('key','dasar_diagnosis','label','Dasar diagnosis (anamnesis, pemeriksaan)','wajib',false),
  JSON_OBJECT('key','tindakan','label','Tindakan kedokteran','wajib',true),
  JSON_OBJECT('key','indikasi','label','Indikasi tindakan','wajib',true),
  JSON_OBJECT('key','tata_cara','label','Tata cara','wajib',true),
  JSON_OBJECT('key','tujuan','label','Tujuan','wajib',true),
  JSON_OBJECT('key','risiko','label','Risiko & komplikasi','wajib',true),
  JSON_OBJECT('key','prognosis','label','Prognosis','wajib',true),
  JSON_OBJECT('key','alternatif','label','Alternatif & risikonya','wajib',true),
  JSON_OBJECT('key','biaya','label','Perkiraan biaya (mis. sesuai tarif RS / ditanggung JKN)','wajib',true)
) WHERE kode = 'INFORMED';

UPDATE consent_template SET fields = JSON_ARRAY(
  JSON_OBJECT('key','diagnosis','label','Diagnosis','wajib',true),
  JSON_OBJECT('key','tindakan','label','Tindakan yang ditolak','wajib',true),
  JSON_OBJECT('key','risiko','label','Risiko / akibat bila tidak dilakukan','wajib',true),
  JSON_OBJECT('key','alternatif','label','Alternatif yang ditawarkan','wajib',false),
  JSON_OBJECT('key','alasan_penolakan','label','Alasan penolakan','wajib',false)
) WHERE kode = 'PENOLAKAN';

ALTER TABLE laporan_operasi
  ADD COLUMN asisten      VARCHAR(255) NULL COMMENT 'Asisten operator, instrumen, dsb.' AFTER icd9_kode,
  ADD COLUMN transfusi_ml INT          NULL COMMENT 'Jumlah transfusi intraoperasi (ml)' AFTER perdarahan_ml;

ALTER TABLE ikp
  ADD COLUMN tindakan_oleh   VARCHAR(40) NULL COMMENT 'Tim / Dokter / Perawat / Petugas lain' AFTER tindakan_segera,
  ADD COLUMN pelapor_pertama VARCHAR(40) NULL COMMENT 'Karyawan / Pasien / Keluarga / Pengunjung / Lainnya' AFTER tindakan_oleh;
