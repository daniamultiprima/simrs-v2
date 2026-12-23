-- =============================================================================
--  237 — AUDIT GIZI: ADIME terstruktur & sisa makanan (Comstock 6 poin)
--
--  1. gizi_asesmen: domain & kode diagnosis gizi (terminologi IDNT / Nutrition
--     Care Process — domain Asupan (NI), Klinis (NC), Perilaku-Lingkungan (NB)),
--     data antropometri ringkas, dan skrining yang menjadi dasar asesmen.
--  2. gizi_distribusi: sisa makanan metode Comstock 6 poin
--     (0 = habis, 25, 50, 75, 95 = hanya dimakan 1 sendok, 100 = utuh)
--     + sisa per komponen (makanan pokok, lauk hewani, lauk nabati, sayur, buah).
--     Sebelumnya CHECK hanya 0/25/50/75/100 sehingga skala 95 % tidak bisa dicatat.
--  MySQL 8 (CHECK constraint ditegakkan sejak 8.0.16).
-- =============================================================================

ALTER TABLE gizi_asesmen
  ADD COLUMN diagnosis_domain ENUM('NI','NC','NB') NULL COMMENT 'Domain diagnosis gizi IDNT: NI asupan, NC klinis, NB perilaku-lingkungan' AFTER diagnosis,
  ADD COLUMN diagnosis_kode   VARCHAR(20)  NULL COMMENT 'Kode IDNT, mis. NI-2.1, NC-3.1' AFTER diagnosis_domain,
  ADD COLUMN berat_badan      DECIMAL(5,1) NULL COMMENT 'kg' AFTER evaluasi,
  ADD COLUMN tinggi_badan     DECIMAL(5,1) NULL COMMENT 'cm' AFTER berat_badan,
  ADD COLUMN lila             DECIMAL(4,1) NULL COMMENT 'Lingkar lengan atas (cm)' AFTER tinggi_badan,
  ADD COLUMN kebutuhan_protein DECIMAL(5,1) NULL COMMENT 'gram/hari' AFTER kebutuhan_kalori;

ALTER TABLE gizi_distribusi DROP CHECK chk_dist_sisa;
ALTER TABLE gizi_distribusi
  ADD COLUMN sisa_komponen JSON NULL COMMENT '{"pokok":0-100,"hewani":..,"nabati":..,"sayur":..,"buah":..} skala Comstock' AFTER sisa_persen,
  ADD CONSTRAINT chk_dist_sisa CHECK (sisa_persen IS NULL OR sisa_persen IN (0,25,50,75,95,100));
