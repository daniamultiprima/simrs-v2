-- =============================================================================
-- 277 — AMBULANS / TRANSPORTASI PASIEN
--
-- Armada (ambulans transport, gawat darurat, mobil jenazah), kru (sopir/perawat/
-- dokter — opsional tertaut ke nakes / pegawai SDM), aturan tarif (flat via tarif
-- layanan atau per km), dan order perjalanan:
--
--   MENUNGGU → DITUGASKAN (armada + kru) → BERANGKAT (km awal) → TIBA → SELESAI (km akhir, BBM)
--        └──────────── BATAL (sebelum berangkat) ───────────┘
--
-- Saat SELESAI, tarif dihitung; bila order tertaut kunjungan, item tagihan dibuat
-- otomatis (sumber LAINNYA, ref ambulans_order) di transaksi yang sama.
-- Pemeliharaan kendaraan dicatat di modul alat (IPSRS) melalui alat_id.
-- =============================================================================

CREATE TABLE IF NOT EXISTS ambulans_armada (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(20)  NOT NULL UNIQUE,
  no_polisi    VARCHAR(15)  NOT NULL UNIQUE,
  nama         VARCHAR(80)  NOT NULL,
  jenis        ENUM('TRANSPORT','GAWAT_DARURAT','JENAZAH') NOT NULL,
  merk         VARCHAR(80)  NULL,
  tahun        SMALLINT UNSIGNED NULL,
  alat_id      BIGINT UNSIGNED NULL COMMENT 'Tautan inventaris (kategori KENDARAAN) untuk pemeliharaan',
  status       ENUM('SIAP','BERTUGAS','PERAWATAN') NOT NULL DEFAULT 'SIAP',
  km_terakhir  INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Odometer terakhir tercatat',
  catatan      VARCHAR(255) NULL,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_amb_armada_alat FOREIGN KEY (alat_id) REFERENCES alat(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ambulans_kru (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama         VARCHAR(120) NOT NULL,
  peran        ENUM('SOPIR','PERAWAT','BIDAN','DOKTER','LAINNYA') NOT NULL,
  nakes_id     BIGINT UNSIGNED NULL,
  pegawai_id   BIGINT UNSIGNED NULL,
  no_hp        VARCHAR(20)  NULL,
  no_sim       VARCHAR(30)  NULL,
  sim_berlaku  DATE         NULL,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_amb_kru_nakes FOREIGN KEY (nakes_id) REFERENCES nakes(id) ON DELETE SET NULL,
  CONSTRAINT fk_amb_kru_pegawai FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Aturan tarif. FLAT: tarif layanan (bila layanan_id diisi, mengikuti kelas & berlaku_mulai)
-- atau tarif_dasar. PER_KM: tarif_dasar + tarif_per_km × max(0, km − km_termasuk).
CREATE TABLE IF NOT EXISTS ambulans_tarif (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode          VARCHAR(20)  NOT NULL UNIQUE,
  nama          VARCHAR(120) NOT NULL,
  metode        ENUM('FLAT','PER_KM') NOT NULL,
  layanan_id    BIGINT UNSIGNED NULL,
  tarif_dasar   DECIMAL(14,2) NOT NULL DEFAULT 0,
  tarif_per_km  DECIMAL(14,2) NOT NULL DEFAULT 0,
  km_termasuk   DECIMAL(8,1)  NOT NULL DEFAULT 0,
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_amb_tarif_layanan FOREIGN KEY (layanan_id) REFERENCES layanan(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ambulans_order (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_order         VARCHAR(30)  NOT NULL UNIQUE,
  jenis            ENUM('RUJUKAN','JEMPUT','ANTAR_PULANG','JENAZAH','LAINNYA') NOT NULL,
  prioritas        ENUM('BIASA','GAWAT_DARURAT') NOT NULL DEFAULT 'BIASA',
  pasien_id        BIGINT UNSIGNED NULL,
  kunjungan_id     BIGINT UNSIGNED NULL COMMENT 'Bila diisi → tarif masuk tagihan kunjungan',
  nama_penumpang   VARCHAR(120) NULL COMMENT 'Bila bukan pasien terdaftar',
  no_hp            VARCHAR(20)  NULL COMMENT 'Kontak pemesan / keluarga',
  alamat_jemput    VARCHAR(255) NOT NULL,
  alamat_tujuan    VARCHAR(255) NOT NULL,
  tujuan_faskes    VARCHAR(150) NULL,
  jarak_km         DECIMAL(8,1) NULL COMMENT 'Perkiraan jarak tempuh (dipakai bila odometer tidak diisi)',
  waktu_diminta    DATETIME     NOT NULL,
  pemohon_unit_id  BIGINT UNSIGNED NULL,
  pemohon_nama     VARCHAR(100) NULL,
  catatan          VARCHAR(500) NULL,
  status           ENUM('MENUNGGU','DITUGASKAN','BERANGKAT','TIBA','SELESAI','BATAL') NOT NULL DEFAULT 'MENUNGGU',
  armada_id        BIGINT UNSIGNED NULL,
  tarif_id         BIGINT UNSIGNED NULL,
  ditugaskan_at    DATETIME     NULL,
  berangkat_at     DATETIME     NULL,
  tiba_at          DATETIME     NULL,
  kembali_at       DATETIME     NULL,
  km_awal          INT UNSIGNED NULL,
  km_akhir         INT UNSIGNED NULL,
  bbm_liter        DECIMAL(7,2) NULL,
  bbm_biaya        DECIMAL(14,2) NULL,
  km_tagih         DECIMAL(8,1) NULL,
  total_tarif      DECIMAL(14,2) NULL,
  ditagihkan       TINYINT(1)   NOT NULL DEFAULT 0,
  alasan_batal     VARCHAR(255) NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_amb_order_status (status, waktu_diminta),
  KEY idx_amb_order_armada (armada_id, berangkat_at),
  CONSTRAINT fk_amb_order_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_amb_order_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_amb_order_unit FOREIGN KEY (pemohon_unit_id) REFERENCES unit(id),
  CONSTRAINT fk_amb_order_armada FOREIGN KEY (armada_id) REFERENCES ambulans_armada(id),
  CONSTRAINT fk_amb_order_tarif FOREIGN KEY (tarif_id) REFERENCES ambulans_tarif(id),
  CONSTRAINT fk_amb_order_user FOREIGN KEY (created_by) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ambulans_order_kru (
  id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_id  BIGINT UNSIGNED NOT NULL,
  kru_id    BIGINT UNSIGNED NOT NULL,
  UNIQUE KEY uq_amb_order_kru (order_id, kru_id),
  CONSTRAINT fk_amb_ok_order FOREIGN KEY (order_id) REFERENCES ambulans_order(id) ON DELETE CASCADE,
  CONSTRAINT fk_amb_ok_kru FOREIGN KEY (kru_id) REFERENCES ambulans_kru(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
