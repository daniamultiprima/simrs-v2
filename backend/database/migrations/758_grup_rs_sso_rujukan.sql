-- =============================================================================
-- 758 — GRUP RS: SSO GRUP & RUJUKAN INTERNAL GRUP (N3-04)
--
-- SSO (opsional, NONAKTIF bawaan — grup_rs_konfigurasi.sso_aktif): pengguna grup login di hub,
-- lalu membuka RS anggota dengan token bertanda tangan berumur 60 detik, sekali pakai
-- (grup_sso_jti). ANGGOTA yang memutuskan izin: peran hub dipetakan ke peran LOKAL
-- (grup_sso_pemetaan); setiap pengguna grup memperoleh akun bayangan lokal (grup_sso_akun) agar
-- jejak audit tetap per orang. 2FA lokal tetap dihormati.
--
-- Rujukan internal grup: rujukan keluar yang sudah ada (tabel rujukan) dikirim ke RS anggota lain
-- lewat hub berupa RINGKASAN rujukan saja (identitas minimum + ringkasan klinis rujukan; tanpa
-- alamat/telepon/No. RM asal). Hub hanya menyimpan metadata rute (grup_rujukan_rute), BUKAN isi.
-- Dasar: Permenkes 16/2024 (rujukan berbasis kompetensi), UU 27/2022 Ps. 16 (minimisasi).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS grup_sso_pemetaan (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  peran_hub     VARCHAR(40)  NOT NULL COMMENT 'Kode peran pengguna di hub (mis. MANAJEMEN)',
  username_hub  VARCHAR(50)  NULL COMMENT 'Opsional: khusus satu pengguna hub (diutamakan)',
  peran_id      BIGINT UNSIGNED NOT NULL COMMENT 'Peran LOKAL yang diberikan',
  wajib_2fa     TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Wajib login 2FA (di hub atau lokal) untuk pemetaan ini',
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  catatan       VARCHAR(255) NULL,
  dibuat_oleh   BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_grup_sso_peta (peran_hub, username_hub),
  CONSTRAINT fk_grup_sso_peta_peran FOREIGN KEY (peran_id) REFERENCES peran(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grup_sso_akun (
  pengguna_id       BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  hub_kode          VARCHAR(20)  NOT NULL,
  hub_pengguna_id   BIGINT UNSIGNED NOT NULL,
  username_hub      VARCHAR(50)  NOT NULL,
  pemetaan_id       BIGINT UNSIGNED NULL,
  terakhir_masuk_at DATETIME     NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_grup_sso_akun_hub (hub_kode, hub_pengguna_id),
  CONSTRAINT fk_grup_sso_akun_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id),
  CONSTRAINT fk_grup_sso_akun_peta FOREIGN KEY (pemetaan_id) REFERENCES grup_sso_pemetaan(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grup_sso_jti (
  jti             CHAR(36)  NOT NULL PRIMARY KEY,
  kedaluwarsa_at  DATETIME  NOT NULL,
  KEY idx_grup_sso_jti_exp (kedaluwarsa_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grup_rujukan (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  uid               CHAR(36)     NOT NULL,
  arah              ENUM('KELUAR','MASUK') NOT NULL,
  rujukan_id        BIGINT UNSIGNED NULL COMMENT 'KELUAR: rujukan sumber; MASUK: rujukan masuk lokal setelah diterima',
  mitra_kode        VARCHAR(20)  NOT NULL COMMENT 'KELUAR: RS tujuan; MASUK: RS asal',
  mitra_nama        VARCHAR(150) NULL,
  payload           JSON         NOT NULL COMMENT 'Ringkasan rujukan (lihat modules/grup-rs/rujukan.service.js)',
  status            ENUM('MENUNGGU','DITERIMA','DITOLAK','BATAL') NOT NULL DEFAULT 'MENUNGGU',
  alasan            VARCHAR(255) NULL,
  dikirim_oleh      BIGINT UNSIGNED NULL,
  diputuskan_oleh   BIGINT UNSIGNED NULL,
  diputuskan_at     DATETIME     NULL,
  kirim_jenis       ENUM('RUJUKAN','STATUS') NULL COMMENT 'Pesan keluar yang tertunda',
  kirim_status      ENUM('MENUNGGU','TERKIRIM','GAGAL') NULL,
  kirim_percobaan   INT UNSIGNED NOT NULL DEFAULT 0,
  kirim_berikut_at  DATETIME     NULL,
  kirim_galat       VARCHAR(500) NULL,
  terkirim_at       DATETIME     NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_grup_rujukan_uid_arah (uid, arah),
  KEY idx_grup_rujukan_sumber (rujukan_id, arah),
  KEY idx_grup_rujukan_daftar (arah, status, created_at),
  KEY idx_grup_rujukan_kirim (kirim_status, kirim_berikut_at),
  CONSTRAINT fk_grup_rujukan_rujukan FOREIGN KEY (rujukan_id) REFERENCES rujukan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grup_rujukan_rute (
  uid          CHAR(36)    NOT NULL PRIMARY KEY,
  asal_kode    VARCHAR(20) NOT NULL,
  tujuan_kode  VARCHAR(20) NOT NULL,
  status       ENUM('MENUNGGU','DITERIMA','DITOLAK','BATAL') NOT NULL DEFAULT 'MENUNGGU',
  created_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_grup_rute_asal (asal_kode),
  KEY idx_grup_rute_tujuan (tujuan_kode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
