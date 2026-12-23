-- =============================================================================
-- 720 — PEKERJA LATAR BER-KUNCI & OBSERVABILITAS (N2-32, N2-33)
--
-- Dasar: praktik operasi keandalan (ketersediaan RME — Permenkes 24/2022 Ps. 29: RME wajib
-- menjamin ketersediaan; ISO/IEC 27001:2022 A.8.16 pemantauan, A.8.14 redundansi).
--
--  pekerja_latar       status terakhir setiap pekerja latar (dipakai metrik Prometheus, panel
--                      Konsol Super Admin, dan alert "pekerja macet/gagal"). Diisi oleh
--                      core/pekerja.js setiap kali sebuah putaran selesai — lintas instans
--                      (instans mana pun yang memegang kunci GET_LOCK menulis barisnya).
--  observabilitas_alert  alert bawaan (antrean macet, pekerja gagal) — satu baris per kejadian;
--                      status AKTIF → PULIH. Mencegah notifikasi berulang (dedup per kode).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS pekerja_latar (
  nama             VARCHAR(60)  NOT NULL PRIMARY KEY,
  interval_detik   INT UNSIGNED NULL COMMENT 'Jadwal putaran (detik) — dasar deteksi pekerja macet',
  instans          VARCHAR(100) NULL COMMENT 'host:pid instans yang terakhir menjalankan',
  terakhir_mulai   DATETIME(3)  NULL,
  terakhir_selesai DATETIME(3)  NULL,
  terakhir_sukses  DATETIME(3)  NULL,
  terakhir_gagal   DATETIME(3)  NULL,
  galat_terakhir   VARCHAR(500) NULL,
  durasi_ms        INT UNSIGNED NULL COMMENT 'Durasi putaran terakhir',
  gagal_beruntun   INT UNSIGNED NOT NULL DEFAULT 0,
  jumlah_sukses    BIGINT UNSIGNED NOT NULL DEFAULT 0,
  jumlah_gagal     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS observabilitas_alert (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode            VARCHAR(80)  NOT NULL COMMENT 'mis. ANTREAN_SATUSEHAT, PEKERJA:notifikasi',
  tingkat         ENUM('PERINGATAN','KRITIS') NOT NULL DEFAULT 'PERINGATAN',
  status          ENUM('AKTIF','PULIH') NOT NULL DEFAULT 'AKTIF',
  judul           VARCHAR(150) NOT NULL,
  pesan           VARCHAR(500) NOT NULL,
  nilai           DECIMAL(14,2) NULL COMMENT 'Nilai terukur saat terakhir dievaluasi (mis. umur antrean menit)',
  mulai_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  terakhir_dicek  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dikirim_at      DATETIME     NULL COMMENT 'Notifikasi terakhir ke admin (ulang tiap N jam bila masih aktif)',
  pulih_at        DATETIME     NULL,
  KEY idx_alert_status (status, kode),
  KEY idx_alert_mulai (mulai_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Indeks untuk pekerja antrean BPJS (bpjs.antrean.js memindai task belum terkirim 3 hari terakhir
-- setiap 2 menit) dan metrik "antrean BPJS tertunda" — sebelumnya tanpa indeks (pindai penuh).
DROP PROCEDURE IF EXISTS _e720_tambah_indeks;
CREATE PROCEDURE _e720_tambah_indeks(IN p_tabel VARCHAR(64), IN p_indeks VARCHAR(64), IN p_ddl TEXT)
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_tabel)
     AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_tabel AND INDEX_NAME = p_indeks) THEN
    SET @ddl := p_ddl;
    PREPARE st FROM @ddl;
    EXECUTE st;
    DEALLOCATE PREPARE st;
  END IF;
END;
CALL _e720_tambah_indeks('kunjungan_waktu', 'idx_kwaktu_kirim_bpjs',
  'ALTER TABLE kunjungan_waktu ADD INDEX idx_kwaktu_kirim_bpjs (terkirim_bpjs, waktu)');
DROP PROCEDURE IF EXISTS _e720_tambah_indeks;
