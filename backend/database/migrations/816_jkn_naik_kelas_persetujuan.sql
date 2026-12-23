-- =============================================================================
-- 816 — PERSETUJUAN NAIK KELAS JKN (biaya JKN di kasir & monitoring)
--
-- Permenkes 3/2023 Ps. 48 ayat 9–10: peningkatan kelas atas keinginan sendiri, setelah peserta
-- diberi penjelasan estimasi biaya. Tanpa persetujuan tertulis yang tercatat, selisih naik kelas
-- tidak boleh ditagihkan (bed di atas hak = titip kelas). Perpres 82/2018 Ps. 51 ayat 3 jo.
-- Perpres 59/2024: PBI, peserta didaftarkan Pemda, PPU PHK, PBPU/BP kelas III tidak boleh naik kelas.
-- =============================================================================

ALTER TABLE klaim
  ADD COLUMN naik_kelas_persetujuan_nama VARCHAR(150)    NULL COMMENT 'Nama pasien/keluarga penanda tangan persetujuan naik kelas',
  ADD COLUMN naik_kelas_persetujuan_at   DATETIME        NULL,
  ADD COLUMN naik_kelas_persetujuan_oleh BIGINT UNSIGNED NULL COMMENT 'Petugas yang mencatat (pengguna.id)';
