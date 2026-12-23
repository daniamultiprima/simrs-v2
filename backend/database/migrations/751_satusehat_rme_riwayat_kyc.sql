-- =============================================================================
--  751 — SATUSEHAT RME: RIWAYAT LINTAS FASYANKES (baca-saja) & KYC SATUSEHAT MOBILE (N3-17) — paket G3.
--
--  1. Riwayat lintas fasyankes: SIMRS membaca (GET/search) resource ringkas pasien dari SATUSEHAT
--     (Condition, AllergyIntolerance, MedicationRequest, MedicationStatement, Immunization,
--     Composition, Encounter) HANYA bila:
--       a. integrasi SATUSEHAT_RME diaktifkan Super Admin + dasar akses diisi (konfigurasi), DAN
--       b. ada PERSETUJUAN pasien yang masih berlaku (satusehat_riwayat_persetujuan).
--     ASUMSI: mekanisme "kode persetujuan 6 digit SATUSEHAT Mobile" untuk MEMBACA riwayat TIDAK
--     terdokumentasi publik (kode akses 6 digit di juknis KYC v6.4 hanya untuk verifikasi profil).
--     Karena itu dasar sahnya = persetujuan pasien yang dicatat RS (UU 27/2022 PDP Ps. 20 ayat 2a;
--     Permenkes 24/2022 Ps. 26 — RME dapat diakses fasyankes lain atas persetujuan pasien).
--     Data hasil baca TIDAK disimpan (ditampilkan langsung, sumber jelas); setiap akses dicatat
--     di satusehat_riwayat_akses (+ akses_rm_log lewat aturan akses kunjungan).
--  2. KYC (Verifikasi Profil SATUSEHAT Mobile): Generate URL Validasi (iframe) & Generate Kode
--     Verifikasi (challenge code) — Juknis Implementasi KYC di Fasyankes v6.4 (Mei 2025) &
--     https://satusehat.kemkes.go.id/platform/docs/id/kyc/. Kode verifikasi & URL/token TIDAK
--     disimpan (hanya ringkasan kejadian, NIK disamarkan).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS satusehat_riwayat_persetujuan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id       BIGINT UNSIGNED NOT NULL,
  status          ENUM('AKTIF','DICABUT') NOT NULL DEFAULT 'AKTIF',
  cara            ENUM('TERTULIS','ELEKTRONIK_TTD','LISAN_DISAKSIKAN') NOT NULL,
  ruang_lingkup   JSON         NOT NULL COMMENT 'Resource SATUSEHAT yang boleh dibaca',
  berlaku_sampai  DATE         NOT NULL,
  keterangan      VARCHAR(255) NOT NULL COMMENT 'Nomor/tanggal formulir persetujuan, nama saksi (lisan)',
  dicatat_by      BIGINT UNSIGNED NOT NULL,
  dicabut_by      BIGINT UNSIGNED NULL,
  dicabut_at      DATETIME     NULL,
  alasan_cabut    VARCHAR(255) NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_ssrp_pasien (pasien_id, status, berlaku_sampai),
  CONSTRAINT fk_ssrp_pasien  FOREIGN KEY (pasien_id)  REFERENCES pasien(id),
  CONSTRAINT fk_ssrp_dicatat FOREIGN KEY (dicatat_by) REFERENCES pengguna(id),
  CONSTRAINT fk_ssrp_dicabut FOREIGN KEY (dicabut_by) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS satusehat_riwayat_akses (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id       BIGINT UNSIGNED NOT NULL,
  kunjungan_id    BIGINT UNSIGNED NULL,
  pengguna_id     BIGINT UNSIGNED NOT NULL,
  persetujuan_id  BIGINT UNSIGNED NULL,
  resource        JSON         NULL COMMENT 'Resource yang diminta',
  jumlah          JSON         NULL COMMENT 'Jumlah entri per resource (tanpa isi klinis)',
  status          ENUM('BERHASIL','SEBAGIAN','GAGAL','DITOLAK') NOT NULL,
  pesan           VARCHAR(500) NULL,
  ip              VARCHAR(45)  NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ssra_pasien (pasien_id, created_at),
  KEY idx_ssra_pengguna (pengguna_id, created_at),
  KEY idx_ssra_waktu (created_at),
  CONSTRAINT fk_ssra_pasien    FOREIGN KEY (pasien_id)   REFERENCES pasien(id),
  CONSTRAINT fk_ssra_pengguna  FOREIGN KEY (pengguna_id) REFERENCES pengguna(id),
  CONSTRAINT fk_ssra_persetujuan FOREIGN KEY (persetujuan_id) REFERENCES satusehat_riwayat_persetujuan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS satusehat_kyc_log (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis             ENUM('URL_VALIDASI','KODE_VERIFIKASI') NOT NULL,
  pasien_id         BIGINT UNSIGNED NULL,
  nik_samaran       VARCHAR(20)  NULL COMMENT 'NIK pasien/agen disamarkan (4 awal + 4 akhir)',
  ihs_number        VARCHAR(30)  NULL,
  status            ENUM('BERHASIL','GAGAL') NOT NULL,
  kedaluwarsa_at    VARCHAR(40)  NULL COMMENT 'expired_timestamp dari SATUSEHAT (kode verifikasi)',
  http_status       SMALLINT     NULL,
  pesan             VARCHAR(500) NULL,
  pengguna_id       BIGINT UNSIGNED NOT NULL,
  ip                VARCHAR(45)  NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_sskyc_waktu (created_at),
  KEY idx_sskyc_pasien (pasien_id),
  CONSTRAINT fk_sskyc_pasien   FOREIGN KEY (pasien_id)   REFERENCES pasien(id),
  CONSTRAINT fk_sskyc_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Penanda "dikirim RS ini" pada riwayat: cari ID resource SATUSEHAT milik RS (indeks baru, idempoten).
SET @ada := (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'satusehat_resource' AND index_name = 'idx_ssres_resource');
SET @sql := IF(@ada = 0, 'CREATE INDEX idx_ssres_resource ON satusehat_resource (resource_type, resource_id)', 'SELECT 1');
PREPARE st FROM @sql;
EXECUTE st;
DEALLOCATE PREPARE st;

-- Izin peran bawaan (database BARU: database/seeds/izin-peran/satusehat-rme.js).
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'satusehat_rme.lihat') WHERE kode IN ('DOKTER', 'REKAM_MEDIS', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"satusehat_rme.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'satusehat_rme.persetujuan') WHERE kode IN ('PENDAFTARAN', 'DOKTER', 'REKAM_MEDIS', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"satusehat_rme.persetujuan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'satusehat_rme.kyc') WHERE kode IN ('PENDAFTARAN', 'REKAM_MEDIS', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"satusehat_rme.kyc"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'satusehat_rme.log') WHERE kode IN ('REKAM_MEDIS', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"satusehat_rme.log"') AND NOT JSON_CONTAINS(izin, '"*"');
