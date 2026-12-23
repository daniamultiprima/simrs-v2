-- =============================================================================
-- 278 — REHABILITASI MEDIK (Kedokteran Fisik & Rehabilitasi / KFR)
--
-- Alur: asesmen awal dokter SpKFR → PROGRAM terapi (fisioterapi, okupasi,
-- terapi wicara, ortotik-prostetik) → jadwal SESI → pencatatan sesi oleh
-- terapis (modalitas, durasi, nyeri sebelum/sesudah, respon) + tagihan per
-- sesi → EVALUASI ULANG oleh dokter setiap N sesi → selesai / dihentikan.
--
-- Acuan: PMK 65/2015 (Standar Pelayanan Fisioterapi), PMK 269/2008 (isi RM),
-- STARKES (asesmen ulang), formulir rawat jalan KFR BPJS Kesehatan.
-- Tidak mengubah tabel bersama (unit.jenis, layanan.kategori) — layanan KFR
-- memakai kategori TINDAKAN dengan kode berawalan "KFR-".
-- =============================================================================

CREATE TABLE IF NOT EXISTS kfr_program (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_program            VARCHAR(30)  NOT NULL UNIQUE,
  pasien_id             BIGINT UNSIGNED NOT NULL,
  kunjungan_id          BIGINT UNSIGNED NOT NULL COMMENT 'Kunjungan saat asesmen awal KFR',
  dokter_id             BIGINT UNSIGNED NULL COMMENT 'Dokter SpKFR penanggung jawab program',
  tanggal_asesmen       DATETIME     NOT NULL,
  anamnesis             TEXT         NULL,
  pemeriksaan_fisik     TEXT         NULL COMMENT 'Pemeriksaan fisik & uji fungsi (ROM, MMT, keseimbangan, ...)',
  icd10_kode            VARCHAR(10)  NULL COMMENT 'Diagnosis medis (ICD-10)',
  diagnosis_medis       VARCHAR(255) NULL,
  diagnosis_fungsi      TEXT         NULL COMMENT 'Gangguan fungsi/struktur tubuh (ICF b/s)',
  keterbatasan_aktivitas TEXT        NULL COMMENT 'ICF d — aktivitas',
  hambatan_partisipasi  TEXT         NULL COMMENT 'ICF d — partisipasi',
  faktor_lingkungan     TEXT         NULL COMMENT 'ICF e — lingkungan/personal',
  pemeriksaan_penunjang TEXT         NULL,
  tujuan_jangka_pendek  TEXT         NULL,
  tujuan_jangka_panjang TEXT         NULL,
  program_terapi        JSON         NOT NULL COMMENT '[{jenis, modalitas, dosis, layanan_id}]',
  tata_laksana_icd9     VARCHAR(100) NULL COMMENT 'Kode ICD-9-CM tata laksana KFR (formulir BPJS), pisahkan koma',
  frekuensi_per_minggu  TINYINT UNSIGNED NOT NULL DEFAULT 2,
  jumlah_sesi_rencana   SMALLINT UNSIGNED NOT NULL DEFAULT 8,
  evaluasi_tiap_sesi    SMALLINT UNSIGNED NOT NULL DEFAULT 8 COMMENT 'Re-asesmen dokter wajib setiap N sesi',
  edukasi               TEXT         NULL,
  perhatian             VARCHAR(500) NULL COMMENT 'Kontraindikasi / kewaspadaan (precaution)',
  suspek_pak            TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Suspek penyakit akibat kerja (formulir BPJS)',
  status                ENUM('AKTIF','SELESAI','DIHENTIKAN') NOT NULL DEFAULT 'AKTIF',
  alasan_berhenti       VARCHAR(255) NULL,
  selesai_at            DATETIME     NULL,
  created_by            BIGINT UNSIGNED NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_kfr_program_pasien (pasien_id, status),
  KEY idx_kfr_program_status (status, tanggal_asesmen),
  CONSTRAINT fk_kfr_program_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_kfr_program_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kfr_program_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kfr_sesi (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  program_id      BIGINT UNSIGNED NOT NULL,
  sesi_ke         SMALLINT UNSIGNED NULL COMMENT 'Diisi saat sesi selesai (urut per program)',
  tanggal         DATE         NOT NULL,
  jam             TIME         NULL,
  status          ENUM('DIJADWALKAN','SELESAI','TIDAK_HADIR','BATAL') NOT NULL DEFAULT 'DIJADWALKAN',
  kunjungan_id    BIGINT UNSIGNED NULL COMMENT 'Kunjungan tempat sesi dilayani & ditagihkan',
  terapis_id      BIGINT UNSIGNED NULL,
  tindakan        JSON         NULL COMMENT '[{jenis, modalitas, durasi_menit}]',
  durasi_menit    SMALLINT UNSIGNED NULL,
  skala_nyeri     ENUM('NRS','VAS') NOT NULL DEFAULT 'NRS',
  nyeri_sebelum   TINYINT UNSIGNED NULL,
  nyeri_sesudah   TINYINT UNSIGNED NULL,
  respon          ENUM('MEMBAIK','TETAP','MEMBURUK') NULL,
  catatan         TEXT         NULL,
  layanan_id      BIGINT UNSIGNED NULL,
  tindakan_id     BIGINT UNSIGNED NULL COMMENT 'Baris tindakan (tagihan) yang dibentuk',
  alasan          VARCHAR(255) NULL COMMENT 'Alasan batal / tidak hadir',
  selesai_at      DATETIME     NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kfr_sesi_ke (program_id, sesi_ke),
  KEY idx_kfr_sesi_tanggal (tanggal, status),
  CONSTRAINT fk_kfr_sesi_program   FOREIGN KEY (program_id)   REFERENCES kfr_program(id),
  CONSTRAINT fk_kfr_sesi_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kfr_sesi_terapis   FOREIGN KEY (terapis_id)   REFERENCES nakes(id),
  CONSTRAINT fk_kfr_sesi_layanan   FOREIGN KEY (layanan_id)   REFERENCES layanan(id),
  CONSTRAINT chk_kfr_nyeri CHECK ((nyeri_sebelum IS NULL OR nyeri_sebelum <= 10) AND (nyeri_sesudah IS NULL OR nyeri_sesudah <= 10))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kfr_evaluasi (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  program_id      BIGINT UNSIGNED NOT NULL,
  tanggal         DATETIME     NOT NULL,
  sesi_ke         SMALLINT UNSIGNED NOT NULL COMMENT 'Jumlah sesi selesai saat evaluasi',
  dokter_id       BIGINT UNSIGNED NULL,
  hasil           TEXT         NOT NULL COMMENT 'Temuan subjektif & objektif (uji fungsi ulang)',
  capaian_tujuan  ENUM('TERCAPAI','SEBAGIAN','BELUM') NOT NULL,
  keputusan       ENUM('LANJUT','MODIFIKASI','SELESAI','RUJUK') NOT NULL,
  tambahan_sesi   SMALLINT UNSIGNED NULL COMMENT 'Tambahan sesi rencana (LANJUT/MODIFIKASI)',
  program_baru    JSON         NULL COMMENT 'Program terapi baru bila MODIFIKASI',
  catatan         TEXT         NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_kfr_evaluasi_program (program_id, sesi_ke),
  CONSTRAINT fk_kfr_evaluasi_program FOREIGN KEY (program_id) REFERENCES kfr_program(id),
  CONSTRAINT fk_kfr_evaluasi_dokter  FOREIGN KEY (dokter_id)  REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Layanan KFR contoh (kategori TINDAKAN, tarif diatur RS di Master → Tarif).
INSERT IGNORE INTO layanan (kode, nama, kategori, icd9_kode) VALUES
 ('KFR-ASESMEN', 'Asesmen / Konsultasi Dokter SpKFR', 'KONSULTASI', '89.03'),
 ('KFR-FT',      'Fisioterapi (per sesi)',             'TINDAKAN',   '93.39'),
 ('KFR-OT',      'Okupasi Terapi (per sesi)',          'TINDAKAN',   '93.83'),
 ('KFR-TW',      'Terapi Wicara (per sesi)',           'TINDAKAN',   '93.75'),
 ('KFR-OP',      'Ortotik Prostetik (pengukuran/fitting)', 'TINDAKAN', '93.23');
