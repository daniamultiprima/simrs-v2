-- =============================================================================
--  030 — FARMASI: penerimaan barang (goods receipt) ke gudang / depo.
--  Detail pergerakan stok tetap tercatat di stok_mutasi (ref_tipe='PENERIMAAN').
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS penerimaan_barang (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_penerimaan  VARCHAR(30)  NOT NULL UNIQUE COMMENT 'mis. TRM-20261103-0001',
  depo_id        BIGINT UNSIGNED NOT NULL COMMENT 'Unit FARMASI penerima',
  tanggal        DATE         NOT NULL,
  no_faktur      VARCHAR(60)  NULL,
  supplier       VARCHAR(150) NULL COMMENT 'PBF / distributor',
  total          DECIMAL(16,2) NOT NULL DEFAULT 0,
  catatan        VARCHAR(255) NULL,
  created_by     BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_penerimaan_tanggal (depo_id, tanggal),
  CONSTRAINT fk_penerimaan_depo FOREIGN KEY (depo_id) REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS penerimaan_barang_item (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penerimaan_id    BIGINT UNSIGNED NOT NULL,
  barang_id        BIGINT UNSIGNED NOT NULL,
  no_batch         VARCHAR(40)  NOT NULL,
  expired_at       DATE         NULL,
  qty              DECIMAL(12,2) NOT NULL,
  harga_beli       DECIMAL(14,2) NOT NULL DEFAULT 0,
  subtotal         DECIMAL(16,2) AS (qty * harga_beli) STORED,
  KEY idx_pitem_barang (barang_id),
  CONSTRAINT fk_pitem_penerimaan FOREIGN KEY (penerimaan_id) REFERENCES penerimaan_barang(id) ON DELETE CASCADE,
  CONSTRAINT fk_pitem_barang     FOREIGN KEY (barang_id)     REFERENCES barang(id),
  CONSTRAINT chk_pitem_qty CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tautan resep → nomor antrean farmasi (resep rawat jalan & penjualan bebas).
ALTER TABLE resep
  ADD COLUMN antrean_id BIGINT UNSIGNED NULL COMMENT 'Nomor antrean farmasi (RJ / penjualan bebas)' AFTER depo_id,
  ADD CONSTRAINT fk_resep_antrean FOREIGN KEY (antrean_id) REFERENCES antrean(id) ON DELETE SET NULL;
