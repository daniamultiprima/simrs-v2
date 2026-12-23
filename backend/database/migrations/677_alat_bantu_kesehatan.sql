-- =============================================================================
--  677 — KLAIM ALAT BANTU KESEHATAN NON-INA-CBG JKN (N2-06)
--
--  Dasar: Permenkes 3/2023 tentang Standar Tarif Pelayanan Kesehatan dalam Penyelenggaraan
--  Program JKN, Pasal 47 — alat bantu kesehatan (kacamata, alat bantu dengar, protesa alat gerak,
--  protesa gigi, korset tulang belakang, collar neck, kruk) dibayar DI LUAR paket INA-CBG dengan
--  nilai paling banyak sesuai lampiran per kelas hak rawat dan dengan batas frekuensi; diberikan
--  atas resep/rekomendasi dokter spesialis. Selisih harga di atas plafon dibayar peserta.
--
--  Nilai bawaan di bawah mengikuti lampiran Permenkes 3/2023 (verifikasi ulang dengan salinan
--  resmi di RS sebelum dipakai produksi — semua nilai dapat diubah di layar Master Alat Bantu):
--    kacamata         : kelas 3 Rp165.000, kelas 2 Rp220.000, kelas 1 Rp330.000 — 2 tahun sekali
--    alat bantu dengar: Rp1.100.000 — 5 tahun sekali
--    protesa alat gerak: Rp2.750.000 — 5 tahun sekali
--    protesa gigi     : Rp1.100.000 — 2 tahun sekali
--    korset tulang belakang: Rp385.000 — 2 tahun sekali
--    collar neck      : Rp192.500 — 2 tahun sekali
--    kruk             : Rp385.000 — 5 tahun sekali
--
--  Tagihan alat bantu dibuat TERPISAH dari tagihan kunjungan (paket INA-CBG): tagihan tanpa
--  kunjungan_id yang ditautkan lewat alat_bantu_klaim.tagihan_id, penjaminnya = penjamin klaim
--  alat bantu (pengaturan; jenis JAMINAN_LAIN) sehingga piutang & invoice kolektif (pengajuan klaim
--  bulanan) terpisah dari piutang klaim INA-CBG.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS alat_bantu_jenis (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode                    VARCHAR(20)  NOT NULL,
  nama                    VARCHAR(120) NOT NULL,
  kategori                ENUM('KACAMATA','ALAT_BANTU_DENGAR','PROTESA_GERAK','PROTESA_GIGI','KORSET','COLLAR_NECK','KRUK','LAINNYA') NOT NULL,
  frekuensi_bulan         SMALLINT UNSIGNED NOT NULL COMMENT 'Paling cepat dapat diberikan lagi setelah N bulan',
  syarat_resep_spesialis  TINYINT(1)   NOT NULL DEFAULT 1,
  spesialis_syarat        VARCHAR(150) NULL COMMENT 'Mis. Sp.M, Sp.THT-KL, Sp.KFR / Sp.OT, drg/Sp.Pros',
  syarat_lain             VARCHAR(500) NULL,
  aktif                   TINYINT(1)   NOT NULL DEFAULT 1,
  updated_by              BIGINT UNSIGNED NULL,
  created_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_abjenis_kode (kode),
  CONSTRAINT chk_abjenis_frek CHECK (frekuensi_bulan BETWEEN 1 AND 240)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS alat_bantu_plafon (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis_id    BIGINT UNSIGNED NOT NULL,
  kelas_hak   ENUM('1','2','3') NOT NULL COMMENT 'Hak kelas rawat peserta JKN',
  plafon      DECIMAL(14,2) NOT NULL,
  UNIQUE KEY uq_abplafon (jenis_id, kelas_hak),
  CONSTRAINT fk_abplafon_jenis FOREIGN KEY (jenis_id) REFERENCES alat_bantu_jenis(id) ON DELETE CASCADE,
  CONSTRAINT chk_abplafon CHECK (plafon >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pengaturan (satu baris): penjamin tujuan klaim alat bantu (jenis JAMINAN_LAIN).
CREATE TABLE IF NOT EXISTS alat_bantu_pengaturan (
  id           TINYINT UNSIGNED NOT NULL PRIMARY KEY DEFAULT 1,
  penjamin_id  BIGINT UNSIGNED NULL,
  updated_by   BIGINT UNSIGNED NULL,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_abpeng_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id),
  CONSTRAINT chk_abpeng_satu CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO alat_bantu_pengaturan (id) VALUES (1);

CREATE TABLE IF NOT EXISTS alat_bantu_klaim (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_klaim            VARCHAR(30)  NOT NULL,
  kunjungan_id        BIGINT UNSIGNED NOT NULL COMMENT 'Kunjungan JKN tempat resep diberikan',
  pasien_id           BIGINT UNSIGNED NOT NULL,
  jenis_id            BIGINT UNSIGNED NOT NULL,
  kelas_hak           ENUM('1','2','3') NOT NULL,
  no_sep              VARCHAR(30)  NULL,
  no_kartu            VARCHAR(30)  NULL,
  dokter_peresep_id   BIGINT UNSIGNED NULL,
  tanggal_resep       DATE         NOT NULL,
  spesifikasi         VARCHAR(500) NULL COMMENT 'Mis. ukuran lensa (sferis/silinder/aksis), sisi telinga, rahang',
  harga               DECIMAL(14,2) NOT NULL COMMENT 'Harga alat yang diberikan RS',
  plafon              DECIMAL(14,2) NOT NULL COMMENT 'Snapshot plafon kelas saat dicatat',
  nilai_klaim         DECIMAL(14,2) NOT NULL COMMENT 'MIN(harga, plafon) — ditagihkan ke BPJS',
  selisih_pasien      DECIMAL(14,2) NOT NULL COMMENT 'harga − nilai_klaim — dibayar peserta',
  tanggal_serah       DATE         NULL,
  tagihan_id          BIGINT UNSIGNED NULL COMMENT 'Tagihan terpisah (non-INA-CBG)',
  status              ENUM('TERCATAT','DISERAHKAN','DITOLAK','BATAL') NOT NULL DEFAULT 'TERCATAT',
  alasan              VARCHAR(255) NULL COMMENT 'Alasan ditolak / dibatalkan',
  created_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_abklaim_no (no_klaim),
  UNIQUE KEY uq_abklaim_tagihan (tagihan_id),
  KEY idx_abklaim_riwayat (pasien_id, jenis_id, status, tanggal_resep),
  KEY idx_abklaim_tanggal (tanggal_resep),
  CONSTRAINT fk_abklaim_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_abklaim_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_abklaim_jenis     FOREIGN KEY (jenis_id) REFERENCES alat_bantu_jenis(id),
  CONSTRAINT fk_abklaim_dokter    FOREIGN KEY (dokter_peresep_id) REFERENCES nakes(id),
  CONSTRAINT fk_abklaim_tagihan   FOREIGN KEY (tagihan_id) REFERENCES tagihan(id),
  CONSTRAINT chk_abklaim_nilai    CHECK (harga >= 0 AND nilai_klaim >= 0 AND selisih_pasien >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO alat_bantu_jenis (kode, nama, kategori, frekuensi_bulan, syarat_resep_spesialis, spesialis_syarat, syarat_lain) VALUES
  ('KACAMATA', 'Kacamata', 'KACAMATA', 24, 1, 'Sp.M', 'Lensa spheris minimal 0,5 D atau silindris minimal 0,25 D'),
  ('ABD', 'Alat bantu dengar', 'ALAT_BANTU_DENGAR', 60, 1, 'Sp.THT-KL', 'Berdasarkan hasil pemeriksaan audiometri'),
  ('PROTESA-GERAK', 'Protesa alat gerak (kaki/tangan tiruan)', 'PROTESA_GERAK', 60, 1, 'Sp.KFR / Sp.OT', NULL),
  ('PROTESA-GIGI', 'Protesa gigi (gigi tiruan)', 'PROTESA_GIGI', 24, 1, 'drg / Sp.Pros', NULL),
  ('KORSET', 'Korset tulang belakang', 'KORSET', 24, 1, 'Sp.KFR / Sp.OT / Sp.BS', NULL),
  ('COLLAR-NECK', 'Collar neck (penyangga leher)', 'COLLAR_NECK', 24, 1, 'Sp.KFR / Sp.OT / Sp.BS', NULL),
  ('KRUK', 'Kruk (tongkat penyangga)', 'KRUK', 60, 1, 'Sp.KFR / Sp.OT', NULL);

INSERT IGNORE INTO alat_bantu_plafon (jenis_id, kelas_hak, plafon)
  SELECT j.id, k.kelas, CASE
      WHEN j.kode = 'KACAMATA' THEN CASE k.kelas WHEN '1' THEN 330000 WHEN '2' THEN 220000 ELSE 165000 END
      WHEN j.kode = 'ABD' THEN 1100000
      WHEN j.kode = 'PROTESA-GERAK' THEN 2750000
      WHEN j.kode = 'PROTESA-GIGI' THEN 1100000
      WHEN j.kode = 'KORSET' THEN 385000
      WHEN j.kode = 'COLLAR-NECK' THEN 192500
      WHEN j.kode = 'KRUK' THEN 385000
    END
    FROM alat_bantu_jenis j
    CROSS JOIN (SELECT '1' AS kelas UNION ALL SELECT '2' UNION ALL SELECT '3') k
   WHERE j.kode IN ('KACAMATA','ABD','PROTESA-GERAK','PROTESA-GIGI','KORSET','COLLAR-NECK','KRUK');
