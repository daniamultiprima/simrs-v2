-- =============================================================================
--  819 — USG TERSTRUKTUR (modules/usg): laporan pemeriksaan ultrasonografi obstetri (TM1/TM2/TM3),
--  ginekologi, abdomen & lainnya — biometri janin + hitungan otomatis (UK, HPL, TBJ, persentil),
--  gambar (tabel lampiran entitas 'usg_pemeriksaan'), tanda tangan dokter (FINAL) & cetak.
--  Idempoten.
--
--  Tautan opsional: kia_kehamilan (grafik pertumbuhan & koreksi HPL), kia_anc (USG pada kunjungan ANC
--  — kia_anc.usg/usg_hasil diisi ringkasan), order_penunjang_item (layanan USG radiologi — hasil_teks/kesan
--  diisi ringkasan). Isian per jenis disimpan di `detail` (JSON, divalidasi modules/usg/module.js);
--  `hasil_hitung` = potret hitungan saat simpan/final (tampilan selalu dihitung ulang dari UK acuan terkini).
--
--  Dasar: Permenkes 21/2021 Ps. 13 (USG oleh dokter pada ANC TM1 & TM3); ISUOG Practice Guidelines
--  (11–14 minggu 2023, mid-trimester 2022, biometri & pertumbuhan 2019); INTERGROWTH-21st (Papageorghiou
--  2014); Hadlock 1984/1985/1991; ACOG CO 700 (koreksi HPL); O-RADS US v2022.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS usg_pemeriksaan (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id      BIGINT UNSIGNED NOT NULL,
  pasien_id         BIGINT UNSIGNED NOT NULL,
  jenis             ENUM('OBSTETRI','GINEKOLOGI','ABDOMEN','LAINNYA') NOT NULL,
  trimester         TINYINT UNSIGNED NULL COMMENT 'Obstetri: 1/2/3 (dari UK acuan / UK USG)',
  kehamilan_id      BIGINT UNSIGNED NULL,
  kia_anc_id        BIGINT UNSIGNED NULL,
  order_item_id     BIGINT UNSIGNED NULL COMMENT 'order_penunjang_item layanan USG (radiologi)',
  waktu             DATETIME NOT NULL,
  pemeriksa_id      BIGINT UNSIGNED NULL COMMENT 'nakes pelaksana (dokter / bidan / radiografer — draf)',
  dokter_id         BIGINT UNSIGNED NULL COMMENT 'dokter penanda tangan (FINAL)',
  cara              ENUM('TRANSABDOMINAL','TRANSVAGINAL','TRANSPERINEAL','TRANSREKTAL') NULL,
  alat              VARCHAR(120) NULL,
  indikasi          VARCHAR(500) NULL,
  hpht              DATE NULL COMMENT 'HPHT yang dipakai saat pemeriksaan (salinan / isian bila tanpa episode kehamilan)',
  uk_usg_hari       SMALLINT UNSIGNED NULL COMMENT 'Usia kehamilan menurut USG (hari) — janin terbesar',
  hpl_usg           DATE NULL,
  jumlah_janin      TINYINT UNSIGNED NULL,
  tbj_gram          SMALLINT UNSIGNED NULL COMMENT 'Taksiran berat janin terbesar (Hadlock)',
  detail            JSON NOT NULL,
  hasil_hitung      JSON NULL,
  temuan            TEXT NULL COMMENT 'Uraian bebas',
  kesimpulan        VARCHAR(2000) NULL,
  saran             VARCHAR(1000) NULL,
  gambar_cetak      JSON NULL COMMENT 'id lampiran yang ikut dicetak (urut)',
  status            ENUM('DRAF','FINAL') NOT NULL DEFAULT 'DRAF',
  final_at          DATETIME NULL,
  final_oleh        BIGINT UNSIGNED NULL COMMENT 'pengguna',
  koreksi_hpl_at    DATETIME NULL COMMENT 'HPL kehamilan dikoreksi dari pemeriksaan ini',
  created_by        BIGINT UNSIGNED NULL,
  updated_by        BIGINT UNSIGNED NULL,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_usg_kunjungan (kunjungan_id),
  KEY idx_usg_pasien (pasien_id, waktu),
  KEY idx_usg_kehamilan (kehamilan_id, waktu),
  KEY idx_usg_waktu (waktu, jenis, status),
  KEY idx_usg_order_item (order_item_id),
  KEY idx_usg_anc (kia_anc_id),
  KEY fk_usg_pemeriksa (pemeriksa_id),
  KEY fk_usg_dokter (dokter_id),
  CONSTRAINT fk_usg_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan (id),
  CONSTRAINT fk_usg_pasien FOREIGN KEY (pasien_id) REFERENCES pasien (id),
  CONSTRAINT fk_usg_kehamilan FOREIGN KEY (kehamilan_id) REFERENCES kia_kehamilan (id) ON DELETE SET NULL,
  CONSTRAINT fk_usg_anc FOREIGN KEY (kia_anc_id) REFERENCES kia_anc (id) ON DELETE SET NULL,
  CONSTRAINT fk_usg_order_item FOREIGN KEY (order_item_id) REFERENCES order_penunjang_item (id) ON DELETE SET NULL,
  CONSTRAINT fk_usg_pemeriksa FOREIGN KEY (pemeriksa_id) REFERENCES nakes (id),
  CONSTRAINT fk_usg_dokter FOREIGN KEY (dokter_id) REFERENCES nakes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Laporan pemeriksaan USG terstruktur';
