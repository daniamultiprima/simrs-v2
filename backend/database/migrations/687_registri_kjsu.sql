-- =============================================================================
--  687 — Registri penyakit KJSU: Kanker, Jantung, Stroke, Uronefrologi (N1-13).
--
--  Dasar:
--   - SE Dirjen Yankes HK.02.02/D/46830/2024 (13 Des 2024): data kasus & kematian KJSU dikumpulkan
--     lewat RME yang interoperabel dengan SATUSEHAT (butir 1, 4); petugas Registrar (nakes min. D3
--     terlatih) & Verifikator (dokter terlatih) ditetapkan Direktur (butir 3); data lengkap dikirim
--     paling lambat 14 hari kerja setelah kunjungan (butir 7); laporan bulanan ke RS pengampu
--     nasional — RS Kanker Dharmais, RSJPD Harapan Kita, RSPON, RSCM (butir 8).
--   - Playbook SATUSEHAT: Registrasi Kanker v1.0 (1 Apr 2026, sandbox), Simplifikasi Registrasi
--     Stroke v1.0 (5 Okt 2026), Simplifikasi Registrasi Jantung v1.0 (13 Agu 2026), Registrasi
--     Uronefrologi v1.5 (21 Agu 2024). Kriteria ICD-10 uronefrologi dari Lampiran D SE.
--  Satu kasus registri = pasien × jenis registri (× topografi untuk kanker multipel).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS registri_kjsu_kasus (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis              ENUM('KANKER','STROKE','JANTUNG','URONEFRO') NOT NULL,
  pasien_id          BIGINT UNSIGNED NOT NULL,
  kunci              VARCHAR(10)  NOT NULL DEFAULT '-' COMMENT 'Anti-ganda: kanker = 3 karakter ICD-10 (tumor primer berbeda), lainnya "-"',
  kunjungan_id       BIGINT UNSIGNED NOT NULL COMMENT 'Kunjungan indeks (Encounter acuan pengiriman)',
  diagnosa_id        BIGINT UNSIGNED NULL,
  icd10_kode         VARCHAR(10)  NOT NULL,
  tanggal_diagnosis  DATE         NOT NULL,
  status             ENUM('KANDIDAT','DRAF','DIAJUKAN','TERVERIFIKASI','BUKAN_KASUS') NOT NULL DEFAULT 'KANDIDAT',
  data               JSON         NULL COMMENT 'Isian formulir registri per jenis (registri.def.js)',
  registrar_id       BIGINT UNSIGNED NULL COMMENT 'Pengguna yang mengajukan',
  diajukan_at        DATETIME     NULL,
  verifikator_id     BIGINT UNSIGNED NULL,
  verifikasi_at      DATETIME     NULL,
  catatan_verifikasi VARCHAR(500) NULL COMMENT 'Alasan dikembalikan / catatan verifikator',
  alasan_bukan_kasus VARCHAR(255) NULL,
  created_by         BIGINT UNSIGNED NULL,
  updated_by         BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_registri_kasus (jenis, pasien_id, kunci),
  KEY idx_registri_status (status, jenis, tanggal_diagnosis),
  KEY idx_registri_kunjungan (kunjungan_id),
  CONSTRAINT fk_registri_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_registri_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_registri_diagnosa  FOREIGN KEY (diagnosa_id)  REFERENCES diagnosa(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
