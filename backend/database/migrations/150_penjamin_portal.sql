-- =============================================================================
--  150 — KONTRAK PENJAMIN, HARGA OBAT PER PENJAMIN, OBAT KRONIS JKN,
--        MONITORING BIAYA JKN, NOTIFIKASI, PORTAL PASIEN
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. KONTRAK PENJAMIN (asuransi swasta / perusahaan)
--    Menggantikan "perusahaan / CR / diskon / aturan plafon" di v1, tanpa
--    konsep golongan PNS/eselon: tingkat peserta dibuat generik (grade karyawan).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kontrak_penjamin (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penjamin_id      BIGINT UNSIGNED NOT NULL,
  no_kontrak       VARCHAR(60)  NOT NULL,
  nama             VARCHAR(150) NOT NULL,
  berlaku_mulai    DATE         NOT NULL,
  berlaku_sampai   DATE         NOT NULL,
  jenis_tagihan    ENUM('KOLEKTIF','PER_KUNJUNGAN') NOT NULL DEFAULT 'KOLEKTIF',
  termin_hari      SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  kelas_hak_id     BIGINT UNSIGNED NULL COMMENT 'Hak kelas rawat default',
  wajib_jaminan    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Wajib surat jaminan / Guarantee Letter',
  hanya_peserta    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = hanya pasien terdaftar sebagai peserta',
  plafon_kunjungan DECIMAL(14,2) NULL COMMENT 'Batas tanggungan per kunjungan (NULL = tanpa batas)',
  plafon_tahunan   DECIMAL(14,2) NULL COMMENT 'Batas tanggungan per peserta per tahun kalender',
  catatan          VARCHAR(500) NULL,
  aktif            TINYINT(1)   NOT NULL DEFAULT 1,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at       DATETIME     NULL,
  UNIQUE KEY uq_kontrak_no (penjamin_id, no_kontrak),
  KEY idx_kontrak_aktif (penjamin_id, aktif, berlaku_mulai, berlaku_sampai),
  CONSTRAINT fk_kontrak_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id),
  CONSTRAINT fk_kontrak_kelas    FOREIGN KEY (kelas_hak_id) REFERENCES kelas(id),
  CONSTRAINT chk_kontrak_tanggal CHECK (berlaku_sampai >= berlaku_mulai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Diskon per kategori (sumber item tagihan). sumber 'SEMUA' = berlaku untuk semua item.
CREATE TABLE IF NOT EXISTS kontrak_diskon (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kontrak_id  BIGINT UNSIGNED NOT NULL,
  sumber      ENUM('SEMUA','ADMINISTRASI','TINDAKAN','LAB','RADIOLOGI','OBAT','KAMAR','LAINNYA') NOT NULL,
  tipe        ENUM('PERSEN','NOMINAL') NOT NULL DEFAULT 'PERSEN',
  nilai       DECIMAL(14,2) NOT NULL,
  UNIQUE KEY uq_kdiskon (kontrak_id, sumber),
  CONSTRAINT fk_kdiskon_kontrak FOREIGN KEY (kontrak_id) REFERENCES kontrak_penjamin(id) ON DELETE CASCADE,
  CONSTRAINT chk_kdiskon_nilai CHECK (nilai >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Eksklusi: layanan / obat / seluruh kategori yang TIDAK ditanggung (dibayar pasien).
CREATE TABLE IF NOT EXISTS kontrak_eksklusi (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kontrak_id  BIGINT UNSIGNED NOT NULL,
  jenis       ENUM('LAYANAN','BARANG','SUMBER') NOT NULL,
  layanan_id  BIGINT UNSIGNED NULL,
  barang_id   BIGINT UNSIGNED NULL,
  sumber      VARCHAR(20)  NULL,
  keterangan  VARCHAR(255) NULL,
  KEY idx_keks_kontrak (kontrak_id),
  CONSTRAINT fk_keks_kontrak FOREIGN KEY (kontrak_id) REFERENCES kontrak_penjamin(id) ON DELETE CASCADE,
  CONSTRAINT fk_keks_layanan FOREIGN KEY (layanan_id) REFERENCES layanan(id),
  CONSTRAINT fk_keks_barang  FOREIGN KEY (barang_id)  REFERENCES barang(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tingkat peserta (mis. grade karyawan: Staf, Manajer, Direksi) → hak kelas & plafon.
CREATE TABLE IF NOT EXISTS kontrak_tingkat (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kontrak_id       BIGINT UNSIGNED NOT NULL,
  kode             VARCHAR(20)  NOT NULL,
  nama             VARCHAR(100) NOT NULL,
  kelas_hak_id     BIGINT UNSIGNED NULL,
  plafon_kunjungan DECIMAL(14,2) NULL,
  plafon_tahunan   DECIMAL(14,2) NULL,
  UNIQUE KEY uq_ktingkat (kontrak_id, kode),
  CONSTRAINT fk_ktingkat_kontrak FOREIGN KEY (kontrak_id) REFERENCES kontrak_penjamin(id) ON DELETE CASCADE,
  CONSTRAINT fk_ktingkat_kelas   FOREIGN KEY (kelas_hak_id) REFERENCES kelas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Peserta terdaftar pada kontrak.
CREATE TABLE IF NOT EXISTS kontrak_peserta (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kontrak_id   BIGINT UNSIGNED NOT NULL,
  pasien_id    BIGINT UNSIGNED NOT NULL,
  tingkat_id   BIGINT UNSIGNED NULL,
  no_peserta   VARCHAR(60)  NULL,
  hubungan     ENUM('KARYAWAN','PASANGAN','ANAK','LAINNYA') NOT NULL DEFAULT 'KARYAWAN',
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kpeserta (kontrak_id, pasien_id),
  KEY idx_kpeserta_pasien (pasien_id),
  CONSTRAINT fk_kpeserta_kontrak FOREIGN KEY (kontrak_id) REFERENCES kontrak_penjamin(id) ON DELETE CASCADE,
  CONSTRAINT fk_kpeserta_pasien  FOREIGN KEY (pasien_id)  REFERENCES pasien(id),
  CONSTRAINT fk_kpeserta_tingkat FOREIGN KEY (tingkat_id) REFERENCES kontrak_tingkat(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Hasil penerapan kontrak per tagihan (rincian transparan + dasar pemakaian plafon tahunan).
CREATE TABLE IF NOT EXISTS tagihan_kontrak (
  tagihan_id       BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  kontrak_id       BIGINT UNSIGNED NOT NULL,
  peserta_id       BIGINT UNSIGNED NULL,
  diskon           DECIMAL(14,2) NOT NULL DEFAULT 0,
  ditanggung       DECIMAL(14,2) NOT NULL DEFAULT 0,
  bagian_pasien    DECIMAL(14,2) NOT NULL DEFAULT 0,
  rincian          JSON         NOT NULL,
  tahun            SMALLINT     NOT NULL,
  dihitung_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_tkontrak_peserta (kontrak_id, peserta_id, tahun),
  CONSTRAINT fk_tkontrak_tagihan FOREIGN KEY (tagihan_id) REFERENCES tagihan(id) ON DELETE CASCADE,
  CONSTRAINT fk_tkontrak_kontrak FOREIGN KEY (kontrak_id) REFERENCES kontrak_penjamin(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 2. TAGIHAN KOLEKTIF (invoice) KE PENJAMIN
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoice_penjamin (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_invoice      VARCHAR(30)  NOT NULL UNIQUE,
  penjamin_id     BIGINT UNSIGNED NOT NULL,
  kontrak_id      BIGINT UNSIGNED NULL,
  periode_dari    DATE         NOT NULL,
  periode_sampai  DATE         NOT NULL,
  total           DECIMAL(14,2) NOT NULL DEFAULT 0,
  dibayar         DECIMAL(14,2) NOT NULL DEFAULT 0,
  status          ENUM('DRAFT','DIKIRIM','SEBAGIAN','DIBAYAR','BATAL') NOT NULL DEFAULT 'DRAFT',
  jatuh_tempo     DATE         NULL,
  dikirim_at      DATETIME     NULL,
  catatan         VARCHAR(255) NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_invoice_penjamin (penjamin_id, status),
  CONSTRAINT fk_invoice_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id),
  CONSTRAINT fk_invoice_kontrak  FOREIGN KEY (kontrak_id)  REFERENCES kontrak_penjamin(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Satu tagihan pasien hanya boleh masuk satu invoice aktif (UNIQUE tagihan_id;
-- baris dihapus saat invoice dibatalkan).
CREATE TABLE IF NOT EXISTS invoice_penjamin_item (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  invoice_id  BIGINT UNSIGNED NOT NULL,
  tagihan_id  BIGINT UNSIGNED NOT NULL UNIQUE,
  nominal     DECIMAL(14,2) NOT NULL,
  CONSTRAINT fk_invitem_invoice FOREIGN KEY (invoice_id) REFERENCES invoice_penjamin(id) ON DELETE CASCADE,
  CONSTRAINT fk_invitem_tagihan FOREIGN KEY (tagihan_id) REFERENCES tagihan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoice_penjamin_bayar (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  invoice_id  BIGINT UNSIGNED NOT NULL,
  tanggal     DATE         NOT NULL,
  jumlah      DECIMAL(14,2) NOT NULL,
  referensi   VARCHAR(80)  NULL,
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_invbayar_invoice FOREIGN KEY (invoice_id) REFERENCES invoice_penjamin(id),
  CONSTRAINT chk_invbayar_jumlah CHECK (jumlah > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 3. HARGA OBAT PER JENIS PENJAMIN (v1: margin tunai vs non-tunai)
--    Prioritas: aturan per barang > aturan per golongan > harga jual barang.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS harga_penjamin (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penjamin_jenis ENUM('UMUM','BPJS','ASURANSI','PERUSAHAAN','JAMINAN_LAIN') NOT NULL,
  barang_id      BIGINT UNSIGNED NULL COMMENT 'Diisi = aturan khusus barang',
  golongan       VARCHAR(20)  NULL COMMENT 'Diisi = aturan per golongan obat (KERAS, BEBAS, ...); keduanya kosong = default jenis penjamin',
  margin_persen  DECIMAL(6,2) NULL COMMENT 'Harga = harga beli × (1 + margin%)',
  harga_tetap    DECIMAL(14,2) NULL COMMENT 'Atau harga tetap',
  updated_by     BIGINT UNSIGNED NULL,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_harga_penjamin (penjamin_jenis, barang_id, golongan),
  CONSTRAINT fk_hpenjamin_barang FOREIGN KEY (barang_id) REFERENCES barang(id) ON DELETE CASCADE,
  CONSTRAINT chk_hpenjamin_isi CHECK (margin_persen IS NOT NULL OR harga_tetap IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 4. OBAT KRONIS JKN (v1 "obat 23"): resep 30 hari → 7 hari ditagih ke kunjungan
--    (paket INA-CBG), 23 hari diklaim terpisah melalui Apotek Online.
-- -----------------------------------------------------------------------------
ALTER TABLE resep_item
  ADD COLUMN kronis TINYINT(1) NOT NULL DEFAULT 0 AFTER catatan,
  ADD COLUMN qty_kronis DECIMAL(10,2) NULL COMMENT 'Porsi 23 hari yang diklaim via Apotek Online' AFTER kronis,
  ADD COLUMN kronis_status ENUM('BELUM','DIAJUKAN','DIKLAIM') NULL AFTER qty_kronis;

-- -----------------------------------------------------------------------------
-- 5. MONITORING BIAYA JKN (v1 "limit price"): estimasi plafon bila hasil grouper belum ada
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plafon_jkn (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis      ENUM('RJ','IGD','RI') NOT NULL,
  kelas_id   BIGINT UNSIGNED NULL COMMENT 'NULL = semua kelas',
  plafon     DECIMAL(14,2) NOT NULL,
  keterangan VARCHAR(150) NULL,
  UNIQUE KEY uq_plafon_jkn (jenis, kelas_id),
  CONSTRAINT fk_plafon_kelas FOREIGN KEY (kelas_id) REFERENCES kelas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO plafon_jkn (jenis, kelas_id, plafon, keterangan) VALUES
  ('RJ',  NULL, 185000,  'Contoh estimasi rata-rata tarif INA-CBG rawat jalan — sesuaikan'),
  ('IGD', NULL, 350000,  'Contoh estimasi IGD — sesuaikan'),
  ('RI',  NULL, 5000000, 'Contoh estimasi rawat inap — sesuaikan');

-- -----------------------------------------------------------------------------
-- 6. NOTIFIKASI (WhatsApp / Email)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifikasi_template (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode       VARCHAR(40)  NOT NULL UNIQUE,
  nama       VARCHAR(120) NOT NULL,
  kanal      ENUM('WA','EMAIL') NOT NULL,
  pemicu     VARCHAR(40)  NOT NULL COMMENT 'KONTROL_H1 | HASIL_SIAP | TAGIHAN_FINAL | TAGIHAN_LUNAS | SLIP_GAJI | OTP_PORTAL | MANUAL',
  subjek     VARCHAR(150) NULL,
  isi        TEXT         NOT NULL COMMENT 'Teks dengan {placeholder}, mis. {nama}, {tanggal}',
  aktif      TINYINT(1)   NOT NULL DEFAULT 1,
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifikasi_antrian (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  template_kode  VARCHAR(40)  NULL,
  kanal          ENUM('WA','EMAIL') NOT NULL,
  tujuan         VARCHAR(150) NOT NULL,
  pasien_id      BIGINT UNSIGNED NULL,
  subjek         VARCHAR(150) NULL,
  isi            TEXT         NOT NULL,
  status         ENUM('PENDING','TERKIRIM','GAGAL','DIBATALKAN') NOT NULL DEFAULT 'PENDING',
  percobaan      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  error          VARCHAR(255) NULL,
  kirim_setelah  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  terkirim_at    DATETIME     NULL,
  ref_tipe       VARCHAR(30)  NULL,
  ref_id         BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Cegah notifikasi ganda untuk peristiwa yang sama.
  UNIQUE KEY uq_notif_ref (template_kode, ref_tipe, ref_id, kanal),
  KEY idx_notif_antrian (status, kirim_setelah)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Persetujuan pasien menerima notifikasi (UU PDP: tidak ada pesan tanpa izin).
CREATE TABLE IF NOT EXISTS pasien_notifikasi (
  pasien_id   BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  izin_wa     TINYINT(1)   NOT NULL DEFAULT 0,
  izin_email  TINYINT(1)   NOT NULL DEFAULT 0,
  updated_by  BIGINT UNSIGNED NULL COMMENT 'NULL = diubah pasien sendiri lewat portal',
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_pnotif_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO notifikasi_template (kode, nama, kanal, pemicu, subjek, isi) VALUES
  ('KONTROL_H1_WA', 'Pengingat kontrol H-1 (WA)', 'WA', 'KONTROL_H1', NULL,
   'Yth. {nama}, mengingatkan jadwal kontrol Anda besok {tanggal} di {rs}. Silakan ambil antrean lebih awal. Terima kasih.'),
  ('HASIL_SIAP_WA', 'Hasil pemeriksaan siap (WA)', 'WA', 'HASIL_SIAP', NULL,
   'Yth. {nama}, hasil pemeriksaan {jenis} Anda di {rs} sudah tersedia. Silakan lihat di portal pasien atau ambil di loket.'),
  ('TAGIHAN_LUNAS_WA', 'Tagihan lunas (WA)', 'WA', 'TAGIHAN_LUNAS', NULL,
   'Yth. {nama}, pembayaran tagihan {no_tagihan} di {rs} telah kami terima. Terima kasih.'),
  ('SLIP_GAJI_EMAIL', 'Slip gaji tersedia (Email)', 'EMAIL', 'SLIP_GAJI', 'Slip gaji {periode}',
   'Yth. {nama},\n\nSlip gaji periode {periode} sudah tersedia. Silakan login ke SIMRS menu "Saya → Slip Gaji" untuk melihatnya.\n\nSalam,\n{rs}'),
  ('OTP_PORTAL_WA', 'Kode OTP portal pasien (WA)', 'WA', 'OTP_PORTAL', NULL,
   'Kode masuk portal pasien {rs}: {kode}. Berlaku 5 menit. JANGAN berikan kode ini kepada siapa pun, termasuk petugas.'),
  ('OTP_PORTAL_EMAIL', 'Kode OTP portal pasien (Email)', 'EMAIL', 'OTP_PORTAL', 'Kode masuk portal pasien',
   'Kode masuk portal pasien {rs}: {kode}\nBerlaku 5 menit. JANGAN berikan kode ini kepada siapa pun, termasuk petugas.');

-- -----------------------------------------------------------------------------
-- 7. PORTAL PASIEN
-- -----------------------------------------------------------------------------
-- Permintaan OTP: hanya hash kode yang disimpan.
CREATE TABLE IF NOT EXISTS portal_otp (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  request_hash CHAR(64)     NOT NULL UNIQUE COMMENT 'SHA-256 dari ID permintaan (dipegang browser)',
  pasien_id    BIGINT UNSIGNED NOT NULL,
  kode_hash    CHAR(64)     NOT NULL COMMENT 'HMAC-SHA256 kode OTP',
  kanal        ENUM('WA','EMAIL') NOT NULL,
  percobaan    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expired_at   DATETIME     NOT NULL,
  used_at      DATETIME     NULL,
  ip           VARCHAR(45)  NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_potp_pasien (pasien_id, created_at),
  CONSTRAINT fk_potp_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS portal_sesi (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id    BIGINT UNSIGNED NOT NULL,
  token_hash   CHAR(64)     NOT NULL UNIQUE,
  idle_sampai  DATETIME     NOT NULL COMMENT 'Diperpanjang tiap aktivitas (30 menit)',
  maks_sampai  DATETIME     NOT NULL COMMENT 'Batas absolut sesi (12 jam)',
  revoked_at   DATETIME     NULL,
  ip           VARCHAR(45)  NULL,
  user_agent   VARCHAR(255) NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_psesi_pasien (pasien_id),
  CONSTRAINT fk_psesi_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Booking online pasien NON-JKN (pasien JKN memakai Mobile JKN).
CREATE TABLE IF NOT EXISTS portal_booking (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode_booking   VARCHAR(30)  NOT NULL UNIQUE,
  pasien_id      BIGINT UNSIGNED NOT NULL,
  jadwal_id      BIGINT UNSIGNED NOT NULL,
  unit_id        BIGINT UNSIGNED NOT NULL,
  nakes_id       BIGINT UNSIGNED NOT NULL,
  penjamin_id    BIGINT UNSIGNED NOT NULL,
  tanggal        DATE         NOT NULL,
  nomor_urut     INT          NOT NULL,
  keluhan        VARCHAR(300) NULL,
  status         ENUM('DIPESAN','CHECKIN','BATAL','TIDAK_DATANG') NOT NULL DEFAULT 'DIPESAN',
  kunjungan_id   BIGINT UNSIGNED NULL,
  checkin_at     DATETIME     NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pbooking_jadwal (jadwal_id, tanggal, status),
  KEY idx_pbooking_pasien (pasien_id, tanggal),
  CONSTRAINT fk_pbooking_pasien   FOREIGN KEY (pasien_id)   REFERENCES pasien(id),
  CONSTRAINT fk_pbooking_jadwal   FOREIGN KEY (jadwal_id)   REFERENCES jadwal_dokter(id),
  CONSTRAINT fk_pbooking_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id),
  CONSTRAINT fk_pbooking_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Rilis hasil & surat ke portal: hasil hanya tampil bila SELESAI (tervalidasi) DAN dirilis petugas.
ALTER TABLE order_penunjang
  ADD COLUMN rilis_portal TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN rilis_at DATETIME NULL,
  ADD COLUMN rilis_by BIGINT UNSIGNED NULL;
ALTER TABLE surat
  ADD COLUMN rilis_portal TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN rilis_at DATETIME NULL,
  ADD COLUMN rilis_by BIGINT UNSIGNED NULL;
