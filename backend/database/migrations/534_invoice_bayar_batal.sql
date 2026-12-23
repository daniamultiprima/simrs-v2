-- =============================================================================
-- 534 — PEMBATALAN PEMBAYARAN INVOICE PENJAMIN
--
-- Pembayaran invoice yang salah catat (mis. nominal keliru, rekening salah) dapat
-- DIBATALKAN dari layar Invoice Penjamin (bukan dihapus — jejak audit tetap ada):
--   * sumber INVOICE            → jurnal Dr Kas / Cr Piutang dibalik, kartu piutang dipulihkan;
--   * sumber PENERIMAAN_PIUTANG → tautan dilepas saja (uang memang diterima & jurnalnya tetap),
--                                 penerimaan kembali muncul sebagai "belum ditautkan".
-- Invoice.dibayar & status dihitung ulang. Jurnal pembayaran invoice tidak boleh lagi
-- dibatalkan langsung dari menu Jurnal (kartu piutang & invoice tidak ikut pulih).
-- =============================================================================

ALTER TABLE invoice_penjamin_bayar
  ADD COLUMN dibatalkan_at DATETIME NULL COMMENT 'Diisi bila pembayaran dibatalkan (tidak dihitung di dibayar)' AFTER jurnal_id,
  ADD COLUMN dibatalkan_oleh BIGINT UNSIGNED NULL AFTER dibatalkan_at,
  ADD COLUMN alasan_batal VARCHAR(255) NULL AFTER dibatalkan_oleh;
