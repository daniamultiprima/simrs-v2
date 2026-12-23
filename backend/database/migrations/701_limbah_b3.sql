-- =============================================================================
-- 701 — PENGELOLAAN LIMBAH B3 RUMAH SAKIT (N1-03)
--
-- Dasar:
--   * PP 22/2021 Penyelenggaraan Perlindungan & Pengelolaan Lingkungan Hidup — Lampiran IX (daftar
--     limbah B3: kode A337-x/B337-x sumber spesifik fasyankes, A1xx d/B1xx d sumber tidak spesifik);
--     kewajiban pelaporan pengelolaan limbah B3 secara elektronik (sanksi Ps. 506).
--   * Permen LHK 6/2021 Tata Cara & Persyaratan Pengelolaan Limbah B3 — batas waktu penyimpanan
--     (≥ 50 kg/hari: 90 hari; < 50 kg/hari kategori 1: 180 hari; kategori 2: 365 hari; limbah
--     infeksius: 2 hari pada suhu > 0 °C atau 90 hari pada suhu ≤ 0 °C) dan manifes elektronik
--     (Festronik) untuk setiap pengangkutan ke pihak ketiga berizin.
--   * Permenkes 18/2020 Pengelolaan Limbah Medis Fasyankes Berbasis Wilayah; Permenkes 2/2023
--     (kesehatan lingkungan).
--   * SE Dirjen Keslan HK.02.02/D/2266/2026 (15-06-2026): seluruh RS melaporkan pengelolaan limbah
--     B3 lewat SPEED KLH/BPLH paling sedikit 1× per 6 bulan; target 100% paling lambat 31-12-2026.
--
-- Tabel:
--   limbah_jenis     master jenis limbah B3 (kode PP 22/2021, kategori bahaya, karakteristik, batas simpan)
--   limbah_pihak     pihak ketiga berizin (pengangkut / pengolah / pengumpul / pemanfaat / penimbun)
--   limbah_tps       tempat penyimpanan sementara (TPS) limbah B3
--   limbah_timbulan  logbook timbulan harian per unit & jenis (kg) = limbah MASUK TPS
--   limbah_manifest  manifes / Festronik pengangkutan ke pihak ketiga
--   limbah_keluar    limbah KELUAR TPS (diserahkan via manifes / diolah / dimanfaatkan / ditimbun sendiri)
-- Neraca per periode (semester) dihitung dari timbulan & keluar (modules/limbah-b3).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS limbah_jenis (
  id                        INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode_limbah               VARCHAR(12)  NOT NULL COMMENT 'Kode limbah B3 PP 22/2021 Lampiran IX (mis. A337-1, B105d)',
  nama                      VARCHAR(150) NOT NULL,
  kategori_bahaya           TINYINT UNSIGNED NOT NULL COMMENT '1 atau 2 (PP 22/2021)',
  karakteristik             SET('MUDAH_MELEDAK','MUDAH_MENYALA','REAKTIF','INFEKSIUS','KOROSIF','BERACUN') NOT NULL,
  fase                      ENUM('PADAT','CAIR','LUMPUR','GAS') NOT NULL DEFAULT 'PADAT',
  sumber_contoh             VARCHAR(255) NULL COMMENT 'Contoh sumber / unit penghasil',
  batas_simpan_hari         SMALLINT UNSIGNED NOT NULL COMMENT 'Batas lama simpan di TPS (hari) — Permen LHK 6/2021',
  batas_simpan_dingin_hari  SMALLINT UNSIGNED NULL COMMENT 'Khusus infeksius: batas bila disimpan pada suhu ≤ 0 °C',
  urutan                    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  aktif                     TINYINT(1)   NOT NULL DEFAULT 1,
  created_at                DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at                DATETIME     NULL,
  UNIQUE KEY uq_limbah_jenis_kode (kode_limbah, nama),
  CONSTRAINT chk_limbah_kategori CHECK (kategori_bahaya IN (1, 2))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Daftar awal limbah B3 yang lazim dihasilkan RS (PP 22/2021 Lampiran IX). Batas simpan bawaan:
-- kategori 1 = 180 hari (otomatis 90 hari bila rata-rata timbulan ≥ 50 kg/hari), kategori 2 = 365 hari,
-- infeksius = 2 hari (90 hari bila TPS berpendingin ≤ 0 °C). Sesuaikan dengan rincian teknis /
-- persetujuan lingkungan RS masing-masing.
INSERT IGNORE INTO limbah_jenis (kode_limbah, nama, kategori_bahaya, karakteristik, fase, sumber_contoh, batas_simpan_hari, batas_simpan_dingin_hari, urutan) VALUES
 ('A337-1', 'Limbah klinis memiliki karakteristik infeksius', 1, 'INFEKSIUS', 'PADAT', 'Ruang rawat, IGD, IBS, ICU, VK, HD, laboratorium (padat non-tajam, tajam, jaringan tubuh)', 2, 90, 10),
 ('A337-2', 'Produk farmasi kedaluwarsa', 1, 'BERACUN', 'PADAT', 'Instalasi farmasi, depo, ruang rawat', 180, NULL, 20),
 ('A337-3', 'Bahan kimia kedaluwarsa', 1, 'BERACUN', 'CAIR', 'Laboratorium, farmasi, hemodialisis', 180, NULL, 30),
 ('A337-4', 'Peralatan laboratorium terkontaminasi B3', 1, 'BERACUN', 'PADAT', 'Laboratorium', 180, NULL, 40),
 ('A337-5', 'Peralatan medis mengandung logam berat (merkuri, kadmium)', 1, 'BERACUN', 'PADAT', 'Termometer/tensimeter merkuri, amalgam gigi', 180, NULL, 50),
 ('B337-1', 'Kemasan bekas produk farmasi', 2, 'BERACUN', 'PADAT', 'Farmasi, ruang rawat, IGD, IBS', 365, NULL, 60),
 ('B337-2', 'Sludge IPAL fasilitas pelayanan kesehatan', 2, 'BERACUN', 'LUMPUR', 'Instalasi pengolahan air limbah (IPAL)', 365, NULL, 70),
 ('A102d', 'Aki / baterai bekas', 1, 'BERACUN,KOROSIF', 'PADAT', 'IPSRS, perkantoran', 180, NULL, 80),
 ('B104d', 'Kemasan bekas B3', 2, 'BERACUN', 'PADAT', 'Laboratorium, IPSRS, sanitasi', 365, NULL, 90),
 ('B105d', 'Minyak pelumas bekas', 2, 'BERACUN', 'CAIR', 'Genset, IPSRS', 365, NULL, 100),
 ('B107d', 'Limbah elektronik (lampu TL, cartridge, perangkat elektronik)', 2, 'BERACUN', 'PADAT', 'Seluruh ruang, IT', 365, NULL, 110),
 ('B109d', 'Filter bekas fasilitas pengendalian pencemaran udara', 2, 'BERACUN', 'PADAT', 'HEPA filter IBS, ICU, ruang isolasi', 365, NULL, 120),
 ('B110d', 'Kain majun bekas & sejenisnya terkontaminasi B3', 2, 'BERACUN', 'PADAT', 'Pemeliharaan genset & sarana prasarana', 365, NULL, 130);

CREATE TABLE IF NOT EXISTS limbah_pihak (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama                    VARCHAR(150) NOT NULL,
  peran                   SET('PENGANGKUT','PENGUMPUL','PENGOLAH','PEMANFAAT','PENIMBUN') NOT NULL COMMENT 'Satu badan usaha bisa berperan ganda',
  alamat                  VARCHAR(255) NULL,
  telepon                 VARCHAR(20)  NULL,
  email                   VARCHAR(120) NULL,
  no_izin                 VARCHAR(120) NOT NULL COMMENT 'Izin/persetujuan teknis pengelolaan limbah B3 (KLH) / izin pengangkutan (Kemenhub)',
  izin_terbit             DATE         NULL,
  izin_berlaku_sampai     DATE         NOT NULL,
  kode_limbah_izin        VARCHAR(500) NULL COMMENT 'Kode limbah yang tercantum di izin, pisah koma; kosong = tidak dibatasi',
  no_kontrak              VARCHAR(120) NULL COMMENT 'PKS / kontrak dengan RS',
  kontrak_berlaku_sampai  DATE         NULL,
  catatan                 VARCHAR(500) NULL,
  aktif                   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at              DATETIME     NULL,
  KEY idx_limbah_pihak_izin (aktif, izin_berlaku_sampai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS limbah_tps (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode              VARCHAR(20)  NOT NULL UNIQUE,
  nama              VARCHAR(120) NOT NULL,
  lokasi            VARCHAR(255) NULL,
  no_persetujuan    VARCHAR(150) NULL COMMENT 'Persetujuan lingkungan / rincian teknis penyimpanan limbah B3',
  kapasitas_kg      DECIMAL(12,2) NULL,
  berpendingin      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = ada ruang pendingin ≤ 0 °C (batas simpan infeksius 90 hari)',
  aktif             TINYINT(1)   NOT NULL DEFAULT 1,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at        DATETIME     NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS limbah_timbulan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tanggal          DATE         NOT NULL,
  unit_id          BIGINT UNSIGNED NULL COMMENT 'Unit penghasil',
  jenis_id         INT UNSIGNED NOT NULL,
  tps_id           BIGINT UNSIGNED NOT NULL COMMENT 'TPS tujuan (limbah masuk penyimpanan sementara)',
  berat_kg         DECIMAL(12,3) NOT NULL,
  jumlah_kemasan   SMALLINT UNSIGNED NULL,
  petugas          VARCHAR(100) NULL,
  catatan          VARCHAR(255) NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dibatalkan_at    DATETIME     NULL,
  dibatalkan_by    BIGINT UNSIGNED NULL,
  alasan_batal     VARCHAR(255) NULL,
  KEY idx_timbulan_tgl (tanggal, jenis_id),
  KEY idx_timbulan_stok (tps_id, jenis_id, tanggal),
  KEY idx_timbulan_unit (unit_id, tanggal),
  CONSTRAINT fk_timbulan_unit  FOREIGN KEY (unit_id)  REFERENCES unit(id),
  CONSTRAINT fk_timbulan_jenis FOREIGN KEY (jenis_id) REFERENCES limbah_jenis(id),
  CONSTRAINT fk_timbulan_tps   FOREIGN KEY (tps_id)   REFERENCES limbah_tps(id),
  CONSTRAINT chk_timbulan_berat CHECK (berat_kg > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS limbah_manifest (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_manifest        VARCHAR(60)  NOT NULL UNIQUE COMMENT 'Nomor manifes elektronik (Festronik)',
  tanggal_angkut     DATE         NOT NULL,
  pengangkut_id      BIGINT UNSIGNED NOT NULL,
  penerima_id        BIGINT UNSIGNED NOT NULL COMMENT 'Pengolah / pengumpul / pemanfaat / penimbun tujuan',
  no_polisi          VARCHAR(20)  NULL,
  pengemudi          VARCHAR(100) NULL,
  status             ENUM('DIANGKUT','DITERIMA','BATAL') NOT NULL DEFAULT 'DIANGKUT',
  tanggal_diterima   DATE         NULL,
  berat_diterima_kg  DECIMAL(12,3) NULL,
  catatan            VARCHAR(500) NULL,
  alasan_batal       VARCHAR(255) NULL,
  created_by         BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_manifest_tgl (tanggal_angkut, status),
  CONSTRAINT fk_manifest_pengangkut FOREIGN KEY (pengangkut_id) REFERENCES limbah_pihak(id),
  CONSTRAINT fk_manifest_penerima   FOREIGN KEY (penerima_id)   REFERENCES limbah_pihak(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS limbah_keluar (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tanggal         DATE         NOT NULL,
  tps_id          BIGINT UNSIGNED NOT NULL,
  jenis_id        INT UNSIGNED NOT NULL,
  berat_kg        DECIMAL(12,3) NOT NULL,
  cara            ENUM('DISERAHKAN','DIOLAH_SENDIRI','DIMANFAATKAN_SENDIRI','DITIMBUN_SENDIRI') NOT NULL
                  COMMENT 'DISERAHKAN = ke pihak ketiga berizin lewat manifes; lainnya = dikelola sendiri (izin RS)',
  manifest_id     BIGINT UNSIGNED NULL,
  jumlah_kemasan  SMALLINT UNSIGNED NULL,
  catatan         VARCHAR(255) NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dibatalkan_at   DATETIME     NULL,
  dibatalkan_by   BIGINT UNSIGNED NULL,
  alasan_batal    VARCHAR(255) NULL,
  KEY idx_keluar_tgl (tanggal, jenis_id),
  KEY idx_keluar_stok (tps_id, jenis_id, tanggal),
  KEY idx_keluar_manifest (manifest_id),
  CONSTRAINT fk_keluar_tps      FOREIGN KEY (tps_id)      REFERENCES limbah_tps(id),
  CONSTRAINT fk_keluar_jenis    FOREIGN KEY (jenis_id)    REFERENCES limbah_jenis(id),
  CONSTRAINT fk_keluar_manifest FOREIGN KEY (manifest_id) REFERENCES limbah_manifest(id),
  CONSTRAINT chk_keluar_berat CHECK (berat_kg > 0),
  CONSTRAINT chk_keluar_manifest CHECK ((cara = 'DISERAHKAN') = (manifest_id IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
