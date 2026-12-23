-- =============================================================================
--  080 (lanjutan) — retur pembelian mengurangi hutang (nota debit pemasok)
-- =============================================================================
ALTER TABLE hutang
  DROP COLUMN sisa,
  ADD COLUMN retur DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Nota debit / retur pembelian' AFTER terbayar,
  ADD COLUMN sisa DECIMAL(16,2) AS (nominal - terbayar - retur) STORED;
