-- =============================================================================
--  160 (lanjutan) — tulis ulang trg_audit_no_delete dengan BEGIN…END.
--  Versi satu-baris ikut menyimpan ";" di badan trigger sehingga hasil mysqldump
--  tidak bisa dipulihkan (ERROR 1064 saat restore). Perilaku tetap sama.
-- =============================================================================
DROP TRIGGER IF EXISTS trg_audit_no_delete;
CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_log FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log bersifat append-only';
END;
