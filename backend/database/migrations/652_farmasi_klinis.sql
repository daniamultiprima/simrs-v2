-- =============================================================================
-- 652 — FARMASI KLINIS (P2-07): MESO/e-MESO, PTO & visite apoteker, UDD rawat inap
--
-- Dasar: Permenkes 72/2016 Standar Pelayanan Kefarmasian di RS (pelayanan farmasi klinik:
-- PTO, visite, MESO, dispensing sediaan; sistem distribusi unit dose); BPOM — Formulir
-- Pelaporan Efek Samping Obat ("formulir kuning") & portal e-MESO (https://e-meso.pom.go.id);
-- Peraturan BPOM 15/2022 (farmakovigilans); Naranjo CA dkk. 1981 (algoritma kausalitas ESO);
-- PCNE Classification for Drug-Related Problems V9.1 (kategori DRP pada PTO).
-- =============================================================================
SET NAMES utf8mb4;

-- Laporan ESO — isian mengikuti formulir kuning BPOM (informasi pasien, ESO, obat, pelapor).
CREATE TABLE IF NOT EXISTS meso_laporan (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_laporan           VARCHAR(30)  NOT NULL UNIQUE,
  pasien_id            BIGINT UNSIGNED NOT NULL,
  kunjungan_id         BIGINT UNSIGNED NULL,
  emar_id              BIGINT UNSIGNED NULL COMMENT 'Pemberian obat yang memicu (bila dilaporkan dari eMAR)',
  status               ENUM('DRAF','FINAL','DILAPORKAN','BATAL') NOT NULL DEFAULT 'DRAF',
  -- Informasi pasien
  berat_badan_kg       DECIMAL(5,2) NULL,
  hamil                ENUM('TIDAK','YA','TIDAK_TAHU') NULL,
  penyakit_utama       VARCHAR(255) NULL,
  kondisi_lain         JSON NULL COMMENT '{ gangguan_ginjal, gangguan_hati, alergi, kondisi_medis_lain, lainnya }',
  kesudahan_penyakit   ENUM('SEMBUH','SEMBUH_GEJALA_SISA','BELUM_SEMBUH','MENINGGAL','TIDAK_TAHU') NULL,
  -- Efek samping obat
  manifestasi          VARCHAR(1000) NOT NULL COMMENT 'Bentuk/manifestasi ESO yang terjadi',
  tanggal_mula         DATE NOT NULL,
  tanggal_akhir        DATE NULL,
  serius               TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'ESO serius (kematian, mengancam jiwa, rawat inap, cacat, kelainan kongenital)',
  kriteria_serius      JSON NULL,
  kesudahan_eso        ENUM('SEMBUH','SEMBUH_GEJALA_SISA','BELUM_SEMBUH','MENINGGAL','TIDAK_TAHU') NULL,
  riwayat_eso          VARCHAR(500) NULL COMMENT 'Riwayat ESO yang pernah dialami',
  -- Obat (array: { barang_id, nama, bentuk, dicurigai, rute, dosis, frekuensi, tanggal_mula, tanggal_akhir, indikasi, no_batch })
  obat                 JSON NOT NULL,
  -- Keterangan tambahan
  keterangan_tambahan  VARCHAR(1000) NULL COMMENT 'Kecepatan timbul, reaksi setelah obat dihentikan, penanganan',
  data_lab             VARCHAR(1000) NULL,
  -- Kausalitas Naranjo
  naranjo              JSON NULL COMMENT 'Jawaban 10 pertanyaan: YA/TIDAK/TIDAK_TAHU',
  naranjo_skor         TINYINT NULL,
  naranjo_kategori     ENUM('PASTI','KEMUNGKINAN_BESAR','MUNGKIN','MERAGUKAN') NULL,
  -- Pelapor
  pelapor_id           BIGINT UNSIGNED NOT NULL COMMENT 'pengguna',
  pelapor_profesi      VARCHAR(60) NULL,
  tanggal_lapor        DATE NULL,
  alergi_id            BIGINT UNSIGNED NULL COMMENT 'Baris pasien_alergi yang dibuat dari laporan ini',
  bpom_referensi       VARCHAR(60) NULL COMMENT 'Nomor/ID laporan di e-MESO setelah dikirim',
  dilaporkan_at        DATETIME NULL,
  dilaporkan_oleh      BIGINT UNSIGNED NULL,
  alasan_batal         VARCHAR(255) NULL,
  created_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_meso_pasien (pasien_id),
  KEY idx_meso_status (status, tanggal_mula),
  CONSTRAINT fk_meso_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_meso_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_meso_emar      FOREIGN KEY (emar_id)      REFERENCES emar(id),
  CONSTRAINT fk_meso_alergi    FOREIGN KEY (alergi_id)    REFERENCES pasien_alergi(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pemantauan Terapi Obat & visite apoteker (format SOAP farmasi + DRP PCNE).
CREATE TABLE IF NOT EXISTS pto_catatan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  pasien_id        BIGINT UNSIGNED NOT NULL,
  jenis            ENUM('PTO','VISITE') NOT NULL DEFAULT 'PTO',
  waktu            DATETIME NOT NULL,
  apoteker_id      BIGINT UNSIGNED NULL COMMENT 'nakes',
  subjektif        VARCHAR(2000) NULL,
  objektif         VARCHAR(2000) NULL COMMENT 'Data klinis/lab/TTV terkait obat',
  asesmen          VARCHAR(2000) NULL,
  drp              JSON NULL COMMENT 'Array { kategori (PCNE), obat, uraian }',
  rekomendasi      VARCHAR(2000) NULL,
  tindak_lanjut    ENUM('TIDAK_PERLU','MENUNGGU','DITERIMA','DITOLAK') NOT NULL DEFAULT 'TIDAK_PERLU',
  dokter_dihubungi VARCHAR(150) NULL,
  catatan_tindak   VARCHAR(500) NULL,
  created_by       BIGINT UNSIGNED NOT NULL,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at       DATETIME NULL,
  alasan_hapus     VARCHAR(255) NULL,
  KEY idx_pto_kunjungan (kunjungan_id, waktu),
  KEY idx_pto_waktu (waktu),
  CONSTRAINT fk_pto_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_pto_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_pto_apoteker  FOREIGN KEY (apoteker_id)  REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- UDD: satu dosis siap-pakai per jadwal eMAR. Alur DISIAPKAN → DIKIRIM → DITERIMA (perawat)
-- → (eMAR DIBERIKAN) | dosis tidak diberikan → DIKEMBALIKAN → DIRETUR (stok & tagihan dikoreksi
-- lewat retur resep). Status pemberian dibaca dari tabel emar (tidak diduplikasi).
CREATE TABLE IF NOT EXISTS udd_dosis (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  emar_id         BIGINT UNSIGNED NOT NULL,
  kunjungan_id    BIGINT UNSIGNED NOT NULL,
  resep_item_id   BIGINT UNSIGNED NULL,
  barang_id       BIGINT UNSIGNED NOT NULL,
  unit_id         BIGINT UNSIGNED NOT NULL COMMENT 'Ruangan tujuan',
  waktu_jadwal    DATETIME NOT NULL,
  qty             DECIMAL(10,2) NOT NULL COMMENT 'Jumlah satuan barang per dosis',
  status          ENUM('DISIAPKAN','DIKIRIM','DITERIMA','DIKEMBALIKAN','DIRETUR','BATAL') NOT NULL DEFAULT 'DISIAPKAN',
  disiapkan_oleh  BIGINT UNSIGNED NOT NULL,
  disiapkan_at    DATETIME NOT NULL,
  dikirim_oleh    BIGINT UNSIGNED NULL,
  dikirim_at      DATETIME NULL,
  diterima_oleh   BIGINT UNSIGNED NULL,
  diterima_at     DATETIME NULL,
  dikembalikan_at DATETIME NULL,
  diretur_oleh    BIGINT UNSIGNED NULL,
  diretur_at      DATETIME NULL,
  catatan         VARCHAR(255) NULL,
  UNIQUE KEY uq_udd_emar (emar_id),
  KEY idx_udd_unit (unit_id, waktu_jadwal),
  KEY idx_udd_status (status),
  CONSTRAINT fk_udd_emar      FOREIGN KEY (emar_id)       REFERENCES emar(id),
  CONSTRAINT fk_udd_kunjungan FOREIGN KEY (kunjungan_id)  REFERENCES kunjungan(id),
  CONSTRAINT fk_udd_ritem     FOREIGN KEY (resep_item_id) REFERENCES resep_item(id),
  CONSTRAINT fk_udd_barang    FOREIGN KEY (barang_id)     REFERENCES barang(id),
  CONSTRAINT fk_udd_unit      FOREIGN KEY (unit_id)       REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
