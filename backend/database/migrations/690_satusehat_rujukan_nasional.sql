-- =============================================================================
--  690 — SATUSEHAT RUJUKAN (Playbook Rujukan Pasien v6.1, 21-08-2026) — N1-10
--  Dasar: Permenkes 16/2024 (sistem rujukan berbasis kompetensi), Permenkes 24/2022 (RME
--  terintegrasi SATUSEHAT), Kepdirjen Yankes HK.02.02/D/1131/2022 (SISRUTE).
--
--  Alur playbook (Bab C):
--   Rujukan rawat jalan  : Task referral-pre-request → Task kriteria (Questionnaire) →
--                          Task request-referral-candidate → Task rekomendasi (kandidat Organization)
--                          → Bundle referral-request (ServiceRequest + CarePlan) → Nomor Rujukan Nasional.
--   Rawat inap / darurat : ... → Bundle referral-approval (Task referral-approval-request + CarePlan
--                          + Task rekomendasi) → faskes tujuan PATCH Task (accepted/rejected) →
--                          ServiceRequest → Nomor Rujukan Nasional.
--   Rujuk balik          : ServiceRequest kategori SR000007 → Nomor Rujuk Balik (srb-number).
--   Faskes tujuan        : Encounter.basedOn = ServiceRequest permintaan rujukan.
--  Master faskes tujuan diambil dari Master Sarana Index (MSI) SATUSEHAT.
-- =============================================================================
SET NAMES utf8mb4;

