-- =============================================================================
--  050 — SISTEM: integrasi terenkripsi, menu dinamis, hierarki pengguna
-- =============================================================================

-- Kredensial & konfigurasi integrasi (BPJS, SATUSEHAT, E-Klaim, SIRANAP, SMTP, WA).
-- Kolom `rahasia` berisi ciphertext AES-256-GCM (lihat src/core/vault.js).
CREATE TABLE IF NOT EXISTS integrasi (
  kode            VARCHAR(40)  NOT NULL PRIMARY KEY,
  aktif           TINYINT(1)   NOT NULL DEFAULT 0,
  mode            ENUM('DEV','PROD') NOT NULL DEFAULT 'DEV',
  konfigurasi     JSON         NOT NULL,
  rahasia         TEXT         NULL,
  uji_terakhir_at DATETIME     NULL,
  uji_status      VARCHAR(255) NULL,
  updated_by      BIGINT UNSIGNED NULL,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Log setiap panggilan integrasi (keluar ke BPJS/Kemenkes, atau masuk dari Mobile JKN).
CREATE TABLE IF NOT EXISTS integrasi_log (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(40)  NOT NULL,
  arah         ENUM('KELUAR','MASUK') NOT NULL DEFAULT 'KELUAR',
  method       VARCHAR(10)  NULL,
  endpoint     VARCHAR(500) NULL,
  status_http  SMALLINT     NULL,
  kode_respon  VARCHAR(20)  NULL COMMENT 'metaData.code / kode error penyedia',
  pesan        VARCHAR(500) NULL,
  durasi_ms    INT          NULL,
  request      TEXT         NULL COMMENT 'Ringkas, tanpa rahasia',
  response     TEXT         NULL COMMENT 'Ringkas (maks 4 KB)',
  pengguna_id  BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ilog_kode (kode, created_at),
  KEY idx_ilog_waktu (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- MENU DINAMIS. Baris bawaan (is_sistem=1) disinkronkan otomatis dari
-- src/config/menus/*.js saat server start. Super Admin boleh mengganti label,
-- ikon, urutan, aktif (is_diubah=1 → perubahan tidak ditimpa sinkronisasi),
-- dan menambah tautan kustom (is_sistem=0), mis. link e-learning / perpustakaan.
CREATE TABLE IF NOT EXISTS menu (
  kode         VARCHAR(60)  NOT NULL PRIMARY KEY,
  induk_kode   VARCHAR(60)  NULL COMMENT 'NULL = grup/menu tingkat atas',
  label        VARCHAR(100) NOT NULL,
  ikon         VARCHAR(60)  NULL COMMENT 'Nama ikon lucide (kebab-case), mis. "stethoscope"',
  href         VARCHAR(255) NULL COMMENT 'NULL untuk grup',
  izin         JSON         NULL COMMENT 'Salah satu izin ini dibutuhkan; NULL = semua pengguna login',
  urutan       INT          NOT NULL DEFAULT 0,
  kata_kunci   VARCHAR(255) NULL,
  eksternal    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = buka di tab baru',
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  is_sistem    TINYINT(1)   NOT NULL DEFAULT 1,
  is_diubah    TINYINT(1)   NOT NULL DEFAULT 0,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_menu_induk (induk_kode, urutan)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- HIERARKI ("tangga") pengguna:
--   level 100 Super Admin (pemilik sistem/vendor) > 80 Admin RS > 60 Kepala Instalasi/Unit
--   > 40 Staf > 20 Terbatas. Pengguna hanya boleh mengelola peran/pengguna dengan
--   level LEBIH RENDAH dan tidak boleh memberi izin yang tidak ia miliki.
ALTER TABLE peran
  ADD COLUMN level TINYINT UNSIGNED NOT NULL DEFAULT 40 AFTER nama,
  ADD COLUMN menu JSON NULL COMMENT 'Daftar kode menu yang tampil; NULL = otomatis dari izin' AFTER izin;

-- Penyesuaian per pengguna (seperti pilihan menu per user di v1), di atas izin perannya.
ALTER TABLE pengguna
  ADD COLUMN izin_tambah JSON NULL COMMENT 'Izin tambahan khusus pengguna ini' AFTER unit_ids,
  ADD COLUMN izin_kurang JSON NULL COMMENT 'Izin peran yang dicabut khusus pengguna ini' AFTER izin_tambah,
  ADD COLUMN menu_sembunyi JSON NULL COMMENT 'Kode menu yang disembunyikan untuk pengguna ini' AFTER izin_kurang,
  ADD COLUMN atasan_id BIGINT UNSIGNED NULL COMMENT 'Atasan langsung (untuk persetujuan berjenjang)' AFTER menu_sembunyi,
  ADD COLUMN foto_path VARCHAR(255) NULL AFTER atasan_id,
  ADD CONSTRAINT fk_pengguna_atasan FOREIGN KEY (atasan_id) REFERENCES pengguna(id) ON DELETE SET NULL;

UPDATE peran SET level = 100 WHERE kode = 'SUPERADMIN';
UPDATE peran SET level = 80  WHERE kode = 'ADMIN';
UPDATE peran SET level = 60  WHERE kode = 'MANAJEMEN';

-- Penjamin: hapus kategori "PEMERINTAH" (nuansa daerah) → "JAMINAN_LAIN"
-- untuk program jaminan nasional non-BPJS Kesehatan (Jasa Raharja, BPJS TK, Taspen, Asabri).
ALTER TABLE penjamin MODIFY jenis ENUM('UMUM','BPJS','ASURANSI','PERUSAHAAN','PEMERINTAH','JAMINAN_LAIN') NOT NULL;
UPDATE penjamin SET jenis = 'JAMINAN_LAIN' WHERE jenis = 'PEMERINTAH';
ALTER TABLE penjamin MODIFY jenis ENUM('UMUM','BPJS','ASURANSI','PERUSAHAAN','JAMINAN_LAIN') NOT NULL;

-- Kompetensi layanan RS (Permenkes 6/2026: klasifikasi RS berbasis kompetensi per
-- kelompok layanan — Dasar / Madya / Utama / Paripurna; menggantikan kelas A/B/C/D).
CREATE TABLE IF NOT EXISTS kompetensi_layanan (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kelompok      VARCHAR(120) NOT NULL COMMENT 'mis. Kardiovaskular, Onkologi, KIA, Stroke, Uronefrologi',
  tingkat       ENUM('DASAR','MADYA','UTAMA','PARIPURNA') NOT NULL,
  no_penetapan  VARCHAR(80)  NULL,
  berlaku_sampai DATE        NULL,
  keterangan    VARCHAR(255) NULL,
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  UNIQUE KEY uq_kompetensi (kelompok)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
