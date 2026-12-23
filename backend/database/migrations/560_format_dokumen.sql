-- =============================================================================
-- 560 — FORMAT DOKUMEN & EKSPOR (per rumah sakit, diatur Super Admin)
--
-- Override format setiap dokumen cetak (kertas, orientasi, margin, font, kop, judul, baris
-- kepala/kaki, tanda tangan, bagian opsional, label) dan setiap ekspor data (pola nama berkas,
-- baris identitas RS, kolom, format angka/tanggal, pemisah CSV). Nilai disimpan JARANG —
-- hanya field yang berbeda dari bawaan registri (backend/src/config/dokumen/*.js).
--   jenis DOKUMEN : kode = kode dokumen registri (mis. resume, kwitansi)
--   jenis EKSPOR  : kode = kode dataset/laporan/ekspor browser; "_semua" = default semua ekspor
-- Izin baru pengaturan.format_dokumen → Admin RS (Super Admin memegang "*").
-- =============================================================================
CREATE TABLE IF NOT EXISTS format_dokumen (
  id          INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  jenis       ENUM('DOKUMEN', 'EKSPOR') NOT NULL,
  kode        VARCHAR(80)     NOT NULL,
  nilai       JSON            NOT NULL,
  versi       INT UNSIGNED    NOT NULL DEFAULT 1,
  updated_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_format_dokumen (jenis, kode)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pengaturan.format_dokumen')
 WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"pengaturan.format_dokumen"') AND NOT JSON_CONTAINS(izin, '"*"');
