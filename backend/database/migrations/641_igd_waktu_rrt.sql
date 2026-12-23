-- =============================================================================
-- 641 — IGD: WAKTU TIBA, RESPONSE TIME, LOS & BOARDING + AKTIVASI RRT / CODE BLUE (P2-05)
--
-- kunjungan.waktu_tiba         : pasien TIBA di IGD (dicatat triase/satpam; boleh lebih awal dari
--                                 waktu_daftar karena triase boleh mendahului registrasi — temuan A5).
-- kunjungan.waktu_dokter_at    : kontak pertama dokter (door-to-doctor; SPM IGD ≤ 5 menit,
--                                 Kepmenkes 129/Menkes/SK/II/2008).
-- kunjungan.keputusan_rawat_at : keputusan rawat inap dari IGD (awal boarding).
--   LOS IGD  = waktu_tiba → waktu_selesai IGD (pulang / masuk ruang rawat).
--   Boarding = keputusan_rawat_at → admisi RI (kunjungan RI dengan kunjungan_asal_id = IGD).
--
-- rrt_aktivasi : log aktivasi Tim Reaksi Cepat (RRT) / Code Blue. Pemicu otomatis dari NEWS2
--   (skor ≥ 7 = respons darurat oleh tim berkompetensi perawatan kritis — RCP, NEWS2 2017,
--   "Clinical response to NEWS trigger thresholds") atau aktivasi manual. Mencatat waktu
--   aktivasi → diterima → tim tiba → selesai, anggota tim, tindakan, dan luaran.
--   Dasar: STARKES (KMK HK.01.07/MENKES/1596/2024) pelayanan pasien risiko tinggi & resusitasi.
--
-- Setiap ADD COLUMN dijaga information_schema → aman dijalankan ulang.
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kunjungan' AND COLUMN_NAME = 'waktu_tiba');
SET @sql := IF(@ada = 0,
  "ALTER TABLE kunjungan ADD COLUMN waktu_tiba DATETIME NULL COMMENT 'IGD: waktu pasien tiba (door time)' AFTER waktu_daftar",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kunjungan' AND COLUMN_NAME = 'waktu_dokter_at');
SET @sql := IF(@ada = 0,
  "ALTER TABLE kunjungan ADD COLUMN waktu_dokter_at DATETIME NULL COMMENT 'IGD: kontak pertama dokter (door-to-doctor)' AFTER waktu_mulai, ADD COLUMN dokter_pertama_id BIGINT UNSIGNED NULL COMMENT 'IGD: dokter yang pertama memeriksa' AFTER waktu_dokter_at",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kunjungan' AND COLUMN_NAME = 'keputusan_rawat_at');
SET @sql := IF(@ada = 0,
  "ALTER TABLE kunjungan ADD COLUMN keputusan_rawat_at DATETIME NULL COMMENT 'IGD: keputusan rawat inap (awal boarding)' AFTER dokter_pertama_id",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kunjungan' AND INDEX_NAME = 'idx_kunjungan_tiba');
SET @sql := IF(@ada = 0, 'ALTER TABLE kunjungan ADD INDEX idx_kunjungan_tiba (jenis, waktu_tiba)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kunjungan' AND INDEX_NAME = 'idx_kunjungan_asal');
SET @sql := IF(@ada = 0, 'ALTER TABLE kunjungan ADD INDEX idx_kunjungan_asal (kunjungan_asal_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Data lama: waktu tiba = waktu daftar (pendekatan terbaik yang tersedia).
UPDATE kunjungan SET waktu_tiba = waktu_daftar WHERE jenis = 'IGD' AND waktu_tiba IS NULL;

CREATE TABLE IF NOT EXISTS rrt_aktivasi (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_aktivasi     VARCHAR(30)  NOT NULL UNIQUE COMMENT 'RRT-YYYYMMDD-NNN',
  jenis           ENUM('RRT','CODE_BLUE') NOT NULL,
  pemicu          ENUM('NEWS2','MANUAL') NOT NULL,
  kunjungan_id    BIGINT UNSIGNED NULL COMMENT 'NULL = bukan pasien terdaftar (pengunjung/karyawan)',
  pasien_id       BIGINT UNSIGNED NULL,
  unit_id         BIGINT UNSIGNED NULL COMMENT 'Lokasi kejadian',
  lokasi          VARCHAR(150) NULL COMMENT 'Kamar/bed atau lokasi bebas (lobi, parkir, …)',
  tanda_vital_id  BIGINT UNSIGNED NULL COMMENT 'TTV pemicu (NEWS2)',
  skor_news2      TINYINT      NULL,
  keterangan      VARCHAR(500) NULL,
  status          ENUM('AKTIF','DITERIMA','TIBA','SELESAI','BATAL') NOT NULL DEFAULT 'AKTIF',
  diaktifkan_at   DATETIME     NOT NULL,
  diaktifkan_oleh BIGINT UNSIGNED NULL COMMENT 'NULL = otomatis oleh sistem (NEWS2)',
  diterima_at     DATETIME     NULL,
  diterima_oleh   BIGINT UNSIGNED NULL,
  tiba_at         DATETIME     NULL,
  selesai_at      DATETIME     NULL,
  hasil           ENUM('STABIL_DI_RUANGAN','PINDAH_ICU','PINDAH_HCU','PINDAH_OK','ROSC','MENINGGAL','DNR','ALARM_PALSU','LAINNYA') NULL,
  tindakan        VARCHAR(2000) NULL,
  anggota_tim     JSON         NULL COMMENT '["dr. A (ketua)", "Ns. B", …]',
  catatan         VARCHAR(1000) NULL,
  alasan_batal    VARCHAR(255) NULL,
  diselesaikan_oleh BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_rrt_status (status, diaktifkan_at),
  KEY idx_rrt_waktu (diaktifkan_at),
  KEY idx_rrt_kunjungan (kunjungan_id, status),
  CONSTRAINT fk_rrt_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_rrt_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_rrt_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_rrt_ttv FOREIGN KEY (tanda_vital_id) REFERENCES tanda_vital(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Indikator mutu prioritas RS (otomatis, modules/mutu/inm-auto.js). Target dapat diubah Komite Mutu.
INSERT IGNORE INTO mutu_indikator (kode, nama, kategori, definisi, numerator, denominator, satuan, arah, target, sumber_data, auto_kode, urutan) VALUES
 ('IGD-01', 'Waktu tanggap pelayanan dokter di gawat darurat', 'RS',
  'Waktu sejak pasien tiba di IGD sampai mendapat pelayanan dokter. SPM RS (Kepmenkes 129/Menkes/SK/II/2008): ≤ 5 menit.',
  'Jumlah pasien IGD yang dilayani dokter ≤ 5 menit sejak tiba', 'Jumlah pasien IGD yang tercatat waktu tiba & waktu kontak dokter',
  'PERSEN', 'NAIK', 100, 'OTOMATIS', 'RESPON_IGD', 101),
 ('IGD-02', 'Lama tinggal pasien di IGD ≤ 6 jam', 'RS',
  'Waktu tiba di IGD sampai keluar IGD (pulang / masuk ruang rawat / dirujuk). Ambang 6 jam = kebijakan RS (dapat diubah).',
  'Jumlah pasien IGD dengan lama tinggal ≤ 6 jam', 'Jumlah pasien IGD yang sudah keluar IGD',
  'PERSEN', 'NAIK', 80, 'OTOMATIS', 'LOS_IGD', 102);
