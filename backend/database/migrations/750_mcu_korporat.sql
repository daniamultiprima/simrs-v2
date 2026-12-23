-- =============================================================================
--  750 — PORTAL MCU KORPORAT (N3-16) — paket G3.
--
--  Klien korporat (perusahaan dari master penjamin + kontrak MCU) memperoleh akun portal
--  terpisah dari login petugas & portal pasien. Pengguna HR:
--   - login email + kata sandi (bcrypt) + kode OTP 6 digit (email/WA) = dua faktor;
--   - hanya melihat karyawan perusahaannya sendiri yang MCU-nya DIBIAYAI perusahaan
--     (mcu_peserta.penjamin_id = penjamin akun);
--   - bawaan hanya KESIMPULAN kelaikan kerja; hasil rinci hanya bila karyawan memberi
--     persetujuan (mcu_persetujuan_hasil, riwayat append-only).
--
--  Dasar: UU 27/2022 PDP Ps. 20 (dasar pemrosesan: persetujuan eksplisit subjek data),
--  Ps. 16 (minimalisasi), PP 33/2026; Permenkes 24/2022 Ps. 32 (kerahasiaan isi RM —
--  pembukaan atas persetujuan pasien); Permenaker 2/1980 & PP 88/2019 (pemeriksaan
--  kesehatan tenaga kerja: pemberi kerja menerima hasil kelaikan kerja).
-- =============================================================================
SET NAMES utf8mb4;

