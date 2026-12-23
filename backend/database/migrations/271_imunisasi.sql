-- =============================================================================
-- 271 — PENCATATAN IMUNISASI (RS sebagai pemberi layanan imunisasi)
--
-- Imunisasi yang diberikan di RS (mis. HB0, BCG, polio saat lahir, imunisasi kejar,
-- TT/Td ibu hamil, rabies pasca-pajanan) WAJIB tercatat & dilaporkan (Permenkes
-- 12/2017 Penyelenggaraan Imunisasi). Kanal nasional: resource FHIR `Immunization`
-- SATUSEHAT — data inilah yang dibaca ASIK (Aplikasi Sehat IndonesiaKu) & SATUSEHAT
-- Mobile (riwayat & sertifikat imunisasi digital). Bila SATUSEHAT belum aktif, data
-- diekspor ke format daftar ASIK untuk diinput manual.
-- =============================================================================

CREATE TABLE IF NOT EXISTS imunisasi_vaksin (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode        VARCHAR(20)  NOT NULL UNIQUE COMMENT 'Kode antigen lokal (mis. HB0, BCG, OPV)',
  nama        VARCHAR(120) NOT NULL,
  kfa_kode    VARCHAR(20)  NULL COMMENT 'Kode KFA produk vaksin (wajib untuk SATUSEHAT Immunization.vaccineCode)',
  program     TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '1 = imunisasi program pemerintah, 0 = pilihan',
  rute        ENUM('IM','SC','ID','ORAL','IN') NOT NULL DEFAULT 'IM',
  dosis_ml    DECIMAL(5,2) NULL,
  dosis_maks  TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'Jumlah dosis dalam seri (untuk validasi dosis ke-)',
  urutan      SMALLINT     NOT NULL DEFAULT 0,
  aktif       TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- kfa_kode sengaja dikosongkan: isi dari master KFA sesuai produk yang dipakai RS.
INSERT IGNORE INTO imunisasi_vaksin (kode, nama, program, rute, dosis_ml, dosis_maks, urutan) VALUES
 ('HB0',   'Hepatitis B (HB0, < 24 jam)', 1, 'IM', 0.50, 1, 1),
 ('BCG',   'BCG', 1, 'ID', 0.05, 1, 2),
 ('OPV',   'Polio tetes (bOPV)', 1, 'ORAL', NULL, 4, 3),
 ('IPV',   'Polio suntik (IPV)', 1, 'IM', 0.50, 2, 4),
 ('DPTHB', 'DPT-HB-Hib (pentavalen)', 1, 'IM', 0.50, 4, 5),
 ('PCV',   'Pneumokokus konjugasi (PCV)', 1, 'IM', 0.50, 3, 6),
 ('ROTA',  'Rotavirus', 1, 'ORAL', NULL, 3, 7),
 ('MR',    'Campak-Rubela (MR)', 1, 'SC', 0.50, 2, 8),
 ('JE',    'Japanese Encephalitis', 1, 'SC', 0.50, 1, 9),
 ('HPV',   'HPV', 1, 'IM', 0.50, 2, 10),
 ('TD',    'Td (tetanus-difteri) / TT ibu hamil & WUS', 1, 'IM', 0.50, 5, 11),
 ('VAR',   'Rabies (VAR, pasca-pajanan)', 1, 'IM', 0.50, 4, 12),
 ('INF',   'Influenza', 0, 'IM', 0.50, 2, 13),
 ('HEPB',  'Hepatitis B dewasa', 0, 'IM', 1.00, 3, 14);

CREATE TABLE IF NOT EXISTS imunisasi (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id        BIGINT UNSIGNED NOT NULL,
  kunjungan_id     BIGINT UNSIGNED NULL,
  vaksin_id        INT UNSIGNED NOT NULL,
  dosis_ke         TINYINT UNSIGNED NOT NULL DEFAULT 1,
  waktu            DATETIME     NOT NULL,
  no_batch         VARCHAR(40)  NOT NULL,
  kedaluwarsa      DATE         NULL,
  lokasi_suntik    VARCHAR(60)  NULL COMMENT 'mis. paha kanan, lengan kiri atas',
  rute             ENUM('IM','SC','ID','ORAL','IN') NOT NULL,
  dosis_ml         DECIMAL(5,2) NULL,
  nakes_id         BIGINT UNSIGNED NULL COMMENT 'Pemberi imunisasi',
  kipi             VARCHAR(500) NULL COMMENT 'Kejadian Ikutan Pasca Imunisasi (bila ada)',
  catatan          VARCHAR(255) NULL,
  -- status pelaporan ke SATUSEHAT/ASIK
  status_lapor     ENUM('ANTRE','TERKIRIM','GAGAL','DILAPORKAN_MANUAL','TIDAK_DILAPORKAN') NOT NULL DEFAULT 'ANTRE',
  ihs_immunization VARCHAR(64)  NULL,
  percobaan        TINYINT UNSIGNED NOT NULL DEFAULT 0,
  coba_lagi_at     DATETIME     NULL,
  pesan            VARCHAR(500) NULL,
  dikirim_at       DATETIME     NULL,
  batal_at         DATETIME     NULL,
  alasan_batal     VARCHAR(255) NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_imun_pasien (pasien_id, waktu),
  KEY idx_imun_lapor (status_lapor, coba_lagi_at),
  KEY idx_imun_waktu (waktu),
  CONSTRAINT fk_imun_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_imun_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_imun_vaksin    FOREIGN KEY (vaksin_id)    REFERENCES imunisasi_vaksin(id),
  CONSTRAINT fk_imun_nakes     FOREIGN KEY (nakes_id)     REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
