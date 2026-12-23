-- =============================================================================
-- 270 — PELAPORAN WAJIB SURVEILANS (Kemenkes)
--
--   surveilans_kasus   antrean notifikasi kasus per pasien: SITB (TBC), SIHA (HIV/IMS),
--                      W1 (laporan KLB/penyakit potensial wabah ≤ 24 jam), MPDN
--                      (kematian ibu & perinatal). Dibuat OTOMATIS dari diagnosis /
--                      kematian, ditinjau petugas (DRAFT → SIAP), lalu dikirim lewat
--                      adapter (bila integrasi aktif) atau ditandai "dilaporkan manual"
--                      setelah diinput di aplikasi resmi.
--   skdr_penyakit      daftar penyakit/sindrom SKDR (kode huruf, pola ICD-10) — dapat
--                      disesuaikan Admin bila pedoman SKDR diperbarui.
--   skdr_laporan       rekap mingguan (W2) per minggu epidemiologi.
--
-- Dasar: UU 17/2023 & PP 28/2024 (surveilans & penanggulangan wabah), Permenkes
-- 1501/2010 (penyakit menular tertentu yang dapat menimbulkan wabah; laporan W1 ≤ 24 jam),
-- Permenkes 67/2016 (penanggulangan TB — wajib lapor kasus TB oleh fasyankes, SITB),
-- Permenkes 23/2022 (penanggulangan HIV, hepatitis B & IMS — SIHA), Pedoman SKDR Kemenkes.
-- =============================================================================

