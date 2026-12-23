-- =============================================================================
--  235 — MASTER ICD-10 & ICD-9-CM LENGKAP: impor berkas resmi + sinkron BPJS,
--  flag aturan koding (asterisk/dagger, valid code, accpdx, jenis kelamin, umur,
--  penyebab luar) dan riwayat impor.
--
--  Semua flag NULL = "belum diketahui" → dihitung dari kode oleh
--  backend/src/modules/master/icd.rules.js (lihat docs/BPJS.md § Master ICD).
--  Format E-Klaim/iDRG (tabel idr_codes): code, code2, description, system,
--  validcode (0/1), accpdx ('Y'/'N'), asterisk (0/1), im (0/1).
-- =============================================================================

ALTER TABLE icd10
  ADD COLUMN validcode      TINYINT(1)  NULL COMMENT '1 = kode valid untuk koding (paling rinci/leaf), 0 = kategori yang masih punya subkode',
  ADD COLUMN accpdx         CHAR(1)     NULL COMMENT 'Y/N — boleh sebagai diagnosis utama (INA-CBG/iDRG)',
  ADD COLUMN asterisk       TINYINT(1)  NULL COMMENT '1 = kode asterisk (*) manifestasi; tidak sebagai diagnosis utama',
  ADD COLUMN dagger         TINYINT(1)  NULL COMMENT '1 = kode dagger (†) etiologi',
  ADD COLUMN im             TINYINT(1)  NULL COMMENT '1 = kode khusus ICD-10-IM (modifikasi Indonesia, iDRG)',
  ADD COLUMN jenis_kelamin  CHAR(1)     NULL COMMENT 'L/P = hanya untuk jenis kelamin tsb.',
  ADD COLUMN umur_min_tahun TINYINT UNSIGNED NULL COMMENT 'Umur minimal (tahun penuh), mis. O00–O99 = 10',
  ADD COLUMN umur_maks_tahun TINYINT UNSIGNED NULL COMMENT 'Umur maksimal (tahun penuh), mis. P00–P96 = 0',
  ADD COLUMN penyebab_luar  TINYINT(1)  NULL COMMENT '1 = Bab XX V01–Y98, tidak boleh sebagai diagnosis utama',
  ADD COLUMN nama_manual    TINYINT(1)  NOT NULL DEFAULT 0 COMMENT '1 = nama diubah RS → tidak ditimpa impor',
  ADD COLUMN sumber         VARCHAR(20) NULL COMMENT 'SEED / EKLAIM / WHO / KEMENKES / BPJS / MANUAL / FILE',
  ADD COLUMN versi          VARCHAR(40) NULL,
  ADD COLUMN updated_at     DATETIME    NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  ADD KEY idx_icd10_aktif (aktif, kode);

ALTER TABLE icd9cm
  ADD COLUMN nama_en        VARCHAR(255) NULL AFTER nama,
  ADD COLUMN validcode      TINYINT(1)  NULL COMMENT '1 = kode valid untuk koding (paling rinci)',
  ADD COLUMN im             TINYINT(1)  NULL COMMENT '1 = kode khusus ICD-9-CM-IM (iDRG)',
  ADD COLUMN nama_manual    TINYINT(1)  NOT NULL DEFAULT 0 COMMENT '1 = nama diubah RS → tidak ditimpa impor',
  ADD COLUMN sumber         VARCHAR(20) NULL COMMENT 'SEED / CMS / EKLAIM / BPJS / MANUAL / FILE',
  ADD COLUMN versi          VARCHAR(40) NULL,
  ADD COLUMN updated_at     DATETIME    NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  ADD KEY idx_icd9_aktif (aktif, kode);

-- Riwayat impor / sinkron (status "impor terakhir" di halaman master ICD).
CREATE TABLE IF NOT EXISTS icd_impor (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis         ENUM('icd10','icd9cm') NOT NULL,
  format        VARCHAR(20)  NOT NULL COMMENT 'auto / csv / eklaim / cms / bawaan / rows / bpjs',
  nama_file     VARCHAR(200) NULL,
  sumber        VARCHAR(20)  NULL,
  versi         VARCHAR(40)  NULL,
  jumlah_baris  INT UNSIGNED NOT NULL DEFAULT 0,
  baru          INT UNSIGNED NOT NULL DEFAULT 0,
  diperbarui    INT UNSIGNED NOT NULL DEFAULT 0,
  dilewati      INT UNSIGNED NOT NULL DEFAULT 0,
  galat         INT UNSIGNED NOT NULL DEFAULT 0,
  ringkasan     JSON         NULL,
  pengguna_id   BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_icd_impor (jenis, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
