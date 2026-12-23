-- =============================================================================
-- 706 — PPRA FORMAT SIRS RL 3.19.x (Juknis SIRS Rev.7) & KEPATUHAN ANTIBIOTIK EMPIRIS (N1-11)
--
-- Dasar:
--   * Permenkes 8/2015 Program Pengendalian Resistansi Antimikroba di RS (Ps. 12: laporan berkala);
--     Permenkes 28/2021 Pedoman Penggunaan Antibiotik (PPAB, Gyssens, AWaRe).
--   * Kepdirjen Kesehatan Lanjutan HK.02.02/D/1476/2026 — Pedoman Surveilans Resistansi Antimikroba
--     di RS: data minimal per spesimen (kode unik pasien, usia, jenis kelamin, jenis spesimen, tanggal
--     ambil, tanggal masuk/keluar, luaran, lokasi rawat, status RJ/RI, hasil biakan/identifikasi/uji
--     kepekaan), deduplikasi isolat pertama per pasien-spesimen-patogen per tahun, anonimisasi,
--     urutan R → I → S; pelaporan ke NCC paling lambat 30 April tahun berikutnya.
--   * Formulir SIRS RL 3.19.1–3.19.8 (PPRA) menurut Juknis SIRS Online Rev.7 & sosialisasi Kemenkes
--     29-06-2026 (RL 3.19.8 kepatuhan antibiotik empiris pneumonia/sepsis/ISK pasien rawat inap,
--     agregat numerator/denominator mulai 1-7-2026). CATATAN: naskah Juknis Rev.7 tidak tersedia
--     publik saat dibangun — rincian kolom mengikuti sumber sekunder; lihat
--     src/modules/farmasi-klinis/ppra-sirs.service.js. Penomoran ini BERBEDA dengan RL 3.19
--     "Cara Bayar" pada Juknis SIRS 6.3 yang dipakai modul pelaporan (pelaporan/rl.service.js).
--
-- Tabel:
--   ppra_kepatuhan_empiris   penilaian kepatuhan terapi antibiotik EMPIRIS per pasien rawat inap
--                            (tepat jenis, dosis, interval, rute terhadap PPK/PPAB RS; durasi TIDAK dinilai;
--                            satu diagnosis tidak patuh → pasien tidak patuh)
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS ppra_kepatuhan_empiris (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id          BIGINT UNSIGNED NOT NULL,
  pasien_id             BIGINT UNSIGNED NOT NULL,
  tanggal_mulai_terapi  DATE NOT NULL COMMENT 'Tanggal mulai antibiotik empiris (dasar periode pelaporan)',
  ruang                 ENUM('ICU','NON_ICU') NOT NULL,
  kelompok_usia         ENUM('DEWASA','ANAK') NOT NULL COMMENT 'ANAK = < 18 tahun saat masuk',
  acuan                 ENUM('PPK','PPAB') NOT NULL DEFAULT 'PPAB' COMMENT 'Standar acuan RS (Panduan Praktik Klinis / Panduan Penggunaan Antibiotik)',
  penilaian             JSON NOT NULL COMMENT '[{ diagnosis: PNEUMONIA|SEPSIS|ISK, antibiotik, tepat_jenis, tepat_dosis, tepat_interval, tepat_rute, catatan }]',
  dx_pneumonia          TINYINT(1) NOT NULL DEFAULT 0,
  dx_sepsis             TINYINT(1) NOT NULL DEFAULT 0,
  dx_isk                TINYINT(1) NOT NULL DEFAULT 0,
  patuh                 TINYINT(1) NOT NULL COMMENT '1 bila SEMUA diagnosis memenuhi keempat kriteria',
  catatan               VARCHAR(1000) NULL,
  evaluator_id          BIGINT UNSIGNED NOT NULL,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ppra_empiris_kunjungan (kunjungan_id),
  KEY idx_ppra_empiris_tgl (tanggal_mulai_terapi),
  CONSTRAINT fk_ppra_emp_kunj FOREIGN KEY (kunjungan_id) REFERENCES kunjungan (id),
  CONSTRAINT fk_ppra_emp_pasien FOREIGN KEY (pasien_id) REFERENCES pasien (id),
  CONSTRAINT fk_ppra_emp_user FOREIGN KEY (evaluator_id) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
