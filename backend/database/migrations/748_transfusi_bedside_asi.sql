-- =============================================================================
--  748 — TRANSFUSI CLOSED-LOOP DI SAMPING PASIEN & PELACAKAN ASI PERAH (N3-14, paket G2)
--
--  A. Transfusi di samping pasien (modules/bank-darah/bedside.js):
--     Sebelum kantong mulai ditransfusikan, petugas memindai gelang pasien + label kantong; server
--     mencocokkan pasien, golongan ABO/Rh (darah.rules.js), kantong milik permintaan & sudah
--     diserahkan, kedaluwarsa, uji silang serasi, batas waktu sejak dikeluarkan BDRS, lalu petugas
--     KEDUA (akun berbeda, autentikasi ulang password) memverifikasi (double-check). Setiap pemindaian
--     (lolos/gagal) tercatat. Bila `wajib_verifikasi` = 1 (bawaan), endpoint lama
--     POST /bank-darah/transfusi/:id/mulai ditolak → transfusi hanya bisa dimulai lewat verifikasi.
--     Dasar: Permenkes 91/2015 (Standar Pelayanan Transfusi Darah — identifikasi pasien & kantong,
--     pemantauan reaksi); SKP 1 (identifikasi pasien) STARKES; HIMSS EMRAM tahap 6–7 (closed-loop).
--     Nilai bawaan aturan waktu (dapat diubah per RS, NULL = nonaktif):
--       batas_mulai_menit 30  : transfusi dimulai ≤ 30 menit sejak kantong keluar dari penyimpanan
--                               terkendali (WHO, The Clinical Use of Blood 2001; BSH Guideline on the
--                               administration of blood components 2017);
--       maks_durasi_jam 4     : transfusi selesai ≤ 4 jam sejak dimulai (WHO 2001; BSH 2017);
--       batas_crossmatch_jam 72: sampel uji silang serasi berlaku 72 jam (BSH Guidelines for
--                               pre-transfusion compatibility procedures 2012) — bila RS memakai aturan
--                               lain, ubah di menu Transfusi → Aturan;
--       interval_obs_menit 60 : observasi TTV pra, 15 menit, tiap jam, dan pasca (praktik umum; modul
--                               bank darah sudah memakai fase PRA/15_MENIT/SELAMA/PASCA).
--
--  B. ASI perah (modules/kia/asi-perah.js): pasangan ibu–bayi (dari data kelahiran pasien.ibu_pasien_id
--     atau verifikasi manual tercatat), label kantong ASI ber-barcode, penyimpanan (lokasi, suhu,
--     kondisi), pemberian dengan pindai gelang bayi + label (bayi–ibu wajib cocok; ASI donor TIDAK
--     didukung — PP 33/2012 Ps. 11 mensyaratkan persetujuan & identitas donor; ditolak sistem),
--     kedaluwarsa otomatis per kondisi simpan, dan pemusnahan tercatat.
--     Batas simpan bawaan (dapat diubah): CDC "Breast Milk Storage and Preparation" (2024):
--       suhu ruang (≤ 25 °C) 4 jam · kulkas (4 °C) 4 hari · freezer (≤ −18 °C) 6 bulan (terbaik; ≤ 12 bulan
--       masih dapat diterima) · setelah dicairkan di kulkas 24 jam · dicairkan & berada di suhu ruang 2 jam;
--       ASI yang sudah dicairkan TIDAK boleh dibekukan ulang. ABM Clinical Protocol #8 (2017) memakai
--       batas serupa. RS dengan NICU dapat memperketat (mis. kulkas 48 jam untuk bayi prematur).
-- =============================================================================
SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- A1. Aturan verifikasi transfusi (satu baris, id = 1)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS darah_bedside_aturan (
  id                    TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  wajib_verifikasi      TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '1 = transfusi hanya dapat dimulai lewat verifikasi di samping pasien',
  batas_mulai_menit     SMALLINT UNSIGNED NULL DEFAULT 30 COMMENT 'Maks. menit sejak kantong diserahkan BDRS sampai mulai (NULL = tidak diperiksa)',
  batas_crossmatch_jam  SMALLINT UNSIGNED NULL DEFAULT 72 COMMENT 'Masa berlaku hasil uji silang serasi (NULL = tidak diperiksa)',
  maks_durasi_jam       DECIMAL(3,1) NOT NULL DEFAULT 4.0 COMMENT 'Transfusi satu kantong harus selesai dalam … jam',
  interval_obs_menit    SMALLINT UNSIGNED NOT NULL DEFAULT 60 COMMENT 'Interval observasi TTV selama transfusi (setelah 15 menit)',
  updated_by            BIGINT UNSIGNED NULL,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_dba_id CHECK (id = 1),
  CONSTRAINT chk_dba_durasi CHECK (maks_durasi_jam > 0 AND maks_durasi_jam <= 12),
  CONSTRAINT chk_dba_interval CHECK (interval_obs_menit BETWEEN 15 AND 240)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO darah_bedside_aturan (id) VALUES (1);

-- -----------------------------------------------------------------------------
-- A2. Log setiap verifikasi di samping pasien (lolos maupun gagal)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS darah_bedside_verifikasi (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  transfusi_id       BIGINT UNSIGNED NOT NULL,
  tahap              ENUM('CEK','MULAI') NOT NULL COMMENT 'CEK = pindai uji coba; MULAI = verifikasi akhir + mulai transfusi',
  hasil              ENUM('LOLOS','GAGAL') NOT NULL,
  metode             ENUM('PINDAI','KETIK') NOT NULL DEFAULT 'PINDAI' COMMENT 'Diisi klien: pemindai barcode / diketik manual',
  scan_gelang        VARCHAR(64)  NULL,
  scan_kantong       VARCHAR(80)  NULL,
  pemeriksaan        JSON         NOT NULL COMMENT '[{kode, label, ok, pesan}]',
  alasan             VARCHAR(500) NULL COMMENT 'Ringkasan ketidakcocokan (bila GAGAL)',
  petugas1_id        BIGINT UNSIGNED NOT NULL COMMENT 'Pengguna yang memindai (pelaksana)',
  petugas2_id        BIGINT UNSIGNED NULL COMMENT 'Pengguna pemeriksa kedua yang terautentikasi',
  petugas2_username  VARCHAR(60)  NULL COMMENT 'Username yang dicoba sebagai petugas kedua (jejak percobaan gagal)',
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dbv_transfusi (transfusi_id, id),
  KEY idx_dbv_hasil (hasil, created_at),
  CONSTRAINT fk_dbv_transfusi FOREIGN KEY (transfusi_id) REFERENCES darah_transfusi(id) ON DELETE CASCADE,
  CONSTRAINT fk_dbv_petugas1  FOREIGN KEY (petugas1_id)  REFERENCES pengguna(id),
  CONSTRAINT fk_dbv_petugas2  FOREIGN KEY (petugas2_id)  REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- darah_transfusi: tautan ke verifikasi yang meloloskan + pemeriksa kedua.
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'darah_transfusi' AND COLUMN_NAME = 'verifikasi_id');
SET @sql := IF(@ada = 0, "ALTER TABLE darah_transfusi ADD COLUMN verifikasi_id BIGINT UNSIGNED NULL COMMENT 'Verifikasi samping pasien yang meloloskan mulai transfusi' AFTER pelaksana_by, ADD COLUMN pemeriksa2_by BIGINT UNSIGNED NULL COMMENT 'Pengguna pemeriksa kedua (double-check)' AFTER verifikasi_id, ADD KEY idx_darah_tf_verif (verifikasi_id)", 'DO 0');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- -----------------------------------------------------------------------------
-- B1. Aturan batas simpan ASI perah per kondisi
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS asi_aturan_simpan (
  kondisi          ENUM('SUHU_RUANG','KULKAS','FREEZER','DICAIRKAN','DICAIRKAN_SUHU_RUANG') NOT NULL PRIMARY KEY,
  label            VARCHAR(80)  NOT NULL,
  batas_jam        DECIMAL(7,1) NOT NULL COMMENT 'Lama simpan maksimum (jam)',
  dihitung_dari    ENUM('PERAH','CAIR','PINDAH') NOT NULL COMMENT 'PERAH = sejak diperah; CAIR = sejak selesai dicairkan; PINDAH = sejak dipindah ke kondisi ini',
  suhu_keterangan  VARCHAR(60)  NULL,
  sumber           VARCHAR(255) NULL,
  updated_by       BIGINT UNSIGNED NULL,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_asi_aturan_batas CHECK (batas_jam > 0 AND batas_jam <= 8784)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO asi_aturan_simpan (kondisi, label, batas_jam, dihitung_dari, suhu_keterangan, sumber) VALUES
  ('SUHU_RUANG',           'Suhu ruang (segar)',            4,    'PERAH', '≤ 25 °C',   'CDC Breast Milk Storage and Preparation (2024): hingga 4 jam'),
  ('KULKAS',               'Kulkas (segar)',                96,   'PERAH', '± 4 °C',    'CDC (2024): hingga 4 hari'),
  ('FREEZER',              'Freezer (beku)',                4320, 'PERAH', '≤ −18 °C',  'CDC (2024): dalam 6 bulan terbaik, hingga 12 bulan dapat diterima'),
  ('DICAIRKAN',            'Dicairkan, disimpan di kulkas', 24,   'CAIR',  '± 4 °C',    'CDC (2024): 1 hari sejak cair sepenuhnya; jangan dibekukan ulang'),
  ('DICAIRKAN_SUHU_RUANG', 'Dicairkan, di suhu ruang',      2,    'PINDAH','≤ 25 °C',   'CDC (2024): 1–2 jam; jangan dibekukan ulang');

-- -----------------------------------------------------------------------------
-- B2. Pasangan ibu–bayi untuk ASI perah
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS asi_pasangan (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bayi_pasien_id    BIGINT UNSIGNED NOT NULL,
  ibu_pasien_id     BIGINT UNSIGNED NOT NULL,
  sumber            ENUM('DATA_KELAHIRAN','VERIFIKASI_MANUAL') NOT NULL COMMENT 'DATA_KELAHIRAN = pasien.ibu_pasien_id; manual = bayi lahir di luar RS',
  dasar_verifikasi  VARCHAR(255) NULL COMMENT 'Wajib untuk verifikasi manual (mis. buku KIA / surat keterangan lahir no. …)',
  aktif             TINYINT(1)   NOT NULL DEFAULT 1,
  created_by        BIGINT UNSIGNED NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_asi_pasangan_bayi (bayi_pasien_id),
  KEY idx_asi_pasangan_ibu (ibu_pasien_id),
  CONSTRAINT fk_asi_pasangan_bayi FOREIGN KEY (bayi_pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_asi_pasangan_ibu  FOREIGN KEY (ibu_pasien_id)  REFERENCES pasien(id),
  CONSTRAINT chk_asi_pasangan_beda CHECK (bayi_pasien_id <> ibu_pasien_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- B3. Kantong ASI perah (satu label = satu wadah)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS asi_kantong (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_label        VARCHAR(30)  NOT NULL COMMENT 'ASI-YYYYMMDD-NNNN (isi barcode label)',
  pasangan_id     BIGINT UNSIGNED NOT NULL,
  bayi_pasien_id  BIGINT UNSIGNED NOT NULL,
  ibu_pasien_id   BIGINT UNSIGNED NOT NULL,
  kunjungan_id    BIGINT UNSIGNED NULL COMMENT 'Kunjungan bayi saat label dibuat',
  waktu_perah     DATETIME     NOT NULL,
  volume_ml       SMALLINT UNSIGNED NOT NULL,
  sisa_ml         SMALLINT UNSIGNED NOT NULL,
  kondisi         ENUM('SUHU_RUANG','KULKAS','FREEZER','DICAIRKAN','DICAIRKAN_SUHU_RUANG') NOT NULL,
  lokasi_simpan   VARCHAR(100) NULL COMMENT 'mis. Kulkas ASI Perinatologi rak 2',
  suhu_c          DECIMAL(4,1) NULL COMMENT 'Suhu terbaca saat disimpan',
  pernah_beku     TINYINT(1)   NOT NULL DEFAULT 0,
  waktu_cair      DATETIME     NULL COMMENT 'Selesai dicairkan (mulai hitung batas simpan setelah cair)',
  kedaluwarsa_at  DATETIME     NOT NULL,
  status          ENUM('TERSIMPAN','HABIS','DIBUANG') NOT NULL DEFAULT 'TERSIMPAN',
  buang_alasan    ENUM('KEDALUWARSA','TERKONTAMINASI','RUSAK','SISA_DIHANGATKAN','TIDAK_DIPERLUKAN','LAINNYA') NULL,
  buang_catatan   VARCHAR(255) NULL,
  dibuang_at      DATETIME     NULL,
  dibuang_by      BIGINT UNSIGNED NULL,
  catatan         VARCHAR(255) NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_asi_label (no_label),
  KEY idx_asi_status_exp (status, kedaluwarsa_at),
  KEY idx_asi_bayi (bayi_pasien_id, status),
  CONSTRAINT fk_asi_kantong_pasangan  FOREIGN KEY (pasangan_id)    REFERENCES asi_pasangan(id),
  CONSTRAINT fk_asi_kantong_bayi      FOREIGN KEY (bayi_pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_asi_kantong_ibu       FOREIGN KEY (ibu_pasien_id)  REFERENCES pasien(id),
  CONSTRAINT fk_asi_kantong_kunjungan FOREIGN KEY (kunjungan_id)   REFERENCES kunjungan(id),
  CONSTRAINT chk_asi_volume CHECK (volume_ml BETWEEN 1 AND 1000 AND sisa_ml <= volume_ml)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Riwayat perah → simpan/pindah → beri → buang (jejak lengkap).
CREATE TABLE IF NOT EXISTS asi_kantong_riwayat (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kantong_id      BIGINT UNSIGNED NOT NULL,
  aksi            ENUM('PERAH','SIMPAN','BERI','BUANG') NOT NULL,
  waktu           DATETIME     NOT NULL,
  kondisi         ENUM('SUHU_RUANG','KULKAS','FREEZER','DICAIRKAN','DICAIRKAN_SUHU_RUANG') NULL,
  lokasi_simpan   VARCHAR(100) NULL,
  suhu_c          DECIMAL(4,1) NULL,
  volume_ml       SMALLINT UNSIGNED NULL COMMENT 'Volume diberikan / dibuang',
  kedaluwarsa_at  DATETIME     NULL COMMENT 'Kedaluwarsa setelah aksi ini',
  kunjungan_id    BIGINT UNSIGNED NULL COMMENT 'Kunjungan bayi saat pemberian',
  rute            ENUM('DOT','CANGKIR','SENDOK','SONDE','LAINNYA') NULL,
  catatan         VARCHAR(255) NULL,
  petugas_id      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_asi_riwayat (kantong_id, id),
  KEY idx_asi_riwayat_beri (aksi, waktu),
  CONSTRAINT fk_asi_riwayat_kantong FOREIGN KEY (kantong_id) REFERENCES asi_kantong(id) ON DELETE CASCADE,
  CONSTRAINT fk_asi_riwayat_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Log pemindaian saat pemberian (lolos & gagal) — bukti pencocokan bayi–ibu.
CREATE TABLE IF NOT EXISTS asi_pindai_log (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kantong_id      BIGINT UNSIGNED NULL,
  bayi_pasien_id  BIGINT UNSIGNED NULL COMMENT 'Bayi hasil pindai gelang',
  scan_gelang     VARCHAR(64)  NULL,
  scan_label      VARCHAR(64)  NULL,
  hasil           ENUM('LOLOS','GAGAL') NOT NULL,
  alasan          VARCHAR(255) NULL,
  petugas_id      BIGINT UNSIGNED NOT NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_asi_pindai (kantong_id, id),
  KEY idx_asi_pindai_hasil (hasil, created_at),
  CONSTRAINT fk_asi_pindai_kantong FOREIGN KEY (kantong_id) REFERENCES asi_kantong(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- C. Izin (config/permissions/transfusi-asi.js) untuk peran bawaan — database yang sudah berjalan.
--    Database baru: database/seeds/izin-peran/transfusi-asi.js. Peran "*" dilewati; idempoten.
-- -----------------------------------------------------------------------------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'transfusi.lihat') WHERE kode IN ('PERAWAT', 'DOKTER', 'LAB', 'KEPALA_UNIT', 'KOMITE_MUTU', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"transfusi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'transfusi.verifikasi') WHERE kode IN ('PERAWAT', 'DOKTER') AND NOT JSON_CONTAINS(izin, '"transfusi.verifikasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'transfusi.kelola') WHERE kode IN ('LAB', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"transfusi.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'asi.lihat') WHERE kode IN ('PERAWAT', 'DOKTER', 'NUTRISIONIS', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"asi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'asi.catat') WHERE kode IN ('PERAWAT', 'NUTRISIONIS') AND NOT JSON_CONTAINS(izin, '"asi.catat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'asi.kelola') WHERE kode IN ('KEPALA_UNIT', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"asi.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
