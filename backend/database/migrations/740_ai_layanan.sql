-- =============================================================================
--  740 — LAYANAN AI (N3-01 saran koding AI, N3-02 AI scribe & ringkasan pulang)
--
--  Dasar & prinsip:
--   - UU 27/2022 PDP & PP 33/2026: data kesehatan = data pribadi spesifik → pemrosesan dengan teknologi
--     baru (AI) WAJIB didahului DPIA (pdp_dpia, pemicu TEKNOLOGI_BARU) yang DISETUJUI DPO; minimisasi
--     (pseudonimisasi: tanpa nama/NIK/No. RM/alamat) & jejak pemrosesan.
--   - KMK 951/2026 (perangkat lunak/AI sebagai alat kesehatan): keluaran AI = SARAN, manusia memutuskan;
--     kinerja dipantau (akurasi diterima vs ditolak) — docs/SAMD.md.
--   - Permenkes 24/2022 (RME): draf AI tidak pernah tersimpan otomatis ke RME/klaim.
--
--  Tabel:
--   ai_pengaturan        satu baris (id = 1): gerbang DPIA, izin penyedia eksternal, batas laju & biaya,
--                        penyimpanan prompt, retensi audio.
--   ai_fitur             saklar per fitur (KODING, SCRIBE, RINGKASAN_PULANG) — hanya bisa AKTIF bila DPIA disetujui.
--   ai_panggilan         audit SETIAP panggilan penyedia (siapa, fitur, token, durasi, status; prompt hanya
--                        bila dikonfigurasi). Tidak pernah memuat kunci API.
--   ai_saran_koding(_item)  saran kode + alasan + keyakinan + validasi master ICD + keputusan koder.
--   ai_persetujuan_rekam persetujuan pasien/wali untuk perekaman audio konsultasi.
--   ai_transkripsi       audio (sementara, dihapus sesuai retensi) & transkrip.
--   ai_draf              draf SOAP / ringkasan pulang (diterapkan ke form oleh manusia).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS ai_pengaturan (
  id                      TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  dpia_id                 BIGINT UNSIGNED NULL COMMENT 'DPIA (pdp_dpia) yang menjadi dasar pemrosesan AI — wajib DISETUJUI',
  hanya_on_premise        TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '1 = tolak penyedia di luar jaringan RS (host publik)',
  izinkan_eksternal       TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Persetujuan sadar admin untuk mengirim teks klinis tersamar ke penyedia eksternal',
  eksternal_dasar         VARCHAR(500) NULL COMMENT 'Dasar/alasan & nomor PKS pemrosesan dengan penyedia eksternal',
  eksternal_disetujui_by  BIGINT UNSIGNED NULL,
  eksternal_disetujui_at  DATETIME     NULL,
  simpan_prompt           TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = simpan teks prompt (sudah tersamar) di ai_panggilan untuk audit mutu',
  retensi_prompt_hari     SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  retensi_audio_jam       SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '0 = audio dihapus segera setelah transkripsi',
  batas_per_jam_pengguna  SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  batas_token_harian      INT UNSIGNED NOT NULL DEFAULT 500000,
  biaya_per_1k_masuk      DECIMAL(12,4) NOT NULL DEFAULT 0 COMMENT 'Rupiah per 1.000 token masuk (0 = on-premise / tidak dihitung)',
  biaya_per_1k_keluar     DECIMAL(12,4) NOT NULL DEFAULT 0,
  biaya_per_menit_audio   DECIMAL(12,4) NOT NULL DEFAULT 0,
  anggaran_bulanan        DECIMAL(15,2) NOT NULL DEFAULT 0 COMMENT 'Batas biaya per bulan kalender (0 = tanpa batas)',
  updated_by              BIGINT UNSIGNED NULL,
  updated_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_aipeng_dpia FOREIGN KEY (dpia_id) REFERENCES pdp_dpia(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO ai_pengaturan (id) VALUES (1);

CREATE TABLE IF NOT EXISTS ai_fitur (
  kode             VARCHAR(30)  NOT NULL PRIMARY KEY COMMENT 'KODING | SCRIBE | RINGKASAN_PULANG',
  aktif            TINYINT(1)   NOT NULL DEFAULT 0,
  diaktifkan_by    BIGINT UNSIGNED NULL,
  diaktifkan_at    DATETIME     NULL,
  catatan          VARCHAR(500) NULL,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO ai_fitur (kode) VALUES ('KODING'), ('SCRIBE'), ('RINGKASAN_PULANG');

CREATE TABLE IF NOT EXISTS ai_panggilan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  fitur            VARCHAR(30)  NOT NULL,
  jenis            ENUM('LLM','STT') NOT NULL DEFAULT 'LLM',
  penyedia         VARCHAR(30)  NULL,
  model            VARCHAR(120) NULL,
  lokasi           ENUM('ON_PREMISE','EKSTERNAL') NULL,
  pengguna_id      BIGINT UNSIGNED NULL,
  kunjungan_id     BIGINT UNSIGNED NULL,
  status           ENUM('OK','GAGAL','DITOLAK') NOT NULL,
  kode_galat       VARCHAR(40)  NULL,
  pesan_galat      VARCHAR(500) NULL,
  token_masuk      INT UNSIGNED NOT NULL DEFAULT 0,
  token_keluar     INT UNSIGNED NOT NULL DEFAULT 0,
  detik_audio      INT UNSIGNED NOT NULL DEFAULT 0,
  biaya            DECIMAL(15,4) NOT NULL DEFAULT 0,
  durasi_ms        INT UNSIGNED NULL,
  prompt_hash      CHAR(64)     NULL COMMENT 'SHA-256 prompt tersamar (bukti tanpa menyimpan isi)',
  prompt           MEDIUMTEXT   NULL COMMENT 'Hanya bila ai_pengaturan.simpan_prompt = 1 (sudah tersamar); dihapus setelah retensi',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_aipgl_waktu (created_at),
  KEY idx_aipgl_pengguna (pengguna_id, created_at),
  KEY idx_aipgl_fitur (fitur, created_at),
  KEY idx_aipgl_kunjungan (kunjungan_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_saran_koding (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  panggilan_id     BIGINT UNSIGNED NULL,
  model            VARCHAR(120) NULL,
  idrg             TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = E-Klaim memakai alur iDRG saat saran dibuat',
  jumlah_valid     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  jumlah_ditolak_sistem SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Kode tidak ada di master / kategori (halusinasi)',
  catatan_ai       VARCHAR(1000) NULL,
  dibuat_by        BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_aisk_kunjungan (kunjungan_id, id),
  KEY idx_aisk_waktu (created_at),
  CONSTRAINT fk_aisk_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_aisk_panggilan FOREIGN KEY (panggilan_id) REFERENCES ai_panggilan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_saran_koding_item (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  saran_id         BIGINT UNSIGNED NOT NULL,
  jenis            ENUM('ICD10','ICD9CM') NOT NULL,
  kode             VARCHAR(10)  NOT NULL COMMENT 'Kode ternormalisasi (atau mentah bila tidak valid)',
  kode_mentah      VARCHAR(40)  NULL,
  nama             VARCHAR(255) NULL COMMENT 'Nama dari master ICD lokal (bukan dari AI)',
  tipe             ENUM('PRIMER','SEKUNDER','KOMPLIKASI','PENYEBAB_LUAR') NULL COMMENT 'Hanya ICD-10',
  alasan           VARCHAR(1000) NULL,
  keyakinan        DECIMAL(4,3) NULL COMMENT '0–1 menurut model (bukan probabilitas terkalibrasi)',
  valid            TINYINT(1)   NOT NULL DEFAULT 0,
  galat_validasi   VARCHAR(255) NULL,
  peringatan       JSON         NULL COMMENT 'Temuan aturan koding (accpdx, asterisk, umur, jenis kelamin)',
  im               TINYINT(1)   NULL COMMENT 'Kode ICD-IM (iDRG) menurut master',
  keputusan        ENUM('MENUNGGU','DITERIMA','DITOLAK','TIDAK_VALID') NOT NULL DEFAULT 'MENUNGGU',
  alasan_koder     VARCHAR(500) NULL,
  diputus_by       BIGINT UNSIGNED NULL,
  diputus_at       DATETIME     NULL,
  KEY idx_aiski_saran (saran_id),
  KEY idx_aiski_kode (jenis, kode, keputusan),
  CONSTRAINT fk_aiski_saran FOREIGN KEY (saran_id) REFERENCES ai_saran_koding(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_persetujuan_rekam (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  pasien_id        BIGINT UNSIGNED NOT NULL,
  pemberi          ENUM('PASIEN','WALI') NOT NULL,
  nama_pemberi     VARCHAR(150) NOT NULL,
  hubungan         VARCHAR(60)  NULL COMMENT 'Wajib bila pemberi = WALI',
  metode           ENUM('LISAN_DISAKSIKAN','TERTULIS') NOT NULL,
  saksi            VARCHAR(150) NULL,
  penjelasan_versi VARCHAR(40)  NOT NULL,
  dicatat_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dicabut_at       DATETIME     NULL,
  dicabut_by       BIGINT UNSIGNED NULL,
  alasan_cabut     VARCHAR(255) NULL,
  KEY idx_aiprs_kunjungan (kunjungan_id, dicabut_at),
  CONSTRAINT fk_aiprs_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_aiprs_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_transkripsi (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  persetujuan_id   BIGINT UNSIGNED NOT NULL,
  audio_path       VARCHAR(255) NULL COMMENT 'Relatif terhadap uploads/private; NULL setelah dihapus',
  audio_mime       VARCHAR(60)  NULL,
  audio_ukuran     INT UNSIGNED NULL,
  audio_hapus_at   DATETIME     NULL COMMENT 'Jadwal penghapusan audio (retensi)',
  audio_dihapus_at DATETIME     NULL,
  durasi_detik     INT UNSIGNED NULL,
  status           ENUM('DIPROSES','SELESAI','GAGAL') NOT NULL DEFAULT 'DIPROSES',
  galat            VARCHAR(500) NULL,
  teks             MEDIUMTEXT   NULL COMMENT 'Transkrip (bagian proses dokumentasi; bukan RME sampai ditinjau & disimpan sebagai CPPT)',
  panggilan_id     BIGINT UNSIGNED NULL,
  dibuat_by        BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_aitr_kunjungan (kunjungan_id),
  KEY idx_aitr_hapus (audio_dihapus_at, audio_hapus_at),
  CONSTRAINT fk_aitr_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_aitr_persetujuan FOREIGN KEY (persetujuan_id) REFERENCES ai_persetujuan_rekam(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ai_draf (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis            ENUM('SOAP','RINGKASAN_PULANG') NOT NULL,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  transkripsi_id   BIGINT UNSIGNED NULL,
  panggilan_id     BIGINT UNSIGNED NULL,
  isi              JSON         NOT NULL,
  status           ENUM('DRAF','DITERAPKAN','DIBUANG') NOT NULL DEFAULT 'DRAF',
  dibuat_by        BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  diputus_at       DATETIME     NULL,
  KEY idx_aidraf_kunjungan (kunjungan_id, jenis),
  CONSTRAINT fk_aidraf_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_aidraf_transkripsi FOREIGN KEY (transkripsi_id) REFERENCES ai_transkripsi(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
