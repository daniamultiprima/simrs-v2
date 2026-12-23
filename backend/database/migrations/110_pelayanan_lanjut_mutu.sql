-- =============================================================================
--  110 — PELAYANAN LANJUT & MUTU
--  Kamar operasi, persetujuan (consent), gizi, mutu (INM/indikator RS),
--  insiden keselamatan pasien (IKP), manajemen risiko, PPI, kepuasan & komplain.
--
--  Dasar: Permenkes 6/2026 Ps. 67–68 (indikator mutu, pelaporan insiden
--  keselamatan pasien, manajemen risiko), STARKES (KMK HK.01.07/MENKES/1596/2024:
--  sasaran keselamatan pasien, PPI, PMKP), UU 17/2023 & UU 27/2022 (persetujuan
--  tindakan & pemrosesan data pribadi).
-- =============================================================================
SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- KAMAR OPERASI
-- Nama tabel `jadwal_operasi` WAJIB tetap (dibaca WS RS Mobile JKN modul BPJS).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS jadwal_operasi (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kodebooking         VARCHAR(30)  NOT NULL UNIQUE COMMENT 'OP-YYYYMMDD-NNN',
  kunjungan_id        BIGINT UNSIGNED NOT NULL,
  pasien_id           BIGINT UNSIGNED NOT NULL,
  tanggal_operasi     DATE         NOT NULL,
  jam_mulai           TIME         NULL COMMENT 'Rencana jam mulai',
  durasi_menit        SMALLINT     NOT NULL DEFAULT 60 COMMENT 'Perkiraan durasi (untuk cek bentrok ruang)',
  ruang_ok            BIGINT UNSIGNED NOT NULL COMMENT 'unit jenis OK',
  jenis_tindakan      VARCHAR(255) NOT NULL,
  layanan_id          BIGINT UNSIGNED NULL COMMENT 'Tarif tindakan operasi (masuk tagihan saat selesai)',
  tindakan_id         BIGINT UNSIGNED NULL COMMENT 'Baris tindakan/tagihan yang terbentuk',
  kode_poli_bpjs      VARCHAR(10)  NULL,
  nama_poli           VARCHAR(120) NULL,
  terlaksana          TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = sudah dioperasi (untuk Mobile JKN)',
  dokter_operator_id  BIGINT UNSIGNED NOT NULL,
  dokter_anestesi_id  BIGINT UNSIGNED NULL,
  jenis_anestesi      VARCHAR(40)  NULL COMMENT 'UMUM / SPINAL / EPIDURAL / LOKAL / BLOK / SEDASI',
  prioritas           ENUM('ELEKTIF','CITO') NOT NULL DEFAULT 'ELEKTIF',
  is_sc_emergensi     TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Seksio sesarea emergensi (INM 4)',
  keputusan_at        DATETIME     NULL COMMENT 'Waktu keputusan operasi (INM 4: keputusan → insisi)',
  insisi_at           DATETIME     NULL,
  mulai_at            DATETIME     NULL,
  selesai_at          DATETIME     NULL,
  status              ENUM('DIJADWALKAN','PERSIAPAN','BERLANGSUNG','SELESAI','DITUNDA','BATAL') NOT NULL DEFAULT 'DIJADWALKAN',
  pernah_ditunda      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Pernah ditunda dari jadwal awal (INM 6)',
  alasan_tunda        VARCHAR(255) NULL,
  alasan_batal        VARCHAR(255) NULL,
  checklist           JSON         NULL COMMENT 'WHO Surgical Safety Checklist {sign_in, time_out, sign_out}',
  catatan             VARCHAR(500) NULL,
  created_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_jop_tanggal (tanggal_operasi, ruang_ok, status),
  KEY idx_jop_kunjungan (kunjungan_id),
  KEY idx_jop_pasien (pasien_id),
  CONSTRAINT fk_jop_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_jop_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_jop_ruang     FOREIGN KEY (ruang_ok) REFERENCES unit(id),
  CONSTRAINT fk_jop_layanan   FOREIGN KEY (layanan_id) REFERENCES layanan(id),
  CONSTRAINT fk_jop_operator  FOREIGN KEY (dokter_operator_id) REFERENCES nakes(id),
  CONSTRAINT fk_jop_anestesi  FOREIGN KEY (dokter_anestesi_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS laporan_operasi (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jadwal_id          BIGINT UNSIGNED NOT NULL UNIQUE,
  diagnosa_pra       VARCHAR(500) NULL,
  diagnosa_pasca     VARCHAR(500) NULL,
  icd9_kode          VARCHAR(10)  NULL,
  uraian_tindakan    MEDIUMTEXT   NULL COMMENT 'HTML (editor teks kaya, disanitasi)',
  temuan             MEDIUMTEXT   NULL,
  jaringan_pa        TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Jaringan dikirim ke patologi anatomi',
  jaringan_keterangan VARCHAR(255) NULL,
  perdarahan_ml      INT          NULL,
  komplikasi         VARCHAR(500) NULL,
  implan             VARCHAR(500) NULL,
  anestesi           JSON         NULL COMMENT '{ asa, jenis, obat, monitoring, catatan }',
  dibuat_oleh        BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_lapop_jadwal FOREIGN KEY (jadwal_id) REFERENCES jadwal_operasi(id),
  CONSTRAINT fk_lapop_icd9   FOREIGN KEY (icd9_kode) REFERENCES icd9cm(kode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- PERSETUJUAN (CONSENT)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS consent_template (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(40)  NOT NULL UNIQUE,
  nama         VARCHAR(150) NOT NULL,
  jenis        ENUM('GENERAL','INFORMED','PENOLAKAN','ANESTESI','TRANSFUSI') NOT NULL,
  isi          MEDIUMTEXT   NOT NULL COMMENT 'Teks pernyataan; placeholder {{nama_pasien}}, {{tindakan}}, {{nama_rs}}, dst.',
  fields       JSON         NOT NULL COMMENT 'Daftar isian penjelasan dokter: [{ key, label, wajib }]',
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS consent (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  token               CHAR(32)     NOT NULL UNIQUE COMMENT 'Token acak verifikasi QR (bukan ID berurutan)',
  template_id         BIGINT UNSIGNED NOT NULL,
  jenis               ENUM('GENERAL','INFORMED','PENOLAKAN','ANESTESI','TRANSFUSI') NOT NULL,
  kunjungan_id        BIGINT UNSIGNED NULL,
  pasien_id           BIGINT UNSIGNED NOT NULL,
  judul               VARCHAR(200) NOT NULL COMMENT 'mis. Persetujuan Tindakan Appendektomi',
  data                JSON         NOT NULL COMMENT 'Isian penjelasan (diagnosis, tindakan, risiko, manfaat, alternatif, ...)',
  isi_snapshot        MEDIUMTEXT   NOT NULL COMMENT 'Teks final saat ditandatangani (tidak berubah walau template diubah)',
  status              ENUM('DRAFT','DITANDATANGANI','DIBATALKAN') NOT NULL DEFAULT 'DRAFT',
  keputusan           ENUM('SETUJU','MENOLAK') NOT NULL DEFAULT 'SETUJU',
  penanda_tangan_nama VARCHAR(150) NULL,
  penanda_tangan_hubungan VARCHAR(40) NULL COMMENT 'Diri sendiri / suami / istri / orang tua / wali',
  saksi1_nama         VARCHAR(150) NULL,
  saksi2_nama         VARCHAR(150) NULL,
  dokter_id           BIGINT UNSIGNED NULL,
  ttd_pasien_id       BIGINT UNSIGNED NULL COMMENT 'lampiran.id (PNG tanda tangan)',
  ttd_saksi1_id       BIGINT UNSIGNED NULL,
  ttd_saksi2_id       BIGINT UNSIGNED NULL,
  ttd_dokter_id       BIGINT UNSIGNED NULL,
  ditandatangani_at   DATETIME     NULL,
  alasan_batal        VARCHAR(255) NULL,
  created_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_consent_pasien (pasien_id, jenis, status),
  KEY idx_consent_kunjungan (kunjungan_id),
  CONSTRAINT fk_consent_template  FOREIGN KEY (template_id) REFERENCES consent_template(id),
  CONSTRAINT fk_consent_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_consent_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_consent_dokter    FOREIGN KEY (dokter_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- GIZI
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS gizi_asesmen (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  waktu          DATETIME     NOT NULL,
  -- Format ADIME (Asesmen, Diagnosis gizi, Intervensi, Monitoring & Evaluasi)
  asesmen        TEXT         NULL COMMENT 'Antropometri, biokimia, klinis, riwayat makan',
  diagnosis      TEXT         NULL COMMENT 'Format PES (problem-etiology-sign)',
  intervensi     TEXT         NULL,
  monitoring     TEXT         NULL,
  evaluasi       TEXT         NULL,
  kebutuhan_kalori INT        NULL,
  petugas_id     BIGINT UNSIGNED NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  alasan_hapus   VARCHAR(255) NULL,
  KEY idx_gasm_kunjungan (kunjungan_id),
  CONSTRAINT fk_gasm_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_gasm_petugas   FOREIGN KEY (petugas_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS diet_order (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id    BIGINT UNSIGNED NOT NULL,
  pasien_id       BIGINT UNSIGNED NOT NULL,
  tanggal_mulai   DATE         NOT NULL,
  tanggal_selesai DATE         NULL,
  jenis_diet      VARCHAR(40)  NOT NULL COMMENT 'kode referensi DIET',
  bentuk_makanan  ENUM('BIASA','LUNAK','SARING','CAIR','SONDE','PUASA') NOT NULL DEFAULT 'BIASA',
  waktu_makan     JSON         NOT NULL COMMENT '["PAGI","SIANG","MALAM","SNACK_PAGI","SNACK_SORE"]',
  kalori          INT          NULL,
  alergi          VARCHAR(255) NULL,
  pantangan       VARCHAR(255) NULL,
  catatan         VARCHAR(255) NULL,
  status          ENUM('AKTIF','SELESAI','BATAL') NOT NULL DEFAULT 'AKTIF',
  -- Kunci unik hanya untuk order AKTIF → satu pasien (kunjungan) hanya punya satu order diet aktif.
  kunci_aktif     BIGINT UNSIGNED AS (IF(status = 'AKTIF', kunjungan_id, NULL)) STORED,
  pemesan_id      BIGINT UNSIGNED NULL COMMENT 'dokter / nutrisionis',
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_diet_aktif (kunci_aktif),
  KEY idx_diet_status (status, tanggal_mulai),
  CONSTRAINT fk_diet_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_diet_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_diet_pemesan   FOREIGN KEY (pemesan_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gizi_distribusi (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tanggal        DATE         NOT NULL,
  waktu_makan    ENUM('PAGI','SNACK_PAGI','SIANG','SNACK_SORE','MALAM') NOT NULL,
  diet_order_id  BIGINT UNSIGNED NOT NULL,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  unit_id        BIGINT UNSIGNED NOT NULL COMMENT 'Ruang rawat saat distribusi',
  bed_label      VARCHAR(80)  NULL COMMENT 'Snapshot kamar — bed',
  status         ENUM('DISIAPKAN','DIANTAR','DITUNDA') NOT NULL DEFAULT 'DISIAPKAN',
  sisa_persen    TINYINT      NULL COMMENT 'Sisa makanan 0/25/50/75/100 (monitoring asupan)',
  catatan        VARCHAR(255) NULL,
  diantar_at     DATETIME     NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_distribusi (diet_order_id, tanggal, waktu_makan),
  KEY idx_distribusi_tgl (tanggal, waktu_makan, unit_id),
  CONSTRAINT fk_dist_order FOREIGN KEY (diet_order_id) REFERENCES diet_order(id),
  CONSTRAINT fk_dist_unit  FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT chk_dist_sisa CHECK (sisa_persen IS NULL OR sisa_persen IN (0,25,50,75,100))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO referensi (kategori, kode, nama, urutan) VALUES
 ('DIET','BIASA','Diet Biasa',1), ('DIET','DM','Diet Diabetes Melitus',2), ('DIET','RG','Diet Rendah Garam',3),
 ('DIET','RP','Diet Rendah Protein',4), ('DIET','TKTP','Diet Tinggi Kalori Tinggi Protein',5), ('DIET','RL','Diet Rendah Lemak',6),
 ('DIET','LAMBUNG','Diet Lambung',7), ('DIET','JANTUNG','Diet Jantung',8), ('DIET','GINJAL','Diet Ginjal',9),
 ('DIET','HATI','Diet Hati',10), ('DIET','CAIR','Diet Cair / Formula',11), ('DIET','ANAK','Diet Anak',12);

-- -----------------------------------------------------------------------------
-- MUTU — Indikator Mutu Nasional (INM) & indikator RS/unit
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS mutu_indikator (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(30)  NOT NULL UNIQUE,
  nama         VARCHAR(200) NOT NULL,
  kategori     ENUM('INM','RS','UNIT') NOT NULL,
  unit_id      BIGINT UNSIGNED NULL COMMENT 'Untuk indikator unit',
  definisi     TEXT         NULL,
  numerator    VARCHAR(500) NOT NULL,
  denominator  VARCHAR(500) NOT NULL,
  satuan       ENUM('PERSEN','MENIT','RASIO','SKOR') NOT NULL DEFAULT 'PERSEN',
  arah         ENUM('NAIK','TURUN') NOT NULL DEFAULT 'NAIK' COMMENT 'NAIK = makin tinggi makin baik',
  target       DECIMAL(10,2) NOT NULL,
  sumber_data  ENUM('MANUAL','OTOMATIS','CAMPURAN') NOT NULL DEFAULT 'MANUAL',
  auto_kode    VARCHAR(40)  NULL COMMENT 'Kunci rumus otomatis (lihat mutu/inm-auto.js)',
  urutan       INT          NOT NULL DEFAULT 0,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_mind_unit FOREIGN KEY (unit_id) REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mutu_capaian (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  indikator_id  BIGINT UNSIGNED NOT NULL,
  unit_id       BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '0 = tingkat RS',
  periode       CHAR(7)      NOT NULL COMMENT 'YYYY-MM',
  numerator     DECIMAL(14,2) NOT NULL DEFAULT 0,
  denominator   DECIMAL(14,2) NOT NULL DEFAULT 0,
  nilai         DECIMAL(10,2) NULL,
  sumber        ENUM('MANUAL','OTOMATIS') NOT NULL DEFAULT 'MANUAL',
  analisis      TEXT         NULL COMMENT 'Analisis & rencana tindak lanjut (PDSA)',
  input_by      BIGINT UNSIGNED NULL,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_capaian (indikator_id, unit_id, periode),
  KEY idx_capaian_periode (periode),
  CONSTRAINT fk_mcap_ind FOREIGN KEY (indikator_id) REFERENCES mutu_indikator(id),
  CONSTRAINT chk_mcap_periode CHECK (periode REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 13 INM rumah sakit. Target bawaan mengikuti standar INM yang umum dipakai;
-- WAJIB diverifikasi Komite Mutu terhadap regulasi terbaru (dapat diubah dari UI).
INSERT IGNORE INTO mutu_indikator (kode, nama, kategori, numerator, denominator, satuan, arah, target, sumber_data, auto_kode, urutan) VALUES
 ('INM-01','Kepatuhan kebersihan tangan','INM','Jumlah tindakan kebersihan tangan yang dilakukan','Jumlah peluang kebersihan tangan yang diobservasi','PERSEN','NAIK',85,'OTOMATIS','HAND_HYGIENE',1),
 ('INM-02','Kepatuhan penggunaan alat pelindung diri (APD)','INM','Jumlah petugas yang patuh menggunakan APD sesuai indikasi','Jumlah petugas yang diamati pada periode observasi','PERSEN','NAIK',100,'OTOMATIS','APD',2),
 ('INM-03','Kepatuhan identifikasi pasien','INM','Jumlah pemberi pelayanan yang melakukan identifikasi pasien secara benar','Jumlah pemberi pelayanan yang diobservasi','PERSEN','NAIK',100,'MANUAL',NULL,3),
 ('INM-04','Waktu tanggap operasi seksio sesarea emergensi','INM','Jumlah pasien SC emergensi kategori I dengan waktu keputusan–insisi ≤ 30 menit','Jumlah pasien SC emergensi kategori I','PERSEN','NAIK',80,'OTOMATIS','SC_EMERGENSI',4),
 ('INM-05','Waktu tunggu rawat jalan','INM','Jumlah pasien rawat jalan dengan waktu tunggu ≤ 60 menit','Jumlah pasien rawat jalan yang diobservasi','PERSEN','NAIK',80,'OTOMATIS','WAKTU_TUNGGU_RJ',5),
 ('INM-06','Penundaan operasi elektif','INM','Jumlah pasien yang jadwal operasinya tertunda > 1 jam','Jumlah pasien operasi elektif','PERSEN','TURUN',5,'OTOMATIS','TUNDA_OPERASI',6),
 ('INM-07','Kepatuhan waktu visite dokter','INM','Jumlah pasien yang divisite DPJP pukul 06.00–14.00','Jumlah pasien rawat inap yang diobservasi','PERSEN','NAIK',80,'OTOMATIS','VISITE',7),
 ('INM-08','Pelaporan hasil kritis laboratorium','INM','Jumlah hasil kritis yang dilaporkan ≤ 30 menit','Jumlah hasil kritis yang diobservasi','PERSEN','NAIK',100,'OTOMATIS','HASIL_KRITIS',8),
 ('INM-09','Kepatuhan penggunaan formularium nasional','INM','Jumlah item obat yang sesuai formularium nasional','Jumlah total item obat yang diresepkan','PERSEN','NAIK',80,'OTOMATIS','FORNAS',9),
 ('INM-10','Kepatuhan terhadap alur klinis (clinical pathway)','INM','Jumlah pelayanan yang patuh terhadap clinical pathway','Jumlah pelayanan yang diobservasi','PERSEN','NAIK',80,'MANUAL',NULL,10),
 ('INM-11','Kepatuhan upaya pencegahan risiko pasien jatuh','INM','Jumlah pasien rawat inap berisiko tinggi jatuh yang mendapat ketiga upaya pencegahan','Jumlah pasien rawat inap berisiko tinggi jatuh','PERSEN','NAIK',100,'MANUAL',NULL,11),
 ('INM-12','Kecepatan waktu tanggap komplain','INM','Jumlah komplain yang ditanggapi sesuai standar waktu (merah ≤24 jam, kuning ≤3 hari, hijau ≤7 hari)','Jumlah komplain yang disurvei','PERSEN','NAIK',80,'OTOMATIS','KOMPLAIN',12),
 ('INM-13','Kepuasan pasien','INM','Total nilai indeks kepuasan responden','Jumlah responden','SKOR','NAIK',76.61,'OTOMATIS','KEPUASAN',13);

-- -----------------------------------------------------------------------------
-- INSIDEN KESELAMATAN PASIEN (IKP)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ikp (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_laporan         VARCHAR(30)  NOT NULL UNIQUE,
  jenis              ENUM('KTD','KNC','KTC','KPC','SENTINEL') NOT NULL COMMENT 'Kejadian tidak diharapkan / nyaris cedera / tidak cedera / potensial cedera / sentinel',
  tanggal_insiden    DATETIME     NOT NULL,
  unit_id            BIGINT UNSIGNED NOT NULL COMMENT 'Lokasi kejadian',
  pasien_id          BIGINT UNSIGNED NULL,
  kunjungan_id       BIGINT UNSIGNED NULL,
  kategori           VARCHAR(60)  NULL COMMENT 'mis. Kesalahan obat, Jatuh, Identifikasi, Prosedur, Infeksi, Lainnya',
  kronologi          TEXT         NOT NULL,
  tindakan_segera    TEXT         NULL,
  dampak             TINYINT      NOT NULL COMMENT '1 tidak signifikan … 5 katastropik',
  probabilitas       TINYINT      NOT NULL COMMENT '1 sangat jarang … 5 sangat sering',
  grading            ENUM('BIRU','HIJAU','KUNING','MERAH') NOT NULL,
  pelapor_id         BIGINT UNSIGNED NOT NULL COMMENT 'Tetap dicatat (audit) walau tampil anonim',
  anonim             TINYINT(1)   NOT NULL DEFAULT 0,
  status             ENUM('DILAPORKAN','DIVERIFIKASI','INVESTIGASI','SELESAI','DITOLAK') NOT NULL DEFAULT 'DILAPORKAN',
  jenis_investigasi  ENUM('SEDERHANA','RCA') NULL,
  tenggat_investigasi DATE        NULL,
  rca                JSON         NULL COMMENT '{ lima_mengapa:[], tulang_ikan:{manusia,metode,alat,lingkungan,material,manajemen}, akar_masalah }',
  tindak_lanjut      TEXT         NULL,
  rekomendasi        TEXT         NULL,
  dilaporkan_eksternal_at DATETIME NULL COMMENT 'Tanggal dilaporkan ke sistem pelaporan nasional',
  verifikator_id     BIGINT UNSIGNED NULL,
  diverifikasi_at    DATETIME     NULL,
  selesai_at         DATETIME     NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at         DATETIME     NULL,
  alasan_hapus       VARCHAR(255) NULL,
  KEY idx_ikp_status (status, tanggal_insiden),
  KEY idx_ikp_unit (unit_id, tanggal_insiden),
  CONSTRAINT fk_ikp_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_ikp_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_ikp_pelapor FOREIGN KEY (pelapor_id) REFERENCES pengguna(id),
  CONSTRAINT chk_ikp_dampak CHECK (dampak BETWEEN 1 AND 5),
  CONSTRAINT chk_ikp_prob CHECK (probabilitas BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- MANAJEMEN RISIKO
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS risiko_register (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  unit_id              BIGINT UNSIGNED NOT NULL,
  kategori             ENUM('KLINIS','NON_KLINIS','KEUANGAN','SDM','FASILITAS','HUKUM','REPUTASI','TEKNOLOGI') NOT NULL,
  risiko               VARCHAR(255) NOT NULL,
  penyebab             TEXT         NULL,
  akibat               TEXT         NULL,
  dampak               TINYINT      NOT NULL,
  probabilitas         TINYINT      NOT NULL,
  skor_inheren         TINYINT AS (dampak * probabilitas) STORED,
  pengendalian         TEXT         NULL,
  dampak_residual      TINYINT      NULL,
  probabilitas_residual TINYINT     NULL,
  skor_residual        TINYINT AS (dampak_residual * probabilitas_residual) STORED,
  pic_id               BIGINT UNSIGNED NULL,
  tenggat              DATE         NULL,
  status               ENUM('TERBUKA','DIMITIGASI','DITUTUP') NOT NULL DEFAULT 'TERBUKA',
  created_by           BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at           DATETIME     NULL,
  KEY idx_risiko_unit (unit_id, status),
  CONSTRAINT fk_risiko_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_risiko_pic FOREIGN KEY (pic_id) REFERENCES pengguna(id),
  CONSTRAINT chk_risiko_d CHECK (dampak BETWEEN 1 AND 5 AND probabilitas BETWEEN 1 AND 5),
  CONSTRAINT chk_risiko_r CHECK ((dampak_residual IS NULL OR dampak_residual BETWEEN 1 AND 5) AND (probabilitas_residual IS NULL OR probabilitas_residual BETWEEN 1 AND 5))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- PPI — surveilans HAIs & audit kepatuhan
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ppi_sensus (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tanggal        DATE         NOT NULL,
  unit_id        BIGINT UNSIGNED NOT NULL,
  jumlah_pasien  INT          NOT NULL DEFAULT 0,
  kateter_urin   INT          NOT NULL DEFAULT 0 COMMENT 'Pasien terpasang kateter urin (hari-kateter)',
  cvl            INT          NOT NULL DEFAULT 0 COMMENT 'Pasien terpasang kateter vena sentral',
  ventilator     INT          NOT NULL DEFAULT 0,
  infus_perifer  INT          NOT NULL DEFAULT 0,
  pasca_operasi  INT          NOT NULL DEFAULT 0 COMMENT 'Pasien pasca operasi (penyebut IDO)',
  petugas_id     BIGINT UNSIGNED NULL,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_sensus (tanggal, unit_id),
  CONSTRAINT fk_sensus_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT chk_sensus CHECK (jumlah_pasien >= 0 AND kateter_urin BETWEEN 0 AND jumlah_pasien AND cvl BETWEEN 0 AND jumlah_pasien
    AND ventilator BETWEEN 0 AND jumlah_pasien AND infus_perifer BETWEEN 0 AND jumlah_pasien AND pasca_operasi BETWEEN 0 AND jumlah_pasien)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ppi_kejadian (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tanggal        DATE         NOT NULL,
  unit_id        BIGINT UNSIGNED NOT NULL,
  jenis          ENUM('ISK','IADP','VAP','IDO','PHLEBITIS','HAP','DEKUBITUS') NOT NULL,
  pasien_id      BIGINT UNSIGNED NULL,
  kunjungan_id   BIGINT UNSIGNED NULL,
  hasil_kultur   VARCHAR(255) NULL,
  keterangan     VARCHAR(255) NULL,
  petugas_id     BIGINT UNSIGNED NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  KEY idx_kejadian (tanggal, unit_id, jenis),
  CONSTRAINT fk_kejadian_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_kejadian_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ppi_audit (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tanggal        DATE         NOT NULL,
  unit_id        BIGINT UNSIGNED NOT NULL,
  jenis          ENUM('KEBERSIHAN_TANGAN','APD') NOT NULL,
  profesi        VARCHAR(30)  NOT NULL COMMENT 'DOKTER, PERAWAT, BIDAN, ANALIS, CLEANING, LAINNYA',
  peluang        INT          NOT NULL COMMENT 'Jumlah peluang / petugas diamati',
  patuh          INT          NOT NULL,
  detail         JSON         NULL COMMENT 'Rincian 5 momen kebersihan tangan / jenis APD',
  auditor_id     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  KEY idx_ppi_audit (tanggal, unit_id, jenis),
  CONSTRAINT fk_ppiaudit_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT chk_ppiaudit CHECK (peluang > 0 AND patuh BETWEEN 0 AND peluang)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- KEPUASAN & KOMPLAIN
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS survei_template (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(30)  NOT NULL UNIQUE,
  nama         VARCHAR(150) NOT NULL,
  pertanyaan   JSON         NOT NULL COMMENT '[{ kode, unsur, teks }] skala 1–4',
  aktif        TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS survei_respon (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  template_id  BIGINT UNSIGNED NOT NULL,
  unit_id      BIGINT UNSIGNED NOT NULL,
  jawaban      JSON         NOT NULL,
  nilai_ikm    DECIMAL(6,2) NOT NULL COMMENT 'Indeks 25–100',
  saran        VARCHAR(1000) NULL,
  jenis_kelamin ENUM('L','P') NULL,
  kelompok_umur VARCHAR(20) NULL,
  ip_hash      CHAR(64)     NOT NULL COMMENT 'SHA-256 IP + rahasia (bukan IP asli, demi privasi)',
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_survei (created_at, unit_id),
  KEY idx_survei_ip (ip_hash, created_at),
  CONSTRAINT fk_survei_tpl FOREIGN KEY (template_id) REFERENCES survei_template(id),
  CONSTRAINT fk_survei_unit FOREIGN KEY (unit_id) REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9 unsur survei kepuasan masyarakat (pola IKM), skala 1–4.
INSERT IGNORE INTO survei_template (kode, nama, pertanyaan) VALUES ('IKM9', 'Survei Kepuasan Pasien (9 unsur)', JSON_ARRAY(
  JSON_OBJECT('kode','U1','unsur','Persyaratan','teks','Bagaimana kesesuaian persyaratan pelayanan dengan jenis pelayanannya?'),
  JSON_OBJECT('kode','U2','unsur','Prosedur','teks','Bagaimana kemudahan prosedur pelayanan di unit ini?'),
  JSON_OBJECT('kode','U3','unsur','Waktu pelayanan','teks','Bagaimana kecepatan waktu dalam memberikan pelayanan?'),
  JSON_OBJECT('kode','U4','unsur','Biaya / tarif','teks','Bagaimana kewajaran biaya / tarif dalam pelayanan?'),
  JSON_OBJECT('kode','U5','unsur','Produk layanan','teks','Bagaimana kesesuaian hasil pelayanan yang diberikan dengan yang dijanjikan?'),
  JSON_OBJECT('kode','U6','unsur','Kompetensi pelaksana','teks','Bagaimana kemampuan petugas dalam memberikan pelayanan?'),
  JSON_OBJECT('kode','U7','unsur','Perilaku pelaksana','teks','Bagaimana kesopanan dan keramahan petugas?'),
  JSON_OBJECT('kode','U8','unsur','Sarana & prasarana','teks','Bagaimana kualitas sarana dan prasarana?'),
  JSON_OBJECT('kode','U9','unsur','Penanganan pengaduan','teks','Bagaimana penanganan pengaduan pengguna layanan?')
));

CREATE TABLE IF NOT EXISTS komplain (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_komplain     VARCHAR(30)  NOT NULL UNIQUE,
  diterima_at     DATETIME     NOT NULL,
  kanal           ENUM('LANGSUNG','TELEPON','WHATSAPP','EMAIL','MEDSOS','KOTAK_SARAN','SURVEI','LAINNYA') NOT NULL,
  kategori        ENUM('PELAYANAN_MEDIS','KEPERAWATAN','ADMINISTRASI','BIAYA','FASILITAS','PERILAKU_PETUGAS','LAINNYA') NOT NULL,
  grading         ENUM('HIJAU','KUNING','MERAH') NOT NULL COMMENT 'Merah ≤24 jam · Kuning ≤3 hari · Hijau ≤7 hari',
  pelapor_nama    VARCHAR(150) NULL,
  pelapor_kontak  VARCHAR(80)  NULL,
  unit_id         BIGINT UNSIGNED NULL,
  pasien_id       BIGINT UNSIGNED NULL,
  deskripsi       TEXT         NOT NULL,
  pic_id          BIGINT UNSIGNED NULL,
  status          ENUM('BARU','DIPROSES','SELESAI') NOT NULL DEFAULT 'BARU',
  tanggapan       TEXT         NULL,
  ditanggapi_at   DATETIME     NULL,
  selesai_at      DATETIME     NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_komplain (diterima_at, status),
  CONSTRAINT fk_komplain_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_komplain_pic FOREIGN KEY (pic_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Ruang operasi contoh (unit jenis OK) bila belum ada.
INSERT IGNORE INTO unit (kode, nama, jenis) VALUES ('OK1', 'Kamar Operasi 1', 'OK'), ('OK2', 'Kamar Operasi 2', 'OK');

-- Template persetujuan bawaan (teks dapat disesuaikan RS dari menu Consent → Template).
INSERT IGNORE INTO consent_template (kode, nama, jenis, isi, fields) VALUES
('GENERAL', 'Persetujuan Umum (General Consent)', 'GENERAL',
'Saya yang bertanda tangan di bawah ini, selaku pasien/wali pasien {{nama_pasien}} (No. RM {{no_rm}}), menyatakan:\n1. Telah menerima penjelasan mengenai hak dan kewajiban pasien serta tata tertib {{nama_rs}}.\n2. Menyetujui pemeriksaan dan pengobatan dasar yang diperlukan selama pelayanan.\n3. Menyetujui pemrosesan data pribadi & data kesehatan saya untuk kepentingan pelayanan, penjaminan (BPJS/asuransi), pelaporan wajib kepada Kementerian Kesehatan (SATUSEHAT), dan peningkatan mutu, sesuai UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi.\n4. Memberi izin pelepasan informasi kesehatan kepada pihak berikut: {{pihak_informasi}}.\n5. Memahami bahwa {{nama_rs}} tidak bertanggung jawab atas kehilangan barang berharga yang dibawa.\n6. Mengetahui bahwa pasien dapat dikunjungi oleh peserta didik sesuai ketentuan, kecuali menolak: {{penolakan_peserta_didik}}.',
JSON_ARRAY(JSON_OBJECT('key','pihak_informasi','label','Pihak yang boleh menerima informasi kesehatan','wajib',false), JSON_OBJECT('key','penolakan_peserta_didik','label','Penolakan keterlibatan peserta didik (jika ada)','wajib',false))),
('INFORMED', 'Persetujuan Tindakan Kedokteran (Informed Consent)', 'INFORMED',
'Saya yang bertanda tangan di bawah ini menyatakan telah menerima penjelasan dari {{nama_dokter}} mengenai tindakan {{tindakan}} yang akan dilakukan terhadap {{nama_pasien}} (No. RM {{no_rm}}), meliputi diagnosis, tata cara, tujuan, risiko & komplikasi, prognosis, alternatif tindakan, dan perkiraan biaya, serta telah diberi kesempatan bertanya dan memahami penjelasan tersebut. Dengan ini saya menyatakan {{keputusan}} dilakukannya tindakan tersebut.',
JSON_ARRAY(JSON_OBJECT('key','diagnosis','label','Diagnosis (kerja & banding)','wajib',true), JSON_OBJECT('key','dasar_diagnosis','label','Dasar diagnosis','wajib',false), JSON_OBJECT('key','tindakan','label','Tindakan kedokteran','wajib',true), JSON_OBJECT('key','indikasi','label','Indikasi tindakan','wajib',true), JSON_OBJECT('key','tata_cara','label','Tata cara','wajib',false), JSON_OBJECT('key','tujuan','label','Tujuan','wajib',true), JSON_OBJECT('key','risiko','label','Risiko & komplikasi','wajib',true), JSON_OBJECT('key','prognosis','label','Prognosis','wajib',true), JSON_OBJECT('key','alternatif','label','Alternatif & risikonya','wajib',true), JSON_OBJECT('key','biaya','label','Perkiraan biaya','wajib',false))),
('PENOLAKAN', 'Penolakan Tindakan Kedokteran', 'PENOLAKAN',
'Saya yang bertanda tangan di bawah ini menyatakan telah menerima penjelasan lengkap dari {{nama_dokter}} mengenai tindakan {{tindakan}} untuk {{nama_pasien}} (No. RM {{no_rm}}), termasuk risiko dan akibat bila tindakan TIDAK dilakukan. Dengan penuh kesadaran saya MENOLAK tindakan tersebut dan bertanggung jawab atas segala akibatnya.',
JSON_ARRAY(JSON_OBJECT('key','tindakan','label','Tindakan yang ditolak','wajib',true), JSON_OBJECT('key','risiko','label','Risiko bila tidak dilakukan','wajib',true), JSON_OBJECT('key','alasan_penolakan','label','Alasan penolakan','wajib',false))),
('ANESTESI', 'Persetujuan Tindakan Anestesi / Sedasi', 'ANESTESI',
'Saya telah menerima penjelasan dari {{nama_dokter}} mengenai jenis anestesi {{jenis_anestesi}} untuk tindakan {{tindakan}} pada {{nama_pasien}} (No. RM {{no_rm}}), termasuk risiko, komplikasi, dan alternatifnya, serta menyatakan {{keputusan}}.',
JSON_ARRAY(JSON_OBJECT('key','jenis_anestesi','label','Jenis anestesi','wajib',true), JSON_OBJECT('key','tindakan','label','Tindakan operasi','wajib',true), JSON_OBJECT('key','risiko','label','Risiko & komplikasi anestesi','wajib',true), JSON_OBJECT('key','alternatif','label','Alternatif','wajib',false))),
('TRANSFUSI', 'Persetujuan Transfusi Darah', 'TRANSFUSI',
'Saya telah menerima penjelasan dari {{nama_dokter}} mengenai pemberian transfusi {{komponen_darah}} untuk {{nama_pasien}} (No. RM {{no_rm}}), termasuk manfaat, risiko reaksi transfusi, dan alternatifnya, serta menyatakan {{keputusan}}.',
JSON_ARRAY(JSON_OBJECT('key','komponen_darah','label','Komponen darah','wajib',true), JSON_OBJECT('key','indikasi','label','Indikasi','wajib',true), JSON_OBJECT('key','risiko','label','Risiko','wajib',true), JSON_OBJECT('key','alternatif','label','Alternatif','wajib',false)));
