-- =============================================================================
-- 830 — SESI STOCK OPNAME & BERITA ACARA PEMUSNAHAN PERSEDIAAN (persediaan/opname.js, persediaan/pemusnahan.js)
--
--  SESI OPNAME  : satu sesi per unit (depo farmasi / gudang) yang masih berjalan. Saat dibuka, saldo buku tiap
--                 batch DIBEKUKAN (snapshot qty_buku + harga). Petugas mengisi hitung fisik; batch yang ditemukan
--                 di rak tapi tidak ada di buku boleh ditambahkan. Diajukan → disetujui pengguna LAIN ber-izin
--                 persediaan.setujui → selisih (fisik − buku saat snapshot) diterapkan ke stok BERJALAN sebagai
--                 mutasi PENYESUAIAN ref OPNAME (dijurnal otomatis oleh posting-stok: selisih kurang/lebih).
--                 Mutasi yang terjadi sesudah snapshot tidak hilang (yang diterapkan selisihnya, bukan angka mutlak).
--  PEMUSNAHAN   : BA pemusnahan (kedaluwarsa / rusak / recall) dengan metode, tempat, pihak ketiga & saksi.
--                 Narkotika/psikotropika wajib disaksikan pihak eksternal (Dinkes kab/kota atau Balai POM —
--                 Permenkes 3/2015). Disetujui pengguna LAIN → stok dikurangi (RUSAK_EXPIRED ref PEMUSNAHAN)
--                 → jurnal beban persediaan rusak otomatis.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS stok_opname_sesi (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_sesi         VARCHAR(30)  NOT NULL UNIQUE,
  unit_id         BIGINT UNSIGNED NOT NULL,
  tanggal         DATE         NOT NULL,
  cutoff_at       DATETIME     NOT NULL COMMENT 'Saat saldo buku dibekukan',
  cutoff_mutasi_id BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'id kartu stok terakhir saat snapshot — mutasi sesudahnya: id > nilai ini',
  jenis_barang    VARCHAR(20)  NULL COMMENT 'NULL = semua jenis',
  keterangan      VARCHAR(255) NULL,
  saksi           JSON         NULL COMMENT '[{nama, jabatan}] — penanda tangan BA',
  status          ENUM('DIHITUNG','DIAJUKAN','DISETUJUI','BATAL') NOT NULL DEFAULT 'DIHITUNG',
  dibuat_oleh     BIGINT UNSIGNED NULL,
  diajukan_oleh   BIGINT UNSIGNED NULL,
  diajukan_at     DATETIME     NULL,
  diputus_oleh    BIGINT UNSIGNED NULL,
  diputus_at      DATETIME     NULL,
  catatan_review  VARCHAR(255) NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_sos_unit (unit_id, status),
  KEY idx_sos_tanggal (tanggal),
  CONSTRAINT fk_sos_unit FOREIGN KEY (unit_id) REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stok_opname_item (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sesi_id       BIGINT UNSIGNED NOT NULL,
  barang_id     BIGINT UNSIGNED NOT NULL,
  no_batch      VARCHAR(40)  NOT NULL DEFAULT '-',
  expired_at    DATE         NULL,
  qty_buku      DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT 'Saldo buku saat snapshot',
  qty_fisik     DECIMAL(12,2) NULL COMMENT 'NULL = belum dihitung',
  selisih       DECIMAL(12,2) AS (IF(qty_fisik IS NULL, NULL, qty_fisik - qty_buku)) STORED,
  harga         DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Harga beli batch saat snapshot (penilaian BA)',
  baru          TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Batch ditemukan saat hitung (tidak ada di buku)',
  catatan       VARCHAR(255) NULL,
  dihitung_oleh BIGINT UNSIGNED NULL,
  dihitung_at   DATETIME     NULL,
  mutasi_id     BIGINT UNSIGNED NULL COMMENT 'Kartu stok penyesuaian saat disetujui',
  UNIQUE KEY uq_soi (sesi_id, barang_id, no_batch),
  KEY idx_soi_barang (barang_id),
  CONSTRAINT fk_soi_sesi FOREIGN KEY (sesi_id) REFERENCES stok_opname_sesi(id),
  CONSTRAINT fk_soi_barang FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT chk_soi_qty CHECK (qty_buku >= 0 AND (qty_fisik IS NULL OR qty_fisik >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stok_pemusnahan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_ba           VARCHAR(30)  NOT NULL UNIQUE,
  unit_id         BIGINT UNSIGNED NOT NULL,
  tanggal         DATE         NOT NULL COMMENT 'Tanggal pelaksanaan pemusnahan',
  metode          ENUM('INSINERASI','DIHANCURKAN','DILARUTKAN','DIKEMBALIKAN_PBF','PIHAK_KETIGA','LAINNYA') NOT NULL,
  tempat          VARCHAR(150) NULL,
  pihak_ketiga    VARCHAR(150) NULL COMMENT 'Pengolah limbah B3 berizin / PBF',
  saksi           JSON         NOT NULL COMMENT '[{nama, jabatan, instansi, eksternal}]',
  keterangan      VARCHAR(255) NULL,
  status          ENUM('DRAFT','DIAJUKAN','DISETUJUI','BATAL') NOT NULL DEFAULT 'DRAFT',
  dibuat_oleh     BIGINT UNSIGNED NULL,
  diajukan_oleh   BIGINT UNSIGNED NULL,
  diajukan_at     DATETIME     NULL,
  diputus_oleh    BIGINT UNSIGNED NULL,
  diputus_at      DATETIME     NULL,
  catatan_review  VARCHAR(255) NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_spm_unit (unit_id, status),
  KEY idx_spm_tanggal (tanggal),
  CONSTRAINT fk_spm_unit FOREIGN KEY (unit_id) REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stok_pemusnahan_item (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pemusnahan_id  BIGINT UNSIGNED NOT NULL,
  barang_id      BIGINT UNSIGNED NOT NULL,
  no_batch       VARCHAR(40)  NOT NULL DEFAULT '-',
  expired_at     DATE         NULL,
  qty            DECIMAL(12,2) NOT NULL,
  harga          DECIMAL(14,2) NOT NULL DEFAULT 0,
  alasan         ENUM('KEDALUWARSA','RUSAK','RECALL','LAINNYA') NOT NULL,
  keterangan     VARCHAR(255) NULL,
  mutasi_id      BIGINT UNSIGNED NULL,
  UNIQUE KEY uq_spi (pemusnahan_id, barang_id, no_batch),
  CONSTRAINT fk_spi_pm FOREIGN KEY (pemusnahan_id) REFERENCES stok_pemusnahan(id),
  CONSTRAINT fk_spi_barang FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT chk_spi_qty CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Izin persetujuan (peran bawaan; DB baru dari seeds/izin-peran/persediaan.js) --------------------------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'persediaan.setujui')
 WHERE kode IN ('KEPALA_FARMASI', 'LOGISTIK') AND NOT JSON_CONTAINS(izin, '"persediaan.setujui"') AND NOT JSON_CONTAINS(izin, '"*"');
