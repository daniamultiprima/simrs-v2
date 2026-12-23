-- =============================================================================
--  746 — DUKCAPIL: VERIFIKASI WAJAH (BIOMETRIK), PEMBACA e-KTP & QR IKD (N3-12)
--
--  Dasar:
--   - UU 24/2013 jo. UU 23/2006 (Administrasi Kependudukan) & Permendagri 102/2019 (hak akses &
--     pemanfaatan data kependudukan — WAJIB PKS dengan Ditjen Dukcapil sebelum layanan dipakai).
--   - UU 27/2022 Pelindungan Data Pribadi: data biometrik = data pribadi yang bersifat SPESIFIK
--     (Ps. 4 ayat 2). Prinsip pembatasan tujuan & penyimpanan (Ps. 16, 43): foto wajah TIDAK disimpan
--     setelah verifikasi — yang dicatat hanya skor, hasil, HMAC foto (bukti integritas), petugas,
--     waktu, dan persetujuan. Foto hanya disimpan bila Super Admin mengaktifkannya DAN petugas
--     mengisi dasar pemrosesan; berkas dihapus otomatis saat masa retensi habis.
--   - Permendagri 7/2019 jo. Permendagri 72/2022 (KTP-el & Identitas Kependudukan Digital).
--
--  Tabel:
--   - dukcapil_verifikasi_wajah : satu baris per verifikasi wajah (tanpa foto & tanpa NIK asli).
--   - dukcapil_baca_identitas   : jejak pembacaan e-KTP (agen lokal) & QR IKD (tanpa data balikan).
--  Izin baru (config/permissions/dukcapil.js): dukcapil.wajah, dukcapil.identitas, dukcapil.kelola.
--  Idempoten.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS dukcapil_verifikasi_wajah (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id            BIGINT UNSIGNED NULL COMMENT 'NULL = diverifikasi sebelum pasien disimpan (ditautkan lewat nik_hash)',
  nik_hash             CHAR(64)     NOT NULL COMMENT 'HMAC-SHA256 NIK berkunci APP_KEY (sama dengan dukcapil_verifikasi)',
  hasil                ENUM('COCOK','TIDAK_COCOK','TIDAK_DITEMUKAN','GAGAL') NOT NULL,
  skor                 DECIMAL(6,2) NULL COMMENT 'Skor kecocokan dinormalisasi 0–100',
  ambang               DECIMAL(6,2) NOT NULL COMMENT 'Ambang skor saat verifikasi (0–100)',
  foto_hash            CHAR(64)     NOT NULL COMMENT 'HMAC-SHA256 isi foto — bukti integritas, BUKAN foto',
  foto_mime            VARCHAR(20)  NOT NULL,
  foto_ukuran          INT UNSIGNED NOT NULL,
  tujuan               ENUM('PENDAFTARAN','VERIFIKASI_ULANG','KLAIM','LAINNYA') NOT NULL DEFAULT 'PENDAFTARAN',
  persetujuan_oleh     ENUM('PASIEN','WALI') NOT NULL COMMENT 'Persetujuan pemrosesan data biometrik (UU 27/2022 Ps. 20)',
  nama_wali            VARCHAR(120) NULL,
  foto_disimpan        TINYINT(1)   NOT NULL DEFAULT 0,
  lampiran_id          BIGINT UNSIGNED NULL COMMENT 'Berkas foto (hanya bila disimpan; entitas lampiran dukcapil_wajah)',
  dasar_penyimpanan    VARCHAR(255) NULL,
  retensi_sampai       DATE         NULL,
  foto_dihapus_at      DATETIME     NULL,
  foto_dihapus_alasan  VARCHAR(255) NULL,
  pesan                VARCHAR(200) NULL COMMENT 'Pesan layanan (galat / tidak ditemukan) — tanpa data pribadi',
  durasi_ms            INT UNSIGNED NULL,
  pengguna_id          BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dvw_pasien (pasien_id, created_at),
  KEY idx_dvw_nik (nik_hash, created_at),
  KEY idx_dvw_retensi (foto_disimpan, foto_dihapus_at, retensi_sampai),
  CONSTRAINT fk_dvw_pasien   FOREIGN KEY (pasien_id)   REFERENCES pasien(id),
  CONSTRAINT fk_dvw_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id),
  CONSTRAINT fk_dvw_lampiran FOREIGN KEY (lampiran_id) REFERENCES lampiran(id) ON DELETE SET NULL,
  CONSTRAINT chk_dvw_skor    CHECK (skor IS NULL OR (skor >= 0 AND skor <= 100)),
  CONSTRAINT chk_dvw_ambang  CHECK (ambang >= 0 AND ambang <= 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dukcapil_baca_identitas (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sumber               ENUM('EKTP','IKD') NOT NULL,
  metode               ENUM('AGEN_LOKAL','QR_LOKAL','QR_LAYANAN') NOT NULL,
  hasil                ENUM('BERHASIL','DITOLAK','GAGAL') NOT NULL,
  nik_hash             CHAR(64)     NULL,
  verifikasi_chip      TINYINT(1)   NULL COMMENT 'Agen melaporkan data chip terautentikasi SAM (e-KTP)',
  tanda_tangan_valid   TINYINT(1)   NULL COMMENT 'HMAC agen cocok (NULL = kunci agen tidak dikonfigurasi)',
  perangkat            VARCHAR(80)  NULL,
  field_terisi         JSON         NULL COMMENT 'Nama field yang berhasil diisi (bukan nilainya)',
  pesan                VARCHAR(200) NULL,
  pengguna_id          BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dbi_waktu (created_at),
  KEY idx_dbi_nik (nik_hash),
  CONSTRAINT fk_dbi_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Izin peran bawaan (database baru: database/seeds/izin-peran/dukcapil.js). Super Admin ("*") dilewati.
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'dukcapil.identitas') WHERE kode IN ('PENDAFTARAN', 'ADMIN', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"dukcapil.identitas"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'dukcapil.wajah') WHERE kode IN ('PENDAFTARAN', 'ADMIN', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"dukcapil.wajah"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'dukcapil.kelola') WHERE kode IN ('ADMIN', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"dukcapil.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
