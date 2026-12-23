-- =============================================================================
-- 791 — PERBAIKAN TRIGGER trg_kpr_no_update (kunjungan_penjamin_riwayat, migrasi 451) (backup tidak dapat dipulihkan)
--
-- Trigger satu-pernyataan (tanpa BEGIN…END) yang dibuat di tengah berkas migrasi multi-statement ikut
-- menyimpan titik koma penutup di badan trigger ("... 'append-only';"). mysqldump lalu menulis
-- "...'; */;;" sehingga RESTORE GAGAL (ERROR 1064 near '*/'). Trigger dibuat ulang tanpa titik koma di
-- badan: CREATE TRIGGER sengaja menjadi PERNYATAAN TERAKHIR berkas ini (satu trigger per berkas).
-- Perilaku tidak berubah. Dijaga oleh tests/trigger-backup.test.js.
-- =============================================================================
DROP TRIGGER IF EXISTS trg_kpr_no_update;
CREATE TRIGGER trg_kpr_no_update BEFORE UPDATE ON kunjungan_penjamin_riwayat FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'kunjungan_penjamin_riwayat bersifat append-only'
