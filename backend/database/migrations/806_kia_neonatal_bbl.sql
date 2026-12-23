-- =============================================================================
-- 806 — PELAYANAN ESENSIAL & SKRINING BAYI BARU LAHIR + KUNJUNGAN NEONATAL (KN1–KN3)
--
-- Dasar:
--   PMK 25/2014 & PMK 53/2014  pelayanan neonatal esensial 0–6 jam: IMD, injeksi vitamin K1,
--                              salep/tetes mata antibiotik, imunisasi HB0.
--   Permenkes 21/2021 Pasal 21 kunjungan neonatal ≥ 3×: KN1 6 jam–2 hari, KN2 3–7 hari, KN3 8–28 hari
--                              (pelayanan esensial berbasis MTBM, skrining, KIE).
--   KMK HK.01.07/MENKES/84/2026 Cek Kesehatan Gratis bayi baru lahir (mencabut KMK 33/2025):
--                              skrining umur 2 hari (> 24 jam, sebelum pulang) di SETIAP fasilitas
--                              persalinan termasuk RS — SHK, defisiensi G6PD, hiperplasia adrenal
--                              kongenital (CAH), PJB kritis (oksimetri tangan kanan + kaki), ikterus,
--                              berat lahir, status HB0; spesimen darah kering (kertas saring) dikirim ke
--                              laboratorium jejaring; dicatat di SIK terintegrasi SIKN.
--   Permenkes 78/2014          SHK 48–72 jam; bayi NICU dapat ditunda s.d. 2 minggu; prematur/BBLR ulang
--                              pada umur 2 minggu.
--   KMK 1511/2023              paket persalinan BPJS dibayar dengan bukti pengambilan sampel SHK.
--   Pedoman Nasional ROP       kelayakan skrining (BL ≤ 1500 g atau UK ≤ 34 mg) — penanda saja.
--
-- Tabel:
--   kia_bbl_esensial       satu baris per pasien bayi (IMD, vit K1, salep mata, HB0 [tautan imunisasi])
--   kia_skrining_bbl       baris per pemeriksaan/sampel skrining (status, spesimen, hasil, nilai)
--   kia_kunjungan_neonatal kunjungan neonatal (KN ke- otomatis dari umur), TTV, tanda bahaya MTBM
--   kia_ballard            skor New Ballard (opsional) → perkiraan usia gestasi
-- HB0 TIDAK diduplikasi: vaksin tetap dicatat di tabel imunisasi (migrasi 271); esensial hanya merujuk.
-- Idempoten (CREATE TABLE IF NOT EXISTS).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS kia_bbl_esensial (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id              BIGINT UNSIGNED NOT NULL COMMENT 'Pasien bayi',
  kelahiran_id           BIGINT UNSIGNED NULL COMMENT 'kia_kelahiran (bila lahir di RS)',
  kunjungan_id           BIGINT UNSIGNED NULL COMMENT 'Kunjungan tempat terakhir diisi (bayi / ibu)',
  -- Data lahir untuk bayi yang TIDAK lahir di RS (lahir di RS → diambil dari kia_kelahiran)
  berat_lahir_gram       SMALLINT UNSIGNED NULL,
  usia_gestasi_minggu    TINYINT UNSIGNED NULL,
  -- Inisiasi menyusu dini
  imd_status             ENUM('YA','TIDAK') NULL COMMENT 'NULL = belum dicatat',
  imd_mulai              DATETIME NULL,
  imd_durasi_menit       SMALLINT UNSIGNED NULL,
  imd_alasan_tidak       VARCHAR(255) NULL,
  -- Vitamin K1 (fitomenadion) profilaksis
  vitk_status            ENUM('YA','TIDAK') NULL,
  vitk_waktu             DATETIME NULL,
  vitk_dosis_mg          DECIMAL(4,2) NULL,
  vitk_rute              ENUM('IM','ORAL') NULL,
  vitk_petugas_id        BIGINT UNSIGNED NULL,
  vitk_alasan_tidak      VARCHAR(255) NULL,
  -- Salep / tetes mata antibiotik profilaksis
  mata_status            ENUM('YA','TIDAK') NULL,
  mata_waktu             DATETIME NULL,
  mata_obat              VARCHAR(60) NULL,
  mata_petugas_id        BIGINT UNSIGNED NULL,
  mata_alasan_tidak      VARCHAR(255) NULL,
  -- Imunisasi HB0: rujukan ke tabel imunisasi bila tercatat di RS; selain itu waktu manual (lahir/diberi di luar)
  hb0_status             ENUM('YA','TIDAK') NULL,
  hb0_imunisasi_id       BIGINT UNSIGNED NULL,
  hb0_waktu              DATETIME NULL COMMENT 'Hanya bila tidak tercatat di tabel imunisasi (mis. diberikan di faskes lain)',
  hb0_alasan_tidak       VARCHAR(255) NULL,
  catatan                VARCHAR(500) NULL,
  created_by             BIGINT UNSIGNED NULL,
  updated_by             BIGINT UNSIGNED NULL,
  created_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_bbl_esensial_pasien (pasien_id),
  CONSTRAINT fk_bbl_es_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_bbl_es_lahir     FOREIGN KEY (kelahiran_id) REFERENCES kia_kelahiran(id) ON DELETE SET NULL,
  CONSTRAINT fk_bbl_es_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_bbl_es_vitk      FOREIGN KEY (vitk_petugas_id) REFERENCES nakes(id),
  CONSTRAINT fk_bbl_es_mata      FOREIGN KEY (mata_petugas_id) REFERENCES nakes(id),
  CONSTRAINT fk_bbl_es_hb0       FOREIGN KEY (hb0_imunisasi_id) REFERENCES imunisasi(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kia_skrining_bbl (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id              BIGINT UNSIGNED NOT NULL COMMENT 'Pasien bayi',
  kunjungan_id           BIGINT UNSIGNED NULL,
  jenis                  ENUM('SHK','G6PD','CAH','PJB','IKTERUS','OAE','ROP','LAINNYA') NOT NULL,
  jenis_lain             VARCHAR(100) NULL COMMENT 'Nama pemeriksaan bila LAINNYA',
  percobaan_ke           TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'Ulangan (PJB ≤ 3×, SHK ulang prematur/BBLR)',
  status                 ENUM('DIJADWALKAN','SAMPEL_DIAMBIL','DIKIRIM','HASIL_ADA','DITUNDA','TIDAK_DILAKUKAN') NOT NULL DEFAULT 'DIJADWALKAN',
  waktu_jadwal           DATETIME NULL,
  waktu_pengambilan      DATETIME NULL COMMENT 'Pengambilan sampel / pemeriksaan di samping bayi',
  umur_jam               INT NULL COMMENT 'Umur bayi (jam) saat pengambilan — dihitung server',
  alasan_tunda           VARCHAR(255) NULL COMMENT 'mis. dirawat NICU, transfusi, pulang < 24 jam, menolak',
  lab_tujuan             VARCHAR(150) NULL COMMENT 'Laboratorium jejaring rujukan spesimen',
  no_spesimen            VARCHAR(40) NULL COMMENT 'Kode kertas saring / nomor spesimen',
  waktu_kirim            DATETIME NULL,
  waktu_hasil            DATETIME NULL,
  hasil                  ENUM('NORMAL','TIDAK_NORMAL','PERLU_ULANG') NULL,
  nilai                  DECIMAL(8,2) NULL COMMENT 'mis. TSH mIU/L, aktivitas G6PD, 17-OHP',
  satuan                 VARCHAR(20) NULL,
  spo2_tangan            DECIMAL(4,1) NULL COMMENT 'PJB: SpO2 tangan kanan (preduktal) %',
  spo2_kaki              DECIMAL(4,1) NULL COMMENT 'PJB: SpO2 kaki (postduktal) %',
  spo2_selisih           DECIMAL(4,1) NULL COMMENT 'PJB: |tangan − kaki| (dihitung server)',
  kramer_zona            TINYINT UNSIGNED NULL COMMENT 'Ikterus: zona Kramer 1–5 (0 = tidak kuning)',
  bilirubin_mg_dl        DECIMAL(4,1) NULL COMMENT 'Ikterus: bilirubin serum/transkutan mg/dL',
  bilirubin_metode       ENUM('TSB','TCB') NULL,
  tindak_lanjut          VARCHAR(500) NULL,
  petugas_id             BIGINT UNSIGNED NULL,
  catatan                VARCHAR(500) NULL,
  created_by             BIGINT UNSIGNED NULL,
  updated_by             BIGINT UNSIGNED NULL,
  created_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_skr_bbl_pasien (pasien_id, jenis),
  KEY idx_skr_bbl_waktu (waktu_pengambilan),
  KEY idx_skr_bbl_status (status),
  CONSTRAINT fk_skr_bbl_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_skr_bbl_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_skr_bbl_petugas   FOREIGN KEY (petugas_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kia_kunjungan_neonatal (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id           BIGINT UNSIGNED NOT NULL,
  pasien_id              BIGINT UNSIGNED NOT NULL COMMENT 'Pasien bayi',
  kn_ke                  TINYINT UNSIGNED NOT NULL COMMENT '1–3, otomatis dari umur (Permenkes 21/2021 Ps. 21)',
  waktu                  DATETIME NOT NULL,
  umur_jam               INT NOT NULL,
  umur_hari              SMALLINT UNSIGNED NOT NULL,
  bb_gram                SMALLINT UNSIGNED NULL,
  pb_cm                  DECIMAL(4,1) NULL,
  lk_cm                  DECIMAL(4,1) NULL,
  suhu_c                 DECIMAL(3,1) NULL,
  nadi                   SMALLINT UNSIGNED NULL,
  napas                  SMALLINT UNSIGNED NULL,
  tanda_bahaya           JSON NULL COMMENT 'Kunci tanda bahaya MTBM yang ditemukan',
  asi_eksklusif          ENUM('YA','TIDAK') NULL,
  tali_pusat             ENUM('KERING_BERSIH','BASAH','KEMERAHAN','BERNANAH','SUDAH_LEPAS') NULL,
  ikterus_zona           TINYINT UNSIGNED NULL COMMENT '0 = tidak kuning, 1–5 zona Kramer',
  imunisasi_catatan      VARCHAR(255) NULL,
  kie                    JSON NULL COMMENT 'Topik KIE yang diberikan',
  tindakan               ENUM('TIDAK_ADA','TATALAKSANA','RUJUK') NULL,
  catatan                VARCHAR(500) NULL,
  petugas_id             BIGINT UNSIGNED NULL,
  created_by             BIGINT UNSIGNED NULL,
  updated_by             BIGINT UNSIGNED NULL,
  created_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_kn_pasien (pasien_id, kn_ke),
  KEY idx_kn_kunjungan (kunjungan_id),
  KEY idx_kn_waktu (waktu),
  CONSTRAINT fk_kn_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kn_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_kn_petugas   FOREIGN KEY (petugas_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kia_ballard (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id              BIGINT UNSIGNED NOT NULL,
  kunjungan_id           BIGINT UNSIGNED NULL,
  waktu                  DATETIME NOT NULL,
  umur_jam               INT NULL,
  nilai                  JSON NOT NULL COMMENT '12 butir New Ballard (6 neuromuskular + 6 fisik)',
  skor_neuromuskular     TINYINT NOT NULL,
  skor_fisik             TINYINT NOT NULL,
  skor_total             TINYINT NOT NULL,
  usia_gestasi_minggu    DECIMAL(3,1) NOT NULL COMMENT 'Perkiraan = 24 + 0,4 × skor',
  petugas_id             BIGINT UNSIGNED NULL,
  catatan                VARCHAR(500) NULL,
  created_by             BIGINT UNSIGNED NULL,
  updated_by             BIGINT UNSIGNED NULL,
  created_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_ballard_pasien (pasien_id),
  CONSTRAINT fk_ballard_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_ballard_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_ballard_petugas   FOREIGN KEY (petugas_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
