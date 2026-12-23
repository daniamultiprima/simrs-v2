-- =============================================================================
--  742 — TELE-EKSPERTISE ANTAR-RS (HUB–SPOKE / RS PENGAMPU–DIAMPU) (N3-03b)
--
--  Dasar: Permenkes 20/2019 (telemedisin antar fasyankes: teleradiologi, tele-EKG, tele-USG,
--  telekonsultasi klinis — faskes peminta & pemberi konsultasi, jawaban/ekspertise tercatat),
--  PP 28/2024 (telekesehatan), Permenkes 16/2024 (rujukan berbasis kompetensi & pengampuan),
--  program pengampuan KJSU/TeleNICU Kemenkes, UU 27/2022 PDP (minimisasi: identitas pasien ke mitra
--  hanya inisial, umur & jenis kelamin).
--
--  Mitra RS dapat:
--   - MANUAL : permintaan/jawaban dicatat petugas (dikirim lewat saluran lain yang disepakati);
--   - API    : sesama SIMRS v2 — protokol HTTP bertanda tangan HMAC-SHA256 per mitra (rahasia di brankas
--              terenkripsi APP_KEY), antrean kirim ulang (tele_outbox). Ini protokol SIMRS v2 sendiri,
--              BUKAN standar nasional (belum ada spesifikasi Kemenkes untuk tele-ekspertise antar-SIMRS).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS tele_mitra (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode         VARCHAR(30)  NOT NULL COMMENT 'Kode mitra di SIMRS ini (mis. kode RS Kemenkes mitra); dikirim mitra pada header X-Tele-Pengirim',
  kode_kami    VARCHAR(30)  NULL COMMENT 'Kode RS ini di sisi mitra (dikirim pada header X-Tele-Pengirim saat memanggil mitra)',
  nama         VARCHAR(150) NOT NULL,
  peran        ENUM('PENGAMPU','DIAMPU','KEDUANYA') NOT NULL DEFAULT 'PENGAMPU' COMMENT 'PENGAMPU = hub (dimintai ekspertise), DIAMPU = spoke',
  mode         ENUM('MANUAL','API') NOT NULL DEFAULT 'MANUAL',
  base_url     VARCHAR(255) NULL COMMENT 'URL dasar SIMRS mitra (mode API), mis. https://simrs.rs-mitra.id',
  rahasia      TEXT         NULL COMMENT 'Rahasia HMAC terenkripsi (vault.encryptSecret) — tidak pernah dikirim ke browser',
  layanan      VARCHAR(500) NULL COMMENT 'Layanan/spesialisasi pengampuan (mis. Kardiologi, Neonatologi)',
  kontak       VARCHAR(255) NULL,
  aktif        TINYINT(1)   NOT NULL DEFAULT 1,
  created_by   BIGINT UNSIGNED NULL,
  updated_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at   DATETIME     NULL,
  UNIQUE KEY uq_tmitra_kode (kode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tele_ekspertise (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_permintaan        VARCHAR(30)  NOT NULL UNIQUE,
  arah                 ENUM('KELUAR','MASUK') NOT NULL COMMENT 'KELUAR = RS ini meminta (spoke); MASUK = RS ini pengampu (hub)',
  mitra_id             BIGINT UNSIGNED NOT NULL,
  ref_mitra            VARCHAR(40)  NULL COMMENT 'ID permintaan di SIMRS mitra (mode API)',
  no_mitra             VARCHAR(40)  NULL COMMENT 'Nomor permintaan di sisi mitra',
  kunjungan_id         BIGINT UNSIGNED NULL COMMENT 'KELUAR: kunjungan pasien di RS ini',
  pasien_id            BIGINT UNSIGNED NULL COMMENT 'KELUAR: pasien RS ini (hak akses); MASUK: NULL (pasien bukan pasien RS ini)',
  konsul_id            BIGINT UNSIGNED NULL COMMENT 'KELUAR: konsul internal yang diteruskan ke RS pengampu',
  rujukan_id           BIGINT UNSIGNED NULL COMMENT 'KELUAR: rujukan yang dibuat atas rekomendasi pengampu',
  pasien_inisial       VARCHAR(10)  NULL,
  pasien_umur_tahun    SMALLINT UNSIGNED NULL,
  pasien_umur_hari     SMALLINT UNSIGNED NULL COMMENT 'Untuk bayi < 1 tahun (TeleNICU)',
  pasien_jk            ENUM('L','P') NULL,
  layanan              VARCHAR(120) NOT NULL COMMENT 'Layanan/spesialisasi yang dimintai ekspertise',
  urgensi              ENUM('BIASA','SEGERA','GAWAT') NOT NULL DEFAULT 'BIASA',
  pertanyaan           TEXT         NOT NULL,
  ringkasan_klinis     TEXT         NULL,
  diagnosa_kerja       VARCHAR(255) NULL,
  status               ENUM('DIKIRIM','DITERIMA','DITUNDA','STABILISASI','DITOLAK','DIJAWAB','SELESAI','BATAL') NOT NULL DEFAULT 'DIKIRIM',
  alasan_status        TEXT         NULL COMMENT 'Alasan tunda/tolak/batal atau instruksi stabilisasi',
  jawaban_temuan       TEXT         NULL,
  jawaban_rekomendasi  TEXT         NULL,
  saran_rujuk          TINYINT(1)   NOT NULL DEFAULT 0,
  peminta_nakes_id     BIGINT UNSIGNED NULL,
  peminta_nama         VARCHAR(150) NULL,
  penjawab_nakes_id    BIGINT UNSIGNED NULL,
  penjawab_nama        VARCHAR(150) NULL,
  status_at            DATETIME     NULL,
  dijawab_at           DATETIME     NULL,
  sinkron              ENUM('TIDAK_PERLU','MENUNGGU','TERKIRIM','GAGAL') NOT NULL DEFAULT 'TIDAK_PERLU',
  created_by           BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tek_ref (mitra_id, arah, ref_mitra),
  KEY idx_tek_status (arah, status, created_at),
  KEY idx_tek_kunjungan (kunjungan_id),
  CONSTRAINT fk_tek_mitra     FOREIGN KEY (mitra_id)     REFERENCES tele_mitra(id),
  CONSTRAINT fk_tek_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_tek_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_tek_konsul    FOREIGN KEY (konsul_id)    REFERENCES konsul(id),
  CONSTRAINT fk_tek_rujukan   FOREIGN KEY (rujukan_id)   REFERENCES rujukan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tele_ekspertise_lampiran (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ekspertise_id  BIGINT UNSIGNED NOT NULL,
  jenis          ENUM('LAB','RADIOLOGI','LAINNYA') NOT NULL,
  sumber_id      BIGINT UNSIGNED NULL COMMENT 'order_penunjang.id di RS peminta (KELUAR)',
  judul          VARCHAR(200) NOT NULL,
  isi            TEXT         NOT NULL COMMENT 'Ringkasan hasil (nilai/ekspertise) tanpa identitas pasien',
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_tekl (ekspertise_id),
  CONSTRAINT fk_tekl_ekspertise FOREIGN KEY (ekspertise_id) REFERENCES tele_ekspertise(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tele_ekspertise_log (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ekspertise_id  BIGINT UNSIGNED NOT NULL,
  status         VARCHAR(20)  NOT NULL,
  catatan        VARCHAR(1000) NULL,
  pelaku         VARCHAR(150) NULL COMMENT 'Nama petugas lokal atau "Mitra: <nama>"',
  pengguna_id    BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_teklog (ekspertise_id, id),
  CONSTRAINT fk_teklog_ekspertise FOREIGN KEY (ekspertise_id) REFERENCES tele_ekspertise(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tele_outbox (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ekspertise_id  BIGINT UNSIGNED NOT NULL,
  jenis          ENUM('PERMINTAAN','STATUS') NOT NULL,
  payload        JSON         NOT NULL,
  status         ENUM('MENUNGGU','TERKIRIM','GAGAL') NOT NULL DEFAULT 'MENUNGGU',
  percobaan      SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  berikutnya_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  galat          VARCHAR(500) NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  terkirim_at    DATETIME     NULL,
  KEY idx_tob_antre (status, berikutnya_at),
  KEY idx_tob_ekspertise (ekspertise_id),
  CONSTRAINT fk_tob_ekspertise FOREIGN KEY (ekspertise_id) REFERENCES tele_ekspertise(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
