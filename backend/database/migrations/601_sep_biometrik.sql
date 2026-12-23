-- =============================================================================
-- 601 — GERBANG BIOMETRIK SEP (P1-12 ANALISIS-GAP-2026)
--
-- BPJS Kesehatan mewajibkan validasi biometrik peserta (sidik jari / FRISTA pengenalan wajah)
-- sebelum SEP diterbitkan untuk pelayanan tertentu; rawat inap peserta ≥ 17 tahun yang sadar
-- sejak 24-02-2025, rawat jalan bertahap per poli. Monev kepatuhan biometrik FKRTL dilakukan
-- BPJS (2026). Status dicek ke VClaim GET /SEP/FingerPrint/Peserta/{noka}/TglPelayanan/{tgl}.
--
-- sep_biometrik = log setiap penerbitan SEP yang melewati gerbang: status biometrik, keputusan
-- (LOLOS / PERINGATAN / PENGECUALIAN / DIBLOKIR / TIDAK_WAJIB), alasan pengecualian yang
-- didokumentasikan petugas, dan No. SEP yang terbit. Dipakai laporan kepatuhan harian per loket.
-- Baris tidak boleh dihapus (bukti kepatuhan).
-- =============================================================================

CREATE TABLE IF NOT EXISTS sep_biometrik (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NULL,
  pasien_id        BIGINT UNSIGNED NULL,
  unit_id          BIGINT UNSIGNED NULL COMMENT 'Unit pelayanan kunjungan',
  no_kartu         VARCHAR(13)  NOT NULL,
  tgl_pelayanan    DATE         NOT NULL,
  jns_pelayanan    CHAR(1)      NOT NULL COMMENT '1 rawat inap, 2 rawat jalan (VClaim)',
  poli_bpjs        VARCHAR(10)  NULL,
  umur             INT          NULL,
  wajib            TINYINT(1)   NOT NULL COMMENT 'Aturan RS mewajibkan biometrik untuk SEP ini',
  status_biometrik ENUM('VALID','BELUM','GAGAL_CEK','TIDAK_DICEK') NOT NULL,
  pesan_bpjs       VARCHAR(255) NULL,
  mode             VARCHAR(12)  NOT NULL COMMENT 'NONAKTIF | PERINGATAN | BLOKIR saat itu',
  keputusan        ENUM('LOLOS','PERINGATAN','PENGECUALIAN','DIBLOKIR','TIDAK_WAJIB') NOT NULL,
  alasan_kode      VARCHAR(30)  NULL,
  alasan_teks      VARCHAR(255) NULL,
  no_sep           VARCHAR(30)  NULL,
  pengguna_id      BIGINT UNSIGNED NULL COMMENT 'Petugas loket',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_sepbio_waktu (created_at),
  KEY idx_sepbio_kunjungan (kunjungan_id),
  KEY idx_sepbio_petugas (pengguna_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP TRIGGER IF EXISTS trg_sepbio_no_delete;
CREATE TRIGGER trg_sepbio_no_delete BEFORE DELETE ON sep_biometrik FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'sep_biometrik adalah bukti kepatuhan dan tidak boleh dihapus';
