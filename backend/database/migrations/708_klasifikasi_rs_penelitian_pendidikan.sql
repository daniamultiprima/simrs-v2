-- =============================================================================
-- 708 — KLASIFIKASI RS MODEL BARU (N2-19) · REGISTRASI PENELITIAN & PESERTA DIDIK (N2-23)
--
-- Dasar:
--   * Permenkes 6/2026 tentang Rumah Sakit — Ps. 12 (klasifikasi berdasarkan kemampuan pelayanan per
--     kelompok pelayanan: paripurna/utama/madya/dasar); Ps. 30 (pelayanan terintegrasi RS pendidikan:
--     peserta didik di bawah supervisi pendidik klinis, dicatat dalam REKAM KEGIATAN PESERTA DIDIK &
--     REKAM KEGIATAN PENDIDIKAN KLINIK secara digital); Ps. 33 (penelitian wajib izin pimpinan tertinggi
--     RS; yang melibatkan pasien/spesimen wajib persetujuan etik); Ps. 34 (kerahasiaan data, unit
--     penelitian klinis, registrasi penelitian pada sistem informasi terintegrasi SIKN).
--   * SE Dirjen Kesehatan Lanjutan HK.02.02/D/7066/2026 — keterangan kelas A–D untuk tarif JKN (INA-CBG)
--     terpisah dari klasifikasi kemampuan pelayanan; RS Khusus → pelayanan unggulan s.d. 12-6-2028.
--   * UU 27/2022 PDP — minimisasi & pseudonimisasi data untuk penelitian, jejak akses.
--
-- Bagian 1: MIGRASI DATA pengaturan `rumah_sakit.kelas/jenis_rs` → grup baru `klasifikasi_rs`
--           (nilai lama TIDAK dihapus; hanya disalin bila grup klasifikasi belum ada).
-- Bagian 2: penelitian, penelitian_akses_log
-- Bagian 3: didik_institusi, didik_peserta, didik_rotasi, didik_logbook, didik_kegiatan
-- =============================================================================
SET NAMES utf8mb4;

-- ---------------------------------------------------------------- Bagian 1 ---
INSERT INTO pengaturan (kunci, nilai, is_publik)
SELECT 'klasifikasi_rs',
       JSON_OBJECT(
         'jenis_rs', IF(JSON_UNQUOTE(JSON_EXTRACT(rs.nilai, '$.jenis_rs')) = 'KHUSUS', 'KHUSUS', 'UMUM'),
         'kelas_jkn', CASE
             WHEN UPPER(TRIM(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(rs.nilai, '$.kelas')), ''))) IN ('A', 'B', 'C', 'D')
               THEN UPPER(TRIM(JSON_UNQUOTE(JSON_EXTRACT(rs.nilai, '$.kelas'))))
             WHEN UPPER(REPLACE(TRIM(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(rs.nilai, '$.kelas')), '')), ' ', '')) IN ('DPRATAMA', 'D_PRATAMA')
               THEN 'D_PRATAMA'
             WHEN UPPER(LEFT(TRIM(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(ek.konfigurasi, '$.kode_tarif')), '')), 1)) IN ('A', 'B', 'C', 'D')
                  AND CHAR_LENGTH(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ek.konfigurasi, '$.kode_tarif')))) = 2
               THEN UPPER(LEFT(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ek.konfigurasi, '$.kode_tarif'))), 1))
             ELSE '' END,
         'pola_tarif_jkn', CASE UPPER(RIGHT(TRIM(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(ek.konfigurasi, '$.kode_tarif')), '')), 1))
             WHEN 'P' THEN IF(CHAR_LENGTH(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ek.konfigurasi, '$.kode_tarif')))) = 2, 'PEMERINTAH', '')
             WHEN 'S' THEN IF(CHAR_LENGTH(TRIM(JSON_UNQUOTE(JSON_EXTRACT(ek.konfigurasi, '$.kode_tarif')))) = 2, 'SWASTA', '')
             ELSE '' END,
         'catatan', 'Disalin otomatis dari Identitas RS (kelas/jenis lama) oleh migrasi 708 — periksa & lengkapi.'
       ),
       0
  FROM pengaturan rs
  LEFT JOIN integrasi ek ON ek.kode = 'EKLAIM'
 WHERE rs.kunci = 'rumah_sakit'
   AND NOT EXISTS (SELECT 1 FROM pengaturan x WHERE x.kunci = 'klasifikasi_rs');

