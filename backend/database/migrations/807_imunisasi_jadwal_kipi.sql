-- =============================================================================
-- 807 — JADWAL IMUNISASI NASIONAL, KIPI TERSTRUKTUR, RIWAYAT LUAR RS & PENGINGAT
--
-- Dasar:
--  * KMK HK.01.07/MENKES/1098/2024 (1 Juli 2024) — jadwal imunisasi rutin: HB0 < 24 jam;
--    BCG 1 bulan; bOPV 0–1, 2, 3, 4 bulan; DPT-HB-Hib 2, 3, 4 bulan; PCV 2 & 3 bulan + 12 bulan;
--    Rotavirus 2, 3, 4 bulan; IPV 4 & 9 bulan; MR 9 & 18 bulan; JE 10 bulan (daerah endemis);
--    DPT-HB-Hib lanjutan 18 bulan; BIAS (MR/DT/Td, HPV anak perempuan kelas 5–6); imunisasi
--    kejar wajib bagi yang tertinggal.
--  * Permenkes 12/2017 Penyelenggaraan Imunisasi — pencatatan pemberian & pelaporan KIPI.
--  * Rekomendasi IDAI hanya sebagai PILIHAN (kategori IDAI_OPSIONAL, nonaktif bawaan di pengaturan)
--    — bukan imunisasi wajib nasional.
--
-- Parameter teknis (usia minimal, interval minimal, batas usia, jendela tepat waktu, usia BIAS
-- berdasarkan perkiraan kelas) adalah PARAMETER OPERASIONAL yang dapat disesuaikan di layar
-- Imunisasi → Jadwal Nasional; kolom sumber_regulasi/catatan menjelaskan asalnya.
-- Idempoten: CREATE TABLE IF NOT EXISTS, INSERT IGNORE, UPDATE bersyarat.
-- =============================================================================

-- Antigen tambahan: DT (BIAS kelas 1) & vaksin rekomendasi IDAI (opsional, bukan program).
INSERT IGNORE INTO imunisasi_vaksin (kode, nama, program, rute, dosis_ml, dosis_maks, urutan) VALUES
 ('DT',       'DT (difteri-tetanus anak, BIAS)', 1, 'IM', 0.50, 1, 15),
 ('VARISELA', 'Varisela (rekomendasi IDAI, opsional)', 0, 'SC', 0.50, 2, 16),
 ('HEPA',     'Hepatitis A (rekomendasi IDAI, opsional)', 0, 'IM', 0.50, 2, 17),
 ('TIFOID',   'Tifoid polisakarida (rekomendasi IDAI, opsional)', 0, 'IM', 0.50, 3, 18);

-- MR dosis ke-3 = MR BIAS kelas 1 → seri MR minimal 3 dosis (validasi "dosis ke-" di pencatatan).
UPDATE imunisasi_vaksin SET dosis_maks = 3 WHERE kode = 'MR' AND dosis_maks < 3;

