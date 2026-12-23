-- =============================================================================
-- 276 — CSSD / INSTALASI STERILISASI SENTRAL
--
-- Dasar: Pedoman Instalasi Pusat Sterilisasi (CSSD) di Rumah Sakit, Depkes RI 2009;
-- Pedoman PPI di Fasyankes (PMK 27/2017). Alur satu siklus pemrosesan ulang:
--
--   penerimaan alat kotor (unit asal) → dekontaminasi/pencucian → pengemasan
--   → sterilisasi per LOAD (mesin, siklus ke-, parameter, indikator kimia & biologis,
--     uji Bowie-Dick harian untuk sterilisator uap pra-vakum) → penyimpanan
--   → distribusi ke unit (pindai No. paket) → RECALL bila indikator biologis gagal.
--
-- Satu baris cssd_paket = SATU kemasan set dalam SATU siklus. Set yang kembali kotor
-- dari unit dicatat sebagai penerimaan baru → paket baru (riwayat siklus tetap utuh).
-- Mesin sterilisator dapat ditautkan ke inventaris alat (modul alat/IPSRS) untuk
-- pemeliharaan & kalibrasi — tidak diduplikasi di sini.
-- =============================================================================

-- Jenis kemasan & masa simpan steril (time-related). Nilai bawaan dapat diubah
-- sesuai kebijakan RS / hasil validasi (event-related sterility).
CREATE TABLE IF NOT EXISTS cssd_kemasan (
  kode        VARCHAR(30)  NOT NULL PRIMARY KEY,
  nama        VARCHAR(80)  NOT NULL,
  masa_hari   SMALLINT UNSIGNED NOT NULL COMMENT 'Masa kedaluwarsa sejak tanggal steril (hari)',
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  urutan      SMALLINT     NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO cssd_kemasan (kode, nama, masa_hari, urutan) VALUES
  ('LINEN', 'Kain linen 2 lapis', 7, 1),
  ('KERTAS_CREPE', 'Kertas crepe / wrap non-woven', 30, 2),
  ('POUCH', 'Pouch kertas-plastik (heat seal)', 180, 3),
  ('KONTAINER', 'Kontainer rigid berfilter', 180, 4);

-- Master set / paket instrumen.
CREATE TABLE IF NOT EXISTS cssd_set (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode            VARCHAR(30)  NOT NULL UNIQUE,
  nama            VARCHAR(150) NOT NULL,
  kategori        ENUM('INSTRUMEN_SET','INSTRUMEN_SATUAN','LINEN','LAINNYA') NOT NULL DEFAULT 'INSTRUMEN_SET',
  unit_pemilik_id BIGINT UNSIGNED NULL COMMENT 'Unit pemilik set (opsional)',
  metode_default  ENUM('UAP','PLASMA','EO','PANAS_KERING') NOT NULL DEFAULT 'UAP',
  kemasan_default VARCHAR(30)  NULL,
  catatan         VARCHAR(255) NULL,
  aktif           TINYINT(1)   NOT NULL DEFAULT 1,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_cssd_set_unit FOREIGN KEY (unit_pemilik_id) REFERENCES unit(id) ON DELETE SET NULL,
  CONSTRAINT fk_cssd_set_kemasan FOREIGN KEY (kemasan_default) REFERENCES cssd_kemasan(kode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Isi set (daftar instrumen & jumlah) — dipakai saat pengecekan kelengkapan.
CREATE TABLE IF NOT EXISTS cssd_set_item (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  set_id      BIGINT UNSIGNED NOT NULL,
  nama_item   VARCHAR(150) NOT NULL,
  jumlah      SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  keterangan  VARCHAR(255) NULL,
  urutan      SMALLINT     NOT NULL DEFAULT 0,
  KEY idx_cssd_set_item (set_id, urutan),
  CONSTRAINT fk_cssd_set_item FOREIGN KEY (set_id) REFERENCES cssd_set(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Mesin sterilisator.
CREATE TABLE IF NOT EXISTS cssd_mesin (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode        VARCHAR(20)  NOT NULL UNIQUE,
  nama        VARCHAR(80)  NOT NULL,
  metode      ENUM('UAP','PLASMA','EO','PANAS_KERING') NOT NULL,
  pra_vakum   TINYINT(1)   NOT NULL DEFAULT 1 COMMENT 'Sterilisator uap pra-vakum → wajib uji Bowie-Dick harian',
  merk        VARCHAR(80)  NULL,
  no_seri     VARCHAR(60)  NULL,
  alat_id     BIGINT UNSIGNED NULL COMMENT 'Tautan inventaris alat (pemeliharaan/kalibrasi di modul alat)',
  status      ENUM('SIAP','DIPAKAI','PERAWATAN','RUSAK') NOT NULL DEFAULT 'SIAP',
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_cssd_mesin_alat FOREIGN KEY (alat_id) REFERENCES alat(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Uji Bowie-Dick harian (penetrasi uap / pembuangan udara) per mesin uap pra-vakum.
CREATE TABLE IF NOT EXISTS cssd_bowie_dick (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  mesin_id    BIGINT UNSIGNED NOT NULL,
  tanggal     DATE         NOT NULL,
  hasil       ENUM('LULUS','GAGAL') NOT NULL,
  catatan     VARCHAR(255) NULL,
  operator_id BIGINT UNSIGNED NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cssd_bd (mesin_id, tanggal),
  CONSTRAINT fk_cssd_bd_mesin FOREIGN KEY (mesin_id) REFERENCES cssd_mesin(id),
  CONSTRAINT fk_cssd_bd_user FOREIGN KEY (operator_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Penerimaan alat kotor dari unit.
CREATE TABLE IF NOT EXISTS cssd_penerimaan (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_terima     VARCHAR(30)  NOT NULL UNIQUE,
  unit_id       BIGINT UNSIGNED NOT NULL COMMENT 'Unit asal',
  waktu         DATETIME     NOT NULL,
  penyerah_nama VARCHAR(100) NULL,
  catatan       VARCHAR(255) NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_cssd_terima (waktu, unit_id),
  CONSTRAINT fk_cssd_terima_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_cssd_terima_user FOREIGN KEY (created_by) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cssd_penerimaan_item (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penerimaan_id  BIGINT UNSIGNED NOT NULL,
  set_id         BIGINT UNSIGNED NOT NULL,
  jumlah         SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  kondisi        ENUM('LENGKAP','TIDAK_LENGKAP','RUSAK') NOT NULL DEFAULT 'LENGKAP',
  infeksius      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Bekas pasien infeksius → dekontaminasi khusus',
  catatan        VARCHAR(255) NULL,
  CONSTRAINT fk_cssd_terima_item FOREIGN KEY (penerimaan_id) REFERENCES cssd_penerimaan(id) ON DELETE CASCADE,
  CONSTRAINT fk_cssd_terima_set FOREIGN KEY (set_id) REFERENCES cssd_set(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Batch / load sterilisasi.
CREATE TABLE IF NOT EXISTS cssd_load (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_load            VARCHAR(40)  NOT NULL UNIQUE COMMENT 'No. lot dicetak di label: <kode mesin>-YYYYMMDD-<siklus>',
  mesin_id           BIGINT UNSIGNED NOT NULL,
  tanggal            DATE         NOT NULL,
  siklus_ke          SMALLINT UNSIGNED NOT NULL,
  metode             ENUM('UAP','PLASMA','EO','PANAS_KERING') NOT NULL,
  status             ENUM('PROSES','DIRILIS','GAGAL','RECALL') NOT NULL DEFAULT 'PROSES',
  mulai_at           DATETIME     NOT NULL,
  selesai_at         DATETIME     NULL,
  suhu_c             DECIMAL(5,1) NULL,
  tekanan_kpa        DECIMAL(6,1) NULL,
  durasi_menit       SMALLINT UNSIGNED NULL,
  ik_eksternal       ENUM('LULUS','GAGAL') NULL COMMENT 'Indikator kimia eksternal (tape)',
  ik_internal        ENUM('LULUS','GAGAL') NULL COMMENT 'Indikator kimia internal (strip di dalam kemasan)',
  indikator_biologis ENUM('LULUS','GAGAL','TIDAK_DIUJI') NULL COMMENT 'NULL = menunggu inkubasi',
  ib_dibaca_at       DATETIME     NULL,
  operator_id        BIGINT UNSIGNED NULL,
  catatan            VARCHAR(500) NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_cssd_load_siklus (mesin_id, tanggal, siklus_ke),
  KEY idx_cssd_load_tgl (tanggal, status),
  CONSTRAINT fk_cssd_load_mesin FOREIGN KEY (mesin_id) REFERENCES cssd_mesin(id),
  CONSTRAINT fk_cssd_load_user FOREIGN KEY (operator_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Distribusi paket steril ke unit.
CREATE TABLE IF NOT EXISTS cssd_distribusi (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_distribusi  VARCHAR(30)  NOT NULL UNIQUE,
  unit_id        BIGINT UNSIGNED NOT NULL,
  waktu          DATETIME     NOT NULL,
  penerima_nama  VARCHAR(100) NULL,
  catatan        VARCHAR(255) NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_cssd_dist (waktu, unit_id),
  CONSTRAINT fk_cssd_dist_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_cssd_dist_user FOREIGN KEY (created_by) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Satu kemasan dalam satu siklus pemrosesan.
--   DITERIMA → DICUCI → DIKEMAS → STERILISASI → STERIL → DIDISTRIBUSIKAN
--   akhir lain: RECALL (ditarik, menunggu kembali) · DITARIK (sudah kembali → paket baru)
--               PROSES_ULANG (kedaluwarsa / kemasan rusak → paket baru)
CREATE TABLE IF NOT EXISTS cssd_paket (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_paket           VARCHAR(30)  NOT NULL UNIQUE COMMENT 'Dicetak sebagai barcode/QR di label',
  set_id             BIGINT UNSIGNED NOT NULL,
  penerimaan_item_id BIGINT UNSIGNED NULL,
  asal_paket_id      BIGINT UNSIGNED NULL COMMENT 'Paket sebelumnya bila proses ulang / recall',
  unit_asal_id       BIGINT UNSIGNED NULL,
  status             ENUM('DITERIMA','DICUCI','DIKEMAS','STERILISASI','STERIL','DIDISTRIBUSIKAN','RECALL','DITARIK','PROSES_ULANG') NOT NULL DEFAULT 'DITERIMA',
  metode_cuci        ENUM('MANUAL','WASHER_DISINFECTOR','ULTRASONIK') NULL,
  dicuci_at          DATETIME     NULL,
  dicuci_oleh        BIGINT UNSIGNED NULL,
  kemasan            VARCHAR(30)  NULL,
  dikemas_at         DATETIME     NULL,
  dikemas_oleh       BIGINT UNSIGNED NULL,
  load_id            BIGINT UNSIGNED NULL,
  tgl_steril         DATETIME     NULL,
  kedaluwarsa        DATE         NULL,
  distribusi_id      BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_cssd_paket_status (status, set_id),
  KEY idx_cssd_paket_load (load_id),
  KEY idx_cssd_paket_exp (kedaluwarsa, status),
  CONSTRAINT fk_cssd_paket_set FOREIGN KEY (set_id) REFERENCES cssd_set(id),
  CONSTRAINT fk_cssd_paket_item FOREIGN KEY (penerimaan_item_id) REFERENCES cssd_penerimaan_item(id) ON DELETE SET NULL,
  CONSTRAINT fk_cssd_paket_asal FOREIGN KEY (asal_paket_id) REFERENCES cssd_paket(id),
  CONSTRAINT fk_cssd_paket_unit FOREIGN KEY (unit_asal_id) REFERENCES unit(id),
  CONSTRAINT fk_cssd_paket_kemasan FOREIGN KEY (kemasan) REFERENCES cssd_kemasan(kode),
  CONSTRAINT fk_cssd_paket_load FOREIGN KEY (load_id) REFERENCES cssd_load(id),
  CONSTRAINT fk_cssd_paket_dist FOREIGN KEY (distribusi_id) REFERENCES cssd_distribusi(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jejak status setiap paket (ketertelusuran untuk PPI).
CREATE TABLE IF NOT EXISTS cssd_paket_riwayat (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  paket_id    BIGINT UNSIGNED NOT NULL,
  waktu       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  status      VARCHAR(20)  NOT NULL,
  keterangan  VARCHAR(255) NULL,
  pengguna_id BIGINT UNSIGNED NULL,
  KEY idx_cssd_riwayat (paket_id, waktu),
  CONSTRAINT fk_cssd_riwayat_paket FOREIGN KEY (paket_id) REFERENCES cssd_paket(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Recall (penarikan) paket dari load yang indikator biologisnya gagal.
CREATE TABLE IF NOT EXISTS cssd_recall (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_recall    VARCHAR(30)  NOT NULL UNIQUE,
  load_id      BIGINT UNSIGNED NOT NULL,
  alasan       VARCHAR(255) NOT NULL,
  status       ENUM('TERBUKA','SELESAI') NOT NULL DEFAULT 'TERBUKA',
  tindak_lanjut VARCHAR(1000) NULL COMMENT 'mis. penelusuran pasien oleh Komite PPI',
  created_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  selesai_at   DATETIME     NULL,
  UNIQUE KEY uq_cssd_recall_load (load_id),
  CONSTRAINT fk_cssd_recall_load FOREIGN KEY (load_id) REFERENCES cssd_load(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cssd_recall_item (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  recall_id      BIGINT UNSIGNED NOT NULL,
  paket_id       BIGINT UNSIGNED NOT NULL,
  lokasi         ENUM('GUDANG_CSSD','UNIT') NOT NULL,
  unit_id        BIGINT UNSIGNED NULL COMMENT 'Unit penerima bila sudah didistribusikan',
  distribusi_id  BIGINT UNSIGNED NULL,
  status_kembali ENUM('BELUM','DIKEMBALIKAN','SUDAH_DIPAKAI') NOT NULL DEFAULT 'BELUM',
  ditangani_at   DATETIME     NULL,
  catatan        VARCHAR(255) NULL,
  UNIQUE KEY uq_cssd_recall_paket (recall_id, paket_id),
  CONSTRAINT fk_cssd_ri_recall FOREIGN KEY (recall_id) REFERENCES cssd_recall(id) ON DELETE CASCADE,
  CONSTRAINT fk_cssd_ri_paket FOREIGN KEY (paket_id) REFERENCES cssd_paket(id),
  CONSTRAINT fk_cssd_ri_unit FOREIGN KEY (unit_id) REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
