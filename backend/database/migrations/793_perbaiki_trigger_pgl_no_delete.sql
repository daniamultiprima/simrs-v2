-- =============================================================================
-- 793 — PERBAIKAN TRIGGER trg_pgl_no_delete (pasien_gabung_log, migrasi 450) (backup tidak dapat dipulihkan)
--
-- Trigger satu-pernyataan (tanpa BEGIN…END) yang dibuat di tengah berkas migrasi multi-statement ikut
-- menyimpan titik koma penutup di badan trigger ("... 'append-only';"). mysqldump lalu menulis
-- "...'; */;;" sehingga RESTORE GAGAL (ERROR 1064 near '*/'). Trigger dibuat ulang tanpa titik koma di
-- badan: CREATE TRIGGER sengaja menjadi PERNYATAAN TERAKHIR berkas ini (satu trigger per berkas).
-- Perilaku tidak berubah. Dijaga oleh tests/trigger-backup.test.js.
-- =============================================================================
DROP TRIGGER IF EXISTS trg_pgl_no_delete;
CREATE TRIGGER trg_pgl_no_delete BEFORE DELETE ON pasien_gabung_log FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pasien_gabung_log bersifat append-only'
