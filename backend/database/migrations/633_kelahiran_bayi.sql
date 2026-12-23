-- =============================================================================
-- 633 — JAM LAHIR & REGISTRASI OTOMATIS BAYI BARU LAHIR (backlog P2-17)
--
--   pasien.jam_lahir      jam lahir (RL 4.1 kelompok umur jam; Patient.birthDate SATUSEHAT)
--   pasien.ibu_pasien_id  tautan bayi → pasien ibu (MPI; identifikasi bayi via NIK ibu)
--   pasien.kelahiran_ke   urutan lahir pada kelahiran kembar (multipleBirthInteger; NULL/0 = tunggal)
--   kia_kelahiran         catatan kelahiran per bayi dari kunjungan persalinan ibu
--                         (waktu lahir, JK, BB/PB/LK, gestasi, APGAR, cara lahir, penolong)
--                         → pasien bayi "BY NY <NAMA IBU>" + (opsional) kunjungan bayi
--                         + catatan RL 3.7 (kia_neonatal) dibuat otomatis.
-- Kolom pasien ditambahkan secara idempoten (dijaga information_schema).
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pasien' AND COLUMN_NAME = 'jam_lahir');
SET @sql := IF(@ada = 0, "ALTER TABLE pasien ADD COLUMN jam_lahir TIME NULL COMMENT 'Jam lahir (wajib untuk bayi lahir di RS)' AFTER tanggal_lahir", 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pasien' AND COLUMN_NAME = 'ibu_pasien_id');
SET @sql := IF(@ada = 0, "ALTER TABLE pasien ADD COLUMN ibu_pasien_id BIGINT UNSIGNED NULL COMMENT 'Pasien ibu (bayi lahir di RS)', ADD KEY idx_pasien_ibu (ibu_pasien_id), ADD CONSTRAINT fk_pasien_ibu FOREIGN KEY (ibu_pasien_id) REFERENCES pasien(id)", 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pasien' AND COLUMN_NAME = 'kelahiran_ke');
SET @sql := IF(@ada = 0, "ALTER TABLE pasien ADD COLUMN kelahiran_ke TINYINT UNSIGNED NULL COMMENT 'Urutan lahir kembar (1, 2, ...); NULL = tunggal'", 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

CREATE TABLE IF NOT EXISTS kia_kelahiran (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id        BIGINT UNSIGNED NOT NULL COMMENT 'Kunjungan persalinan ibu',
  ibu_pasien_id       BIGINT UNSIGNED NOT NULL,
  urutan              TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'Bayi ke- pada persalinan ini (kembar)',
  jumlah_bayi         TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '1 = tunggal, 2 = kembar dua, ...',
  waktu_lahir         DATETIME     NOT NULL,
  jenis_kelamin       ENUM('L','P') NOT NULL,
  status_lahir        ENUM('HIDUP','MATI_ANTEPARTUM','MATI_INTRAPARTUM') NOT NULL DEFAULT 'HIDUP',
  berat_lahir_gram    SMALLINT UNSIGNED NULL,
  panjang_badan_cm    DECIMAL(4,1) NULL,
  lingkar_kepala_cm   DECIMAL(4,1) NULL,
  usia_gestasi_minggu TINYINT UNSIGNED NULL,
  cara_lahir          ENUM('SPONTAN','SPONTAN_PENYULIT','VAKUM','FORSEP','SC') NOT NULL DEFAULT 'SPONTAN',
  penolong_id         BIGINT UNSIGNED NULL COMMENT 'Nakes penolong persalinan',
  apgar_1             TINYINT UNSIGNED NULL,
  apgar_5             TINYINT UNSIGNED NULL,
  apgar_10            TINYINT UNSIGNED NULL,
  imd                 TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Inisiasi menyusu dini',
  catatan             VARCHAR(500) NULL,
  bayi_pasien_id      BIGINT UNSIGNED NULL,
  bayi_kunjungan_id   BIGINT UNSIGNED NULL,
  kia_neonatal_id     BIGINT UNSIGNED NULL,
  created_by          BIGINT UNSIGNED NULL,
  updated_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kelahiran_urutan (kunjungan_id, urutan),
  KEY idx_kelahiran_waktu (waktu_lahir),
  KEY idx_kelahiran_bayi (bayi_pasien_id),
  CONSTRAINT fk_kelahiran_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kelahiran_ibu       FOREIGN KEY (ibu_pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_kelahiran_penolong  FOREIGN KEY (penolong_id) REFERENCES nakes(id),
  CONSTRAINT fk_kelahiran_bayi      FOREIGN KEY (bayi_pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_kelahiran_bayi_kj   FOREIGN KEY (bayi_kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Cara masuk kunjungan bayi yang lahir di RS (rawat gabung / perinatologi).
INSERT IGNORE INTO referensi (kategori, kode, nama, urutan) VALUES ('CARA_MASUK', 'LAHIR_DI_RS', 'Lahir di RS (bayi baru lahir)', 90);
