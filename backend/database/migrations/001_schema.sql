-- =============================================================================
--  SIMRS v2 — SKEMA DATABASE UTAMA
-- =============================================================================
--  Prinsip desain:
--   1. Satu tabel `kunjungan` untuk semua jenis pelayanan (RJ / IGD / RI).
--      Menggantikan registrasi_pasien, rawat_inap, dan seluruh tabel duplikat
--      *_rawat_jalan / *_rawat_inap / *_rawat_darurat di v1.
--      Mengikuti konsep "Encounter" SATUSEHAT (FHIR R4).
--   2. Setiap kolom bertipe tepat (DATE, DECIMAL, ENUM, JSON) — bukan TEXT semua.
--   3. Relasi dijaga dengan FOREIGN KEY agar tidak ada data yatim.
--   4. Penomoran (No. RM, No. Registrasi, dll) memakai tabel `nomor_urut` yang
--      dikunci di dalam transaksi → tidak mungkin ada nomor ganda.
--   5. Soft delete (`deleted_at`) untuk data klinis/master: data rekam medis
--      wajib disimpan (PMK 24/2022), jadi tidak dihapus permanen.
--   6. Semua tabel utf8mb4 agar nama dengan karakter khusus aman.
--
--  Jalankan:  npm run db:migrate   (lihat backend/scripts/migrate.js)
-- =============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- -----------------------------------------------------------------------------
-- 1. SISTEM: pengaturan, pengguna, peran, audit
-- -----------------------------------------------------------------------------

