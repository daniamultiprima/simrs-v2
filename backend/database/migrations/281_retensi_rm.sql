-- =============================================================================
-- 281 — RETENSI & PEMUSNAHAN REKAM MEDIS + PEMINJAMAN BERKAS RM (tracer)
--
-- Dasar:
--  * Permenkes 24/2022 Ps. 39: RME disimpan PALING SINGKAT 25 TAHUN sejak tanggal
--    kunjungan terakhir; setelah itu dapat dimusnahkan, KECUALI data yang masih
--    akan dipergunakan/dimanfaatkan.
--  * Rekam medis non-elektronik (masa transisi) mengikuti PMK 269/2008 Ps. 8 &
--    SE Dirjen Yanmed 1995 (JRA): 5 tahun aktif + 2 tahun inaktif; ringkasan pulang
--    & persetujuan tindakan disimpan 10 tahun (dilestarikan).
--  * Pemusnahan oleh tim, disetujui pimpinan, dibuktikan BERITA ACARA + DAFTAR PERTELAAN.
--
--   rm_retensi_aturan       aturan per media (ELEKTRONIK / KERTAS), dapat diubah RS
--   rm_pelestarian          pasien yang DIKECUALIKAN dari pemusnahan (kasus hukum, penelitian, ...)
--   rm_berkas               berkas fisik (map) per pasien × volume — lokasi rak & status
--   rm_peminjaman           peminjaman berkas fisik (tracer), jatuh tempo, pengembalian
--   rm_pemusnahan(+_item)   usulan → persetujuan → pelaksanaan + hash berita acara
--   rm_arsip_status         penanda RME pasien yang telah "dimusnahkan" (lihat catatan di bawah)
--
-- CATATAN DESAIN (RME): pemusnahan data elektronik TIDAK menghapus baris tabel klinis
-- (kunjungan, cppt, diagnosa, ...) — penghapusan fisik akan memutus foreign key,
-- jejak audit hash berantai (audit_log) dan pelaporan historis. SIMRS mencatat
-- status DIMUSNAHKAN + berita acara ber-hash; penghapusan/anonimisasi permanen di
-- tingkat basis data & cadangan dilakukan DBA sesuai berita acara tersebut.
-- Tabel baru saja; tidak mengubah tabel bersama. Idempoten.
-- =============================================================================

