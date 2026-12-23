-- =============================================================================
-- 717 — APM / ANJUNGAN SEP MANDIRI (N2-29)
--
-- Anjungan Pasien Mandiri: peserta JKN memindai/mengetik No. rujukan, No. surat kontrol, atau No. kartu →
-- cek kepesertaan & rujukan (VClaim) → validasi biometrik (sidik jari / FRISTA, gerbang modul
-- sep-biometrik) → pendaftaran RJ + SEP → cetak SEP & nomor antrean poli.
-- Dasar: kewajiban SEP untuk pelayanan JKN (Perpres 82/2018 jo. Peraturan BPJS Kesehatan tentang
-- penjaminan), validasi biometrik peserta FKRTL (BPJS Kesehatan 2025–2026), KAK SIMRS RSUD (APM).
--
--  1. apm_perangkat : perangkat anjungan TERDAFTAR. Endpoint publik anjungan hanya melayani perangkat
--                     dengan token perangkat (disimpan sebagai hash SHA-256; token asli hanya ditampilkan
--                     sekali saat dibuat / diganti). Dapat dinonaktifkan / dicabut.
--  2. apm_sesi_sep  : sesi transaksi SEP mandiri (token sesi ber-hash, kedaluwarsa 10 menit) — jejak
--                     setiap upaya (berhasil / gagal + alasan) untuk pemantauan loket. Tidak menyimpan
--                     data klinis; No. kartu disamarkan saat ditampilkan.
--  3. antrean.sumber sudah memiliki nilai 'APM' (tiket dari anjungan).
--  4. Izin apm.{lihat,kelola} untuk peran bawaan (database berjalan; database baru dari
--     database/seeds/izin-peran/apm-sep.js). Peran berizin "*" dilewati; idempoten.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS apm_perangkat (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode               VARCHAR(30)  NOT NULL,
  nama               VARCHAR(100) NOT NULL,
  lokasi             VARCHAR(150) NULL,
  token_hash         CHAR(64)     NOT NULL COMMENT 'SHA-256 heksa token perangkat',
  token_awal         VARCHAR(12)  NOT NULL COMMENT 'Awalan token untuk identifikasi (bukan rahasia)',
  fitur_sep          TINYINT(1)   NOT NULL DEFAULT 1 COMMENT 'Layanan SEP mandiri diaktifkan di perangkat ini',
  aktif              TINYINT(1)   NOT NULL DEFAULT 1,
  terakhir_aktif_at  DATETIME     NULL,
  terakhir_ip        VARCHAR(45)  NULL,
  token_diganti_at   DATETIME     NULL,
  created_by         BIGINT UNSIGNED NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_apm_kode (kode),
  UNIQUE KEY uq_apm_token (token_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS apm_sesi_sep (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  token_hash         CHAR(64)     NOT NULL,
  perangkat_id       BIGINT UNSIGNED NOT NULL,
  jenis_referensi    ENUM('RUJUKAN','KONTROL','KARTU') NOT NULL,
  nomor_referensi    VARCHAR(40)  NOT NULL,
  no_kartu           VARCHAR(13)  NULL,
  pasien_id          BIGINT UNSIGNED NULL,
  unit_id            BIGINT UNSIGNED NULL,
  dokter_id          BIGINT UNSIGNED NULL,
  data               JSON NULL COMMENT 'Data referensi terverifikasi untuk penerbitan SEP (server-side)',
  status             ENUM('DICEK','BIOMETRIK_OK','SELESAI','GAGAL') NOT NULL DEFAULT 'DICEK',
  status_biometrik   ENUM('VALID','BELUM','GAGAL_CEK') NULL,
  kunjungan_id       BIGINT UNSIGNED NULL,
  antrean_id         BIGINT UNSIGNED NULL,
  no_sep             VARCHAR(30)  NULL,
  pesan              VARCHAR(255) NULL COMMENT 'Alasan gagal / catatan',
  ip                 VARCHAR(45)  NULL,
  kedaluwarsa_at     DATETIME     NOT NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_apm_sesi_token (token_hash),
  KEY idx_apm_sesi_waktu (created_at),
  KEY idx_apm_sesi_kartu (no_kartu, created_at),
  KEY idx_apm_sesi_perangkat (perangkat_id, created_at),
  CONSTRAINT fk_apm_sesi_perangkat FOREIGN KEY (perangkat_id) REFERENCES apm_perangkat(id),
  CONSTRAINT fk_apm_sesi_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_apm_sesi_unit      FOREIGN KEY (unit_id)      REFERENCES unit(id),
  CONSTRAINT fk_apm_sesi_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id),
  CONSTRAINT fk_apm_sesi_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_apm_sesi_antrean   FOREIGN KEY (antrean_id)   REFERENCES antrean(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Izin peran bawaan ------------------------------------------------------------------------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'apm.lihat')
 WHERE kode IN ('PENDAFTARAN', 'MANAJEMEN', 'ADMIN')
   AND NOT JSON_CONTAINS(izin, '"apm.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'apm.kelola')
 WHERE kode IN ('ADMIN')
   AND NOT JSON_CONTAINS(izin, '"apm.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
