-- =============================================================================
-- 280 — PEMULASARAAN JENAZAH (Instalasi Forensik & Pemulasaraan Jenazah)
--
--   jenazah_slot      lemari pendingin / meja / ruang semayam (okupansi dihitung
--                     dari register berstatus DISIMPAN / DIPULASARA)
--   jenazah           register jenazah: dari pasien meninggal di RS (otomatis saat
--                     pemulangan "Meninggal"), DOA, atau kiriman luar (boleh tanpa
--                     identitas — dicatat ciri-cirinya). Menautkan surat kematian
--                     yang sudah ada di modul Surat (tidak menduplikasi).
--   jenazah_layanan   layanan pemulasaraan yang ditagihkan (tarif dari master layanan)
--
-- Alur status: DITERIMA → DISIMPAN ⇄ DIPULASARA → DISERAHKAN  (BATAL hanya dari DITERIMA)
-- Serah terima ditahan selama permintaan visum/otopsi penyidik belum selesai.
-- CATATAN: jenazah TIDAK boleh ditahan karena tagihan belum lunas — serah terima
-- tidak memeriksa status pembayaran.
-- Tabel baru saja; tidak mengubah tabel bersama. Idempoten.
-- =============================================================================

CREATE TABLE IF NOT EXISTS jenazah_slot (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode        VARCHAR(20)  NOT NULL UNIQUE,
  nama        VARCHAR(80)  NOT NULL,
  jenis       ENUM('LEMARI_PENDINGIN','MEJA','RUANG_SEMAYAM') NOT NULL DEFAULT 'LEMARI_PENDINGIN',
  kondisi     ENUM('BAIK','PERAWATAN','RUSAK') NOT NULL DEFAULT 'BAIK',
  keterangan  VARCHAR(255) NULL,
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jenazah (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_register          VARCHAR(30)  NOT NULL UNIQUE COMMENT 'JNZ-YYYYMMDD-0001',
  asal                 ENUM('RAWAT_INAP','IGD','RAWAT_JALAN','DOA','KIRIMAN_LUAR') NOT NULL,
  pasien_id            BIGINT UNSIGNED NULL COMMENT 'NULL = jenazah tanpa identitas / bukan pasien RS',
  kunjungan_id         BIGINT UNSIGNED NULL UNIQUE COMMENT 'Kunjungan saat meninggal (satu register per kunjungan)',
  identitas_diketahui  TINYINT(1)   NOT NULL DEFAULT 1,
  nama                 VARCHAR(150) NOT NULL COMMENT 'Nama pasien / nama sementara (mis. "Mr. X")',
  jenis_kelamin        ENUM('L','P','TIDAK_DIKETAHUI') NOT NULL DEFAULT 'TIDAK_DIKETAHUI',
  perkiraan_umur       VARCHAR(30)  NULL,
  ciri_ciri            TEXT         NULL COMMENT 'Ciri fisik, pakaian, tanda khusus (jenazah tanpa identitas)',
  agama                VARCHAR(40)  NULL COMMENT 'Untuk tata cara pemulasaraan',
  waktu_meninggal      DATETIME     NULL,
  waktu_diterima       DATETIME     NOT NULL,
  pengantar            VARCHAR(150) NULL COMMENT 'Nama / instansi pengantar (DOA, kiriman luar)',
  asal_instansi        VARCHAR(150) NULL COMMENT 'RS / Polsek / instansi pengirim',
  surat_kematian_id    BIGINT UNSIGNED NULL COMMENT 'Tautan ke surat KET_KEMATIAN (modul Surat)',
  status               ENUM('DITERIMA','DISIMPAN','DIPULASARA','DISERAHKAN','BATAL') NOT NULL DEFAULT 'DITERIMA',
  slot_id              BIGINT UNSIGNED NULL,
  masuk_slot_at        DATETIME     NULL,
  keluar_slot_at       DATETIME     NULL,
  -- Forensik (visum et repertum / otopsi atas permintaan penyidik)
  forensik_jenis       ENUM('TIDAK','VISUM_LUAR','OTOPSI') NOT NULL DEFAULT 'TIDAK',
  forensik_status      ENUM('TIDAK_ADA','DIMINTA','SELESAI') NOT NULL DEFAULT 'TIDAK_ADA',
  penyidik_instansi    VARCHAR(150) NULL,
  penyidik_no_surat    VARCHAR(80)  NULL,
  penyidik_tgl_surat   DATE         NULL,
  forensik_selesai_at  DATETIME     NULL,
  forensik_catatan     VARCHAR(500) NULL,
  -- Penagihan
  penagihan            ENUM('KUNJUNGAN','TERPISAH') NOT NULL DEFAULT 'TERPISAH',
  tagihan_id           BIGINT UNSIGNED NULL COMMENT 'Tagihan terpisah (jenazah luar / keluarga bayar terpisah)',
  -- Serah terima
  serah_at             DATETIME     NULL,
  penerima_nama        VARCHAR(150) NULL,
  penerima_nik         CHAR(16)     NULL,
  penerima_hubungan    VARCHAR(40)  NULL,
  penerima_hp          VARCHAR(20)  NULL,
  penerima_alamat      VARCHAR(255) NULL,
  tujuan               VARCHAR(255) NULL COMMENT 'Rumah duka / tempat pemakaman',
  transportasi         ENUM('AMBULANS_RS','MOBIL_JENAZAH_LUAR','KENDARAAN_KELUARGA','LAINNYA') NULL,
  ambulans_keterangan  VARCHAR(120) NULL COMMENT 'No. polisi / referensi armada ambulans jenazah',
  barang_titipan       VARCHAR(500) NULL COMMENT 'Barang milik almarhum yang ikut diserahkan',
  petugas_serah_id     BIGINT UNSIGNED NULL,
  catatan              VARCHAR(500) NULL,
  alasan_batal         VARCHAR(255) NULL,
  created_by           BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_jenazah_status (status, waktu_diterima),
  KEY idx_jenazah_slot (slot_id, status),
  KEY idx_jenazah_pasien (pasien_id),
  CONSTRAINT fk_jenazah_pasien    FOREIGN KEY (pasien_id)         REFERENCES pasien(id),
  CONSTRAINT fk_jenazah_kunjungan FOREIGN KEY (kunjungan_id)      REFERENCES kunjungan(id),
  CONSTRAINT fk_jenazah_surat     FOREIGN KEY (surat_kematian_id) REFERENCES surat(id),
  CONSTRAINT fk_jenazah_slot      FOREIGN KEY (slot_id)           REFERENCES jenazah_slot(id),
  CONSTRAINT fk_jenazah_tagihan   FOREIGN KEY (tagihan_id)        REFERENCES tagihan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jenazah_layanan (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenazah_id   BIGINT UNSIGNED NOT NULL,
  layanan_id   BIGINT UNSIGNED NOT NULL,
  waktu        DATETIME     NOT NULL,
  qty          DECIMAL(8,2) NOT NULL DEFAULT 1,
  tarif        DECIMAL(14,2) NOT NULL COMMENT 'Snapshot tarif',
  tagihan_id   BIGINT UNSIGNED NOT NULL,
  pelaksana    VARCHAR(120) NULL,
  catatan      VARCHAR(255) NULL,
  created_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at   DATETIME     NULL,
  KEY idx_jl_jenazah (jenazah_id),
  CONSTRAINT fk_jl_jenazah FOREIGN KEY (jenazah_id) REFERENCES jenazah(id),
  CONSTRAINT fk_jl_layanan FOREIGN KEY (layanan_id) REFERENCES layanan(id),
  CONSTRAINT fk_jl_tagihan FOREIGN KEY (tagihan_id) REFERENCES tagihan(id),
  CONSTRAINT chk_jl_qty CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Layanan pemulasaraan bawaan (kode JNZ-*). Tarif diatur RS di Master → Tarif.
INSERT IGNORE INTO layanan (kode, nama, kategori) VALUES
  ('JNZ-MANDI',    'Memandikan jenazah',                          'LAINNYA'),
  ('JNZ-KAFAN',    'Mengkafani / merias jenazah (sesuai agama)',  'LAINNYA'),
  ('JNZ-AWET',     'Pengawetan jenazah (formalin / embalming)',   'LAINNYA'),
  ('JNZ-PETI',     'Peti jenazah',                                'LAINNYA'),
  ('JNZ-SIMPAN',   'Penyimpanan lemari pendingin (per hari)',     'LAINNYA'),
  ('JNZ-VISUM',    'Visum et repertum jenazah (pemeriksaan luar)','LAINNYA'),
  ('JNZ-OTOPSI',   'Otopsi / bedah mayat forensik',               'LAINNYA');

INSERT IGNORE INTO jenazah_slot (kode, nama, jenis) VALUES
  ('LP-01', 'Lemari pendingin 1', 'LEMARI_PENDINGIN'),
  ('LP-02', 'Lemari pendingin 2', 'LEMARI_PENDINGIN'),
  ('LP-03', 'Lemari pendingin 3', 'LEMARI_PENDINGIN'),
  ('LP-04', 'Lemari pendingin 4', 'LEMARI_PENDINGIN'),
  ('MJ-01', 'Meja pemulasaraan 1', 'MEJA');
