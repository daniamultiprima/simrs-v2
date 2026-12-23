-- =============================================================================
-- 232 — PENCATATAN TERSTRUKTUR KIA & KB untuk RL SIRS 6.3
--   RL 3.6  Kebidanan                     → kia_kebidanan  (satu catatan per kunjungan)
--   RL 3.7  Neonatal, Bayi, dan Balita    → kia_neonatal   (satu catatan per bayi/balita; kembar = beberapa catatan)
--   RL 3.16 Keluarga Berencana            → kia_kb         (satu catatan per pelayanan KB)
--
-- Kolom `kegiatan` = array JSON kunci kegiatan (lihat backend/src/modules/pelaporan/rl3-kegiatan.js,
-- BARIS_RL36 / BARIS_RL37) sehingga nomor baris formulir tetap di satu tempat.
-- Hidup/mati & dirujuk diturunkan dari kunjungan (cara_pulang / keadaan_pulang) saat laporan disusun.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS kia_kebidanan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  pasien_id        BIGINT UNSIGNED NOT NULL,
  tanggal          DATE         NOT NULL COMMENT 'Tanggal kegiatan (periode laporan)',
  asal_rujukan     ENUM('NON_RUJUKAN','RS','BIDAN','PUSKESMAS','FASKES_LAIN','NON_MEDIS') NOT NULL DEFAULT 'NON_RUJUKAN',
  kegiatan         JSON         NOT NULL COMMENT 'Array kunci kegiatan RL 3.6 (buku_kia, antenatal, persalinan_sc, ko_preeklamsia, ...)',
  sebab_kematian   VARCHAR(40)  NULL COMMENT 'Kunci komplikasi penyebab utama bila ibu meninggal',
  catatan          VARCHAR(500) NULL,
  created_by       BIGINT UNSIGNED NULL,
  updated_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kia_kebidanan_kunjungan (kunjungan_id),
  KEY idx_kia_kebidanan_tanggal (tanggal),
  CONSTRAINT fk_kia_keb_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kia_keb_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kia_neonatal (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id        BIGINT UNSIGNED NOT NULL COMMENT 'Kunjungan bayi/balita; untuk kelahiran boleh kunjungan ibu',
  pasien_id           BIGINT UNSIGNED NOT NULL,
  tanggal             DATE         NOT NULL,
  asal_rujukan        ENUM('NON_RUJUKAN','RS','BIDAN','PUSKESMAS','FASKES_LAIN','NON_MEDIS') NOT NULL DEFAULT 'NON_RUJUKAN',
  status_lahir        ENUM('HIDUP','MATI_ANTEPARTUM','MATI_INTRAPARTUM') NULL COMMENT 'Diisi bila kelahiran terjadi di RS; NULL = kunjungan bayi/balita',
  usia_gestasi_minggu TINYINT UNSIGNED NULL,
  berat_lahir_gram    SMALLINT UNSIGNED NULL,
  kegiatan            JSON         NOT NULL COMMENT 'Array kunci kegiatan RL 3.7 (imd, shk, kn_asfiksia, bayi_bcg, gizi_buruk, ...)',
  sebab_kematian      VARCHAR(40)  NULL COMMENT 'Kunci komplikasi neonatal penyebab utama kematian',
  catatan             VARCHAR(500) NULL,
  created_by          BIGINT UNSIGNED NULL,
  updated_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_kia_neonatal_kunjungan (kunjungan_id),
  KEY idx_kia_neonatal_tanggal (tanggal),
  CONSTRAINT fk_kia_neo_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kia_neo_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kia_kb (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id  BIGINT UNSIGNED NOT NULL,
  pasien_id     BIGINT UNSIGNED NOT NULL,
  tanggal       DATE         NOT NULL,
  metode        ENUM('MOW','MOP','IMPLAN','AKDR','SUNTIK','PIL','KONDOM','MAL') NOT NULL,
  pelayanan     ENUM('PASCA_PERSALINAN','PASCA_KEGUGURAN','INTERVAL') NULL COMMENT 'NULL = kunjungan tanpa pemasangan/pemberian (mis. penanganan efek samping)',
  komplikasi    TINYINT(1)   NOT NULL DEFAULT 0,
  kegagalan     TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Akseptor hamil',
  efek_samping  TINYINT(1)   NOT NULL DEFAULT 0,
  drop_out      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Tidak melanjutkan kontrasepsi',
  catatan       VARCHAR(500) NULL,
  created_by    BIGINT UNSIGNED NULL,
  updated_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_kia_kb_kunjungan (kunjungan_id),
  KEY idx_kia_kb_tanggal (tanggal),
  CONSTRAINT fk_kia_kb_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kia_kb_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
