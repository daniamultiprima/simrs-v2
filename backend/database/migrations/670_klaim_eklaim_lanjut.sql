-- =============================================================================
-- 670 — E-KLAIM LANJUTAN: SITB, GROUPING STAGE 2 (SPECIAL CMG), DATA KLINIS 5.10.6, PAYOR NON-JKN
--       (ANALISIS-GAP-2026-NOV N1-06, N1-07, N1-08)
--
-- Dasar (Manual Web Service E-Klaim 5.10 — salinan https://eklaim-manual-ws.netlify.app/,
--        cocokkan dengan E-Klaim yang terpasang di RS):
--  - sitb_validate { nomor_sep, nomor_register_sitb } → response.status VALID|INVALID; sitb_invalidate
--    { nomor_sep }. Wajib untuk diagnosis TB A15–A19; tanpa validasi claim_final gagal (E2066).
--  - grouper stage 2 { nomor_sep, special_cmg: "KODE#KODE" } — kode dari special_cmg_option stage 1
--    (Special Procedure / Prosthesis / Drug / Investigation), tarif = tarif dasar + top-up special CMG.
--  - set_claim_data 5.10.6: ventilator{use_ind,start_dttm,stop_dttm}, persalinan{usia_kehamilan,
--    gravida, partus, abortus, onset_kontraksi, delivery[] (+ SHK)}, apgar{menit_1, menit_5},
--    dializer_single_use, kantong_darah, alteplase_ind, bayi_lahir_status_cd (payor_id 73),
--    nomor_kartu_t "klaim_ibu".
--  - generate_claim_number → claim_number dipakai sebagai nomor_sep untuk jaminan non-JKN
--    (COVID-19, KIPI, Bayi Baru Lahir, Co-Insidense).
-- Kolom ditambahkan secara idempoten (dijaga information_schema).
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'klaim' AND COLUMN_NAME = 'sitb_no_register');
SET @sql := IF(@ada = 0, "ALTER TABLE klaim
  ADD COLUMN sitb_no_register  VARCHAR(30)   NULL COMMENT 'nomor_register_sitb (pasien TB A15–A19)',
  ADD COLUMN sitb_status       VARCHAR(10)   NULL COMMENT 'VALID | INVALID | BATAL (hasil sitb_validate / sitb_invalidate)',
  ADD COLUMN sitb_detail       VARCHAR(255)  NULL COMMENT 'response.detail E-Klaim',
  ADD COLUMN sitb_at           DATETIME      NULL,
  ADD COLUMN sitb_by           BIGINT UNSIGNED NULL,
  ADD COLUMN grouping_stage    TINYINT UNSIGNED NULL COMMENT '1 = stage 1, 2 = stage 2 (special CMG)',
  ADD COLUMN tarif_dasar       DECIMAL(14,2) NULL COMMENT 'base_tariff grouper (tanpa top-up special CMG)',
  ADD COLUMN special_cmg       VARCHAR(100)  NULL COMMENT 'Kode special_cmg yang dipilih (gabung #)',
  ADD COLUMN special_cmg_hasil JSON          NULL COMMENT 'response.special_cmg stage 2 [{code,description,tariff,type}]',
  ADD COLUMN tarif_special_cmg DECIMAL(14,2) NULL COMMENT 'Jumlah tarif top-up special CMG',
  ADD COLUMN data_eklaim       JSON          NULL COMMENT 'Koreksi koder data klinis set_claim_data 5.10.6 (ventilator, persalinan, apgar, dll.)',
  ADD COLUMN payor_kode        VARCHAR(30)   NULL COMMENT 'Kode payor E-Klaim dari pengaturan klaim_lanjut (NULL = JKN)',
  ADD COLUMN nomor_klaim       VARCHAR(30)   NULL COMMENT 'claim_number generate_claim_number (payor non-JKN) — dipakai sebagai nomor_sep E-Klaim',
  ADD COLUMN nomor_klaim_at    DATETIME      NULL,
  ADD KEY idx_klaim_nomor_klaim (nomor_klaim),
  ADD CONSTRAINT fk_klaim_sitb_by FOREIGN KEY (sitb_by) REFERENCES pengguna(id)", 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
