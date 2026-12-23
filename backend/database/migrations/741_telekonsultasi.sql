-- =============================================================================
--  741 — TELEKONSULTASI PASIEN–RS (N3-03a)
--
--  Dasar: PP 28/2024 (pelaksanaan UU 17/2023 Kesehatan — pelayanan telekesehatan/telemedisin oleh
--  tenaga medis di fasyankes, persetujuan pasien & rekam medis), Permenkes 20/2019 (telemedisin antar
--  fasyankes), Permenkes 24/2022 (RME: hasil telekonsultasi dicatat di RME kunjungan), UU 27/2022 PDP.
--
--  Alur: pasien booking lewat portal (portal_booking.jenis = TELEKONSULTASI) atau petugas menjadwalkan →
--  pasien memberi PERSETUJUAN telemedis di portal (tercatat waktu, versi teks, IP) → dokter MEMBUKA ruang
--  (kunjungan RJ terbentuk; nama ruang video acak 128-bit, tidak dapat ditebak) → pasien & dokter bergabung
--  (tautan hanya diberikan endpoint berautentikasi) → dokter MULAI & SELESAI (durasi tercatat) → CPPT &
--  e-resep dibuat di RME kunjungan tsb; tagihan dibayar lewat pembayaran online portal yang ada.
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'portal_booking' AND COLUMN_NAME = 'jenis');
SET @sql := IF(@ada = 0,
  "ALTER TABLE portal_booking ADD COLUMN jenis ENUM('TATAP_MUKA','TELEKONSULTASI') NOT NULL DEFAULT 'TATAP_MUKA' COMMENT 'TELEKONSULTASI: tidak check-in di anjungan; sesi di modul telekonsultasi' AFTER penjamin_id",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

CREATE TABLE IF NOT EXISTS tele_sesi (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_sesi            VARCHAR(30)  NOT NULL UNIQUE,
  booking_id         BIGINT UNSIGNED NULL UNIQUE,
  pasien_id          BIGINT UNSIGNED NOT NULL,
  unit_id            BIGINT UNSIGNED NOT NULL,
  nakes_id           BIGINT UNSIGNED NOT NULL,
  penjamin_id        BIGINT UNSIGNED NOT NULL,
  jadwal_mulai       DATETIME     NOT NULL,
  jadwal_selesai     DATETIME     NOT NULL,
  keluhan            VARCHAR(300) NULL,
  kunjungan_id       BIGINT UNSIGNED NULL,
  status             ENUM('TERJADWAL','DIBUKA','BERLANGSUNG','SELESAI','BATAL','TIDAK_HADIR') NOT NULL DEFAULT 'TERJADWAL',
  ruang              VARCHAR(100) NULL COMMENT 'Nama ruang video acak (dibuat saat dibuka); tidak pernah tampil di daftar',
  persetujuan_at     DATETIME     NULL,
  persetujuan_versi  VARCHAR(40)  NULL,
  persetujuan_ip     VARCHAR(45)  NULL,
  persetujuan_wali   TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = disetujui keluarga/wali lewat akses keluarga portal',
  dibuka_at          DATETIME     NULL,
  dibuka_by          BIGINT UNSIGNED NULL,
  mulai_at           DATETIME     NULL,
  selesai_at         DATETIME     NULL,
  durasi_detik       INT UNSIGNED NULL,
  catatan            VARCHAR(1000) NULL COMMENT 'Catatan teknis/administratif (bukan catatan klinis — klinis di CPPT)',
  alasan_batal       VARCHAR(255) NULL,
  dibatalkan_oleh    ENUM('PASIEN','PETUGAS') NULL,
  created_by         BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_tsesi_jadwal (jadwal_mulai, status),
  KEY idx_tsesi_nakes (nakes_id, jadwal_mulai),
  KEY idx_tsesi_pasien (pasien_id, jadwal_mulai),
  CONSTRAINT fk_tsesi_booking   FOREIGN KEY (booking_id)   REFERENCES portal_booking(id),
  CONSTRAINT fk_tsesi_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_tsesi_unit      FOREIGN KEY (unit_id)      REFERENCES unit(id),
  CONSTRAINT fk_tsesi_nakes     FOREIGN KEY (nakes_id)     REFERENCES nakes(id),
  CONSTRAINT fk_tsesi_penjamin  FOREIGN KEY (penjamin_id)  REFERENCES penjamin(id),
  CONSTRAINT fk_tsesi_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tele_sesi_log (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sesi_id      BIGINT UNSIGNED NOT NULL,
  peristiwa    VARCHAR(30)  NOT NULL COMMENT 'DIBUAT, PERSETUJUAN, DIBUKA, GABUNG_DOKTER, GABUNG_PASIEN, MULAI, SELESAI, BATAL, TIDAK_HADIR',
  pelaku       ENUM('PETUGAS','PASIEN','WALI','SISTEM') NOT NULL,
  pengguna_id  BIGINT UNSIGNED NULL,
  ip           VARCHAR(45)  NULL,
  catatan      VARCHAR(500) NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_tslog_sesi (sesi_id, id),
  CONSTRAINT fk_tslog_sesi FOREIGN KEY (sesi_id) REFERENCES tele_sesi(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
