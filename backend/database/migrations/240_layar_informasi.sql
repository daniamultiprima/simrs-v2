-- =============================================================================
--  240 — LAYAR INFORMASI PUBLIK (TV / signage)
--
--  Mendukung layar /display/* (antrean, farmasi, jadwal dokter, ketersediaan
--  kamar, informasi bergilir, IGD, gabungan). Data yang ditampilkan di layar
--  SELALU agregat / non-pribadi; tabel di bawah hanya menyimpan KONTEN yang
--  dikelola admin (slide, teks berjalan) dan PROFIL layar (opsi per TV).
-- =============================================================================

-- Slide / pengumuman yang diputar bergilir di layar informasi (& panel gabungan).
CREATE TABLE IF NOT EXISTS layar_slide (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  judul         VARCHAR(150) NOT NULL,
  jenis         ENUM('PENGUMUMAN','EDUKASI','INFO_OBAT','TARIF','JAM_KUNJUNG','GAMBAR','VIDEO') NOT NULL DEFAULT 'PENGUMUMAN',
  isi           TEXT         NULL COMMENT 'Teks polos (tanpa HTML), baris baru = paragraf',
  gambar_url    VARCHAR(255) NULL COMMENT 'Hanya /files/public/layar/... (unggahan aman)',
  video_url     VARCHAR(500) NULL COMMENT 'https publik (MP4/WEBM) atau YouTube (diputar via youtube-nocookie)',
  data          JSON         NULL COMMENT 'TARIF: { layanan_ids:[], baris:[{nama,harga,keterangan}] }',
  warna         ENUM('BRAND','INFO','SUKSES','PERINGATAN','BAHAYA') NOT NULL DEFAULT 'BRAND',
  durasi_detik  SMALLINT     NOT NULL DEFAULT 12,
  layar         JSON         NULL COMMENT 'Daftar layar tujuan, mis. ["informasi","antrean"]; NULL = semua',
  urutan        INT          NOT NULL DEFAULT 0,
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  mulai         DATETIME     NULL COMMENT 'Tampil mulai (opsional)',
  selesai       DATETIME     NULL COMMENT 'Tampil sampai (opsional)',
  created_by    BIGINT UNSIGNED NULL,
  updated_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at    DATETIME     NULL,
  KEY idx_layar_slide_aktif (aktif, deleted_at, urutan),
  CONSTRAINT chk_layar_slide_durasi CHECK (durasi_detik BETWEEN 3 AND 600)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Profil layar: satu baris per TV/monitor (opsi tersimpan, URL pendek /display/<jenis>?profil=<kode>).
CREATE TABLE IF NOT EXISTS layar_profil (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode          VARCHAR(40)  NOT NULL COMMENT 'slug huruf kecil, mis. lobi-utama',
  nama          VARCHAR(120) NOT NULL,
  jenis         ENUM('antrean','farmasi','jadwal-dokter','kamar','informasi','igd','gabungan') NOT NULL,
  opsi          JSON         NOT NULL COMMENT 'unit_ids, tema, interval_detik, panel, jenis_antrean, suara, teks, skala',
  lokasi        VARCHAR(120) NULL COMMENT 'Letak fisik TV (catatan admin)',
  aktif         TINYINT(1)   NOT NULL DEFAULT 1,
  created_by    BIGINT UNSIGNED NULL,
  updated_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_layar_profil_kode (kode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pengaturan umum layar (teks berjalan, tema, jam kunjung, dsb.) — satu baris per kunci.
CREATE TABLE IF NOT EXISTS layar_pengaturan (
  kunci         VARCHAR(40)  NOT NULL PRIMARY KEY,
  nilai         JSON         NOT NULL,
  updated_by    BIGINT UNSIGNED NULL,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Konten awal (contoh) agar layar informasi tidak kosong saat pertama dipasang.
INSERT INTO layar_slide (judul, jenis, isi, warna, durasi_detik, urutan)
SELECT * FROM (
  SELECT 'Selamat Datang' AS judul, 'PENGUMUMAN' AS jenis,
         'Terima kasih telah mempercayakan kesehatan Anda kepada kami.\nSilakan ambil nomor antrean di anjungan dan tunggu hingga nomor Anda dipanggil.' AS isi,
         'BRAND' AS warna, 12 AS durasi_detik, 10 AS urutan
  UNION ALL
  SELECT 'Cuci Tangan Pakai Sabun', 'EDUKASI',
         'Cuci tangan dengan sabun dan air mengalir minimal 20 detik:\nsebelum makan, setelah dari toilet, dan setelah menjenguk pasien.', 'SUKSES', 12, 20
  UNION ALL
  SELECT 'Obat Siap Diambil', 'INFO_OBAT',
         'Bila nomor Anda tampil pada layar farmasi dengan status "Siap diambil", silakan menuju loket penyerahan obat.\nTanyakan kepada apoteker cara minum dan efek samping obat Anda.', 'INFO', 12, 30
) AS awal
WHERE NOT EXISTS (SELECT 1 FROM layar_slide);
