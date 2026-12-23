-- =============================================================================
-- 602 — SELISIH BIAYA NAIK KELAS JKN (P2-06 ANALISIS-GAP-2026)
--
-- Dasar: Perpres 82/2018 Ps. 51 (peningkatan kelas atas keinginan sendiri, kecuali PBI & PBPU/BP
-- kelas III); Permenkes 3/2023 Ps. 48 (selisih tarif INA-CBG antarkelas; di atas kelas 1 paling
-- banyak 75% tarif INA-CBG kelas 1; rawat jalan eksekutif paling banyak Rp400.000/episode).
-- E-Klaim 5.8 set_claim_data: upgrade_class_ind, upgrade_class_class, upgrade_class_los,
-- upgrade_class_payor, add_payment_pct (kelimanya harus dikirim bersamaan — galat E2064);
-- grouper mengembalikan add_payment_amt & tarif_alt (tarif per kelas).
-- =============================================================================

ALTER TABLE klaim
  ADD COLUMN naik_kelas         VARCHAR(10)  NULL COMMENT 'upgrade_class_class: kelas_1 | kelas_2 | vip | vvip',
  ADD COLUMN naik_kelas_los     INT          NULL COMMENT 'upgrade_class_los (hari)',
  ADD COLUMN naik_kelas_payor   VARCHAR(20)  NULL COMMENT 'peserta | pemberi_kerja | asuransi_tambahan',
  ADD COLUMN naik_kelas_pct     DECIMAL(5,2) NULL COMMENT 'add_payment_pct (VIP/VVIP), 0–75',
  ADD COLUMN selisih_naik_kelas DECIMAL(14,2) NULL COMMENT 'Selisih biaya ditanggung peserta (add_payment_amt / hitung lokal)',
  ADD COLUMN selisih_sumber     VARCHAR(20)  NULL COMMENT 'EKLAIM (add_payment_amt) | HITUNG (tarif_alt) | MANUAL';
