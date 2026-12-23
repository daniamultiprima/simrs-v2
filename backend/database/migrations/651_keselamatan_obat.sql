-- =============================================================================
-- 651 — KESELAMATAN OBAT (P1-10) + SERAH OBAT SETELAH LUNAS (P2-20)
--
--  1. LASA / NORUM + tall-man lettering (STARKES SKP 3; ISMP & FDA Name Differentiation Project)
--       barang.lasa, barang.nama_tallman, barang_lasa (pasangan mirip)
--  2. Formularium RS terpisah dari FORNAS (Permenkes 72/2016; KMK formularium nasional)
--       formularium_rs (status + restriksi spesialis/indikasi/ICD/jumlah/layanan)
--  3. PPRA (Permenkes 28/2021 Pedoman Penggunaan Antibiotik; WHO AWaRe 2023)
--       barang.aware, barang.atc_kode, DDD (WHO ATC/DDD Index — whocc.no / atcddd.fhi.no),
--       ppra_permintaan (persetujuan antibiotik Reserve [+Watch sesuai kebijakan]),
--       ppra_evaluasi (evaluasi kualitatif Gyssens)
--  4. farmasi_kebijakan — kebijakan RS (key/value) untuk aturan di atas
--  5. penjamin.serah_obat_syarat — obat RJ/IGD/pulang/bebas diserahkan setelah lunas (/deposit)
-- =============================================================================
SET NAMES utf8mb4;

ALTER TABLE barang
  ADD COLUMN lasa TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Look-Alike Sound-Alike (NORUM) — tampil bertanda di resep, eMAR, etiket' AFTER high_alert,
  ADD COLUMN nama_tallman VARCHAR(200) NULL COMMENT 'Nama tampilan tall-man lettering, mis. hidrOKSIzin / hidrALAzin' AFTER lasa,
  ADD COLUMN atc_kode VARCHAR(10) NULL COMMENT 'WHO ATC level 5, mis. J01CA04' AFTER nama_tallman,
  ADD COLUMN kelas_alergi VARCHAR(40) NULL COMMENT 'Kelas reaksi silang alergi; NULL = diturunkan dari ATC' AFTER atc_kode,
  ADD COLUMN aware ENUM('ACCESS','WATCH','RESERVE') NULL COMMENT 'Kategori AWaRe antibiotik (klasifikasi nasional Permenkes 28/2021)' AFTER kelas_alergi,
  ADD COLUMN ddd_nilai DECIMAL(10,4) NULL COMMENT 'DDD WHO untuk ATC + rute ini' AFTER aware,
  ADD COLUMN ddd_satuan ENUM('g','mg','mcg','MU','U','TU','mmol','ml','UD') NULL AFTER ddd_nilai,
  ADD COLUMN ddd_rute ENUM('O','P','R','Inhal','N','SL','TD','V') NULL COMMENT 'Rute DDD WHO (O oral, P parenteral, ...)' AFTER ddd_satuan,
  ADD COLUMN kandungan_ddd DECIMAL(12,4) NULL COMMENT 'Isi zat per 1 satuan barang dalam satuan DDD (mis. vial 1 g → 1); NULL = dari kekuatan' AFTER ddd_rute,
  ADD KEY idx_barang_aware (aware),
  ADD KEY idx_barang_atc (atc_kode);

