-- =============================================================================
-- 260 · STANDAR DATA INPUT (docs/STANDAR-DATA.md)
--
-- 1. Kolom kode standar baru (nama lama tetap ada → kompatibel):
--      pasien.kewarganegaraan_kode  ISO 3166-1 alpha-2 (ID, MY, …)
--      pasien.bahasa_kode           tag BCP 47 dipisah koma (id,jv,bbc)
--      lab_parameter.satuan_ucum    kode satuan UCUM (mg/dL, 10*3/uL, …)
-- 2. Tabel cadangan `standar_data_cadangan`: SETIAP nilai yang dinormalisasi oleh
--    migrasi ini dicatat nilai lamanya (bisa dikembalikan), dan nilai yang TIDAK
--    dapat dinormalisasi dicatat berstatus TIDAK_VALID untuk dibersihkan petugas.
--    Data tidak pernah dihapus.
-- 3. Normalisasi data lama:
--      telepon → E.164 (+62…)  : pasien.no_hp, pasien.telepon_rumah, pasien_kontak.no_hp,
--                                nakes.no_hp, pengguna.no_hp, sdm_pegawai.no_hp, pemasok.telepon
--      RT/RW   → 3 digit (005) : pasien.rt/rw/rt_domisili/rw_domisili
--      kode pos (spasi dibuang), NPWP 15 digit → 16 digit ("0" + 15 digit, PMK 112/2022)
--    Aturan SQL di bawah identik dengan core/standar/telepon & alamat (diuji di
--    tests/standar.test.js). Nilai yang sudah standar tidak disentuh (idempoten).
-- =============================================================================

