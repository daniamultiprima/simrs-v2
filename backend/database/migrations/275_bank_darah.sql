-- =============================================================================
--  275 — BANK DARAH RUMAH SAKIT (BDRS)
-- =============================================================================
--  Dasar: Permenkes 91/2015 tentang Standar Pelayanan Transfusi Darah.
--  BDRS menerima kantong darah yang SUDAH diuji saring IMLTD dari UTD (PMI),
--  menyimpan, memeriksa golongan darah pasien, melakukan uji silang serasi
--  (crossmatch), menyerahkan kantong ke ruangan, dan memantau reaksi transfusi.
--
--  Alur:
--    Permintaan (ruangan/dokter) → periksa golongan pasien → crossmatch per kantong
--    → kantong DICADANGKAN → diserahkan ke ruangan (TERPAKAI, BPPD ditagihkan)
--    → pemantauan transfusi (TTV pra / 15 menit / pasca, reaksi) → selesai.
--  Kantong yang kembali dari ruangan: layak → TERSEDIA, tidak layak → DIMUSNAHKAN.
--
--  Keputusan desain:
--   * Tidak mengubah enum tabel bersama (unit.jenis, layanan.kategori, tagihan_item.sumber).
--     Biaya memakai tabel `tindakan` + tagihan sumber 'TINDAKAN' (pola Hemodialisis):
--     crossmatch → layanan 'BD-XM' (kategori LAB); biaya pengganti pengolahan darah
--     (BPPD) → layanan per komponen (kategori LAINNYA), dapat diubah di master komponen.
-- =============================================================================

