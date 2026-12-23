-- =============================================================================
--  100 — LOGISTIK & PENGADAAN UMUM + ASET & PEMELIHARAAN ALAT
-- =============================================================================
--  Keputusan desain:
--   * Barang non-medis (ATK, linen, rumah tangga, bahan gizi) TIDAK dibuat
--     tabel terpisah. Tabel `barang` diperluas (jenis NON_MEDIS/LINEN/GIZI)
--     sehingga stok, kartu stok (stok_mutasi), FEFO, dan opname memakai mesin
--     yang sama dengan farmasi — satu sumber kebenaran persediaan.
--   * Gudang = baris `unit` dengan jenis 'GUDANG' (gudang umum) atau 'FARMASI'
--     (gudang/depo farmasi). Ruangan peminta (RI, poli, dll.) juga bisa
--     memegang stok BHP hasil amprahan — `stok.unit_id` berlaku untuk unit apa pun.
--   * Pengadaan bersifat umum (RS swasta/BUMN/dll.): PR → PO → penerimaan →
--     faktur (hutang) → retur. Tidak ada konsep PBJ pemerintah / e-Katalog.
-- =============================================================================

-- ---- Perluasan enum (aditif — nilai lama tetap ada) --------------------------
ALTER TABLE unit MODIFY jenis ENUM('POLI','IGD','RAWAT_INAP','ICU','OK','LAB','RADIOLOGI','FARMASI','GIZI','KASIR','ADMISI','LAINNYA','GUDANG') NOT NULL;
ALTER TABLE barang MODIFY jenis ENUM('OBAT','ALKES','BMHP','NON_MEDIS','LINEN','GIZI') NOT NULL DEFAULT 'OBAT';

ALTER TABLE barang
  ADD COLUMN kategori_umum VARCHAR(60) NULL COMMENT 'Kategori barang non-medis: ATK, Kebersihan, Linen, Bahan makanan, ...' AFTER jenis,
  ADD COLUMN kelas_ven ENUM('V','E','N') NULL COMMENT 'Vital / Esensial / Non-esensial (analisis VEN)' AFTER is_kronis,
  ADD COLUMN lead_time_hari SMALLINT UNSIGNED NOT NULL DEFAULT 7 COMMENT 'Waktu tunggu pemesanan sampai barang datang' AFTER stok_minimum;

-- Gudang umum bawaan.
INSERT IGNORE INTO unit (kode, nama, jenis) VALUES ('GDU', 'Gudang Umum (Non-Medis)', 'GUDANG');

