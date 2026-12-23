-- =============================================================================
--  070 — SATUSEHAT (FHIR R4), SIRANAP, RUJUKAN BERBASIS KOMPETENSI
--  Dasar: Permenkes 24/2022 (RME terintegrasi SATUSEHAT), Permenkes 6/2026
--  Ps. 74 (pencatatan & pelaporan terintegrasi SIKN), Permenkes 16/2024 (rujukan).
-- =============================================================================

-- Pemetaan unit / kamar RS → resource Location di SATUSEHAT.
CREATE TABLE IF NOT EXISTS satusehat_location (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  unit_id       BIGINT UNSIGNED NULL,
  kamar_id      BIGINT UNSIGNED NULL,
  location_id   VARCHAR(64)  NOT NULL COMMENT 'ID Location di SATUSEHAT',
  nama          VARCHAR(150) NOT NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ssloc_unit (unit_id),
  UNIQUE KEY uq_ssloc_kamar (kamar_id),
  CONSTRAINT fk_ssloc_unit  FOREIGN KEY (unit_id)  REFERENCES unit(id)  ON DELETE CASCADE,
  CONSTRAINT fk_ssloc_kamar FOREIGN KEY (kamar_id) REFERENCES kamar(id) ON DELETE CASCADE,
  CONSTRAINT chk_ssloc_target CHECK ((unit_id IS NULL) <> (kamar_id IS NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Peta data lokal → resource yang sudah terkirim (kunci idempotensi: data yang
-- sudah punya resource_id TIDAK dikirim ulang).
CREATE TABLE IF NOT EXISTS satusehat_resource (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  entitas        VARCHAR(40)  NOT NULL COMMENT 'kunjungan | diagnosa | tanda_vital:<kode> | prosedur | order_item | hasil_lab | resep_item | pasien_alergi | asesmen',
  entitas_id     BIGINT UNSIGNED NOT NULL,
  resource_type  VARCHAR(40)  NOT NULL,
  resource_id    VARCHAR(64)  NOT NULL,
  kunjungan_id   BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ssres (entitas, entitas_id, resource_type),
  KEY idx_ssres_kunjungan (kunjungan_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Antrian pengiriman per kunjungan per FASE (bundle transaksi terpisah agar
-- kegagalan satu kelompok data tidak membatalkan kelompok lain):
--   INTI       Encounter + Condition + Observation TTV + Procedure
--   LAB        ServiceRequest + Specimen + Observation + DiagnosticReport
--   RADIOLOGI  ServiceRequest + DiagnosticReport
--   OBAT       Medication + MedicationRequest + MedicationDispense
--   ALERGI     AllergyIntolerance
--   RESUME     Composition (resume medis)
CREATE TABLE IF NOT EXISTS satusehat_antrian (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  resource         ENUM('INTI','LAB','RADIOLOGI','OBAT','ALERGI','RESUME') NOT NULL,
  status           ENUM('PENDING','PROSES','TERKIRIM','GAGAL','DILEWATI') NOT NULL DEFAULT 'PENDING',
  attempts         INT          NOT NULL DEFAULT 0,
  next_attempt_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_error       TEXT         NULL,
  prasyarat        JSON         NULL COMMENT 'Daftar kekurangan data yang menghalangi pengiriman',
  catatan          JSON         NULL COMMENT 'Peringatan non-fatal, mis. obat tanpa kode KFA dilewati',
  last_bundle      MEDIUMTEXT   NULL,
  last_response    MEDIUMTEXT   NULL,
  resource_ids     JSON         NULL,
  terkirim_at      DATETIME     NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ssantrian (kunjungan_id, resource),
  KEY idx_ssantrian_worker (status, next_attempt_at),
  CONSTRAINT fk_ssantrian_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kode LOINC untuk layanan (panel lab / pemeriksaan radiologi) — dipakai pada
-- ServiceRequest & DiagnosticReport.
ALTER TABLE layanan ADD COLUMN loinc VARCHAR(20) NULL COMMENT 'Kode LOINC (SATUSEHAT)' AFTER icd9_kode;

-- SIRANAP: pemetaan ruang (unit) × kelas → kode tipe tempat tidur SIRANAP.
CREATE TABLE IF NOT EXISTS siranap_mapping (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  unit_id       BIGINT UNSIGNED NOT NULL,
  kelas_id      BIGINT UNSIGNED NOT NULL,
  id_tt         VARCHAR(20)  NOT NULL COMMENT 'Kode tipe tempat tidur referensi SIRANAP',
  ruang         VARCHAR(120) NOT NULL COMMENT 'Nama ruang yang dilaporkan',
  id_t_tt       VARCHAR(40)  NULL COMMENT 'ID baris ketersediaan di SIRANAP (diisi setelah POST pertama)',
  last_payload  JSON         NULL,
  last_sent_at  DATETIME     NULL,
  last_status   VARCHAR(255) NULL,
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  UNIQUE KEY uq_siranap (unit_id, kelas_id),
  CONSTRAINT fk_siranap_unit  FOREIGN KEY (unit_id)  REFERENCES unit(id) ON DELETE CASCADE,
  CONSTRAINT fk_siranap_kelas FOREIGN KEY (kelas_id) REFERENCES kelas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- RUJUKAN (Permenkes 16/2024 — rujukan berbasis kompetensi).
CREATE TABLE IF NOT EXISTS rujukan (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_rujukan            VARCHAR(30)  NOT NULL UNIQUE,
  arah                  ENUM('KELUAR','MASUK') NOT NULL,
  jenis                 ENUM('RUJUKAN','RUJUK_BALIK') NOT NULL DEFAULT 'RUJUKAN',
  kunjungan_id          BIGINT UNSIGNED NULL,
  pasien_id             BIGINT UNSIGNED NOT NULL,
  faskes_kode           VARCHAR(30)  NULL COMMENT 'Kode PPK BPJS / kode RS Kemenkes',
  faskes_nama           VARCHAR(150) NOT NULL,
  faskes_tipe           ENUM('FKTP','FKRTL','LAINNYA') NOT NULL DEFAULT 'FKRTL',
  poli_tujuan           VARCHAR(100) NULL,
  alasan                ENUM('KOMPETENSI','SARANA','TENAGA','TEMPAT_TIDUR','PERMINTAAN_PASIEN','LAINNYA') NOT NULL DEFAULT 'KOMPETENSI',
  kompetensi_kelompok   VARCHAR(120) NULL COMMENT 'Kelompok layanan yang dibutuhkan (rujukan berbasis kompetensi)',
  diagnosa_kode         VARCHAR(10)  NULL,
  diagnosa_teks         VARCHAR(255) NULL,
  ringkasan_klinis      TEXT         NULL,
  pemeriksaan_penunjang TEXT         NULL,
  terapi                TEXT         NULL,
  kondisi_saat_dirujuk  TEXT         NULL,
  transportasi          VARCHAR(60)  NULL,
  pendamping            VARCHAR(120) NULL,
  tanggal_rujukan       DATETIME     NOT NULL,
  status                ENUM('DIKIRIM','DITERIMA','DITOLAK','SELESAI','BATAL') NOT NULL DEFAULT 'DIKIRIM',
  alasan_status         VARCHAR(255) NULL,
  no_rujukan_bpjs       VARCHAR(40)  NULL COMMENT 'Nomor rujukan keluar VClaim (jika peserta JKN)',
  satusehat_id          VARCHAR(64)  NULL COMMENT 'ServiceRequest SATUSEHAT (SATUSEHAT Rujukan)',
  dokter_id             BIGINT UNSIGNED NULL,
  created_by            BIGINT UNSIGNED NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at            DATETIME     NULL,
  KEY idx_rujukan_tanggal (arah, tanggal_rujukan),
  KEY idx_rujukan_pasien (pasien_id),
  KEY idx_rujukan_kunjungan (kunjungan_id),
  CONSTRAINT fk_rujukan_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_rujukan_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_rujukan_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
