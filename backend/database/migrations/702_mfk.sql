-- =============================================================================
-- 702 — MANAJEMEN FASILITAS & KESELAMATAN (MFK) (N2-17)
--
-- Dasar:
--   * Permenkes 66/2016 tentang K3RS — Ps. 23: pencatatan & pelaporan K3RS terintegrasi SIMRS,
--     bulanan (insiden penyakit menular/tidak menular, kecelakaan akibat kerja/KAK, penyakit akibat
--     kerja/PAK) & tahunan (Formulir 1 & 2); Lampiran: penanganan pasca pajanan (PEP), pengelolaan
--     B3 aspek K3 (inventaris, Lembar Data Keselamatan/MSDS), prasarana/utilitas (listrik, air,
--     genset, gas medis — pemeriksaan, pengujian & pemeliharaan terjadwal dan terdokumentasi).
--   * Permenkes 1/2026 tentang KLB, Wabah & Krisis Kesehatan — Ps. 103 (kesiapsiagaan termasuk
--     simulasi, ≥ 1× setahun), Ps. 104 (program Fasyankes Aman Bencana, sistem pengelolaan kedaruratan
--     & perencanaan kedaruratan RS), Ps. 105 huruf b–c (menyusun rencana penanggulangan bencana di
--     fasyankes & simulasi berkala untuk mengevaluasinya).
--   * STARKES (KMK HK.01.07/MENKES/1596/2024) bab MFK & PPI — ICRA untuk renovasi/konstruksi
--     (matriks tipe konstruksi × kelompok risiko pasien → kelas pencegahan I–IV, persetujuan PPI).
--
-- Tabel:
--   k3_insiden, k3_pep_jadwal, k3_laporan_bulanan        K3RS (KAK, tertusuk jarum/pajanan + PEP, PAK)
--   bencana_rencana, bencana_simulasi                     rencana penanggulangan bencana RS + simulasi
--   bencana_kejadian, bencana_korban                      aktivasi bencana + registrasi korban massal
--   b3_bahan, b3_inventaris                               inventaris bahan B3 per unit + MSDS
--   utilitas_jadwal, utilitas_log                         jadwal inspeksi/uji & log utilitas
--   icra_proyek, icra_inspeksi                            ICRA renovasi/konstruksi + persetujuan PPI
-- =============================================================================
SET NAMES utf8mb4;

