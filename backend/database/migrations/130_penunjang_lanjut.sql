-- =============================================================================
--  130 — PENUNJANG LANJUT: Patologi Anatomi, Mikrobiologi, Endoskopi,
--        Hemodialisa, MCU, Paket Layanan, LIS (alat lab) & PACS
-- =============================================================================
--  Keputusan desain:
--   * Unit baru memakai jenis unit sendiri ('PA','MIKRO','ENDOSKOPI','HD','MCU')
--     agar worklist & izin bisa dipisah per instalasi.
--   * Kategori layanan baru: 'PA','MIKRO','ENDOSKOPI','HEMODIALISA','MCU'.
--   * Sumber tagihan TIDAK ditambah (agar pemetaan akun akuntansi tetap berlaku):
--       PA & MIKRO → 'LAB', ENDOSKOPI & HEMODIALISA → 'TINDAKAN',
--       paket bertarif tunggal → 'TINDAKAN'.
--   * Enum diperluas secara DINAMIS (nilai lama dipertahankan, termasuk nilai yang
--     ditambahkan modul lain), memakai prepared statement di bawah.
-- =============================================================================

-- ---- Perluas enum tanpa menghapus nilai yang sudah ada -----------------------
-- unit.jenis
SET @ct := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'unit' AND COLUMN_NAME = 'jenis');
SET @ct := IF(INSTR(@ct, "'PA'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'PA')"), @ct);
SET @ct := IF(INSTR(@ct, "'MIKRO'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'MIKRO')"), @ct);
SET @ct := IF(INSTR(@ct, "'ENDOSKOPI'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'ENDOSKOPI')"), @ct);
SET @ct := IF(INSTR(@ct, "'HD'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'HD')"), @ct);
SET @ct := IF(INSTR(@ct, "'MCU'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'MCU')"), @ct);
SET @sql := CONCAT('ALTER TABLE unit MODIFY jenis ', @ct, ' NOT NULL');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- layanan.kategori
SET @ct := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'layanan' AND COLUMN_NAME = 'kategori');
SET @ct := IF(INSTR(@ct, "'PA'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'PA')"), @ct);
SET @ct := IF(INSTR(@ct, "'MIKRO'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'MIKRO')"), @ct);
SET @ct := IF(INSTR(@ct, "'ENDOSKOPI'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'ENDOSKOPI')"), @ct);
SET @ct := IF(INSTR(@ct, "'HEMODIALISA'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'HEMODIALISA')"), @ct);
SET @ct := IF(INSTR(@ct, "'MCU'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'MCU')"), @ct);
SET @sql := CONCAT('ALTER TABLE layanan MODIFY kategori ', @ct, ' NOT NULL');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- order_penunjang.jenis
SET @ct := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_penunjang' AND COLUMN_NAME = 'jenis');
SET @ct := IF(INSTR(@ct, "'PA'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'PA')"), @ct);
SET @ct := IF(INSTR(@ct, "'MIKRO'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'MIKRO')"), @ct);
SET @ct := IF(INSTR(@ct, "'ENDOSKOPI'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'ENDOSKOPI')"), @ct);
SET @sql := CONCAT('ALTER TABLE order_penunjang MODIFY jenis ', @ct, ' NOT NULL');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- =============================================================================
-- PAKET LAYANAN (bundle)
-- =============================================================================
CREATE TABLE IF NOT EXISTS paket_layanan (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(30)  NOT NULL UNIQUE,
  nama         VARCHAR(150) NOT NULL,
  jenis        ENUM('UMUM','MCU') NOT NULL DEFAULT 'UMUM',
  mode_tagih   ENUM('PER_ITEM','PAKET') NOT NULL DEFAULT 'PER_ITEM' COMMENT 'PER_ITEM = tiap layanan ditagih; PAKET = satu baris harga paket',
  harga_paket  DECIMAL(14,2) NULL COMMENT 'Wajib bila mode PAKET',
  deskripsi    VARCHAR(500) NULL,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at   DATETIME     NULL,
  CONSTRAINT chk_paket_harga CHECK (harga_paket IS NULL OR harga_paket >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS paket_layanan_item (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  paket_id    BIGINT UNSIGNED NOT NULL,
  layanan_id  BIGINT UNSIGNED NOT NULL,
  qty         DECIMAL(8,2)  NOT NULL DEFAULT 1,
  urutan      INT           NOT NULL DEFAULT 0,
  UNIQUE KEY uq_paket_item (paket_id, layanan_id),
  CONSTRAINT fk_pli_paket   FOREIGN KEY (paket_id)   REFERENCES paket_layanan(id) ON DELETE CASCADE,
  CONSTRAINT fk_pli_layanan FOREIGN KEY (layanan_id) REFERENCES layanan(id),
  CONSTRAINT chk_pli_qty CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Setiap kali paket diterapkan ke sebuah kunjungan.
CREATE TABLE IF NOT EXISTS paket_penerapan (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  paket_id      BIGINT UNSIGNED NOT NULL,
  kunjungan_id  BIGINT UNSIGNED NOT NULL,
  mode_tagih    ENUM('PER_ITEM','PAKET') NOT NULL,
  harga         DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Harga baris paket (mode PAKET)',
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  batal_at      DATETIME     NULL,
  alasan_batal  VARCHAR(255) NULL,
  KEY idx_pp_kunjungan (kunjungan_id),
  CONSTRAINT fk_pp_paket     FOREIGN KEY (paket_id)     REFERENCES paket_layanan(id),
  CONSTRAINT fk_pp_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE order_penunjang
  ADD COLUMN paket_penerapan_id BIGINT UNSIGNED NULL COMMENT 'Order dibuat dari paket' AFTER catatan;
ALTER TABLE order_penunjang_item
  ADD COLUMN ditagih TINYINT(1) NOT NULL DEFAULT 1 COMMENT '0 = sudah termasuk harga paket (tidak ditagih per item)' AFTER tarif;
ALTER TABLE tindakan
  ADD COLUMN paket_penerapan_id BIGINT UNSIGNED NULL COMMENT 'Tindakan bagian dari paket' AFTER catatan;

-- =============================================================================
-- PATOLOGI ANATOMI
-- =============================================================================
CREATE TABLE IF NOT EXISTS hasil_pa (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_item_id    BIGINT UNSIGNED NOT NULL UNIQUE,
  no_sediaan       VARCHAR(40)  NULL COMMENT 'Nomor sediaan / blok parafin',
  jenis_spesimen   VARCHAR(80)  NULL COMMENT 'Biopsi, eksisi, sitologi, FNAB, pap smear, ...',
  lokasi_jaringan  VARCHAR(150) NULL,
  fiksasi          VARCHAR(80)  NULL,
  makroskopis      MEDIUMTEXT   NULL COMMENT 'HTML (disanitasi)',
  mikroskopis      MEDIUMTEXT   NULL COMMENT 'HTML (disanitasi)',
  kesimpulan       TEXT         NULL COMMENT 'Diagnosis histopatologi',
  icdo_morfologi   VARCHAR(20)  NULL COMMENT 'Kode ICD-O morfologi (opsional), mis. 8140/3',
  icdo_topografi   VARCHAR(20)  NULL COMMENT 'Kode ICD-O topografi (opsional), mis. C18.7',
  catatan          VARCHAR(500) NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_hpa_item FOREIGN KEY (order_item_id) REFERENCES order_penunjang_item(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- MIKROBIOLOGI (kultur & uji sensitivitas antibiotik)
-- =============================================================================
CREATE TABLE IF NOT EXISTS antibiotik (
  id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode      VARCHAR(20)  NOT NULL UNIQUE,
  nama      VARCHAR(100) NOT NULL,
  golongan  VARCHAR(60)  NULL,
  urutan    INT          NOT NULL DEFAULT 0,
  aktif     TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hasil_mikro (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_item_id    BIGINT UNSIGNED NOT NULL UNIQUE,
  spesimen         VARCHAR(80)  NULL COMMENT 'Darah, urin, sputum, pus, cairan otak, ...',
  waktu_tanam      DATETIME     NULL,
  pewarnaan_gram   TEXT         NULL,
  hasil_kultur     ENUM('TUMBUH','TIDAK_TUMBUH','KONTAMINASI') NULL,
  kesimpulan       TEXT         NULL,
  catatan          VARCHAR(500) NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_hmik_item FOREIGN KEY (order_item_id) REFERENCES order_penunjang_item(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mikro_isolat (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  hasil_mikro_id  BIGINT UNSIGNED NOT NULL,
  organisme       VARCHAR(150) NOT NULL COMMENT 'mis. Escherichia coli',
  jumlah_koloni   VARCHAR(60)  NULL COMMENT 'mis. >10^5 CFU/mL',
  is_esbl         TINYINT(1)   NOT NULL DEFAULT 0,
  is_mdro         TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Multidrug-resistant organism (dilaporkan ke PPI)',
  urutan          INT          NOT NULL DEFAULT 0,
  KEY idx_isolat_org (organisme),
  CONSTRAINT fk_isolat_hasil FOREIGN KEY (hasil_mikro_id) REFERENCES hasil_mikro(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mikro_sensitivitas (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  isolat_id      BIGINT UNSIGNED NOT NULL,
  antibiotik_id  BIGINT UNSIGNED NOT NULL,
  interpretasi   ENUM('S','I','R') NOT NULL COMMENT 'Sensitif / Intermediet / Resisten',
  mic            VARCHAR(20)  NULL COMMENT 'Minimum inhibitory concentration (µg/mL), opsional',
  UNIQUE KEY uq_sens (isolat_id, antibiotik_id),
  CONSTRAINT fk_sens_isolat FOREIGN KEY (isolat_id)     REFERENCES mikro_isolat(id) ON DELETE CASCADE,
  CONSTRAINT fk_sens_ab     FOREIGN KEY (antibiotik_id) REFERENCES antibiotik(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- ENDOSKOPI
-- =============================================================================
CREATE TABLE IF NOT EXISTS hasil_endoskopi (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_item_id    BIGINT UNSIGNED NOT NULL UNIQUE,
  prosedur         VARCHAR(150) NULL,
  indikasi         VARCHAR(500) NULL,
  sedasi           VARCHAR(150) NULL,
  temuan           JSON         NULL COMMENT '[{ lokasi, temuan }]',
  kesimpulan       TEXT         NULL,
  saran            TEXT         NULL,
  biopsi_order_id  BIGINT UNSIGNED NULL COMMENT 'Order PA hasil biopsi',
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_hend_item   FOREIGN KEY (order_item_id)   REFERENCES order_penunjang_item(id) ON DELETE CASCADE,
  CONSTRAINT fk_hend_biopsi FOREIGN KEY (biopsi_order_id) REFERENCES order_penunjang(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- HEMODIALISA
-- =============================================================================
CREATE TABLE IF NOT EXISTS hd_mesin (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  unit_id     BIGINT UNSIGNED NOT NULL,
  kode        VARCHAR(20)  NOT NULL UNIQUE,
  nama        VARCHAR(80)  NOT NULL,
  merk        VARCHAR(80)  NULL,
  no_seri     VARCHAR(60)  NULL,
  status      ENUM('SIAP','DIPAKAI','PERAWATAN','RUSAK') NOT NULL DEFAULT 'SIAP',
  khusus      VARCHAR(40)  NULL COMMENT 'mis. Hepatitis B / Hepatitis C (mesin terpisah)',
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_hdm_unit FOREIGN KEY (unit_id) REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hd_jadwal (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id   BIGINT UNSIGNED NOT NULL,
  mesin_id    BIGINT UNSIGNED NOT NULL,
  hari        TINYINT      NOT NULL COMMENT '1=Senin … 7=Minggu',
  shift       ENUM('PAGI','SIANG','SORE','MALAM') NOT NULL,
  catatan     VARCHAR(255) NULL,
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_hdj_pasien (pasien_id),
  KEY idx_hdj_slot (mesin_id, hari, shift, aktif),
  CONSTRAINT fk_hdj_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_hdj_mesin  FOREIGN KEY (mesin_id)  REFERENCES hd_mesin(id),
  CONSTRAINT chk_hdj_hari CHECK (hari BETWEEN 1 AND 7)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hd_sesi (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  mesin_id         BIGINT UNSIGNED NULL,
  tanggal          DATE         NOT NULL,
  shift            ENUM('PAGI','SIANG','SORE','MALAM') NOT NULL,
  status           ENUM('DIJADWALKAN','BERLANGSUNG','SELESAI','BATAL') NOT NULL DEFAULT 'DIJADWALKAN',
  akses_vaskular   ENUM('AV_SHUNT','CDL','FEMORAL','GRAFT','LAINNYA') NULL,
  bb_kering        DECIMAL(5,2) NULL COMMENT 'kg (dry weight)',
  bb_pre           DECIMAL(5,2) NULL,
  bb_post          DECIMAL(5,2) NULL,
  td_pre           VARCHAR(10)  NULL COMMENT 'mmHg, mis. 150/90',
  td_post          VARCHAR(10)  NULL,
  keluhan_pre      VARCHAR(500) NULL,
  uf_goal          INT          NULL COMMENT 'mL',
  uf_tercapai      INT          NULL COMMENT 'mL',
  qb               INT          NULL COMMENT 'mL/menit',
  qd               INT          NULL COMMENT 'mL/menit',
  durasi_menit     INT          NULL,
  dialisat         VARCHAR(80)  NULL,
  dialiser         VARCHAR(80)  NULL,
  dialiser_reuse   TINYINT      NULL COMMENT 'Pemakaian ke-',
  heparin_awal     INT          NULL COMMENT 'IU',
  heparin_lanjut   INT          NULL COMMENT 'IU/jam',
  komplikasi       VARCHAR(500) NULL,
  catatan          TEXT         NULL,
  layanan_id       BIGINT UNSIGNED NULL,
  tindakan_id      BIGINT UNSIGNED NULL,
  mulai_at         DATETIME     NULL,
  selesai_at       DATETIME     NULL,
  petugas_id       BIGINT UNSIGNED NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_hds_tanggal (tanggal, shift),
  KEY idx_hds_kunjungan (kunjungan_id),
  CONSTRAINT fk_hds_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_hds_mesin     FOREIGN KEY (mesin_id)     REFERENCES hd_mesin(id),
  CONSTRAINT fk_hds_layanan   FOREIGN KEY (layanan_id)   REFERENCES layanan(id),
  CONSTRAINT fk_hds_tindakan  FOREIGN KEY (tindakan_id)  REFERENCES tindakan(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Observasi intradialisis (per jam / bila perlu).
CREATE TABLE IF NOT EXISTS hd_observasi (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sesi_id     BIGINT UNSIGNED NOT NULL,
  waktu       DATETIME     NOT NULL,
  sistolik    SMALLINT     NULL,
  diastolik   SMALLINT     NULL,
  nadi        SMALLINT     NULL,
  respirasi   SMALLINT     NULL,
  suhu        DECIMAL(4,1) NULL,
  qb          INT          NULL,
  uf_rate     INT          NULL COMMENT 'mL/jam',
  tmp         INT          NULL COMMENT 'Trans-membrane pressure (mmHg)',
  vp          INT          NULL COMMENT 'Venous pressure (mmHg)',
  catatan     VARCHAR(255) NULL,
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_hdo_sesi (sesi_id, waktu),
  CONSTRAINT fk_hdo_sesi FOREIGN KEY (sesi_id) REFERENCES hd_sesi(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- MCU (Medical Check Up)
-- =============================================================================
CREATE TABLE IF NOT EXISTS mcu_kontrak (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penjamin_id     BIGINT UNSIGNED NOT NULL COMMENT 'Perusahaan klien (penjamin jenis PERUSAHAAN/ASURANSI)',
  paket_id        BIGINT UNSIGNED NOT NULL,
  harga           DECIMAL(14,2) NOT NULL,
  berlaku_mulai   DATE         NOT NULL,
  berlaku_sampai  DATE         NULL,
  catatan         VARCHAR(255) NULL,
  aktif           TINYINT(1)   NOT NULL DEFAULT 1,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mcuk (penjamin_id, paket_id, berlaku_mulai),
  CONSTRAINT fk_mcuk_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id),
  CONSTRAINT fk_mcuk_paket    FOREIGN KEY (paket_id)    REFERENCES paket_layanan(id),
  CONSTRAINT chk_mcuk_harga CHECK (harga >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mcu_peserta (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_mcu              VARCHAR(30)  NOT NULL UNIQUE,
  pasien_id           BIGINT UNSIGNED NOT NULL,
  kunjungan_id        BIGINT UNSIGNED NOT NULL UNIQUE,
  paket_id            BIGINT UNSIGNED NOT NULL,
  penjamin_id         BIGINT UNSIGNED NOT NULL,
  kontrak_id          BIGINT UNSIGNED NULL,
  paket_penerapan_id  BIGINT UNSIGNED NULL,
  tanggal             DATE         NOT NULL,
  batch               VARCHAR(60)  NULL COMMENT 'Label rombongan impor (mis. "PT X Okt 2026")',
  nip_karyawan        VARCHAR(40)  NULL,
  bagian              VARCHAR(100) NULL,
  jabatan             VARCHAR(100) NULL,
  status              ENUM('TERDAFTAR','PEMERIKSAAN','MENUNGGU_KESIMPULAN','SELESAI','BATAL') NOT NULL DEFAULT 'TERDAFTAR',
  pos                 JSON         NULL COMMENT '{ anamnesis:{selesai,at,oleh}, fisik:..., ... }',
  data                JSON         NULL COMMENT 'Isian per pos: anamnesis, fisik, visus, audiometri, spirometri',
  kesimpulan          ENUM('FIT','FIT_CATATAN','TEMPORARY_UNFIT','UNFIT') NULL,
  catatan_kesimpulan  TEXT         NULL,
  saran               TEXT         NULL,
  dokter_id           BIGINT UNSIGNED NULL,
  disimpulkan_at      DATETIME     NULL,
  created_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_mcup_tanggal (tanggal, status),
  KEY idx_mcup_penjamin (penjamin_id, tanggal),
  CONSTRAINT fk_mcup_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_mcup_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_mcup_paket     FOREIGN KEY (paket_id)     REFERENCES paket_layanan(id),
  CONSTRAINT fk_mcup_penjamin  FOREIGN KEY (penjamin_id)  REFERENCES penjamin(id),
  CONSTRAINT fk_mcup_kontrak   FOREIGN KEY (kontrak_id)   REFERENCES mcu_kontrak(id),
  CONSTRAINT fk_mcup_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- LIS — pesan hasil dari alat / middleware laboratorium (anti-replay & duplikat)
-- =============================================================================
CREATE TABLE IF NOT EXISTS lis_pesan (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  message_id    VARCHAR(100) NOT NULL UNIQUE,
  key_id        VARCHAR(60)  NOT NULL,
  no_order      VARCHAR(30)  NULL,
  alat          VARCHAR(100) NULL,
  status        ENUM('DITERIMA','GAGAL') NOT NULL,
  jumlah_hasil  INT          NOT NULL DEFAULT 0,
  tidak_cocok   JSON         NULL,
  pesan         VARCHAR(500) NULL,
  diterima_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_lis_order (no_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- DATA AWAL
-- =============================================================================
INSERT IGNORE INTO unit (kode, nama, jenis) VALUES
  ('PA',   'Patologi Anatomi',  'PA'),
  ('MIKRO','Mikrobiologi Klinik','MIKRO'),
  ('ENDO', 'Endoskopi',          'ENDOSKOPI'),
  ('HD',   'Unit Hemodialisa',   'HD'),
  ('MCU',  'Medical Check Up',   'MCU');

INSERT IGNORE INTO layanan (kode, nama, kategori) VALUES
  ('PA-HIST',  'Pemeriksaan Histopatologi',              'PA'),
  ('PA-SITO',  'Pemeriksaan Sitologi',                   'PA'),
  ('PA-FNAB',  'FNAB (Fine Needle Aspiration Biopsy)',   'PA'),
  ('MIK-KUL',  'Kultur & Uji Sensitivitas Antibiotik',   'MIKRO'),
  ('MIK-GRAM', 'Pewarnaan Gram',                         'MIKRO'),
  ('MIK-BTA',  'Pemeriksaan BTA',                        'MIKRO'),
  ('END-EGD',  'Esofagogastroduodenoskopi (EGD)',        'ENDOSKOPI'),
  ('END-KOL',  'Kolonoskopi',                            'ENDOSKOPI'),
  ('HD-RUTIN', 'Hemodialisa Rutin',                      'HEMODIALISA'),
  ('HD-CITO',  'Hemodialisa Cito',                       'HEMODIALISA'),
  ('MCU-FIS',  'Pemeriksaan Fisik MCU',                  'MCU'),
  ('MCU-VIS',  'Pemeriksaan Visus & Buta Warna',         'MCU'),
  ('MCU-AUD',  'Audiometri',                             'MCU'),
  ('MCU-SPI',  'Spirometri',                             'MCU');

-- Tarif contoh (sesuaikan SK Direktur).
INSERT IGNORE INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, jasa_pelayanan, bahan, berlaku_mulai)
SELECT l.id, NULL, t.js, t.jp, t.bhn, CURDATE() FROM layanan l JOIN (
  SELECT 'PA-HIST' kode, 150000 js, 150000 jp, 50000 bhn UNION ALL
  SELECT 'PA-SITO', 80000, 80000, 30000 UNION ALL
  SELECT 'PA-FNAB', 120000, 150000, 40000 UNION ALL
  SELECT 'MIK-KUL', 150000, 75000, 100000 UNION ALL
  SELECT 'MIK-GRAM', 30000, 20000, 10000 UNION ALL
  SELECT 'MIK-BTA', 30000, 20000, 10000 UNION ALL
  SELECT 'END-EGD', 600000, 800000, 200000 UNION ALL
  SELECT 'END-KOL', 800000, 1000000, 250000 UNION ALL
  SELECT 'HD-RUTIN', 500000, 200000, 300000 UNION ALL
  SELECT 'HD-CITO', 700000, 300000, 300000 UNION ALL
  SELECT 'MCU-FIS', 25000, 50000, 0 UNION ALL
  SELECT 'MCU-VIS', 10000, 15000, 0 UNION ALL
  SELECT 'MCU-AUD', 50000, 50000, 0 UNION ALL
  SELECT 'MCU-SPI', 60000, 60000, 10000
) t ON t.kode = l.kode;

INSERT IGNORE INTO antibiotik (kode, nama, golongan, urutan) VALUES
  ('AMP', 'Ampisilin', 'Penisilin', 1), ('AMC', 'Amoksisilin-klavulanat', 'Penisilin + inhibitor', 2),
  ('SAM', 'Ampisilin-sulbaktam', 'Penisilin + inhibitor', 3), ('TZP', 'Piperasilin-tazobaktam', 'Penisilin + inhibitor', 4),
  ('OXA', 'Oksasilin', 'Penisilin', 5), ('CZO', 'Sefazolin', 'Sefalosporin gen. 1', 6),
  ('CXM', 'Sefuroksim', 'Sefalosporin gen. 2', 7), ('CRO', 'Seftriakson', 'Sefalosporin gen. 3', 8),
  ('CTX', 'Sefotaksim', 'Sefalosporin gen. 3', 9), ('CAZ', 'Seftazidim', 'Sefalosporin gen. 3', 10),
  ('FEP', 'Sefepim', 'Sefalosporin gen. 4', 11), ('MEM', 'Meropenem', 'Karbapenem', 12),
  ('IPM', 'Imipenem', 'Karbapenem', 13), ('ETP', 'Ertapenem', 'Karbapenem', 14),
  ('GEN', 'Gentamisin', 'Aminoglikosida', 15), ('AMK', 'Amikasin', 'Aminoglikosida', 16),
  ('CIP', 'Siprofloksasin', 'Fluorokuinolon', 17), ('LVX', 'Levofloksasin', 'Fluorokuinolon', 18),
  ('SXT', 'Kotrimoksazol', 'Sulfonamida', 19), ('AZM', 'Azitromisin', 'Makrolida', 20),
  ('ERY', 'Eritromisin', 'Makrolida', 21), ('CLI', 'Klindamisin', 'Linkosamida', 22),
  ('VAN', 'Vankomisin', 'Glikopeptida', 23), ('LZD', 'Linezolid', 'Oksazolidinon', 24),
  ('TGC', 'Tigesiklin', 'Glisilsiklin', 25), ('CST', 'Kolistin', 'Polimiksin', 26),
  ('FOS', 'Fosfomisin', 'Lainnya', 27), ('NIT', 'Nitrofurantoin', 'Lainnya', 28),
  ('DOX', 'Doksisiklin', 'Tetrasiklin', 29), ('CHL', 'Kloramfenikol', 'Lainnya', 30);

-- Paket contoh.
INSERT IGNORE INTO paket_layanan (kode, nama, jenis, mode_tagih, harga_paket, deskripsi) VALUES
  ('MCU-DASAR', 'MCU Dasar Karyawan', 'MCU', 'PAKET', 350000, 'Fisik, visus, darah rutin, gula darah, urin rutin, foto thorax'),
  ('LAB-RUTIN', 'Paket Lab Rutin', 'UMUM', 'PER_ITEM', NULL, 'Darah rutin, gula darah sewaktu, urin rutin');

INSERT IGNORE INTO paket_layanan_item (paket_id, layanan_id, qty, urutan)
SELECT p.id, l.id, 1, x.u FROM paket_layanan p JOIN (
  SELECT 'MCU-DASAR' pk, 'MCU-FIS' lk, 1 u UNION ALL SELECT 'MCU-DASAR', 'MCU-VIS', 2 UNION ALL
  SELECT 'MCU-DASAR', 'LAB-DR', 3 UNION ALL SELECT 'MCU-DASAR', 'LAB-GDS', 4 UNION ALL
  SELECT 'MCU-DASAR', 'LAB-UR', 5 UNION ALL SELECT 'MCU-DASAR', 'RAD-THX', 6 UNION ALL
  SELECT 'LAB-RUTIN', 'LAB-DR', 1 UNION ALL SELECT 'LAB-RUTIN', 'LAB-GDS', 2 UNION ALL SELECT 'LAB-RUTIN', 'LAB-UR', 3
) x ON x.pk = p.kode JOIN layanan l ON l.kode = x.lk;

INSERT IGNORE INTO hd_mesin (unit_id, kode, nama, merk)
SELECT u.id, m.kode, m.nama, m.merk FROM unit u JOIN (
  SELECT 'HD-01' kode, 'Mesin HD 01' nama, 'Contoh' merk UNION ALL
  SELECT 'HD-02', 'Mesin HD 02', 'Contoh' UNION ALL
  SELECT 'HD-03', 'Mesin HD 03 (Hepatitis)', 'Contoh'
) m WHERE u.kode = 'HD';
UPDATE hd_mesin SET khusus = 'Hepatitis' WHERE kode = 'HD-03';
