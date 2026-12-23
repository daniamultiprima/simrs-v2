-- =============================================================================
-- 824 — PERSETUJUAN BERBASIS NILAI (maker–checker) untuk transaksi keuangan
--
--  Batas per jenis diatur di Akuntansi → Master → Pengaturan (kunci `persetujuan`, 0 = nonaktif):
--    KAS_KELUAR   : transaksi kas/bank KELUAR (Kas & Bank)                  → penyetuju: akuntansi.setujui
--    BAYAR_HUTANG : pembayaran utang pemasok                                → penyetuju: akuntansi.setujui
--    PO_LOGISTIK  : penerbitan purchase order logistik (total PO)           → penyetuju: logistik.setujui
--    DISKON_KASIR : diskon tagihan pasien oleh kasir (nilai diskon rupiah)  → penyetuju: kasir.diskon_setuju
--  Di atas batas, aksi TIDAK dijalankan; dibuat pengajuan berisi data aksi. Saat disetujui (oleh pengguna LAIN),
--  aksi aslinya dijalankan dengan validasi ulang (periode, sisa utang, status PO/tagihan) — gagal → tetap DIAJUKAN.
--  Satu objek (utang / PO / tagihan) hanya boleh punya satu pengajuan menunggu (kunci_aktif UNIQUE).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS persetujuan_nilai (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_pengajuan   VARCHAR(30)  NOT NULL UNIQUE,
  jenis          ENUM('KAS_KELUAR','BAYAR_HUTANG','PO_LOGISTIK','DISKON_KASIR') NOT NULL,
  ref_tipe       VARCHAR(40)  NULL,
  ref_id         BIGINT UNSIGNED NULL,
  nominal        DECIMAL(16,2) NOT NULL,
  batas          DECIMAL(16,2) NOT NULL COMMENT 'Batas yang berlaku saat diajukan',
  ringkasan      VARCHAR(255) NOT NULL,
  data           JSON         NOT NULL COMMENT 'Isian aksi yang dijalankan saat disetujui',
  status         ENUM('DIAJUKAN','DISETUJUI','DITOLAK','DIBATALKAN') NOT NULL DEFAULT 'DIAJUKAN',
  diajukan_oleh  BIGINT UNSIGNED NOT NULL,
  diajukan_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  diputus_oleh   BIGINT UNSIGNED NULL,
  diputus_at     DATETIME     NULL,
  catatan        VARCHAR(255) NULL,
  hasil          JSON         NULL COMMENT 'Hasil aksi (no. bukti, jurnal, dst.)',
  kunci_aktif    VARCHAR(100) AS (IF(status = 'DIAJUKAN' AND ref_id IS NOT NULL, CONCAT(jenis, ':', ref_tipe, ':', ref_id), NULL)) STORED,
  UNIQUE KEY uq_pn_aktif (kunci_aktif),
  KEY idx_pn_status (status, jenis, diajukan_at),
  KEY idx_pn_ref (ref_tipe, ref_id),
  CONSTRAINT chk_pn_nominal CHECK (nominal > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Izin baru: persetujuan diskon kasir (supervisor kasir / keuangan).
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kasir.diskon_setuju')
 WHERE kode = 'KEUANGAN' AND NOT JSON_CONTAINS(izin, '"kasir.diskon_setuju"') AND NOT JSON_CONTAINS(izin, '"*"');