-- ---------------------------------------------------------------- K3RS --------
CREATE TABLE IF NOT EXISTS k3_insiden (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_laporan            VARCHAR(30)  NOT NULL UNIQUE,
  waktu_kejadian        DATETIME     NOT NULL,
  jenis                 ENUM('TERTUSUK_JARUM','PAJANAN_CAIRAN_TUBUH','KECELAKAAN_KERJA','PENYAKIT_AKIBAT_KERJA','KECELAKAAN_LINGKUNGAN') NOT NULL
                        COMMENT 'KECELAKAAN_LINGKUNGAN = kecelakaan di lingkungan RS yang menimpa bukan SDM (Formulir 1 butir 7)',
  sub_jenis             VARCHAR(60)  NULL COMMENT 'Mis. terpeleset/jatuh, tergores, terbakar, sengatan listrik, bahan kimia, ergonomi, kekerasan',
  korban_jenis          ENUM('SDM','PASIEN','PENGUNJUNG','KONTRAKTOR','LAINNYA') NOT NULL DEFAULT 'SDM',
  pegawai_id            BIGINT UNSIGNED NULL,
  korban_nama           VARCHAR(150) NOT NULL,
  korban_profesi        VARCHAR(80)  NULL,
  unit_id               BIGINT UNSIGNED NULL COMMENT 'Unit lokasi kejadian',
  lokasi                VARCHAR(150) NULL,
  uraian                TEXT         NOT NULL COMMENT 'Kronologi',
  bagian_tubuh          VARCHAR(120) NULL,
  penyebab              VARCHAR(255) NULL COMMENT 'Alat/benda/bahan penyebab (mis. jarum suntik bekas pakai, spuit 3 ml)',
  tingkat_cedera        ENUM('TIDAK_ADA','RINGAN','SEDANG','BERAT','MENINGGAL') NOT NULL DEFAULT 'RINGAN',
  hari_hilang           SMALLINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Hari tidak masuk kerja akibat insiden',
  tindakan_segera       TEXT         NULL,
  -- Pajanan & PEP (rahasia — hanya k3rs.kelola)
  sumber_pasien_id      BIGINT UNSIGNED NULL COMMENT 'Pasien sumber pajanan (bila diketahui)',
  sumber_hiv            ENUM('POSITIF','NEGATIF','TIDAK_DIKETAHUI') NULL,
  sumber_hbv            ENUM('POSITIF','NEGATIF','TIDAK_DIKETAHUI') NULL,
  sumber_hcv            ENUM('POSITIF','NEGATIF','TIDAK_DIKETAHUI') NULL,
  status_vaksin_hb      ENUM('LENGKAP','TIDAK_LENGKAP','BELUM','TIDAK_DIKETAHUI') NULL COMMENT 'Status vaksinasi hepatitis B petugas',
  pep_keputusan         ENUM('DIBERIKAN','TIDAK_DIBERIKAN','TIDAK_PERLU') NULL,
  pep_mulai_at          DATETIME     NULL COMMENT 'Mulai ARV profilaksis (ideal ≤ 4 jam, maks. 72 jam pasca pajanan)',
  pep_regimen           VARCHAR(150) NULL,
  pep_alasan            VARCHAR(255) NULL,
  -- PAK
  pak_diagnosis         VARCHAR(255) NULL,
  pak_icd10             VARCHAR(10)  NULL,
  -- Pelaporan jaminan kecelakaan kerja (BPJS Ketenagakerjaan)
  bpjstk_dilaporkan     TINYINT(1)   NOT NULL DEFAULT 0,
  bpjstk_no             VARCHAR(60)  NULL,
  bpjstk_tanggal        DATE         NULL,
  -- Investigasi
  penyebab_dasar        TEXT         NULL,
  tindakan_korektif     TEXT         NULL,
  status                ENUM('DILAPORKAN','INVESTIGASI','TINDAK_LANJUT','SELESAI') NOT NULL DEFAULT 'DILAPORKAN',
  pelapor_id            BIGINT UNSIGNED NULL,
  selesai_at            DATETIME     NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_k3_waktu (waktu_kejadian, jenis),
  KEY idx_k3_status (status),
  KEY idx_k3_pelapor (pelapor_id),
  CONSTRAINT fk_k3_pegawai FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id),
  CONSTRAINT fk_k3_unit    FOREIGN KEY (unit_id)    REFERENCES unit(id),
  CONSTRAINT fk_k3_sumber  FOREIGN KEY (sumber_pasien_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS k3_pep_jadwal (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  insiden_id         BIGINT UNSIGNED NOT NULL,
  jenis              ENUM('LAB_BASELINE','KONTROL_ARV','LAB_6_MINGGU','LAB_3_BULAN','LAB_6_BULAN','VAKSIN_HB','KONSELING') NOT NULL,
  tanggal_rencana    DATE         NOT NULL,
  status             ENUM('TERJADWAL','SELESAI','TIDAK_HADIR','BATAL') NOT NULL DEFAULT 'TERJADWAL',
  tanggal_realisasi  DATE         NULL,
  hasil              VARCHAR(255) NULL,
  catatan            VARCHAR(255) NULL,
  updated_by         BIGINT UNSIGNED NULL,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pep_jadwal (insiden_id, jenis),
  KEY idx_pep_rencana (status, tanggal_rencana),
  CONSTRAINT fk_pep_insiden FOREIGN KEY (insiden_id) REFERENCES k3_insiden(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS k3_laporan_bulanan (
  periode       CHAR(7)      NOT NULL PRIMARY KEY COMMENT 'YYYY-MM',
  isian         JSON         NOT NULL COMMENT 'Butir Formulir 1 yang diisi manual (sakit umum SDM, absen, 5 penyakit umum terbanyak)',
  updated_by    BIGINT UNSIGNED NULL,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------- KESIAPSIAGAAN BENCANA ------
CREATE TABLE IF NOT EXISTS bencana_rencana (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  judul                VARCHAR(200) NOT NULL,
  versi                VARCHAR(20)  NOT NULL,
  status               ENUM('DRAFT','DISAHKAN','DICABUT') NOT NULL DEFAULT 'DRAFT',
  tanggal_pengesahan   DATE         NULL,
  disahkan_oleh        VARCHAR(150) NULL,
  berlaku_sampai       DATE         NULL COMMENT 'Batas tinjauan ulang berkala',
  ringkasan            TEXT         NULL,
  hva                  JSON         NULL COMMENT 'Analisis kerentanan bahaya: [{ancaman, kategori, probabilitas, dampak_manusia, dampak_properti, dampak_layanan, kesiapan}] skala 0–3',
  komando              JSON         NULL COMMENT 'Struktur komando insiden RS: [{jabatan, nama, telepon, cadangan}]',
  sumber_daya          TEXT         NULL COMMENT 'Kapasitas lonjakan (surge), logistik, jalur evakuasi, titik kumpul',
  prosedur             TEXT         NULL COMMENT 'Kode darurat & alur aktivasi/deaktivasi',
  created_by           BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_rencana_status (status, tanggal_pengesahan)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bencana_simulasi (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  rencana_id          BIGINT UNSIGNED NULL,
  judul               VARCHAR(200) NOT NULL,
  jenis_ancaman       VARCHAR(100) NOT NULL,
  metode              ENUM('TABLETOP','FUNGSIONAL','SKALA_PENUH') NOT NULL DEFAULT 'FUNGSIONAL',
  tanggal_rencana     DATE         NOT NULL,
  status              ENUM('TERJADWAL','TERLAKSANA','BATAL') NOT NULL DEFAULT 'TERJADWAL',
  waktu_pelaksanaan   DATETIME     NULL,
  unit_terlibat       VARCHAR(255) NULL,
  skenario            TEXT         NULL,
  peserta_jumlah      SMALLINT UNSIGNED NULL,
  waktu_respon_menit  SMALLINT UNSIGNED NULL COMMENT 'Aktivasi → tim siap (menit)',
  nilai               ENUM('BAIK','CUKUP','KURANG') NULL,
  temuan              TEXT         NULL,
  rekomendasi         TEXT         NULL,
  tindak_lanjut       TEXT         NULL,
  alasan_batal        VARCHAR(255) NULL,
  created_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_simulasi_tgl (status, tanggal_rencana),
  CONSTRAINT fk_simulasi_rencana FOREIGN KEY (rencana_id) REFERENCES bencana_rencana(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bencana_kejadian (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode            VARCHAR(12)  NOT NULL UNIQUE COMMENT 'Kode singkat kejadian, dipakai pada nama sementara korban (mis. B2611171)',
  nama            VARCHAR(200) NOT NULL,
  jenis_ancaman   VARCHAR(100) NOT NULL,
  lokasi          VARCHAR(255) NULL,
  mulai_at        DATETIME     NOT NULL,
  selesai_at      DATETIME     NULL,
  status          ENUM('AKTIF','SELESAI') NOT NULL DEFAULT 'AKTIF',
  unit_igd_id     BIGINT UNSIGNED NOT NULL COMMENT 'Unit IGD tujuan registrasi korban',
  penjamin_id     BIGINT UNSIGNED NOT NULL COMMENT 'Cara bayar bawaan korban (dapat diubah per kunjungan)',
  rencana_id      BIGINT UNSIGNED NULL,
  catatan         TEXT         NULL,
  ringkasan_akhir TEXT         NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_bcnkej_status (status, mulai_at),
  CONSTRAINT fk_bcnkej_unit     FOREIGN KEY (unit_igd_id) REFERENCES unit(id),
  CONSTRAINT fk_bcnkej_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id),
  CONSTRAINT fk_bcnkej_rencana  FOREIGN KEY (rencana_id)  REFERENCES bencana_rencana(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bencana_korban (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kejadian_id      BIGINT UNSIGNED NOT NULL,
  no_urut          SMALLINT UNSIGNED NOT NULL,
  no_tag           VARCHAR(30)  NOT NULL COMMENT 'Nomor kartu/tag triase fisik',
  triase           ENUM('MERAH','KUNING','HIJAU','HITAM') NOT NULL,
  jenis_kelamin    ENUM('L','P') NOT NULL,
  perkiraan_umur   TINYINT UNSIGNED NOT NULL,
  ciri_ciri        VARCHAR(255) NULL COMMENT 'Ciri fisik/pakaian/barang bawaan untuk identifikasi',
  status_registrasi ENUM('PROSES','TERDAFTAR') NOT NULL DEFAULT 'PROSES',
  pasien_id        BIGINT UNSIGNED NULL,
  kunjungan_id     BIGINT UNSIGNED NULL,
  disposisi        ENUM('IGD','RAWAT_INAP','OPERASI','RUJUK','PULANG','MENINGGAL') NOT NULL DEFAULT 'IGD',
  catatan          VARCHAR(255) NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_korban_urut (kejadian_id, no_urut),
  UNIQUE KEY uq_korban_tag (kejadian_id, no_tag),
  KEY idx_korban_pasien (pasien_id),
  CONSTRAINT fk_korban_kejadian  FOREIGN KEY (kejadian_id)  REFERENCES bencana_kejadian(id),
  CONSTRAINT fk_korban_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_korban_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------ BAHAN B3 & MSDS ------
CREATE TABLE IF NOT EXISTS b3_bahan (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama                  VARCHAR(150) NOT NULL,
  nama_dagang           VARCHAR(150) NULL,
  no_cas                VARCHAR(20)  NULL COMMENT 'Nomor CAS (Chemical Abstracts Service)',
  produsen              VARCHAR(150) NULL,
  ghs                   SET('MUDAH_MELEDAK','MUDAH_MENYALA','OKSIDATOR','GAS_BERTEKANAN','KOROSIF','TOKSIK_AKUT','IRITAN','BAHAYA_KESEHATAN','BAHAYA_LINGKUNGAN') NOT NULL
                        COMMENT '9 piktogram GHS',
  kata_sinyal           ENUM('BAHAYA','PERINGATAN','TIDAK_ADA') NOT NULL DEFAULT 'PERINGATAN',
  msds_tanggal          DATE         NULL COMMENT 'Tanggal revisi Lembar Data Keselamatan (SDS/MSDS) — berkas di lampiran entitas b3_bahan',
  apd                   VARCHAR(255) NULL,
  penyimpanan           VARCHAR(255) NULL,
  penanganan_tumpahan   TEXT         NULL,
  pertolongan_pertama   TEXT         NULL,
  aktif                 TINYINT(1)   NOT NULL DEFAULT 1,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at            DATETIME     NULL,
  KEY idx_b3_nama (nama)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS b3_inventaris (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  bahan_id        BIGINT UNSIGNED NOT NULL,
  unit_id         BIGINT UNSIGNED NOT NULL,
  lokasi_simpan   VARCHAR(150) NOT NULL DEFAULT '' COMMENT 'Lemari B3 / rak',
  jumlah          DECIMAL(12,3) NOT NULL DEFAULT 0,
  satuan          VARCHAR(20)  NOT NULL,
  jumlah_maks     DECIMAL(12,3) NULL COMMENT 'Batas simpan maksimal di unit',
  tanggal_cek     DATE         NOT NULL,
  catatan         VARCHAR(255) NULL,
  updated_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at      DATETIME     NULL,
  KEY idx_b3inv_unit (unit_id),
  KEY idx_b3inv_bahan (bahan_id),
  CONSTRAINT fk_b3inv_bahan FOREIGN KEY (bahan_id) REFERENCES b3_bahan(id),
  CONSTRAINT fk_b3inv_unit  FOREIGN KEY (unit_id)  REFERENCES unit(id),
  CONSTRAINT chk_b3inv_jumlah CHECK (jumlah >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------ UTILITAS -------
CREATE TABLE IF NOT EXISTS utilitas_jadwal (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sistem          ENUM('LISTRIK','GENSET','UPS','AIR','GAS_MEDIS','TATA_UDARA','LIFT','BOILER','IPAL','PROTEKSI_KEBAKARAN','LAINNYA') NOT NULL,
  kegiatan        ENUM('INSPEKSI','PEMBACAAN','UJI_FUNGSI','UJI_BEBAN','UJI_KUALITAS','PEMELIHARAAN') NOT NULL,
  nama            VARCHAR(150) NOT NULL,
  lokasi          VARCHAR(150) NULL,
  interval_hari   SMALLINT UNSIGNED NOT NULL,
  mulai           DATE         NOT NULL COMMENT 'Tanggal jatuh tempo pertama',
  aktif           TINYINT(1)   NOT NULL DEFAULT 1,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at      DATETIME     NULL,
  CONSTRAINT chk_utl_interval CHECK (interval_hari BETWEEN 1 AND 1825)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS utilitas_log (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jadwal_id          BIGINT UNSIGNED NULL,
  sistem             ENUM('LISTRIK','GENSET','UPS','AIR','GAS_MEDIS','TATA_UDARA','LIFT','BOILER','IPAL','PROTEKSI_KEBAKARAN','LAINNYA') NOT NULL,
  kegiatan           ENUM('INSPEKSI','PEMBACAAN','UJI_FUNGSI','UJI_BEBAN','UJI_KUALITAS','PEMELIHARAAN','GANGGUAN') NOT NULL,
  waktu              DATETIME     NOT NULL,
  lokasi             VARCHAR(150) NULL,
  parameter          JSON         NULL COMMENT '{ kode_parameter: angka } — lihat modules/mfk/utilitas.rules.js',
  hasil              ENUM('NORMAL','ABNORMAL') NOT NULL,
  di_luar_rentang    JSON         NULL COMMENT 'Parameter di luar rentang normal (dihitung otomatis)',
  durasi_menit       SMALLINT UNSIGNED NULL COMMENT 'Durasi uji / gangguan',
  uraian             VARCHAR(500) NULL,
  tindak_lanjut      VARCHAR(500) NULL,
  petugas            VARCHAR(100) NULL,
  created_by         BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_utl_waktu (sistem, waktu),
  KEY idx_utl_jadwal (jadwal_id, waktu),
  KEY idx_utl_hasil (hasil, waktu),
  CONSTRAINT fk_utl_jadwal FOREIGN KEY (jadwal_id) REFERENCES utilitas_jadwal(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jadwal awal (dapat diubah/ditambah IPSRS). Interval mengikuti praktik umum pemeliharaan
-- prasarana RS: uji genset tanpa beban mingguan & berbeban bulanan, inspeksi tekanan gas medis
-- harian, uji kualitas air (sisa klor) harian.
INSERT INTO utilitas_jadwal (sistem, kegiatan, nama, interval_hari, mulai)
SELECT * FROM (SELECT 'GENSET' AS sistem, 'UJI_FUNGSI' AS kegiatan, 'Uji jalan genset tanpa beban (pemanasan)' AS nama, 7 AS interval_hari, CURDATE() AS mulai
  UNION ALL SELECT 'GENSET', 'UJI_BEBAN', 'Uji beban genset (≥ 30 menit, perpindahan ATS)', 30, CURDATE()
  UNION ALL SELECT 'GAS_MEDIS', 'INSPEKSI', 'Inspeksi tekanan gas medis sentral & cadangan tabung', 1, CURDATE()
  UNION ALL SELECT 'AIR', 'UJI_KUALITAS', 'Uji kualitas air bersih (sisa klor, pH)', 1, CURDATE()
  UNION ALL SELECT 'LISTRIK', 'PEMBACAAN', 'Pembacaan panel listrik utama (tegangan, beban)', 1, CURDATE()) d
WHERE NOT EXISTS (SELECT 1 FROM utilitas_jadwal);

-- ---------------------------------------------------------------- ICRA -------
CREATE TABLE IF NOT EXISTS icra_proyek (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_icra           VARCHAR(30)  NOT NULL UNIQUE,
  nama_proyek       VARCHAR(200) NOT NULL,
  unit_id           BIGINT UNSIGNED NULL COMMENT 'Unit lokasi pekerjaan',
  lokasi            VARCHAR(255) NOT NULL,
  deskripsi         TEXT         NOT NULL,
  pelaksana         VARCHAR(150) NULL COMMENT 'Kontraktor / IPSRS',
  tanggal_mulai     DATE         NOT NULL,
  tanggal_selesai   DATE         NOT NULL,
  tipe_konstruksi   ENUM('A','B','C','D') NOT NULL COMMENT 'A inspeksi non-invasif · B skala kecil, debu minimal · C debu sedang/ > 1 shift · D besar/demolisi',
  kelompok_risiko   ENUM('RENDAH','SEDANG','TINGGI','TERTINGGI') NOT NULL COMMENT 'Kelompok risiko pasien di area terdampak',
  kelas_minimal     ENUM('I','II','III','IV') NOT NULL COMMENT 'Dari matriks ICRA (tipe × kelompok risiko)',
  kelas_ditetapkan  ENUM('I','II','III','IV') NULL COMMENT 'Kelas pencegahan yang disetujui PPI (≥ minimal)',
  area_terdampak    VARCHAR(500) NULL COMMENT 'Unit/area sekitar (atas, bawah, samping) & risikonya',
  langkah           JSON         NULL COMMENT 'Kode langkah pengendalian yang direncanakan (mfk/icra.rules.js)',
  status            ENUM('DIAJUKAN','DISETUJUI','DITOLAK','BERJALAN','SELESAI','BATAL') NOT NULL DEFAULT 'DIAJUKAN',
  diajukan_by       BIGINT UNSIGNED NULL,
  ppi_by            BIGINT UNSIGNED NULL,
  ppi_at            DATETIME     NULL,
  ppi_catatan       VARCHAR(1000) NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_icra_status (status, tanggal_mulai),
  CONSTRAINT fk_icra_unit FOREIGN KEY (unit_id) REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS icra_inspeksi (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  proyek_id     BIGINT UNSIGNED NOT NULL,
  tanggal       DATE         NOT NULL,
  patuh         TINYINT(1)   NOT NULL,
  temuan        VARCHAR(500) NULL,
  tindakan      VARCHAR(500) NULL,
  petugas_id    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_icra_insp (proyek_id, tanggal),
  CONSTRAINT fk_icra_insp FOREIGN KEY (proyek_id) REFERENCES icra_proyek(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
