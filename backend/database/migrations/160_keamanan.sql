-- =============================================================================
--  160 — KEAMANAN: 2FA, manajemen sesi, akses rekam medis, audit anti-manipulasi,
--        idempotensi pembayaran.
-- =============================================================================

-- ---- 1. Sesi: keluarga (rantai rotasi refresh token) & waktu dipakai terakhir --
-- Setiap login membuat satu "keluarga" sesi; refresh token yang dirotasi tetap
-- satu keluarga. Mencabut keluarga = perangkat itu langsung ter-logout (termasuk
-- access token yang masih berlaku, karena token membawa id keluarga).
ALTER TABLE sesi
  ADD COLUMN keluarga BIGINT UNSIGNED NULL AFTER pengguna_id,
  ADD COLUMN last_used_at DATETIME NULL AFTER ip,
  ADD COLUMN revoked_alasan VARCHAR(20) NULL COMMENT 'ROTASI | LOGOUT | DICABUT | PENCURIAN | PASSWORD' AFTER revoked_at,
  ADD COLUMN is_2fa TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = login melewati verifikasi 2 langkah' AFTER revoked_alasan,
  ADD KEY idx_sesi_keluarga (keluarga);
UPDATE sesi SET keluarga = id WHERE keluarga IS NULL;
UPDATE sesi SET revoked_alasan = 'ROTASI' WHERE revoked_at IS NOT NULL AND revoked_alasan IS NULL;

