-- =============================================================================
-- 190 — Audit formulir: INSTRUKSI LISAN / TELEPON (TBaK) PADA CPPT
--
-- Dasar: SKP 2 (komunikasi efektif) STARKES 2024 (KMK HK.01.07/MENKES/1596/2024):
-- instruksi lisan/telepon ditulis lengkap, dibaca ulang, dan dikonfirmasi (TBaK)
-- oleh penerima, lalu diverifikasi (ditandatangani) oleh PEMBERI instruksi.
-- Sebelumnya CPPT hanya punya kolom teks `instruksi` tanpa penanda TBaK dan tanpa
-- identitas dokter pemberi instruksi, sehingga kepatuhan TBaK tidak bisa diukur.
-- =============================================================================
ALTER TABLE cppt
  ADD COLUMN tbak            TINYINT(1)      NOT NULL DEFAULT 0 COMMENT 'Instruksi lisan/telepon (Tulis–Baca ulang–Konfirmasi)' AFTER instruksi,
  ADD COLUMN tbak_pemberi_id BIGINT UNSIGNED NULL COMMENT 'Dokter pemberi instruksi lisan/telepon' AFTER tbak,
  ADD CONSTRAINT fk_cppt_tbak_pemberi FOREIGN KEY (tbak_pemberi_id) REFERENCES nakes(id);
