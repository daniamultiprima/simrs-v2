-- =============================================================================
--  140 — KLINIS LANJUT: konsultasi, eMAR (pemberian obat), rekonsiliasi obat,
--        pemakaian BMHP, asuhan keperawatan (SDKI–SLKI–SIKI), visite & kehadiran
--        dokter, CDSS obat, clinical pathway, koreksi data.
-- =============================================================================
SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
-- Penanda obat untuk keselamatan (CDSS & eMAR)
-- -----------------------------------------------------------------------------
ALTER TABLE barang
  ADD COLUMN high_alert TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Obat kewaspadaan tinggi → pemberian wajib double-check 2 petugas' AFTER is_kronis,
  ADD COLUMN kelas_terapi VARCHAR(80) NULL COMMENT 'Kelas terapi (deteksi duplikasi & alergi kelas), mis. "NSAID", "Antibiotik penisilin"' AFTER high_alert;

-- Kelas terapi & high-alert untuk obat contoh (seed). Data riil diisi apoteker.
UPDATE barang SET kelas_terapi = 'Analgesik-antipiretik' WHERE kode = 'OB001';
UPDATE barang SET kelas_terapi = 'Antibiotik penisilin'   WHERE kode = 'OB002';
UPDATE barang SET kelas_terapi = 'Penghambat pompa proton' WHERE kode = 'OB003';
UPDATE barang SET kelas_terapi = 'Penghambat kanal kalsium' WHERE kode = 'OB004';
UPDATE barang SET kelas_terapi = 'Antidiabetik biguanid'  WHERE kode = 'OB005';
UPDATE barang SET kelas_terapi = 'Antihistamin'           WHERE kode = 'OB006';
UPDATE barang SET kelas_terapi = 'Cairan kristaloid'      WHERE kode = 'OB007';
UPDATE barang SET kelas_terapi = 'Antiemetik antagonis 5-HT3' WHERE kode = 'OB008';