CREATE TABLE IF NOT EXISTS imunisasi_jadwal (
  id                INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode              VARCHAR(30)  NOT NULL UNIQUE COMMENT 'Kode slot jadwal, mis. DPTHB-1',
  vaksin_kode       VARCHAR(20)  NOT NULL COMMENT 'imunisasi_vaksin.kode (antigen)',
  dosis_ke          TINYINT UNSIGNED NOT NULL,
  label             VARCHAR(80)  NOT NULL,
  usia_rek_bulan    SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Usia rekomendasi: bulan kalender ...',
  usia_rek_hari     SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '... + hari',
  usia_min_hari     SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Usia minimal dosis sah (lebih dini → dosis tidak valid)',
  usia_maks_hari    SMALLINT UNSIGNED NULL COMMENT 'Batas usia pemberian (lewat → tidak dapat dikejar); NULL = tanpa batas',
  interval_min_hari SMALLINT UNSIGNED NULL COMMENT 'Jarak minimal dari dosis sah sebelumnya antigen yang sama',
  jendela_hari      SMALLINT UNSIGNED NOT NULL DEFAULT 30 COMMENT 'Lama "tepat waktu" sejak usia rekomendasi; lewat → TERLAMBAT (kejar)',
  kategori          ENUM('WAJIB_NASIONAL','KEJAR','IDAI_OPSIONAL') NOT NULL DEFAULT 'WAJIB_NASIONAL',
  kelompok          ENUM('DASAR','BADUTA','BIAS','LAINNYA') NOT NULL DEFAULT 'DASAR' COMMENT 'DASAR = komponen IDL (< 12 bln); BADUTA = lanjutan (< 24 bln)',
  syarat            ENUM('SEMUA','ENDEMIS_JE','PEREMPUAN') NOT NULL DEFAULT 'SEMUA',
  aktif             TINYINT(1)   NOT NULL DEFAULT 1,
  urutan            SMALLINT     NOT NULL DEFAULT 0,
  sumber_regulasi   VARCHAR(255) NULL,
  catatan           VARCHAR(255) NULL,
  updated_by        BIGINT UNSIGNED NULL,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_imn_jadwal_dosis (vaksin_kode, dosis_ke),
  CONSTRAINT fk_imn_jadwal_vaksin FOREIGN KEY (vaksin_kode) REFERENCES imunisasi_vaksin(kode) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @kmk := 'KMK HK.01.07/MENKES/1098/2024';
SET @bias := 'KMK HK.01.07/MENKES/1098/2024 — BIAS (usia = perkiraan kelas SD, sesuaikan)';
SET @idai := 'Rekomendasi IDAI (opsional) — bukan imunisasi wajib nasional';
SET @param := 'Usia min/interval/batas = parameter operasional, verifikasi dengan juknis program & produk vaksin';

INSERT IGNORE INTO imunisasi_jadwal
 (kode, vaksin_kode, dosis_ke, label, usia_rek_bulan, usia_rek_hari, usia_min_hari, usia_maks_hari, interval_min_hari, jendela_hari, kategori, kelompok, syarat, urutan, sumber_regulasi, catatan) VALUES
 ('HB0-1',      'HB0',      1, 'HB0 (< 24 jam)',              0, 0,    0,    7, NULL,   1, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        10, @kmk, 'Idealnya < 24 jam setelah lahir. Batas 7 hari = parameter operasional.'),
 ('BCG-1',      'BCG',      1, 'BCG',                         1, 0,    0, NULL, NULL,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        20, @kmk, NULL),
 ('OPV-1',      'OPV',      1, 'bOPV 1',                      1, 0,    0, NULL, NULL,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        30, @kmk, 'Dapat diberikan saat lahir (pulang dari fasyankes) atau usia 1 bulan.'),
 ('OPV-2',      'OPV',      2, 'bOPV 2',                      2, 0,   42, NULL,   28,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        31, @kmk, @param),
 ('OPV-3',      'OPV',      3, 'bOPV 3',                      3, 0,   42, NULL,   28,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        32, @kmk, @param),
 ('OPV-4',      'OPV',      4, 'bOPV 4',                      4, 0,   42, NULL,   28,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        33, @kmk, @param),
 ('DPTHB-1',    'DPTHB',    1, 'DPT-HB-Hib 1',                2, 0,   42, NULL, NULL,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        40, @kmk, @param),
 ('DPTHB-2',    'DPTHB',    2, 'DPT-HB-Hib 2',                3, 0,   42, NULL,   28,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        41, @kmk, @param),
 ('DPTHB-3',    'DPTHB',    3, 'DPT-HB-Hib 3',                4, 0,   42, NULL,   28,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        42, @kmk, @param),
 ('PCV-1',      'PCV',      1, 'PCV 1',                       2, 0,   42, NULL, NULL,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        50, @kmk, @param),
 ('PCV-2',      'PCV',      2, 'PCV 2',                       3, 0,   42, NULL,   28,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        51, @kmk, @param),
 ('ROTA-1',     'ROTA',     1, 'Rotavirus 1',                 2, 0,   42,  365, NULL,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        60, @kmk, 'Batas usia 1 tahun = parameter operasional; sesuaikan dengan juknis/produk.'),
 ('ROTA-2',     'ROTA',     2, 'Rotavirus 2',                 3, 0,   42,  365,   28,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        61, @kmk, 'Batas usia 1 tahun = parameter operasional; sesuaikan dengan juknis/produk.'),
 ('ROTA-3',     'ROTA',     3, 'Rotavirus 3',                 4, 0,   42,  365,   28,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        62, @kmk, 'Batas usia 1 tahun = parameter operasional; sesuaikan dengan juknis/produk.'),
 ('IPV-1',      'IPV',      1, 'IPV 1',                       4, 0,   98, NULL, NULL,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        70, @kmk, @param),
 ('IPV-2',      'IPV',      2, 'IPV 2',                       9, 0,   98, NULL,  120,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        71, @kmk, @param),
 ('MR-1',       'MR',       1, 'MR 1',                        9, 0,  270, NULL, NULL,  30, 'WAJIB_NASIONAL', 'DASAR',   'SEMUA',        80, @kmk, @param),
 ('JE-1',       'JE',       1, 'JE (daerah endemis)',        10, 0,  270, NULL, NULL,  30, 'WAJIB_NASIONAL', 'DASAR',   'ENDEMIS_JE',   90, @kmk, 'Hanya di daerah endemis JE — aktifkan di pengaturan jadwal.'),
 ('PCV-3',      'PCV',      3, 'PCV 3 (lanjutan)',           12, 0,  270, NULL,   56,  90, 'WAJIB_NASIONAL', 'BADUTA',  'SEMUA',       100, @kmk, @param),
 ('DPTHB-4',    'DPTHB',    4, 'DPT-HB-Hib 4 (lanjutan)',    18, 0,  365, NULL,  180, 180, 'WAJIB_NASIONAL', 'BADUTA',  'SEMUA',       110, @kmk, @param),
 ('MR-2',       'MR',       2, 'MR 2 (lanjutan)',            18, 0,  274, NULL,   28, 180, 'WAJIB_NASIONAL', 'BADUTA',  'SEMUA',       111, @kmk, @param),
 ('MR-3',       'MR',       3, 'MR (BIAS kelas 1)',          84, 0, 2190, NULL, NULL, 365, 'WAJIB_NASIONAL', 'BIAS',    'SEMUA',       200, @bias, 'Diberikan di sekolah (BIAS).'),
 ('DT-1',       'DT',       1, 'DT (BIAS kelas 1)',          84, 0, 2190, NULL, NULL, 365, 'WAJIB_NASIONAL', 'BIAS',    'SEMUA',       201, @bias, 'Diberikan di sekolah (BIAS).'),
 ('TD-1',       'TD',       1, 'Td (BIAS kelas 2)',          96, 0, 2555, NULL, NULL, 365, 'WAJIB_NASIONAL', 'BIAS',    'SEMUA',       202, @bias, 'Diberikan di sekolah (BIAS).'),
 ('TD-2',       'TD',       2, 'Td (BIAS kelas 5)',         132, 0, 2555, NULL, NULL, 365, 'WAJIB_NASIONAL', 'BIAS',    'SEMUA',       203, @bias, 'Diberikan di sekolah (BIAS).'),
 ('HPV-1',      'HPV',      1, 'HPV 1 (BIAS kelas 5, perempuan)', 132, 0, 3285, NULL, NULL, 365, 'WAJIB_NASIONAL', 'BIAS', 'PEREMPUAN',  204, @bias, 'Anak perempuan; diberikan di sekolah (BIAS).'),
 ('HPV-2',      'HPV',      2, 'HPV 2 (BIAS kelas 6, perempuan)', 144, 0, 3285, NULL,  180, 365, 'WAJIB_NASIONAL', 'BIAS', 'PEREMPUAN',  205, @bias, 'Anak perempuan; diberikan di sekolah (BIAS).'),
 ('INF-1',      'INF',      1, 'Influenza 1',                 6, 0,  182, NULL, NULL, 180, 'IDAI_OPSIONAL',  'LAINNYA', 'SEMUA',       300, @idai, 'Opsional; diulang tiap tahun (ulangan tahunan tidak dijadwalkan otomatis).'),
 ('INF-2',      'INF',      2, 'Influenza 2',                 7, 0,  182, NULL,   28, 180, 'IDAI_OPSIONAL',  'LAINNYA', 'SEMUA',       301, @idai, 'Opsional; dosis ke-2 pada pemberian pertama usia < 9 tahun.'),
 ('VARISELA-1', 'VARISELA', 1, 'Varisela',                   12, 0,  365, NULL, NULL, 180, 'IDAI_OPSIONAL',  'LAINNYA', 'SEMUA',       310, @idai, 'Opsional.'),
 ('HEPA-1',     'HEPA',     1, 'Hepatitis A 1',              12, 0,  365, NULL, NULL, 180, 'IDAI_OPSIONAL',  'LAINNYA', 'SEMUA',       320, @idai, 'Opsional.'),
 ('HEPA-2',     'HEPA',     2, 'Hepatitis A 2',              18, 0,  365, NULL,  180, 180, 'IDAI_OPSIONAL',  'LAINNYA', 'SEMUA',       321, @idai, 'Opsional.'),
 ('TIFOID-1',   'TIFOID',   1, 'Tifoid',                     24, 0,  730, NULL, NULL, 365, 'IDAI_OPSIONAL',  'LAINNYA', 'SEMUA',       330, @idai, 'Opsional.');

-- Pengaturan jadwal (satu baris).
CREATE TABLE IF NOT EXISTS imunisasi_jadwal_pengaturan (
  id                     TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  je_endemis             TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Wilayah RS endemis JE → JE masuk jadwal',
  sertakan_bias          TINYINT(1) NOT NULL DEFAULT 1 COMMENT 'Tampilkan jadwal BIAS (sekolah)',
  sertakan_idai          TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Tampilkan rekomendasi IDAI (opsional)',
  pengingat_aktif        TINYINT(1) NOT NULL DEFAULT 1,
  pengingat_hari_sebelum TINYINT UNSIGNED NOT NULL DEFAULT 3,
  pengingat_terlambat    TINYINT(1) NOT NULL DEFAULT 1 COMMENT 'Kirim satu pengingat imunisasi kejar saat terlambat',
  usia_maks_bulan        SMALLINT UNSIGNED NOT NULL DEFAULT 60 COMMENT 'Batas usia anak di daftar jatuh tempo & pengingat',
  pengingat_terakhir     DATE NULL COMMENT 'Tanggal pekerja pengingat terakhir berjalan (sekali sehari)',
  updated_by             BIGINT UNSIGNED NULL,
  updated_at             DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO imunisasi_jadwal_pengaturan (id) VALUES (1);

-- Riwayat imunisasi yang diberikan DI LUAR RS (buku KIA, posyandu/puskesmas, SATUSEHAT Mobile).
-- Hanya untuk perhitungan jadwal & kartu — TIDAK dikirim ke SATUSEHAT oleh RS ini.
CREATE TABLE IF NOT EXISTS imunisasi_riwayat_luar (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id   BIGINT UNSIGNED NOT NULL,
  vaksin_id   INT UNSIGNED NOT NULL,
  dosis_ke    TINYINT UNSIGNED NOT NULL DEFAULT 1,
  tanggal     DATE NOT NULL,
  tempat      VARCHAR(120) NULL COMMENT 'mis. Posyandu Melati, Puskesmas X',
  sumber      ENUM('BUKU_KIA','SATUSEHAT','SURAT_KETERANGAN','LAINNYA') NOT NULL DEFAULT 'BUKU_KIA',
  no_batch    VARCHAR(40) NULL,
  catatan     VARCHAR(255) NULL,
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at  DATETIME NULL,
  deleted_by  BIGINT UNSIGNED NULL,
  KEY idx_imn_luar_pasien (pasien_id, tanggal),
  CONSTRAINT fk_imn_luar_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_imn_luar_vaksin FOREIGN KEY (vaksin_id) REFERENCES imunisasi_vaksin(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- KIPI terstruktur (Kejadian Ikutan Pasca Imunisasi) — Permenkes 12/2017.
CREATE TABLE IF NOT EXISTS imunisasi_kipi (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  imunisasi_id     BIGINT UNSIGNED NOT NULL,
  pasien_id        BIGINT UNSIGNED NOT NULL,
  onset            DATETIME NOT NULL COMMENT 'Mulai gejala',
  gejala           JSON NOT NULL COMMENT 'Kode gejala: DEMAM, BENGKAK_LOKAL, KEMERAHAN, KEJANG, ANAFILAKSIS, ...',
  gejala_lain      VARCHAR(255) NULL,
  suhu             DECIMAL(4,1) NULL COMMENT 'Suhu tertinggi (°C) bila demam',
  klasifikasi      ENUM('NON_SERIUS','SERIUS') NOT NULL,
  kriteria_serius  JSON NULL COMMENT 'MENINGGAL, MENGANCAM_JIWA, RAWAT_INAP, CACAT, KELAINAN_KONGENITAL, KLASTER',
  tindakan         VARCHAR(1000) NULL,
  outcome          ENUM('SEMBUH','SEMBUH_GEJALA_SISA','MEMBAIK','BELUM_SEMBUH','MENINGGAL','TIDAK_DIKETAHUI') NOT NULL DEFAULT 'BELUM_SEMBUH',
  dilaporkan_ke    ENUM('PUSKESMAS','DINKES_KAB_KOTA','DINKES_PROVINSI','KEAMANAN_VAKSIN','LAINNYA') NULL COMMENT 'KEAMANAN_VAKSIN = aplikasi pelaporan KIPI Kemenkes',
  dilaporkan_at    DATETIME NULL,
  no_laporan       VARCHAR(60) NULL,
  nakes_id         BIGINT UNSIGNED NULL COMMENT 'Petugas yang menangani/melaporkan',
  catatan          VARCHAR(500) NULL,
  created_by       BIGINT UNSIGNED NULL,
  updated_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  batal_at         DATETIME NULL,
  KEY idx_kipi_imun (imunisasi_id),
  KEY idx_kipi_pasien (pasien_id),
  KEY idx_kipi_onset (onset),
  CONSTRAINT fk_kipi_imunisasi FOREIGN KEY (imunisasi_id) REFERENCES imunisasi(id),
  CONSTRAINT fk_kipi_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_kipi_nakes     FOREIGN KEY (nakes_id)     REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jejak pengingat jatuh tempo: satu baris per pasien × tanggal jatuh tempo × jenis (anti-duplikat).
CREATE TABLE IF NOT EXISTS imunisasi_pengingat (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id        BIGINT UNSIGNED NOT NULL,
  tanggal          DATE NOT NULL COMMENT 'Tanggal jatuh tempo (H-n) / batas tepat waktu (terlambat)',
  jenis            ENUM('JATUH_TEMPO','TERLAMBAT') NOT NULL,
  vaksin           VARCHAR(255) NOT NULL COMMENT 'Daftar dosis yang diingatkan',
  status           ENUM('DIANTRIKAN','TIDAK_TERKIRIM') NOT NULL DEFAULT 'TIDAK_TERKIRIM',
  keterangan       VARCHAR(255) NULL COMMENT 'Alasan tidak terkirim (mis. belum ada izin notifikasi)',
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_imn_pengingat (pasien_id, tanggal, jenis),
  CONSTRAINT fk_imn_pengingat_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Template notifikasi pengingat (pemicu IMUNISASI_JATUH_TEMPO). Dikirim hanya bila pasien/wali
-- menyetujui kanal tsb (pasien_notifikasi) & tidak opt-out — ditegakkan oleh antrikan().
INSERT IGNORE INTO notifikasi_template (kode, nama, kanal, pemicu, subjek, isi) VALUES
  ('IMUNISASI_JATUH_TEMPO_WA', 'Pengingat jadwal imunisasi anak (WA)', 'WA', 'IMUNISASI_JATUH_TEMPO', NULL,
   'Yth. Orang tua/wali {nama}, jadwal imunisasi {vaksin} {keterangan} {tanggal}. Silakan datang ke {rs} atau fasilitas imunisasi terdekat dengan membawa buku KIA. Balas STOP untuk berhenti.'),
  ('IMUNISASI_JATUH_TEMPO_EMAIL', 'Pengingat jadwal imunisasi anak (Email)', 'EMAIL', 'IMUNISASI_JATUH_TEMPO', 'Pengingat imunisasi {nama}',
   'Yth. Orang tua/wali {nama},\n\nJadwal imunisasi {vaksin} {keterangan} {tanggal}.\nSilakan datang ke {rs} atau fasilitas imunisasi terdekat dengan membawa buku KIA.\n\nSalam sehat,\n{rs}');
UPDATE notifikasi_template SET wa_parameter = JSON_ARRAY('nama', 'vaksin', 'keterangan', 'tanggal', 'rs'), wa_kategori = 'UTILITY'
 WHERE kode = 'IMUNISASI_JATUH_TEMPO_WA' AND wa_parameter IS NULL;
