-- =============================================================================
-- 662 — PENGKAJIAN REKAM MEDIS (audit sampel RM berkala / tahunan)
--
-- Dasar: STARKES KMK HK.01.07/MENKES/1596/2024 — MRMIK 12 (rumah sakit melakukan
-- pengkajian rekam medis secara berkala, sedikitnya setiap tahun, pada SAMPEL
-- rekam medis pasien yang masih dirawat & sudah pulang, mencakup kelengkapan,
-- keterbacaan, ketepatan waktu & akurasi isi; hasil dipakai untuk perbaikan).
-- Permenkes 24/2022 (isi minimal rekam medis).
--
--   rm_pengkajian         satu putaran pengkajian (periode kunjungan, kerangka sampel,
--                         metode sampling, besar sampel, seed → hasil dapat diulang)
--   rm_pengkajian_sampel  rekam medis terpilih + instrumen kuantitatif (ya/tidak/NA)
--                         & kualitatif (skor 1–4 / NA) + skor ringkas
--
-- Definisi butir instrumen ada di kode (modules/pengkajian-rm/instrumen.js) dan
-- disalin ke kolom `instrumen` saat putaran dibuat — hasil lama tetap terbaca bila
-- instrumen berubah. Tabel baru saja; idempoten.
-- =============================================================================

CREATE TABLE IF NOT EXISTS rm_pengkajian (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_pengkajian    VARCHAR(30)  NOT NULL UNIQUE,
  judul            VARCHAR(150) NOT NULL,
  periode_dari     DATE         NOT NULL COMMENT 'Kerangka sampel: kunjungan SELESAI dengan waktu_selesai dalam rentang ini',
  periode_sampai   DATE         NOT NULL,
  jenis_kunjungan  JSON         NOT NULL COMMENT '["RJ","IGD","RI"]',
  unit_ids         JSON         NULL COMMENT 'Batas unit (NULL = semua unit)',
  metode           ENUM('ACAK','STRATA_UNIT','STRATA_DPJP','STRATA_JENIS') NOT NULL DEFAULT 'ACAK' COMMENT 'Acak sederhana / acak berstrata proporsional',
  besar_sampel     INT UNSIGNED NOT NULL,
  seed             INT UNSIGNED NOT NULL COMMENT 'Benih pengacak — putaran yang sama menghasilkan sampel yang sama',
  populasi         INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Jumlah rekam medis dalam kerangka sampel saat diambil',
  sertakan_rahasia TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Pasien rahasia ikut kerangka sampel (pengkaji perlu akses rahasia/BTG)',
  instrumen        JSON         NOT NULL COMMENT 'Salinan definisi butir instrumen saat putaran dibuat',
  status           ENUM('BERJALAN','SELESAI') NOT NULL DEFAULT 'BERJALAN',
  catatan          VARCHAR(1000) NULL,
  kesimpulan       TEXT         NULL COMMENT 'Kesimpulan & rencana tindak lanjut (diisi saat ditutup)',
  dibuat_oleh      BIGINT UNSIGNED NULL,
  selesai_oleh     BIGINT UNSIGNED NULL,
  selesai_at       DATETIME     NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at       DATETIME     NULL,
  KEY idx_rmkaji_periode (periode_dari, periode_sampai),
  KEY idx_rmkaji_status (status, created_at),
  CONSTRAINT chk_rmkaji_periode CHECK (periode_sampai >= periode_dari),
  CONSTRAINT chk_rmkaji_sampel CHECK (besar_sampel BETWEEN 1 AND 2000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rm_pengkajian_sampel (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengkajian_id       BIGINT UNSIGNED NOT NULL,
  urutan              INT UNSIGNED NOT NULL,
  kunjungan_id        BIGINT UNSIGNED NOT NULL,
  strata              VARCHAR(150) NULL COMMENT 'Label strata (unit / DPJP / jenis) saat sampling',
  jenis               ENUM('RJ','IGD','RI') NOT NULL COMMENT 'Salinan saat sampling',
  unit_id             BIGINT UNSIGNED NULL,
  dokter_id           BIGINT UNSIGNED NULL,
  kuantitatif         JSON         NULL COMMENT '{ kode_butir: "YA"|"TIDAK"|"NA" } hasil kaji pengkaji',
  kuantitatif_auto    JSON         NULL COMMENT 'Saran otomatis dari data RME (dibandingkan saat audit)',
  kualitatif          JSON         NULL COMMENT '{ kode_butir: 1..4 | null (NA) }',
  skor_kuantitatif    DECIMAL(5,2) NULL COMMENT '% kelengkapan = YA/(YA+TIDAK) × 100',
  skor_kualitatif     DECIMAL(5,2) NULL COMMENT '% mutu isi = Σ skor / (4 × butir dinilai) × 100',
  lengkap             TINYINT(1)   NULL COMMENT '1 bila semua butir kuantitatif yang berlaku = YA',
  catatan             VARCHAR(2000) NULL,
  status              ENUM('BELUM','SELESAI') NOT NULL DEFAULT 'BELUM',
  pengkaji_id         BIGINT UNSIGNED NULL,
  dikaji_at           DATETIME     NULL,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rmkaji_sampel (pengkajian_id, kunjungan_id),
  KEY idx_rmkaji_sampel_status (pengkajian_id, status),
  KEY idx_rmkaji_sampel_unit (unit_id),
  KEY idx_rmkaji_sampel_dokter (dokter_id),
  CONSTRAINT fk_rmkaji_sampel_kaji FOREIGN KEY (pengkajian_id) REFERENCES rm_pengkajian(id) ON DELETE CASCADE,
  CONSTRAINT fk_rmkaji_sampel_kunj FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_rmkaji_sampel_pengkaji FOREIGN KEY (pengkaji_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Izin bawaan (peran yang sudah ada; database baru diberi lewat seed.js). Admin RS memegang
-- gabungan izin peran pelayanan yang ia kelola (Rekam Medis, Koder, Komite Mutu).
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pengkajian_rm.lihat')
 WHERE kode IN ('REKAM_MEDIS','KODER','KOMITE_MUTU','MANAJEMEN','ADMIN') AND NOT JSON_CONTAINS(izin, '"pengkajian_rm.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pengkajian_rm.kaji')
 WHERE kode IN ('REKAM_MEDIS','KODER','KOMITE_MUTU','ADMIN') AND NOT JSON_CONTAINS(izin, '"pengkajian_rm.kaji"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pengkajian_rm.kelola')
 WHERE kode IN ('REKAM_MEDIS','ADMIN') AND NOT JSON_CONTAINS(izin, '"pengkajian_rm.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
