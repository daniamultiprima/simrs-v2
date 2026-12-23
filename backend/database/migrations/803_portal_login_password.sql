-- Portal pasien: 3 cara masuk — password, kode WhatsApp, kode email (masing-masing bisa dinonaktifkan Super Admin
-- di pengaturan `portal_login`). Password OPSIONAL: dibuat pasien sendiri setelah masuk dengan kode (WA/email),
-- disimpan bcrypt. Lupa password = masuk dengan kode lalu buat password baru. Idempoten.
CREATE TABLE IF NOT EXISTS portal_akun (
  pasien_id           BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  password_hash       VARCHAR(100) NOT NULL COMMENT 'bcrypt',
  password_diubah_at  DATETIME     NOT NULL,
  gagal_login         INT          NOT NULL DEFAULT 0,
  terkunci_sampai     DATETIME     NULL COMMENT 'Dikunci sementara setelah salah password berulang',
  login_terakhir      DATETIME     NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_pakun_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cara masuk tiap sesi (audit; ganti password tanpa password lama hanya boleh dari sesi kode WA/email).
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'portal_sesi' AND COLUMN_NAME = 'metode');
SET @sql := IF(@ada = 0, "ALTER TABLE portal_sesi ADD COLUMN metode VARCHAR(12) NULL COMMENT 'PASSWORD | OTP_WA | OTP_EMAIL' AFTER user_agent", 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
