-- =============================================================================
--  080 — AKUNTANSI & KEUANGAN (SAK EP, basis akrual)
-- =============================================================================
--  - Bagan akun (COA) bertingkat + pemetaan akun untuk jurnal otomatis
--  - Jurnal (header + detail) dengan status & idempotensi sumber
--  - Buku pembantu: piutang, hutang, kas & bank, rekonsiliasi bank
--  - Aset tetap & penyusutan, periode & tutup buku
-- =============================================================================

-- Bagan akun. Kode bertingkat "1-1101". Hanya akun DETAIL (is_header=0) yang boleh dijurnal.
CREATE TABLE IF NOT EXISTS akun (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode              VARCHAR(20)  NOT NULL UNIQUE,
  nama              VARCHAR(150) NOT NULL,
  induk_id          BIGINT UNSIGNED NULL,
  level             TINYINT      NOT NULL DEFAULT 1,
  tipe              ENUM('ASET','LIABILITAS','EKUITAS','PENDAPATAN','BEBAN') NOT NULL,
  saldo_normal      ENUM('D','K') NOT NULL,
  -- Pengelompokan laporan keuangan (Laporan Posisi Keuangan / Laba Rugi)
  kategori          ENUM('ASET_LANCAR','ASET_TIDAK_LANCAR','LIABILITAS_PENDEK','LIABILITAS_PANJANG','EKUITAS','PKL',
                         'PENDAPATAN_USAHA','PENDAPATAN_LAIN','BEBAN_POKOK','BEBAN_USAHA','BEBAN_LAIN') NOT NULL,
  -- Laba rugi berdasarkan fungsi (SAK EP boleh "sifat" atau "fungsi")
  fungsi_beban      ENUM('POKOK_PELAYANAN','ADMINISTRASI_UMUM','LAIN') NULL,
  -- Klasifikasi arus kas metode tidak langsung
  arus_kas          ENUM('KAS','OPERASI','NONKAS','INVESTASI','PENDANAAN','LABA') NOT NULL DEFAULT 'OPERASI',
  is_header         TINYINT(1)   NOT NULL DEFAULT 0,
  aktif             TINYINT(1)   NOT NULL DEFAULT 1,
  keterangan        VARCHAR(255) NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_akun_induk (induk_id),
  KEY idx_akun_tipe (tipe, aktif),
  CONSTRAINT fk_akun_induk FOREIGN KEY (induk_id) REFERENCES akun(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pemetaan "kunci peristiwa" → akun. unit_id = 0 berarti berlaku untuk semua unit.
-- Contoh kunci: PENDAPATAN.TINDAKAN.RJ, PIUTANG.BPJS, KAS.TUNAI, HPP.OBAT, HUTANG.SUPPLIER
CREATE TABLE IF NOT EXISTS akun_pemetaan (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunci       VARCHAR(80)  NOT NULL,
  unit_id     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  akun_id     BIGINT UNSIGNED NOT NULL,
  keterangan  VARCHAR(255) NULL,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pemetaan (kunci, unit_id),
  CONSTRAINT fk_pemetaan_akun FOREIGN KEY (akun_id) REFERENCES akun(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Periode akuntansi bulanan. Periode TUTUP tidak bisa dijurnal.
CREATE TABLE IF NOT EXISTS periode_akuntansi (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tahun       SMALLINT     NOT NULL,
  bulan       TINYINT      NOT NULL,
  status      ENUM('BUKA','TUTUP') NOT NULL DEFAULT 'BUKA',
  ditutup_at  DATETIME     NULL,
  ditutup_by  BIGINT UNSIGNED NULL,
  UNIQUE KEY uq_periode (tahun, bulan),
  CONSTRAINT chk_periode_bulan CHECK (bulan BETWEEN 1 AND 12)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jurnal (header).
--  status : DRAFT → DIAJUKAN → POSTED  (atau DITOLAK)   ;  POSTED → DIBATALKAN (via jurnal pembalik)
--  sumber : MANUAL / TAGIHAN_FINAL / PEMBAYARAN / PEMBAYARAN_BATAL / HPP_RESEP / PENERIMAAN_FARMASI / ...
--  kunci_unik memastikan satu sumber hanya punya SATU jurnal aktif (idempotensi jurnal otomatis).
CREATE TABLE IF NOT EXISTS jurnal (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_jurnal        VARCHAR(30)  NOT NULL UNIQUE,
  tanggal          DATE         NOT NULL,
  jenis            ENUM('UMUM','OTOMATIS','PENYESUAIAN','PENUTUP','PEMBALIK','SALDO_AWAL') NOT NULL DEFAULT 'UMUM',
  sumber           VARCHAR(40)  NOT NULL DEFAULT 'MANUAL',
  ref_tipe         VARCHAR(40)  NULL,
  ref_id           BIGINT UNSIGNED NULL,
  keterangan       VARCHAR(255) NOT NULL,
  total            DECIMAL(16,2) NOT NULL DEFAULT 0,
  status           ENUM('DRAFT','DIAJUKAN','POSTED','DITOLAK','DIBATALKAN') NOT NULL DEFAULT 'DRAFT',
  dibuat_oleh      BIGINT UNSIGNED NULL,
  diajukan_at      DATETIME     NULL,
  disetujui_oleh   BIGINT UNSIGNED NULL,
  disetujui_at     DATETIME     NULL,
  catatan_review   VARCHAR(255) NULL,
  dibatalkan_oleh  BIGINT UNSIGNED NULL,
  dibatalkan_at    DATETIME     NULL,
  alasan_batal     VARCHAR(255) NULL,
  jurnal_asal_id   BIGINT UNSIGNED NULL COMMENT 'Untuk jurnal pembalik: jurnal yang dibalik',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  kunci_unik       VARCHAR(140) AS (IF(ref_id IS NOT NULL AND status IN ('DRAFT','DIAJUKAN','POSTED'), CONCAT(sumber, ':', ref_tipe, ':', ref_id), NULL)) STORED,
  UNIQUE KEY uq_jurnal_sumber (kunci_unik),
  KEY idx_jurnal_tanggal (status, tanggal),
  KEY idx_jurnal_ref (sumber, ref_tipe, ref_id),
  CONSTRAINT fk_jurnal_asal FOREIGN KEY (jurnal_asal_id) REFERENCES jurnal(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jurnal_detail (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jurnal_id    BIGINT UNSIGNED NOT NULL,
  urutan       SMALLINT     NOT NULL DEFAULT 0,
  akun_id      BIGINT UNSIGNED NOT NULL,
  unit_id      BIGINT UNSIGNED NULL COMMENT 'Pusat biaya / pendapatan',
  penjamin_id  BIGINT UNSIGNED NULL,
  debit        DECIMAL(16,2) NOT NULL DEFAULT 0,
  kredit       DECIMAL(16,2) NOT NULL DEFAULT 0,
  keterangan   VARCHAR(255) NULL,
  KEY idx_jd_jurnal (jurnal_id),
  KEY idx_jd_akun (akun_id, jurnal_id),
  KEY idx_jd_unit (unit_id),
  CONSTRAINT fk_jd_jurnal FOREIGN KEY (jurnal_id) REFERENCES jurnal(id) ON DELETE CASCADE,
  CONSTRAINT fk_jd_akun   FOREIGN KEY (akun_id)   REFERENCES akun(id),
  CONSTRAINT chk_jd_nilai CHECK (debit >= 0 AND kredit >= 0 AND NOT (debit > 0 AND kredit > 0) AND (debit > 0 OR kredit > 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kegagalan jurnal otomatis (mis. pemetaan akun belum diatur / periode tutup) — ditampilkan
-- di menu Posting Ulang agar bisa diperbaiki & diposting ulang.
CREATE TABLE IF NOT EXISTS akuntansi_posting_gagal (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sumber      VARCHAR(40)  NOT NULL,
  ref_tipe    VARCHAR(40)  NOT NULL,
  ref_id      BIGINT UNSIGNED NOT NULL,
  pesan       VARCHAR(500) NOT NULL,
  payload     JSON         NULL,
  selesai     TINYINT(1)   NOT NULL DEFAULT 0,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_gagal (sumber, ref_tipe, ref_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pengaturan akuntansi (persentase CKPN, data auditor per tahun, termin hutang, dsb.)
CREATE TABLE IF NOT EXISTS akuntansi_pengaturan (
  kunci       VARCHAR(60)  NOT NULL PRIMARY KEY,
  nilai       JSON         NOT NULL,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- PIUTANG (buku pembantu). Satu tagihan → maks 2 piutang: porsi PASIEN & porsi PENJAMIN.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS piutang (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tagihan_id    BIGINT UNSIGNED NULL,
  porsi         ENUM('PASIEN','PENJAMIN','LAIN') NOT NULL,
  penjamin_id   BIGINT UNSIGNED NULL,
  pasien_id     BIGINT UNSIGNED NULL,
  akun_id       BIGINT UNSIGNED NOT NULL COMMENT 'Akun piutang saat ini (berpindah mengikuti status klaim BPJS)',
  tanggal       DATE         NOT NULL,
  jatuh_tempo   DATE         NULL,
  nominal       DECIMAL(16,2) NOT NULL,
  terbayar      DECIMAL(16,2) NOT NULL DEFAULT 0,
  dihapus       DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Selisih / penghapusan (mis. selisih tarif klaim)',
  status        ENUM('TERBUKA','LUNAS','BATAL') NOT NULL DEFAULT 'TERBUKA',
  status_klaim  ENUM('BELUM_DIAJUKAN','DIAJUKAN','PENDING','DISPUTE','DIBAYAR','TIDAK_LAYAK') NULL,
  klaim_ref     VARCHAR(60)  NULL,
  keterangan    VARCHAR(255) NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  sisa          DECIMAL(16,2) AS (nominal - terbayar - dihapus) STORED,
  UNIQUE KEY uq_piutang_tagihan (tagihan_id, porsi),
  KEY idx_piutang_status (status, penjamin_id, tanggal),
  CONSTRAINT fk_piutang_akun FOREIGN KEY (akun_id) REFERENCES akun(id),
  CONSTRAINT fk_piutang_tagihan FOREIGN KEY (tagihan_id) REFERENCES tagihan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS piutang_pembayaran (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  piutang_id     BIGINT UNSIGNED NOT NULL,
  tanggal        DATE         NOT NULL,
  jumlah         DECIMAL(16,2) NOT NULL,
  pembayaran_id  BIGINT UNSIGNED NULL COMMENT 'Pembayaran kasir (porsi pasien)',
  jurnal_id      BIGINT UNSIGNED NULL,
  referensi      VARCHAR(80)  NULL,
  batal          TINYINT(1)   NOT NULL DEFAULT 0,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pp_piutang (piutang_id),
  UNIQUE KEY uq_pp_kasir (pembayaran_id),
  CONSTRAINT fk_pp_piutang FOREIGN KEY (piutang_id) REFERENCES piutang(id),
  CONSTRAINT chk_pp_jumlah CHECK (jumlah > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- KAS & BANK
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rekening_kas (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode          VARCHAR(20)  NOT NULL UNIQUE,
  nama          VARCHAR(120) NOT NULL,
  jenis         ENUM('KAS','BANK') NOT NULL,
  nama_bank     VARCHAR(80)  NULL,
  no_rekening   VARCHAR(40)  NULL,
  akun_id       BIGINT UNSIGNED NOT NULL UNIQUE,
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  CONSTRAINT fk_rek_akun FOREIGN KEY (akun_id) REFERENCES akun(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS transaksi_kas (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_bukti            VARCHAR(30)  NOT NULL UNIQUE,
  tanggal             DATE         NOT NULL,
  jenis               ENUM('MASUK','KELUAR','TRANSFER') NOT NULL,
  rekening_id         BIGINT UNSIGNED NOT NULL,
  rekening_tujuan_id  BIGINT UNSIGNED NULL,
  akun_lawan_id       BIGINT UNSIGNED NULL,
  unit_id             BIGINT UNSIGNED NULL,
  jumlah              DECIMAL(16,2) NOT NULL,
  keterangan          VARCHAR(255) NOT NULL,
  jurnal_id           BIGINT UNSIGNED NULL,
  created_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_tk_tanggal (rekening_id, tanggal),
  CONSTRAINT fk_tk_rek  FOREIGN KEY (rekening_id) REFERENCES rekening_kas(id),
  CONSTRAINT fk_tk_rek2 FOREIGN KEY (rekening_tujuan_id) REFERENCES rekening_kas(id),
  CONSTRAINT fk_tk_akun FOREIGN KEY (akun_lawan_id) REFERENCES akun(id),
  CONSTRAINT chk_tk_jumlah CHECK (jumlah > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Mutasi rekening koran (diimpor dari CSV bank) untuk rekonsiliasi.
--  debit = uang keluar dari rekening (sudut pandang bank), kredit = uang masuk.
CREATE TABLE IF NOT EXISTS mutasi_bank (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  rekening_id       BIGINT UNSIGNED NOT NULL,
  tanggal           DATE         NOT NULL,
  keterangan        VARCHAR(255) NOT NULL,
  debit             DECIMAL(16,2) NOT NULL DEFAULT 0,
  kredit            DECIMAL(16,2) NOT NULL DEFAULT 0,
  jurnal_detail_id  BIGINT UNSIGNED NULL UNIQUE,
  impor_batch       VARCHAR(40)  NULL,
  hash_baris        CHAR(40)     NOT NULL COMMENT 'Cegah baris yang sama diimpor dua kali',
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mutasi_hash (rekening_id, hash_baris),
  KEY idx_mutasi_tgl (rekening_id, tanggal),
  CONSTRAINT fk_mb_rek FOREIGN KEY (rekening_id) REFERENCES rekening_kas(id),
  CONSTRAINT fk_mb_jd  FOREIGN KEY (jurnal_detail_id) REFERENCES jurnal_detail(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- HUTANG (buku pembantu)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS hutang (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_hutang     VARCHAR(30)  NOT NULL UNIQUE,
  sumber        ENUM('FARMASI','LOGISTIK','MANUAL','LAIN') NOT NULL,
  ref_tipe      VARCHAR(40)  NULL,
  ref_id        BIGINT UNSIGNED NULL,
  pemasok       VARCHAR(150) NOT NULL,
  no_faktur     VARCHAR(60)  NULL,
  tanggal       DATE         NOT NULL,
  jatuh_tempo   DATE         NOT NULL,
  nominal       DECIMAL(16,2) NOT NULL,
  terbayar      DECIMAL(16,2) NOT NULL DEFAULT 0,
  akun_id       BIGINT UNSIGNED NOT NULL,
  status        ENUM('TERBUKA','LUNAS','BATAL') NOT NULL DEFAULT 'TERBUKA',
  keterangan    VARCHAR(255) NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  sisa          DECIMAL(16,2) AS (nominal - terbayar) STORED,
  UNIQUE KEY uq_hutang_ref (ref_tipe, ref_id),
  KEY idx_hutang_status (status, jatuh_tempo),
  CONSTRAINT fk_hutang_akun FOREIGN KEY (akun_id) REFERENCES akun(id),
  CONSTRAINT chk_hutang_nominal CHECK (nominal > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hutang_pembayaran (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  hutang_id    BIGINT UNSIGNED NOT NULL,
  tanggal      DATE         NOT NULL,
  jumlah       DECIMAL(16,2) NOT NULL,
  rekening_id  BIGINT UNSIGNED NOT NULL,
  jurnal_id    BIGINT UNSIGNED NULL,
  referensi    VARCHAR(80)  NULL,
  created_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_hp_hutang (hutang_id),
  CONSTRAINT fk_hp_hutang FOREIGN KEY (hutang_id) REFERENCES hutang(id),
  CONSTRAINT fk_hp_rek FOREIGN KEY (rekening_id) REFERENCES rekening_kas(id),
  CONSTRAINT chk_hp_jumlah CHECK (jumlah > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- ASET TETAP & PENYUSUTAN
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS aset_tetap (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode               VARCHAR(30)  NOT NULL UNIQUE,
  nama               VARCHAR(200) NOT NULL,
  kelompok           ENUM('TANAH','GEDUNG','ALAT_MEDIS','ALAT_NON_MEDIS','KENDARAAN','INVENTARIS','TAKBERWUJUD') NOT NULL,
  tanggal_perolehan  DATE         NOT NULL,
  harga_perolehan    DECIMAL(16,2) NOT NULL,
  nilai_residu       DECIMAL(16,2) NOT NULL DEFAULT 0,
  umur_bulan         SMALLINT     NOT NULL DEFAULT 0 COMMENT '0 untuk tanah (tidak disusutkan)',
  metode             ENUM('GARIS_LURUS','SALDO_MENURUN') NOT NULL DEFAULT 'GARIS_LURUS',
  unit_id            BIGINT UNSIGNED NULL,
  lokasi             VARCHAR(120) NULL,
  merk               VARCHAR(80)  NULL,
  no_seri            VARCHAR(80)  NULL,
  status             ENUM('AKTIF','DILEPAS') NOT NULL DEFAULT 'AKTIF',
  tanggal_pelepasan  DATE         NULL,
  nilai_pelepasan    DECIMAL(16,2) NULL,
  jurnal_perolehan_id BIGINT UNSIGNED NULL,
  jurnal_pelepasan_id BIGINT UNSIGNED NULL,
  keterangan         VARCHAR(255) NULL,
  created_by         BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_aset_kelompok (kelompok, status),
  CONSTRAINT chk_aset_nilai CHECK (harga_perolehan > 0 AND nilai_residu >= 0 AND nilai_residu < harga_perolehan)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS aset_penyusutan (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  aset_id     BIGINT UNSIGNED NOT NULL,
  tahun       SMALLINT     NOT NULL,
  bulan       TINYINT      NOT NULL,
  nilai       DECIMAL(16,2) NOT NULL,
  akumulasi   DECIMAL(16,2) NOT NULL,
  nilai_buku  DECIMAL(16,2) NOT NULL,
  jurnal_id   BIGINT UNSIGNED NULL,
  UNIQUE KEY uq_penyusutan (aset_id, tahun, bulan),
  CONSTRAINT fk_peny_aset FOREIGN KEY (aset_id) REFERENCES aset_tetap(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
