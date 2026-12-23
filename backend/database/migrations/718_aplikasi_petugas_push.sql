-- =============================================================================
-- 718 — APLIKASI PETUGAS (PWA) + WEB PUSH + WORKLIST "PASIEN SAYA" (N2-30)
--
-- Dasar & standar:
--  - Web Push: RFC 8030 (HTTP push), RFC 8291 (enkripsi pesan), RFC 8292 (VAPID). Kunci VAPID disimpan
--    di registri integrasi (kode WEB_PUSH, kunci privat terenkripsi di brankas) — bukan di tabel ini.
--  - UU 27/2022 PDP (minimisasi): isi notifikasi TANPA data pasien rinci; langganan per perangkat
--    terikat ke sesi login (keluarga sesi) dan DIHAPUS saat logout/sesi dicabut/akun nonaktif.
--  - Permenkes 24/2022 RME & SNARS (KPS/PAP/SKP 2): verifikasi CPPT oleh DPJP, pelaporan nilai
--    kritis, konsultasi antar-PPA, aktivasi tim reaksi cepat — worklist "Pasien saya" membantu DPJP,
--    PPJA & konsulen melihat tugas tertunda lintas unit.
-- Idempoten (IF NOT EXISTS; izin memakai JSON_CONTAINS). Peran berizin "*" dilewati.
-- =============================================================================
SET NAMES utf8mb4;

-- Langganan push per perangkat (satu endpoint = satu peramban/perangkat).
CREATE TABLE IF NOT EXISTS push_langganan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  pengguna_id      BIGINT UNSIGNED NOT NULL,
  keluarga         BIGINT UNSIGNED NULL COMMENT 'Keluarga sesi login (sesi.keluarga) saat berlangganan — logout/cabut sesi = langganan dihapus',
  token_versi      INT NOT NULL DEFAULT 0 COMMENT 'pengguna.token_versi saat berlangganan (ganti password/nonaktif = dihapus)',
  endpoint         VARCHAR(1000) NOT NULL COMMENT 'URL layanan push (FCM/Mozilla/Apple/WNS)',
  endpoint_hash    CHAR(64) NOT NULL COMMENT 'SHA-256 endpoint (unik)',
  p256dh           VARCHAR(120) NOT NULL COMMENT 'Kunci publik ECDH peramban (base64url)',
  auth             VARCHAR(40) NOT NULL COMMENT 'Auth secret peramban (base64url)',
  vapid_kunci      VARCHAR(100) NOT NULL COMMENT 'Kunci publik VAPID yang dipakai saat berlangganan (rotasi kunci = langganan lama tidak berlaku)',
  perangkat        VARCHAR(120) NULL COMMENT 'Label perangkat dari user-agent (tanpa data pribadi)',
  terakhir_kirim_at DATETIME NULL,
  terakhir_status  SMALLINT NULL COMMENT 'Status HTTP layanan push terakhir',
  gagal_beruntun   INT NOT NULL DEFAULT 0,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_push_endpoint (endpoint_hash),
  KEY idx_push_pengguna (pengguna_id),
  KEY idx_push_keluarga (keluarga),
  CONSTRAINT fk_push_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jejak pengiriman: satu peristiwa (jenis + referensi) hanya dikirim SEKALI per pengguna.
CREATE TABLE IF NOT EXISTS push_kirim (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  jenis            VARCHAR(20) NOT NULL COMMENT 'KRITIS_LAB | KONSUL | CPPT | TTE | RRT | UJI',
  ref_id           BIGINT UNSIGNED NOT NULL COMMENT 'id order / konsul / dokumen TTE / aktivasi RRT; CPPT = YYYYMMDD (ringkasan harian)',
  pengguna_id      BIGINT UNSIGNED NOT NULL,
  jumlah_perangkat INT NOT NULL DEFAULT 0,
  terkirim         INT NOT NULL DEFAULT 0,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_push_kirim (jenis, ref_id, pengguna_id),
  KEY idx_push_kirim_waktu (created_at),
  KEY idx_push_kirim_pengguna (pengguna_id, created_at),
  CONSTRAINT fk_push_kirim_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Preferensi jenis notifikasi per pengguna (bawaan: semua aktif).
CREATE TABLE IF NOT EXISTS push_preferensi (
  pengguna_id BIGINT UNSIGNED NOT NULL,
  nonaktif    JSON NOT NULL COMMENT 'Daftar jenis yang DIMATIKAN pengguna, mis. ["CPPT"]',
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (pengguna_id),
  CONSTRAINT fk_push_pref_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Penugasan pasien ke petugas (PPJA / perawat pelaksana / dokter jaga) — sumber "Pasien saya"
-- selain DPJP (kunjungan.dokter_id) & konsulen (konsul.ke_nakes_id).
CREATE TABLE IF NOT EXISTS pasien_saya_penugasan (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  kunjungan_id BIGINT UNSIGNED NOT NULL,
  pengguna_id  BIGINT UNSIGNED NOT NULL,
  peran        ENUM('PPJA','PERAWAT','BIDAN','DOKTER_JAGA','DPJP_TAMBAHAN','LAINNYA') NOT NULL,
  catatan      VARCHAR(150) NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_psp (kunjungan_id, pengguna_id),
  KEY idx_psp_pengguna (pengguna_id, created_at),
  CONSTRAINT fk_psp_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan (id),
  CONSTRAINT fk_psp_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Izin (config/permissions/aplikasi-petugas.js) untuk database yang sudah berjalan ----------
-- Database baru memperolehnya dari database/seeds/izin-peran/aplikasi-petugas.js.
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pasien_saya.lihat')
 WHERE kode IN ('DOKTER', 'PERAWAT', 'KEPALA_UNIT', 'MPP', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"pasien_saya.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'notifikasi_push.terima')
 WHERE kode IN ('DOKTER', 'PERAWAT', 'KEPALA_UNIT', 'MPP', 'LAB', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"notifikasi_push.terima"') AND NOT JSON_CONTAINS(izin, '"*"');