-- ---- 2. Verifikasi dua langkah (TOTP, RFC 6238) ---------------------------------
CREATE TABLE IF NOT EXISTS pengguna_2fa (
  pengguna_id      BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  secret_enc       TEXT         NOT NULL COMMENT 'Secret base32 terenkripsi (vault AES-256-GCM)',
  aktif            TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '0 = sedang didaftarkan (belum dikonfirmasi)',
  kode_pemulihan   JSON         NULL COMMENT 'Hash SHA-256 kode pemulihan sekali pakai',
  langkah_terakhir BIGINT       NULL COMMENT 'Time-step TOTP terakhir yang dipakai (anti replay)',
  diaktifkan_at    DATETIME     NULL,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_2fa_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tantangan login 2 langkah (berlaku 5 menit, sekali pakai, maks 5 percobaan).
CREATE TABLE IF NOT EXISTS login_tantangan (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengguna_id  BIGINT UNSIGNED NOT NULL,
  token_hash   CHAR(64)     NOT NULL UNIQUE,
  percobaan    TINYINT      NOT NULL DEFAULT 0,
  ip           VARCHAR(45)  NULL,
  user_agent   VARCHAR(255) NULL,
  expired_at   DATETIME     NOT NULL,
  dipakai_at   DATETIME     NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_tantangan_pengguna (pengguna_id),
  CONSTRAINT fk_tantangan_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- 3. Pasien rahasia (VIP / kasus sensitif) -----------------------------------
ALTER TABLE pasien
  ADD COLUMN is_rahasia TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Rekam medis hanya dibuka pemilik izin akses.rahasia atau break-the-glass' AFTER is_meninggal,
  ADD COLUMN alasan_rahasia VARCHAR(255) NULL AFTER is_rahasia;

-- Break-the-glass: akses darurat sementara ke rekam medis pasien rahasia.
CREATE TABLE IF NOT EXISTS akses_darurat (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengguna_id   BIGINT UNSIGNED NOT NULL,
  pasien_id     BIGINT UNSIGNED NOT NULL,
  kunjungan_id  BIGINT UNSIGNED NULL,
  alasan        VARCHAR(500) NOT NULL,
  ip            VARCHAR(45)  NULL,
  berlaku_sampai DATETIME    NOT NULL,
  ditinjau_oleh BIGINT UNSIGNED NULL COMMENT 'Admin/komite yang meninjau',
  ditinjau_at   DATETIME     NULL,
  catatan_tinjau VARCHAR(500) NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_btg_aktif (pengguna_id, pasien_id, berlaku_sampai),
  KEY idx_btg_tinjau (ditinjau_at, created_at),
  CONSTRAINT fk_btg_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id),
  CONSTRAINT fk_btg_pasien   FOREIGN KEY (pasien_id)   REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- 4. Log akses baca rekam medis (siapa membuka RM siapa) ---------------------
CREATE TABLE IF NOT EXISTS akses_rm_log (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengguna_id   BIGINT UNSIGNED NOT NULL,
  pasien_id     BIGINT UNSIGNED NOT NULL,
  kunjungan_id  BIGINT UNSIGNED NULL,
  aksi          VARCHAR(20)  NOT NULL COMMENT 'BACA | TULIS | CETAK | BTG',
  sumber        VARCHAR(80)  NULL COMMENT 'Endpoint / layar yang dibuka',
  is_btg        TINYINT(1)   NOT NULL DEFAULT 0,
  ip            VARCHAR(45)  NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_arm_pasien (pasien_id, created_at),
  KEY idx_arm_pengguna (pengguna_id, created_at),
  KEY idx_arm_waktu (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- 5. Audit log anti-manipulasi (rantai hash) ---------------------------------
-- hash = SHA-256(prev_hash | seq | kolom kanonik). Mengubah/menghapus satu baris
-- memutus rantai dan terdeteksi oleh menu Keamanan → Integritas Audit.
ALTER TABLE audit_log
  ADD COLUMN seq BIGINT UNSIGNED NULL AFTER id,
  ADD COLUMN prev_hash CHAR(64) NULL,
  ADD COLUMN hash CHAR(64) NULL,
  ADD COLUMN request_id VARCHAR(40) NULL,
  ADD UNIQUE KEY uq_audit_seq (seq);

CREATE TABLE IF NOT EXISTS audit_chain_head (
  id    TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  seq   BIGINT UNSIGNED NOT NULL,
  hash  CHAR(64)        NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO audit_chain_head (id, seq, hash) VALUES (1, 0, REPEAT('0', 64));

-- Cegah UPDATE / DELETE pada audit_log dari aplikasi (hanya INSERT). DBA yang
-- menghapus trigger tetap ketahuan lewat verifikasi rantai hash.
DROP TRIGGER IF EXISTS trg_audit_no_update;
CREATE TRIGGER trg_audit_no_update BEFORE UPDATE ON audit_log FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log bersifat append-only';
DROP TRIGGER IF EXISTS trg_audit_no_delete;
CREATE TRIGGER trg_audit_no_delete BEFORE DELETE ON audit_log FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'audit_log bersifat append-only';

-- ---- 6. Idempotensi (cegah pembayaran dobel saat klik/kirim ulang) ---------------
CREATE TABLE IF NOT EXISTS idempotensi (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengguna_id  BIGINT UNSIGNED NOT NULL,
  kunci        VARCHAR(100) NOT NULL,
  rute         VARCHAR(200) NOT NULL,
  status_http  SMALLINT     NULL COMMENT 'NULL = sedang diproses',
  respons      MEDIUMTEXT   NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_idem (pengguna_id, kunci),
  KEY idx_idem_waktu (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- 7. Izin baru untuk peran yang relevan ---------------------------------------
-- akses.lihat_lengkap: melihat NIK / No. HP / alamat tanpa disamarkan di daftar.
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'akses.lihat_lengkap')
 WHERE kode IN ('ADMIN', 'PENDAFTARAN', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"akses.lihat_lengkap"') AND NOT JSON_CONTAINS(izin, '"*"');
-- akses.semua_unit: rekam medis & manajemen boleh melihat pasien semua unit.
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'akses.semua_unit')
 WHERE kode IN ('ADMIN', 'REKAM_MEDIS', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"akses.semua_unit"') AND NOT JSON_CONTAINS(izin, '"*"');
