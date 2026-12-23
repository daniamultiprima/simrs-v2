-- =============================================================================
-- 755 — GRUP RS / MULTI-RS DENGAN ARSITEKTUR FEDERASI (ANALISIS-GAP-2026-NOV N3-04)
--
-- Keputusan arsitektur: TIDAK multi-tenant. Setiap RS tetap satu instalasi + satu database.
-- Satu instalasi berperan sebagai HUB grup, instalasi lain sebagai ANGGOTA; keduanya
-- terhubung lewat API mesin-ke-mesin (M2M) bertanda tangan HMAC-SHA256 per permintaan
-- (kunci dua arah per anggota, disimpan terenkripsi AES-256-GCM — core/vault.js).
--
-- Dasar: UU 27/2022 PDP (minimisasi — lintas RS hanya agregat; data pasien hanya dalam
-- rujukan dengan dasar layanan), Permenkes 24/2022 (kerahasiaan RME), PP 71/2019 (PSE),
-- ISO/IEC 27001:2022 A.5.14 (transfer informasi), A.8.5 (autentikasi aman), A.8.15 (logging).
--
-- Tabel:
--   grup_rs_konfigurasi  peran instalasi ini (NONAKTIF / HUB / ANGGOTA) + kunci ke hub (ANGGOTA)
--   grup_anggota         registri RS anggota (HUB) + kunci M2M dua arah + status sinkron
--   grup_m2m_nonce       anti-replay tanda tangan (kunci + nonce, kedaluwarsa 10 menit)
--   grup_m2m_log         jejak SETIAP panggilan M2M masuk/keluar (tanpa isi/body)
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS grup_rs_konfigurasi (
  id                    TINYINT UNSIGNED NOT NULL DEFAULT 1 PRIMARY KEY,
  peran                 ENUM('NONAKTIF','HUB','ANGGOTA') NOT NULL DEFAULT 'NONAKTIF',
  status                ENUM('NONAKTIF','MENUNGGU','AKTIF','DICABUT','DIPUTUS') NOT NULL DEFAULT 'NONAKTIF',
  kode_rs               VARCHAR(20)  NULL COMMENT 'Kode RS ini di grup (HUB: diisi admin; ANGGOTA: dari paket aktivasi)',
  nama_rs               VARCHAR(150) NULL,
  ikut_layanan          TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'HUB juga RS pelayanan: ikut rujukan & perbandingan KPI',
  izinkan_privat        TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'URL M2M boleh alamat jaringan privat (VPN antar-RS) pada mode PROD',
  hub_kode              VARCHAR(20)  NULL,
  hub_nama              VARCHAR(150) NULL,
  hub_url_api           VARCHAR(255) NULL COMMENT 'Base URL API hub, mis. https://hub.grup.id/api/v1 (HUB: URL API publik dirinya sendiri)',
  kunci_hub_id          VARCHAR(40)  NULL COMMENT 'ID kunci yang dipakai HUB menandatangani permintaan ke RS ini',
  kunci_anggota_id      VARCHAR(40)  NULL COMMENT 'ID kunci yang dipakai RS ini menandatangani permintaan ke HUB',
  rahasia               TEXT         NULL COMMENT 'Terenkripsi (core/vault.js): {hub:{id,secret}, anggota:{id,secret}}',
  kunci_hub_id_lama     VARCHAR(40)  NULL COMMENT 'Kunci hub sebelum rotasi (masa tenggang)',
  rahasia_lama          TEXT         NULL,
  rahasia_lama_sampai   DATETIME     NULL,
  bagikan_keuangan      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'ANGGOTA mengizinkan hub menarik agregat pendapatan/penerimaan',
  sso_aktif             TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'ANGGOTA menerima SSO grup (bawaan NONAKTIF)',
  sso_percaya_2fa_hub   TINYINT(1)   NOT NULL DEFAULT 1 COMMENT 'Login 2FA di hub dianggap memenuhi wajib 2FA lokal',
  aktivasi_at           DATETIME     NULL,
  galat_terakhir        VARCHAR(500) NULL,
  diubah_oleh           BIGINT UNSIGNED NULL,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_grup_konfigurasi_tunggal CHECK (id = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO grup_rs_konfigurasi (id) VALUES (1);

CREATE TABLE IF NOT EXISTS grup_anggota (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode                    VARCHAR(20)  NOT NULL,
  nama                    VARCHAR(150) NOT NULL,
  url_api                 VARCHAR(255) NOT NULL COMMENT 'Base URL API anggota, mis. https://simrs.rs-a.id/api/v1',
  url_web                 VARCHAR(255) NULL COMMENT 'URL aplikasi web anggota (tujuan SSO)',
  status                  ENUM('MENUNGGU_AKTIVASI','AKTIF','DICABUT') NOT NULL DEFAULT 'MENUNGGU_AKTIVASI',
  izin_keuangan           TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Hub meminta agregat keuangan (anggota tetap memutuskan)',
  kunci_hub_id            VARCHAR(40)  NULL,
  kunci_anggota_id        VARCHAR(40)  NULL,
  rahasia                 TEXT         NULL COMMENT 'Terenkripsi: {hub:{id,secret}, anggota:{id,secret}}',
  kunci_hub_id_baru       VARCHAR(40)  NULL COMMENT 'Kunci rotasi yang sedang dipasang',
  kunci_anggota_id_baru   VARCHAR(40)  NULL,
  rahasia_baru            TEXT         NULL,
  kunci_dibuat_at         DATETIME     NULL,
  aktivasi_at             DATETIME     NULL,
  terakhir_kontak_at      DATETIME     NULL,
  versi_aplikasi          VARCHAR(40)  NULL,
  kpi_terakhir_tarik_at   DATETIME     NULL,
  kpi_terakhir_sukses_at  DATETIME     NULL,
  kpi_galat               VARCHAR(500) NULL,
  kpi_gagal_beruntun      INT UNSIGNED NOT NULL DEFAULT 0,
  dicabut_at              DATETIME     NULL,
  alasan_cabut            VARCHAR(255) NULL,
  catatan                 VARCHAR(500) NULL COMMENT 'Dasar perjanjian (PKS) pertukaran data, penanggung jawab',
  dibuat_oleh             BIGINT UNSIGNED NULL,
  created_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_grup_anggota_kode (kode),
  UNIQUE KEY uq_grup_anggota_kunci_hub (kunci_hub_id),
  UNIQUE KEY uq_grup_anggota_kunci_anggota (kunci_anggota_id),
  UNIQUE KEY uq_grup_anggota_kunci_anggota_baru (kunci_anggota_id_baru),
  KEY idx_grup_anggota_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grup_m2m_nonce (
  kunci_id        VARCHAR(40) NOT NULL,
  nonce           CHAR(32)    NOT NULL,
  kedaluwarsa_at  DATETIME    NOT NULL,
  PRIMARY KEY (kunci_id, nonce),
  KEY idx_grup_nonce_exp (kedaluwarsa_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grup_m2m_log (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  arah         ENUM('MASUK','KELUAR') NOT NULL,
  mitra_kode   VARCHAR(20)  NULL COMMENT 'Kode RS lawan (bila dikenali)',
  kunci_id     VARCHAR(40)  NULL,
  method       VARCHAR(8)   NOT NULL,
  path         VARCHAR(200) NOT NULL COMMENT 'Path M2M (tanpa body; tidak pernah berisi data pasien)',
  status_http  SMALLINT     NULL,
  kode_galat   VARCHAR(40)  NULL,
  pesan        VARCHAR(300) NULL,
  durasi_ms    INT UNSIGNED NULL,
  ip           VARCHAR(45)  NULL,
  request_id   VARCHAR(64)  NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_grup_m2m_log_waktu (created_at),
  KEY idx_grup_m2m_log_mitra (mitra_kode, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