-- ---- Pemasok -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pemasok (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode               VARCHAR(20)  NOT NULL UNIQUE,
  nama               VARCHAR(150) NOT NULL,
  kategori           ENUM('PBF_OBAT','PBF_ALKES','UMUM','JASA') NOT NULL DEFAULT 'UMUM',
  npwp               VARCHAR(30)  NULL,
  alamat             VARCHAR(255) NULL,
  kota               VARCHAR(80)  NULL,
  telepon            VARCHAR(40)  NULL,
  email              VARCHAR(120) NULL,
  kontak_nama        VARCHAR(120) NULL,
  bank_nama          VARCHAR(60)  NULL,
  bank_rekening      VARCHAR(40)  NULL,
  bank_atas_nama     VARCHAR(120) NULL,
  termin_hari        SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  no_izin            VARCHAR(80)  NULL COMMENT 'Izin PBF / izin usaha',
  izin_berlaku       DATE         NULL,
  aktif              TINYINT(1)   NOT NULL DEFAULT 1,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at         DATETIME     NULL,
  KEY idx_pemasok_nama (nama)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Permintaan Pembelian (PR) ------------------------------------------------
CREATE TABLE IF NOT EXISTS logistik_pr (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_pr            VARCHAR(30)  NOT NULL UNIQUE,
  unit_id          BIGINT UNSIGNED NOT NULL COMMENT 'Unit pemohon',
  gudang_id        BIGINT UNSIGNED NOT NULL COMMENT 'Gudang/depo tujuan barang',
  tanggal          DATE         NOT NULL,
  dibutuhkan_tgl   DATE         NULL,
  justifikasi      VARCHAR(500) NOT NULL,
  status           ENUM('DRAFT','DIAJUKAN','DISETUJUI','DITOLAK','DIPROSES','SELESAI','BATAL') NOT NULL DEFAULT 'DRAFT',
  diajukan_at      DATETIME     NULL,
  diputus_by       BIGINT UNSIGNED NULL,
  diputus_at       DATETIME     NULL,
  catatan_putusan  VARCHAR(255) NULL,
  created_by       BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_pr_status (status, tanggal),
  CONSTRAINT fk_pr_unit   FOREIGN KEY (unit_id)   REFERENCES unit(id),
  CONSTRAINT fk_pr_gudang FOREIGN KEY (gudang_id) REFERENCES unit(id),
  CONSTRAINT fk_pr_user   FOREIGN KEY (created_by) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS logistik_pr_item (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pr_id            BIGINT UNSIGNED NOT NULL,
  barang_id        BIGINT UNSIGNED NOT NULL,
  qty              DECIMAL(12,2) NOT NULL,
  harga_perkiraan  DECIMAL(14,2) NOT NULL DEFAULT 0,
  catatan          VARCHAR(255) NULL,
  qty_po           DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT 'Jumlah yang sudah dibuatkan PO',
  UNIQUE KEY uq_pr_item (pr_id, barang_id),
  CONSTRAINT fk_pri_pr     FOREIGN KEY (pr_id)     REFERENCES logistik_pr(id) ON DELETE CASCADE,
  CONSTRAINT fk_pri_barang FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT chk_pri_qty CHECK (qty > 0 AND qty_po >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Purchase Order ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS logistik_po (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_po            VARCHAR(30)  NOT NULL UNIQUE,
  pr_id            BIGINT UNSIGNED NULL,
  pemasok_id       BIGINT UNSIGNED NOT NULL,
  gudang_id        BIGINT UNSIGNED NOT NULL,
  tanggal          DATE         NOT NULL,
  tanggal_kirim    DATE         NULL COMMENT 'Jadwal pengiriman yang diminta',
  termin_hari      SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  ppn_persen       DECIMAL(5,2) NOT NULL DEFAULT 11,
  subtotal         DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Setelah diskon baris (DPP)',
  ppn              DECIMAL(16,2) NOT NULL DEFAULT 0,
  total            DECIMAL(16,2) NOT NULL DEFAULT 0,
  status           ENUM('DRAFT','DITERBITKAN','SEBAGIAN','SELESAI','BATAL') NOT NULL DEFAULT 'DRAFT',
  catatan          VARCHAR(500) NULL,
  diterbitkan_by   BIGINT UNSIGNED NULL,
  diterbitkan_at   DATETIME     NULL,
  created_by       BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_po_status (status, tanggal),
  KEY idx_po_pemasok (pemasok_id),
  CONSTRAINT fk_po_pr      FOREIGN KEY (pr_id)      REFERENCES logistik_pr(id),
  CONSTRAINT fk_po_pemasok FOREIGN KEY (pemasok_id) REFERENCES pemasok(id),
  CONSTRAINT fk_po_gudang  FOREIGN KEY (gudang_id)  REFERENCES unit(id),
  CONSTRAINT chk_po_ppn CHECK (ppn_persen BETWEEN 0 AND 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS logistik_po_item (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  po_id            BIGINT UNSIGNED NOT NULL,
  pr_item_id       BIGINT UNSIGNED NULL,
  barang_id        BIGINT UNSIGNED NOT NULL,
  qty              DECIMAL(12,2) NOT NULL,
  harga            DECIMAL(14,2) NOT NULL COMMENT 'Harga satuan sebelum diskon (belum PPN)',
  diskon_persen    DECIMAL(5,2)  NOT NULL DEFAULT 0,
  qty_diterima     DECIMAL(12,2) NOT NULL DEFAULT 0,
  qty_retur        DECIMAL(12,2) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_po_item (po_id, barang_id),
  CONSTRAINT fk_poi_po     FOREIGN KEY (po_id)      REFERENCES logistik_po(id) ON DELETE CASCADE,
  CONSTRAINT fk_poi_pri    FOREIGN KEY (pr_item_id) REFERENCES logistik_pr_item(id) ON DELETE SET NULL,
  CONSTRAINT fk_poi_barang FOREIGN KEY (barang_id)  REFERENCES barang(id),
  CONSTRAINT chk_poi CHECK (qty > 0 AND harga >= 0 AND diskon_persen BETWEEN 0 AND 100 AND qty_diterima >= 0 AND qty_diterima <= qty)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Penerimaan barang (GRN) ---------------------------------------------------
CREATE TABLE IF NOT EXISTS logistik_penerimaan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_penerimaan    VARCHAR(30)  NOT NULL UNIQUE,
  po_id            BIGINT UNSIGNED NOT NULL,
  pemasok_id       BIGINT UNSIGNED NOT NULL,
  gudang_id        BIGINT UNSIGNED NOT NULL,
  tanggal          DATE         NOT NULL,
  no_surat_jalan   VARCHAR(60)  NULL,
  subtotal         DECIMAL(16,2) NOT NULL,
  ppn              DECIMAL(16,2) NOT NULL,
  total            DECIMAL(16,2) NOT NULL,
  catatan          VARCHAR(255) NULL,
  created_by       BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_grn_tanggal (tanggal),
  CONSTRAINT fk_grn_po      FOREIGN KEY (po_id)      REFERENCES logistik_po(id),
  CONSTRAINT fk_grn_pemasok FOREIGN KEY (pemasok_id) REFERENCES pemasok(id),
  CONSTRAINT fk_grn_gudang  FOREIGN KEY (gudang_id)  REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS logistik_penerimaan_item (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penerimaan_id    BIGINT UNSIGNED NOT NULL,
  po_item_id       BIGINT UNSIGNED NOT NULL,
  barang_id        BIGINT UNSIGNED NOT NULL,
  no_batch         VARCHAR(40)  NOT NULL DEFAULT '-',
  expired_at       DATE         NULL,
  qty              DECIMAL(12,2) NOT NULL,
  harga_net        DECIMAL(14,2) NOT NULL COMMENT 'Harga satuan setelah diskon, belum PPN',
  subtotal         DECIMAL(16,2) NOT NULL,
  qty_retur        DECIMAL(12,2) NOT NULL DEFAULT 0,
  KEY idx_grni_grn (penerimaan_id),
  CONSTRAINT fk_grni_grn    FOREIGN KEY (penerimaan_id) REFERENCES logistik_penerimaan(id) ON DELETE CASCADE,
  CONSTRAINT fk_grni_poi    FOREIGN KEY (po_item_id)    REFERENCES logistik_po_item(id),
  CONSTRAINT fk_grni_barang FOREIGN KEY (barang_id)     REFERENCES barang(id),
  CONSTRAINT chk_grni CHECK (qty > 0 AND qty_retur >= 0 AND qty_retur <= qty)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Faktur pemasok = dasar hutang usaha. Pembayaran hutang dicatat modul akuntansi.
CREATE TABLE IF NOT EXISTS faktur_pemasok (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penerimaan_id    BIGINT UNSIGNED NOT NULL UNIQUE,
  pemasok_id       BIGINT UNSIGNED NOT NULL,
  no_faktur        VARCHAR(60)  NOT NULL,
  tanggal_faktur   DATE         NOT NULL,
  jatuh_tempo      DATE         NOT NULL,
  dpp              DECIMAL(16,2) NOT NULL,
  ppn              DECIMAL(16,2) NOT NULL,
  total            DECIMAL(16,2) NOT NULL,
  retur_total      DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Nota kredit dari retur (termasuk PPN)',
  dibayar          DECIMAL(16,2) NOT NULL DEFAULT 0,
  status           ENUM('BELUM_LUNAS','SEBAGIAN','LUNAS') NOT NULL DEFAULT 'BELUM_LUNAS',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_faktur (pemasok_id, no_faktur),
  KEY idx_faktur_tempo (status, jatuh_tempo),
  CONSTRAINT fk_fak_grn     FOREIGN KEY (penerimaan_id) REFERENCES logistik_penerimaan(id),
  CONSTRAINT fk_fak_pemasok FOREIGN KEY (pemasok_id)    REFERENCES pemasok(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Retur ke pemasok ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS logistik_retur (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_retur         VARCHAR(30)  NOT NULL UNIQUE,
  penerimaan_id    BIGINT UNSIGNED NOT NULL,
  pemasok_id       BIGINT UNSIGNED NOT NULL,
  gudang_id        BIGINT UNSIGNED NOT NULL,
  tanggal          DATE         NOT NULL,
  alasan           VARCHAR(255) NOT NULL,
  subtotal         DECIMAL(16,2) NOT NULL,
  ppn              DECIMAL(16,2) NOT NULL,
  total            DECIMAL(16,2) NOT NULL COMMENT 'Nilai nota kredit',
  created_by       BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ret_grn     FOREIGN KEY (penerimaan_id) REFERENCES logistik_penerimaan(id),
  CONSTRAINT fk_ret_pemasok FOREIGN KEY (pemasok_id)    REFERENCES pemasok(id),
  CONSTRAINT fk_ret_gudang  FOREIGN KEY (gudang_id)     REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS logistik_retur_item (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  retur_id               BIGINT UNSIGNED NOT NULL,
  penerimaan_item_id     BIGINT UNSIGNED NOT NULL,
  barang_id              BIGINT UNSIGNED NOT NULL,
  no_batch               VARCHAR(40)  NOT NULL,
  qty                    DECIMAL(12,2) NOT NULL,
  harga_net              DECIMAL(14,2) NOT NULL,
  CONSTRAINT fk_reti_ret  FOREIGN KEY (retur_id)           REFERENCES logistik_retur(id) ON DELETE CASCADE,
  CONSTRAINT fk_reti_grni FOREIGN KEY (penerimaan_item_id) REFERENCES logistik_penerimaan_item(id),
  CONSTRAINT chk_reti CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Permintaan barang unit (amprahan) -------------------------------------------
CREATE TABLE IF NOT EXISTS logistik_amprahan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_amprahan      VARCHAR(30)  NOT NULL UNIQUE,
  unit_peminta_id  BIGINT UNSIGNED NOT NULL,
  gudang_id        BIGINT UNSIGNED NOT NULL,
  tanggal          DATE         NOT NULL,
  keperluan        VARCHAR(255) NULL,
  status           ENUM('DRAFT','DIAJUKAN','DISETUJUI','DITOLAK','DIDISTRIBUSI','DITERIMA','BATAL') NOT NULL DEFAULT 'DRAFT',
  diajukan_at      DATETIME     NULL,
  diputus_by       BIGINT UNSIGNED NULL,
  diputus_at       DATETIME     NULL,
  catatan_putusan  VARCHAR(255) NULL,
  didistribusi_by  BIGINT UNSIGNED NULL,
  didistribusi_at  DATETIME     NULL,
  diterima_by      BIGINT UNSIGNED NULL,
  diterima_at      DATETIME     NULL,
  created_by       BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_amp_status (status, tanggal),
  CONSTRAINT fk_amp_unit   FOREIGN KEY (unit_peminta_id) REFERENCES unit(id),
  CONSTRAINT fk_amp_gudang FOREIGN KEY (gudang_id)       REFERENCES unit(id),
  CONSTRAINT fk_amp_user   FOREIGN KEY (created_by)      REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS logistik_amprahan_item (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  amprahan_id      BIGINT UNSIGNED NOT NULL,
  barang_id        BIGINT UNSIGNED NOT NULL,
  qty_minta        DECIMAL(12,2) NOT NULL,
  qty_setuju       DECIMAL(12,2) NULL,
  qty_kirim        DECIMAL(12,2) NULL,
  qty_terima       DECIMAL(12,2) NULL,
  catatan          VARCHAR(255) NULL,
  UNIQUE KEY uq_amp_item (amprahan_id, barang_id),
  CONSTRAINT fk_ampi_amp    FOREIGN KEY (amprahan_id) REFERENCES logistik_amprahan(id) ON DELETE CASCADE,
  CONSTRAINT fk_ampi_barang FOREIGN KEY (barang_id)   REFERENCES barang(id),
  CONSTRAINT chk_ampi CHECK (qty_minta > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- ASET & PEMELIHARAAN ALAT -------------------------------------------------------
CREATE TABLE IF NOT EXISTS alat (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode                    VARCHAR(30)  NOT NULL UNIQUE COMMENT 'Kode inventaris (dicetak di label QR)',
  nama                    VARCHAR(150) NOT NULL,
  kategori                ENUM('ALKES','NON_MEDIS','IT','KENDARAAN','LAINNYA') NOT NULL DEFAULT 'ALKES',
  merk                    VARCHAR(80)  NULL,
  tipe                    VARCHAR(80)  NULL,
  no_seri                 VARCHAR(80)  NULL,
  no_izin_edar            VARCHAR(60)  NULL COMMENT 'AKL / AKD (alat kesehatan)',
  kelas_risiko            ENUM('A','B','C','D') NULL COMMENT 'Kelas risiko alkes (A rendah … D tinggi)',
  unit_id                 BIGINT UNSIGNED NULL COMMENT 'Lokasi / penanggung jawab',
  tanggal_perolehan       DATE         NULL,
  nilai_perolehan         DECIMAL(16,2) NOT NULL DEFAULT 0,
  sumber_perolehan        ENUM('PEMBELIAN','HIBAH','KSO','SEWA','LAINNYA') NOT NULL DEFAULT 'PEMBELIAN',
  pemasok_id              BIGINT UNSIGNED NULL,
  aset_id                 BIGINT UNSIGNED NULL COMMENT 'Tautan ke aset tetap akuntansi (tanpa FK — modul akuntansi terpisah)',
  garansi_sampai          DATE         NULL,
  status                  ENUM('BAIK','RUSAK_RINGAN','RUSAK_BERAT','DIPERBAIKI','DIHAPUS') NOT NULL DEFAULT 'BAIK',
  interval_pemeliharaan_hari SMALLINT UNSIGNED NULL COMMENT 'Pemeliharaan preventif berkala; NULL = tidak terjadwal',
  wajib_kalibrasi         TINYINT(1)   NOT NULL DEFAULT 0,
  interval_kalibrasi_bulan TINYINT UNSIGNED NOT NULL DEFAULT 12,
  catatan                 VARCHAR(500) NULL,
  created_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at              DATETIME     NULL,
  KEY idx_alat_unit (unit_id),
  KEY idx_alat_status (status),
  CONSTRAINT fk_alat_unit    FOREIGN KEY (unit_id)    REFERENCES unit(id),
  CONSTRAINT fk_alat_pemasok FOREIGN KEY (pemasok_id) REFERENCES pemasok(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pemeliharaan preventif & uji fungsi.
CREATE TABLE IF NOT EXISTS alat_pemeliharaan (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  alat_id       BIGINT UNSIGNED NOT NULL,
  jenis         ENUM('PREVENTIF','UJI_FUNGSI') NOT NULL,
  tanggal       DATE         NOT NULL,
  pelaksana     VARCHAR(120) NOT NULL,
  hasil         ENUM('BAIK','PERLU_PERBAIKAN') NOT NULL,
  catatan       VARCHAR(500) NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_apm_alat (alat_id, tanggal),
  CONSTRAINT fk_apm_alat FOREIGN KEY (alat_id) REFERENCES alat(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kalibrasi (sertifikat diunggah sebagai lampiran entitas 'alat_kalibrasi').
CREATE TABLE IF NOT EXISTS alat_kalibrasi (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  alat_id         BIGINT UNSIGNED NOT NULL,
  tanggal         DATE         NOT NULL,
  lembaga         VARCHAR(150) NOT NULL COMMENT 'Lembaga penguji/kalibrasi (mis. BPFK/LPFK atau laboratorium terakreditasi)',
  no_sertifikat   VARCHAR(80)  NULL,
  berlaku_sampai  DATE         NOT NULL,
  hasil           ENUM('LAIK','TIDAK_LAIK') NOT NULL,
  biaya           DECIMAL(14,2) NOT NULL DEFAULT 0,
  catatan         VARCHAR(500) NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_akal_alat (alat_id, berlaku_sampai),
  CONSTRAINT fk_akal_alat FOREIGN KEY (alat_id) REFERENCES alat(id),
  CONSTRAINT chk_akal CHECK (berlaku_sampai >= tanggal)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Perbaikan / work order.
CREATE TABLE IF NOT EXISTS alat_perbaikan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_wo           VARCHAR(30)  NOT NULL UNIQUE,
  alat_id         BIGINT UNSIGNED NOT NULL,
  unit_pelapor_id BIGINT UNSIGNED NULL,
  keluhan         VARCHAR(500) NOT NULL,
  prioritas       ENUM('RENDAH','SEDANG','TINGGI','DARURAT') NOT NULL DEFAULT 'SEDANG',
  status          ENUM('DILAPORKAN','DIKERJAKAN','MENUNGGU_SUKU_CADANG','SELESAI','TIDAK_BISA_DIPERBAIKI') NOT NULL DEFAULT 'DILAPORKAN',
  dilaporkan_by   BIGINT UNSIGNED NOT NULL,
  dilaporkan_at   DATETIME     NOT NULL,
  teknisi         VARCHAR(120) NULL,
  mulai_at        DATETIME     NULL,
  selesai_at      DATETIME     NULL,
  tindakan        VARCHAR(500) NULL,
  biaya           DECIMAL(14,2) NOT NULL DEFAULT 0,
  downtime_menit  INT UNSIGNED NULL COMMENT 'Lama alat tidak bisa dipakai (laporan → selesai)',
  KEY idx_wo_status (status, dilaporkan_at),
  KEY idx_wo_alat (alat_id),
  CONSTRAINT fk_wo_alat FOREIGN KEY (alat_id) REFERENCES alat(id),
  CONSTRAINT fk_wo_unit FOREIGN KEY (unit_pelapor_id) REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
