-- =============================================================================
-- 721 — PENERUSAN LOG KEAMANAN KE SIEM (N2-36)
--
-- Dasar: Perpres 82/2022 tentang Pelindungan Infrastruktur Informasi Vital (penyelenggara IIV
-- sektor kesehatan wajib memantau & melaporkan insiden siber), latihan TTX BSSN–Kemenkes
-- 27-10-2026; ISO/IEC 27001:2022 A.8.15 (logging) & A.8.16 (pemantauan); UU 27/2022 PDP Ps. 16
-- (minimisasi data — payload SIEM hanya identitas akun/IP/peristiwa, tanpa data pasien).
--
-- siem_antrian = outbox peristiwa keamanan (securityLog + audit akses terpilih) yang dikirim
-- pekerja `siem` (modules/keamanan/siem.js) via syslog RFC 5424 TCP/TLS atau HTTP webhook,
-- dengan coba ulang bertahap. Baris terkirim dibersihkan setelah 7 hari, gagal setelah 30 hari.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS siem_antrian (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  waktu            DATETIME(3)  NOT NULL COMMENT 'Waktu peristiwa (zona DB)',
  waktu_iso        VARCHAR(30)  NOT NULL COMMENT 'Waktu peristiwa UTC ISO-8601 (dipakai di pesan syslog)',
  event            VARCHAR(60)  NOT NULL,
  tingkat          TINYINT UNSIGNED NOT NULL DEFAULT 5 COMMENT 'Severity syslog RFC 5424 (0 darurat … 7 debug)',
  payload          JSON         NOT NULL COMMENT 'Sudah diminimalkan — tanpa data pasien',
  status           ENUM('PENDING','PROSES','TERKIRIM','GAGAL') NOT NULL DEFAULT 'PENDING',
  percobaan        SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  next_attempt_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_error       VARCHAR(500) NULL,
  terkirim_at      DATETIME     NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_siem_worker (status, next_attempt_at),
  KEY idx_siem_status_update (status, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