CREATE TABLE IF NOT EXISTS rm_retensi_aturan (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  media               ENUM('ELEKTRONIK','KERTAS') NOT NULL UNIQUE,
  nama                VARCHAR(120) NOT NULL,
  masa_aktif_tahun    TINYINT UNSIGNED NOT NULL,
  masa_inaktif_tahun  TINYINT UNSIGNED NOT NULL,
  pelestarian_tahun   TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Dokumen penting disimpan minimal N tahun (KERTAS: 10 — ringkasan pulang & persetujuan tindakan)',
  kecualikan_meninggal TINYINT(1)     NOT NULL DEFAULT 0 COMMENT '1 = RM pasien meninggal tidak diusulkan musnah',
  kecualikan_rahasia  TINYINT(1)      NOT NULL DEFAULT 1 COMMENT '1 = RM pasien rahasia/VIP tidak diusulkan otomatis',
  dasar_hukum         VARCHAR(255) NULL,
  keterangan          VARCHAR(500) NULL,
  updated_by          BIGINT UNSIGNED NULL,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO rm_retensi_aturan (media, nama, masa_aktif_tahun, masa_inaktif_tahun, pelestarian_tahun, dasar_hukum, keterangan) VALUES
  ('ELEKTRONIK', 'Rekam Medis Elektronik (RME)', 5, 20, 25,
   'Permenkes 24/2022 Pasal 39',
   'Total masa simpan (aktif + inaktif) minimal 25 tahun sejak kunjungan terakhir. Pembagian aktif/inaktif hanya untuk pengelolaan akses.'),
  ('KERTAS', 'Berkas Rekam Medis Kertas (transisi)', 5, 2, 10,
   'PMK 269/2008 Pasal 8; SE Dirjen Yanmed HK.00.06.1.5.01160/1995 (JRA)',
   'Aktif 5 tahun + inaktif 2 tahun. Ringkasan pulang & persetujuan tindakan dilestarikan minimal 10 tahun.');

CREATE TABLE IF NOT EXISTS rm_pelestarian (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id   BIGINT UNSIGNED NOT NULL UNIQUE,
  alasan      ENUM('KASUS_HUKUM','PENELITIAN_PENDIDIKAN','NILAI_GUNA_KHUSUS','PERMINTAAN_PASIEN','LAINNYA') NOT NULL,
  keterangan  VARCHAR(500) NULL,
  sampai      DATE         NULL COMMENT 'NULL = dilestarikan permanen',
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rmpel_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rm_berkas (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id         BIGINT UNSIGNED NOT NULL,
  volume            SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  lokasi            VARCHAR(60)  NULL COMMENT 'Rak / ruang filing',
  status            ENUM('AKTIF','INAKTIF','DIMUSNAHKAN') NOT NULL DEFAULT 'AKTIF',
  sedang_dipinjam   TINYINT(1)   NOT NULL DEFAULT 0,
  tanggal_terakhir  DATE         NULL COMMENT 'Kunjungan terakhir pada berkas kertas lama (bila berbeda dari data SIMRS)',
  catatan           VARCHAR(255) NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_rmberkas (pasien_id, volume),
  KEY idx_rmberkas_status (status),
  CONSTRAINT fk_rmberkas_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rm_peminjaman (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_pinjam          VARCHAR(30)  NOT NULL UNIQUE,
  berkas_id          BIGINT UNSIGNED NOT NULL,
  peminjam_nama      VARCHAR(120) NOT NULL,
  peminjam_pengguna_id BIGINT UNSIGNED NULL,
  unit_id            BIGINT UNSIGNED NULL,
  keperluan          ENUM('PELAYANAN','PENELITIAN','HUKUM','AUDIT_KLAIM','LAINNYA') NOT NULL,
  keterangan         VARCHAR(255) NULL,
  waktu_pinjam       DATETIME     NOT NULL,
  jatuh_tempo        DATE         NOT NULL,
  waktu_kembali      DATETIME     NULL,
  kondisi_kembali    VARCHAR(120) NULL,
  status             ENUM('DIPINJAM','KEMBALI') NOT NULL DEFAULT 'DIPINJAM',
  petugas_pinjam_id  BIGINT UNSIGNED NULL,
  petugas_kembali_id BIGINT UNSIGNED NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_rmpinjam_status (status, jatuh_tempo),
  KEY idx_rmpinjam_berkas (berkas_id),
  CONSTRAINT fk_rmpinjam_berkas FOREIGN KEY (berkas_id) REFERENCES rm_berkas(id),
  CONSTRAINT fk_rmpinjam_unit   FOREIGN KEY (unit_id)   REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rm_pemusnahan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_usulan        VARCHAR(30)  NOT NULL UNIQUE,
  media            ENUM('ELEKTRONIK','KERTAS') NOT NULL,
  status           ENUM('DRAFT','DIAJUKAN','DISETUJUI','DITOLAK','DILAKSANAKAN','BATAL') NOT NULL DEFAULT 'DRAFT',
  catatan          VARCHAR(500) NULL,
  tim              JSON         NULL COMMENT '[{nama, jabatan}] tim pemusnah',
  metode           ENUM('PENANDAAN_ELEKTRONIK','PENCACAHAN','PEMBAKARAN','PENGHANCURAN_KIMIA') NULL,
  lokasi           VARCHAR(150) NULL,
  saksi            VARCHAR(255) NULL,
  dibuat_by        BIGINT UNSIGNED NOT NULL,
  diajukan_at      DATETIME     NULL,
  diputus_by       BIGINT UNSIGNED NULL,
  diputus_at       DATETIME     NULL,
  alasan_tolak     VARCHAR(255) NULL,
  dilaksanakan_by  BIGINT UNSIGNED NULL,
  dilaksanakan_at  DATETIME     NULL,
  jumlah_musnah    INT          NULL,
  hash_berita_acara CHAR(64)    NULL COMMENT 'SHA-256 isi berita acara + daftar pertelaan',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_rmmusnah_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rm_pemusnahan_item (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pemusnahan_id         BIGINT UNSIGNED NOT NULL,
  pasien_id             BIGINT UNSIGNED NOT NULL,
  berkas_id             BIGINT UNSIGNED NULL,
  no_rm                 VARCHAR(20)  NOT NULL COMMENT 'Snapshot',
  nama                  VARCHAR(150) NOT NULL COMMENT 'Snapshot',
  tanggal_terakhir      DATE         NOT NULL,
  jumlah_kunjungan      INT          NOT NULL DEFAULT 0,
  dokumen_dilestarikan  JSON         NULL COMMENT 'Dokumen penting yang TIDAK dimusnahkan',
  status                ENUM('USUL','DIMUSNAHKAN','DIKELUARKAN') NOT NULL DEFAULT 'USUL',
  alasan_keluar         VARCHAR(255) NULL,
  UNIQUE KEY uq_rmmi (pemusnahan_id, pasien_id, berkas_id),
  KEY idx_rmmi_pasien (pasien_id),
  CONSTRAINT fk_rmmi_pemusnahan FOREIGN KEY (pemusnahan_id) REFERENCES rm_pemusnahan(id),
  CONSTRAINT fk_rmmi_pasien     FOREIGN KEY (pasien_id)     REFERENCES pasien(id),
  CONSTRAINT fk_rmmi_berkas     FOREIGN KEY (berkas_id)     REFERENCES rm_berkas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS rm_arsip_status (
  pasien_id      BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  status         ENUM('DIMUSNAHKAN') NOT NULL DEFAULT 'DIMUSNAHKAN',
  pemusnahan_id  BIGINT UNSIGNED NOT NULL,
  waktu          DATETIME     NOT NULL,
  CONSTRAINT fk_rmarsip_pasien     FOREIGN KEY (pasien_id)     REFERENCES pasien(id),
  CONSTRAINT fk_rmarsip_pemusnahan FOREIGN KEY (pemusnahan_id) REFERENCES rm_pemusnahan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
