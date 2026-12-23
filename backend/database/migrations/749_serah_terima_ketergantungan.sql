-- =============================================================================
--  749 — SERAH TERIMA DINAS SBAR OTOMATIS & KLASIFIKASI KETERGANTUNGAN PASIEN (N3-15)
--
--  Dasar:
--   - Komunikasi efektif saat serah terima (handover) memakai SBAR: STARKES 2022 bab SKP
--     (Sasaran Keselamatan Pasien 2 — komunikasi efektif) & bab PP/KKS; WHO Patient Safety
--     Solutions vol. 1 sol. 3 (Communication During Patient Hand-Overs, 2007).
--   - Rekam medis elektronik: Permenkes 24/2022 — setiap catatan memuat identitas & waktu
--     petugas; catatan yang telah disahkan tidak diubah (koreksi lewat adendum).
--   - Klasifikasi ketergantungan pasien Douglas (1984) berbasis tingkat perawatan diri Orem
--     (supportive-educative / partly compensatory / wholly compensatory) dan rumus kebutuhan
--     tenaga perawat per shift (koefisien Douglas: minimal 0,17/0,14/0,07; parsial 0,27/0,15/0,10;
--     total 0,36/0,30/0,20 untuk pagi/siang/malam) — dipakai luas pada perencanaan SDM
--     keperawatan RS di Indonesia (pedoman perencanaan SDM kesehatan Kemenkes).
--
--  Tabel:
--   - keperawatan_shift      : pemetaan master shift SDM (sdm_shift) → periode Douglas
--                              (PAGI/SIANG/MALAM). Satu shift dinas per periode.
--   - serah_terima           : SBAR per pasien per shift (DRAF → DISERAHKAN → DITERIMA);
--                              cuplikan data RME dibekukan saat diserahkan; terkunci setelah diterima.
--   - serah_terima_adendum   : koreksi/tambahan setelah serah terima diterima.
--   - ketergantungan_pasien  : penilaian kriteria (checklist) → kategori MINIMAL/PARSIAL/TOTAL per
--                              pasien per shift.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS keperawatan_shift (
  shift_id    BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  periode     ENUM('PAGI','SIANG','MALAM') NOT NULL COMMENT 'Periode koefisien Douglas',
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kshift_periode (periode),
  CONSTRAINT fk_kshift_shift FOREIGN KEY (shift_id) REFERENCES sdm_shift(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bawaan dari master shift SDM (migrasi 090): P = Pagi, S = Siang/Sore, M = Malam.
INSERT IGNORE INTO keperawatan_shift (shift_id, periode)
  SELECT id, CASE kode WHEN 'P' THEN 'PAGI' WHEN 'S' THEN 'SIANG' ELSE 'MALAM' END
    FROM sdm_shift WHERE kode IN ('P', 'S', 'M') AND is_libur = 0;

CREATE TABLE IF NOT EXISTS serah_terima (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id         BIGINT UNSIGNED NOT NULL,
  pasien_id            BIGINT UNSIGNED NOT NULL,
  unit_id              BIGINT UNSIGNED NOT NULL COMMENT 'Ruang tempat serah terima',
  tanggal              DATE         NOT NULL COMMENT 'Tanggal dinas (tanggal mulai shift)',
  shift_id             BIGINT UNSIGNED NOT NULL COMMENT 'Shift yang menyerahkan',
  shift_tujuan_id      BIGINT UNSIGNED NULL COMMENT 'Shift penerima',
  mulai_shift          DATETIME     NOT NULL,
  selesai_shift        DATETIME     NOT NULL,
  status               ENUM('DRAF','DISERAHKAN','DITERIMA') NOT NULL DEFAULT 'DRAF',
  situation            TEXT         NULL,
  background           TEXT         NULL,
  assessment           TEXT         NULL,
  recommendation       TEXT         NULL,
  catatan              VARCHAR(500) NULL,
  data_otomatis        JSON         NULL COMMENT 'Cuplikan data RME saat diserahkan (beku)',
  hash_isi             CHAR(64)     NULL COMMENT 'SHA-256 isi SBAR + cuplikan saat diserahkan (integritas)',
  dibuat_oleh          BIGINT UNSIGNED NOT NULL,
  diserahkan_oleh      BIGINT UNSIGNED NULL,
  diserahkan_nakes_id  BIGINT UNSIGNED NULL,
  diserahkan_at        DATETIME     NULL,
  diterima_oleh        BIGINT UNSIGNED NULL,
  diterima_nakes_id    BIGINT UNSIGNED NULL,
  diterima_at          DATETIME     NULL,
  metode_verifikasi    VARCHAR(20)  NULL COMMENT 'KATA_SANDI = penerima mengautentikasi ulang akunnya',
  catatan_penerima     VARCHAR(500) NULL,
  dikembalikan_alasan  VARCHAR(255) NULL COMMENT 'Alasan terakhir dikembalikan penerima ke draf',
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_st_kunjungan_shift (kunjungan_id, tanggal, shift_id),
  KEY idx_st_ruang (unit_id, tanggal, shift_id, status),
  CONSTRAINT fk_st_kunjungan  FOREIGN KEY (kunjungan_id)        REFERENCES kunjungan(id),
  CONSTRAINT fk_st_pasien     FOREIGN KEY (pasien_id)           REFERENCES pasien(id),
  CONSTRAINT fk_st_unit       FOREIGN KEY (unit_id)             REFERENCES unit(id),
  CONSTRAINT fk_st_shift      FOREIGN KEY (shift_id)            REFERENCES sdm_shift(id),
  CONSTRAINT fk_st_shift2     FOREIGN KEY (shift_tujuan_id)     REFERENCES sdm_shift(id),
  CONSTRAINT fk_st_dibuat     FOREIGN KEY (dibuat_oleh)         REFERENCES pengguna(id),
  CONSTRAINT fk_st_serah      FOREIGN KEY (diserahkan_oleh)     REFERENCES pengguna(id),
  CONSTRAINT fk_st_terima     FOREIGN KEY (diterima_oleh)       REFERENCES pengguna(id),
  CONSTRAINT fk_st_serah_nk   FOREIGN KEY (diserahkan_nakes_id) REFERENCES nakes(id),
  CONSTRAINT fk_st_terima_nk  FOREIGN KEY (diterima_nakes_id)   REFERENCES nakes(id),
  CONSTRAINT chk_st_beda_petugas CHECK (diterima_oleh IS NULL OR diserahkan_oleh IS NULL OR diterima_oleh <> diserahkan_oleh)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS serah_terima_adendum (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  serah_terima_id  BIGINT UNSIGNED NOT NULL,
  isi              VARCHAR(1000) NOT NULL,
  nakes_id         BIGINT UNSIGNED NULL,
  created_by       BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_sta_st (serah_terima_id),
  CONSTRAINT fk_sta_st    FOREIGN KEY (serah_terima_id) REFERENCES serah_terima(id),
  CONSTRAINT fk_sta_nakes FOREIGN KEY (nakes_id)        REFERENCES nakes(id),
  CONSTRAINT fk_sta_user  FOREIGN KEY (created_by)      REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ketergantungan_pasien (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id  BIGINT UNSIGNED NOT NULL,
  pasien_id     BIGINT UNSIGNED NOT NULL,
  unit_id       BIGINT UNSIGNED NOT NULL COMMENT 'Ruang saat dinilai',
  tanggal       DATE         NOT NULL COMMENT 'Tanggal dinas (tanggal mulai shift)',
  shift_id      BIGINT UNSIGNED NOT NULL,
  periode       ENUM('PAGI','SIANG','MALAM') NOT NULL COMMENT 'Periode Douglas saat dinilai',
  mulai_shift   DATETIME     NOT NULL,
  metode        VARCHAR(20)  NOT NULL DEFAULT 'DOUGLAS_OREM',
  kriteria      JSON         NOT NULL COMMENT 'Kode kriteria yang terpenuhi',
  jumlah        JSON         NOT NULL COMMENT '{ MINIMAL, PARSIAL, TOTAL } jumlah kriteria terpenuhi',
  kategori      ENUM('MINIMAL','PARSIAL','TOTAL') NOT NULL,
  catatan       VARCHAR(500) NULL,
  nakes_id      BIGINT UNSIGNED NULL,
  dinilai_oleh  BIGINT UNSIGNED NOT NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ktg_kunjungan_shift (kunjungan_id, tanggal, shift_id),
  KEY idx_ktg_ruang (unit_id, tanggal, periode),
  KEY idx_ktg_riwayat (kunjungan_id, mulai_shift),
  CONSTRAINT fk_ktg_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_ktg_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_ktg_unit      FOREIGN KEY (unit_id)      REFERENCES unit(id),
  CONSTRAINT fk_ktg_shift     FOREIGN KEY (shift_id)     REFERENCES sdm_shift(id),
  CONSTRAINT fk_ktg_nakes     FOREIGN KEY (nakes_id)     REFERENCES nakes(id),
  CONSTRAINT fk_ktg_user      FOREIGN KEY (dinilai_oleh) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- IZIN (config/permissions/serah-terima.js) untuk database yang sudah berjalan;
-- database baru: database/seeds/izin-peran/serah-terima.js. Peran "*" dilewati; idempoten.
-- -----------------------------------------------------------------------------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'serah_terima.lihat') WHERE kode IN ('PERAWAT', 'KEPALA_UNIT', 'DOKTER', 'MANAJEMEN', 'MPP', 'KOMITE_MUTU') AND NOT JSON_CONTAINS(izin, '"serah_terima.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'serah_terima.tulis') WHERE kode IN ('PERAWAT', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"serah_terima.tulis"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'serah_terima.terima') WHERE kode IN ('PERAWAT', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"serah_terima.terima"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'serah_terima.kelola') WHERE kode IN ('KEPALA_UNIT', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"serah_terima.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ketergantungan.lihat') WHERE kode IN ('PERAWAT', 'KEPALA_UNIT', 'MANAJEMEN', 'SDM') AND NOT JSON_CONTAINS(izin, '"ketergantungan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ketergantungan.nilai') WHERE kode IN ('PERAWAT', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"ketergantungan.nilai"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ketergantungan.rekap') WHERE kode IN ('KEPALA_UNIT', 'MANAJEMEN', 'SDM') AND NOT JSON_CONTAINS(izin, '"ketergantungan.rekap"') AND NOT JSON_CONTAINS(izin, '"*"');
