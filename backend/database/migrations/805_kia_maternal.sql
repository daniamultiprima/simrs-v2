-- =============================================================================
--  805 — KIA MATERNAL: episode kehamilan, kunjungan ANC terstruktur (10T) & kunjungan nifas KF1–KF4
--  (modules/kia-maternal). Idempoten.
--
--  Dasar: Permenkes 21/2021 Ps. 13 (ANC ≥ 6×: TM1 1×, TM2 2×, TM3 3×; ≥ 2× oleh dokter di TM1 & TM3
--  termasuk USG; pelayanan 10T; dicatat di kartu ibu/RM, kohort ibu & Buku KIA) dan Ps. 21 (KF ≥ 4×:
--  KF1 6 jam–2 hari, KF2 3–7 hari, KF3 8–28 hari, KF4 29–42 hari); PP 28/2024 Ps. 11 (ANC terpadu,
--  skrining faktor risiko & pendampingan risiko tinggi, paket nifas termasuk konseling KB).
--  Skor risiko: Kartu Skor Poedji Rochjati (KSPR) — skor awal 2; KRR 2 / KRT 6–10 / KRST ≥ 12.
-- =============================================================================
SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- 1. Episode kehamilan (satu baris per kehamilan; HPHT → persalinan/abortus)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kia_kehamilan (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id               BIGINT UNSIGNED NOT NULL,
  gravida                 TINYINT UNSIGNED NOT NULL COMMENT 'Kehamilan ke- (termasuk kehamilan ini)',
  partus                  TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Jumlah persalinan sebelumnya',
  abortus                 TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Jumlah keguguran sebelumnya',
  hidup                   TINYINT UNSIGNED NULL COMMENT 'Jumlah anak hidup',
  hpht                    DATE NULL COMMENT 'Hari pertama haid terakhir (NULL bila tidak ingat → HPL dari USG)',
  hpl                     DATE NOT NULL COMMENT 'Hari perkiraan lahir (Naegele HPHT+280 hari atau koreksi USG)',
  hpl_dasar               ENUM('HPHT','USG') NOT NULL DEFAULT 'HPHT',
  tb_cm                   DECIMAL(4,1) NULL,
  bb_sebelum_hamil        DECIMAL(5,1) NULL COMMENT 'kg',
  golongan_darah          ENUM('A','B','AB','O') NULL,
  rhesus                  ENUM('POSITIF','NEGATIF') NULL,
  jarak_kehamilan_bulan   SMALLINT UNSIGNED NULL COMMENT 'Jarak dari persalinan/kehamilan sebelumnya',
  riwayat_obstetri        JSON NULL COMMENT 'Array riwayat kehamilan lalu {tahun, hasil, cara, penolong, bb_gram, keterangan}',
  riwayat_penyakit        VARCHAR(1000) NULL,
  kspr_item               JSON NULL COMMENT 'Kunci item KSPR (maternal.rules.js KSPR_ITEM)',
  kspr_skor               TINYINT UNSIGNED NOT NULL DEFAULT 2,
  kspr_kategori           ENUM('KRR','KRT','KRST') NOT NULL DEFAULT 'KRR',
  status                  ENUM('AKTIF','SELESAI','GUGUR') NOT NULL DEFAULT 'AKTIF',
  tanggal_selesai         DATE NULL COMMENT 'Tanggal persalinan / abortus',
  waktu_persalinan        DATETIME NULL COMMENT 'Waktu persalinan (dasar jendela KF)',
  kunjungan_persalinan_id BIGINT UNSIGNED NULL,
  catatan                 VARCHAR(1000) NULL,
  created_by              BIGINT UNSIGNED NULL,
  updated_by              BIGINT UNSIGNED NULL,
  created_at              DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_kia_keh_pasien (pasien_id, status),
  KEY idx_kia_keh_hpl (hpl),
  KEY idx_kia_keh_selesai (tanggal_selesai),
  CONSTRAINT fk_kia_keh_pasien FOREIGN KEY (pasien_id) REFERENCES pasien (id),
  CONSTRAINT fk_kia_keh_kunj_salin FOREIGN KEY (kunjungan_persalinan_id) REFERENCES kunjungan (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='KIA: episode kehamilan (kartu ibu / kohort ibu)';

-- -----------------------------------------------------------------------------
-- 2. Kunjungan ANC (satu per kunjungan per kehamilan) — isi 10T
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kia_anc (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kehamilan_id            BIGINT UNSIGNED NOT NULL,
  kunjungan_id            BIGINT UNSIGNED NOT NULL,
  pasien_id               BIGINT UNSIGNED NOT NULL,
  tanggal                 DATE NOT NULL,
  usia_kehamilan_minggu   TINYINT UNSIGNED NOT NULL,
  usia_kehamilan_hari     TINYINT UNSIGNED NOT NULL DEFAULT 0,
  trimester               TINYINT UNSIGNED NOT NULL,
  kunjungan_ke            TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'K1..Kn (urut tanggal, dihitung ulang)',
  pemeriksa_id            BIGINT UNSIGNED NULL,
  is_dokter               TINYINT(1) NOT NULL DEFAULT 0,
  keluhan                 VARCHAR(500) NULL,
  bb_kg                   DECIMAL(5,1) NULL,
  td_sistolik             SMALLINT UNSIGNED NULL,
  td_diastolik            SMALLINT UNSIGNED NULL,
  lila_cm                 DECIMAL(4,1) NULL,
  tfu_cm                  DECIMAL(4,1) NULL,
  presentasi              ENUM('KEPALA','BOKONG','LINTANG','BELUM_DINILAI') NULL,
  djj                     SMALLINT UNSIGNED NULL COMMENT 'Denyut jantung janin /menit',
  edema                   TINYINT(1) NOT NULL DEFAULT 0,
  status_td               ENUM('T0','T1','T2','T3','T4','T5') NULL COMMENT 'Status imunisasi Td hasil skrining',
  td_diberikan            ENUM('T1','T2','T3','T4','T5') NULL COMMENT 'Dosis Td yang diberikan pada kunjungan ini',
  ttd_diberikan_jumlah    SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Tablet tambah darah diberikan (kumulatif dihitung)',
  hb                      DECIMAL(4,1) NULL COMMENT 'g/dL',
  protein_urin            ENUM('NEGATIF','TRACE','POS1','POS2','POS3','POS4') NULL,
  gula_darah              SMALLINT UNSIGNED NULL COMMENT 'mg/dL (sewaktu)',
  hiv                     ENUM('NONREAKTIF','REAKTIF') NULL,
  sifilis                 ENUM('NONREAKTIF','REAKTIF') NULL,
  hbsag                   ENUM('NONREAKTIF','REAKTIF') NULL,
  golongan_darah          ENUM('A','B','AB','O') NULL,
  usg                     TINYINT(1) NOT NULL DEFAULT 0,
  usg_hasil               VARCHAR(1000) NULL,
  skrining_jiwa_instrumen ENUM('EPDS','SRQ20','LAINNYA') NULL,
  skrining_jiwa_skor      TINYINT UNSIGNED NULL,
  skrining_jiwa_hasil     ENUM('NEGATIF','POSITIF') NULL,
  skrining_jiwa_catatan   VARCHAR(500) NULL,
  tatalaksana             VARCHAR(1000) NULL,
  konseling               JSON NULL COMMENT 'Kunci topik temu wicara',
  rujukan                 TINYINT(1) NOT NULL DEFAULT 0,
  rujukan_ke              VARCHAR(200) NULL,
  catatan                 VARCHAR(1000) NULL,
  created_by              BIGINT UNSIGNED NULL,
  updated_by              BIGINT UNSIGNED NULL,
  created_at              DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kia_anc_kunjungan (kunjungan_id, kehamilan_id),
  KEY idx_kia_anc_keh (kehamilan_id, tanggal),
  KEY idx_kia_anc_tanggal (tanggal),
  KEY fk_kia_anc_pasien (pasien_id),
  KEY fk_kia_anc_pemeriksa (pemeriksa_id),
  CONSTRAINT fk_kia_anc_keh FOREIGN KEY (kehamilan_id) REFERENCES kia_kehamilan (id),
  CONSTRAINT fk_kia_anc_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan (id),
  CONSTRAINT fk_kia_anc_pasien FOREIGN KEY (pasien_id) REFERENCES pasien (id),
  CONSTRAINT fk_kia_anc_pemeriksa FOREIGN KEY (pemeriksa_id) REFERENCES nakes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='KIA: kunjungan antenatal (10T)';

-- -----------------------------------------------------------------------------
-- 3. Kunjungan nifas (KF1–KF4)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kia_nifas (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id            BIGINT UNSIGNED NOT NULL,
  pasien_id               BIGINT UNSIGNED NOT NULL,
  kehamilan_id            BIGINT UNSIGNED NULL,
  ke                      TINYINT UNSIGNED NOT NULL COMMENT 'KF 1–4 (otomatis dari hari pascasalin)',
  waktu                   DATETIME NOT NULL,
  waktu_persalinan        DATETIME NOT NULL,
  hari_pascasalin         SMALLINT UNSIGNED NOT NULL,
  pemeriksa_id            BIGINT UNSIGNED NULL,
  td_sistolik             SMALLINT UNSIGNED NULL,
  td_diastolik            SMALLINT UNSIGNED NULL,
  nadi                    SMALLINT UNSIGNED NULL,
  suhu                    DECIMAL(3,1) NULL,
  tfu                     VARCHAR(60) NULL COMMENT 'mis. 2 jari bawah pusat',
  involusi                ENUM('BAIK','SUBINVOLUSI') NULL,
  kontraksi               ENUM('BAIK','LEMBEK') NULL,
  lokia                   ENUM('RUBRA','SANGUINOLENTA','SEROSA','ALBA','PURULENTA') NULL,
  lokia_berbau            TINYINT(1) NOT NULL DEFAULT 0,
  perdarahan              TINYINT(1) NOT NULL DEFAULT 0,
  perdarahan_ml           SMALLINT UNSIGNED NULL,
  laktasi                 ENUM('ASI_LANCAR','ASI_TIDAK_LANCAR','TIDAK_MENYUSUI') NULL,
  masalah_payudara        VARCHAR(200) NULL,
  tanda_bahaya            JSON NULL,
  kb_konseling            TINYINT(1) NOT NULL DEFAULT 0,
  kb_metode               VARCHAR(20) NULL COMMENT 'Kunci METODE_KB (pelaporan/rl3-kegiatan.js) atau BELUM',
  vit_a                   TINYINT(1) NOT NULL DEFAULT 0,
  epds_skor               TINYINT UNSIGNED NULL COMMENT 'Edinburgh Postnatal Depression Scale 0–30',
  epds_menyakiti_diri     TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'EPDS butir 10 positif',
  tatalaksana             VARCHAR(1000) NULL,
  rujukan                 TINYINT(1) NOT NULL DEFAULT 0,
  catatan                 VARCHAR(1000) NULL,
  created_by              BIGINT UNSIGNED NULL,
  updated_by              BIGINT UNSIGNED NULL,
  created_at              DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_kia_nifas_kunjungan (kunjungan_id),
  KEY idx_kia_nifas_pasien (pasien_id, waktu),
  KEY idx_kia_nifas_keh (kehamilan_id),
  KEY idx_kia_nifas_waktu (waktu),
  KEY fk_kia_nifas_pemeriksa (pemeriksa_id),
  CONSTRAINT fk_kia_nifas_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan (id),
  CONSTRAINT fk_kia_nifas_pasien FOREIGN KEY (pasien_id) REFERENCES pasien (id),
  CONSTRAINT fk_kia_nifas_keh FOREIGN KEY (kehamilan_id) REFERENCES kia_kehamilan (id),
  CONSTRAINT fk_kia_nifas_pemeriksa FOREIGN KEY (pemeriksa_id) REFERENCES nakes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='KIA: kunjungan nifas KF1–KF4';

-- -----------------------------------------------------------------------------
-- 4. Template pengingat (NONAKTIF bawaan — aktifkan di Notifikasi → Template setelah teks disetujui RS;
--    pengiriman tetap menghormati izin notifikasi pasien & opt-out).
-- -----------------------------------------------------------------------------
INSERT IGNORE INTO notifikasi_template (kode, nama, kanal, pemicu, subjek, isi, aktif) VALUES
  ('KIA_ANC_PENGINGAT_WA', 'Pengingat kunjungan hamil (ANC)', 'WA', 'KIA_PENGINGAT_ANC', NULL,
   'Ibu {nama}, jadwal periksa kehamilan (ANC) berikutnya di {rs}: {tanggal} (usia kehamilan ±{uk} minggu). Bawa Buku KIA. Segera ke fasilitas kesehatan bila ada perdarahan, sakit kepala hebat, pandangan kabur, bengkak, demam, atau gerak janin berkurang.', 0),
  ('KIA_KF_PENGINGAT_WA', 'Pengingat kunjungan nifas (KF)', 'WA', 'KIA_PENGINGAT_KF', NULL,
   'Ibu {nama}, waktunya kunjungan nifas {kf} di {rs} antara {mulai} s.d. {akhir}. Bawa Buku KIA. Segera ke fasilitas kesehatan bila perdarahan banyak, demam, nyeri perut hebat, cairan berbau, atau sedih berlebihan.', 0);
