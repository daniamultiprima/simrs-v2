-- =============================================================================
-- 713 — PORTAL PASIEN LANJUTAN (N3-07)
--
--  1. portal_resep_ulang (+ _item) : permintaan resep ulang obat KRONIS dari portal → divalidasi
--     dokter/apoteker (Permenkes 72/2016: resep tetap ditulis dokter; portal hanya PERMINTAAN, bukan resep).
--  2. portal_pengingat_obat (+ _kirim) : pengingat minum obat yang diatur pasien sendiri (persetujuan
--     notifikasi tetap berlaku; satu jadwal = satu pesan, tercatat & tidak terkirim ganda).
--  3. portal_edukasi : materi edukasi pasien yang dikelola admin (PKRS — STARKES HPK/PPK edukasi).
--  4. portal_akses_keluarga : akses keluarga/wali ke portal pasien dengan PERSETUJUAN pasien, hak
--     terbatas per fitur, masa berlaku, dapat dicabut, dan setiap akses beraudit
--     (UU 27/2022 PDP Ps. 20 — dasar pemrosesan persetujuan; Permenkes 24/2022 Ps. 32 kerahasiaan RM;
--     UU 17/2023 Ps. 274: keluarga hanya dengan persetujuan pasien / wali sah bagi pasien tidak cakap).
--  5. portal_sesi.konteks_akses_id : sesi wali yang sedang membuka data pasien lain.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS portal_resep_ulang (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_permintaan      VARCHAR(30)  NOT NULL,
  pasien_id          BIGINT UNSIGNED NOT NULL,
  diajukan_oleh_id   BIGINT UNSIGNED NOT NULL COMMENT 'Pasien pemilik akun portal yang mengajukan (pasien sendiri / wali)',
  resep_asal_id      BIGINT UNSIGNED NOT NULL,
  dokter_id          BIGINT UNSIGNED NULL COMMENT 'Dokter penulis resep asal',
  depo_id            BIGINT UNSIGNED NULL,
  catatan_pasien     VARCHAR(500) NULL,
  status             ENUM('DIAJUKAN','DISETUJUI','DITOLAK','SELESAI','DIBATALKAN') NOT NULL DEFAULT 'DIAJUKAN',
  diputuskan_oleh    BIGINT UNSIGNED NULL COMMENT 'pengguna (dokter/apoteker)',
  diputuskan_peran   ENUM('DOKTER','APOTEKER') NULL,
  diputuskan_at      DATETIME NULL,
  catatan_keputusan  VARCHAR(500) NULL,
  tanggal_ambil      DATE NULL COMMENT 'Tanggal pasien diminta datang/kontrol untuk mengambil',
  resep_id           BIGINT UNSIGNED NULL COMMENT 'Resep baru yang ditulis dokter atas permintaan ini',
  selesai_at         DATETIME NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_resep_ulang_no (no_permintaan),
  KEY idx_resep_ulang_status (status, created_at),
  KEY idx_resep_ulang_pasien (pasien_id, status),
  CONSTRAINT fk_ru_pasien  FOREIGN KEY (pasien_id)        REFERENCES pasien(id),
  CONSTRAINT fk_ru_oleh    FOREIGN KEY (diajukan_oleh_id) REFERENCES pasien(id),
  CONSTRAINT fk_ru_asal    FOREIGN KEY (resep_asal_id)    REFERENCES resep(id),
  CONSTRAINT fk_ru_dokter  FOREIGN KEY (dokter_id)        REFERENCES nakes(id),
  CONSTRAINT fk_ru_depo    FOREIGN KEY (depo_id)          REFERENCES unit(id),
  CONSTRAINT fk_ru_resep   FOREIGN KEY (resep_id)         REFERENCES resep(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS portal_resep_ulang_item (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  permintaan_id    BIGINT UNSIGNED NOT NULL,
  resep_item_id    BIGINT UNSIGNED NOT NULL COMMENT 'Item resep asal (obat kronis)',
  barang_id        BIGINT UNSIGNED NOT NULL,
  qty              DECIMAL(10,2) NOT NULL,
  signa            VARCHAR(100) NOT NULL,
  UNIQUE KEY uq_ru_item (permintaan_id, resep_item_id),
  CONSTRAINT fk_rui_permintaan FOREIGN KEY (permintaan_id) REFERENCES portal_resep_ulang(id) ON DELETE CASCADE,
  CONSTRAINT fk_rui_item       FOREIGN KEY (resep_item_id) REFERENCES resep_item(id),
  CONSTRAINT fk_rui_barang     FOREIGN KEY (barang_id)     REFERENCES barang(id),
  CONSTRAINT chk_rui_qty CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS portal_pengingat_obat (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id        BIGINT UNSIGNED NOT NULL,
  dibuat_oleh_id   BIGINT UNSIGNED NOT NULL COMMENT 'Pasien pemilik akun portal (pasien sendiri / wali)',
  nama_obat        VARCHAR(150) NOT NULL,
  barang_id        BIGINT UNSIGNED NULL,
  dosis            VARCHAR(100) NULL COMMENT 'mis. 1 tablet sesudah makan',
  jam              JSON NOT NULL COMMENT 'Array "HH:MM" (maks 6)',
  mulai            DATE NOT NULL,
  sampai           DATE NULL,
  aktif            TINYINT(1) NOT NULL DEFAULT 1,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_pengingat_aktif (aktif, mulai, sampai),
  KEY idx_pengingat_pasien (pasien_id),
  CONSTRAINT fk_pengingat_pasien FOREIGN KEY (pasien_id)      REFERENCES pasien(id) ON DELETE CASCADE,
  CONSTRAINT fk_pengingat_oleh   FOREIGN KEY (dibuat_oleh_id) REFERENCES pasien(id) ON DELETE CASCADE,
  CONSTRAINT fk_pengingat_barang FOREIGN KEY (barang_id)      REFERENCES barang(id) ON DELETE SET NULL,
  CONSTRAINT chk_pengingat_tanggal CHECK (sampai IS NULL OR sampai >= mulai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS portal_pengingat_kirim (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengingat_id   BIGINT UNSIGNED NOT NULL,
  jadwal         DATETIME NOT NULL,
  hasil          VARCHAR(120) NULL COMMENT 'ID antrean notifikasi atau alasan tidak dikirim',
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pengingat_jadwal (pengingat_id, jadwal),
  CONSTRAINT fk_pkirim_pengingat FOREIGN KEY (pengingat_id) REFERENCES portal_pengingat_obat(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS portal_edukasi (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  judul        VARCHAR(200) NOT NULL,
  kategori     VARCHAR(60)  NOT NULL DEFAULT 'Umum',
  ringkasan    VARCHAR(500) NULL,
  isi          TEXT         NOT NULL COMMENT 'Teks biasa (paragraf dipisah baris kosong) — tidak dirender sebagai HTML',
  url_video    VARCHAR(500) NULL COMMENT 'Tautan https video edukasi (opsional)',
  sumber       VARCHAR(255) NULL COMMENT 'Rujukan materi (mis. Kemenkes, PKRS RS)',
  terbit       TINYINT(1)   NOT NULL DEFAULT 0,
  urutan       INT          NOT NULL DEFAULT 0,
  created_by   BIGINT UNSIGNED NULL,
  updated_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at   DATETIME NULL,
  KEY idx_edukasi_terbit (terbit, kategori, urutan)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS portal_akses_keluarga (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id          BIGINT UNSIGNED NOT NULL COMMENT 'Pemilik data (yang memberi akses)',
  wali_pasien_id     BIGINT UNSIGNED NOT NULL COMMENT 'Keluarga/wali (punya No. RM & akun portal sendiri)',
  hubungan           ENUM('ORANG_TUA','ANAK','SUAMI_ISTRI','SAUDARA','WALI_HUKUM','LAINNYA') NOT NULL,
  hak                JSON NOT NULL COMMENT 'Array fitur: ANTREAN, BOOKING, HASIL, TAGIHAN, SURAT, RIWAYAT, RESEP_ULANG, PENGINGAT, KOMPLAIN',
  status             ENUM('MENUNGGU','AKTIF','DITOLAK','DICABUT') NOT NULL DEFAULT 'MENUNGGU',
  berlaku_sampai     DATE NULL,
  dibuat_oleh        ENUM('PASIEN','PETUGAS') NOT NULL,
  petugas_id         BIGINT UNSIGNED NULL,
  dasar              VARCHAR(255) NULL COMMENT 'Dasar pemberian oleh petugas (mis. formulir persetujuan / penetapan wali)',
  diterima_at        DATETIME NULL,
  dicabut_at         DATETIME NULL,
  dicabut_oleh       ENUM('PASIEN','WALI','PETUGAS') NULL,
  alasan_cabut       VARCHAR(255) NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_akses_pasien (pasien_id, status),
  KEY idx_akses_wali (wali_pasien_id, status),
  CONSTRAINT fk_akses_pasien FOREIGN KEY (pasien_id)      REFERENCES pasien(id) ON DELETE CASCADE,
  CONSTRAINT fk_akses_wali   FOREIGN KEY (wali_pasien_id) REFERENCES pasien(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE portal_sesi
  ADD COLUMN konteks_akses_id BIGINT UNSIGNED NULL COMMENT 'Akses keluarga yang sedang dipakai (NULL = data sendiri)' AFTER pasien_id;
