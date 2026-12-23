-- =============================================================================
-- 631 — BED MANAGEMENT LANJUT (backlog P2-03, docs/ANALISIS-GAP-2026.md §2.1/§2.4)
--
--   bed_permintaan     daftar tunggu / permintaan bed dari IGD, RJ, OK, elektif:
--                      MENUNGGU → DIALOKASIKAN (bed DIPESAN) → SELESAI (admisi RI) | BATAL
--   bed_kebersihan     tugas kebersihan bed (housekeeping) & turnaround:
--                      MENUNGGU (kotor) → PROSES (dibersihkan) → SELESAI (siap/kosong) | BATAL
--                      Satu tugas terbuka per bed dijaga kolom `kunci_aktif` (UNIQUE).
--   ri_rencana_pulang  estimasi tanggal pulang, waktu ORDER pulang (DPJP), waktu KELUAR
--                      ruangan — metrik discharge before noon & order→keluar.
-- Status bed (`tempat_tidur.status`) tidak diubah: DIBERSIHKAN tetap berarti "belum siap";
-- rincian kotor/sedang dibersihkan ada di tugas kebersihan.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS bed_permintaan (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_permintaan     VARCHAR(30)  NOT NULL UNIQUE COMMENT 'PB-YYYYMMDD-NNNN',
  pasien_id         BIGINT UNSIGNED NOT NULL,
  kunjungan_asal_id BIGINT UNSIGNED NULL COMMENT 'Kunjungan IGD/RJ yang mengorder rawat inap',
  sumber            ENUM('IGD','RAWAT_JALAN','OK','ELEKTIF','RUJUKAN_MASUK','PINDAH_RUANG') NOT NULL,
  prioritas         ENUM('CITO','SEGERA','ELEKTIF') NOT NULL DEFAULT 'SEGERA',
  unit_tujuan_id    BIGINT UNSIGNED NULL COMMENT 'Ruang yang diminta (opsional)',
  kelas_id          BIGINT UNSIGNED NULL COMMENT 'Kelas tarif/hak yang diminta (opsional)',
  butuh_isolasi     TINYINT(1)   NOT NULL DEFAULT 0,
  jenis_isolasi     ENUM('AIRBORNE','DROPLET','KONTAK','IMUNOKOMPROMI') NULL,
  dokter_id         BIGINT UNSIGNED NULL COMMENT 'DPJP rencana',
  indikasi          VARCHAR(500) NOT NULL COMMENT 'Indikasi rawat / diagnosis kerja',
  rencana_masuk     DATE         NULL COMMENT 'Untuk admisi elektif / operasi terjadwal',
  catatan           VARCHAR(500) NULL,
  status            ENUM('MENUNGGU','DIALOKASIKAN','SELESAI','BATAL') NOT NULL DEFAULT 'MENUNGGU',
  tempat_tidur_id   BIGINT UNSIGNED NULL COMMENT 'Bed yang dialokasikan (status DIPESAN)',
  kunjungan_ri_id   BIGINT UNSIGNED NULL COMMENT 'Kunjungan RI hasil admisi',
  diminta_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dialokasikan_at   DATETIME     NULL,
  masuk_at          DATETIME     NULL,
  batal_at          DATETIME     NULL,
  alasan_batal      VARCHAR(255) NULL,
  created_by        BIGINT UNSIGNED NULL,
  alokasi_by        BIGINT UNSIGNED NULL,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_bedreq_status (status, prioritas, diminta_at),
  KEY idx_bedreq_pasien (pasien_id, status),
  KEY idx_bedreq_bed (tempat_tidur_id, status),
  CONSTRAINT fk_bedreq_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_bedreq_asal   FOREIGN KEY (kunjungan_asal_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_bedreq_unit   FOREIGN KEY (unit_tujuan_id) REFERENCES unit(id),
  CONSTRAINT fk_bedreq_kelas  FOREIGN KEY (kelas_id) REFERENCES kelas(id),
  CONSTRAINT fk_bedreq_dokter FOREIGN KEY (dokter_id) REFERENCES nakes(id),
  CONSTRAINT fk_bedreq_tt     FOREIGN KEY (tempat_tidur_id) REFERENCES tempat_tidur(id),
  CONSTRAINT fk_bedreq_ri     FOREIGN KEY (kunjungan_ri_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bed_kebersihan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tempat_tidur_id  BIGINT UNSIGNED NOT NULL,
  jenis            ENUM('RUTIN','TERMINAL','ISOLASI') NOT NULL DEFAULT 'TERMINAL' COMMENT 'TERMINAL = pembersihan setelah pasien keluar; ISOLASI = dekontaminasi kamar isolasi',
  status           ENUM('MENUNGGU','PROSES','SELESAI','BATAL') NOT NULL DEFAULT 'MENUNGGU',
  kotor_at         DATETIME     NOT NULL COMMENT 'Bed dilepas pasien / ditandai kotor',
  mulai_at         DATETIME     NULL,
  selesai_at       DATETIME     NULL,
  petugas_id       BIGINT UNSIGNED NULL COMMENT 'pengguna yang mengerjakan',
  petugas_nama     VARCHAR(150) NULL,
  catatan          VARCHAR(500) NULL,
  kunci_aktif      BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status IN ('MENUNGGU','PROSES'), tempat_tidur_id, NULL)) STORED,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kebersihan_aktif (kunci_aktif),
  KEY idx_kebersihan_status (status, kotor_at),
  KEY idx_kebersihan_selesai (selesai_at),
  CONSTRAINT fk_kebersihan_tt FOREIGN KEY (tempat_tidur_id) REFERENCES tempat_tidur(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ri_rencana_pulang (
  kunjungan_id       BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  estimasi_pulang    DATE         NULL COMMENT 'Estimated discharge date (EDD)',
  estimasi_sumber    ENUM('DPJP','MPP','PERAWAT') NULL,
  order_pulang_at    DATETIME     NULL COMMENT 'Waktu DPJP menyatakan pasien boleh pulang',
  order_pulang_by    BIGINT UNSIGNED NULL,
  keluar_ruang_at    DATETIME     NULL COMMENT 'Pasien benar-benar meninggalkan ruangan',
  catatan            VARCHAR(500) NULL,
  updated_by         BIGINT UNSIGNED NULL,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_rencana_pulang_tgl (estimasi_pulang),
  CONSTRAINT fk_rencana_pulang_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bed yang sedang DIBERSIHKAN saat migrasi → tugas kebersihan terbuka (kotor sejak status terakhir diubah).
INSERT IGNORE INTO bed_kebersihan (tempat_tidur_id, jenis, status, kotor_at)
SELECT tt.id, IF(km.is_isolasi = 1, 'ISOLASI', 'TERMINAL'), 'MENUNGGU', tt.updated_at
  FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id
 WHERE tt.status = 'DIBERSIHKAN' AND tt.aktif = 1;
