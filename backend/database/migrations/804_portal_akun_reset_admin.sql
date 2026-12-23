-- Reset password portal pasien oleh Super Admin (pasien lupa password & tidak bisa menerima kode WA/email).
-- Password dari RS = SEMENTARA: pasien wajib menggantinya setelah masuk (petugas tidak boleh tahu password akhir).
-- Idempoten.
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'portal_akun' AND COLUMN_NAME = 'wajib_ganti');
SET @sql := IF(@ada = 0,
  "ALTER TABLE portal_akun
     ADD COLUMN wajib_ganti TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = password sementara dari RS, wajib diganti pasien' AFTER password_diubah_at,
     ADD COLUMN direset_oleh BIGINT UNSIGNED NULL COMMENT 'pengguna (Super Admin) yang terakhir mereset' AFTER wajib_ganti,
     ADD COLUMN direset_at DATETIME NULL AFTER direset_oleh",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
