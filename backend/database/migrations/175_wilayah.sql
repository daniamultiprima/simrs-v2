-- =============================================================================
-- 175 · DATA WILAYAH ADMINISTRASI (Kepmendagri)
--
-- Tabel `wilayah` (001) diisi otomatis oleh modul wilayah:
--   * saat server pertama kali jalan & tabel kosong → impor snapshot bawaan
--     (database/data/wilayah.sql.gz, bisa tanpa internet);
--   * berkala (default mingguan) → cek versi terbaru sumber terbuka
--     github.com/cahyadsn/wilayah (MIT, mengikuti Kepmendagri terbaru) dan
--     perbarui bila berubah. Bisa juga dipicu manual dari Konsol Super Admin.
--
-- Kode yang sudah tidak ada di Kepmendagri terbaru TIDAK dihapus (masih dirujuk
-- alamat pasien lama) — hanya ditandai aktif = 0 sehingga tidak muncul di pilihan.
-- =============================================================================

ALTER TABLE wilayah
  ADD COLUMN aktif         TINYINT(1) NOT NULL DEFAULT 1 AFTER induk_kode,
  ADD COLUMN diperbarui_at DATETIME   NULL AFTER aktif,
  ADD KEY idx_wilayah_level (level, aktif);
