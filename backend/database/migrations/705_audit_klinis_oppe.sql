-- =============================================================================
-- 705 — AUDIT KLINIS, OPPE PER DPJP, INDIKATOR LUARAN KLINIS (N2-18)
--
-- Dasar:
--   * STARKES (KMK HK.01.07/MENKES/1596/2024) bab PMKP (pengukuran & analisis indikator mutu,
--     termasuk indikator luaran/outcome; audit klinis & audit medis) dan bab KPS (penilaian praktik
--     profesional berkelanjutan / Ongoing Professional Practice Evaluation = OPPE setiap tenaga
--     medis sebagai dasar rekredensial & penetapan ulang kewenangan klinis oleh Komite Medik).
--   * Permenkes 755/2011 Penyelenggaraan Komite Medik — subkomite mutu profesi melaksanakan
--     audit medis; subkomite kredensial merekomendasikan kewenangan klinis berbasis data kinerja.
--   * Permenkes 6/2026 Ps. 67–68 (pengukuran & pelaporan indikator mutu RS).
--
-- Tabel:
--   oppe_indikator               definisi + ambang (target & kritis) indikator OPPE (dapat diubah Komite Medik)
--   oppe_penilaian               penilaian OPPE per DPJP per periode (snapshot data otomatis RME,
--                                rekomendasi otomatis & keputusan Komite Medik, tautan kewenangan klinis)
--   oppe_sejawat                 penilaian sejawat (peer review) per OPPE
--   audit_klinis                 topik audit klinis (kriteria/standar, populasi, sampel, siklus re-audit)
--   audit_klinis_sampel          kasus sampel dari RME + hasil penilaian kepatuhan per kriteria
-- Indikator luaran otomatis (mortalitas, readmisi ≤ 30 hari, IDO, LOS vs pathway) juga didaftarkan
-- ke mutu_indikator (kategori RS, sumber OTOMATIS) agar ikut dashboard indikator mutu.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS oppe_indikator (
  kode            VARCHAR(40)  NOT NULL PRIMARY KEY,
  nama            VARCHAR(200) NOT NULL,
  kelompok        ENUM('VOLUME','LUARAN','DOKUMENTASI','ANTIBIOTIK','SEJAWAT') NOT NULL,
  satuan          ENUM('PERSEN','JUMLAH','HARI','SKOR') NOT NULL DEFAULT 'PERSEN',
  arah            ENUM('NAIK','TURUN') NOT NULL COMMENT 'NAIK = makin tinggi makin baik',
  target          DECIMAL(10,2) NULL COMMENT 'Batas BAIK (≥ target untuk NAIK, ≤ target untuk TURUN). NULL = informasi saja',
  ambang_kritis   DECIMAL(10,2) NULL COMMENT 'Melewati nilai ini = KRITIS (rekomendasi FPPE)',
  minimal_kasus   INT UNSIGNED NOT NULL DEFAULT 5 COMMENT 'Penyebut di bawah ini = data belum cukup (tidak dinilai)',
  definisi        VARCHAR(1000) NULL,
  urutan          INT NOT NULL DEFAULT 0,
  aktif           TINYINT(1) NOT NULL DEFAULT 1,
  updated_by      BIGINT UNSIGNED NULL,
  updated_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_oppe_ind_user FOREIGN KEY (updated_by) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO oppe_indikator (kode, nama, kelompok, satuan, arah, target, ambang_kritis, minimal_kasus, definisi, urutan) VALUES
  ('VOL_RI', 'Jumlah pasien rawat inap (DPJP utama) keluar', 'VOLUME', 'JUMLAH', 'NAIK', NULL, NULL, 0, 'Pasien RI berstatus SELESAI dengan DPJP utama dokter ini, waktu keluar dalam periode', 10),
  ('VOL_RJ', 'Jumlah kunjungan rawat jalan/IGD dilayani', 'VOLUME', 'JUMLAH', 'NAIK', NULL, NULL, 0, 'Kunjungan RJ/IGD selesai dengan dokter ini sebagai dokter penanggung jawab', 11),
  ('VOL_OPERASI', 'Jumlah operasi sebagai operator', 'VOLUME', 'JUMLAH', 'NAIK', NULL, NULL, 0, 'Jadwal operasi SELESAI dengan dokter ini sebagai operator', 12),
  ('MORTALITAS', 'Mortalitas pasien rawat inap', 'LUARAN', 'PERSEN', 'TURUN', 3.00, 8.00, 10, 'Pasien RI meninggal / seluruh pasien RI keluar (DPJP utama) × 100', 20),
  ('READMISI_30', 'Readmisi rawat inap ≤ 30 hari', 'LUARAN', 'PERSEN', 'TURUN', 5.00, 12.00, 10, 'Pasien RI pulang hidup (bukan dirujuk) yang dirawat inap kembali ≤ 30 hari / pasien RI pulang hidup × 100', 21),
  ('IDO', 'Infeksi daerah operasi (IDO/ILO)', 'LUARAN', 'PERSEN', 'TURUN', 2.00, 5.00, 10, 'Operasi dengan kejadian IDO tercatat PPI ≤ 30 hari (≤ 90 hari bila ada implan) pasca operasi / operasi selesai × 100', 22),
  ('KOMPLIKASI', 'Pasien dengan komplikasi tercatat', 'LUARAN', 'PERSEN', 'TURUN', 5.00, 15.00, 10, 'Pasien RI dengan diagnosis tipe KOMPLIKASI atau komplikasi pada laporan operasi / pasien RI keluar × 100', 23),
  ('LOS_PATHWAY', 'Lama rawat sesuai target clinical pathway', 'LUARAN', 'PERSEN', 'NAIK', 80.00, 50.00, 5, 'Pasien pathway dengan LOS ≤ target pathway / pasien pathway keluar × 100', 24),
  ('VERIF_CPPT', 'Verifikasi CPPT PPA ≤ 24 jam', 'DOKUMENTASI', 'PERSEN', 'NAIK', 90.00, 60.00, 10, 'CPPT PPA lain/TBaK yang wajib diverifikasi dokter ini dan terverifikasi ≤ 24 jam sejak ditulis / seluruh CPPT yang wajib diverifikasi × 100', 30),
  ('RESUME_TEPAT', 'Resume medis lengkap ≤ 24 jam setelah pulang', 'DOKUMENTASI', 'PERSEN', 'NAIK', 90.00, 60.00, 10, 'Pasien RI dengan diagnosis utama tercatat ≤ 24 jam setelah pulang dan (bila TTE resume dipakai) resume ditandatangani ≤ 24 jam / pasien RI keluar × 100', 31),
  ('AB_PASIEN', 'Pasien rawat inap yang mendapat antibiotik', 'ANTIBIOTIK', 'PERSEN', 'TURUN', 50.00, 75.00, 10, 'Pasien RI (DPJP utama) yang menerima antibiotik sistemik (resep diserahkan) / pasien RI keluar × 100', 40),
  ('AB_GYSSENS', 'Penggunaan antibiotik tepat (Gyssens kategori 0)', 'ANTIBIOTIK', 'PERSEN', 'NAIK', 70.00, 40.00, 5, 'Evaluasi Gyssens kategori 0 / seluruh evaluasi Gyssens pasien dokter ini × 100', 41),
  ('AB_PPRA_TOLAK', 'Permintaan antibiotik restriksi ditolak Tim PPRA', 'ANTIBIOTIK', 'PERSEN', 'TURUN', 10.00, 30.00, 5, 'Permintaan PPRA ditolak / permintaan PPRA diputuskan × 100', 42),
  ('SEJAWAT', 'Rerata penilaian sejawat (skala 1–5)', 'SEJAWAT', 'SKOR', 'NAIK', 3.50, 2.50, 2, 'Rerata skor penilaian sejawat pada OPPE ini (minimal 2 penilai)', 50);

CREATE TABLE IF NOT EXISTS oppe_penilaian (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_oppe           VARCHAR(30)  NOT NULL UNIQUE,
  nakes_id          BIGINT UNSIGNED NOT NULL COMMENT 'Tenaga medis yang dinilai (DPJP)',
  pegawai_id        BIGINT UNSIGNED NULL COMMENT 'Data pegawai/kredensial tertaut (sdm_pegawai.nakes_id)',
  kewenangan_id     BIGINT UNSIGNED NULL COMMENT 'Surat penugasan/kewenangan klinis yang berlaku saat dinilai',
  periode_dari      DATE NOT NULL,
  periode_sampai    DATE NOT NULL,
  data_otomatis     JSON NULL COMMENT 'Snapshot indikator dari RME saat dihitung: { kode: { num, den, nilai, status } }',
  dihitung_at       DATETIME NULL,
  rekomendasi_auto  ENUM('LANJUT','PEMANTAUAN','FPPE') NULL COMMENT 'Hasil aturan ambang (KRITIS → FPPE; ≥ 2 PERHATIAN → PEMANTAUAN)',
  status            ENUM('DRAFT','REVIU','FINAL','BATAL') NOT NULL DEFAULT 'DRAFT',
  rekomendasi       ENUM('LANJUT','PEMANTAUAN','FPPE','REVIEW_KEWENANGAN') NULL COMMENT 'Keputusan Komite Medik',
  alasan_beda       VARCHAR(1000) NULL COMMENT 'Wajib bila rekomendasi Komite berbeda dari rekomendasi otomatis',
  catatan_komite    TEXT NULL,
  tindak_lanjut     VARCHAR(1000) NULL,
  difinalkan_oleh   BIGINT UNSIGNED NULL,
  difinalkan_at     DATETIME NULL,
  dibuat_oleh       BIGINT UNSIGNED NOT NULL,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_oppe_periode (nakes_id, periode_dari, periode_sampai),
  KEY idx_oppe_status (status, periode_sampai),
  KEY idx_oppe_pegawai (pegawai_id),
  CONSTRAINT fk_oppe_nakes FOREIGN KEY (nakes_id) REFERENCES nakes (id),
  CONSTRAINT fk_oppe_pegawai FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai (id),
  CONSTRAINT fk_oppe_kew FOREIGN KEY (kewenangan_id) REFERENCES sdm_kewenangan_klinis (id),
  CONSTRAINT fk_oppe_final FOREIGN KEY (difinalkan_oleh) REFERENCES pengguna (id),
  CONSTRAINT fk_oppe_dibuat FOREIGN KEY (dibuat_oleh) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS oppe_sejawat (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  oppe_id       BIGINT UNSIGNED NOT NULL,
  penilai_id    BIGINT UNSIGNED NOT NULL COMMENT 'Akun pengguna penilai (bukan dokter yang dinilai)',
  aspek         JSON NOT NULL COMMENT '{ PENGETAHUAN, KETERAMPILAN, KOMUNIKASI, PROFESIONALISME, KERJA_SAMA, ETIKA: 1..5 }',
  skor_rata     DECIMAL(4,2) NOT NULL,
  catatan       VARCHAR(1000) NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_oppe_sejawat (oppe_id, penilai_id),
  CONSTRAINT fk_oppe_sej_oppe FOREIGN KEY (oppe_id) REFERENCES oppe_penilaian (id) ON DELETE CASCADE,
  CONSTRAINT fk_oppe_sej_user FOREIGN KEY (penilai_id) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_klinis (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_audit          VARCHAR(30)  NOT NULL UNIQUE,
  judul             VARCHAR(200) NOT NULL,
  topik             VARCHAR(500) NOT NULL COMMENT 'Masalah/topik klinis yang diaudit & alasannya (volume tinggi, risiko tinggi, bermasalah)',
  standar_acuan     VARCHAR(500) NOT NULL COMMENT 'PPK / clinical pathway / pedoman nasional (PNPK) yang menjadi standar',
  tujuan            VARCHAR(1000) NULL,
  jenis_kunjungan   JSON NOT NULL COMMENT '["RI","RJ","IGD"]',
  icd10_awalan      JSON NULL COMMENT 'Awalan kode diagnosis populasi (mis. ["I21","I22"]); kosong = semua',
  unit_ids          JSON NULL,
  dokter_id         BIGINT UNSIGNED NULL COMMENT 'Opsional: audit kinerja satu DPJP',
  periode_dari      DATE NOT NULL,
  periode_sampai    DATE NOT NULL,
  kriteria          JSON NOT NULL COMMENT '[{ kode, uraian, target_persen, pengecualian }]',
  besar_sampel      INT UNSIGNED NOT NULL DEFAULT 0,
  seed              INT UNSIGNED NULL,
  populasi          INT UNSIGNED NULL,
  siklus            TINYINT UNSIGNED NOT NULL DEFAULT 1,
  induk_id          BIGINT UNSIGNED NULL COMMENT 'Audit siklus sebelumnya (re-audit)',
  status            ENUM('PERENCANAAN','PENGUMPULAN','ANALISIS','SELESAI','BATAL') NOT NULL DEFAULT 'PERENCANAAN',
  analisis          TEXT NULL COMMENT 'Analisis penyebab ketidakpatuhan',
  rencana_perbaikan TEXT NULL,
  tanggal_reaudit   DATE NULL COMMENT 'Rencana re-audit (menutup siklus audit)',
  dibuat_oleh       BIGINT UNSIGNED NOT NULL,
  selesai_oleh      BIGINT UNSIGNED NULL,
  selesai_at        DATETIME NULL,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_audit_klinis_status (status, periode_sampai),
  KEY idx_audit_klinis_induk (induk_id),
  CONSTRAINT fk_ak_induk FOREIGN KEY (induk_id) REFERENCES audit_klinis (id),
  CONSTRAINT fk_ak_dokter FOREIGN KEY (dokter_id) REFERENCES nakes (id),
  CONSTRAINT fk_ak_dibuat FOREIGN KEY (dibuat_oleh) REFERENCES pengguna (id),
  CONSTRAINT fk_ak_selesai FOREIGN KEY (selesai_oleh) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_klinis_sampel (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  audit_id      BIGINT UNSIGNED NOT NULL,
  urutan        INT UNSIGNED NOT NULL,
  kunjungan_id  BIGINT UNSIGNED NOT NULL,
  dokter_id     BIGINT UNSIGNED NULL COMMENT 'Salinan DPJP saat sampling',
  hasil         JSON NULL COMMENT '{ kode_kriteria: "YA"|"TIDAK"|"NA" }',
  patuh_semua   TINYINT(1) NULL COMMENT '1 bila semua kriteria yang berlaku = YA',
  catatan       VARCHAR(2000) NULL,
  status        ENUM('BELUM','SELESAI') NOT NULL DEFAULT 'BELUM',
  pengaudit_id  BIGINT UNSIGNED NULL,
  diaudit_at    DATETIME NULL,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_ak_sampel (audit_id, kunjungan_id),
  KEY idx_ak_sampel_status (audit_id, status),
  CONSTRAINT fk_ak_sampel_audit FOREIGN KEY (audit_id) REFERENCES audit_klinis (id) ON DELETE CASCADE,
  CONSTRAINT fk_ak_sampel_kunj FOREIGN KEY (kunjungan_id) REFERENCES kunjungan (id),
  CONSTRAINT fk_ak_sampel_user FOREIGN KEY (pengaudit_id) REFERENCES pengguna (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Indikator luaran otomatis (dihitung modules/mutu/inm-auto.js) — ikut dashboard indikator RS.
INSERT INTO mutu_indikator (kode, nama, kategori, definisi, numerator, denominator, satuan, arah, target, sumber_data, auto_kode, urutan, aktif)
SELECT * FROM (
  SELECT 'LUARAN-01' AS kode, 'Mortalitas pasien rawat inap' AS nama, 'RS' AS kategori,
         'Indikator luaran klinis (STARKES PMKP). Dihitung otomatis dari RME: cara/keadaan pulang meninggal.' AS definisi,
         'Pasien RI keluar meninggal' AS numerator, 'Seluruh pasien RI keluar (hidup + meninggal)' AS denominator,
         'PERSEN' AS satuan, 'TURUN' AS arah, 3.00 AS target, 'OTOMATIS' AS sumber_data, 'MORTALITAS_RI' AS auto_kode, 101 AS urutan, 1 AS aktif
  UNION ALL SELECT 'LUARAN-02', 'Readmisi rawat inap ≤ 30 hari', 'RS',
         'Rawat inap ulang (semua sebab) ≤ 30 hari setelah pulang hidup; pasien dirujuk/meninggal dikecualikan.',
         'Pasien pulang hidup yang dirawat inap ulang ≤ 30 hari', 'Pasien RI pulang hidup (bukan dirujuk)', 'PERSEN', 'TURUN', 5.00, 'OTOMATIS', 'READMISI_30', 102, 1
  UNION ALL SELECT 'LUARAN-03', 'Infeksi daerah operasi (IDO)', 'RS',
         'Kejadian IDO surveilans PPI ≤ 30 hari pasca operasi (≤ 90 hari bila implan).',
         'Operasi dengan kejadian IDO', 'Operasi selesai', 'PERSEN', 'TURUN', 2.00, 'OTOMATIS', 'IDO', 103, 1
  UNION ALL SELECT 'LUARAN-04', 'Lama rawat sesuai target clinical pathway', 'RS',
         'LOS (tanggal pulang − tanggal masuk, min. 1 hari) ≤ target LOS pathway.',
         'Pasien pathway dengan LOS ≤ target', 'Pasien pathway keluar', 'PERSEN', 'NAIK', 80.00, 'OTOMATIS', 'LOS_PATHWAY', 104, 1
) baru
WHERE NOT EXISTS (SELECT 1 FROM mutu_indikator m WHERE m.kode = baru.kode);
