-- =============================================================================
-- 653 — REGISTER GIZI BURUK & STUNTING ANAK (PROGNAS Gizi / SIGIZI — P1-16)
--
-- Dasar klasifikasi:
--  * Permenkes 2/2020 Standar Antropometri Anak (z-skor WHO 2006): BB/PB–BB/TB < −3 SD gizi buruk,
--    −3 s.d. < −2 gizi kurang; PB/U–TB/U < −3 SD sangat pendek, −3 s.d. < −2 pendek (stunting).
--  * Kemenkes 2019 — Pedoman Pencegahan dan Tatalaksana Gizi Buruk pada Balita: gizi buruk bila
--    BB/PB(TB) < −3 SD dan/atau LiLA < 11,5 cm (6–59 bulan) dan/atau edema bilateral.
-- SIGIZI Terpadu (sigiziterpadu.kemkes.go.id) tidak menyediakan API publik untuk RS — data
-- diekspor sebagai register/rekap (cetak & XLSX) untuk dientri/diteruskan ke Dinkes/Puskesmas.
-- Z-skor diisi dari perhitungan WHO Anthro / KMS digital (SIMRS tidak menyimpan tabel LMS WHO).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS gizi_kasus_anak (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id        BIGINT UNSIGNED NOT NULL,
  kunjungan_id     BIGINT UNSIGNED NULL,
  tanggal_ukur     DATE NOT NULL,
  umur_bulan       SMALLINT UNSIGNED NOT NULL COMMENT 'Dihitung dari tanggal lahir pada tanggal ukur',
  berat_kg         DECIMAL(5,2) NOT NULL,
  tinggi_cm        DECIMAL(5,1) NOT NULL,
  cara_ukur        ENUM('TERLENTANG','BERDIRI') NOT NULL COMMENT 'PB (< 24 bln, terlentang) / TB (berdiri)',
  lila_cm          DECIMAL(4,1) NULL,
  edema            ENUM('TIDAK','+','++','+++') NOT NULL DEFAULT 'TIDAK' COMMENT 'Edema bilateral pitting',
  zs_bb_u          DECIMAL(4,2) NULL,
  zs_tb_u          DECIMAL(4,2) NULL,
  zs_bb_tb         DECIMAL(4,2) NULL,
  status_bb_tb     ENUM('GIZI_BURUK','GIZI_KURANG','GIZI_BAIK','RISIKO_GIZI_LEBIH','GIZI_LEBIH','OBESITAS') NULL,
  status_tb_u      ENUM('SANGAT_PENDEK','PENDEK','NORMAL','TINGGI') NULL,
  status_bb_u      ENUM('SANGAT_KURANG','KURANG','NORMAL','RISIKO_LEBIH') NULL,
  gizi_buruk       TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Memenuhi kriteria gizi buruk (BB/TB, LiLA, atau edema)',
  stunting         TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'TB/U < −2 SD',
  komplikasi       TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Komplikasi medis (rawat inap fase stabilisasi)',
  komplikasi_ket   VARCHAR(255) NULL,
  tatalaksana      ENUM('RAWAT_INAP','RAWAT_JALAN') NOT NULL,
  keluaran         ENUM('DALAM_PERAWATAN','SEMBUH','PERBAIKAN','DIRUJUK','PULANG_APS','MENINGGAL') NOT NULL DEFAULT 'DALAM_PERAWATAN',
  tanggal_keluar   DATE NULL,
  dirujuk_ke       VARCHAR(150) NULL COMMENT 'Puskesmas/TFC tujuan tindak lanjut',
  catatan          VARCHAR(500) NULL,
  dicatat_oleh     BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at       DATETIME NULL,
  KEY idx_gizi_kasus_tanggal (tanggal_ukur),
  KEY idx_gizi_kasus_pasien (pasien_id),
  CONSTRAINT fk_gizi_kasus_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_gizi_kasus_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT chk_gizi_kasus_umur CHECK (umur_bulan <= 72)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
