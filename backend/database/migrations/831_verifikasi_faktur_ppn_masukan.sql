-- =============================================================================
-- 831 — VERIFIKASI FAKTUR PEMASOK (PENCOCOKAN 3 ARAH) & PPN MASUKAN (akuntansi/faktur-pemasok.js)
--
--  PENCOCOKAN 3 ARAH : faktur/tagihan pemasok dicocokkan per baris dengan penerimaan barang (qty diterima) dan
--                      PO (harga net). Ditagih > diterima → ditolak (minta faktur pengganti). Selisih harga/qty/
--                      pembulatan di dalam toleransi → COCOK; di luar toleransi → SELISIH, wajib disetujui
--                      pengguna LAIN (akuntansi.setujui). Selisih yang disetujui/ditoleransi dijurnal:
--                      Dr/Cr Selisih Harga Pembelian ↔ Cr/Dr Utang usaha, dan nilai utang mengikuti tagihan.
--                      Opsi: utang dari penerimaan PO baru boleh dibayar setelah fakturnya COCOK/DISETUJUI.
--  PPN MASUKAN       : default RS (jasa kesehatan dibebaskan PPN) TIDAK mengkreditkan PPN masukan → PPN masuk harga
--                      perolehan persediaan (perilaku lama). RS PKP yang punya penyerahan kena pajak boleh menyalakan
--                      pengaturan `pembelian.ppn_masukan_dikreditkan` → PPN penerimaan dicatat Dr PPN Masukan,
--                      persediaan sebesar DPP. Flag disimpan per penerimaan (retur memakai perlakuan penerimaannya).
--                      No. & tanggal faktur pajak dicatat saat verifikasi → laporan PPN masukan per masa.
-- =============================================================================
SET NAMES utf8mb4;

-- ---- faktur_pemasok: hasil pencocokan & faktur pajak ---------------------------------------------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'faktur_pemasok' AND column_name = 'status_cocok');
SET @sql := IF(@ada = 0, "ALTER TABLE faktur_pemasok
  ADD COLUMN status_cocok     ENUM('BELUM','COCOK','SELISIH','DISETUJUI') NOT NULL DEFAULT 'BELUM' AFTER status,
  ADD COLUMN dpp_grn          DECIMAL(16,2) NULL COMMENT 'Nilai penerimaan (harga PO) sebelum penyesuaian tagihan' AFTER status_cocok,
  ADD COLUMN ppn_grn          DECIMAL(16,2) NULL AFTER dpp_grn,
  ADD COLUMN total_grn        DECIMAL(16,2) NULL AFTER ppn_grn,
  ADD COLUMN dpp_tagih        DECIMAL(16,2) NULL COMMENT 'Sesuai faktur/tagihan pemasok' AFTER total_grn,
  ADD COLUMN ppn_tagih        DECIMAL(16,2) NULL AFTER dpp_tagih,
  ADD COLUMN total_tagih      DECIMAL(16,2) NULL AFTER ppn_tagih,
  ADD COLUMN penyesuaian      DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'total_tagih − total_grn yang sudah dibukukan' AFTER total_tagih,
  ADD COLUMN ringkasan_cocok  JSON NULL COMMENT 'Temuan pencocokan per baris' AFTER penyesuaian,
  ADD COLUMN no_faktur_pajak  VARCHAR(30) NULL AFTER ringkasan_cocok,
  ADD COLUMN tgl_faktur_pajak DATE NULL AFTER no_faktur_pajak,
  ADD COLUMN catatan_cocok    VARCHAR(255) NULL AFTER tgl_faktur_pajak,
  ADD COLUMN diverifikasi_oleh BIGINT UNSIGNED NULL AFTER catatan_cocok,
  ADD COLUMN diverifikasi_at  DATETIME NULL AFTER diverifikasi_oleh,
  ADD COLUMN diputus_oleh     BIGINT UNSIGNED NULL AFTER diverifikasi_at,
  ADD COLUMN diputus_at       DATETIME NULL AFTER diputus_oleh,
  ADD COLUMN jurnal_selisih_id BIGINT UNSIGNED NULL AFTER diputus_at,
  ADD KEY idx_fp_cocok (status_cocok),
  ADD KEY idx_fp_fpajak (tgl_faktur_pajak)", 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

CREATE TABLE IF NOT EXISTS faktur_pemasok_item (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  faktur_id          BIGINT UNSIGNED NOT NULL,
  penerimaan_item_id BIGINT UNSIGNED NOT NULL,
  qty_terima         DECIMAL(12,2) NOT NULL,
  harga_po           DECIMAL(16,2) NOT NULL COMMENT 'Harga net PO (setelah diskon, sebelum PPN)',
  qty_tagih          DECIMAL(12,2) NOT NULL,
  harga_tagih        DECIMAL(16,2) NOT NULL COMMENT 'Harga net di faktur (setelah diskon, sebelum PPN)',
  subtotal_tagih     DECIMAL(16,2) NOT NULL,
  temuan             VARCHAR(255) NULL,
  UNIQUE KEY uq_fpi (faktur_id, penerimaan_item_id),
  CONSTRAINT fk_fpi_faktur FOREIGN KEY (faktur_id) REFERENCES faktur_pemasok(id),
  CONSTRAINT chk_fpi_qty CHECK (qty_tagih >= 0 AND harga_tagih >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Nilai penerimaan asli (sebelum penyesuaian) untuk faktur lama.
UPDATE faktur_pemasok SET dpp_grn = dpp, ppn_grn = ppn, total_grn = total WHERE total_grn IS NULL;

-- ---- logistik_penerimaan: perlakuan PPN saat diterima --------------------------------------------------------
SET @ada := (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'logistik_penerimaan' AND column_name = 'ppn_dikreditkan');
SET @sql := IF(@ada = 0, "ALTER TABLE logistik_penerimaan ADD COLUMN ppn_dikreditkan TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = PPN dicatat sebagai PPN Masukan (bukan harga perolehan)' AFTER total", 'SELECT 1');
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;

-- ---- Akun & pemetaan -----------------------------------------------------------------------------------------
INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '1-1404', 'PPN Masukan', h.id, 4, 'ASET', 'D', 'ASET_LANCAR', NULL, 'OPERASI', 0
  FROM akun h WHERE h.kode = '1-1' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '1-1404') x);
INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '5-3107', 'Selisih Harga Pembelian (Verifikasi Faktur)', h.id, 4, 'BEBAN', 'D', 'BEBAN_LAIN', 'LAIN', 'OPERASI', 0
  FROM akun h WHERE h.kode = '5-3' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '5-3107') x);

INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT m.kunci, 0, a.id, m.ket FROM (
  SELECT 'PAJAK.PPN_MASUKAN' AS kunci, '1-1404' AS kode, 'PPN masukan yang dapat dikreditkan (hanya bila pengaturan pembelian.ppn_masukan_dikreditkan aktif)' AS ket
  UNION ALL SELECT 'PEMBELIAN.SELISIH_HARGA', '5-3107', 'Selisih tagihan pemasok vs nilai penerimaan (harga PO) yang disetujui saat verifikasi faktur'
) m JOIN akun a ON a.kode = m.kode AND a.is_header = 0;
