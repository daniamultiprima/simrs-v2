-- =============================================================================
--  140 (bagian 3) — Contoh clinical pathway (template awal; WAJIB disesuaikan
--  Komite Medik & PPK RS sebelum dipakai).
-- =============================================================================
SET NAMES utf8mb4;

INSERT IGNORE INTO pathway (kode, nama, icd10_kode, los_target_hari) VALUES ('CP-DBD', 'Demam Berdarah Dengue (dewasa)', 'A91', 4);
SET @pw := (SELECT id FROM pathway WHERE kode = 'CP-DBD');
INSERT INTO pathway_aktivitas (pathway_id, hari_ke, kategori, uraian, wajib, urutan)
SELECT @pw, x.hari, x.kat, x.uraian, x.wajib, x.urut FROM (
  SELECT 1 hari, 'ASESMEN' kat, 'Asesmen awal medis & keperawatan lengkap ≤ 24 jam' uraian, 1 wajib, 1 urut UNION ALL
  SELECT 1, 'PENUNJANG', 'Darah rutin (Hb, Ht, trombosit, leukosit)', 1, 2 UNION ALL
  SELECT 1, 'PENUNJANG', 'NS1 / serologi dengue (IgM/IgG) bila hari demam sesuai', 0, 3 UNION ALL
  SELECT 1, 'OBAT', 'Terapi cairan kristaloid sesuai kebutuhan; antipiretik parasetamol (hindari NSAID)', 1, 4 UNION ALL
  SELECT 1, 'EDUKASI', 'Edukasi tanda bahaya (warning signs) kepada pasien/keluarga', 1, 5 UNION ALL
  SELECT 2, 'PENUNJANG', 'Pemantauan Ht & trombosit tiap 12–24 jam', 1, 1 UNION ALL
  SELECT 2, 'ASESMEN', 'Pantau TTV, balans cairan, tanda kebocoran plasma', 1, 2 UNION ALL
  SELECT 2, 'DIET', 'Diet lunak / sesuai toleransi, asupan cairan oral adekuat', 1, 3 UNION ALL
  SELECT 3, 'PENUNJANG', 'Pemantauan Ht & trombosit (fase kritis)', 1, 1 UNION ALL
  SELECT 3, 'MOBILISASI', 'Mobilisasi bertahap sesuai kondisi', 0, 2 UNION ALL
  SELECT 4, 'OUTCOME', 'Kriteria pulang: bebas demam ≥ 24 jam tanpa antipiretik, trombosit cenderung naik, Ht stabil', 1, 1 UNION ALL
  SELECT 4, 'EDUKASI', 'Edukasi pulang & jadwal kontrol', 1, 2
) x WHERE @pw IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pathway_aktivitas a WHERE a.pathway_id = @pw);
