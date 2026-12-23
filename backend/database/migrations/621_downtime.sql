-- =============================================================================
-- 621 — MODE DOWNTIME SIMRS (STARKES KMK 1596/2024 MRMIK 13.1)
--
-- Prosedur saat SIMRS tidak tersedia (terencana / tidak terencana):
--  * downtime_kejadian       log gangguan (mulai, selesai, sebab, dampak, tiket provider),
--                            bukti (lampiran entitas 'downtime_kejadian'), checklist pemulihan.
--                            Bukti gangguan dipakai juga sebagai dasar pengecualian dokumen
--                            klaim elektronik (SEB 2026 "No EMR No Claim").
--  * downtime_snapshot       snapshot baca-saja BERKALA (sensus rawat inap, pasien aktif, obat
--                            aktif, alergi, jadwal) — disimpan TERENKRIPSI AES-256-GCM di disk
--                            (kunci turunan APP_KEY), diunduh petugas berwenang sebagai berkas
--                            HTML terenkripsi frasa sandi (dibuka luring di browser).
--  * downtime_snapshot_unduh log siapa mengunduh snapshot (data pribadi spesifik!).
--  * input_susulan           penanda data yang diinput SETELAH sistem pulih (waktu asli
--                            pelayanan + alasan + kejadian downtime) — "input susulan".
-- Tabel baru saja. Idempoten.
-- =============================================================================

CREATE TABLE IF NOT EXISTS downtime_kejadian (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_kejadian      VARCHAR(30)  NOT NULL UNIQUE,
  jenis            ENUM('TERENCANA','TIDAK_TERENCANA') NOT NULL,
  cakupan          ENUM('SIMRS_TOTAL','SEBAGIAN_MODUL','JARINGAN','LISTRIK','SERVER_DATABASE','INTEGRASI_EKSTERNAL','PERANGKAT') NOT NULL,
  sistem_terdampak VARCHAR(255) NULL COMMENT 'mis. Seluruh SIMRS / VClaim BPJS / SATUSEHAT / jaringan Gedung B',
  unit_terdampak   VARCHAR(255) NULL,
  mulai_at         DATETIME     NOT NULL,
  selesai_at       DATETIME     NULL,
  rencana_selesai_at DATETIME   NULL COMMENT 'Untuk downtime terencana',
  sebab            VARCHAR(1000) NULL,
  dampak           VARCHAR(1000) NULL,
  tindakan         VARCHAR(2000) NULL,
  tiket_provider   VARCHAR(120) NULL COMMENT 'No. tiket ISP / vendor / BPJS / Kemenkes sebagai bukti',
  status           ENUM('BERLANGSUNG','PULIH','DITUTUP') NOT NULL DEFAULT 'BERLANGSUNG',
  checklist        JSON         NULL COMMENT '[{kode, label, selesai, oleh, waktu, catatan}] checklist pemulihan',
  dilaporkan_by    BIGINT UNSIGNED NULL,
  ditutup_by       BIGINT UNSIGNED NULL,
  ditutup_at       DATETIME     NULL,
  catatan_tutup    VARCHAR(1000) NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_dtk_status (status, mulai_at),
  KEY idx_dtk_mulai (mulai_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS downtime_snapshot (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sumber         ENUM('TERJADWAL','MANUAL') NOT NULL,
  berkas         VARCHAR(255) NOT NULL COMMENT 'Path relatif di UPLOAD_DIR/private/downtime (terenkripsi)',
  ukuran         INT UNSIGNED NOT NULL,
  sha256         CHAR(64)     NOT NULL COMMENT 'Sidik isi JSON asli (sebelum enkripsi)',
  ringkasan      JSON         NOT NULL COMMENT 'Jumlah baris per bagian',
  durasi_ms      INT UNSIGNED NULL,
  dibuat_by      BIGINT UNSIGNED NULL,
  dihapus_at     DATETIME     NULL COMMENT 'Berkas dihapus oleh rotasi retensi',
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dts_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS downtime_snapshot_unduh (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  snapshot_id  BIGINT UNSIGNED NOT NULL,
  pengguna_id  BIGINT UNSIGNED NOT NULL,
  alasan       VARCHAR(255) NOT NULL,
  ip           VARCHAR(45)  NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dtsu (snapshot_id),
  KEY idx_dtsu_pengguna (pengguna_id, created_at),
  CONSTRAINT fk_dtsu_snapshot FOREIGN KEY (snapshot_id) REFERENCES downtime_snapshot(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS input_susulan (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kejadian_id    BIGINT UNSIGNED NOT NULL,
  entitas        VARCHAR(60)  NOT NULL,
  entitas_id     VARCHAR(64)  NULL,
  aksi           VARCHAR(20)  NOT NULL COMMENT 'CREATE / UPDATE (dari jejak audit) atau MANUAL',
  waktu_asli     DATETIME     NULL COMMENT 'Waktu pelayanan sebenarnya (saat downtime)',
  alasan         VARCHAR(255) NOT NULL,
  di_luar_periode TINYINT(1)  NOT NULL DEFAULT 0 COMMENT '1 = waktu asli di luar rentang kejadian',
  request_id     VARCHAR(64)  NULL,
  dicatat_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_susulan (kejadian_id, entitas, entitas_id, aksi, request_id),
  KEY idx_susulan_entitas (entitas, entitas_id),
  CONSTRAINT fk_susulan_kejadian FOREIGN KEY (kejadian_id) REFERENCES downtime_kejadian(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
