-- =============================================================================
-- 451 — UBAH PENJAMIN / SEP SETELAH PENDAFTARAN
--
-- Riwayat perubahan data jaminan kunjungan (penjamin, hak kelas, No. kartu,
-- No. rujukan, No. SEP) beserta alasan, petugas, dan dampaknya pada tagihan
-- yang masih terbuka (harga obat per jenis penjamin dihitung ulang).
-- Append-only: koreksi berikutnya dicatat sebagai baris baru.
-- =============================================================================

CREATE TABLE IF NOT EXISTS kunjungan_penjamin_riwayat (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id  BIGINT UNSIGNED NOT NULL,
  sebelum       JSON         NOT NULL COMMENT 'Nilai lama (penjamin_id, kelas_hak_id, no_kartu, no_rujukan, no_sep, perujuk)',
  sesudah       JSON         NOT NULL COMMENT 'Nilai baru',
  alasan        VARCHAR(255) NOT NULL,
  tagihan_id    BIGINT UNSIGNED NULL,
  harga_ulang   JSON         NULL COMMENT 'Ringkasan hitung ulang tagihan (total lama/baru, item berubah)',
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_kpr_kunjungan (kunjungan_id, created_at),
  CONSTRAINT fk_kpr_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP TRIGGER IF EXISTS trg_kpr_no_update;
CREATE TRIGGER trg_kpr_no_update BEFORE UPDATE ON kunjungan_penjamin_riwayat FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'kunjungan_penjamin_riwayat bersifat append-only';
DROP TRIGGER IF EXISTS trg_kpr_no_delete;
CREATE TRIGGER trg_kpr_no_delete BEFORE DELETE ON kunjungan_penjamin_riwayat FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'kunjungan_penjamin_riwayat bersifat append-only';
