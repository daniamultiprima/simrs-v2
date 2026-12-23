-- =============================================================================
-- 650 — ALERGI TERSTRUKTUR (P1-09)
--
-- Dasar:
--  * SATUSEHAT AllergyIntolerance (category* & code* wajib; identifier
--    http://sys-ids.kemkes.go.id/allergy/{org}). Kode zat per kategori (dok. "Resource &
--    Terminologi → AllergyIntolerance", dicek 2026-11):
--      obat & vaksin (medication, biologic) → KFA (BZA 91…, POV 92…, POA 93…)
--      golongan obat                        → WHO ATC level 3/4
--      makanan, lingkungan                  → SNOMED CT (substance) — termasuk "No known allergy"
--  * HL7 FHIR R4 AllergyIntolerance: clinicalStatus (active|inactive|resolved), verificationStatus
--    (unconfirmed|confirmed|refuted|entered-in-error), type (allergy|intolerance), criticality
--    (low|high|unable-to-assess), reaction.severity (mild|moderate|severe).
--  * SKP 3 / KMK 1423/2022 (riwayat alergi pada RME).
--
--   alergen_ref            referensi zat/golongan alergen berkode + kelas reaksi silang
--   alergi_reaksi_silang   pasangan kelas yang berpotensi reaksi silang (CDSS)
--   pasien_alergi          satu baris per alergen per pasien (tidak dihapus: SALAH_INPUT/DISANGKAL)
--   pasien_alergi_kajian   status pengkajian: "Tidak ada alergi diketahui" (NKA) per pasien
--
-- `pasien.alergi` (VARCHAR 255) DIPERTAHANKAN sebagai RINGKASAN TURUNAN (dihitung ulang setiap
-- perubahan oleh modules/alergi/alergi.service.js#perbaruiRingkasan) agar layar & cetakan lama
-- tetap berfungsi. Teks lama dimigrasikan menjadi baris "BELUM_TERKONFIRMASI / belum berkode"
-- (sumber MIGRASI) — tidak ada data yang hilang (teks asli disalin ke kolom `catatan`).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS alergen_ref (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kategori      ENUM('OBAT','MAKANAN','LINGKUNGAN','BIOLOGIS') NOT NULL,
  sistem        ENUM('KFA','ATC','SNOMED','KEMKES') NOT NULL COMMENT 'KFA / WHO ATC (golongan obat) / SNOMED CT / Kode Istilah Klinik Kemkes',
  kode          VARCHAR(30)  NOT NULL,
  display       VARCHAR(255) NOT NULL COMMENT 'Display resmi sistem kode (dikirim ke SATUSEHAT)',
  nama          VARCHAR(150) NOT NULL COMMENT 'Label Bahasa Indonesia',
  sinonim       VARCHAR(500) NULL COMMENT 'Kata kunci pencarian & pencocokan teks lama, dipisah koma',
  kelas_silang  VARCHAR(40)  NULL COMMENT 'Kelas reaksi silang (PENISILIN, SEFALOSPORIN, NSAID, ...) untuk CDSS',
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_alergen_kode (sistem, kode),
  KEY idx_alergen_kategori (kategori, aktif)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS alergi_reaksi_silang (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kelas_a     VARCHAR(40)  NOT NULL COMMENT 'Urut alfabet: kelas_a < kelas_b',
  kelas_b     VARCHAR(40)  NOT NULL,
  level       ENUM('INFO','PERINGATAN','MAYOR') NOT NULL DEFAULT 'PERINGATAN',
  keterangan  VARCHAR(255) NOT NULL,
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  UNIQUE KEY uq_reaksi_silang (kelas_a, kelas_b)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pasien_alergi (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id           BIGINT UNSIGNED NOT NULL,
  kategori            ENUM('OBAT','MAKANAN','LINGKUNGAN','BIOLOGIS') NOT NULL COMMENT 'FHIR category: medication/food/environment/biologic',
  jenis               ENUM('ALERGI','INTOLERANSI') NOT NULL DEFAULT 'ALERGI' COMMENT 'FHIR type: allergy/intolerance',
  nama_zat            VARCHAR(150) NOT NULL COMMENT 'Zat/alergen sebagaimana dicatat',
  alergen_id          BIGINT UNSIGNED NULL,
  barang_id           BIGINT UNSIGNED NULL COMMENT 'Obat formularium terkait (bila alergi obat tertentu)',
  kode_sistem         ENUM('KFA','ATC','SNOMED','KEMKES') NULL COMMENT 'NULL = belum berkode',
  kode                VARCHAR(30)  NULL,
  kode_display        VARCHAR(255) NULL,
  kelas_silang        VARCHAR(40)  NULL COMMENT 'Kelas reaksi silang (turunan alergen/ATC obat)',
  reaksi              VARCHAR(255) NULL COMMENT 'Manifestasi/reaksi (teks)',
  manifestasi_kode    VARCHAR(20)  NULL COMMENT 'SNOMED CT manifestasi (mis. 126485001 Urticaria)',
  manifestasi_display VARCHAR(255) NULL,
  keparahan           ENUM('RINGAN','SEDANG','BERAT') NULL COMMENT 'reaction.severity mild/moderate/severe',
  kritikalitas        ENUM('RENDAH','TINGGI','TIDAK_DAPAT_DINILAI') NULL COMMENT 'criticality low/high/unable-to-assess',
  status_klinis       ENUM('AKTIF','TIDAK_AKTIF','SEMBUH') NOT NULL DEFAULT 'AKTIF',
  status_verifikasi   ENUM('BELUM_TERKONFIRMASI','TERKONFIRMASI','DISANGKAL','SALAH_INPUT') NOT NULL DEFAULT 'BELUM_TERKONFIRMASI',
  onset_tanggal       DATE         NULL,
  onset_teks          VARCHAR(60)  NULL COMMENT 'mis. "masa kanak-kanak", "2019"',
  sumber              ENUM('PASIEN','KELUARGA','RUJUKAN','REKAM_MEDIS','PETUGAS','MESO','MIGRASI','IMPOR') NOT NULL DEFAULT 'PASIEN',
  catatan             VARCHAR(500) NULL,
  kunjungan_id        BIGINT UNSIGNED NULL COMMENT 'Kunjungan saat dicatat (encounter SATUSEHAT)',
  dicatat_oleh        BIGINT UNSIGNED NULL COMMENT 'pengguna',
  diverifikasi_oleh   BIGINT UNSIGNED NULL COMMENT 'pengguna',
  diverifikasi_at     DATETIME     NULL,
  alasan_ubah_status  VARCHAR(255) NULL COMMENT 'Wajib saat DISANGKAL / SALAH_INPUT / tidak aktif',
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_palergi_pasien (pasien_id, status_klinis, status_verifikasi),
  KEY idx_palergi_kode (kode_sistem, kode),
  CONSTRAINT fk_palergi_pasien  FOREIGN KEY (pasien_id)  REFERENCES pasien(id),
  CONSTRAINT fk_palergi_alergen FOREIGN KEY (alergen_id) REFERENCES alergen_ref(id),
  CONSTRAINT fk_palergi_barang  FOREIGN KEY (barang_id)  REFERENCES barang(id),
  CONSTRAINT chk_palergi_kode CHECK ((kode_sistem IS NULL AND kode IS NULL) OR (kode_sistem IS NOT NULL AND kode IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pasien_alergi_kajian (
  pasien_id   BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  status      ENUM('TIDAK_ADA') NOT NULL DEFAULT 'TIDAK_ADA' COMMENT 'Pasien/keluarga menyatakan tidak ada alergi (NKA, SNOMED 716186003)',
  sumber      ENUM('PASIEN','KELUARGA','RUJUKAN','REKAM_MEDIS','PETUGAS','MIGRASI','IMPOR') NOT NULL DEFAULT 'PASIEN',
  dikaji_oleh BIGINT UNSIGNED NULL,
  dikaji_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_palergi_kajian_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- Referensi alergen awal. Golongan obat memakai WHO ATC (whocc.no, level 3/4), makanan &
-- lingkungan memakai SNOMED CT (substance, Global Patient Set). Daftar lengkap ada di
-- "Lampiran Terminologi Alergi (AllergyIntolerance)" SATUSEHAT — lengkapi lewat menu
-- Keselamatan Obat → Alergen. Obat spesifik dikodekan dengan KFA obat di master barang.
-- -----------------------------------------------------------------------------
INSERT IGNORE INTO alergen_ref (kategori, sistem, kode, display, nama, sinonim, kelas_silang) VALUES
  ('OBAT', 'ATC', 'J01C',  'BETA-LACTAM ANTIBACTERIALS, PENICILLINS', 'Golongan penisilin', 'penisilin,penicillin,amoksisilin,amoxicillin,ampisilin,ampicillin,amoxsan', 'PENISILIN'),
  ('OBAT', 'ATC', 'J01D',  'OTHER BETA-LACTAM ANTIBACTERIALS', 'Beta-laktam lain (sefalosporin, karbapenem, monobaktam)', 'sefalosporin,cephalosporin,cef,sefa', NULL),
  ('OBAT', 'ATC', 'J01DH', 'Carbapenems', 'Golongan karbapenem', 'karbapenem,carbapenem,meropenem,imipenem', 'KARBAPENEM'),
  ('OBAT', 'ATC', 'J01E',  'SULFONAMIDES AND TRIMETHOPRIM', 'Golongan sulfonamida & trimetoprim', 'sulfa,sulfonamida,kotrimoksazol,cotrimoxazole,bactrim', 'SULFONAMIDA'),
  ('OBAT', 'ATC', 'J01F',  'MACROLIDES, LINCOSAMIDES AND STREPTOGRAMINS', 'Makrolida, linkosamida & streptogramin', 'makrolida,macrolide,eritromisin,azitromisin,klaritromisin', 'MAKROLIDA'),
  ('OBAT', 'ATC', 'J01M',  'QUINOLONE ANTIBACTERIALS', 'Golongan kuinolon', 'kuinolon,quinolone,ciprofloxacin,levofloxacin,siprofloksasin', 'KUINOLON'),
  ('OBAT', 'ATC', 'J01G',  'AMINOGLYCOSIDE ANTIBACTERIALS', 'Golongan aminoglikosida', 'aminoglikosida,gentamisin,gentamicin,amikasin', 'AMINOGLIKOSIDA'),
  ('OBAT', 'ATC', 'J01A',  'TETRACYCLINES', 'Golongan tetrasiklin', 'tetrasiklin,doksisiklin,doxycycline', 'TETRASIKLIN'),
  ('OBAT', 'ATC', 'M01A',  'ANTIINFLAMMATORY AND ANTIRHEUMATIC PRODUCTS, NON-STEROIDS', 'Golongan OAINS / NSAID', 'nsaid,oains,ibuprofen,asam mefenamat,diklofenak,natrium diklofenak,ketorolak,meloksikam,piroksikam', 'NSAID'),
  ('OBAT', 'ATC', 'N02BA', 'Salicylic acid and derivatives', 'Salisilat (asetosal/aspirin)', 'aspirin,asetosal,asam asetilsalisilat', 'NSAID'),
  ('OBAT', 'ATC', 'N02A',  'OPIOIDS', 'Golongan opioid', 'opioid,morfin,morphine,kodein,codeine,tramadol,petidin,fentanil', 'OPIOID'),
  ('OBAT', 'ATC', 'V08A',  'X-RAY CONTRAST MEDIA, IODINATED', 'Media kontras beriodium', 'kontras,iodium,iodine,contrast', 'KONTRAS_IODIUM'),
  ('OBAT', 'ATC', 'N03AF', 'Carboxamide derivatives', 'Antikonvulsan karboksamida (karbamazepin)', 'karbamazepin,carbamazepine,okskarbazepin', 'ANTIKONVULSAN_AROMATIK'),
  ('OBAT', 'ATC', 'N03AB', 'Hydantoin derivatives', 'Antikonvulsan hidantoin (fenitoin)', 'fenitoin,phenytoin', 'ANTIKONVULSAN_AROMATIK'),
  ('OBAT', 'ATC', 'N03AA', 'Barbiturates and derivatives', 'Barbiturat (fenobarbital)', 'fenobarbital,phenobarbital', 'ANTIKONVULSAN_AROMATIK'),
  ('OBAT', 'ATC', 'M04AA', 'Preparations inhibiting uric acid production', 'Penghambat produksi asam urat (alopurinol)', 'alopurinol,allopurinol', NULL),
  ('MAKANAN', 'SNOMED', '89811004',  'Gluten (substance)', 'Gluten', 'gluten,gandum,terigu', NULL),
  ('MAKANAN', 'SNOMED', '102263004', 'Eggs (edible) (substance)', 'Telur', 'telur,egg,kuning telur', NULL),
  ('MAKANAN', 'SNOMED', '3718001',   'Cow''s milk (substance)', 'Susu sapi', 'susu,susu sapi,milk', NULL),
  ('MAKANAN', 'SNOMED', '762952008', 'Peanut (substance)', 'Kacang tanah', 'kacang,kacang tanah,peanut', NULL),
  ('MAKANAN', 'SNOMED', '44027008',  'Seafood (substance)', 'Makanan laut (seafood)', 'seafood,makanan laut,udang,kepiting,cumi,kerang,ikan laut', NULL),
  ('LINGKUNGAN', 'SNOMED', '256259004', 'Pollen (substance)', 'Serbuk sari', 'serbuk sari,pollen', NULL),
  ('LINGKUNGAN', 'SNOMED', '111088007', 'Latex (substance)', 'Lateks', 'lateks,latex,sarung tangan karet', NULL),
  ('LINGKUNGAN', 'SNOMED', '288328004', 'Bee venom (substance)', 'Bisa/sengatan lebah', 'lebah,sengatan lebah,tawon', NULL);

-- Pasangan reaksi silang (kelas_a < kelas_b, urut alfabet). Ditinjau KFT/Komite Farmasi & Terapi.
INSERT IGNORE INTO alergi_reaksi_silang (kelas_a, kelas_b, level, keterangan) VALUES
  ('PENISILIN', 'SEFALOSPORIN', 'PERINGATAN', 'Reaksi silang penisilin–sefalosporin ±1–2% (lebih tinggi bila rantai samping R1 serupa, mis. amoksisilin–sefadroksil); hindari bila riwayat anafilaksis'),
  ('KARBAPENEM', 'PENISILIN', 'PERINGATAN', 'Reaksi silang penisilin–karbapenem < 1%; boleh dengan pemantauan bila reaksi bukan tipe cepat berat'),
  ('KARBAPENEM', 'SEFALOSPORIN', 'INFO', 'Reaksi silang sefalosporin–karbapenem jarang (< 1%)');

-- -----------------------------------------------------------------------------
-- Migrasi teks bebas `pasien.alergi` → baris BELUM_TERKONFIRMASI tanpa kode.
-- Teks dipecah pada , ; / | & "dan"/"and"; kategori ditebak dari kata kunci (sama dengan
-- satusehat/bundle.builder.js#kategoriAlergi). Teks "tidak ada/-/disangkal" → kajian NKA.
-- -----------------------------------------------------------------------------
INSERT INTO pasien_alergi_kajian (pasien_id, status, sumber, dikaji_at)
SELECT p.id, 'TIDAK_ADA', 'MIGRASI', NOW()
  FROM pasien p
 WHERE p.alergi IS NOT NULL
   AND LOWER(TRIM(p.alergi)) REGEXP '^(tidak ada( alergi)?|tidak|tdk ada|tak ada|-+|disangkal|negatif|nihil|none|nka|tidak diketahui alergi)$'
   AND NOT EXISTS (SELECT 1 FROM pasien_alergi_kajian x WHERE x.pasien_id = p.id);

INSERT INTO pasien_alergi (pasien_id, kategori, nama_zat, status_klinis, status_verifikasi, sumber, catatan)
SELECT s.pasien_id,
       CASE
         WHEN s.zat REGEXP 'udang|kepiting|seafood|ikan|telur|susu|kacang|gandum|makan|cumi|kerang|ayam|daging|buah|cokelat|coklat|gluten' THEN 'MAKANAN'
         WHEN s.zat REGEXP 'debu|dingin|serbuk|tungau|bulu|asap|cuaca|lateks|latex|gigitan|sengatan|plester|lebah' THEN 'LINGKUNGAN'
         WHEN s.zat REGEXP 'darah|vaksin|serum' THEN 'BIOLOGIS'
         ELSE 'OBAT'
       END,
       LEFT(s.zat, 150), 'AKTIF', 'BELUM_TERKONFIRMASI', 'MIGRASI',
       LEFT(CONCAT('Migrasi teks alergi lama: ', s.asal), 500)
  FROM (
    SELECT DISTINCT p.id AS pasien_id, p.alergi AS asal, TRIM(j.zat) AS zat
      FROM pasien p,
           JSON_TABLE(
             CONCAT('["',
               REGEXP_REPLACE(
                 REPLACE(REPLACE(REGEXP_REPLACE(p.alergi, '[[:cntrl:]]+', ','), '\\', '\\\\'), '"', '\\"'),
                 '[,;/|&]+|[[:space:]]+(dan|and)[[:space:]]+', '","'),
             '"]'),
             '$[*]' COLUMNS (zat VARCHAR(255) PATH '$')
           ) j
     WHERE p.alergi IS NOT NULL AND TRIM(p.alergi) <> ''
       AND NOT LOWER(TRIM(p.alergi)) REGEXP '^(tidak ada( alergi)?|tidak|tdk ada|tak ada|-+|disangkal|negatif|nihil|none|nka|tidak diketahui alergi)$'
       AND NOT EXISTS (SELECT 1 FROM pasien_alergi x WHERE x.pasien_id = p.id)
  ) s
 WHERE CHAR_LENGTH(s.zat) >= 2
   AND NOT LOWER(s.zat) REGEXP '^(tidak ada|tidak|-+|disangkal|negatif|nihil|none)$';

-- Kelas reaksi silang otomatis dari pencocokan sinonim alergen golongan ATC (konservatif: nama persis).
UPDATE pasien_alergi pa
  JOIN alergen_ref ar ON ar.sistem = 'ATC' AND ar.kelas_silang IS NOT NULL
   AND FIND_IN_SET(LOWER(pa.nama_zat), REPLACE(LOWER(ar.sinonim), ', ', ',')) > 0
   SET pa.kelas_silang = ar.kelas_silang
 WHERE pa.sumber = 'MIGRASI' AND pa.kelas_silang IS NULL;
