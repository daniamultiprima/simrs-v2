-- =============================================================================
-- 450 — GABUNG DATA PASIEN GANDA (Master Patient Index / MPI)
--
-- Pasien yang sama terdaftar dua kali (No. RM ganda) digabung menjadi SATU rekam
-- medis. Data "duplikat" tidak dihapus fisik: ditandai terhapus (soft delete) dan
-- menunjuk ke pasien yang dipertahankan (digabung_ke_id) → halaman detail RM lama
-- otomatis diarahkan ke RM baru, pencarian No. RM lama tetap menemukan pasiennya.
--
-- Log penggabungan (siapa, kapan, snapshot kedua data, pilihan nilai, tabel yang
-- dipindah) bersifat APPEND-ONLY (trigger menolak UPDATE/DELETE).
-- =============================================================================

ALTER TABLE pasien
  ADD COLUMN digabung_ke_id BIGINT UNSIGNED NULL COMMENT 'Pasien tujuan bila data ini digabung (duplikat)' AFTER catatan,
  ADD COLUMN digabung_at    DATETIME        NULL AFTER digabung_ke_id,
  ADD KEY idx_pasien_digabung (digabung_ke_id);

CREATE TABLE IF NOT EXISTS pasien_gabung_log (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_tetap_id      BIGINT UNSIGNED NOT NULL COMMENT 'Pasien yang dipertahankan (survivor)',
  pasien_gabung_id     BIGINT UNSIGNED NOT NULL COMMENT 'Pasien duplikat yang digabungkan',
  no_rm_tetap          VARCHAR(20)  NOT NULL,
  no_rm_gabung         VARCHAR(20)  NOT NULL,
  alasan               VARCHAR(500) NOT NULL,
  snapshot_tetap       JSON         NOT NULL COMMENT 'Data pasien dipertahankan SEBELUM digabung (+ kontak)',
  snapshot_gabung      JSON         NOT NULL COMMENT 'Data pasien duplikat SEBELUM digabung (+ kontak)',
  hasil                JSON         NOT NULL COMMENT 'Data pasien dipertahankan SESUDAH digabung',
  pilihan              JSON         NULL     COMMENT 'Sumber nilai per field (TETAP / GABUNG)',
  pemindahan           JSON         NULL     COMMENT 'Jumlah baris dipindah per tabel + baris bentrok',
  peringatan           JSON         NULL     COMMENT 'Peringatan yang dikonfirmasi petugas (IHS berbeda, data rahasia, ...)',
  created_by           BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pgl_tetap (pasien_tetap_id),
  KEY idx_pgl_gabung (pasien_gabung_id),
  KEY idx_pgl_waktu (created_at),
  CONSTRAINT fk_pgl_tetap  FOREIGN KEY (pasien_tetap_id)  REFERENCES pasien(id),
  CONSTRAINT fk_pgl_gabung FOREIGN KEY (pasien_gabung_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

DROP TRIGGER IF EXISTS trg_pgl_no_update;
CREATE TRIGGER trg_pgl_no_update BEFORE UPDATE ON pasien_gabung_log FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pasien_gabung_log bersifat append-only';
DROP TRIGGER IF EXISTS trg_pgl_no_delete;
CREATE TRIGGER trg_pgl_no_delete BEFORE DELETE ON pasien_gabung_log FOR EACH ROW
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pasien_gabung_log bersifat append-only';

-- Pasangan yang sudah diperiksa petugas dan dinyatakan BUKAN orang yang sama
-- (mis. kembar dengan tanggal lahir sama) → tidak muncul lagi sebagai kandidat.
CREATE TABLE IF NOT EXISTS pasien_bukan_ganda (
  pasien_a_id  BIGINT UNSIGNED NOT NULL COMMENT 'id lebih kecil',
  pasien_b_id  BIGINT UNSIGNED NOT NULL COMMENT 'id lebih besar',
  alasan       VARCHAR(255) NULL,
  created_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (pasien_a_id, pasien_b_id),
  CONSTRAINT fk_pbg_a FOREIGN KEY (pasien_a_id) REFERENCES pasien(id),
  CONSTRAINT fk_pbg_b FOREIGN KEY (pasien_b_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Izin baru `pasien.gabung` → Admin RS & Rekam Medis (idempoten, tidak menghapus izin lain).
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pasien.gabung')
 WHERE kode IN ('ADMIN', 'REKAM_MEDIS')
   AND NOT JSON_CONTAINS(izin, JSON_QUOTE('pasien.gabung'))
   AND NOT JSON_CONTAINS(izin, JSON_QUOTE('*'));