-- -----------------------------------------------------------------------------
-- 1. KONSULTASI ANTAR DOKTER / POLI
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS konsul (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_konsul         VARCHAR(30)  NOT NULL UNIQUE,
  kunjungan_id      BIGINT UNSIGNED NOT NULL,
  dari_nakes_id     BIGINT UNSIGNED NOT NULL,
  dari_unit_id      BIGINT UNSIGNED NOT NULL,
  ke_nakes_id       BIGINT UNSIGNED NULL COMMENT 'Dokter tujuan (boleh kosong bila ke unit/poli)',
  ke_unit_id        BIGINT UNSIGNED NULL,
  jenis             ENUM('KONSUL','RAWAT_BERSAMA','ALIH_RAWAT') NOT NULL DEFAULT 'KONSUL',
  urgensi           ENUM('BIASA','CITO') NOT NULL DEFAULT 'BIASA',
  pertanyaan        TEXT         NOT NULL,
  ringkasan_klinis  TEXT         NULL,
  status            ENUM('DIMINTA','DIBACA','DIJAWAB','BATAL') NOT NULL DEFAULT 'DIMINTA',
  jawaban_temuan    TEXT         NULL,
  jawaban_saran     TEXT         NULL,
  rekomendasi       ENUM('TIDAK_ADA','RAWAT_BERSAMA','ALIH_RAWAT','KONSUL_LANJUT') NULL,
  dijawab_oleh      BIGINT UNSIGNED NULL,
  dijawab_at        DATETIME     NULL,
  dibaca_at         DATETIME     NULL,
  alasan_batal      VARCHAR(255) NULL,
  created_by        BIGINT UNSIGNED NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_konsul_kunjungan (kunjungan_id),
  KEY idx_konsul_inbox_nakes (ke_nakes_id, status, created_at),
  KEY idx_konsul_inbox_unit (ke_unit_id, status, created_at),
  CONSTRAINT fk_konsul_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_konsul_dari  FOREIGN KEY (dari_nakes_id) REFERENCES nakes(id),
  CONSTRAINT fk_konsul_ke    FOREIGN KEY (ke_nakes_id)   REFERENCES nakes(id),
  CONSTRAINT fk_konsul_unit1 FOREIGN KEY (dari_unit_id)  REFERENCES unit(id),
  CONSTRAINT fk_konsul_unit2 FOREIGN KEY (ke_unit_id)    REFERENCES unit(id),
  CONSTRAINT fk_konsul_jawab FOREIGN KEY (dijawab_oleh)  REFERENCES nakes(id),
  CONSTRAINT chk_konsul_tujuan CHECK (ke_nakes_id IS NOT NULL OR ke_unit_id IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 2. eMAR — jadwal & pencatatan pemberian obat (closed-loop medication)
-- -----------------------------------------------------------------------------
-- Satu baris = satu dosis terjadwal (atau satu pemberian PRN/"bila perlu").
CREATE TABLE IF NOT EXISTS emar (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id      BIGINT UNSIGNED NOT NULL,
  resep_item_id     BIGINT UNSIGNED NULL,
  barang_id         BIGINT UNSIGNED NOT NULL,
  nama_obat         VARCHAR(200) NOT NULL COMMENT 'Snapshot nama + kekuatan',
  dosis             VARCHAR(60)  NOT NULL COMMENT 'mis. "1 tablet", "500 mg"',
  rute              VARCHAR(30)  NULL,
  signa             VARCHAR(100) NULL,
  waktu_jadwal      DATETIME     NULL COMMENT 'NULL untuk PRN',
  is_prn            TINYINT(1)   NOT NULL DEFAULT 0,
  is_high_alert     TINYINT(1)   NOT NULL DEFAULT 0,
  status            ENUM('DIJADWALKAN','DIBERIKAN','DITUNDA','DITOLAK_PASIEN','TIDAK_DIBERIKAN','DIHENTIKAN') NOT NULL DEFAULT 'DIJADWALKAN',
  waktu_beri        DATETIME     NULL,
  alasan            VARCHAR(255) NULL COMMENT 'Alasan tunda/tolak/tidak diberikan/hentikan, atau indikasi PRN',
  alasan_waktu      VARCHAR(255) NULL COMMENT 'Wajib bila diberikan di luar jendela ±60 menit',
  scan_pasien       TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Identitas dikonfirmasi lewat scan gelang',
  scan_obat         TINYINT(1)   NOT NULL DEFAULT 0,
  petugas_id        BIGINT UNSIGNED NULL,
  pemeriksa2_id     BIGINT UNSIGNED NULL COMMENT 'Petugas kedua (double-check obat high-alert)',
  catatan           VARCHAR(255) NULL,
  created_by        BIGINT UNSIGNED NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_emar_jadwal (resep_item_id, waktu_jadwal),
  KEY idx_emar_kunjungan (kunjungan_id, waktu_jadwal),
  KEY idx_emar_status (status, waktu_jadwal),
  CONSTRAINT fk_emar_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_emar_ritem     FOREIGN KEY (resep_item_id) REFERENCES resep_item(id),
  CONSTRAINT fk_emar_barang    FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT fk_emar_petugas   FOREIGN KEY (petugas_id) REFERENCES nakes(id),
  CONSTRAINT fk_emar_p2        FOREIGN KEY (pemeriksa2_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Rekonsiliasi obat saat admisi / transfer / pulang (Permenkes 72/2016).
CREATE TABLE IF NOT EXISTS rekonsiliasi_obat (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id  BIGINT UNSIGNED NOT NULL,
  tahap         ENUM('ADMISI','TRANSFER','PULANG') NOT NULL,
  nama_obat     VARCHAR(200) NOT NULL,
  barang_id     BIGINT UNSIGNED NULL,
  dosis         VARCHAR(60)  NULL,
  frekuensi     VARCHAR(60)  NULL,
  rute          VARCHAR(30)  NULL,
  sumber        ENUM('OBAT_RUMAH','OBAT_RS','RUJUKAN') NOT NULL DEFAULT 'OBAT_RUMAH',
  keputusan     ENUM('LANJUT','HENTI','UBAH','BARU') NOT NULL,
  catatan       VARCHAR(255) NULL,
  petugas_id    BIGINT UNSIGNED NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at    DATETIME     NULL,
  alasan_hapus  VARCHAR(255) NULL,
  KEY idx_rekon_kunjungan (kunjungan_id, tahap),
  CONSTRAINT fk_rekon_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_rekon_barang    FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT fk_rekon_petugas   FOREIGN KEY (petugas_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 3. PEMAKAIAN BMHP / ALKES per kunjungan (masuk tagihan, potong stok unit)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bmhp_pemakaian (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id  BIGINT UNSIGNED NOT NULL,
  unit_id       BIGINT UNSIGNED NOT NULL COMMENT 'Unit/depo asal stok',
  barang_id     BIGINT UNSIGNED NOT NULL,
  qty           DECIMAL(10,2) NOT NULL,
  qty_retur     DECIMAL(10,2) NOT NULL DEFAULT 0,
  harga         DECIMAL(14,2) NOT NULL COMMENT 'Snapshot harga jual',
  waktu         DATETIME     NOT NULL,
  petugas_id    BIGINT UNSIGNED NULL,
  catatan       VARCHAR(255) NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_bmhp_kunjungan (kunjungan_id),
  CONSTRAINT fk_bmhp_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_bmhp_unit      FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_bmhp_barang    FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT fk_bmhp_petugas   FOREIGN KEY (petugas_id) REFERENCES nakes(id),
  CONSTRAINT chk_bmhp_qty CHECK (qty > 0 AND qty_retur >= 0 AND qty_retur <= qty)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 4. ASUHAN KEPERAWATAN (SDKI – SLKI – SIKI, PPNI)
--    ⚠️ Kode & nama di bawah adalah ringkasan umum. Komite Keperawatan WAJIB
--    memverifikasi terhadap buku SDKI/SLKI/SIKI terbitan PPNI edisi terbaru.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS askep_diagnosa (
  kode       VARCHAR(10)  NOT NULL PRIMARY KEY,
  nama       VARCHAR(150) NOT NULL,
  kategori   VARCHAR(60)  NOT NULL,
  aktif      TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS askep_luaran (
  kode       VARCHAR(10)  NOT NULL PRIMARY KEY,
  nama       VARCHAR(150) NOT NULL,
  kriteria   JSON         NOT NULL COMMENT 'Daftar kriteria hasil (skala 1–5)',
  aktif      TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS askep_intervensi (
  kode       VARCHAR(10)  NOT NULL PRIMARY KEY,
  nama       VARCHAR(150) NOT NULL,
  tindakan   JSON         NOT NULL COMMENT '{ observasi:[], terapeutik:[], edukasi:[], kolaborasi:[] }',
  aktif      TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS askep_pemetaan (
  diagnosa_kode   VARCHAR(10) NOT NULL,
  luaran_kode     VARCHAR(10) NULL,
  intervensi_kode VARCHAR(10) NULL,
  KEY idx_askep_map (diagnosa_kode),
  CONSTRAINT fk_amap_dx FOREIGN KEY (diagnosa_kode) REFERENCES askep_diagnosa(kode) ON DELETE CASCADE,
  CONSTRAINT fk_amap_l  FOREIGN KEY (luaran_kode) REFERENCES askep_luaran(kode) ON DELETE CASCADE,
  CONSTRAINT fk_amap_i  FOREIGN KEY (intervensi_kode) REFERENCES askep_intervensi(kode) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS askep_rencana (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  diagnosa_kode  VARCHAR(10)  NOT NULL,
  penyebab       VARCHAR(255) NULL,
  tanda_gejala   VARCHAR(500) NULL,
  luaran         JSON         NOT NULL COMMENT '[{ kode, kriteria:[{ nama, awal, target }] }]',
  intervensi     JSON         NOT NULL COMMENT '[kode SIKI]',
  target_waktu   VARCHAR(60)  NULL COMMENT 'mis. "3x24 jam"',
  status         ENUM('AKTIF','TERATASI','DIHENTIKAN') NOT NULL DEFAULT 'AKTIF',
  petugas_id     BIGINT UNSIGNED NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  alasan_hapus   VARCHAR(255) NULL,
  KEY idx_arenc_kunjungan (kunjungan_id),
  CONSTRAINT fk_arenc_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_arenc_dx        FOREIGN KEY (diagnosa_kode) REFERENCES askep_diagnosa(kode),
  CONSTRAINT fk_arenc_petugas   FOREIGN KEY (petugas_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Implementasi (tindakan yang dikerjakan) & evaluasi SOAP per shift.
CREATE TABLE IF NOT EXISTS askep_catatan (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  rencana_id     BIGINT UNSIGNED NOT NULL,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  jenis          ENUM('IMPLEMENTASI','EVALUASI') NOT NULL,
  waktu          DATETIME     NOT NULL,
  shift          ENUM('PAGI','SORE','MALAM') NULL,
  tindakan       TEXT         NULL COMMENT 'Implementasi',
  s              TEXT NULL, o TEXT NULL, a TEXT NULL, p TEXT NULL,
  status_masalah ENUM('TERATASI','TERATASI_SEBAGIAN','BELUM_TERATASI') NULL,
  petugas_id     BIGINT UNSIGNED NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  alasan_hapus   VARCHAR(255) NULL,
  KEY idx_acat_rencana (rencana_id, waktu),
  CONSTRAINT fk_acat_rencana   FOREIGN KEY (rencana_id) REFERENCES askep_rencana(id),
  CONSTRAINT fk_acat_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_acat_petugas   FOREIGN KEY (petugas_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 5. VISITE DPJP & KEHADIRAN DOKTER
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS visite (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  nakes_id       BIGINT UNSIGNED NOT NULL,
  waktu          DATETIME     NOT NULL,
  peran          ENUM('DPJP_UTAMA','DPJP_TAMBAHAN','KONSULEN','DOKTER_JAGA') NOT NULL DEFAULT 'DPJP_UTAMA',
  catatan        VARCHAR(500) NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  alasan_hapus   VARCHAR(255) NULL,
  KEY idx_visite_kunjungan (kunjungan_id, waktu),
  KEY idx_visite_nakes (nakes_id, waktu),
  CONSTRAINT fk_visite_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_visite_nakes     FOREIGN KEY (nakes_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dokter_kehadiran (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nakes_id     BIGINT UNSIGNED NOT NULL,
  unit_id      BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '0 = berlaku untuk semua poli dokter tsb',
  tanggal      DATE         NOT NULL,
  status       ENUM('HADIR','TERLAMBAT','CUTI','TIDAK_PRAKTIK','DINAS_LUAR') NOT NULL,
  jam_datang   TIME         NULL,
  keterangan   VARCHAR(255) NULL,
  created_by   BIGINT UNSIGNED NULL,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kehadiran (nakes_id, unit_id, tanggal),
  KEY idx_kehadiran_tanggal (tanggal),
  CONSTRAINT fk_kehadiran_nakes FOREIGN KEY (nakes_id) REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 6. CDSS OBAT
--    ⚠️ Data aturan di bawah adalah contoh interaksi yang umum dikenal dan WAJIB
--    ditinjau/disetujui apoteker & Komite Farmasi dan Terapi sebelum dipakai.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cdss_interaksi (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  zat_a        VARCHAR(80)  NOT NULL COMMENT 'Nama zat aktif huruf kecil (urut alfabet: zat_a < zat_b)',
  zat_b        VARCHAR(80)  NOT NULL,
  level        ENUM('MINOR','MODERAT','MAYOR','KONTRAINDIKASI') NOT NULL,
  keterangan   VARCHAR(255) NOT NULL,
  rekomendasi  VARCHAR(255) NULL,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  UNIQUE KEY uq_interaksi (zat_a, zat_b),
  CONSTRAINT chk_interaksi_urut CHECK (zat_a < zat_b)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cdss_dosis (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  zat                  VARCHAR(80)  NOT NULL UNIQUE,
  maks_sekali_mg       DECIMAL(10,2) NULL,
  maks_harian_mg       DECIMAL(10,2) NULL,
  anak_maks_mg_kg_hari DECIMAL(10,2) NULL,
  keterangan           VARCHAR(255) NULL,
  aktif                TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Setiap peringatan yang di-override dokter dicatat (audit keselamatan obat).
CREATE TABLE IF NOT EXISTS cdss_override (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id BIGINT UNSIGNED NULL,
  resep_id     BIGINT UNSIGNED NULL,
  pengguna_id  BIGINT UNSIGNED NOT NULL,
  peringatan   JSON         NOT NULL,
  alasan       VARCHAR(255) NOT NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_cdss_override (kunjungan_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 7. CLINICAL PATHWAY (INM 10)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pathway (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode            VARCHAR(30)  NOT NULL UNIQUE,
  nama            VARCHAR(150) NOT NULL,
  icd10_kode      VARCHAR(10)  NULL,
  los_target_hari TINYINT      NOT NULL DEFAULT 3,
  versi           INT          NOT NULL DEFAULT 1,
  aktif           TINYINT(1)   NOT NULL DEFAULT 1,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pathway_aktivitas (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pathway_id  BIGINT UNSIGNED NOT NULL,
  hari_ke     TINYINT      NOT NULL,
  kategori    ENUM('ASESMEN','PENUNJANG','TINDAKAN','OBAT','DIET','EDUKASI','MOBILISASI','OUTCOME','LAINNYA') NOT NULL,
  uraian      VARCHAR(255) NOT NULL,
  wajib       TINYINT(1)   NOT NULL DEFAULT 1,
  urutan      INT          NOT NULL DEFAULT 0,
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  KEY idx_pakt (pathway_id, hari_ke, urutan),
  CONSTRAINT fk_pakt_pathway FOREIGN KEY (pathway_id) REFERENCES pathway(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pathway_pasien (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id  BIGINT UNSIGNED NOT NULL,
  pathway_id    BIGINT UNSIGNED NOT NULL,
  mulai_tanggal DATE         NOT NULL,
  status        ENUM('AKTIF','SELESAI','KELUAR_PATHWAY') NOT NULL DEFAULT 'AKTIF',
  alasan_keluar VARCHAR(255) NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pathway_pasien (kunjungan_id, pathway_id),
  CONSTRAINT fk_ppas_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_ppas_pathway   FOREIGN KEY (pathway_id) REFERENCES pathway(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pathway_checklist (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pathway_pasien_id BIGINT UNSIGNED NOT NULL,
  aktivitas_id      BIGINT UNSIGNED NOT NULL,
  status            ENUM('YA','TIDAK','NA') NOT NULL,
  varian_alasan     VARCHAR(255) NULL COMMENT 'Wajib bila TIDAK (varian)',
  petugas_id        BIGINT UNSIGNED NULL,
  updated_by        BIGINT UNSIGNED NULL,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pcheck (pathway_pasien_id, aktivitas_id),
  CONSTRAINT fk_pcheck_pp  FOREIGN KEY (pathway_pasien_id) REFERENCES pathway_pasien(id) ON DELETE CASCADE,
  CONSTRAINT fk_pcheck_akt FOREIGN KEY (aktivitas_id) REFERENCES pathway_aktivitas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 8. KOREKSI DATA (riwayat sebelum/sesudah; juga dicatat di audit_log)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS koreksi_data (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  entitas      VARCHAR(40)  NOT NULL,
  entitas_id   BIGINT UNSIGNED NOT NULL,
  field        VARCHAR(40)  NOT NULL,
  nilai_lama   VARCHAR(255) NULL,
  nilai_baru   VARCHAR(255) NULL,
  alasan       VARCHAR(255) NOT NULL,
  pengguna_id  BIGINT UNSIGNED NOT NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_koreksi (entitas, entitas_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
-- SEED
-- =============================================================================

-- SDKI (diagnosis keperawatan) — verifikasi ke buku SDKI PPNI.
INSERT IGNORE INTO askep_diagnosa (kode, nama, kategori) VALUES
 ('D.0001','Bersihan Jalan Napas Tidak Efektif','Fisiologis – Respirasi'),
 ('D.0003','Gangguan Pertukaran Gas','Fisiologis – Respirasi'),
 ('D.0005','Pola Napas Tidak Efektif','Fisiologis – Respirasi'),
 ('D.0008','Penurunan Curah Jantung','Fisiologis – Sirkulasi'),
 ('D.0009','Perfusi Perifer Tidak Efektif','Fisiologis – Sirkulasi'),
 ('D.0012','Risiko Perdarahan','Fisiologis – Sirkulasi'),
 ('D.0019','Defisit Nutrisi','Fisiologis – Nutrisi & Cairan'),
 ('D.0020','Diare','Fisiologis – Nutrisi & Cairan'),
 ('D.0022','Hipervolemia','Fisiologis – Nutrisi & Cairan'),
 ('D.0023','Hipovolemia','Fisiologis – Nutrisi & Cairan'),
 ('D.0027','Ketidakstabilan Kadar Glukosa Darah','Fisiologis – Nutrisi & Cairan'),
 ('D.0032','Risiko Defisit Nutrisi','Fisiologis – Nutrisi & Cairan'),
 ('D.0034','Risiko Hipovolemia','Fisiologis – Nutrisi & Cairan'),
 ('D.0040','Gangguan Eliminasi Urin','Fisiologis – Eliminasi'),
 ('D.0049','Konstipasi','Fisiologis – Eliminasi'),
 ('D.0054','Gangguan Mobilitas Fisik','Fisiologis – Aktivitas & Istirahat'),
 ('D.0055','Gangguan Pola Tidur','Fisiologis – Aktivitas & Istirahat'),
 ('D.0056','Intoleransi Aktivitas','Fisiologis – Aktivitas & Istirahat'),
 ('D.0077','Nyeri Akut','Psikologis – Nyeri & Kenyamanan'),
 ('D.0078','Nyeri Kronis','Psikologis – Nyeri & Kenyamanan'),
 ('D.0080','Ansietas','Psikologis – Integritas Ego'),
 ('D.0109','Defisit Perawatan Diri','Perilaku – Kebersihan Diri'),
 ('D.0111','Defisit Pengetahuan','Perilaku – Penyuluhan & Pembelajaran'),
 ('D.0129','Gangguan Integritas Kulit/Jaringan','Lingkungan – Keamanan & Proteksi'),
 ('D.0130','Hipertermia','Lingkungan – Keamanan & Proteksi'),
 ('D.0136','Risiko Cedera','Lingkungan – Keamanan & Proteksi'),
 ('D.0139','Risiko Gangguan Integritas Kulit/Jaringan','Lingkungan – Keamanan & Proteksi'),
 ('D.0142','Risiko Infeksi','Lingkungan – Keamanan & Proteksi'),
 ('D.0143','Risiko Jatuh','Lingkungan – Keamanan & Proteksi'),
 ('D.0066','Penurunan Kapasitas Adaptif Intrakranial','Fisiologis – Neurosensori');

-- SLKI (luaran) — kriteria hasil dinilai skala 1 (memburuk/menurun) s.d. 5 (membaik/meningkat).
INSERT IGNORE INTO askep_luaran (kode, nama, kriteria) VALUES
 ('L.01001','Bersihan Jalan Napas', JSON_ARRAY('Batuk efektif','Produksi sputum','Mengi','Dispnea','Frekuensi napas')),
 ('L.01003','Pertukaran Gas', JSON_ARRAY('Dispnea','PCO2','PO2','Takikardia','pH arteri')),
 ('L.01004','Pola Napas', JSON_ARRAY('Dispnea','Penggunaan otot bantu napas','Frekuensi napas','Kedalaman napas')),
 ('L.02008','Curah Jantung', JSON_ARRAY('Kekuatan nadi perifer','Lelah','Edema','Dispnea','Tekanan darah')),
 ('L.02011','Perfusi Perifer', JSON_ARRAY('Denyut nadi perifer','Warna kulit pucat','Pengisian kapiler','Akral')),
 ('L.02017','Tingkat Perdarahan', JSON_ARRAY('Hemoglobin','Hematokrit','Tekanan darah','Perdarahan')),
 ('L.03030','Status Nutrisi', JSON_ARRAY('Porsi makan dihabiskan','Berat badan','IMT','Nafsu makan')),
 ('L.04033','Eliminasi Fekal', JSON_ARRAY('Konsistensi feses','Frekuensi defekasi','Nyeri abdomen','Kram abdomen')),
 ('L.03020','Keseimbangan Cairan', JSON_ARRAY('Asupan cairan','Haluaran urin','Edema','Tekanan darah','Berat badan')),
 ('L.03028','Status Cairan', JSON_ARRAY('Kekuatan nadi','Turgor kulit','Output urin','Frekuensi nadi','Tekanan darah')),
 ('L.03022','Kestabilan Kadar Glukosa Darah', JSON_ARRAY('Kadar glukosa darah','Lelah/lesu','Pusing','Rasa haus')),
 ('L.04034','Eliminasi Urin', JSON_ARRAY('Sensasi berkemih','Distensi kandung kemih','Frekuensi BAK','Disuria')),
 ('L.05042','Mobilitas Fisik', JSON_ARRAY('Pergerakan ekstremitas','Kekuatan otot','Rentang gerak (ROM)','Kecemasan saat bergerak')),
 ('L.05045','Pola Tidur', JSON_ARRAY('Keluhan sulit tidur','Keluhan sering terjaga','Keluhan istirahat tidak cukup')),
 ('L.05047','Toleransi Aktivitas', JSON_ARRAY('Frekuensi nadi','Saturasi oksigen','Keluhan lelah','Dispnea saat aktivitas')),
 ('L.08066','Tingkat Nyeri', JSON_ARRAY('Keluhan nyeri','Meringis','Sikap protektif','Gelisah','Frekuensi nadi')),
 ('L.09093','Tingkat Ansietas', JSON_ARRAY('Verbalisasi khawatir','Perilaku gelisah','Perilaku tegang','Konsentrasi')),
 ('L.11103','Perawatan Diri', JSON_ARRAY('Kemampuan mandi','Kemampuan mengenakan pakaian','Kemampuan makan','Kemampuan ke toilet')),
 ('L.12111','Tingkat Pengetahuan', JSON_ARRAY('Perilaku sesuai anjuran','Verbalisasi minat belajar','Kemampuan menjelaskan pengetahuan','Pertanyaan tentang masalah')),
 ('L.14125','Integritas Kulit dan Jaringan', JSON_ARRAY('Kerusakan jaringan','Kerusakan lapisan kulit','Nyeri','Kemerahan')),
 ('L.14134','Termoregulasi', JSON_ARRAY('Menggigil','Kulit merah','Suhu tubuh','Suhu kulit')),
 ('L.14136','Tingkat Cedera', JSON_ARRAY('Kejadian cedera','Luka/lecet','Gangguan mobilitas')),
 ('L.14137','Tingkat Infeksi', JSON_ARRAY('Demam','Kemerahan','Nyeri','Bengkak','Kadar sel darah putih')),
 ('L.14138','Tingkat Jatuh', JSON_ARRAY('Jatuh dari tempat tidur','Jatuh saat berdiri','Jatuh saat berjalan','Jatuh saat di kamar mandi')),
 ('L.06053','Kapasitas Adaptif Intrakranial', JSON_ARRAY('Tingkat kesadaran','Sakit kepala','Muntah','Tekanan darah','Pola napas'));

-- SIKI (intervensi).
INSERT IGNORE INTO askep_intervensi (kode, nama, tindakan) VALUES
 ('I.01011','Manajemen Jalan Napas', JSON_OBJECT('observasi', JSON_ARRAY('Monitor pola napas','Monitor bunyi napas tambahan','Monitor sputum'), 'terapeutik', JSON_ARRAY('Posisikan semi-Fowler/Fowler','Lakukan fisioterapi dada bila perlu','Lakukan penghisapan lendir < 15 detik','Berikan oksigen bila perlu'), 'edukasi', JSON_ARRAY('Anjurkan asupan cairan 2000 ml/hari bila tidak kontraindikasi','Ajarkan teknik batuk efektif'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian bronkodilator/ekspektoran/mukolitik'))),
 ('I.01014','Pemantauan Respirasi', JSON_OBJECT('observasi', JSON_ARRAY('Monitor frekuensi, irama, kedalaman napas','Monitor saturasi oksigen','Monitor nilai AGD'), 'terapeutik', JSON_ARRAY('Dokumentasikan hasil pemantauan'), 'edukasi', JSON_ARRAY('Jelaskan tujuan dan prosedur pemantauan'), 'kolaborasi', JSON_ARRAY())),
 ('I.01026','Terapi Oksigen', JSON_OBJECT('observasi', JSON_ARRAY('Monitor kecepatan aliran oksigen','Monitor efektivitas terapi oksigen'), 'terapeutik', JSON_ARRAY('Pertahankan kepatenan jalan napas','Siapkan dan atur peralatan oksigen'), 'edukasi', JSON_ARRAY('Ajarkan keluarga cara menggunakan oksigen di rumah'), 'kolaborasi', JSON_ARRAY('Kolaborasi penentuan dosis oksigen'))),
 ('I.02075','Perawatan Jantung', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi tanda/gejala penurunan curah jantung','Monitor tekanan darah','Monitor intake-output cairan','Monitor EKG 12 sadapan'), 'terapeutik', JSON_ARRAY('Posisikan semi-Fowler','Berikan diet jantung sesuai','Berikan oksigen'), 'edukasi', JSON_ARRAY('Anjurkan aktivitas fisik bertahap'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian antiaritmia bila perlu'))),
 ('I.02079','Perawatan Sirkulasi', JSON_OBJECT('observasi', JSON_ARRAY('Periksa sirkulasi perifer (nadi, edema, CRT, warna, suhu)'), 'terapeutik', JSON_ARRAY('Hindari pemasangan infus/pengukuran TD di area keterbatasan perfusi','Lakukan pencegahan infeksi'), 'edukasi', JSON_ARRAY('Anjurkan berhenti merokok','Anjurkan olahraga rutin'), 'kolaborasi', JSON_ARRAY())),
 ('I.02067','Pencegahan Perdarahan', JSON_OBJECT('observasi', JSON_ARRAY('Monitor tanda dan gejala perdarahan','Monitor nilai Hb/Ht sebelum dan sesudah kehilangan darah','Monitor koagulasi'), 'terapeutik', JSON_ARRAY('Pertahankan bed rest selama perdarahan','Batasi tindakan invasif'), 'edukasi', JSON_ARRAY('Jelaskan tanda dan gejala perdarahan','Anjurkan segera melapor bila terjadi perdarahan'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian obat pengontrol perdarahan / transfusi bila perlu'))),
 ('I.03119','Manajemen Nutrisi', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi status nutrisi','Identifikasi alergi dan intoleransi makanan','Monitor asupan makanan','Monitor berat badan'), 'terapeutik', JSON_ARRAY('Sajikan makanan menarik dan suhu sesuai','Berikan makanan tinggi kalori dan protein'), 'edukasi', JSON_ARRAY('Ajarkan diet yang diprogramkan'), 'kolaborasi', JSON_ARRAY('Kolaborasi dengan ahli gizi untuk menentukan kalori & nutrien'))),
 ('I.03101','Manajemen Diare', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi penyebab diare','Monitor warna, volume, frekuensi, konsistensi tinja','Monitor tanda hipovolemia'), 'terapeutik', JSON_ARRAY('Berikan asupan cairan oral (oralit)','Pasang jalur intravena bila perlu'), 'edukasi', JSON_ARRAY('Anjurkan makan porsi kecil dan sering','Anjurkan menghindari makanan pembentuk gas, pedas, mengandung laktosa'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian obat antimotilitas/antispasmodik bila perlu'))),
 ('I.03114','Manajemen Hipervolemia', JSON_OBJECT('observasi', JSON_ARRAY('Periksa tanda dan gejala hipervolemia','Monitor intake dan output cairan','Monitor berat badan harian'), 'terapeutik', JSON_ARRAY('Batasi asupan cairan dan garam','Tinggikan kepala tempat tidur 30–40°'), 'edukasi', JSON_ARRAY('Ajarkan cara membatasi cairan'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian diuretik'))),
 ('I.03116','Manajemen Hipovolemia', JSON_OBJECT('observasi', JSON_ARRAY('Periksa tanda dan gejala hipovolemia','Monitor intake dan output cairan'), 'terapeutik', JSON_ARRAY('Hitung kebutuhan cairan','Berikan posisi modified Trendelenburg','Berikan asupan cairan oral'), 'edukasi', JSON_ARRAY('Anjurkan memperbanyak asupan cairan oral'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian cairan IV isotonis'))),
 ('I.03115','Manajemen Hiperglikemia', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi kemungkinan penyebab hiperglikemia','Monitor kadar glukosa darah','Monitor tanda dan gejala hiperglikemia'), 'terapeutik', JSON_ARRAY('Berikan asupan cairan oral','Konsultasi dengan medis jika gejala menetap'), 'edukasi', JSON_ARRAY('Anjurkan monitor kadar glukosa darah mandiri','Ajarkan pengelolaan diabetes'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian insulin bila perlu'))),
 ('I.04152','Manajemen Eliminasi Urin', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi tanda dan gejala retensi atau inkontinensia urin','Monitor eliminasi urin'), 'terapeutik', JSON_ARRAY('Catat waktu-waktu dan haluaran berkemih','Batasi asupan cairan bila perlu'), 'edukasi', JSON_ARRAY('Ajarkan tanda dan gejala infeksi saluran kemih','Anjurkan minum yang cukup bila tidak kontraindikasi'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian obat supositoria uretra bila perlu'))),
 ('I.04155','Manajemen Konstipasi', JSON_OBJECT('observasi', JSON_ARRAY('Periksa tanda dan gejala konstipasi','Periksa pergerakan usus, karakteristik feses'), 'terapeutik', JSON_ARRAY('Anjurkan diet tinggi serat','Lakukan masase abdomen bila perlu'), 'edukasi', JSON_ARRAY('Anjurkan peningkatan asupan cairan'), 'kolaborasi', JSON_ARRAY('Kolaborasi penggunaan obat pencahar bila perlu'))),
 ('I.05173','Dukungan Mobilisasi', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi adanya nyeri atau keluhan fisik lainnya','Identifikasi toleransi fisik melakukan pergerakan'), 'terapeutik', JSON_ARRAY('Fasilitasi aktivitas mobilisasi dengan alat bantu','Libatkan keluarga untuk membantu pergerakan'), 'edukasi', JSON_ARRAY('Anjurkan mobilisasi dini','Ajarkan mobilisasi sederhana'), 'kolaborasi', JSON_ARRAY())),
 ('I.05174','Dukungan Tidur', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi pola aktivitas dan tidur','Identifikasi faktor pengganggu tidur'), 'terapeutik', JSON_ARRAY('Modifikasi lingkungan (cahaya, kebisingan)','Tetapkan jadwal tidur rutin'), 'edukasi', JSON_ARRAY('Anjurkan menepati kebiasaan waktu tidur'), 'kolaborasi', JSON_ARRAY())),
 ('I.05178','Manajemen Energi', JSON_OBJECT('observasi', JSON_ARRAY('Monitor kelelahan fisik dan emosional','Monitor pola dan jam tidur'), 'terapeutik', JSON_ARRAY('Sediakan lingkungan nyaman dan rendah stimulus','Lakukan latihan rentang gerak pasif/aktif'), 'edukasi', JSON_ARRAY('Anjurkan tirah baring','Anjurkan melakukan aktivitas secara bertahap'), 'kolaborasi', JSON_ARRAY('Kolaborasi dengan ahli gizi tentang cara meningkatkan asupan makanan'))),
 ('I.08238','Manajemen Nyeri', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi lokasi, karakteristik, durasi, frekuensi, kualitas, intensitas nyeri','Identifikasi skala nyeri','Identifikasi respons nyeri non-verbal'), 'terapeutik', JSON_ARRAY('Berikan teknik nonfarmakologis (relaksasi napas dalam, kompres)','Kontrol lingkungan yang memperberat nyeri','Fasilitasi istirahat dan tidur'), 'edukasi', JSON_ARRAY('Jelaskan penyebab, periode, dan pemicu nyeri','Ajarkan teknik nonfarmakologis'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian analgetik bila perlu'))),
 ('I.09314','Reduksi Ansietas', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi saat tingkat ansietas berubah','Monitor tanda-tanda ansietas'), 'terapeutik', JSON_ARRAY('Ciptakan suasana terapeutik untuk menumbuhkan kepercayaan','Dengarkan dengan penuh perhatian'), 'edukasi', JSON_ARRAY('Jelaskan prosedur termasuk sensasi yang mungkin dialami','Latih teknik relaksasi'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian obat antiansietas bila perlu'))),
 ('I.11348','Dukungan Perawatan Diri', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi kebiasaan aktivitas perawatan diri','Monitor tingkat kemandirian'), 'terapeutik', JSON_ARRAY('Sediakan lingkungan terapeutik','Dampingi dalam melakukan perawatan diri sampai mandiri'), 'edukasi', JSON_ARRAY('Anjurkan melakukan perawatan diri secara konsisten sesuai kemampuan'), 'kolaborasi', JSON_ARRAY())),
 ('I.12383','Edukasi Kesehatan', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi kesiapan dan kemampuan menerima informasi'), 'terapeutik', JSON_ARRAY('Sediakan materi dan media pendidikan kesehatan','Berikan kesempatan untuk bertanya'), 'edukasi', JSON_ARRAY('Jelaskan faktor risiko yang dapat mempengaruhi kesehatan','Ajarkan perilaku hidup bersih dan sehat'), 'kolaborasi', JSON_ARRAY())),
 ('I.11353','Perawatan Integritas Kulit', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi penyebab gangguan integritas kulit'), 'terapeutik', JSON_ARRAY('Ubah posisi tiap 2 jam jika tirah baring','Gunakan produk berbahan ringan/alami pada kulit sensitif'), 'edukasi', JSON_ARRAY('Anjurkan menggunakan pelembab','Anjurkan minum air yang cukup'), 'kolaborasi', JSON_ARRAY())),
 ('I.15506','Manajemen Hipertermia', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi penyebab hipertermia','Monitor suhu tubuh','Monitor haluaran urin'), 'terapeutik', JSON_ARRAY('Sediakan lingkungan yang dingin','Longgarkan atau lepaskan pakaian','Berikan cairan oral','Lakukan pendinginan eksternal (kompres)'), 'edukasi', JSON_ARRAY('Anjurkan tirah baring'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian cairan dan elektrolit intravena bila perlu'))),
 ('I.14513','Manajemen Keselamatan Lingkungan', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi kebutuhan keselamatan','Monitor perubahan status keselamatan lingkungan'), 'terapeutik', JSON_ARRAY('Hilangkan bahaya keselamatan lingkungan','Sediakan alat bantu keamanan lingkungan (pegangan tangan)'), 'edukasi', JSON_ARRAY('Ajarkan individu, keluarga, kelompok risiko tinggi bahaya lingkungan'), 'kolaborasi', JSON_ARRAY())),
 ('I.14539','Pencegahan Infeksi', JSON_OBJECT('observasi', JSON_ARRAY('Monitor tanda dan gejala infeksi lokal dan sistemik'), 'terapeutik', JSON_ARRAY('Batasi jumlah pengunjung','Cuci tangan sebelum dan sesudah kontak dengan pasien','Pertahankan teknik aseptik pada pasien berisiko tinggi'), 'edukasi', JSON_ARRAY('Jelaskan tanda dan gejala infeksi','Ajarkan cara mencuci tangan dengan benar'), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian imunisasi bila perlu'))),
 ('I.14540','Pencegahan Jatuh', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi faktor risiko jatuh','Hitung risiko jatuh dengan skala (Morse/Humpty Dumpty)','Monitor kemampuan berpindah'), 'terapeutik', JSON_ARRAY('Pasang handrail tempat tidur','Atur tempat tidur pada posisi terendah','Pasang gelang/penanda risiko jatuh','Dekatkan bel pemanggil'), 'edukasi', JSON_ARRAY('Anjurkan memanggil perawat jika membutuhkan bantuan berpindah','Anjurkan menggunakan alas kaki tidak licin'), 'kolaborasi', JSON_ARRAY())),
 ('I.06194','Manajemen Peningkatan Tekanan Intrakranial', JSON_OBJECT('observasi', JSON_ARRAY('Identifikasi penyebab peningkatan TIK','Monitor tanda/gejala peningkatan TIK','Monitor MAP, status pernapasan, intake-output'), 'terapeutik', JSON_ARRAY('Berikan posisi semi-Fowler','Hindari manuver Valsava','Cegah terjadinya kejang'), 'edukasi', JSON_ARRAY(), 'kolaborasi', JSON_ARRAY('Kolaborasi pemberian sedasi/antikonvulsan/diuretik osmosis bila perlu')));

-- Pemetaan diagnosa → luaran & intervensi utama.
INSERT INTO askep_pemetaan (diagnosa_kode, luaran_kode, intervensi_kode) VALUES
 ('D.0001','L.01001','I.01011'), ('D.0001',NULL,'I.01014'),
 ('D.0003','L.01003','I.01014'), ('D.0003',NULL,'I.01026'),
 ('D.0005','L.01004','I.01011'), ('D.0005',NULL,'I.01014'),
 ('D.0008','L.02008','I.02075'),
 ('D.0009','L.02011','I.02079'),
 ('D.0012','L.02017','I.02067'),
 ('D.0019','L.03030','I.03119'),
 ('D.0020','L.04033','I.03101'),
 ('D.0022','L.03020','I.03114'),
 ('D.0023','L.03028','I.03116'),
 ('D.0027','L.03022','I.03115'),
 ('D.0032','L.03030','I.03119'),
 ('D.0034','L.03028','I.03116'),
 ('D.0040','L.04034','I.04152'),
 ('D.0049','L.04033','I.04155'),
 ('D.0054','L.05042','I.05173'),
 ('D.0055','L.05045','I.05174'),
 ('D.0056','L.05047','I.05178'),
 ('D.0077','L.08066','I.08238'),
 ('D.0078','L.08066','I.08238'),
 ('D.0080','L.09093','I.09314'),
 ('D.0109','L.11103','I.11348'),
 ('D.0111','L.12111','I.12383'),
 ('D.0129','L.14125','I.11353'),
 ('D.0130','L.14134','I.15506'),
 ('D.0136','L.14136','I.14513'),
 ('D.0139','L.14125','I.11353'),
 ('D.0142','L.14137','I.14539'),
 ('D.0143','L.14138','I.14540'),
 ('D.0066','L.06053','I.06194');

-- INTERAKSI OBAT (zat_a < zat_b secara alfabet). WAJIB ditinjau apoteker.
INSERT IGNORE INTO cdss_interaksi (zat_a, zat_b, level, keterangan, rekomendasi) VALUES
 ('ibuprofen','warfarin','MAYOR','Risiko perdarahan meningkat (efek antiplatelet NSAID + antikoagulan)','Hindari; gunakan parasetamol, pantau INR'),
 ('asam asetilsalisilat','warfarin','MAYOR','Risiko perdarahan meningkat','Hindari kecuali indikasi jelas; pantau ketat'),
 ('natrium diklofenak','warfarin','MAYOR','Risiko perdarahan meningkat','Hindari kombinasi'),
 ('meloksikam','warfarin','MAYOR','Risiko perdarahan meningkat','Hindari kombinasi'),
 ('ketorolak','warfarin','KONTRAINDIKASI','Risiko perdarahan berat','Jangan dikombinasikan'),
 ('metronidazol','warfarin','MAYOR','Metronidazol menghambat metabolisme warfarin → INR naik','Kurangi dosis warfarin, pantau INR'),
 ('flukonazol','warfarin','MAYOR','Hambatan CYP2C9 → INR naik','Pantau INR, sesuaikan dosis'),
 ('ciprofloxacin','warfarin','MODERAT','Dapat meningkatkan INR','Pantau INR'),
 ('kotrimoksazol','warfarin','MAYOR','Meningkatkan efek antikoagulan','Pantau INR ketat atau pilih antibiotik lain'),
 ('amiodaron','warfarin','MAYOR','Amiodaron meningkatkan INR bermakna','Turunkan dosis warfarin 30–50%, pantau INR'),
 ('rifampisin','warfarin','MAYOR','Induksi enzim → efek warfarin turun','Pantau INR, sesuaikan dosis'),
 ('klaritromisin','simvastatin','KONTRAINDIKASI','Hambatan CYP3A4 → risiko miopati/rabdomiolisis','Hentikan simvastatin selama terapi atau pilih azitromisin'),
 ('eritromisin','simvastatin','MAYOR','Risiko miopati/rabdomiolisis','Hindari kombinasi'),
 ('itrakonazol','simvastatin','KONTRAINDIKASI','Risiko rabdomiolisis','Jangan dikombinasikan'),
 ('gemfibrozil','simvastatin','KONTRAINDIKASI','Risiko miopati berat','Jangan dikombinasikan; pertimbangkan fenofibrat'),
 ('atorvastatin','klaritromisin','MAYOR','Kadar atorvastatin meningkat → miopati','Batasi atorvastatin ≤ 20 mg atau ganti antibiotik'),
 ('amlodipin','simvastatin','MODERAT','Kadar simvastatin meningkat','Batasi simvastatin ≤ 20 mg/hari'),
 ('diltiazem','simvastatin','MAYOR','Kadar simvastatin meningkat','Batasi simvastatin ≤ 10 mg/hari'),
 ('kaptopril','spironolakton','MAYOR','Risiko hiperkalemia','Pantau kalium & fungsi ginjal'),
 ('lisinopril','spironolakton','MAYOR','Risiko hiperkalemia','Pantau kalium & fungsi ginjal'),
 ('ramipril','spironolakton','MAYOR','Risiko hiperkalemia','Pantau kalium & fungsi ginjal'),
 ('kalium klorida','spironolakton','MAYOR','Risiko hiperkalemia berat','Hindari kecuali hipokalemia terbukti'),
 ('kalium klorida','kaptopril','MAYOR','Risiko hiperkalemia','Pantau kalium'),
 ('kaptopril','valsartan','MAYOR','Blokade ganda RAAS: hiperkalemia, hipotensi, gangguan ginjal','Hindari kombinasi ACEi + ARB'),
 ('candesartan','lisinopril','MAYOR','Blokade ganda RAAS','Hindari kombinasi ACEi + ARB'),
 ('clopidogrel','omeprazol','MODERAT','Omeprazol menurunkan aktivasi clopidogrel','Pilih pantoprazol'),
 ('clopidogrel','esomeprazol','MODERAT','Esomeprazol menurunkan aktivasi clopidogrel','Pilih pantoprazol'),
 ('ibuprofen','metotreksat','MAYOR','NSAID menurunkan klirens metotreksat → toksisitas','Hindari, terutama dosis tinggi MTX'),
 ('kotrimoksazol','metotreksat','MAYOR','Toksisitas sumsum tulang meningkat','Hindari kombinasi'),
 ('isosorbid dinitrat','sildenafil','KONTRAINDIKASI','Hipotensi berat','Jangan dikombinasikan'),
 ('nitrogliserin','sildenafil','KONTRAINDIKASI','Hipotensi berat','Jangan dikombinasikan'),
 ('fluoksetin','tramadol','MAYOR','Sindrom serotonin & penurunan ambang kejang','Hindari atau pantau ketat'),
 ('sertralin','tramadol','MAYOR','Sindrom serotonin','Hindari atau pantau ketat'),
 ('fluoksetin','selegilin','KONTRAINDIKASI','Sindrom serotonin (SSRI + MAOI)','Jangan dikombinasikan; jeda 5 minggu setelah fluoksetin'),
 ('linezolid','sertralin','MAYOR','Sindrom serotonin (linezolid bersifat MAOI)','Hindari kecuali tak ada alternatif'),
 ('amiodaron','digoksin','MAYOR','Kadar digoksin meningkat → toksisitas','Turunkan dosis digoksin 50%, pantau kadar'),
 ('digoksin','verapamil','MAYOR','Kadar digoksin meningkat & bradikardia','Turunkan dosis digoksin, pantau'),
 ('digoksin','furosemid','MODERAT','Hipokalemia akibat diuretik meningkatkan toksisitas digoksin','Pantau kalium'),
 ('ciprofloxacin','teofilin','MAYOR','Kadar teofilin meningkat → kejang/aritmia','Hindari atau turunkan dosis teofilin'),
 ('aluminium hidroksida','ciprofloxacin','MODERAT','Absorpsi ciprofloxacin turun drastis','Beri jarak ≥ 2 jam sebelum / 6 jam sesudah antasida'),
 ('amiodaron','levofloksasin','MAYOR','Perpanjangan interval QT','Hindari; bila perlu pantau EKG'),
 ('amiodaron','azitromisin','MAYOR','Perpanjangan interval QT','Pantau EKG'),
 ('amiodaron','ondansetron','MODERAT','Perpanjangan interval QT','Pantau EKG & elektrolit'),
 ('haloperidol','ondansetron','MODERAT','Perpanjangan interval QT','Pantau EKG'),
 ('allopurinol','azatioprin','MAYOR','Toksisitas sumsum tulang (hambatan metabolisme azatioprin)','Kurangi dosis azatioprin 25–33% atau hindari'),
 ('allopurinol','merkaptopurin','MAYOR','Toksisitas sumsum tulang','Kurangi dosis merkaptopurin'),
 ('eritromisin','karbamazepin','MAYOR','Kadar karbamazepin meningkat → toksisitas','Hindari atau pantau kadar'),
 ('fenitoin','flukonazol','MAYOR','Kadar fenitoin meningkat','Pantau kadar fenitoin'),
 ('flukonazol','glibenklamid','MODERAT','Risiko hipoglikemia','Pantau gula darah'),
 ('insulin','propranolol','MODERAT','Beta-blocker menutupi gejala hipoglikemia','Pantau gula darah'),
 ('propranolol','verapamil','MAYOR','Bradikardia & blok AV','Hindari kombinasi IV; pantau'),
 ('klaritromisin','kolkisin','KONTRAINDIKASI','Toksisitas kolkisin (fatal) pada gangguan ginjal/hati','Jangan dikombinasikan'),
 ('asam asetilsalisilat','ibuprofen','MODERAT','Ibuprofen mengurangi efek kardioprotektif aspirin; perdarahan GI','Beri aspirin ≥ 30 menit sebelum ibuprofen'),
 ('ibuprofen','ketorolak','KONTRAINDIKASI','Duplikasi NSAID → perdarahan GI & gangguan ginjal','Jangan dikombinasikan'),
 ('enoksaparin','ketorolak','MAYOR','Risiko perdarahan','Hindari kombinasi'),
 ('asam asetilsalisilat','heparin','MODERAT','Risiko perdarahan','Pantau tanda perdarahan'),
 ('haloperidol','metoklopramid','MAYOR','Gejala ekstrapiramidal & sindrom neuroleptik','Hindari kombinasi'),
 ('ibuprofen','litium','MAYOR','Kadar litium meningkat → toksisitas','Pantau kadar litium'),
 ('hidroklorotiazid','litium','MAYOR','Kadar litium meningkat','Pantau kadar litium'),
 ('metformin','zat kontras iodin','MAYOR','Risiko asidosis laktat pada gangguan ginjal','Hentikan metformin saat & 48 jam pasca kontras bila eGFR rendah');

-- DOSIS MAKSIMUM (dewasa). WAJIB ditinjau apoteker & disesuaikan formularium RS.
INSERT IGNORE INTO cdss_dosis (zat, maks_sekali_mg, maks_harian_mg, anak_maks_mg_kg_hari, keterangan) VALUES
 ('paracetamol', 1000, 4000, 75, 'Dewasa maks 4 g/hari (2 g pada gangguan hati/alkoholisme)'),
 ('ibuprofen', 800, 3200, 40, NULL),
 ('asam mefenamat', 500, 1500, NULL, NULL),
 ('natrium diklofenak', 75, 150, NULL, NULL),
 ('ketorolak', 30, 120, NULL, 'Maks 5 hari; lansia maks 60 mg/hari'),
 ('meloksikam', 15, 15, NULL, NULL),
 ('tramadol', 100, 400, NULL, 'Lansia > 75 th maks 300 mg/hari'),
 ('amoxicillin', 1000, 4000, 90, NULL),
 ('ciprofloxacin', 750, 1500, NULL, NULL),
 ('levofloksasin', 750, 750, NULL, NULL),
 ('azitromisin', 500, 500, NULL, NULL),
 ('metformin', 1000, 2550, NULL, 'Sesuaikan dengan eGFR'),
 ('glibenklamid', 10, 20, NULL, NULL),
 ('amlodipin', 10, 10, NULL, NULL),
 ('kaptopril', 50, 150, NULL, NULL),
 ('simvastatin', 40, 40, NULL, 'Dosis 80 mg tidak dianjurkan (miopati)'),
 ('atorvastatin', 80, 80, NULL, NULL),
 ('omeprazol', 40, 80, NULL, NULL),
 ('cetirizine', 10, 10, NULL, NULL),
 ('loratadin', 10, 10, NULL, NULL),
 ('ondansetron', 8, 24, NULL, 'IV dosis tunggal maks 16 mg (risiko QT)'),
 ('metoklopramid', 10, 30, 0.5, 'Maks 5 hari (risiko ekstrapiramidal)'),
 ('furosemid', 80, 600, NULL, NULL),
 ('allopurinol', 300, 800, NULL, 'Sesuaikan dengan fungsi ginjal'),
 ('kolkisin', 1.2, 1.8, NULL, NULL);

-- Izin bawaan untuk peran sistem (tambahan modul klinis lanjut).
UPDATE peran SET izin = JSON_MERGE_PRESERVE(izin, JSON_ARRAY('konsul.minta','konsul.jawab','visite.kelola','emar.lihat','pathway.kelola')) WHERE kode = 'DOKTER';
UPDATE peran SET izin = JSON_MERGE_PRESERVE(izin, JSON_ARRAY('emar.lihat','emar.beri','bmhp.pakai','askep.tulis','konsul.minta')) WHERE kode = 'PERAWAT';
UPDATE peran SET izin = JSON_MERGE_PRESERVE(izin, JSON_ARRAY('emar.lihat','cdss.kelola')) WHERE kode = 'APOTEKER';
UPDATE peran SET izin = JSON_MERGE_PRESERVE(izin, JSON_ARRAY('rm.koreksi','visite.kelola')) WHERE kode = 'ADMIN';
UPDATE peran SET izin = JSON_MERGE_PRESERVE(izin, JSON_ARRAY('visite.kelola')) WHERE kode = 'KEPALA_UNIT';