CREATE TABLE IF NOT EXISTS darah_komponen (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode              VARCHAR(20)  NOT NULL UNIQUE,
  nama              VARCHAR(100) NOT NULL,
  jenis             ENUM('WHOLE_BLOOD','SEL_DARAH_MERAH','PLASMA','TROMBOSIT','KRIOPRESIPITAT') NOT NULL
                    COMMENT 'Menentukan aturan kecocokan ABO/Rh',
  perlu_crossmatch  TINYINT(1)   NOT NULL DEFAULT 1 COMMENT 'Wajib uji silang serasi sebelum diserahkan',
  suhu_simpan       VARCHAR(40)  NULL COMMENT 'mis. 2–6 °C, ≤ -18 °C, 20–24 °C (agitasi)',
  masa_simpan_hari  SMALLINT     NULL,
  layanan_id        BIGINT UNSIGNED NULL COMMENT 'Layanan BPPD yang ditagihkan saat kantong diserahkan',
  aktif             TINYINT(1)   NOT NULL DEFAULT 1,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_darah_komponen_layanan FOREIGN KEY (layanan_id) REFERENCES layanan(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Permintaan darah dari ruangan (melekat ke kunjungan pasien).
CREATE TABLE IF NOT EXISTS darah_permintaan (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_permintaan       VARCHAR(30)  NOT NULL UNIQUE,
  kunjungan_id        BIGINT UNSIGNED NOT NULL,
  unit_id             BIGINT UNSIGNED NOT NULL COMMENT 'Ruang/unit peminta',
  dokter_id           BIGINT UNSIGNED NULL COMMENT 'Dokter peminta / DPJP',
  komponen_id         BIGINT UNSIGNED NOT NULL,
  jumlah_kantong      TINYINT UNSIGNED NOT NULL,
  urgensi             ENUM('CITO','BIASA','CADANGAN_OPERASI') NOT NULL DEFAULT 'BIASA',
  diperlukan_at       DATETIME     NULL,
  indikasi            VARCHAR(500) NOT NULL,
  diagnosa            VARCHAR(255) NULL,
  hb                  DECIMAL(4,1) NULL COMMENT 'g/dL',
  trombosit           INT UNSIGNED NULL COMMENT 'ribu/µL',
  riwayat_transfusi   TINYINT(1)   NOT NULL DEFAULT 0,
  riwayat_reaksi      TINYINT(1)   NOT NULL DEFAULT 0,
  riwayat_hamil       TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Pernah hamil / abortus (risiko aloantibodi)',
  golongan_pasien     ENUM('A','B','AB','O') NULL COMMENT 'Hasil periksa golongan darah BDRS',
  rhesus_pasien       ENUM('+','-') NULL,
  golongan_diperiksa_by BIGINT UNSIGNED NULL,
  golongan_diperiksa_at DATETIME   NULL,
  sampel_diterima_at  DATETIME     NULL,
  status              ENUM('DIMINTA','DIPROSES','SIAP','SELESAI','BATAL') NOT NULL DEFAULT 'DIMINTA',
  catatan             VARCHAR(500) NULL,
  alasan_batal        VARCHAR(255) NULL,
  created_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_darah_permintaan_status (status, created_at),
  KEY idx_darah_permintaan_kunjungan (kunjungan_id),
  CONSTRAINT fk_darah_permintaan_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_darah_permintaan_unit      FOREIGN KEY (unit_id)      REFERENCES unit(id),
  CONSTRAINT fk_darah_permintaan_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id),
  CONSTRAINT fk_darah_permintaan_komponen  FOREIGN KEY (komponen_id)  REFERENCES darah_komponen(id),
  CONSTRAINT chk_darah_permintaan_jumlah CHECK (jumlah_kantong BETWEEN 1 AND 20)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Stok kantong darah (satu baris = satu kantong dari UTD).
CREATE TABLE IF NOT EXISTS darah_kantong (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_kantong        VARCHAR(40)  NOT NULL UNIQUE COMMENT 'Nomor/barcode kantong dari UTD',
  komponen_id       BIGINT UNSIGNED NOT NULL,
  golongan          ENUM('A','B','AB','O') NOT NULL,
  rhesus            ENUM('+','-') NOT NULL,
  volume_ml         SMALLINT UNSIGNED NULL,
  tgl_aftap         DATE         NULL COMMENT 'Tanggal pengambilan darah donor',
  tgl_kedaluwarsa   DATE         NOT NULL,
  sumber            VARCHAR(120) NOT NULL COMMENT 'UTD asal, mis. UTD PMI Kota ...',
  no_dokumen        VARCHAR(60)  NULL COMMENT 'No. surat jalan / bukti serah terima UTD',
  lolos_imltd       TINYINT(1)   NOT NULL DEFAULT 1 COMMENT 'Uji saring IMLTD non-reaktif (dari UTD)',
  status            ENUM('TERSEDIA','DICADANGKAN','TERPAKAI','KEDALUWARSA','DIMUSNAHKAN','DIKEMBALIKAN') NOT NULL DEFAULT 'TERSEDIA',
  permintaan_id     BIGINT UNSIGNED NULL COMMENT 'Dicadangkan/dipakai untuk permintaan ini',
  diterima_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  diterima_by       BIGINT UNSIGNED NULL,
  status_at         DATETIME     NULL,
  status_alasan     VARCHAR(255) NULL COMMENT 'Alasan pemusnahan / pengembalian',
  no_berita_acara   VARCHAR(60)  NULL,
  catatan           VARCHAR(255) NULL,
  KEY idx_darah_kantong_stok (status, komponen_id, golongan, rhesus, tgl_kedaluwarsa),
  KEY idx_darah_kantong_permintaan (permintaan_id),
  CONSTRAINT fk_darah_kantong_komponen   FOREIGN KEY (komponen_id)   REFERENCES darah_komponen(id),
  CONSTRAINT fk_darah_kantong_permintaan FOREIGN KEY (permintaan_id) REFERENCES darah_permintaan(id),
  CONSTRAINT chk_darah_kantong_tgl CHECK (tgl_aftap IS NULL OR tgl_kedaluwarsa >= tgl_aftap)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Uji silang serasi (crossmatch) per kantong untuk satu permintaan.
CREATE TABLE IF NOT EXISTS darah_crossmatch (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  permintaan_id   BIGINT UNSIGNED NOT NULL,
  kantong_id      BIGINT UNSIGNED NOT NULL,
  metode          ENUM('GEL','TABUNG') NOT NULL DEFAULT 'GEL',
  mayor           ENUM('NEGATIF','POSITIF') NOT NULL,
  minor           ENUM('NEGATIF','POSITIF') NOT NULL,
  autokontrol     ENUM('NEGATIF','POSITIF') NOT NULL,
  hasil           ENUM('KOMPATIBEL','BERSYARAT','INKOMPATIBEL') NOT NULL,
  catatan         VARCHAR(255) NULL,
  tindakan_id     BIGINT UNSIGNED NULL COMMENT 'Biaya crossmatch',
  diperiksa_by    BIGINT UNSIGNED NULL,
  diperiksa_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_darah_xm_permintaan (permintaan_id),
  KEY idx_darah_xm_kantong (kantong_id),
  CONSTRAINT fk_darah_xm_permintaan FOREIGN KEY (permintaan_id) REFERENCES darah_permintaan(id),
  CONSTRAINT fk_darah_xm_kantong    FOREIGN KEY (kantong_id)    REFERENCES darah_kantong(id),
  CONSTRAINT fk_darah_xm_tindakan   FOREIGN KEY (tindakan_id)   REFERENCES tindakan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Penyerahan kantong ke ruangan + pemantauan transfusi.
CREATE TABLE IF NOT EXISTS darah_transfusi (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  permintaan_id     BIGINT UNSIGNED NOT NULL,
  kantong_id        BIGINT UNSIGNED NOT NULL,
  crossmatch_id     BIGINT UNSIGNED NULL,
  status            ENUM('DISERAHKAN','BERLANGSUNG','SELESAI','DIHENTIKAN','DIKEMBALIKAN') NOT NULL DEFAULT 'DISERAHKAN',
  diserahkan_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  diserahkan_by     BIGINT UNSIGNED NULL,
  penerima          VARCHAR(120) NOT NULL COMMENT 'Petugas ruangan penerima kantong',
  persetujuan_dpjp  TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Wajib bila hasil crossmatch BERSYARAT',
  mulai_at          DATETIME     NULL,
  selesai_at        DATETIME     NULL,
  volume_masuk_ml   SMALLINT UNSIGNED NULL,
  pelaksana_by      BIGINT UNSIGNED NULL,
  reaksi            TINYINT(1)   NOT NULL DEFAULT 0,
  reaksi_jenis      VARCHAR(120) NULL,
  reaksi_gejala     VARCHAR(500) NULL,
  reaksi_tindakan   VARCHAR(500) NULL,
  reaksi_at         DATETIME     NULL,
  kembali_alasan    VARCHAR(255) NULL,
  tindakan_id       BIGINT UNSIGNED NULL COMMENT 'Biaya BPPD',
  KEY idx_darah_transfusi_permintaan (permintaan_id),
  KEY idx_darah_transfusi_kantong (kantong_id),
  CONSTRAINT fk_darah_tf_permintaan FOREIGN KEY (permintaan_id) REFERENCES darah_permintaan(id),
  CONSTRAINT fk_darah_tf_kantong    FOREIGN KEY (kantong_id)    REFERENCES darah_kantong(id),
  CONSTRAINT fk_darah_tf_xm         FOREIGN KEY (crossmatch_id) REFERENCES darah_crossmatch(id),
  CONSTRAINT fk_darah_tf_tindakan   FOREIGN KEY (tindakan_id)   REFERENCES tindakan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Observasi tanda vital selama transfusi.
CREATE TABLE IF NOT EXISTS darah_transfusi_obs (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  transfusi_id  BIGINT UNSIGNED NOT NULL,
  fase          ENUM('PRA','15_MENIT','SELAMA','PASCA') NOT NULL,
  waktu         DATETIME     NOT NULL,
  sistolik      SMALLINT     NULL,
  diastolik     SMALLINT     NULL,
  nadi          SMALLINT     NULL,
  respirasi     SMALLINT     NULL,
  suhu          DECIMAL(4,1) NULL,
  catatan       VARCHAR(255) NULL,
  created_by    BIGINT UNSIGNED NULL,
  KEY idx_darah_obs (transfusi_id, waktu),
  CONSTRAINT fk_darah_obs_tf FOREIGN KEY (transfusi_id) REFERENCES darah_transfusi(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Layanan & tarif contoh (sesuaikan SK Direktur / tarif BPPD UTD setempat) ----
INSERT IGNORE INTO layanan (kode, nama, kategori) VALUES
  ('BD-XM',      'Uji Silang Serasi (Crossmatch)',             'LAB'),
  ('BD-BPPD-WB', 'BPPD Darah Lengkap (Whole Blood)',           'LAINNYA'),
  ('BD-BPPD-PRC','BPPD Packed Red Cells (PRC)',                'LAINNYA'),
  ('BD-BPPD-WE', 'BPPD Washed Erythrocyte (WE)',               'LAINNYA'),
  ('BD-BPPD-TC', 'BPPD Trombosit Konsentrat (TC)',             'LAINNYA'),
  ('BD-BPPD-FFP','BPPD Fresh Frozen Plasma (FFP)',             'LAINNYA'),
  ('BD-BPPD-CRY','BPPD Kriopresipitat (AHF)',                  'LAINNYA');

INSERT IGNORE INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, jasa_pelayanan, bahan, berlaku_mulai)
SELECT l.id, NULL, t.js, t.jp, t.bhn, CURDATE() FROM layanan l JOIN (
  SELECT 'BD-XM' kode, 40000 js, 30000 jp, 30000 bhn UNION ALL
  SELECT 'BD-BPPD-WB', 0, 0, 360000 UNION ALL
  SELECT 'BD-BPPD-PRC', 0, 0, 360000 UNION ALL
  SELECT 'BD-BPPD-WE', 0, 0, 450000 UNION ALL
  SELECT 'BD-BPPD-TC', 0, 0, 360000 UNION ALL
  SELECT 'BD-BPPD-FFP', 0, 0, 360000 UNION ALL
  SELECT 'BD-BPPD-CRY', 0, 0, 360000
) t ON t.kode = l.kode;

INSERT IGNORE INTO darah_komponen (kode, nama, jenis, perlu_crossmatch, suhu_simpan, masa_simpan_hari, layanan_id)
SELECT k.kode, k.nama, k.jenis, k.xm, k.suhu, k.masa, l.id FROM (
  SELECT 'WB' kode, 'Darah Lengkap (Whole Blood)' nama, 'WHOLE_BLOOD' jenis, 1 xm, '2–6 °C' suhu, 35 masa, 'BD-BPPD-WB' lay UNION ALL
  SELECT 'PRC', 'Packed Red Cells (PRC)', 'SEL_DARAH_MERAH', 1, '2–6 °C', 42, 'BD-BPPD-PRC' UNION ALL
  SELECT 'WE', 'Washed Erythrocyte (WE)', 'SEL_DARAH_MERAH', 1, '2–6 °C', 1, 'BD-BPPD-WE' UNION ALL
  SELECT 'TC', 'Trombosit Konsentrat (TC)', 'TROMBOSIT', 0, '20–24 °C (agitasi)', 5, 'BD-BPPD-TC' UNION ALL
  SELECT 'FFP', 'Fresh Frozen Plasma (FFP)', 'PLASMA', 0, '≤ -18 °C', 365, 'BD-BPPD-FFP' UNION ALL
  SELECT 'CRYO', 'Kriopresipitat (AHF)', 'KRIOPRESIPITAT', 0, '≤ -18 °C', 365, 'BD-BPPD-CRY'
) k LEFT JOIN layanan l ON l.kode = k.lay;
