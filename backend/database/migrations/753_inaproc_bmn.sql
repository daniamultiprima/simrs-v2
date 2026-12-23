-- =============================================================================
--  753 — PENGADAAN & ASET PEMERINTAH (N3-19): impor pesanan e-Katalog v6 / INAPROC → PO logistik,
--        ekspor data aset tetap & mutasi untuk SAKTI / SIMAK-BMN.
--
--  Dasar: Perpres 16/2018 jo. 12/2021 (PBJ pemerintah; e-purchasing katalog elektronik),
--         Keputusan Kepala LKPP 177/2024 (Katalog Elektronik versi 6),
--         PMK 181/PMK.06/2016 (penatausahaan BMN; NUP), PMK 29/PMK.06/2010 (penggolongan & kodefikasi BMN),
--         PMK 215/PMK.05/2016 jo. PMK 171/2021 (SAKTI).
--  TIDAK ADA API publik INAPROC/SAKTI untuk SIMRS → pertukaran data lewat berkas CSV/XLSX.
--  ASUMSI FORMAT (dicatat juga di kepala berkas modules/logistik/inaproc.service.js & bmn.service.js):
--   * Ekspor pesanan e-Katalog tidak terdokumentasi publik → nama kolom diatur lewat PROFIL PEMETAAN.
--   * Kode barang BMN = 10 digit (golongan 1, bidang 2, kelompok 2, subkelompok 2, sub-subkelompok 3),
--     disimpan bertitik "3.05.01.04.001". NUP unik per kode barang (per satker).
--   * Kode transaksi SIMAK-BMN (100/101/202/203/301) adalah ASUMSI dan dapat diubah di tabel
--     bmn_kode_transaksi (menu BMN → Kode transaksi).
-- =============================================================================
SET NAMES utf8mb4;

