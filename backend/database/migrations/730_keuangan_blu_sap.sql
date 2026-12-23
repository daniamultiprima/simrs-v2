-- =============================================================================
-- 730 — KEUANGAN BLU/BLUD: LAPORAN KEUANGAN BASIS SAP & SP3B (N1-14)
--
-- Dasar:
--  - PP 71/2010 Standar Akuntansi Pemerintahan berbasis akrual (PSAP 01): komponen LK = LRA,
--    Laporan Perubahan SAL, Neraca, LO, LAK, LPE, CaLK.
--  - PMK 220/PMK.05/2016 Sistem Akuntansi & Pelaporan Keuangan BLU: BLU menyusun LK berbasis SAK
--    dan LK berbasis SAP untuk dikonsolidasikan ke LK Kementerian/Lembaga (aplikasi SAKTI).
--  - Permendagri 79/2018 BLUD: Ps. 44(2) LK BLUD = LRA, neraca, LO, LPE, CaLK; Ps. 69 laporan
--    pendapatan-belanja berkala + permintaan pengesahan (SP3B) ke PPKD; Permendagri 77/2020 (SP2B).
--
-- Prinsip: TANPA input ganda. Semua laporan SAP diturunkan dari jurnal SAK EP yang sudah ada:
--  - LO & Neraca  : saldo akun SAK → pos SAP lewat pemetaan (akrual).
--  - LRA, LAK, SAL: arus kas per jurnal (baris akun kas) dialokasikan ke akun lawan, lalu ke pos LRA.
-- Fitur aktif bila Pengaturan "bentuk pengelolaan keuangan" = BLU / BLUD (akuntansi_pengaturan
-- kunci `bentuk_pengelolaan`; bawaan SWASTA = nonaktif).
--
-- `kode_resmi` (BAS PMK untuk SAKTI / kode rekening Permendagri 90/2019 untuk SIPD-BLUD) SENGAJA
-- dikosongkan: kodefikasi resmi berubah lewat keputusan Dirjen/Mendagri — diisi RS di layar
-- Pemetaan SAP sebelum ekspor. Struktur pos mengikuti PSAP (bukan kode resmi).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS sap_pos (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode        VARCHAR(40)  NOT NULL COMMENT 'Kode internal pos, mis. LRA.BLJ.PEGAWAI',
  kode_resmi  VARCHAR(40)  NULL COMMENT 'Kode rekening BAS (SAKTI) / Permendagri 90/2019 (SIPD-BLUD) — diisi RS',
  nama        VARCHAR(150) NOT NULL,
  laporan     ENUM('LRA','LO','NERACA') NOT NULL,
  kelompok    ENUM('PENDAPATAN','BELANJA_OPERASI','BELANJA_MODAL','PEMBIAYAAN','NON_ANGGARAN',
                   'PENDAPATAN_LO','BEBAN','NONOP','LUAR_BIASA',
                   'ASET_LANCAR','INVESTASI','ASET_TETAP','ASET_LAINNYA','KEWAJIBAN_PENDEK','KEWAJIBAN_PANJANG','EKUITAS') NOT NULL,
  urutan      SMALLINT     NOT NULL DEFAULT 0,
  bawaan      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = pos standar (tidak bisa dihapus)',
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  keterangan  VARCHAR(255) NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_sap_pos_kode (kode),
  KEY idx_sap_pos_laporan (laporan, kelompok, urutan)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pemetaan eksplisit akun SAK EP → pos SAP. Akun tanpa baris di sini memakai pemetaan BAWAAN
-- (aturan di modules/blu/sap.pos.js). NULL pada baris eksplisit = akun tidak masuk laporan tsb.
CREATE TABLE IF NOT EXISTS sap_pemetaan (
  akun_id        BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  lra_pos_id     BIGINT UNSIGNED NULL COMMENT 'Arus kas lawan akun ini → pos LRA (NULL = tidak masuk LRA)',
  lo_pos_id      BIGINT UNSIGNED NULL COMMENT 'Akun pendapatan/beban → pos LO',
  neraca_pos_id  BIGINT UNSIGNED NULL COMMENT 'Akun aset/kewajiban/ekuitas → pos Neraca',
  keterangan     VARCHAR(255) NULL,
  updated_by     BIGINT UNSIGNED NULL,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_sappeta_akun   FOREIGN KEY (akun_id)       REFERENCES akun(id) ON DELETE CASCADE,
  CONSTRAINT fk_sappeta_lra    FOREIGN KEY (lra_pos_id)    REFERENCES sap_pos(id),
  CONSTRAINT fk_sappeta_lo     FOREIGN KEY (lo_pos_id)     REFERENCES sap_pos(id),
  CONSTRAINT fk_sappeta_neraca FOREIGN KEY (neraca_pos_id) REFERENCES sap_pos(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- SP3B (Surat Permintaan Pengesahan Pendapatan, Belanja & Pembiayaan BLU/BLUD) — snapshot realisasi
-- kas per periode. Alur: DRAFT → DIAJUKAN → DISAHKAN (nomor & tanggal SP2B dari PPKD/KPPN dicatat)
-- atau DIKEMBALIKAN (diperbaiki lalu diajukan ulang). Periode SP3B aktif tidak boleh tumpang tindih.
CREATE TABLE IF NOT EXISTS sap_sp3b (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nomor               VARCHAR(40)   NOT NULL,
  bentuk              ENUM('BLU','BLUD') NOT NULL,
  dari                DATE          NOT NULL,
  sampai              DATE          NOT NULL,
  status              ENUM('DRAFT','DIAJUKAN','DISAHKAN','DIKEMBALIKAN','BATAL') NOT NULL DEFAULT 'DRAFT',
  ringkasan           JSON          NOT NULL COMMENT 'Snapshot rincian per pos LRA saat dihitung/diajukan',
  saldo_awal          DECIMAL(16,2) NOT NULL DEFAULT 0,
  total_pendapatan    DECIMAL(16,2) NOT NULL DEFAULT 0,
  total_belanja       DECIMAL(16,2) NOT NULL DEFAULT 0,
  pembiayaan_neto     DECIMAL(16,2) NOT NULL DEFAULT 0,
  non_anggaran_neto   DECIMAL(16,2) NOT NULL DEFAULT 0,
  saldo_akhir         DECIMAL(16,2) NOT NULL DEFAULT 0,
  sp2b_nomor          VARCHAR(60)   NULL,
  sp2b_tanggal        DATE          NULL,
  catatan             VARCHAR(500)  NULL,
  dibuat_oleh         BIGINT UNSIGNED NOT NULL,
  dihitung_at         DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  diajukan_oleh       BIGINT UNSIGNED NULL,
  diajukan_at         DATETIME      NULL,
  diputus_oleh        BIGINT UNSIGNED NULL COMMENT 'Pencatat pengesahan/pengembalian',
  diputus_at          DATETIME      NULL,
  created_at          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_sp3b_nomor (nomor),
  KEY idx_sp3b_periode (bentuk, status, dari, sampai),
  CONSTRAINT fk_sp3b_dibuat   FOREIGN KEY (dibuat_oleh)   REFERENCES pengguna(id),
  CONSTRAINT fk_sp3b_diajukan FOREIGN KEY (diajukan_oleh) REFERENCES pengguna(id),
  CONSTRAINT fk_sp3b_diputus  FOREIGN KEY (diputus_oleh)  REFERENCES pengguna(id),
  CONSTRAINT chk_sp3b_periode CHECK (sampai >= dari)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Narasi Catatan atas Laporan Keuangan (templat ringkas) per tahun; angka diisi otomatis dari laporan.
CREATE TABLE IF NOT EXISTS sap_calk (
  tahun       SMALLINT     NOT NULL PRIMARY KEY,
  isi         JSON         NOT NULL,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pos standar (struktur PSAP). kode_resmi dikosongkan — lihat catatan kepala berkas.
INSERT IGNORE INTO sap_pos (kode, nama, laporan, kelompok, urutan, bawaan) VALUES
  ('LRA.PDP.JASA',           'Pendapatan Jasa Layanan',                               'LRA', 'PENDAPATAN',       10, 1),
  ('LRA.PDP.HIBAH',          'Pendapatan Hibah',                                      'LRA', 'PENDAPATAN',       20, 1),
  ('LRA.PDP.KERJASAMA',      'Pendapatan Hasil Kerja Sama',                           'LRA', 'PENDAPATAN',       30, 1),
  ('LRA.PDP.APBN_APBD',      'Pendapatan dari APBN/APBD',                             'LRA', 'PENDAPATAN',       40, 1),
  ('LRA.PDP.LAIN',           'Lain-lain Pendapatan yang Sah',                         'LRA', 'PENDAPATAN',       50, 1),
  ('LRA.BLJ.PEGAWAI',        'Belanja Pegawai',                                       'LRA', 'BELANJA_OPERASI', 110, 1),
  ('LRA.BLJ.BARANG_JASA',    'Belanja Barang dan Jasa',                               'LRA', 'BELANJA_OPERASI', 120, 1),
  ('LRA.BLJ.BUNGA',          'Belanja Bunga',                                         'LRA', 'BELANJA_OPERASI', 130, 1),
  ('LRA.BLJ.LAIN',           'Belanja Lain-lain',                                     'LRA', 'BELANJA_OPERASI', 140, 1),
  ('LRA.BLJ.MODAL_TANAH',    'Belanja Modal Tanah',                                   'LRA', 'BELANJA_MODAL',   210, 1),
  ('LRA.BLJ.MODAL_PERALATAN','Belanja Modal Peralatan dan Mesin',                     'LRA', 'BELANJA_MODAL',   220, 1),
  ('LRA.BLJ.MODAL_GEDUNG',   'Belanja Modal Gedung dan Bangunan',                     'LRA', 'BELANJA_MODAL',   230, 1),
  ('LRA.BLJ.MODAL_JIJ',      'Belanja Modal Jalan, Irigasi dan Jaringan',             'LRA', 'BELANJA_MODAL',   240, 1),
  ('LRA.BLJ.MODAL_ATL',      'Belanja Modal Aset Tetap Lainnya',                      'LRA', 'BELANJA_MODAL',   250, 1),
  ('LRA.BLJ.MODAL_AL',       'Belanja Modal Aset Lainnya (Aset Tak Berwujud)',        'LRA', 'BELANJA_MODAL',   260, 1),
  ('LRA.PEMB.PINJAMAN',      'Pembiayaan - Pinjaman',                                 'LRA', 'PEMBIAYAAN',      310, 1),
  ('LRA.PEMB.LAIN',          'Pembiayaan Lainnya',                                    'LRA', 'PEMBIAYAAN',      320, 1),
  ('LRA.NONANGGARAN',        'Penerimaan/Pengeluaran Non-Anggaran (Transitoris/PFK)', 'LRA', 'NON_ANGGARAN',    410, 1),
  ('LO.PDP.JASA',            'Pendapatan Jasa Layanan',                               'LO',  'PENDAPATAN_LO',    10, 1),
  ('LO.PDP.HIBAH',           'Pendapatan Hibah',                                      'LO',  'PENDAPATAN_LO',    20, 1),
  ('LO.PDP.APBN_APBD',       'Pendapatan dari APBN/APBD',                             'LO',  'PENDAPATAN_LO',    30, 1),
  ('LO.PDP.LAIN',            'Pendapatan Lain-lain',                                  'LO',  'PENDAPATAN_LO',    40, 1),
  ('LO.BBN.PEGAWAI',         'Beban Pegawai',                                         'LO',  'BEBAN',           110, 1),
  ('LO.BBN.PERSEDIAAN',      'Beban Persediaan',                                      'LO',  'BEBAN',           120, 1),
  ('LO.BBN.JASA',            'Beban Barang dan Jasa',                                 'LO',  'BEBAN',           130, 1),
  ('LO.BBN.PEMELIHARAAN',    'Beban Pemeliharaan',                                    'LO',  'BEBAN',           140, 1),
  ('LO.BBN.PERJALANAN',      'Beban Perjalanan Dinas',                                'LO',  'BEBAN',           150, 1),
  ('LO.BBN.BUNGA',           'Beban Bunga',                                           'LO',  'BEBAN',           160, 1),
  ('LO.BBN.PENYUSUTAN',      'Beban Penyusutan dan Amortisasi',                       'LO',  'BEBAN',           170, 1),
  ('LO.BBN.PENYISIHAN',      'Beban Penyisihan Piutang',                              'LO',  'BEBAN',           180, 1),
  ('LO.BBN.LAIN',            'Beban Lain-lain',                                       'LO',  'BEBAN',           190, 1),
  ('LO.NONOP.SURPLUS',       'Surplus Pelepasan Aset Nonlancar',                      'LO',  'NONOP',           210, 1),
  ('LO.NONOP.DEFISIT',       'Defisit Pelepasan Aset Nonlancar',                      'LO',  'NONOP',           220, 1),
  ('LO.NONOP.LAIN',          'Surplus/Defisit dari Kegiatan Non Operasional Lainnya', 'LO',  'NONOP',           230, 1),
  ('LO.LUAR_BIASA',          'Pos Luar Biasa',                                        'LO',  'LUAR_BIASA',      310, 1),
  ('N.AL.KAS',               'Kas dan Setara Kas',                                    'NERACA', 'ASET_LANCAR',      10, 1),
  ('N.AL.PIUTANG',           'Piutang Pelayanan',                                     'NERACA', 'ASET_LANCAR',      20, 1),
  ('N.AL.PENYISIHAN',        'Penyisihan Piutang Tidak Tertagih',                     'NERACA', 'ASET_LANCAR',      30, 1),
  ('N.AL.PERSEDIAAN',        'Persediaan',                                            'NERACA', 'ASET_LANCAR',      40, 1),
  ('N.AL.DIMUKA',            'Uang Muka dan Beban Dibayar di Muka',                   'NERACA', 'ASET_LANCAR',      50, 1),
  ('N.AL.LAIN',              'Aset Lancar Lainnya',                                   'NERACA', 'ASET_LANCAR',      60, 1),
  ('N.INV.PANJANG',          'Investasi Jangka Panjang',                              'NERACA', 'INVESTASI',       110, 1),
  ('N.AT.TANAH',             'Tanah',                                                 'NERACA', 'ASET_TETAP',      210, 1),
  ('N.AT.PERALATAN',         'Peralatan dan Mesin',                                   'NERACA', 'ASET_TETAP',      220, 1),
  ('N.AT.GEDUNG',            'Gedung dan Bangunan',                                   'NERACA', 'ASET_TETAP',      230, 1),
  ('N.AT.JIJ',               'Jalan, Irigasi dan Jaringan',                           'NERACA', 'ASET_TETAP',      240, 1),
  ('N.AT.LAINNYA',           'Aset Tetap Lainnya',                                    'NERACA', 'ASET_TETAP',      250, 1),
  ('N.AT.KDP',               'Konstruksi Dalam Pengerjaan',                           'NERACA', 'ASET_TETAP',      260, 1),
  ('N.AT.AKUMULASI',         'Akumulasi Penyusutan',                                  'NERACA', 'ASET_TETAP',      270, 1),
  ('N.ALN.ATB',              'Aset Tak Berwujud',                                     'NERACA', 'ASET_LAINNYA',    310, 1),
  ('N.ALN.AKUM_AMORTISASI',  'Akumulasi Amortisasi Aset Tak Berwujud',                'NERACA', 'ASET_LAINNYA',    320, 1),
  ('N.ALN.LAIN',             'Aset Lain-lain',                                        'NERACA', 'ASET_LAINNYA',    330, 1),
  ('N.KJP.UTANG_USAHA',      'Utang Usaha',                                           'NERACA', 'KEWAJIBAN_PENDEK',410, 1),
  ('N.KJP.PFK',              'Utang Perhitungan Pihak Ketiga (PFK) / Pajak',          'NERACA', 'KEWAJIBAN_PENDEK',420, 1),
  ('N.KJP.PDDM',             'Pendapatan Diterima di Muka',                           'NERACA', 'KEWAJIBAN_PENDEK',430, 1),
  ('N.KJP.BEBAN',            'Utang Beban (Pegawai & Jasa)',                          'NERACA', 'KEWAJIBAN_PENDEK',440, 1),
  ('N.KJP.LAIN',             'Utang Jangka Pendek Lainnya',                           'NERACA', 'KEWAJIBAN_PENDEK',450, 1),
  ('N.KJPJ.PINJAMAN',        'Utang Jangka Panjang - Pinjaman',                       'NERACA', 'KEWAJIBAN_PANJANG',510, 1),
  ('N.KJPJ.LAIN',            'Utang Jangka Panjang Lainnya',                          'NERACA', 'KEWAJIBAN_PANJANG',520, 1),
  ('N.EKUITAS',              'Ekuitas',                                               'NERACA', 'EKUITAS',         610, 1);
