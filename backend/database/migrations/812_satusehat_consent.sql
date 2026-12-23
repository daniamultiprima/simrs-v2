-- Persetujuan pasien untuk riwayat lintas fasyankes diteruskan ke Consent API SATUSEHAT
-- ({origin}/consent/v1/Consent, aksi OPTIN/OPTOUT). Status pengiriman dicatat per persetujuan.
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'satusehat_riwayat_persetujuan' AND COLUMN_NAME = 'ss_consent_status');
SET @sql := IF(@ada = 0,
  "ALTER TABLE satusehat_riwayat_persetujuan
     ADD COLUMN ss_consent_status ENUM('TERKIRIM','GAGAL','DILEWATI') NULL COMMENT 'OPTIN ke Consent API SATUSEHAT' AFTER alasan_cabut,
     ADD COLUMN ss_consent_id VARCHAR(64) NULL AFTER ss_consent_status,
     ADD COLUMN ss_consent_pesan VARCHAR(255) NULL AFTER ss_consent_id,
     ADD COLUMN ss_consent_at DATETIME NULL AFTER ss_consent_pesan,
     ADD COLUMN ss_optout_status ENUM('TERKIRIM','GAGAL','DILEWATI') NULL COMMENT 'OPTOUT saat dicabut' AFTER ss_consent_at,
     ADD COLUMN ss_optout_pesan VARCHAR(255) NULL AFTER ss_optout_status",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
