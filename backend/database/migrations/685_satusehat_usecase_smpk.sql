-- =============================================================================
--  685 — SATUSEHAT use case program (paket B2) + Sertifikat Medis Penyebab Kematian (SMPK, N2-10).
--
--  Dasar:
--   - Playbook SATUSEHAT SMPK v1.5 (9 Sep 2026) — format WHO International Form of Medical
--     Certificate of Cause of Death: Bagian I baris a–d (satu penyebab per baris + interval),
--     Bagian II kondisi lain yang berkontribusi, cara mati (Lampiran 3), penyebab eksternal,
--     kematian janin/bayi, kematian perempuan (usia 10–55 th), operasi 4 minggu, dasar diagnosis,
--     pemeriksa jenazah (DoA, v1.4), jenazah tanpa identitas & WNA (v1.3, identifier
--     https://fhir.kemkes.go.id/id/nik-sementara & /paspor). Dikirim: Observation + Composition
--     (LOINC 64297-5 Death certificate). https://satusehat.kemkes.go.id/platform/docs/id/interoperability/smpk/
--   - Pedoman Teknis Implementasi SMPK 2025 (dirujuk playbook).
--  Surat keterangan kematian lama (surat.jenis KET_KEMATIAN, teks bebas) TETAP sah & dapat dicetak;
--  SMPK baru menerbitkan nomor surat yang sama (SKM) dan menautkan baris surat (kompatibel).
-- =============================================================================
SET NAMES utf8mb4;

-- ---- Fase antrean SATUSEHAT baru — enum diperluas DINAMIS (nilai milik paket lain dipertahankan) ----
SET @ct := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'satusehat_antrian' AND COLUMN_NAME = 'resource');
SET @ct := IF(INSTR(@ct, "'SMPK'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'SMPK')"), @ct);
SET @ct := IF(INSTR(@ct, "'KELAHIRAN'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'KELAHIRAN')"), @ct);
SET @ct := IF(INSTR(@ct, "'KIA'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'KIA')"), @ct);
SET @ct := IF(INSTR(@ct, "'GIGI'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'GIGI')"), @ct);
SET @ct := IF(INSTR(@ct, "'MCU'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'MCU')"), @ct);
SET @ct := IF(INSTR(@ct, "'PROGRAM'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'PROGRAM')"), @ct);
SET @ct := IF(INSTR(@ct, "'REGISTRI'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'REGISTRI')"), @ct);
SET @sql := CONCAT('ALTER TABLE satusehat_antrian MODIFY COLUMN resource ', @ct, ' NOT NULL');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---- Sakelar use case SATUSEHAT (playbook sandbox NONAKTIF bawaan; aktif lewat konfigurasi) ----
CREATE TABLE IF NOT EXISTS satusehat_usecase (
  kode        VARCHAR(20)  NOT NULL PRIMARY KEY COMMENT 'Lihat modules/satusehat-usecase/usecase.def.js',
  aktif       TINYINT(1)   NOT NULL DEFAULT 0,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Produksi (tanpa label sandbox): SMPK, INC/Neonatus/SHK, Gigi, MCU, registri Stroke/Jantung/Uronefro → aktif.
-- Sandbox ("hanya tersedia di Environment Sandbox"): Data Kelahiran, TB, HIV, Registrasi Kanker → nonaktif.
INSERT IGNORE INTO satusehat_usecase (kode, aktif) VALUES
 ('SMPK', 1), ('KIA', 1), ('GIGI', 1), ('MCU', 1),
 ('KELAHIRAN', 0), ('TB', 0), ('HIV', 0),
 ('REG_KANKER', 0), ('REG_STROKE', 1), ('REG_JANTUNG', 1), ('REG_URONEFRO', 1);

-- ---- SMPK ------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS smpk (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  surat_id              BIGINT UNSIGNED NOT NULL COMMENT 'Baris surat KET_KEMATIAN (nomor SKM) — kompatibel dengan surat lama',
  pasien_id             BIGINT UNSIGNED NOT NULL,
  kunjungan_id          BIGINT UNSIGNED NOT NULL COMMENT 'Kunjungan saat meninggal (Encounter wajib — playbook SMPK §2)',
  dokter_id             BIGINT UNSIGNED NOT NULL COMMENT 'Dokter yang menerangkan (Composition.author)',
  waktu_meninggal       DATETIME     NOT NULL,
  tempat_meninggal      ENUM('RS','IGD','DOA','RUMAH','LAINNYA') NOT NULL,
  tempat_alamat         VARCHAR(255) NULL COMMENT 'Alamat tempat meninggal di luar fasyankes (LT000005 Alamat Mati)',
  tempat_kelurahan_kode VARCHAR(13)  NULL,
  doa                   TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Meninggal saat tiba (SNOMED 63238001)',
  pemeriksa_jenazah_id  BIGINT UNSIGNED NULL COMMENT 'Petugas pemeriksa jenazah (wajib bila DoA, v1.4)',
  cara_kematian         ENUM('SAKIT','KECELAKAAN','BUNUH_DIRI','KEKERASAN','HUKUMAN','KONFLIK','TIDAK_DAPAT_DITENTUKAN','INVESTIGASI','TIDAK_DIKETAHUI','LAINNYA') NOT NULL,
  cara_kematian_lain    VARCHAR(255) NULL,
  eksternal             JSON         NULL COMMENT '{tanggal, deskripsi, tempat, tempat_lain} — bila cara mati bukan sakit',
  janin                 JSON         NULL COMMENT 'Kematian janin/bayi < 1 tahun',
  perempuan             JSON         NULL COMMENT 'Kematian perempuan 10–55 tahun (status maternal)',
  lain                  JSON         NOT NULL COMMENT 'Operasi 4 minggu, dasar diagnosis, autopsi',
  nik_sementara         VARCHAR(25)  NULL COMMENT 'Jenazah tanpa identitas: 0-{ID fasyankes 10 digit}-{YY}-{NNN} (playbook v1.3)',
  created_by            BIGINT UNSIGNED NULL,
  updated_by            BIGINT UNSIGNED NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_smpk_surat (surat_id),
  UNIQUE KEY uq_smpk_nik_sementara (nik_sementara),
  KEY idx_smpk_pasien (pasien_id),
  KEY idx_smpk_kunjungan (kunjungan_id),
  KEY idx_smpk_waktu (waktu_meninggal),
  CONSTRAINT fk_smpk_surat     FOREIGN KEY (surat_id)     REFERENCES surat(id),
  CONSTRAINT fk_smpk_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_smpk_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_smpk_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id),
  CONSTRAINT fk_smpk_pemeriksa FOREIGN KEY (pemeriksa_jenazah_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Bagian I (a–d) & II — satu baris per penyebab; ICD-10 per baris + interval.
-- Interval: a = awal penyakit → kematian (LOINC 69440-6); b→a (TK000259); c→b (TK000260); d→c (TK000261);
-- II = kondisi lain → kematian (69440-6). Kode terverifikasi Tim Sentral Koder Kemenkes (PATCH
-- Observation component "verify-code") disimpan saat sinkron.
CREATE TABLE IF NOT EXISTS smpk_penyebab (
  id                       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  smpk_id                  BIGINT UNSIGNED NOT NULL,
  baris                    ENUM('a','b','c','d','II') NOT NULL,
  urutan                   TINYINT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'Urutan di dalam bagian II',
  teks                     VARCHAR(500) NOT NULL,
  icd10_kode               VARCHAR(10)  NULL,
  interval_nilai           DECIMAL(8,2) NULL,
  interval_satuan          ENUM('a','mo','wk','d','h','min') NULL COMMENT 'UCUM',
  interval_teks            VARCHAR(100) NULL COMMENT 'Interval tidak pasti ("beberapa tahun") → component.valueString',
  interval_tidak_diketahui TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'dataAbsentReason asked-unknown',
  verifikasi_kode          VARCHAR(10)  NULL,
  verifikasi_display       VARCHAR(255) NULL,
  verifikasi_at            DATETIME     NULL,
  UNIQUE KEY uq_smpk_penyebab (smpk_id, baris, urutan),
  CONSTRAINT fk_smpk_penyebab FOREIGN KEY (smpk_id) REFERENCES smpk(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