-- ---- INAPROC: profil pemetaan kolom berkas ekspor pesanan -------------------------------
CREATE TABLE IF NOT EXISTS inaproc_profil (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama         VARCHAR(80)  NOT NULL,
  kolom        JSON         NOT NULL COMMENT '{ no_paket: ["nomor paket", ...], kode_produk: [...], ... } — alias judul kolom',
  bawaan       TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Profil bawaan sistem (tidak bisa dihapus)',
  catatan      VARCHAR(255) NULL,
  created_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_inaproc_profil_nama (nama)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO inaproc_profil (nama, kolom, bawaan, catatan) VALUES (
  'e-Katalog v6 (bawaan)',
  JSON_OBJECT(
    'no_paket',     JSON_ARRAY('nomor paket', 'no paket', 'id paket', 'kode paket', 'nomor pesanan', 'no pesanan', 'id pesanan', 'order id', 'nomor transaksi'),
    'tanggal',      JSON_ARRAY('tanggal paket', 'tanggal pesanan', 'tanggal pemesanan', 'tanggal transaksi', 'tanggal buat', 'tanggal'),
    'penyedia',     JSON_ARRAY('nama penyedia', 'penyedia', 'nama vendor', 'vendor', 'nama toko', 'toko', 'nama perusahaan penyedia'),
    'kode_produk',  JSON_ARRAY('id produk', 'kode produk', 'product id', 'id produk katalog', 'kode barang penyedia', 'sku'),
    'nama_produk',  JSON_ARRAY('nama produk', 'produk', 'nama barang', 'product name'),
    'qty',          JSON_ARRAY('kuantitas', 'jumlah', 'qty', 'kuantitas produk', 'jumlah barang', 'volume'),
    'satuan',       JSON_ARRAY('satuan', 'satuan produk', 'unit'),
    'harga_satuan', JSON_ARRAY('harga satuan', 'harga produk', 'harga', 'harga satuan produk', 'unit price'),
    'ongkir',       JSON_ARRAY('ongkos kirim', 'ongkir', 'biaya kirim', 'biaya pengiriman'),
    'total',        JSON_ARRAY('total harga', 'total', 'subtotal', 'jumlah harga', 'total harga produk')
  ),
  1,
  'Tebakan nama kolom umum ekspor pesanan e-Katalog v6 — format resmi tidak dipublikasikan; sesuaikan bila berbeda.'
);

-- ---- INAPROC: pemetaan produk katalog → barang SIMRS --------------------------------------
CREATE TABLE IF NOT EXISTS inaproc_peta_produk (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode_produk     VARCHAR(80)  NOT NULL COMMENT 'ID/kode produk pada katalog elektronik',
  penyedia_kunci  VARCHAR(150) NOT NULL DEFAULT '' COMMENT 'Nama penyedia ternormalisasi; "" = berlaku untuk semua penyedia',
  barang_id       BIGINT UNSIGNED NOT NULL,
  faktor          DECIMAL(12,4) NOT NULL DEFAULT 1 COMMENT 'qty katalog × faktor = qty satuan barang SIMRS (harga dibagi faktor)',
  nama_produk     VARCHAR(255) NULL COMMENT 'Nama produk katalog (informasi)',
  catatan         VARCHAR(255) NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_inaproc_produk (kode_produk, penyedia_kunci),
  KEY idx_inaproc_produk_barang (barang_id),
  CONSTRAINT fk_inaproc_produk_barang FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT chk_inaproc_produk_faktor CHECK (faktor > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- INAPROC: pemetaan penyedia katalog → pemasok SIMRS --------------------------------
CREATE TABLE IF NOT EXISTS inaproc_peta_penyedia (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penyedia_kunci  VARCHAR(150) NOT NULL COMMENT 'Nama penyedia ternormalisasi (huruf kecil, spasi tunggal, tanpa tanda baca)',
  penyedia_nama   VARCHAR(200) NOT NULL,
  pemasok_id      BIGINT UNSIGNED NOT NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_inaproc_penyedia (penyedia_kunci),
  CONSTRAINT fk_inaproc_penyedia_pemasok FOREIGN KEY (pemasok_id) REFERENCES pemasok(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- INAPROC: riwayat impor (satu baris per berkas yang diproses) -----------------------
CREATE TABLE IF NOT EXISTS inaproc_impor (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama_berkas   VARCHAR(255) NOT NULL,
  profil_id     BIGINT UNSIGNED NULL,
  gudang_id     BIGINT UNSIGNED NOT NULL,
  ppn_persen    DECIMAL(5,2) NOT NULL,
  harga_termasuk_ppn TINYINT(1) NOT NULL DEFAULT 1,
  jumlah_paket  INT          NOT NULL DEFAULT 0,
  berhasil      INT          NOT NULL DEFAULT 0,
  gagal         INT          NOT NULL DEFAULT 0,
  hasil         JSON         NULL COMMENT 'Ringkasan per paket: { no_paket, status, po, pesan }',
  created_by    BIGINT UNSIGNED NOT NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_inaproc_impor_waktu (created_at),
  CONSTRAINT fk_inaproc_impor_profil FOREIGN KEY (profil_id) REFERENCES inaproc_profil(id) ON DELETE SET NULL,
  CONSTRAINT fk_inaproc_impor_gudang FOREIGN KEY (gudang_id) REFERENCES unit(id),
  CONSTRAINT fk_inaproc_impor_user FOREIGN KEY (created_by) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- INAPROC: nomor paket yang sudah menjadi PO (cegah impor ganda) ---------------------
CREATE TABLE IF NOT EXISTS inaproc_paket (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_paket        VARCHAR(80)  NOT NULL,
  impor_id        BIGINT UNSIGNED NULL,
  po_id           BIGINT UNSIGNED NULL COMMENT 'NULL = sedang diproses (klaim); diisi setelah PO dibuat',
  penyedia_nama   VARCHAR(200) NULL,
  tanggal_paket   DATE         NULL,
  jumlah_baris    INT          NOT NULL DEFAULT 0,
  total_katalog   DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Σ qty × harga katalog (tanpa ongkir)',
  ongkir          DECIMAL(16,2) NOT NULL DEFAULT 0,
  created_by      BIGINT UNSIGNED NOT NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_inaproc_paket (no_paket),
  KEY idx_inaproc_paket_po (po_id),
  CONSTRAINT fk_inaproc_paket_impor FOREIGN KEY (impor_id) REFERENCES inaproc_impor(id) ON DELETE SET NULL,
  CONSTRAINT fk_inaproc_paket_po FOREIGN KEY (po_id) REFERENCES logistik_po(id),
  CONSTRAINT fk_inaproc_paket_user FOREIGN KEY (created_by) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- BMN: data penatausahaan per aset tetap (tanpa mengubah aset_tetap) -------------------
CREATE TABLE IF NOT EXISTS bmn_aset (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  aset_id       BIGINT UNSIGNED NOT NULL,
  kode_barang   VARCHAR(14)  NOT NULL COMMENT 'Kode barang BMN 10 digit bertitik, mis. 3.05.01.04.001',
  nup           INT UNSIGNED NOT NULL COMMENT 'Nomor Urut Pendaftaran (unik per kode barang)',
  kondisi       ENUM('B','RR','RB') NOT NULL DEFAULT 'B' COMMENT 'Baik / Rusak Ringan / Rusak Berat',
  kode_lokasi   VARCHAR(40)  NULL COMMENT 'Kode lokasi/ruang (DBR)',
  ruang         VARCHAR(120) NULL,
  merk_tipe     VARCHAR(150) NULL,
  keterangan    VARCHAR(255) NULL,
  created_by    BIGINT UNSIGNED NULL,
  updated_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_bmn_aset (aset_id),
  UNIQUE KEY uq_bmn_nup (kode_barang, nup),
  CONSTRAINT fk_bmn_aset FOREIGN KEY (aset_id) REFERENCES aset_tetap(id),
  CONSTRAINT chk_bmn_nup CHECK (nup >= 1 AND nup <= 999999)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- BMN: mutasi yang dicatat manual (perolehan & penghapusan diturunkan dari aset_tetap) ----
CREATE TABLE IF NOT EXISTS bmn_mutasi (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  aset_id           BIGINT UNSIGNED NOT NULL,
  jenis             ENUM('SALDO_AWAL','PINDAH_LOKASI','UBAH_KONDISI','KOREKSI_NILAI') NOT NULL,
  tanggal           DATE         NOT NULL,
  nilai             DECIMAL(16,2) NULL COMMENT 'SALDO_AWAL: nilai; KOREKSI_NILAI: selisih (+/-)',
  kondisi_lama      ENUM('B','RR','RB') NULL,
  kondisi_baru      ENUM('B','RR','RB') NULL,
  lokasi_lama       VARCHAR(40)  NULL,
  ruang_lama        VARCHAR(120) NULL,
  lokasi_baru       VARCHAR(40)  NULL,
  ruang_baru        VARCHAR(120) NULL,
  no_dokumen        VARCHAR(80)  NULL,
  keterangan        VARCHAR(255) NULL,
  created_by        BIGINT UNSIGNED NOT NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_bmn_mutasi_tanggal (tanggal),
  KEY idx_bmn_mutasi_aset (aset_id, tanggal),
  CONSTRAINT fk_bmn_mutasi_aset FOREIGN KEY (aset_id) REFERENCES aset_tetap(id),
  CONSTRAINT fk_bmn_mutasi_user FOREIGN KEY (created_by) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- BMN: kode transaksi SIMAK-BMN/SAKTI per jenis mutasi (ASUMSI, dapat diubah) -----------
CREATE TABLE IF NOT EXISTS bmn_kode_transaksi (
  jenis       VARCHAR(20)  NOT NULL PRIMARY KEY,
  kode        VARCHAR(10)  NOT NULL DEFAULT '' COMMENT 'Kosong = tidak diekspor sebagai transaksi (mis. pindah ruang = pembaruan DBR)',
  uraian      VARCHAR(150) NOT NULL,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO bmn_kode_transaksi (jenis, kode, uraian) VALUES
  ('SALDO_AWAL',    '100', 'Saldo awal'),
  ('PEROLEHAN',     '101', 'Pembelian / perolehan'),
  ('UBAH_KONDISI',  '202', 'Perubahan kondisi'),
  ('KOREKSI_NILAI', '203', 'Koreksi nilai'),
  ('PINDAH_LOKASI', '',    'Pindah ruang (pembaruan DBR, bukan transaksi neraca)'),
  ('PENGHAPUSAN',   '301', 'Penghapusan');

-- ---- Izin peran bawaan (database baru: seeds/izin-peran/pengadaan-pemerintah.js) ----------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pengadaan_pemerintah.lihat') WHERE kode IN ('LOGISTIK', 'KEUANGAN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"pengadaan_pemerintah.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pengadaan_pemerintah.inaproc') WHERE kode IN ('LOGISTIK') AND NOT JSON_CONTAINS(izin, '"pengadaan_pemerintah.inaproc"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pengadaan_pemerintah.bmn') WHERE kode IN ('KEUANGAN') AND NOT JSON_CONTAINS(izin, '"pengadaan_pemerintah.bmn"') AND NOT JSON_CONTAINS(izin, '"*"');