-- Pengaturan aplikasi berbentuk key-value JSON.
-- Contoh key: 'branding' (logo, warna), 'rumah_sakit' (profil), 'dokumen' (kop surat).
-- Inilah yang membuat tampilan dinamis per rumah sakit penyewa.
CREATE TABLE IF NOT EXISTS pengaturan (
  kunci        VARCHAR(64)  NOT NULL PRIMARY KEY,
  nilai        JSON         NOT NULL,
  is_publik    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = boleh dibaca tanpa login (mis. logo di halaman login)',
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  updated_by   BIGINT UNSIGNED NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS peran (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(40)  NOT NULL UNIQUE,
  nama         VARCHAR(100) NOT NULL,
  deskripsi    VARCHAR(255) NULL,
  izin         JSON         NOT NULL COMMENT 'Daftar kode izin, mis. ["pasien.lihat","pasien.ubah"]. "*" = semua',
  is_sistem    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Peran bawaan, tidak boleh dihapus',
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pengguna (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username         VARCHAR(50)  NOT NULL UNIQUE,
  nama             VARCHAR(150) NOT NULL,
  email            VARCHAR(150) NULL,
  no_hp            VARCHAR(20)  NULL,
  password_hash    VARCHAR(255) NOT NULL COMMENT 'bcrypt. Hash MD5 lama (v1) diawali "md5:" dan otomatis di-upgrade saat login',
  peran_id         BIGINT UNSIGNED NOT NULL,
  nakes_id         BIGINT UNSIGNED NULL COMMENT 'Jika pengguna adalah dokter/perawat → tautan ke tabel nakes',
  unit_ids         JSON         NULL COMMENT 'Unit yang boleh diakses (null = semua)',
  aktif            TINYINT(1)   NOT NULL DEFAULT 1,
  gagal_login      INT          NOT NULL DEFAULT 0,
  terkunci_sampai  DATETIME     NULL,
  login_terakhir   DATETIME     NULL,
  token_versi      INT          NOT NULL DEFAULT 0 COMMENT 'Naikkan untuk memaksa logout semua sesi',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at       DATETIME     NULL,
  CONSTRAINT fk_pengguna_peran FOREIGN KEY (peran_id) REFERENCES peran(id),
  CONSTRAINT fk_pengguna_nakes FOREIGN KEY (nakes_id) REFERENCES nakes(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Refresh token disimpan dalam bentuk hash (SHA-256) → kalau DB bocor, token tidak bisa dipakai.
CREATE TABLE IF NOT EXISTS sesi (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengguna_id  BIGINT UNSIGNED NOT NULL,
  token_hash   CHAR(64)     NOT NULL UNIQUE,
  user_agent   VARCHAR(255) NULL,
  ip           VARCHAR(45)  NULL,
  expired_at   DATETIME     NOT NULL,
  revoked_at   DATETIME     NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_sesi_pengguna (pengguna_id),
  CONSTRAINT fk_sesi_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jejak audit: siapa mengubah apa & kapan (wajib untuk rekam medis elektronik).
CREATE TABLE IF NOT EXISTS audit_log (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pengguna_id  BIGINT UNSIGNED NULL,
  aksi         VARCHAR(20)  NOT NULL COMMENT 'CREATE | UPDATE | DELETE | LOGIN | LOGIN_GAGAL | PRINT | ...',
  entitas      VARCHAR(60)  NOT NULL,
  entitas_id   VARCHAR(64)  NULL,
  data         JSON         NULL COMMENT 'Ringkasan perubahan (tanpa password/token)',
  ip           VARCHAR(45)  NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_audit_entitas (entitas, entitas_id),
  KEY idx_audit_waktu (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Penomoran berurutan & aman dari race-condition (dikunci dengan SELECT ... FOR UPDATE).
-- kunci contoh: 'RM', 'REG-RJ-20261103', 'ANTREAN-POLI-12-20261103', 'RESEP-20261103'
CREATE TABLE IF NOT EXISTS nomor_urut (
  kunci        VARCHAR(80)  NOT NULL PRIMARY KEY,
  nilai        BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- File unggahan (lampiran hasil, KTP, gambar radiologi, dll) — satu tabel untuk semua.
CREATE TABLE IF NOT EXISTS lampiran (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  entitas      VARCHAR(60)  NOT NULL COMMENT 'mis. pasien, hasil_radiologi, order_penunjang',
  entitas_id   BIGINT UNSIGNED NOT NULL,
  nama_asli    VARCHAR(255) NOT NULL,
  path         VARCHAR(255) NOT NULL COMMENT 'Path relatif di folder uploads (nama acak, bukan nama asli)',
  mime         VARCHAR(100) NOT NULL,
  ukuran       INT UNSIGNED NOT NULL,
  keterangan   VARCHAR(255) NULL,
  created_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at   DATETIME     NULL,
  KEY idx_lampiran_entitas (entitas, entitas_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 2. REFERENSI UMUM
-- -----------------------------------------------------------------------------

-- Satu tabel untuk semua referensi sederhana (agama, pendidikan, pekerjaan,
-- status kawin, hubungan keluarga, cara masuk, cara pulang, suku, dst).
-- Menggantikan belasan tabel kecil di v1 (agama, pendidikan, gelar, ...).
CREATE TABLE IF NOT EXISTS referensi (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kategori     VARCHAR(40)  NOT NULL COMMENT 'mis. AGAMA, PENDIDIKAN, PEKERJAAN, STATUS_KAWIN, HUBUNGAN, CARA_MASUK, CARA_PULANG',
  kode         VARCHAR(40)  NOT NULL,
  nama         VARCHAR(150) NOT NULL,
  urutan       INT          NOT NULL DEFAULT 0,
  meta         JSON         NULL,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  UNIQUE KEY uq_referensi (kategori, kode),
  KEY idx_referensi_kategori (kategori, aktif, urutan)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Wilayah administrasi Kemendagri dalam satu tabel bertingkat.
-- level: 1=provinsi, 2=kab/kota, 3=kecamatan, 4=kelurahan/desa
CREATE TABLE IF NOT EXISTS wilayah (
  kode         VARCHAR(13)  NOT NULL PRIMARY KEY,
  nama         VARCHAR(120) NOT NULL,
  level        TINYINT      NOT NULL,
  induk_kode   VARCHAR(13)  NULL,
  KEY idx_wilayah_induk (induk_kode),
  KEY idx_wilayah_nama (nama)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS icd10 (
  kode         VARCHAR(10)  NOT NULL PRIMARY KEY,
  nama         VARCHAR(255) NOT NULL,
  nama_en      VARCHAR(255) NULL,
  bab          VARCHAR(10)  NULL,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  FULLTEXT KEY ft_icd10_nama (nama, nama_en)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS icd9cm (
  kode         VARCHAR(10)  NOT NULL PRIMARY KEY,
  nama         VARCHAR(255) NOT NULL,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  FULLTEXT KEY ft_icd9_nama (nama)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 3. STRUKTUR LAYANAN RUMAH SAKIT
-- -----------------------------------------------------------------------------

-- Unit layanan: poliklinik, IGD, ruang rawat inap, laboratorium, radiologi,
-- depo farmasi, kasir, dsb. Menggantikan poliklinik/ruangan/lokasi_rs di v1.
CREATE TABLE IF NOT EXISTS unit (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(20)  NOT NULL UNIQUE,
  nama         VARCHAR(120) NOT NULL,
  jenis        ENUM('POLI','IGD','RAWAT_INAP','ICU','OK','LAB','RADIOLOGI','FARMASI','GIZI','KASIR','ADMISI','LAINNYA') NOT NULL,
  kode_bpjs    VARCHAR(10)  NULL COMMENT 'Kode poli BPJS (untuk SEP & antrean online)',
  prefix_antrean VARCHAR(3) NULL COMMENT 'Huruf awal nomor antrean, mis. "A"',
  lokasi       VARCHAR(120) NULL,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at   DATETIME     NULL,
  KEY idx_unit_jenis (jenis, aktif)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tenaga kesehatan (dokter, perawat, bidan, apoteker, analis, dll).
CREATE TABLE IF NOT EXISTS nakes (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode            VARCHAR(20)  NOT NULL UNIQUE,
  nik             CHAR(16)     NULL,
  nama            VARCHAR(150) NOT NULL COMMENT 'Nama tanpa gelar',
  gelar_depan     VARCHAR(30)  NULL,
  gelar_belakang  VARCHAR(60)  NULL,
  jenis_kelamin   ENUM('L','P') NULL,
  profesi         ENUM('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI','PERAWAT','BIDAN','APOTEKER','TTK','ANALIS','RADIOGRAFER','NUTRISIONIS','FISIOTERAPIS','LAINNYA') NOT NULL,
  spesialisasi    VARCHAR(100) NULL,
  no_str          VARCHAR(50)  NULL,
  no_sip          VARCHAR(50)  NULL,
  sip_berlaku     DATE         NULL,
  kode_bpjs       VARCHAR(20)  NULL COMMENT 'Kode DPJP BPJS',
  ihs_id          VARCHAR(30)  NULL COMMENT 'ID Practitioner SATUSEHAT',
  no_hp           VARCHAR(20)  NULL,
  ttd_path        VARCHAR(255) NULL COMMENT 'Gambar tanda tangan untuk dokumen cetak',
  aktif           TINYINT(1)   NOT NULL DEFAULT 1,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at      DATETIME     NULL,
  KEY idx_nakes_profesi (profesi, aktif),
  KEY idx_nakes_nama (nama)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jadwal praktik dokter per poli. hari: 1=Senin ... 7=Minggu (ISO-8601).
CREATE TABLE IF NOT EXISTS jadwal_dokter (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nakes_id     BIGINT UNSIGNED NOT NULL,
  unit_id      BIGINT UNSIGNED NOT NULL,
  hari         TINYINT      NOT NULL,
  jam_mulai    TIME         NOT NULL,
  jam_selesai  TIME         NOT NULL,
  kuota        INT          NOT NULL DEFAULT 30,
  kuota_jkn    INT          NOT NULL DEFAULT 20 COMMENT 'Kuota untuk antrean online Mobile JKN',
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  KEY idx_jadwal (unit_id, hari, aktif),
  CONSTRAINT fk_jadwal_nakes FOREIGN KEY (nakes_id) REFERENCES nakes(id),
  CONSTRAINT fk_jadwal_unit  FOREIGN KEY (unit_id)  REFERENCES unit(id),
  CONSTRAINT chk_jadwal_hari CHECK (hari BETWEEN 1 AND 7),
  CONSTRAINT chk_jadwal_jam  CHECK (jam_selesai > jam_mulai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Penjamin / cara bayar.
CREATE TABLE IF NOT EXISTS penjamin (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(20)  NOT NULL UNIQUE,
  nama         VARCHAR(120) NOT NULL,
  jenis        ENUM('UMUM','BPJS','ASURANSI','PERUSAHAAN','PEMERINTAH') NOT NULL,
  no_kontrak   VARCHAR(60)  NULL,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at   DATETIME     NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kelas perawatan. Termasuk KRIS (Kelas Rawat Inap Standar, Perpres 59/2024).
CREATE TABLE IF NOT EXISTS kelas (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(20)  NOT NULL UNIQUE,
  nama         VARCHAR(60)  NOT NULL,
  kode_bpjs    VARCHAR(5)   NULL COMMENT '1/2/3 untuk hak kelas BPJS',
  urutan       INT          NOT NULL DEFAULT 0,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kamar rawat inap (berada di dalam unit RAWAT_INAP/ICU).
CREATE TABLE IF NOT EXISTS kamar (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  unit_id        BIGINT UNSIGNED NOT NULL,
  kelas_id       BIGINT UNSIGNED NOT NULL,
  kode           VARCHAR(20)  NOT NULL UNIQUE,
  nama           VARCHAR(80)  NOT NULL,
  tarif_harian   DECIMAL(14,2) NOT NULL DEFAULT 0,
  is_isolasi     TINYINT(1)   NOT NULL DEFAULT 0,
  aktif          TINYINT(1)   NOT NULL DEFAULT 1,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  CONSTRAINT fk_kamar_unit  FOREIGN KEY (unit_id)  REFERENCES unit(id),
  CONSTRAINT fk_kamar_kelas FOREIGN KEY (kelas_id) REFERENCES kelas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tempat_tidur (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kamar_id       BIGINT UNSIGNED NOT NULL,
  kode           VARCHAR(20)  NOT NULL,
  status         ENUM('KOSONG','TERISI','DIBERSIHKAN','DIPESAN','RUSAK') NOT NULL DEFAULT 'KOSONG',
  kunjungan_id   BIGINT UNSIGNED NULL COMMENT 'Kunjungan yang sedang menempati',
  aktif          TINYINT(1)   NOT NULL DEFAULT 1,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tt (kamar_id, kode),
  KEY idx_tt_status (status),
  CONSTRAINT fk_tt_kamar FOREIGN KEY (kamar_id) REFERENCES kamar(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 4. TARIF & LAYANAN (master tindakan)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS layanan (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode           VARCHAR(30)  NOT NULL UNIQUE,
  nama           VARCHAR(200) NOT NULL,
  kategori       ENUM('ADMINISTRASI','KONSULTASI','TINDAKAN','OPERASI','LAB','RADIOLOGI','KAMAR','VISITE','GIZI','LAINNYA') NOT NULL,
  icd9_kode      VARCHAR(10)  NULL,
  unit_id        BIGINT UNSIGNED NULL COMMENT 'Jika hanya boleh dipakai di unit tertentu',
  aktif          TINYINT(1)   NOT NULL DEFAULT 1,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  KEY idx_layanan_kategori (kategori, aktif),
  FULLTEXT KEY ft_layanan_nama (nama),
  CONSTRAINT fk_layanan_unit FOREIGN KEY (unit_id) REFERENCES unit(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tarif bisa berbeda per kelas. kelas_id NULL = berlaku untuk semua kelas.
CREATE TABLE IF NOT EXISTS tarif_layanan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  layanan_id      BIGINT UNSIGNED NOT NULL,
  kelas_id        BIGINT UNSIGNED NULL,
  jasa_sarana     DECIMAL(14,2) NOT NULL DEFAULT 0,
  jasa_pelayanan  DECIMAL(14,2) NOT NULL DEFAULT 0,
  bahan           DECIMAL(14,2) NOT NULL DEFAULT 0,
  total           DECIMAL(14,2) AS (jasa_sarana + jasa_pelayanan + bahan) STORED,
  berlaku_mulai   DATE         NOT NULL,
  UNIQUE KEY uq_tarif (layanan_id, kelas_id, berlaku_mulai),
  CONSTRAINT fk_tarif_layanan FOREIGN KEY (layanan_id) REFERENCES layanan(id) ON DELETE CASCADE,
  CONSTRAINT fk_tarif_kelas   FOREIGN KEY (kelas_id)   REFERENCES kelas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Parameter pemeriksaan laboratorium (satu layanan LAB bisa punya banyak parameter).
CREATE TABLE IF NOT EXISTS lab_parameter (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  layanan_id       BIGINT UNSIGNED NOT NULL,
  kode             VARCHAR(30)  NOT NULL,
  nama             VARCHAR(150) NOT NULL,
  satuan           VARCHAR(30)  NULL,
  tipe_hasil       ENUM('ANGKA','TEKS','PILIHAN') NOT NULL DEFAULT 'ANGKA',
  rujukan_min      DECIMAL(12,3) NULL,
  rujukan_max      DECIMAL(12,3) NULL,
  rujukan_teks     VARCHAR(150) NULL COMMENT 'mis. "Negatif" atau nilai rujukan per jenis kelamin',
  kritis_min       DECIMAL(12,3) NULL,
  kritis_max       DECIMAL(12,3) NULL,
  loinc            VARCHAR(20)  NULL COMMENT 'Kode LOINC untuk SATUSEHAT',
  urutan           INT          NOT NULL DEFAULT 0,
  aktif            TINYINT(1)   NOT NULL DEFAULT 1,
  UNIQUE KEY uq_lab_param (layanan_id, kode),
  CONSTRAINT fk_labparam_layanan FOREIGN KEY (layanan_id) REFERENCES layanan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 5. OBAT, ALKES & STOK
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS barang (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode             VARCHAR(30)  NOT NULL UNIQUE,
  nama             VARCHAR(200) NOT NULL,
  nama_generik     VARCHAR(200) NULL,
  jenis            ENUM('OBAT','ALKES','BMHP') NOT NULL DEFAULT 'OBAT',
  bentuk           VARCHAR(40)  NULL COMMENT 'Tablet, Kapsul, Sirup, Injeksi, ...',
  kekuatan         VARCHAR(40)  NULL COMMENT 'mis. 500 mg',
  satuan           VARCHAR(20)  NOT NULL,
  golongan         ENUM('BEBAS','BEBAS_TERBATAS','KERAS','PSIKOTROPIKA','NARKOTIKA','LAINNYA') NOT NULL DEFAULT 'LAINNYA',
  is_fornas        TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Masuk Formularium Nasional',
  is_kronis        TINYINT(1)   NOT NULL DEFAULT 0,
  kfa_kode         VARCHAR(30)  NULL COMMENT 'Kode Kamus Farmasi & Alkes (SATUSEHAT)',
  harga_beli       DECIMAL(14,2) NOT NULL DEFAULT 0,
  margin_persen    DECIMAL(5,2)  NOT NULL DEFAULT 0,
  harga_jual       DECIMAL(14,2) NOT NULL DEFAULT 0,
  stok_minimum     INT          NOT NULL DEFAULT 0,
  aktif            TINYINT(1)   NOT NULL DEFAULT 1,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at       DATETIME     NULL,
  KEY idx_barang_nama (nama),
  FULLTEXT KEY ft_barang (nama, nama_generik)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Stok per depo (unit FARMASI) per batch → mendukung FEFO (First Expired First Out).
CREATE TABLE IF NOT EXISTS stok (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  barang_id     BIGINT UNSIGNED NOT NULL,
  unit_id       BIGINT UNSIGNED NOT NULL COMMENT 'Gudang / depo',
  no_batch      VARCHAR(40)  NOT NULL DEFAULT '-',
  expired_at    DATE         NULL,
  qty           DECIMAL(12,2) NOT NULL DEFAULT 0,
  harga_beli    DECIMAL(14,2) NOT NULL DEFAULT 0,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_stok (barang_id, unit_id, no_batch),
  KEY idx_stok_fefo (barang_id, unit_id, expired_at),
  CONSTRAINT fk_stok_barang FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT fk_stok_unit   FOREIGN KEY (unit_id)   REFERENCES unit(id),
  CONSTRAINT chk_stok_qty   CHECK (qty >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kartu stok: setiap pergerakan barang tercatat (masuk, keluar, transfer, penyesuaian).
CREATE TABLE IF NOT EXISTS stok_mutasi (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  barang_id     BIGINT UNSIGNED NOT NULL,
  unit_id       BIGINT UNSIGNED NOT NULL,
  no_batch      VARCHAR(40)  NOT NULL DEFAULT '-',
  jenis         ENUM('MASUK','KELUAR','TRANSFER_MASUK','TRANSFER_KELUAR','RETUR','PENYESUAIAN','RUSAK_EXPIRED') NOT NULL,
  qty           DECIMAL(12,2) NOT NULL COMMENT 'Positif = bertambah, negatif = berkurang',
  saldo_akhir   DECIMAL(12,2) NOT NULL,
  ref_tipe      VARCHAR(30)  NULL COMMENT 'mis. RESEP, PENERIMAAN, PERMINTAAN_UNIT',
  ref_id        BIGINT UNSIGNED NULL,
  keterangan    VARCHAR(255) NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_mutasi_barang (barang_id, unit_id, created_at),
  KEY idx_mutasi_ref (ref_tipe, ref_id),
  CONSTRAINT fk_mutasi_barang FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT fk_mutasi_unit   FOREIGN KEY (unit_id)   REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 6. PASIEN
-- -----------------------------------------------------------------------------

-- Satu pasien = satu No. RM seumur hidup. NIK dipakai sebagai identitas utama
-- (dibutuhkan BPJS & SATUSEHAT), tapi boleh kosong untuk bayi baru lahir /
-- pasien tanpa identitas (Mr. X) di IGD.
CREATE TABLE IF NOT EXISTS pasien (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_rm             VARCHAR(12)  NOT NULL UNIQUE,
  nik               CHAR(16)     NULL UNIQUE,
  no_bpjs           VARCHAR(13)  NULL,
  ihs_number        VARCHAR(30)  NULL COMMENT 'ID Patient SATUSEHAT',
  nama              VARCHAR(150) NOT NULL,
  jenis_kelamin     ENUM('L','P') NOT NULL,
  tempat_lahir      VARCHAR(80)  NULL,
  tanggal_lahir     DATE         NOT NULL,
  golongan_darah    ENUM('A','B','AB','O','-') NOT NULL DEFAULT '-',
  rhesus            ENUM('+','-','?') NOT NULL DEFAULT '?',
  agama             VARCHAR(40)  NULL COMMENT 'kode referensi AGAMA',
  pendidikan        VARCHAR(40)  NULL COMMENT 'kode referensi PENDIDIKAN',
  pekerjaan         VARCHAR(40)  NULL COMMENT 'kode referensi PEKERJAAN',
  status_kawin      VARCHAR(40)  NULL COMMENT 'kode referensi STATUS_KAWIN',
  suku              VARCHAR(60)  NULL,
  bahasa            VARCHAR(60)  NULL,
  kewarganegaraan   VARCHAR(60)  NOT NULL DEFAULT 'Indonesia',
  nama_ibu          VARCHAR(150) NULL COMMENT 'Wajib untuk bayi (identifikasi)',
  no_hp             VARCHAR(20)  NULL,
  email             VARCHAR(150) NULL,
  alamat            VARCHAR(255) NULL,
  rt                VARCHAR(4)   NULL,
  rw                VARCHAR(4)   NULL,
  kelurahan_kode    VARCHAR(13)  NULL,
  kode_pos          VARCHAR(6)   NULL,
  alergi            VARCHAR(255) NULL COMMENT 'Ringkasan alergi — tampil sebagai peringatan merah',
  penjamin_id       BIGINT UNSIGNED NULL COMMENT 'Penjamin default',
  is_meninggal      TINYINT(1)   NOT NULL DEFAULT 0,
  tanggal_meninggal DATETIME     NULL,
  catatan           TEXT         NULL,
  created_by        BIGINT UNSIGNED NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at        DATETIME     NULL,
  KEY idx_pasien_nama (nama),
  KEY idx_pasien_bpjs (no_bpjs),
  KEY idx_pasien_lahir (tanggal_lahir),
  CONSTRAINT fk_pasien_wilayah  FOREIGN KEY (kelurahan_kode) REFERENCES wilayah(kode),
  CONSTRAINT fk_pasien_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Keluarga / penanggung jawab pasien.
CREATE TABLE IF NOT EXISTS pasien_kontak (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id    BIGINT UNSIGNED NOT NULL,
  nama         VARCHAR(150) NOT NULL,
  hubungan     VARCHAR(40)  NOT NULL COMMENT 'kode referensi HUBUNGAN',
  nik          CHAR(16)     NULL,
  no_hp        VARCHAR(20)  NULL,
  alamat       VARCHAR(255) NULL,
  is_penanggung TINYINT(1)  NOT NULL DEFAULT 1,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_kontak_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 7. ANTREAN
-- -----------------------------------------------------------------------------

-- Antrean untuk loket admisi, poli, farmasi, kasir. Sumber bisa loket, anjungan
-- mandiri (APM), atau Mobile JKN.
CREATE TABLE IF NOT EXISTS antrean (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tanggal         DATE         NOT NULL,
  jenis           ENUM('ADMISI','POLI','FARMASI','KASIR') NOT NULL,
  unit_id         BIGINT UNSIGNED NULL COMMENT 'Poli/depo tujuan (NULL untuk admisi)',
  nakes_id        BIGINT UNSIGNED NULL,
  nomor           INT          NOT NULL,
  kode            VARCHAR(10)  NOT NULL COMMENT 'Nomor tampil, mis. A-007',
  sumber          ENUM('LOKET','APM','MOBILE_JKN','WEB') NOT NULL DEFAULT 'LOKET',
  kode_booking    VARCHAR(40)  NULL COMMENT 'Kode booking antrean online BPJS',
  pasien_id       BIGINT UNSIGNED NULL,
  kunjungan_id    BIGINT UNSIGNED NULL,
  is_prioritas    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Lansia, disabilitas, ibu hamil',
  status          ENUM('MENUNGGU','DIPANGGIL','DILAYANI','SELESAI','LEWAT','BATAL') NOT NULL DEFAULT 'MENUNGGU',
  loket           VARCHAR(20)  NULL COMMENT 'Nama loket/ruang yang memanggil',
  dipanggil_at    DATETIME     NULL,
  dilayani_at     DATETIME     NULL,
  selesai_at      DATETIME     NULL,
  jumlah_panggil  INT          NOT NULL DEFAULT 0,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_antrean (tanggal, jenis, unit_id, nomor),
  KEY idx_antrean_status (tanggal, jenis, unit_id, status),
  CONSTRAINT fk_antrean_unit  FOREIGN KEY (unit_id)  REFERENCES unit(id),
  CONSTRAINT fk_antrean_nakes FOREIGN KEY (nakes_id) REFERENCES nakes(id),
  CONSTRAINT fk_antrean_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 8. KUNJUNGAN (ENCOUNTER) — inti alur pasien
-- -----------------------------------------------------------------------------
--  Status (dipetakan ke FHIR Encounter.status):
--    TERDAFTAR → planned      (booking / sudah didaftarkan, belum datang)
--    MENUNGGU  → arrived      (sudah check-in, menunggu dipanggil)
--    TRIASE    → triaged      (khusus IGD, sudah ditriase)
--    DILAYANI  → in-progress  (sedang diperiksa / dirawat)
--    SELESAI   → finished     (pelayanan selesai / pulang)
--    BATAL     → cancelled
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kunjungan (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_registrasi      VARCHAR(30)  NOT NULL UNIQUE COMMENT 'mis. RJ-20261103-0001',
  pasien_id          BIGINT UNSIGNED NOT NULL,
  jenis              ENUM('RJ','IGD','RI') NOT NULL COMMENT 'Rawat Jalan / Gawat Darurat / Rawat Inap',
  unit_id            BIGINT UNSIGNED NOT NULL COMMENT 'Poli / IGD / ruang rawat',
  dokter_id          BIGINT UNSIGNED NULL COMMENT 'DPJP',
  penjamin_id        BIGINT UNSIGNED NOT NULL,
  kelas_id           BIGINT UNSIGNED NULL COMMENT 'Kelas rawat (RI)',
  kelas_hak_id       BIGINT UNSIGNED NULL COMMENT 'Hak kelas penjamin (BPJS)',
  tempat_tidur_id    BIGINT UNSIGNED NULL COMMENT 'Bed saat ini (RI)',
  kunjungan_asal_id  BIGINT UNSIGNED NULL COMMENT 'Kunjungan asal, mis. IGD → RI',
  antrean_id         BIGINT UNSIGNED NULL,
  status             ENUM('TERDAFTAR','MENUNGGU','TRIASE','DILAYANI','SELESAI','BATAL') NOT NULL DEFAULT 'MENUNGGU',
  cara_masuk         VARCHAR(40)  NOT NULL DEFAULT 'DATANG_SENDIRI' COMMENT 'kode referensi CARA_MASUK',
  perujuk            VARCHAR(150) NULL COMMENT 'Nama faskes perujuk',
  no_rujukan         VARCHAR(40)  NULL,
  no_kartu           VARCHAR(30)  NULL COMMENT 'No. kartu penjamin (BPJS/asuransi)',
  no_sep             VARCHAR(30)  NULL,
  is_pasien_baru     TINYINT(1)   NOT NULL DEFAULT 0,
  keluhan_utama      VARCHAR(500) NULL,
  waktu_daftar       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  waktu_mulai        DATETIME     NULL COMMENT 'Mulai dilayani dokter / masuk ruang',
  waktu_selesai      DATETIME     NULL COMMENT 'Selesai / pulang',
  cara_pulang        VARCHAR(40)  NULL COMMENT 'kode referensi CARA_PULANG',
  keadaan_pulang     VARCHAR(40)  NULL COMMENT 'SEMBUH / MEMBAIK / BELUM_SEMBUH / MENINGGAL_<48 / MENINGGAL_>=48',
  status_bayar       ENUM('BELUM','SEBAGIAN','LUNAS','DITANGGUNG') NOT NULL DEFAULT 'BELUM',
  catatan            VARCHAR(500) NULL,
  alasan_batal       VARCHAR(255) NULL,
  created_by         BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_kunjungan_pasien (pasien_id, waktu_daftar),
  KEY idx_kunjungan_worklist (jenis, unit_id, status, waktu_daftar),
  KEY idx_kunjungan_tanggal (waktu_daftar),
  KEY idx_kunjungan_dokter (dokter_id, waktu_daftar),
  KEY idx_kunjungan_sep (no_sep),
  CONSTRAINT fk_kunjungan_pasien   FOREIGN KEY (pasien_id)         REFERENCES pasien(id),
  CONSTRAINT fk_kunjungan_unit     FOREIGN KEY (unit_id)           REFERENCES unit(id),
  CONSTRAINT fk_kunjungan_dokter   FOREIGN KEY (dokter_id)         REFERENCES nakes(id),
  CONSTRAINT fk_kunjungan_penjamin FOREIGN KEY (penjamin_id)       REFERENCES penjamin(id),
  CONSTRAINT fk_kunjungan_kelas    FOREIGN KEY (kelas_id)          REFERENCES kelas(id),
  CONSTRAINT fk_kunjungan_kelashak FOREIGN KEY (kelas_hak_id)      REFERENCES kelas(id),
  CONSTRAINT fk_kunjungan_tt       FOREIGN KEY (tempat_tidur_id)   REFERENCES tempat_tidur(id),
  CONSTRAINT fk_kunjungan_asal     FOREIGN KEY (kunjungan_asal_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kunjungan_antrean  FOREIGN KEY (antrean_id)        REFERENCES antrean(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Riwayat penempatan bed rawat inap (pindah kamar). Dasar perhitungan biaya kamar.
CREATE TABLE IF NOT EXISTS kunjungan_bed (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  tempat_tidur_id  BIGINT UNSIGNED NOT NULL,
  kelas_id         BIGINT UNSIGNED NOT NULL,
  tarif_harian     DECIMAL(14,2) NOT NULL COMMENT 'Snapshot tarif saat masuk',
  masuk_at         DATETIME     NOT NULL,
  keluar_at        DATETIME     NULL,
  alasan_pindah    VARCHAR(255) NULL,
  created_by       BIGINT UNSIGNED NULL,
  KEY idx_kbed_kunjungan (kunjungan_id),
  CONSTRAINT fk_kbed_kunjungan FOREIGN KEY (kunjungan_id)    REFERENCES kunjungan(id),
  CONSTRAINT fk_kbed_tt        FOREIGN KEY (tempat_tidur_id) REFERENCES tempat_tidur(id),
  CONSTRAINT fk_kbed_kelas     FOREIGN KEY (kelas_id)        REFERENCES kelas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jejak waktu layanan (dipakai untuk response time & TaskID antrean online BPJS).
--  task 1: mulai tunggu admisi        task 2: mulai dilayani admisi
--  task 3: selesai admisi / tunggu poli  task 4: mulai dilayani poli
--  task 5: selesai poli / tunggu farmasi task 6: mulai racik obat
--  task 7: obat selesai / diserahkan    task 99: batal
CREATE TABLE IF NOT EXISTS kunjungan_waktu (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id   BIGINT UNSIGNED NULL,
  antrean_id     BIGINT UNSIGNED NULL,
  task_id        SMALLINT     NOT NULL,
  waktu          DATETIME(3)  NOT NULL,
  terkirim_bpjs  TINYINT(1)   NOT NULL DEFAULT 0,
  respon_bpjs    VARCHAR(255) NULL,
  UNIQUE KEY uq_kwaktu (kunjungan_id, task_id),
  KEY idx_kwaktu_antrean (antrean_id),
  CONSTRAINT fk_kwaktu_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 9. REKAM MEDIS ELEKTRONIK
-- -----------------------------------------------------------------------------

-- Triase IGD (skala ATS/ESI 1–5 + warna).
CREATE TABLE IF NOT EXISTS triase (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  waktu          DATETIME     NOT NULL,
  level          TINYINT      NOT NULL COMMENT '1=Resusitasi 2=Emergensi 3=Urgen 4=Semi-urgen 5=Tidak urgen',
  cara_datang    VARCHAR(40)  NULL COMMENT 'Jalan / Kursi roda / Brankar / Ambulans',
  keluhan        VARCHAR(500) NOT NULL,
  data           JSON         NULL COMMENT 'Detail A-B-C-D-E, mekanisme cedera, dll',
  petugas_id     BIGINT UNSIGNED NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_triase_kunjungan (kunjungan_id),
  CONSTRAINT fk_triase_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_triase_petugas   FOREIGN KEY (petugas_id)   REFERENCES nakes(id),
  CONSTRAINT chk_triase_level CHECK (level BETWEEN 1 AND 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tanda-tanda vital (TTV). Skor EWS dihitung di backend dari kolom-kolom ini.
CREATE TABLE IF NOT EXISTS tanda_vital (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id    BIGINT UNSIGNED NOT NULL,
  waktu           DATETIME     NOT NULL,
  sistolik        SMALLINT     NULL,
  diastolik       SMALLINT     NULL,
  nadi            SMALLINT     NULL,
  respirasi       SMALLINT     NULL,
  suhu            DECIMAL(4,1) NULL,
  spo2            TINYINT UNSIGNED NULL,
  oksigen_tambahan TINYINT(1)  NOT NULL DEFAULT 0,
  kesadaran       ENUM('ALERT','VERBAL','PAIN','UNRESPONSIVE','CONFUSION') NULL COMMENT 'AVPU (+ confusion untuk NEWS2)',
  gcs_e           TINYINT      NULL,
  gcs_v           TINYINT      NULL,
  gcs_m           TINYINT      NULL,
  skala_nyeri     TINYINT      NULL COMMENT '0–10',
  berat_badan     DECIMAL(5,2) NULL COMMENT 'kg',
  tinggi_badan    DECIMAL(5,1) NULL COMMENT 'cm',
  gula_darah      VARCHAR(20)  NULL COMMENT 'GDS (teks — bisa "HI"/"LO" dari alat)',
  skor_ews        TINYINT      NULL COMMENT 'NEWS2 otomatis',
  catatan         VARCHAR(255) NULL,
  petugas_id      BIGINT UNSIGNED NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at      DATETIME     NULL,
  KEY idx_ttv_kunjungan (kunjungan_id, waktu),
  CONSTRAINT fk_ttv_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_ttv_petugas   FOREIGN KEY (petugas_id)   REFERENCES nakes(id),
  CONSTRAINT chk_ttv_spo2 CHECK (spo2 IS NULL OR spo2 <= 100),
  CONSTRAINT chk_ttv_nyeri CHECK (skala_nyeri IS NULL OR skala_nyeri BETWEEN 0 AND 10)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- CPPT (Catatan Perkembangan Pasien Terintegrasi) format SOAP + verifikasi DPJP.
-- Setiap catatan diverifikasi (ditandatangani) DPJP sesuai standar akreditasi (SKP 2 / TBaK).
CREATE TABLE IF NOT EXISTS cppt (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  waktu          DATETIME     NOT NULL,
  profesi        VARCHAR(30)  NOT NULL COMMENT 'Profesi penulis (DOKTER, PERAWAT, BIDAN, GIZI, APOTEKER, ...)',
  penulis_id     BIGINT UNSIGNED NOT NULL COMMENT 'nakes yang menulis',
  subjective     TEXT         NULL,
  objective      TEXT         NULL,
  assessment     TEXT         NULL,
  plan           TEXT         NULL,
  instruksi      TEXT         NULL COMMENT 'Instruksi PPA / pasca bedah',
  is_verified    TINYINT(1)   NOT NULL DEFAULT 0,
  verified_by    BIGINT UNSIGNED NULL COMMENT 'DPJP yang memverifikasi',
  verified_at    DATETIME     NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  alasan_hapus   VARCHAR(255) NULL,
  KEY idx_cppt_kunjungan (kunjungan_id, waktu),
  KEY idx_cppt_verif (is_verified, waktu),
  CONSTRAINT fk_cppt_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_cppt_penulis   FOREIGN KEY (penulis_id)   REFERENCES nakes(id),
  CONSTRAINT fk_cppt_verif     FOREIGN KEY (verified_by)  REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Template formulir asesmen DINAMIS. Tiap RS bisa menyesuaikan isi formulir
-- (asesmen awal medis, keperawatan, gizi, kebidanan, EWS, ICU, rencana pulang, ...)
-- tanpa mengubah kode program. Skema field disimpan dalam JSON.
CREATE TABLE IF NOT EXISTS form_template (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode           VARCHAR(60)  NOT NULL UNIQUE,
  nama           VARCHAR(150) NOT NULL,
  kategori       VARCHAR(40)  NOT NULL COMMENT 'ASESMEN_MEDIS | ASESMEN_KEPERAWATAN | GIZI | KEBIDANAN | MONITORING | EDUKASI | PERSETUJUAN | LAINNYA',
  berlaku_untuk  JSON         NOT NULL COMMENT 'Jenis kunjungan, mis. ["RJ","IGD","RI"]',
  skema          JSON         NOT NULL COMMENT 'Definisi section & field (lihat docs/FORM-DINAMIS.md)',
  versi          INT          NOT NULL DEFAULT 1,
  aktif          TINYINT(1)   NOT NULL DEFAULT 1,
  urutan         INT          NOT NULL DEFAULT 0,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Isian formulir asesmen per kunjungan. Menggantikan ±40 tabel asesmen di v1.
CREATE TABLE IF NOT EXISTS asesmen (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id    BIGINT UNSIGNED NOT NULL,
  template_id     BIGINT UNSIGNED NOT NULL,
  template_versi  INT          NOT NULL COMMENT 'Versi template saat diisi (agar data lama tetap terbaca)',
  waktu           DATETIME     NOT NULL,
  data            JSON         NOT NULL,
  petugas_id      BIGINT UNSIGNED NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at      DATETIME     NULL,
  KEY idx_asesmen_kunjungan (kunjungan_id, template_id),
  CONSTRAINT fk_asesmen_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_asesmen_template  FOREIGN KEY (template_id)  REFERENCES form_template(id),
  CONSTRAINT fk_asesmen_petugas   FOREIGN KEY (petugas_id)   REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Diagnosis ICD-10.
CREATE TABLE IF NOT EXISTS diagnosa (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  icd10_kode     VARCHAR(10)  NOT NULL,
  tipe           ENUM('PRIMER','SEKUNDER','KOMPLIKASI','PENYEBAB_LUAR') NOT NULL DEFAULT 'PRIMER',
  kasus          ENUM('BARU','LAMA') NOT NULL DEFAULT 'BARU',
  keterangan     VARCHAR(255) NULL,
  dokter_id      BIGINT UNSIGNED NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_diagnosa (kunjungan_id, icd10_kode),
  KEY idx_diagnosa_icd (icd10_kode, created_at),
  CONSTRAINT fk_diagnosa_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_diagnosa_icd       FOREIGN KEY (icd10_kode)   REFERENCES icd10(kode),
  CONSTRAINT fk_diagnosa_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Prosedur ICD-9-CM (koding klaim).
CREATE TABLE IF NOT EXISTS prosedur (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  icd9_kode      VARCHAR(10)  NOT NULL,
  waktu          DATETIME     NOT NULL,
  dokter_id      BIGINT UNSIGNED NULL,
  keterangan     VARCHAR(255) NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_prosedur_kunjungan (kunjungan_id),
  CONSTRAINT fk_prosedur_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_prosedur_icd       FOREIGN KEY (icd9_kode)    REFERENCES icd9cm(kode),
  CONSTRAINT fk_prosedur_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tindakan / layanan yang diberikan (otomatis menjadi item tagihan).
CREATE TABLE IF NOT EXISTS tindakan (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id   BIGINT UNSIGNED NOT NULL,
  layanan_id     BIGINT UNSIGNED NOT NULL,
  unit_id        BIGINT UNSIGNED NOT NULL COMMENT 'Unit tempat tindakan dilakukan',
  waktu          DATETIME     NOT NULL,
  qty            DECIMAL(8,2) NOT NULL DEFAULT 1,
  tarif          DECIMAL(14,2) NOT NULL COMMENT 'Snapshot tarif saat tindakan dicatat',
  pelaksana_id   BIGINT UNSIGNED NULL,
  catatan        VARCHAR(255) NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  KEY idx_tindakan_kunjungan (kunjungan_id),
  CONSTRAINT fk_tindakan_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_tindakan_layanan   FOREIGN KEY (layanan_id)   REFERENCES layanan(id),
  CONSTRAINT fk_tindakan_unit      FOREIGN KEY (unit_id)      REFERENCES unit(id),
  CONSTRAINT fk_tindakan_pelaksana FOREIGN KEY (pelaksana_id) REFERENCES nakes(id),
  CONSTRAINT chk_tindakan_qty CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 10. PENUNJANG (Laboratorium & Radiologi) — order → hasil
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS order_penunjang (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_order         VARCHAR(30)  NOT NULL UNIQUE,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  jenis            ENUM('LAB','RADIOLOGI') NOT NULL,
  unit_tujuan_id   BIGINT UNSIGNED NOT NULL,
  dokter_pengirim_id BIGINT UNSIGNED NULL,
  prioritas        ENUM('RUTIN','CITO') NOT NULL DEFAULT 'RUTIN',
  diagnosa_klinis  VARCHAR(255) NULL,
  catatan          VARCHAR(500) NULL,
  status           ENUM('DIMINTA','DITERIMA','SAMPEL_DIAMBIL','DIPROSES','SELESAI','BATAL') NOT NULL DEFAULT 'DIMINTA',
  waktu_order      DATETIME     NOT NULL,
  waktu_sampel     DATETIME     NULL,
  waktu_selesai    DATETIME     NULL,
  validator_id     BIGINT UNSIGNED NULL COMMENT 'Dokter PK / radiolog yang memvalidasi',
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_order_worklist (jenis, unit_tujuan_id, status, waktu_order),
  KEY idx_order_kunjungan (kunjungan_id),
  CONSTRAINT fk_order_kunjungan FOREIGN KEY (kunjungan_id)       REFERENCES kunjungan(id),
  CONSTRAINT fk_order_unit      FOREIGN KEY (unit_tujuan_id)     REFERENCES unit(id),
  CONSTRAINT fk_order_dokter    FOREIGN KEY (dokter_pengirim_id) REFERENCES nakes(id),
  CONSTRAINT fk_order_validator FOREIGN KEY (validator_id)       REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS order_penunjang_item (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_id       BIGINT UNSIGNED NOT NULL,
  layanan_id     BIGINT UNSIGNED NOT NULL,
  tarif          DECIMAL(14,2) NOT NULL,
  tindakan_id    BIGINT UNSIGNED NULL COMMENT 'Tindakan (tagihan) yang terbentuk saat order diterima',
  -- Hasil radiologi (expertise) disimpan langsung di item:
  hasil_teks     TEXT         NULL,
  kesan          TEXT         NULL,
  status         ENUM('DIMINTA','SELESAI','BATAL') NOT NULL DEFAULT 'DIMINTA',
  UNIQUE KEY uq_order_item (order_id, layanan_id),
  CONSTRAINT fk_oitem_order   FOREIGN KEY (order_id)    REFERENCES order_penunjang(id) ON DELETE CASCADE,
  CONSTRAINT fk_oitem_layanan FOREIGN KEY (layanan_id)  REFERENCES layanan(id),
  CONSTRAINT fk_oitem_tindakan FOREIGN KEY (tindakan_id) REFERENCES tindakan(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Hasil laboratorium per parameter.
CREATE TABLE IF NOT EXISTS hasil_lab (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  order_item_id   BIGINT UNSIGNED NOT NULL,
  parameter_id    BIGINT UNSIGNED NOT NULL,
  nilai           VARCHAR(100) NOT NULL,
  satuan          VARCHAR(30)  NULL COMMENT 'Snapshot',
  nilai_rujukan   VARCHAR(100) NULL COMMENT 'Snapshot',
  flag            ENUM('N','L','H','LL','HH','A') NOT NULL DEFAULT 'N' COMMENT 'N normal, L/H rendah/tinggi, LL/HH kritis, A abnormal (teks)',
  catatan         VARCHAR(255) NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_hasil_lab (order_item_id, parameter_id),
  CONSTRAINT fk_hlab_item  FOREIGN KEY (order_item_id) REFERENCES order_penunjang_item(id) ON DELETE CASCADE,
  CONSTRAINT fk_hlab_param FOREIGN KEY (parameter_id)  REFERENCES lab_parameter(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 11. FARMASI — resep elektronik → telaah → penyerahan
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS resep (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_resep        VARCHAR(30)  NOT NULL UNIQUE,
  kunjungan_id    BIGINT UNSIGNED NULL COMMENT 'NULL = resep luar / penjualan bebas',
  pasien_id       BIGINT UNSIGNED NULL,
  nama_pembeli    VARCHAR(150) NULL COMMENT 'Untuk penjualan tanpa registrasi',
  dokter_id       BIGINT UNSIGNED NULL,
  depo_id         BIGINT UNSIGNED NOT NULL COMMENT 'Unit FARMASI yang melayani (potong stok di sini)',
  jenis           ENUM('RAWAT_JALAN','RAWAT_INAP','IGD','PULANG','BEBAS') NOT NULL,
  status          ENUM('DRAFT','DIKIRIM','DITELAAH','DISIAPKAN','DISERAHKAN','BATAL') NOT NULL DEFAULT 'DIKIRIM',
  is_cito         TINYINT(1)   NOT NULL DEFAULT 0,
  catatan         VARCHAR(500) NULL,
  telaah          JSON         NULL COMMENT 'Checklist telaah resep (administratif, farmasetik, klinis)',
  apoteker_id     BIGINT UNSIGNED NULL,
  waktu_resep     DATETIME     NOT NULL,
  waktu_telaah    DATETIME     NULL,
  waktu_siap      DATETIME     NULL,
  waktu_serah     DATETIME     NULL,
  diterima_oleh   VARCHAR(150) NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_resep_worklist (depo_id, status, waktu_resep),
  KEY idx_resep_kunjungan (kunjungan_id),
  CONSTRAINT fk_resep_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_resep_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_resep_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id),
  CONSTRAINT fk_resep_depo      FOREIGN KEY (depo_id)      REFERENCES unit(id),
  CONSTRAINT fk_resep_apoteker  FOREIGN KEY (apoteker_id)  REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Item resep. Racikan: beberapa item dengan `racikan_grup` yang sama.
CREATE TABLE IF NOT EXISTS resep_item (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  resep_id        BIGINT UNSIGNED NOT NULL,
  barang_id       BIGINT UNSIGNED NOT NULL,
  racikan_grup    VARCHAR(10)  NULL COMMENT 'NULL = non racikan; "R1","R2" = racikan',
  racikan_nama    VARCHAR(100) NULL,
  racikan_jumlah  INT          NULL COMMENT 'Jumlah bungkus/kapsul racikan',
  qty             DECIMAL(10,2) NOT NULL,
  qty_diberikan   DECIMAL(10,2) NULL COMMENT 'Diisi farmasi saat penyiapan',
  signa           VARCHAR(100) NOT NULL COMMENT 'Aturan pakai, mis. 3x1 sesudah makan',
  rute            VARCHAR(30)  NULL COMMENT 'Oral, IV, IM, Topikal, ...',
  catatan         VARCHAR(255) NULL,
  harga           DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Snapshot harga jual',
  CONSTRAINT fk_ritem_resep  FOREIGN KEY (resep_id)  REFERENCES resep(id) ON DELETE CASCADE,
  CONSTRAINT fk_ritem_barang FOREIGN KEY (barang_id) REFERENCES barang(id),
  CONSTRAINT chk_ritem_qty CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 12. BILLING / KASIR
-- -----------------------------------------------------------------------------

-- Satu tagihan per kunjungan (atau per resep bebas). Item tagihan dibuat
-- otomatis oleh modul tindakan, farmasi, penunjang, dan kamar.
CREATE TABLE IF NOT EXISTS tagihan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_tagihan      VARCHAR(30)  NOT NULL UNIQUE,
  kunjungan_id    BIGINT UNSIGNED NULL UNIQUE,
  resep_id        BIGINT UNSIGNED NULL UNIQUE COMMENT 'Untuk penjualan obat bebas',
  penjamin_id     BIGINT UNSIGNED NOT NULL,
  status          ENUM('TERBUKA','FINAL','LUNAS','BATAL') NOT NULL DEFAULT 'TERBUKA',
  total           DECIMAL(14,2) NOT NULL DEFAULT 0,
  diskon          DECIMAL(14,2) NOT NULL DEFAULT 0,
  ditanggung      DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Bagian yang ditanggung penjamin',
  dibayar         DECIMAL(14,2) NOT NULL DEFAULT 0,
  difinalkan_at   DATETIME     NULL,
  difinalkan_by   BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_tagihan_status (status, created_at),
  CONSTRAINT fk_tagihan_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_tagihan_resep     FOREIGN KEY (resep_id)     REFERENCES resep(id),
  CONSTRAINT fk_tagihan_penjamin  FOREIGN KEY (penjamin_id)  REFERENCES penjamin(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tagihan_item (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tagihan_id      BIGINT UNSIGNED NOT NULL,
  sumber          ENUM('ADMINISTRASI','TINDAKAN','LAB','RADIOLOGI','OBAT','KAMAR','LAINNYA') NOT NULL,
  ref_tipe        VARCHAR(30)  NULL COMMENT 'tindakan | resep_item | kunjungan_bed',
  ref_id          BIGINT UNSIGNED NULL,
  deskripsi       VARCHAR(255) NOT NULL,
  unit_id         BIGINT UNSIGNED NULL,
  qty             DECIMAL(10,2) NOT NULL DEFAULT 1,
  harga           DECIMAL(14,2) NOT NULL,
  subtotal        DECIMAL(14,2) AS (qty * harga) STORED,
  waktu           DATETIME     NOT NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at      DATETIME     NULL,
  KEY idx_titem_tagihan (tagihan_id),
  UNIQUE KEY uq_titem_ref (ref_tipe, ref_id),
  CONSTRAINT fk_titem_tagihan FOREIGN KEY (tagihan_id) REFERENCES tagihan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pembayaran (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_kwitansi     VARCHAR(30)  NOT NULL UNIQUE,
  tagihan_id      BIGINT UNSIGNED NOT NULL,
  metode          ENUM('TUNAI','DEBIT','KREDIT','TRANSFER','QRIS') NOT NULL,
  jumlah          DECIMAL(14,2) NOT NULL,
  referensi       VARCHAR(60)  NULL COMMENT 'No. approval EDC / transfer',
  kasir_id        BIGINT UNSIGNED NOT NULL,
  waktu           DATETIME     NOT NULL,
  dibatalkan_at   DATETIME     NULL,
  alasan_batal    VARCHAR(255) NULL,
  KEY idx_bayar_waktu (waktu),
  CONSTRAINT fk_bayar_tagihan FOREIGN KEY (tagihan_id) REFERENCES tagihan(id),
  CONSTRAINT fk_bayar_kasir   FOREIGN KEY (kasir_id)   REFERENCES pengguna(id),
  CONSTRAINT chk_bayar_jumlah CHECK (jumlah > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 13. SURAT & DOKUMEN MEDIS
-- -----------------------------------------------------------------------------

-- Surat keterangan (sehat, sakit/istirahat, lahir, kematian, visum, bebas narkoba,
-- rujukan, kontrol). Isi spesifik per jenis di kolom `data`.
CREATE TABLE IF NOT EXISTS surat (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_surat       VARCHAR(60)  NOT NULL UNIQUE,
  jenis          VARCHAR(40)  NOT NULL,
  pasien_id      BIGINT UNSIGNED NOT NULL,
  kunjungan_id   BIGINT UNSIGNED NULL,
  dokter_id      BIGINT UNSIGNED NOT NULL,
  tanggal        DATE         NOT NULL,
  data           JSON         NOT NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at     DATETIME     NULL,
  KEY idx_surat_jenis (jenis, tanggal),
  KEY idx_surat_pasien (pasien_id),
  CONSTRAINT fk_surat_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_surat_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_surat_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
