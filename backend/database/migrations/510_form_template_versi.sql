-- =============================================================================
-- 510 — ARSIP VERSI SKEMA FORMULIR ASESMEN
--
-- asesmen.template_versi mencatat versi template saat diisi, tetapi skema versi lama
-- tidak disimpan: setelah template diubah (field dihapus / key / pilihan diganti), asesmen
-- lama ditampilkan & dicetak dengan skema BARU → isian lama "hilang" dari rekam medis.
-- Tabel ini menyimpan skema setiap versi yang pernah dipakai; GET /rme/asesmen/:id memakai
-- skema sesuai asesmen.template_versi (master.routes form-template mengarsip sebelum UPDATE).
--
-- Idempoten: versi yang sedang berlaku diarsipkan sekarang (versi lama sebelum migrasi ini
-- memang tidak bisa dipulihkan).
-- =============================================================================

CREATE TABLE IF NOT EXISTS form_template_versi (
  template_id  BIGINT UNSIGNED NOT NULL,
  versi        INT             NOT NULL,
  skema        JSON            NOT NULL,
  created_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (template_id, versi),
  CONSTRAINT fk_form_template_versi_template FOREIGN KEY (template_id) REFERENCES form_template (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO form_template_versi (template_id, versi, skema)
SELECT id, versi, skema FROM form_template;
