-- =============================================================================
-- 716 — DOKUMENTASI CEPAT (N2-28): templat & teks cepat CPPT, salin-maju CPPT bertanda,
--        resep favorit pribadi.
--
-- Dasar: beban dokumentasi PPA (scoping review 2025; jurnal SIMRS RSUD) — templat/teks cepat &
-- salin dari catatan sebelumnya mengurangi waktu tulis, TETAPI catatan tersalin tanpa disesuaikan
-- adalah risiko mutu RM & indikasi kecurangan JKN (Permenkes 16/2019; deteksi "CPPT tersalin
-- identik" modules/klaim/fraud.js memakai SHA2(CONCAT_WS('|', S, O, A, P), 256)). Karena itu:
--   - CPPT yang dibuat dari "salin CPPT sebelumnya" ditandai `disalin_dari_id`; bila isinya masih
--     identik dengan sumber (sidik SOAP sama), penulis WAJIB mengonfirmasi → `salin_identik` = 1.
--   - CPPT dari templat mencatat `templat_id` (penelusuran keseragaman isi antar-pasien).
--   - Resep favorit hanya MENGISI formulir resep; pengiriman tetap lewat POST /farmasi/resep
--     (CDSS alergi/interaksi/dosis, formularium, LASA, PPRA tetap berjalan).
-- Rekam medis: Permenkes 24/2022 (RME — isi dapat ditelusuri penulis & waktunya).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS templat_cppt (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  jenis               ENUM('TEMPLAT','TEKS_CEPAT') NOT NULL DEFAULT 'TEMPLAT' COMMENT 'TEMPLAT = isi S/O/A/P/instruksi; TEKS_CEPAT = potongan teks disisipkan ke satu kolom',
  lingkup             ENUM('PRIBADI','UNIT') NOT NULL,
  pemilik_id          BIGINT UNSIGNED NULL COMMENT 'Pengguna pemilik (lingkup PRIBADI)',
  unit_id             BIGINT UNSIGNED NULL COMMENT 'Unit pemakai (lingkup UNIT)',
  nama                VARCHAR(100) NOT NULL,
  singkatan           VARCHAR(30) NULL COMMENT 'Kata kunci teks cepat, mis. "nyeri" (unik per pemilik/unit)',
  profesi             VARCHAR(30) NULL COMMENT 'Opsional: DOKTER / PERAWAT / BIDAN / GIZI / APOTEKER / LAINNYA',
  subjective          TEXT NULL,
  objective           TEXT NULL,
  assessment          TEXT NULL,
  plan                TEXT NULL,
  instruksi           TEXT NULL,
  isi                 TEXT NULL COMMENT 'Isi teks cepat',
  aktif               TINYINT(1) NOT NULL DEFAULT 1,
  dipakai             INT UNSIGNED NOT NULL DEFAULT 0,
  terakhir_dipakai_at DATETIME NULL,
  created_by          BIGINT UNSIGNED NULL,
  updated_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at          DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_templat_pribadi (lingkup, pemilik_id, deleted_at),
  KEY idx_templat_unit (lingkup, unit_id, deleted_at),
  CONSTRAINT fk_templat_cppt_pemilik FOREIGN KEY (pemilik_id) REFERENCES pengguna(id),
  CONSTRAINT fk_templat_cppt_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT chk_templat_cppt_lingkup CHECK ((lingkup = 'PRIBADI' AND pemilik_id IS NOT NULL AND unit_id IS NULL) OR (lingkup = 'UNIT' AND unit_id IS NOT NULL AND pemilik_id IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Templat & teks cepat CPPT (N2-28)';

ALTER TABLE cppt
  ADD COLUMN disalin_dari_id BIGINT UNSIGNED NULL COMMENT 'CPPT sumber "salin dari CPPT sebelumnya" (N2-28)' AFTER instruksi,
  ADD COLUMN salin_identik TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = isi S/O/A/P identik dengan sumber & dikonfirmasi penulis masih berlaku' AFTER disalin_dari_id,
  ADD COLUMN templat_id BIGINT UNSIGNED NULL COMMENT 'Templat CPPT yang dipakai (N2-28)' AFTER salin_identik,
  ADD KEY idx_cppt_disalin (disalin_dari_id),
  ADD KEY idx_cppt_templat (templat_id),
  ADD CONSTRAINT fk_cppt_disalin FOREIGN KEY (disalin_dari_id) REFERENCES cppt(id),
  ADD CONSTRAINT fk_cppt_templat FOREIGN KEY (templat_id) REFERENCES templat_cppt(id);

CREATE TABLE IF NOT EXISTS resep_favorit (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  pemilik_id          BIGINT UNSIGNED NOT NULL COMMENT 'Pengguna (dokter) pemilik',
  nama                VARCHAR(100) NOT NULL,
  catatan             VARCHAR(400) NULL COMMENT 'Catatan untuk apoteker (ikut mengisi formulir)',
  dipakai             INT UNSIGNED NOT NULL DEFAULT 0,
  terakhir_dipakai_at DATETIME NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at          DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_resep_fav_pemilik (pemilik_id, deleted_at),
  CONSTRAINT fk_resep_fav_pemilik FOREIGN KEY (pemilik_id) REFERENCES pengguna(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Resep favorit / templat resep pribadi (N2-28)';

CREATE TABLE IF NOT EXISTS resep_favorit_item (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  favorit_id     BIGINT UNSIGNED NOT NULL,
  urutan         SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  barang_id      BIGINT UNSIGNED NOT NULL,
  racikan_grup   VARCHAR(10) NULL COMMENT 'NULL = non racikan; R1, R2, ... = racikan',
  racikan_nama   VARCHAR(100) NULL,
  racikan_jumlah INT NULL,
  qty            DECIMAL(10,2) NOT NULL,
  signa          VARCHAR(100) NOT NULL,
  rute           VARCHAR(30) NULL,
  catatan        VARCHAR(255) NULL,
  PRIMARY KEY (id),
  KEY idx_resep_fav_item (favorit_id, urutan),
  KEY fk_resep_fav_barang (barang_id),
  CONSTRAINT fk_resep_fav_item FOREIGN KEY (favorit_id) REFERENCES resep_favorit(id) ON DELETE CASCADE,
  CONSTRAINT fk_resep_fav_barang FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT chk_resep_fav_qty CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Izin kelola templat CPPT per unit (templat pribadi cukup rme.tulis; resep favorit cukup farmasi.resep).
-- Kepala Instalasi/Ruangan menyusun templat unit; Admin RS mengikuti izin peran pelayanan.
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'dokumentasi_cepat.kelola_unit')
 WHERE kode IN ('KEPALA_UNIT', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"dokumentasi_cepat.kelola_unit"') AND NOT JSON_CONTAINS(izin, '"*"');