-- Akun klien korporat = satu perusahaan (penjamin).
CREATE TABLE IF NOT EXISTS mcu_korporat_akun (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penjamin_id     BIGINT UNSIGNED NOT NULL,
  nama_tampilan   VARCHAR(150) NULL COMMENT 'Nama perusahaan di portal (kosong = nama penjamin)',
  kontak_nama     VARCHAR(120) NULL,
  kontak_email    VARCHAR(120) NULL,
  catatan         VARCHAR(500) NULL,
  aktif           TINYINT(1)   NOT NULL DEFAULT 1,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mcuka_penjamin (penjamin_id),
  CONSTRAINT fk_mcuka_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pengguna HR (bukan tabel `pengguna` petugas → tidak bisa login ke aplikasi petugas).
CREATE TABLE IF NOT EXISTS mcu_korporat_pengguna (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  akun_id               BIGINT UNSIGNED NOT NULL,
  nama                  VARCHAR(120) NOT NULL,
  email                 VARCHAR(120) NOT NULL,
  no_hp                 VARCHAR(20)  NULL,
  jabatan               VARCHAR(100) NULL,
  hak                   JSON         NOT NULL COMMENT 'Subset: PESERTA, PENGAJUAN, REKAP, TAGIHAN',
  kanal_otp             ENUM('EMAIL','WA') NOT NULL DEFAULT 'EMAIL',
  password_hash         VARCHAR(100) NOT NULL,
  harus_ganti_password  TINYINT(1)   NOT NULL DEFAULT 1,
  password_diubah_at    DATETIME     NULL,
  gagal_login           SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  terkunci_sampai       DATETIME     NULL,
  login_terakhir_at     DATETIME     NULL,
  aktif                 TINYINT(1)   NOT NULL DEFAULT 1,
  created_by            BIGINT UNSIGNED NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mcukp_email (email),
  KEY idx_mcukp_akun (akun_id),
  CONSTRAINT fk_mcukp_akun FOREIGN KEY (akun_id) REFERENCES mcu_korporat_akun(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tantangan OTP (langkah ke-2). Kode disimpan sebagai HMAC, bukan teks.
CREATE TABLE IF NOT EXISTS mcu_korporat_otp (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tantangan_hash  CHAR(64)     NOT NULL,
  pengguna_id     BIGINT UNSIGNED NOT NULL,
  kode_hash       CHAR(64)     NOT NULL,
  kanal           ENUM('EMAIL','WA') NOT NULL,
  percobaan       TINYINT UNSIGNED NOT NULL DEFAULT 0,
  expired_at      DATETIME     NOT NULL,
  used_at         DATETIME     NULL,
  ip              VARCHAR(45)  NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mcuko_tantangan (tantangan_hash),
  KEY idx_mcuko_pengguna (pengguna_id, created_at),
  CONSTRAINT fk_mcuko_pengguna FOREIGN KEY (pengguna_id) REFERENCES mcu_korporat_pengguna(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sesi portal korporat (token acak 256-bit; hanya hash yang disimpan).
CREATE TABLE IF NOT EXISTS mcu_korporat_sesi (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengguna_id     BIGINT UNSIGNED NOT NULL,
  token_hash      CHAR(64)     NOT NULL,
  idle_sampai     DATETIME     NOT NULL,
  maks_sampai     DATETIME     NOT NULL,
  ip              VARCHAR(45)  NULL,
  user_agent      VARCHAR(255) NULL,
  revoked_at      DATETIME     NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mcuks_token (token_hash),
  KEY idx_mcuks_pengguna (pengguna_id, revoked_at),
  CONSTRAINT fk_mcuks_pengguna FOREIGN KEY (pengguna_id) REFERENCES mcu_korporat_pengguna(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pengajuan peserta & jadwal MCU massal dari HR → diperiksa & diproses petugas MCU.
CREATE TABLE IF NOT EXISTS mcu_korporat_pengajuan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_pengajuan     VARCHAR(30)  NOT NULL,
  akun_id          BIGINT UNSIGNED NOT NULL,
  pengguna_id      BIGINT UNSIGNED NOT NULL COMMENT 'Pengguna HR pengaju',
  paket_id         BIGINT UNSIGNED NOT NULL,
  tanggal          DATE         NOT NULL COMMENT 'Tanggal MCU yang diminta',
  batch            VARCHAR(60)  NULL,
  catatan          VARCHAR(500) NULL,
  jumlah_peserta   INT UNSIGNED NOT NULL,
  baris            JSON         NOT NULL COMMENT 'Baris peserta tervalidasi (identitas minimal untuk pendaftaran)',
  status           ENUM('DIAJUKAN','SELESAI','DITOLAK','DIBATALKAN') NOT NULL DEFAULT 'DIAJUKAN',
  hasil            JSON         NULL COMMENT 'Hasil pendaftaran per baris (no MCU / alasan gagal)',
  jumlah_berhasil  INT UNSIGNED NULL,
  jumlah_gagal     INT UNSIGNED NULL,
  alasan_tolak     VARCHAR(255) NULL,
  diproses_by      BIGINT UNSIGNED NULL,
  diproses_at      DATETIME     NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_mcukj_no (no_pengajuan),
  KEY idx_mcukj_akun (akun_id, status),
  KEY idx_mcukj_status (status, tanggal),
  CONSTRAINT fk_mcukj_akun     FOREIGN KEY (akun_id)     REFERENCES mcu_korporat_akun(id),
  CONSTRAINT fk_mcukj_pengguna FOREIGN KEY (pengguna_id) REFERENCES mcu_korporat_pengguna(id),
  CONSTRAINT fk_mcukj_paket    FOREIGN KEY (paket_id)    REFERENCES paket_layanan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Persetujuan karyawan agar HR melihat HASIL RINCI (append-only: baris terakhir = status berlaku).
CREATE TABLE IF NOT EXISTS mcu_persetujuan_hasil (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  peserta_id       BIGINT UNSIGNED NOT NULL,
  rinci            TINYINT(1)   NOT NULL COMMENT '1 = setuju hasil rinci dibuka ke HR perusahaan, 0 = tidak/dicabut',
  cara             ENUM('TERTULIS','PORTAL_PASIEN') NOT NULL,
  keterangan       VARCHAR(255) NULL COMMENT 'Mis. nomor formulir persetujuan bertanda tangan',
  dicatat_by       BIGINT UNSIGNED NULL COMMENT 'Petugas (cara TERTULIS)',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_mcuph_peserta (peserta_id, id),
  CONSTRAINT fk_mcuph_peserta FOREIGN KEY (peserta_id) REFERENCES mcu_peserta(id),
  CONSTRAINT fk_mcuph_petugas FOREIGN KEY (dicatat_by) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Izin peran bawaan (database BARU: database/seeds/izin-peran/mcu-korporat.js).
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mcu_korporat.lihat') WHERE kode IN ('PENDAFTARAN', 'KASIR', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"mcu_korporat.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mcu_korporat.proses') WHERE kode IN ('PENDAFTARAN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"mcu_korporat.proses"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mcu_korporat.persetujuan') WHERE kode IN ('PENDAFTARAN', 'DOKTER', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"mcu_korporat.persetujuan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mcu_korporat.kelola') WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"mcu_korporat.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
