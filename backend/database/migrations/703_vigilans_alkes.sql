-- =============================================================================
-- 703 — VIGILANS ALAT KESEHATAN: LAPORAN KEJADIAN TIDAK DIINGINKAN (KTD) ALKES (N2-21)
--
-- Dasar:
--   * Permenkes 5/2026 tentang Perbekalan Kesehatan — Ps. 100 ayat (5) huruf d (vigilans sebagai
--     pengendalian tahap peredaran & penggunaan), Ps. 103 ayat (2) (vigilans = pendeteksian, penilaian,
--     pemahaman, komunikasi, pengendalian & pencegahan efek samping/masalah terkait Alkes & PKRT),
--     Ps. 104 ayat (2)–(3) (tenaga medis/kesehatan di fasyankes dapat melaporkan KTD Alkes melalui
--     sistem informasi yang terintegrasi SIKN).
--   * Juknis Tata Cara Pelaporan KTD Alat Kesehatan (Ditjen Farmalkes, 2020): kriteria KTD wajib lapor,
--     tenggat (ancaman serius berdampak luas ≤ 48 jam; kematian/cedera serius ≤ 10 hari; berpotensi
--     kematian/cedera serius bila berulang ≤ 30 hari), Lampiran 3 Formulir Laporan KTD (informasi umum,
--     pelaku usaha, alat kesehatan, rincian kejadian, pasien/pengguna, hasil investigasi fasyankes),
--     pelaporan eksternal lewat e-Watch Alkes (atau ASPAK yang terinterkoneksi e-Watch).
--
-- alat_vigilans.implan_id merujuk registri implan terstruktur (operasi_implan) bila tersedia — TANPA
-- FK karena tabel tersebut dibuat migrasi lain; validasi dilakukan di aplikasi.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS alat_vigilans (
  id                        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_laporan                VARCHAR(30)  NOT NULL UNIQUE,
  status                    ENUM('DILAPORKAN','INVESTIGASI','SIAP_KIRIM','DIKIRIM','SELESAI','BUKAN_KTD') NOT NULL DEFAULT 'DILAPORKAN',
  jenis_laporan             ENUM('AWAL','TINDAK_LANJUT','AKHIR','TREN') NOT NULL DEFAULT 'AWAL',
  dampak_ktd                ENUM('BERDAMPAK_LUAS','KEMATIAN_CEDERA_SERIUS','DAMPAK_LAIN') NOT NULL
                            COMMENT 'Klasifikasi juknis: ancaman serius berdampak luas (48 jam) / kematian-cedera serius (10 hari) / berpotensi bila berulang (30 hari)',
  tanggal_kejadian          DATETIME     NOT NULL,
  tanggal_diketahui         DATETIME     NOT NULL COMMENT 'Awal hitung tenggat pelaporan eksternal',
  batas_lapor_at            DATETIME     NOT NULL,
  unit_id                   BIGINT UNSIGNED NULL,
  lokasi_kejadian           VARCHAR(150) NULL,
  kontak_nama               VARCHAR(150) NOT NULL,
  kontak_telepon            VARCHAR(20)  NULL,
  kontak_email              VARCHAR(120) NULL,
  -- Alat kesehatan
  kategori_alat             ENUM('ALKES','IMPLAN','DIV') NOT NULL DEFAULT 'ALKES' COMMENT 'DIV = alat kesehatan diagnostik in vitro',
  alat_id                   BIGINT UNSIGNED NULL COMMENT 'Inventaris alat RS (modules/alat)',
  implan_id                 BIGINT UNSIGNED NULL COMMENT 'operasi_implan.id (registri implan) bila ada',
  nama_produk               VARCHAR(200) NOT NULL,
  merek                     VARCHAR(100) NULL,
  tipe_model                VARCHAR(100) NULL,
  kode_produk               VARCHAR(100) NULL COMMENT 'Nomor katalog',
  no_lot_seri               VARCHAR(100) NULL,
  tanggal_kedaluwarsa       DATE         NULL,
  no_izin_edar              VARCHAR(60)  NULL COMMENT 'AKD/AKL',
  aksesori_terkait          VARCHAR(255) NULL,
  versi_ifu                 VARCHAR(60)  NULL COMMENT 'Versi petunjuk penggunaan',
  status_pakai              ENUM('BARU','REUSE_SEKALI_PAKAI','REUSE_BERULANG','LAINNYA') NOT NULL DEFAULT 'BARU',
  tindakan_alat             ENUM('DIISOLASI','DIKEMBALIKAN_PELAKU_USAHA','TETAP_DIPAKAI','DIMUSNAHKAN','LAINNYA') NULL,
  -- Pelaku usaha
  pelaku_usaha_nama         VARCHAR(150) NULL COMMENT 'Pemilik produk / distributor',
  pelaku_usaha_alamat       VARCHAR(255) NULL,
  pelaku_usaha_kontak       VARCHAR(150) NULL,
  pelaku_usaha_telepon      VARCHAR(20)  NULL,
  pelaku_usaha_email        VARCHAR(120) NULL,
  tanggal_lapor_pelaku_usaha DATE        NULL,
  -- Rincian kejadian
  kronologi                 TEXT         NOT NULL,
  operator                  ENUM('DOKTER','PERAWAT','TEKNISI_LAB','NAKES_NON_LAB','LAINNYA') NULL,
  operator_keterangan       VARCHAR(100) NULL,
  lebih_satu_pengguna       TINYINT(1)   NULL COMMENT 'Lebih dari satu pengguna mengalami masalah dengan produk?',
  jumlah_tes                VARCHAR(100) NULL COMMENT 'DIV: jumlah tes (% tes) yang telah dilakukan',
  -- Pasien / pengguna
  pasien_id                 BIGINT UNSIGNED NULL,
  kunjungan_id              BIGINT UNSIGNED NULL,
  jumlah_terdampak          SMALLINT UNSIGNED NULL,
  terdampak_jenis_kelamin   ENUM('L','P') NULL,
  terdampak_umur            VARCHAR(30)  NULL,
  tindakan_pada_pasien      VARCHAR(500) NULL,
  dampak_pasien             ENUM('KEMATIAN','CEDERA_SERIUS','TIDAK_CEDERA_BERPOTENSI','TIDAK_CEDERA') NULL,
  ikp_id                    BIGINT UNSIGNED NULL COMMENT 'Laporan insiden keselamatan pasien terkait (bila ada)',
  -- Investigasi fasyankes
  penyebab_langsung         TEXT         NULL,
  akar_masalah              TEXT         NULL,
  faktor_kontributor        TEXT         NULL,
  rekomendasi               TEXT         NULL,
  -- Pelaporan eksternal (e-Watch Alkes)
  no_ewatch                 VARCHAR(60)  NULL,
  dikirim_at                DATETIME     NULL,
  alasan_bukan_ktd          VARCHAR(255) NULL,
  pelapor_id                BIGINT UNSIGNED NULL,
  investigator_id           BIGINT UNSIGNED NULL,
  created_at                DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_vig_status (status, batas_lapor_at),
  KEY idx_vig_alat (alat_id),
  KEY idx_vig_pelapor (pelapor_id),
  KEY idx_vig_tgl (tanggal_kejadian),
  CONSTRAINT fk_vig_unit      FOREIGN KEY (unit_id)      REFERENCES unit(id),
  CONSTRAINT fk_vig_alat      FOREIGN KEY (alat_id)      REFERENCES alat(id),
  CONSTRAINT fk_vig_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_vig_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_vig_ikp       FOREIGN KEY (ikp_id)       REFERENCES ikp(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
