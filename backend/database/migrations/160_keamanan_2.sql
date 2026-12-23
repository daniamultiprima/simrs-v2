-- =============================================================================
--  160 (lanjutan) — audit_log: izinkan HANYA pengisian rantai hash satu kali.
--
--  Baris audit ditulis dulu tanpa hash (di dalam transaksi pemanggil), lalu
--  "penyambung rantai" mengisi seq/prev_hash/hash secara berurutan setelah
--  commit. Setelah hash terisi, baris tidak bisa diubah lagi.
-- =============================================================================
DROP TRIGGER IF EXISTS trg_audit_no_update;
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_log FOR EACH ROW
BEGIN
  IF OLD.hash IS NOT NULL
     OR NOT (NEW.pengguna_id <=> OLD.pengguna_id) OR NEW.aksi <> OLD.aksi OR NEW.entitas <> OLD.entitas
     OR NOT (NEW.entitas_id <=> OLD.entitas_id) OR NOT (NEW.data <=> OLD.data) OR NOT (NEW.ip <=> OLD.ip)
     OR NEW.created_at <> OLD.created_at OR NOT (NEW.request_id <=> OLD.request_id) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log bersifat append-only';
  END IF;
END;
