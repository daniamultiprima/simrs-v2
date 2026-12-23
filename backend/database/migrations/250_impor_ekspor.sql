-- =============================================================================
-- 250 — IMPOR DATA MASSAL & EKSPOR SERVER
--   impor_log : riwayat impor (berkas, mode, uji coba/dry-run, hitungan hasil).
--               Detail per baris dikembalikan ke layar sebagai laporan hasil; jejak
--               siapa-mengimpor-apa juga tercatat di audit_log (aksi IMPOR / IMPOR_UJI).
--   Izin baru (src/config/permissions/impor.js): impor.lihat, impor.proses.
--   Untuk database yang sudah berjalan, izin diberikan ke peran bawaan terkait di sini;
--   instalasi baru mendapatkannya dari seed.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS impor_log (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis         VARCHAR(40)  NOT NULL COMMENT 'pasien | obat | layanan | icd10 | icd9cm | nakes | pegawai | pemasok | coa | saldo-awal',
  nama_berkas   VARCHAR(200) NOT NULL,
  format        VARCHAR(10)  NOT NULL COMMENT 'csv | xlsx',
  encoding      VARCHAR(20)  NULL COMMENT 'utf-8 | utf-8-bom | utf-16le | windows-1252 (CSV)',
  mode          VARCHAR(20)  NOT NULL DEFAULT 'tambah' COMMENT 'tambah | tambah_ubah',
  uji           TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = uji coba (dry-run), transaksi dibatalkan',
  total         INT          NOT NULL DEFAULT 0,
  tambah        INT          NOT NULL DEFAULT 0,
  ubah          INT          NOT NULL DEFAULT 0,
  lewati        INT          NOT NULL DEFAULT 0,
  gagal         INT          NOT NULL DEFAULT 0,
  status        VARCHAR(20)  NOT NULL COMMENT 'SELESAI | UJI_OK | DITOLAK | GAGAL',
  ringkasan     JSON         NULL,
  pengguna_id   BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_impor_log_jenis (jenis, created_at),
  CONSTRAINT fk_impor_log_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Izin impor untuk peran bawaan yang sudah ada (union, tidak menghapus izin lain).
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'impor.lihat')
 WHERE kode IN ('ADMIN', 'KEUANGAN', 'SDM', 'LOGISTIK', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"*"') AND NOT JSON_CONTAINS(izin, '"impor.lihat"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'impor.proses')
 WHERE kode IN ('ADMIN', 'KEUANGAN', 'SDM', 'LOGISTIK') AND NOT JSON_CONTAINS(izin, '"*"') AND NOT JSON_CONTAINS(izin, '"impor.proses"');