CREATE TABLE IF NOT EXISTS surveilans_kasus (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  program          ENUM('SITB','SIHA','W1','MPDN') NOT NULL,
  pasien_id        BIGINT UNSIGNED NOT NULL,
  kunjungan_id     BIGINT UNSIGNED NULL,
  icd10_kode       VARCHAR(10)  NULL,
  pemicu           VARCHAR(60)  NOT NULL COMMENT 'diagnosa | kematian | manual',
  kunci            VARCHAR(60)  NOT NULL COMMENT 'Kunci anti-ganda: <kunjungan|M-waktu>:<ICD / IBU / PERINATAL>',
  status           ENUM('DRAFT','SIAP','TERKIRIM','DILAPORKAN_MANUAL','GAGAL','DIABAIKAN') NOT NULL DEFAULT 'DRAFT',
  data             JSON         NULL COMMENT 'Isian formulir program (lihat surveilans.rules.js FORMULIR)',
  id_eksternal     VARCHAR(80)  NULL COMMENT 'No. registrasi / ID kasus di aplikasi program (SITB, SIHA, MPDN, ...)',
  batas_lapor_at   DATETIME     NULL COMMENT 'Tenggat pelaporan (mis. W1 = 24 jam sejak diagnosis)',
  percobaan        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  coba_lagi_at     DATETIME     NULL,
  pesan            VARCHAR(500) NULL COMMENT 'Pesan galat terakhir / alasan diabaikan',
  diverifikasi_by  BIGINT UNSIGNED NULL,
  diverifikasi_at  DATETIME     NULL,
  dikirim_at       DATETIME     NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  -- satu notifikasi per program × pasien × kunci (event bisa terkirim dua kali)
  UNIQUE KEY uq_surv_kasus (program, pasien_id, kunci),
  KEY idx_surv_status (status, program, created_at),
  KEY idx_surv_retry (status, coba_lagi_at),
  CONSTRAINT fk_surv_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_surv_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS skdr_penyakit (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode        VARCHAR(4)   NOT NULL UNIQUE COMMENT 'Kode huruf pada formulir W2 SKDR',
  nama        VARCHAR(120) NOT NULL,
  icd_pola    VARCHAR(500) NOT NULL COMMENT 'Awalan ICD-10 tanpa titik, pisahkan koma (mis. A00,A01)',
  segera      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = penyakit potensial wabah (Permenkes 1501/2010) → notifikasi W1 ≤ 24 jam',
  urutan      SMALLINT     NOT NULL DEFAULT 0,
  aktif       TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Daftar awal mengikuti formulir W2 SKDR (24 penyakit/sindrom). Pemetaan ICD-10 adalah
-- PENDEKATAN untuk penghitungan otomatis (SKDR berbasis sindrom/suspek) — tinjau oleh
-- tim surveilans RS & sesuaikan bila Pedoman SKDR terbaru mengubah daftar (mis. ISPA).
INSERT IGNORE INTO skdr_penyakit (kode, nama, icd_pola, segera, urutan) VALUES
 ('A', 'Diare Akut', 'A09,A08,A04,K52', 0, 1),
 ('B', 'Malaria Konfirmasi', 'B50,B51,B52,B53,B54', 1, 2),
 ('C', 'Suspek Dengue', 'A90,A91,A97', 1, 3),
 ('D', 'Pneumonia', 'J12,J13,J14,J15,J16,J17,J18', 0, 4),
 ('E', 'Diare Berdarah / Disentri', 'A03,A06', 0, 5),
 ('F', 'Suspek Demam Tifoid', 'A01', 0, 6),
 ('G', 'Sindrom Jaundice Akut', 'B15,B16,B17,B19', 1, 7),
 ('H', 'Suspek Chikungunya', 'A92.0,A920', 1, 8),
 ('J', 'Suspek Flu Burung pada Manusia', 'J09', 1, 9),
 ('K', 'Suspek Campak', 'B05', 1, 10),
 ('L', 'Suspek Difteri', 'A36', 1, 11),
 ('M', 'Suspek Pertusis', 'A37', 1, 12),
 ('N', 'AFP (Lumpuh Layuh Mendadak)', 'A80,G61.0,G610', 1, 13),
 ('P', 'Kasus Gigitan Hewan Penular Rabies', 'A82,W54,Z20.3,Z203', 1, 14),
 ('Q', 'Suspek Antraks', 'A22', 1, 15),
 ('R', 'Suspek Leptospirosis', 'A27', 1, 16),
 ('S', 'Suspek Kolera', 'A00', 1, 17),
 ('T', 'Klaster Penyakit yang Tidak Lazim', '-', 1, 18),
 ('U', 'Suspek Meningitis / Ensefalitis', 'A39,A87,G00,G01,G02,G03,G04,A83,A84,A85,A86', 1, 19),
 ('V', 'Suspek Tetanus Neonatorum', 'A33', 1, 20),
 ('W', 'Suspek Tetanus', 'A35,A34', 1, 21),
 ('X', 'ILI (Influenza Like Illness)', 'J10,J11,J06.9,J069', 0, 22),
 ('Y', 'Suspek HFMD (Hand, Foot, Mouth Disease)', 'B08.4,B084', 0, 23),
 ('Z', 'Suspek Pes', 'A20', 1, 24);

CREATE TABLE IF NOT EXISTS skdr_laporan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tahun           SMALLINT UNSIGNED NOT NULL,
  minggu          TINYINT UNSIGNED NOT NULL COMMENT 'Minggu epidemiologi (1–53)',
  tanggal_awal    DATE         NOT NULL,
  tanggal_akhir   DATE         NOT NULL,
  data            JSON         NOT NULL COMMENT '{ "<kode>": { "kasus": n, "rincian": {"<icd>": n} } }',
  total_kunjungan INT UNSIGNED NOT NULL DEFAULT 0,
  status          ENUM('DRAFT','FINAL','TERKIRIM','DILAPORKAN_MANUAL','GAGAL') NOT NULL DEFAULT 'DRAFT',
  percobaan       TINYINT UNSIGNED NOT NULL DEFAULT 0,
  pesan           VARCHAR(500) NULL,
  difinalkan_by   BIGINT UNSIGNED NULL,
  difinalkan_at   DATETIME     NULL,
  dikirim_at      DATETIME     NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_skdr_minggu (tahun, minggu)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