-- ---------------------------------------------------------------- Bagian 2 ---
CREATE TABLE IF NOT EXISTS penelitian (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_registrasi          VARCHAR(30)  NOT NULL UNIQUE,
  judul                  VARCHAR(300) NOT NULL,
  jenis                  ENUM('OBSERVASIONAL','RETROSPEKTIF_RM','UJI_KLINIS','INTERVENSI','KUALITATIF','LAINNYA') NOT NULL,
  ringkasan              TEXT NOT NULL COMMENT 'Tujuan, desain, populasi',
  peneliti_utama         VARCHAR(150) NOT NULL,
  institusi              VARCHAR(150) NOT NULL,
  kategori_peneliti      ENUM('STAF_RS','PENDIDIK','PESERTA_DIDIK','EKSTERNAL') NOT NULL COMMENT 'Ps. 33 ayat (1)',
  anggota                VARCHAR(1000) NULL,
  sponsor                VARCHAR(150) NULL,
  pengguna_akses         JSON NOT NULL COMMENT 'Akun pengguna yang boleh mengakses dataset penelitian (id pengguna)',
  izin_direktur_no       VARCHAR(80)  NULL COMMENT 'Izin pimpinan tertinggi RS (Ps. 33 ayat 2) — diisi saat disetujui',
  izin_direktur_tanggal  DATE NULL,
  etik_komisi            VARCHAR(150) NULL COMMENT 'Komisi etik penelitian kesehatan (institusi/nasional)',
  etik_no                VARCHAR(80)  NULL,
  etik_tanggal           DATE NULL,
  etik_berlaku_sampai    DATE NULL,
  registrasi_eksternal   VARCHAR(80)  NULL COMMENT 'Nomor registrasi pada sistem nasional (SIKN / registri uji klinik) bila ada',
  tanggal_mulai          DATE NOT NULL,
  tanggal_selesai        DATE NOT NULL,
  lingkup_data           JSON NOT NULL COMMENT '{ periode_dari, periode_sampai, jenis_kunjungan[], icd10_awalan[], unit_ids[] } — data RM yang disetujui',
  variabel               JSON NOT NULL COMMENT 'Variabel dataset tersamar yang disetujui (whitelist modules/penelitian/variabel.js)',
  status                 ENUM('DIAJUKAN','DISETUJUI','DITOLAK','DIHENTIKAN','SELESAI') NOT NULL DEFAULT 'DIAJUKAN',
  diputuskan_oleh        BIGINT UNSIGNED NULL,
  diputuskan_at          DATETIME NULL,
  catatan_keputusan      VARCHAR(1000) NULL,
  salt                   CHAR(32) NOT NULL COMMENT 'Garam pseudonim per penelitian (kode subjek berbeda antar-penelitian)',
  diajukan_oleh          BIGINT UNSIGNED NOT NULL,
  created_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_penelitian_status (status, tanggal_selesai),
  CONSTRAINT fk_pnl_putus FOREIGN KEY (diputuskan_oleh) REFERENCES pengguna (id),
  CONSTRAINT fk_pnl_aju FOREIGN KEY (diajukan_oleh) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS penelitian_akses_log (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penelitian_id  BIGINT UNSIGNED NOT NULL,
  pengguna_id    BIGINT UNSIGNED NOT NULL,
  aksi           ENUM('PRATINJAU','EKSPOR') NOT NULL,
  jumlah_baris   INT UNSIGNED NOT NULL DEFAULT 0,
  variabel       JSON NULL,
  ip             VARCHAR(45) NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pnl_log (penelitian_id, created_at),
  CONSTRAINT fk_pnl_log_pnl FOREIGN KEY (penelitian_id) REFERENCES penelitian (id),
  CONSTRAINT fk_pnl_log_user FOREIGN KEY (pengguna_id) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- Bagian 3 ---
CREATE TABLE IF NOT EXISTS didik_institusi (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama                VARCHAR(150) NOT NULL,
  jenis               ENUM('KEDOKTERAN','KEDOKTERAN_GIGI','KEPERAWATAN','KEBIDANAN','FARMASI','KESEHATAN_LAIN') NOT NULL,
  no_perjanjian       VARCHAR(80)  NULL COMMENT 'Perjanjian kerja sama pendidikan',
  perjanjian_berlaku_sampai DATE NULL,
  aktif               TINYINT(1) NOT NULL DEFAULT 1,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_didik_institusi (nama)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS didik_peserta (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama             VARCHAR(150) NOT NULL,
  no_induk         VARCHAR(40)  NOT NULL COMMENT 'NIM / nomor induk peserta didik',
  institusi_id     BIGINT UNSIGNED NOT NULL,
  jenjang          ENUM('PPDS','PPDGS','DOKTER_MUDA','DOKTER_GIGI_MUDA','NERS','BIDAN','APOTEKER','LAINNYA') NOT NULL,
  program          VARCHAR(150) NOT NULL COMMENT 'Mis. PPDS Ilmu Penyakit Dalam / Kepaniteraan Klinik',
  pengguna_id      BIGINT UNSIGNED NULL COMMENT 'Akun SIMRS peserta (untuk mengisi logbook)',
  tanggal_mulai    DATE NOT NULL,
  tanggal_selesai  DATE NOT NULL,
  status           ENUM('AKTIF','SELESAI','BERHENTI') NOT NULL DEFAULT 'AKTIF',
  catatan          VARCHAR(500) NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_didik_peserta (institusi_id, no_induk),
  UNIQUE KEY uq_didik_peserta_akun (pengguna_id),
  CONSTRAINT fk_didik_peserta_inst FOREIGN KEY (institusi_id) REFERENCES didik_institusi (id),
  CONSTRAINT fk_didik_peserta_user FOREIGN KEY (pengguna_id) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS didik_rotasi (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  peserta_id            BIGINT UNSIGNED NOT NULL,
  unit_id               BIGINT UNSIGNED NOT NULL,
  stase                 VARCHAR(150) NOT NULL,
  supervisor_nakes_id   BIGINT UNSIGNED NOT NULL COMMENT 'Pendidik klinis / supervisor (Ps. 30 ayat 3)',
  tanggal_mulai         DATE NOT NULL,
  tanggal_selesai       DATE NOT NULL,
  target_kasus          SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  target_tindakan       SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  status                ENUM('BERJALAN','SELESAI','BATAL') NOT NULL DEFAULT 'BERJALAN',
  penilaian_akhir       VARCHAR(1000) NULL,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_didik_rotasi_peserta (peserta_id, tanggal_mulai),
  KEY idx_didik_rotasi_sup (supervisor_nakes_id, status),
  CONSTRAINT fk_didik_rot_peserta FOREIGN KEY (peserta_id) REFERENCES didik_peserta (id),
  CONSTRAINT fk_didik_rot_unit FOREIGN KEY (unit_id) REFERENCES unit (id),
  CONSTRAINT fk_didik_rot_sup FOREIGN KEY (supervisor_nakes_id) REFERENCES nakes (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS didik_logbook (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  peserta_id          BIGINT UNSIGNED NOT NULL,
  rotasi_id           BIGINT UNSIGNED NOT NULL,
  tanggal             DATE NOT NULL,
  jenis               ENUM('KASUS','TINDAKAN') NOT NULL,
  kunjungan_id        BIGINT UNSIGNED NULL COMMENT 'Tautan ke RME (opsional) — identitas pasien tidak disalin ke logbook',
  icd10_kode          VARCHAR(10) NULL,
  icd9_kode           VARCHAR(10) NULL,
  uraian              VARCHAR(1000) NOT NULL,
  peran               ENUM('OBSERVASI','ASISTEN','DISUPERVISI','MANDIRI') NOT NULL,
  status              ENUM('MENUNGGU','DIVERIFIKASI','DITOLAK') NOT NULL DEFAULT 'MENUNGGU',
  verifikator_id      BIGINT UNSIGNED NULL,
  verifikasi_at       DATETIME NULL,
  catatan_verifikasi  VARCHAR(500) NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_didik_log_peserta (peserta_id, tanggal),
  KEY idx_didik_log_rotasi (rotasi_id, status),
  CONSTRAINT fk_didik_log_peserta FOREIGN KEY (peserta_id) REFERENCES didik_peserta (id),
  CONSTRAINT fk_didik_log_rotasi FOREIGN KEY (rotasi_id) REFERENCES didik_rotasi (id),
  CONSTRAINT fk_didik_log_kunj FOREIGN KEY (kunjungan_id) REFERENCES kunjungan (id),
  CONSTRAINT fk_didik_log_verif FOREIGN KEY (verifikator_id) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS didik_kegiatan (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  unit_id             BIGINT UNSIGNED NOT NULL,
  tanggal             DATE NOT NULL,
  jenis               ENUM('BEDSIDE_TEACHING','LAPORAN_KASUS','LAPORAN_JAGA','JOURNAL_READING','UJIAN','SUPERVISI_TINDAKAN','KULIAH','LAINNYA') NOT NULL,
  topik               VARCHAR(255) NOT NULL,
  pendidik_nakes_id   BIGINT UNSIGNED NOT NULL,
  peserta_ids         JSON NOT NULL,
  durasi_menit        SMALLINT UNSIGNED NOT NULL,
  catatan             VARCHAR(1000) NULL,
  dibuat_oleh         BIGINT UNSIGNED NOT NULL,
  created_at          DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_didik_keg (tanggal, unit_id),
  CONSTRAINT fk_didik_keg_unit FOREIGN KEY (unit_id) REFERENCES unit (id),
  CONSTRAINT fk_didik_keg_pendidik FOREIGN KEY (pendidik_nakes_id) REFERENCES nakes (id),
  CONSTRAINT fk_didik_keg_user FOREIGN KEY (dibuat_oleh) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