CREATE TABLE IF NOT EXISTS barang_lasa (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  barang_a   BIGINT UNSIGNED NOT NULL COMMENT 'barang_a < barang_b',
  barang_b   BIGINT UNSIGNED NOT NULL,
  jenis      ENUM('NAMA_MIRIP','UCAPAN_MIRIP','KEMASAN_MIRIP') NOT NULL DEFAULT 'NAMA_MIRIP',
  catatan    VARCHAR(255) NULL,
  created_by BIGINT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_barang_lasa (barang_a, barang_b),
  KEY idx_barang_lasa_b (barang_b),
  CONSTRAINT fk_blasa_a FOREIGN KEY (barang_a) REFERENCES barang(id),
  CONSTRAINT fk_blasa_b FOREIGN KEY (barang_b) REFERENCES barang(id),
  CONSTRAINT chk_blasa_urut CHECK (barang_a < barang_b)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS formularium_rs (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  barang_id            BIGINT UNSIGNED NOT NULL,
  status               ENUM('FORMULARIUM','RESTRIKSI','NON_FORMULARIUM') NOT NULL DEFAULT 'FORMULARIUM',
  restriksi_spesialis  JSON NULL COMMENT 'Array teks spesialisasi berwenang (dicocokkan dengan nakes.spesialisasi)',
  restriksi_indikasi   VARCHAR(500) NULL COMMENT 'Indikasi yang disetujui KFT (dokter wajib menuliskan indikasi)',
  restriksi_icd        JSON NULL COMMENT 'Array awalan ICD-10 diagnosis kunjungan yang memenuhi indikasi, mis. ["A41","J18"]',
  maks_qty_resep       DECIMAL(10,2) NULL COMMENT 'Jumlah maksimal per resep',
  maks_hari            SMALLINT UNSIGNED NULL COMMENT 'Lama pemberian maksimal (informasi di telaah)',
  hanya_layanan        JSON NULL COMMENT 'Array RJ/IGD/RI; NULL = semua',
  catatan              VARCHAR(500) NULL,
  sk_nomor             VARCHAR(80) NULL COMMENT 'Nomor SK Direktur penetapan formularium',
  berlaku_mulai        DATE NULL,
  updated_by           BIGINT UNSIGNED NULL,
  created_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_formularium_barang (barang_id),
  KEY idx_formularium_status (status),
  CONSTRAINT fk_formularium_barang FOREIGN KEY (barang_id) REFERENCES barang(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ppra_permintaan (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_permintaan      VARCHAR(30)  NOT NULL UNIQUE,
  kunjungan_id       BIGINT UNSIGNED NOT NULL,
  pasien_id          BIGINT UNSIGNED NOT NULL,
  barang_id          BIGINT UNSIGNED NOT NULL,
  aware              ENUM('ACCESS','WATCH','RESERVE') NOT NULL COMMENT 'Snapshot kategori saat diminta',
  dokter_id          BIGINT UNSIGNED NULL COMMENT 'nakes peminta',
  diminta_oleh       BIGINT UNSIGNED NOT NULL COMMENT 'pengguna',
  diagnosis_infeksi  VARCHAR(255) NOT NULL,
  icd10_kode         VARCHAR(10)  NULL,
  jenis_terapi       ENUM('EMPIRIS','DEFINITIF','PROFILAKSIS') NOT NULL,
  kultur             ENUM('BELUM_DIAMBIL','SUDAH_DIAMBIL','ADA_HASIL') NOT NULL DEFAULT 'BELUM_DIAMBIL',
  hasil_kultur       VARCHAR(500) NULL COMMENT 'Organisme & kepekaan (mis. dari modul mikrobiologi)',
  dosis              VARCHAR(100) NOT NULL,
  rute               VARCHAR(30)  NULL,
  durasi_hari        SMALLINT UNSIGNED NOT NULL,
  alasan             VARCHAR(500) NOT NULL COMMENT 'Alasan klinis memilih antibiotik ini',
  darurat            TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Dosis pertama diberikan sebelum keputusan (kebijakan ppra_darurat_izinkan)',
  resep_id           BIGINT UNSIGNED NULL COMMENT 'Resep darurat yang menyertai',
  status             ENUM('MENUNGGU','DISETUJUI','DITOLAK','DIBATALKAN') NOT NULL DEFAULT 'MENUNGGU',
  diputuskan_oleh    BIGINT UNSIGNED NULL,
  diputuskan_at      DATETIME NULL,
  catatan_keputusan  VARCHAR(500) NULL,
  alternatif         VARCHAR(255) NULL COMMENT 'Rekomendasi antibiotik alternatif (bila ditolak)',
  berlaku_sampai     DATETIME NULL COMMENT 'Persetujuan berlaku sampai (diputuskan_at + durasi)',
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_ppra_kunjungan (kunjungan_id, barang_id, status),
  KEY idx_ppra_status (status, created_at),
  CONSTRAINT fk_ppra_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_ppra_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_ppra_barang    FOREIGN KEY (barang_id)    REFERENCES barang(id),
  CONSTRAINT fk_ppra_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Evaluasi kualitatif penggunaan antibiotik — alur Gyssens (Gyssens IC, 2005; Permenkes 28/2021).
CREATE TABLE IF NOT EXISTS ppra_evaluasi (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  barang_id      BIGINT UNSIGNED NOT NULL,
  permintaan_id  BIGINT UNSIGNED NULL,
  kategori       ENUM('0','I','IIA','IIB','IIC','IIIA','IIIB','IVA','IVB','IVC','IVD','V','VI') NOT NULL,
  catatan        VARCHAR(500) NULL,
  evaluator_id   BIGINT UNSIGNED NOT NULL COMMENT 'pengguna',
  tanggal        DATE NOT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ppra_eval_tanggal (tanggal),
  KEY idx_ppra_eval_kunjungan (kunjungan_id),
  CONSTRAINT fk_ppra_eval_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_ppra_eval_barang FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT fk_ppra_eval_permintaan FOREIGN KEY (permintaan_id) REFERENCES ppra_permintaan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS farmasi_kebijakan (
  kunci       VARCHAR(60) NOT NULL PRIMARY KEY,
  nilai       JSON NOT NULL,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO farmasi_kebijakan (kunci, nilai) VALUES
  ('ppra_watch_wajib_setuju', 'false'),
  ('ppra_darurat_izinkan', 'true'),
  ('formularium_ketat', 'false');

-- Item resep: indikasi (restriksi formularium) & persetujuan PPRA terkait.
ALTER TABLE resep_item
  ADD COLUMN indikasi VARCHAR(255) NULL COMMENT 'Indikasi ditulis dokter (obat restriksi formularium)' AFTER catatan,
  ADD COLUMN ppra_permintaan_id BIGINT UNSIGNED NULL COMMENT 'Persetujuan PPRA (antibiotik Reserve/Watch)' AFTER indikasi;

-- P2-20: obat diserahkan setelah tagihan lunas (atau tertutup deposit) per penjamin.
ALTER TABLE penjamin
  ADD COLUMN serah_obat_syarat ENUM('BEBAS','LUNAS','LUNAS_ATAU_DEPOSIT') NOT NULL DEFAULT 'BEBAS'
    COMMENT 'Syarat penyerahan obat RJ/IGD/pulang/bebas: BEBAS = langsung; LUNAS = setelah tagihan lunas' AFTER no_kontrak;
ALTER TABLE resep
  ADD COLUMN tagih_dimuka TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = item obat sudah ditagihkan saat DISIAPKAN (aturan serah setelah lunas)';

-- Atribut keselamatan contoh obat seed (data riil diisi apoteker/KFT). Amoksisilin: ATC J01CA04,
-- DDD oral 1,5 g (WHO ATC/DDD Index 2025), AWaRe ACCESS.
UPDATE barang SET atc_kode = 'J01CA04', aware = 'ACCESS', ddd_nilai = 1.5, ddd_satuan = 'g', ddd_rute = 'O', kelas_alergi = 'PENISILIN' WHERE kode = 'OB002' AND atc_kode IS NULL;
UPDATE barang SET atc_kode = 'N02BE01' WHERE kode = 'OB001' AND atc_kode IS NULL;
UPDATE barang SET atc_kode = 'A02BC01' WHERE kode = 'OB003' AND atc_kode IS NULL;
UPDATE barang SET atc_kode = 'C08CA01' WHERE kode = 'OB004' AND atc_kode IS NULL;
UPDATE barang SET atc_kode = 'A10BA02' WHERE kode = 'OB005' AND atc_kode IS NULL;
UPDATE barang SET atc_kode = 'R06AE07' WHERE kode = 'OB006' AND atc_kode IS NULL;
UPDATE barang SET atc_kode = 'A04AA01' WHERE kode = 'OB008' AND atc_kode IS NULL;
