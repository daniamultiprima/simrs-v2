-- =============================================================================
-- 757 — GRUP RS: MASTER BERSAMA BERVERSI (N3-04)
--
-- HUB menerbitkan paket master berversi (per jenis): OBAT (formularium & atribut keselamatan —
-- high alert, LASA/tall-man, AWaRe/ATC/DDD; STARKES SKP 3, Permenkes 72/2016, Permenkes 28/2021),
-- LAYANAN (+ tarif acuan per kelas), ICD10/ICD9CM (nama tampilan & status aktif), FORM_TEMPLATE.
-- ANGGOTA menerima paket, meninjau PERBEDAAN per item terhadap data lokal, lalu MENERIMA atau
-- MENOLAK per item — data lokal TIDAK PERNAH ditimpa tanpa persetujuan. Setiap penerapan
-- dicatat (sebelum/sesudah) di grup_master_sinkron_log; ringkasan keputusan dilaporkan ke hub.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS grup_master_paket (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  uid           CHAR(36)     NOT NULL,
  jenis         ENUM('OBAT','LAYANAN','ICD10','ICD9CM','FORM_TEMPLATE') NOT NULL,
  versi         INT UNSIGNED NULL COMMENT 'Nomor versi per jenis, ditetapkan saat terbit',
  judul         VARCHAR(150) NOT NULL,
  catatan       VARCHAR(1000) NULL,
  opsi          JSON         NULL COMMENT '{sertakan_tarif, sertakan_formularium}',
  items         JSON         NOT NULL COMMENT 'Potret item master hub saat paket dibuat',
  jumlah_item   INT UNSIGNED NOT NULL,
  status        ENUM('DRAFT','TERBIT') NOT NULL DEFAULT 'DRAFT',
  dibuat_oleh   BIGINT UNSIGNED NULL,
  terbit_oleh   BIGINT UNSIGNED NULL,
  terbit_at     DATETIME     NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_grup_paket_uid (uid),
  UNIQUE KEY uq_grup_paket_versi (jenis, versi),
  KEY idx_grup_paket_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grup_master_distribusi (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  paket_id      BIGINT UNSIGNED NOT NULL,
  anggota_id    BIGINT UNSIGNED NOT NULL,
  status        ENUM('MENUNGGU','TERKIRIM','GAGAL') NOT NULL DEFAULT 'MENUNGGU',
  percobaan     INT UNSIGNED NOT NULL DEFAULT 0,
  berikut_at    DATETIME     NULL,
  galat         VARCHAR(500) NULL,
  terkirim_at   DATETIME     NULL,
  laporan       JSON         NULL COMMENT 'Ringkasan keputusan anggota {diterapkan, ditolak, menunggu}',
  laporan_at    DATETIME     NULL,
  UNIQUE KEY uq_grup_distribusi (paket_id, anggota_id),
  KEY idx_grup_distribusi_antre (status, berikut_at),
  CONSTRAINT fk_grup_distribusi_paket FOREIGN KEY (paket_id) REFERENCES grup_master_paket(id) ON DELETE CASCADE,
  CONSTRAINT fk_grup_distribusi_anggota FOREIGN KEY (anggota_id) REFERENCES grup_anggota(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grup_master_masuk (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  uid                  CHAR(36)     NOT NULL,
  hub_kode             VARCHAR(20)  NOT NULL,
  jenis                ENUM('OBAT','LAYANAN','ICD10','ICD9CM','FORM_TEMPLATE') NOT NULL,
  versi                INT UNSIGNED NOT NULL,
  judul                VARCHAR(150) NOT NULL,
  catatan              VARCHAR(1000) NULL,
  opsi                 JSON         NULL,
  jumlah_item          INT UNSIGNED NOT NULL,
  status               ENUM('BARU','SEBAGIAN','SELESAI') NOT NULL DEFAULT 'BARU',
  diterima_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  selesai_at           DATETIME     NULL,
  laporan_terkirim     TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '0 = ringkasan keputusan belum terkirim ke hub',
  laporan_percobaan    INT UNSIGNED NOT NULL DEFAULT 0,
  laporan_berikut_at   DATETIME     NULL,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_grup_masuk_uid (uid),
  KEY idx_grup_masuk_status (status, diterima_at),
  KEY idx_grup_masuk_laporan (laporan_terkirim, laporan_berikut_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grup_master_masuk_item (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  masuk_id        BIGINT UNSIGNED NOT NULL,
  kunci           VARCHAR(60)  NOT NULL COMMENT 'Kode item (kode barang/layanan/ICD/template)',
  data            JSON         NOT NULL,
  status          ENUM('MENUNGGU','DITERAPKAN','DITOLAK') NOT NULL DEFAULT 'MENUNGGU',
  alasan          VARCHAR(255) NULL,
  diputuskan_oleh BIGINT UNSIGNED NULL,
  diputuskan_at   DATETIME     NULL,
  UNIQUE KEY uq_grup_masuk_item (masuk_id, kunci),
  CONSTRAINT fk_grup_masuk_item FOREIGN KEY (masuk_id) REFERENCES grup_master_masuk(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS grup_master_sinkron_log (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  masuk_id      BIGINT UNSIGNED NOT NULL,
  item_id       BIGINT UNSIGNED NOT NULL,
  jenis         VARCHAR(20)  NOT NULL,
  kunci         VARCHAR(60)  NOT NULL,
  versi         INT UNSIGNED NOT NULL,
  aksi          ENUM('TAMBAH','UBAH','SAMA','TOLAK') NOT NULL,
  sebelum       JSON         NULL,
  sesudah       JSON         NULL,
  alasan        VARCHAR(255) NULL,
  pengguna_id   BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_grup_sinkron_item (jenis, kunci, versi),
  KEY idx_grup_sinkron_waktu (created_at),
  CONSTRAINT fk_grup_sinkron_masuk FOREIGN KEY (masuk_id) REFERENCES grup_master_masuk(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
