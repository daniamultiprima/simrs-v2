-- =============================================================================
-- 453 — JURNAL OTOMATIS PEMBAYARAN INVOICE PENJAMIN
--
-- Pembayaran invoice kolektif (asuransi/perusahaan) kini WAJIB memilih rekening
-- penerima → event piutang.invoice.bayar dijurnal: Dr Kas/Bank / Cr Piutang penjamin
-- (dialokasikan ke piutang tagihan-tagihan dalam invoice, urut tanggal).
--
-- Integrasi dengan Akuntansi → Piutang → Penerimaan (agar satu penerimaan tidak
-- tercatat dua kali):
--   * Penerimaan piutang atas tagihan yang ada di invoice otomatis membuat baris
--     pembayaran invoice bersumber PENERIMAAN_PIUTANG (tanpa jurnal baru).
--   * Penerimaan lama yang belum tertaut dapat DITAUTKAN dari layar invoice.
-- =============================================================================

ALTER TABLE invoice_penjamin_bayar
  ADD COLUMN rekening_id BIGINT UNSIGNED NULL COMMENT 'Rekening kas/bank penerima' AFTER referensi,
  ADD COLUMN sumber ENUM('INVOICE','PENERIMAAN_PIUTANG') NOT NULL DEFAULT 'INVOICE' COMMENT 'INVOICE = dicatat di menu invoice; PENERIMAAN_PIUTANG = tautan penerimaan di menu Piutang' AFTER rekening_id,
  ADD COLUMN jurnal_id BIGINT UNSIGNED NULL COMMENT 'Jurnal penerimaan (otomatis / penerimaan piutang yang ditautkan)' AFTER sumber,
  ADD KEY idx_invbayar_jurnal (jurnal_id),
  ADD CONSTRAINT fk_invbayar_rekening FOREIGN KEY (rekening_id) REFERENCES rekening_kas(id);

ALTER TABLE piutang_pembayaran
  ADD COLUMN invoice_bayar_id BIGINT UNSIGNED NULL COMMENT 'Baris pembayaran invoice penjamin yang mencakup penerimaan ini' AFTER pembayaran_id,
  ADD KEY idx_pp_invoice_bayar (invoice_bayar_id);