-- Status DITUNDA untuk rujukan MASUK yang belum bisa diterima (pasien distabilkan dulu di faskes
-- perujuk / menunggu tempat tidur) + catatan stabilisasi.
ALTER TABLE rujukan
  MODIFY status ENUM('DIKIRIM','DITUNDA','DITERIMA','DITOLAK','SELESAI','BATAL') NOT NULL DEFAULT 'DIKIRIM';
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rujukan' AND COLUMN_NAME = 'stabilisasi');
SET @sql := IF(@ada = 0,
  "ALTER TABLE rujukan ADD COLUMN stabilisasi TEXT NULL COMMENT 'Instruksi/kondisi stabilisasi saat rujukan masuk ditunda' AFTER alasan_status",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Profil kompetensi RS → kode Kelompok Layanan SATUSEHAT (Lampiran 4 playbook, TK000563–TK000586).
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kompetensi_layanan' AND COLUMN_NAME = 'kode_satusehat');
SET @sql := IF(@ada = 0,
  "ALTER TABLE kompetensi_layanan ADD COLUMN kode_satusehat VARCHAR(10) NULL COMMENT 'Kelompok Layanan SATUSEHAT (TK0005xx)' AFTER kelompok",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Master faskes (Organization SATUSEHAT) — dari Master Sarana Index, rekomendasi SATUSEHAT Rujukan,
-- atau diisi manual oleh petugas.
CREATE TABLE IF NOT EXISTS faskes_satusehat (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  org_id        VARCHAR(64)  NOT NULL COMMENT 'Organization ID SATUSEHAT (kode_satusehat MSI)',
  kode_sarana   VARCHAR(40)  NULL COMMENT 'Kode fasyankes dari sumber data utama (MSI kode_sarana)',
  kode_bpjs     VARCHAR(20)  NULL COMMENT 'Kode faskes versi BPJS (providerAttribute bpjs-code)',
  nama          VARCHAR(200) NOT NULL,
  jenis_sarana  VARCHAR(10)  NULL COMMENT '101 praktik mandiri · 102 puskesmas · 103 klinik · 104 rumah sakit',
  jenis_nama    VARCHAR(80)  NULL,
  subjenis_nama VARCHAR(120) NULL,
  kelas         VARCHAR(40)  NULL,
  strata        VARCHAR(20)  NULL COMMENT 'dasar | madya | utama | paripurna (rekomendasi rujukan)',
  alamat        VARCHAR(500) NULL,
  provinsi      VARCHAR(80)  NULL,
  kabkota       VARCHAR(120) NULL,
  telp          VARCHAR(60)  NULL,
  sumber        ENUM('MSI','REKOMENDASI','MANUAL') NOT NULL DEFAULT 'MANUAL',
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  synced_at     DATETIME     NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_faskes_ss_org (org_id),
  KEY idx_faskes_ss_nama (nama),
  KEY idx_faskes_ss_bpjs (kode_bpjs)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Status SATUSEHAT Rujukan per rujukan KELUAR (1:1 dengan rujukan).
CREATE TABLE IF NOT EXISTS rujukan_satusehat (
  rujukan_id          BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  tipe_perawatan      ENUM('RAWAT_JALAN','RAWAT_INAP','RAWAT_DARURAT','MATERNAL','NEONATAL') NOT NULL,
  kelompok_layanan    VARCHAR(10)  NULL COMMENT 'TK0005xx (Task.input Kelompok Layanan)',
  org_tujuan          VARCHAR(64)  NULL COMMENT 'Organization ID faskes tujuan terpilih',
  nama_tujuan         VARCHAR(200) NULL,
  jenis_nakes         VARCHAR(20)  NULL COMMENT 'SNOMED occupation (ServiceRequest.performerType)',
  transportasi        VARCHAR(20)  NULL COMMENT 'SNOMED Lampiran 2 (ServiceRequest.locationCode)',
  no_ambulans         VARCHAR(30)  NULL,
  status              ENUM('DRAFT','KRITERIA','KANDIDAT','MENUNGGU_PERSETUJUAN','DISETUJUI','DITOLAK_TUJUAN','TERKIRIM','GAGAL') NOT NULL DEFAULT 'DRAFT',
  nomor_rujukan       VARCHAR(64)  NULL COMMENT 'Nomor Rujukan Nasional / Nomor Rujuk Balik (balikan SATUSEHAT)',
  task_pra_id         VARCHAR(64)  NULL,
  task_kriteria_id    VARCHAR(64)  NULL,
  task_cari_id        VARCHAR(64)  NULL,
  task_rekomendasi_id VARCHAR(64)  NULL,
  service_request_id  VARCHAR(64)  NULL,
  careplan_id         VARCHAR(64)  NULL,
  kriteria            JSON         NULL COMMENT 'Questionnaire kriteria rujukan & jejaring wilayah (Task.contained)',
  jawaban             JSON         NULL COMMENT 'Jawaban petugas {kriteria:{linkId:nilai}, area:{linkId:nilai}}',
  rekomendasi         JSON         NULL COMMENT 'Task rekomendasi apa adanya (disertakan di bundle tugas rujukan)',
  pesan               VARCHAR(500) NULL,
  last_payload        MEDIUMTEXT   NULL,
  last_response       MEDIUMTEXT   NULL,
  created_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_rujss_status (status, updated_at),
  CONSTRAINT fk_rujss_rujukan FOREIGN KEY (rujukan_id) REFERENCES rujukan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kandidat faskes rekomendasi SATUSEHAT Rujukan + status persetujuan (RI/IGD: Task per kandidat).
CREATE TABLE IF NOT EXISTS rujukan_satusehat_kandidat (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  rujukan_id      BIGINT UNSIGNED NOT NULL,
  org_id          VARCHAR(64)  NOT NULL,
  nama            VARCHAR(200) NULL,
  jarak           DECIMAL(10,2) NULL,
  jarak_satuan    VARCHAR(5)   NULL COMMENT 'km | m',
  strata          VARCHAR(20)  NULL,
  kode_bpjs       VARCHAR(20)  NULL,
  tempat_tidur    JSON         NULL COMMENT 'Task.output.extension bed-availability (apa adanya)',
  task_tugas_id   VARCHAR(64)  NULL COMMENT 'Task referral-approval-request ke kandidat ini',
  status          ENUM('KANDIDAT','MENUNGGU','DITERIMA','DITOLAK','DIPILIH') NOT NULL DEFAULT 'KANDIDAT',
  catatan         VARCHAR(500) NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rujss_kandidat (rujukan_id, org_id),
  KEY idx_rujss_kandidat_task (task_tugas_id),
  CONSTRAINT fk_rujss_kandidat FOREIGN KEY (rujukan_id) REFERENCES rujukan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kotak masuk rujukan dari faskes lain: Task referral-approval-request (RI/IGD) atau ServiceRequest
-- yang dicari dengan Nomor Rujukan Nasional (RJ). Keputusan: terima / tolak beralasan / tunda (stabilisasi).
CREATE TABLE IF NOT EXISTS rujukan_satusehat_masuk (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sumber             ENUM('TASK','SERVICE_REQUEST') NOT NULL,
  task_id            VARCHAR(64)  NULL COMMENT 'Task tugas rujukan (owner = RS ini)',
  service_request_id VARCHAR(64)  NULL,
  careplan_id        VARCHAR(64)  NULL,
  nomor_rujukan      VARCHAR(64)  NULL,
  org_perujuk        VARCHAR(64)  NULL,
  nama_perujuk       VARCHAR(200) NULL,
  pasien_ihs         VARCHAR(64)  NULL,
  pasien_id          BIGINT UNSIGNED NULL COMMENT 'Pasien lokal yang cocok dengan IHS',
  tipe_perawatan     VARCHAR(20)  NULL,
  diagnosis          JSON         NULL,
  ringkasan          JSON         NULL COMMENT 'Ringkasan CarePlan/ServiceRequest untuk ditampilkan',
  status             ENUM('BARU','DITUNDA','DITERIMA','DITOLAK','DIDAFTARKAN') NOT NULL DEFAULT 'BARU',
  alasan             VARCHAR(500) NULL,
  stabilisasi        TEXT         NULL,
  respon_terkirim    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'PATCH Task (accepted/rejected) berhasil',
  respon_error       VARCHAR(500) NULL,
  rujukan_id         BIGINT UNSIGNED NULL COMMENT 'Rujukan MASUK lokal',
  kunjungan_id       BIGINT UNSIGNED NULL COMMENT 'Kunjungan yang dibentuk dari rujukan',
  encounter_ok_at    DATETIME     NULL COMMENT 'Encounter.basedOn terverifikasi berisi ServiceRequest',
  raw                JSON         NULL,
  diputuskan_by      BIGINT UNSIGNED NULL,
  diputuskan_at      DATETIME     NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rujss_masuk_task (task_id),
  UNIQUE KEY uq_rujss_masuk_sr (service_request_id),
  KEY idx_rujss_masuk_status (status, created_at),
  CONSTRAINT fk_rujss_masuk_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_rujss_masuk_rujukan FOREIGN KEY (rujukan_id) REFERENCES rujukan(id) ON DELETE SET NULL,
  CONSTRAINT fk_rujss_masuk_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
