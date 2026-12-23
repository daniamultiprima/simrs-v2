-- =============================================================================
--  120 — VERIFIKASI KEASLIAN DOKUMEN (QR code pada dokumen cetak)
-- =============================================================================
-- Setiap dokumen cetak (resume medis, hasil lab, surat, kwitansi, ...) bisa
-- membawa QR berisi URL /verifikasi/<token>. Siapa pun yang memindai (asuransi,
-- instansi, apotek) melihat ringkasan NON-SENSITIF & status keaslian dokumen.
-- Token acak 144-bit → tidak bisa ditebak / dienumerasi.
CREATE TABLE IF NOT EXISTS dokumen_verifikasi (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  token               VARCHAR(40)  NOT NULL UNIQUE,
  jenis               VARCHAR(40)  NOT NULL,
  ref_id              BIGINT UNSIGNED NOT NULL,
  ringkasan           JSON         NULL COMMENT 'Hanya untuk jenis generik; jenis inti dibangun live dari DB',
  dibuat_oleh         BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  kadaluarsa_at       DATETIME     NULL,
  dicabut_at          DATETIME     NULL,
  alasan_cabut        VARCHAR(255) NULL,
  jumlah_dilihat      INT UNSIGNED NOT NULL DEFAULT 0,
  terakhir_dilihat_at DATETIME     NULL,
  KEY idx_verif_ref (jenis, ref_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