CREATE TABLE IF NOT EXISTS standar_data_cadangan (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tabel       VARCHAR(60)  NOT NULL,
  kolom       VARCHAR(60)  NOT NULL,
  baris_id    BIGINT UNSIGNED NOT NULL,
  nilai_lama  VARCHAR(255) NULL,
  nilai_baru  VARCHAR(255) NULL,
  status      ENUM('DINORMALISASI','TIDAK_VALID') NOT NULL,
  migrasi     VARCHAR(40)  NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_std_cadangan (tabel, kolom, baris_id),
  KEY idx_std_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Nilai asli sebelum normalisasi standar data (migrasi 260)';

ALTER TABLE pasien
  ADD COLUMN kewarganegaraan_kode CHAR(2) NULL COMMENT 'ISO 3166-1 alpha-2' AFTER kewarganegaraan,
  ADD COLUMN bahasa_kode VARCHAR(60) NULL COMMENT 'Tag BCP 47 dipisah koma, mis. id,jv' AFTER bahasa;

ALTER TABLE lab_parameter
  ADD COLUMN satuan_ucum VARCHAR(30) NULL COMMENT 'Kode satuan UCUM (unitsofmeasure.org)' AFTER satuan;

-- -----------------------------------------------------------------------------
-- Telepon → E.164
-- -----------------------------------------------------------------------------
CREATE TEMPORARY TABLE _std_tlp (
  tabel VARCHAR(60) NOT NULL, kolom VARCHAR(60) NOT NULL, id BIGINT UNSIGNED NOT NULL,
  lama VARCHAR(255) NULL, s VARCHAR(255) NULL, d VARCHAR(255) NULL, nsn VARCHAR(255) NULL, baru VARCHAR(20) NULL,
  KEY (tabel, kolom, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO _std_tlp (tabel, kolom, id, lama) SELECT 'pasien', 'no_hp', id, no_hp FROM pasien WHERE no_hp IS NOT NULL AND TRIM(no_hp) <> '';
INSERT INTO _std_tlp (tabel, kolom, id, lama) SELECT 'pasien', 'telepon_rumah', id, telepon_rumah FROM pasien WHERE telepon_rumah IS NOT NULL AND TRIM(telepon_rumah) <> '';
INSERT INTO _std_tlp (tabel, kolom, id, lama) SELECT 'pasien_kontak', 'no_hp', id, no_hp FROM pasien_kontak WHERE no_hp IS NOT NULL AND TRIM(no_hp) <> '';
INSERT INTO _std_tlp (tabel, kolom, id, lama) SELECT 'nakes', 'no_hp', id, no_hp FROM nakes WHERE no_hp IS NOT NULL AND TRIM(no_hp) <> '';
INSERT INTO _std_tlp (tabel, kolom, id, lama) SELECT 'pengguna', 'no_hp', id, no_hp FROM pengguna WHERE no_hp IS NOT NULL AND TRIM(no_hp) <> '';
INSERT INTO _std_tlp (tabel, kolom, id, lama) SELECT 'sdm_pegawai', 'no_hp', id, no_hp FROM sdm_pegawai WHERE no_hp IS NOT NULL AND TRIM(no_hp) <> '';
INSERT INTO _std_tlp (tabel, kolom, id, lama) SELECT 'pemasok', 'telepon', id, telepon FROM pemasok WHERE telepon IS NOT NULL AND TRIM(telepon) <> '';

-- Sama dengan cekTelepon(): buang ekstensi, spasi/tanda baca; "00" = "+".
UPDATE _std_tlp SET s = TRIM(REGEXP_REPLACE(lama, '(?i)\\b(ext|ekst|psw)\\b.*$', ''));
UPDATE _std_tlp SET d = REGEXP_REPLACE(s, '[^0-9]', '');
UPDATE _std_tlp
   SET nsn = CASE
     WHEN s REGEXP '[A-Za-z]' THEN NULL
     WHEN s LIKE '+62%' THEN SUBSTRING(d, 3)
     WHEN s LIKE '0062%' THEN SUBSTRING(d, 5)
     WHEN s LIKE '+%' OR s LIKE '00%' THEN NULL
     WHEN d LIKE '62%' AND CHAR_LENGTH(d) >= 10 THEN SUBSTRING(d, 3)
     WHEN d LIKE '0%' THEN SUBSTRING(d, 2)
     WHEN d LIKE '8%' THEN d
     ELSE NULL END;
UPDATE _std_tlp SET nsn = TRIM(LEADING '0' FROM nsn) WHERE nsn IS NOT NULL;
UPDATE _std_tlp SET baru = CONCAT('+62', nsn)
 WHERE nsn REGEXP '^8[1-9][0-9]{7,10}$' OR nsn REGEXP '^80[0-9]{7,9}$' OR nsn REGEXP '^[2-79][0-9]{6,10}$';
-- Nomor luar negeri (+kode negara selain 62).
UPDATE _std_tlp SET baru = CONCAT('+', IF(s LIKE '00%', SUBSTRING(d, 3), d))
 WHERE baru IS NULL AND s NOT REGEXP '[A-Za-z]' AND (s LIKE '+%' OR s LIKE '00%') AND s NOT LIKE '+62%' AND s NOT LIKE '0062%'
   AND IF(s LIKE '00%', SUBSTRING(d, 3), d) REGEXP '^[1-9][0-9]{7,14}$';

INSERT INTO standar_data_cadangan (tabel, kolom, baris_id, nilai_lama, nilai_baru, status, migrasi)
SELECT tabel, kolom, id, lama, baru, IF(baru IS NULL, 'TIDAK_VALID', 'DINORMALISASI'), '260_telepon'
  FROM _std_tlp WHERE baru IS NULL OR BINARY baru <> BINARY lama;

UPDATE pasien t JOIN _std_tlp w ON w.tabel = 'pasien' AND w.kolom = 'no_hp' AND w.id = t.id SET t.no_hp = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE pasien t JOIN _std_tlp w ON w.tabel = 'pasien' AND w.kolom = 'telepon_rumah' AND w.id = t.id SET t.telepon_rumah = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE pasien_kontak t JOIN _std_tlp w ON w.tabel = 'pasien_kontak' AND w.kolom = 'no_hp' AND w.id = t.id SET t.no_hp = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE nakes t JOIN _std_tlp w ON w.tabel = 'nakes' AND w.kolom = 'no_hp' AND w.id = t.id SET t.no_hp = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE pengguna t JOIN _std_tlp w ON w.tabel = 'pengguna' AND w.kolom = 'no_hp' AND w.id = t.id SET t.no_hp = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE sdm_pegawai t JOIN _std_tlp w ON w.tabel = 'sdm_pegawai' AND w.kolom = 'no_hp' AND w.id = t.id SET t.no_hp = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE pemasok t JOIN _std_tlp w ON w.tabel = 'pemasok' AND w.kolom = 'telepon' AND w.id = t.id SET t.telepon = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;

DROP TEMPORARY TABLE _std_tlp;

-- -----------------------------------------------------------------------------
-- RT/RW → 3 digit, kode pos → 5 digit tanpa spasi (sama dengan normalRtRw / normalKodePos)
-- -----------------------------------------------------------------------------
CREATE TEMPORARY TABLE _std_alamat (
  kolom VARCHAR(60) NOT NULL, id BIGINT UNSIGNED NOT NULL, lama VARCHAR(255) NULL, baru VARCHAR(10) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO _std_alamat (kolom, id, lama) SELECT 'rt', id, rt FROM pasien WHERE rt IS NOT NULL AND rt <> '';
INSERT INTO _std_alamat (kolom, id, lama) SELECT 'rw', id, rw FROM pasien WHERE rw IS NOT NULL AND rw <> '';
INSERT INTO _std_alamat (kolom, id, lama) SELECT 'rt_domisili', id, rt_domisili FROM pasien WHERE rt_domisili IS NOT NULL AND rt_domisili <> '';
INSERT INTO _std_alamat (kolom, id, lama) SELECT 'rw_domisili', id, rw_domisili FROM pasien WHERE rw_domisili IS NOT NULL AND rw_domisili <> '';
UPDATE _std_alamat
   SET baru = LPAD(CAST(REGEXP_REPLACE(TRIM(lama), '^(?i)(rt|rw)\\.?\\s*', '') AS UNSIGNED), 3, '0')
 WHERE REGEXP_REPLACE(TRIM(lama), '^(?i)(rt|rw)\\.?\\s*', '') REGEXP '^[0-9]{1,4}$'
   AND CAST(REGEXP_REPLACE(TRIM(lama), '^(?i)(rt|rw)\\.?\\s*', '') AS UNSIGNED) <= 999;

INSERT INTO _std_alamat (kolom, id, lama) SELECT 'kode_pos', id, kode_pos FROM pasien WHERE kode_pos IS NOT NULL AND kode_pos <> '';
INSERT INTO _std_alamat (kolom, id, lama) SELECT 'kode_pos_domisili', id, kode_pos_domisili FROM pasien WHERE kode_pos_domisili IS NOT NULL AND kode_pos_domisili <> '';
UPDATE _std_alamat SET baru = REGEXP_REPLACE(lama, '\\s', '')
 WHERE kolom IN ('kode_pos', 'kode_pos_domisili') AND REGEXP_REPLACE(lama, '\\s', '') REGEXP '^[1-9][0-9]{4}$';

INSERT INTO standar_data_cadangan (tabel, kolom, baris_id, nilai_lama, nilai_baru, status, migrasi)
SELECT 'pasien', kolom, id, lama, baru, IF(baru IS NULL, 'TIDAK_VALID', 'DINORMALISASI'), '260_alamat'
  FROM _std_alamat WHERE baru IS NULL OR BINARY baru <> BINARY lama;

UPDATE pasien t JOIN _std_alamat w ON w.kolom = 'rt' AND w.id = t.id SET t.rt = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE pasien t JOIN _std_alamat w ON w.kolom = 'rw' AND w.id = t.id SET t.rw = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE pasien t JOIN _std_alamat w ON w.kolom = 'rt_domisili' AND w.id = t.id SET t.rt_domisili = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE pasien t JOIN _std_alamat w ON w.kolom = 'rw_domisili' AND w.id = t.id SET t.rw_domisili = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE pasien t JOIN _std_alamat w ON w.kolom = 'kode_pos' AND w.id = t.id SET t.kode_pos = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;
UPDATE pasien t JOIN _std_alamat w ON w.kolom = 'kode_pos_domisili' AND w.id = t.id SET t.kode_pos_domisili = w.baru WHERE w.baru IS NOT NULL AND BINARY w.baru <> BINARY w.lama;

DROP TEMPORARY TABLE _std_alamat;

-- -----------------------------------------------------------------------------
-- NPWP 15 digit (format lama 99.999.999.9-999.999) → 16 digit "0" + 15 digit
-- (PMK 112/PMK.03/2022 jo. PMK 136/2023). NPWP yang sudah 16 digit tidak diubah.
-- -----------------------------------------------------------------------------
INSERT INTO standar_data_cadangan (tabel, kolom, baris_id, nilai_lama, nilai_baru, status, migrasi)
SELECT 'pemasok', 'npwp', id, npwp, CONCAT('0', REGEXP_REPLACE(npwp, '[^0-9]', '')), 'DINORMALISASI', '260_npwp'
  FROM pemasok WHERE npwp IS NOT NULL AND CHAR_LENGTH(REGEXP_REPLACE(npwp, '[^0-9]', '')) = 15 AND npwp NOT REGEXP '[A-Za-z]';
UPDATE pemasok SET npwp = CONCAT('0', REGEXP_REPLACE(npwp, '[^0-9]', ''))
 WHERE npwp IS NOT NULL AND CHAR_LENGTH(REGEXP_REPLACE(npwp, '[^0-9]', '')) = 15 AND npwp NOT REGEXP '[A-Za-z]';
INSERT INTO standar_data_cadangan (tabel, kolom, baris_id, nilai_lama, nilai_baru, status, migrasi)
SELECT 'sdm_pegawai', 'npwp', id, npwp, CONCAT('0', REGEXP_REPLACE(npwp, '[^0-9]', '')), 'DINORMALISASI', '260_npwp'
  FROM sdm_pegawai WHERE npwp IS NOT NULL AND CHAR_LENGTH(REGEXP_REPLACE(npwp, '[^0-9]', '')) = 15 AND npwp NOT REGEXP '[A-Za-z]';
UPDATE sdm_pegawai SET npwp = CONCAT('0', REGEXP_REPLACE(npwp, '[^0-9]', ''))
 WHERE npwp IS NOT NULL AND CHAR_LENGTH(REGEXP_REPLACE(npwp, '[^0-9]', '')) = 15 AND npwp NOT REGEXP '[A-Za-z]';
-- NPWP 16 digit yang ditulis dengan pemisah → hanya angka.
INSERT INTO standar_data_cadangan (tabel, kolom, baris_id, nilai_lama, nilai_baru, status, migrasi)
SELECT 'pemasok', 'npwp', id, npwp, REGEXP_REPLACE(npwp, '[^0-9]', ''), 'DINORMALISASI', '260_npwp'
  FROM pemasok WHERE npwp REGEXP '[^0-9]' AND npwp NOT REGEXP '[A-Za-z]' AND CHAR_LENGTH(REGEXP_REPLACE(npwp, '[^0-9]', '')) = 16;
UPDATE pemasok SET npwp = REGEXP_REPLACE(npwp, '[^0-9]', '')
 WHERE npwp REGEXP '[^0-9]' AND npwp NOT REGEXP '[A-Za-z]' AND CHAR_LENGTH(REGEXP_REPLACE(npwp, '[^0-9]', '')) = 16;
INSERT INTO standar_data_cadangan (tabel, kolom, baris_id, nilai_lama, nilai_baru, status, migrasi)
SELECT 'sdm_pegawai', 'npwp', id, npwp, REGEXP_REPLACE(npwp, '[^0-9]', ''), 'DINORMALISASI', '260_npwp'
  FROM sdm_pegawai WHERE npwp REGEXP '[^0-9]' AND npwp NOT REGEXP '[A-Za-z]' AND CHAR_LENGTH(REGEXP_REPLACE(npwp, '[^0-9]', '')) = 16;
UPDATE sdm_pegawai SET npwp = REGEXP_REPLACE(npwp, '[^0-9]', '')
 WHERE npwp REGEXP '[^0-9]' AND npwp NOT REGEXP '[A-Za-z]' AND CHAR_LENGTH(REGEXP_REPLACE(npwp, '[^0-9]', '')) = 16;
