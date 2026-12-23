-- =============================================================================
-- 191 — Audit formulir: DOKUMENTASI PELAPORAN NILAI KRITIS LABORATORIUM
--
-- Dasar: SKP 2 (komunikasi efektif — pelaporan hasil kritis dengan baca ulang),
-- STARKES 2024, dan Indikator Nasional Mutu "Kepatuhan pelaporan hasil kritis
-- laboratorium" (dilaporkan ≤ 30 menit). Sebelumnya sistem hanya mengirim
-- notifikasi layar tanpa mencatat SIAPA melapor, KEPADA SIAPA, KAPAN, dan
-- apakah penerima sudah membaca ulang (read back) hasil tersebut.
-- =============================================================================
ALTER TABLE order_penunjang
  ADD COLUMN kritis_lapor_at       DATETIME     NULL COMMENT 'Waktu hasil kritis dilaporkan ke DPJP/perawat' AFTER validator_id,
  ADD COLUMN kritis_lapor_oleh     BIGINT UNSIGNED NULL COMMENT 'Pengguna (petugas lab) yang melapor' AFTER kritis_lapor_at,
  ADD COLUMN kritis_penerima       VARCHAR(150) NULL COMMENT 'Nama & profesi penerima laporan' AFTER kritis_lapor_oleh,
  ADD COLUMN kritis_media          VARCHAR(20)  NULL COMMENT 'TELEPON | LANGSUNG | PESAN' AFTER kritis_penerima,
  ADD COLUMN kritis_baca_ulang     TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Penerima sudah membaca ulang (read back)' AFTER kritis_media,
  ADD COLUMN kritis_catatan        VARCHAR(255) NULL AFTER kritis_baca_ulang;
