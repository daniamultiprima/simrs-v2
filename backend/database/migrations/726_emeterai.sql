-- =============================================================================
-- 726 — e-METERAI PADA KUITANSI & INVOICE PENJAMIN (N3-08)
--
-- Dasar: UU 10/2020 tentang Bea Meterai Ps. 3 ayat (2) huruf g — dokumen yang menyatakan
-- penerimaan uang dengan nominal LEBIH DARI Rp5.000.000 merupakan objek bea meterai (tarif tetap
-- Rp10.000, Ps. 5); PP 86/2021 (meterai elektronik, dibubuhkan lewat sistem Peruri/distributor resmi);
-- PMK 134/PMK.03/2021 (pembayaran bea meterai, meterai elektronik, kode unik/nomor seri).
--
-- Ambang nominal, tarif & jenis dokumen dapat dikonfigurasi (akuntansi_pengaturan kunci "emeterai").
-- Integrasi distributor resmi Peruri (INTEGRASI_DEF EMETERAI) NONAKTIF bawaan; tanpa integrasi dokumen
-- tetap ditandai "PERLU" dan UI menampilkan peringatan "perlu meterai" (dapat dibubuhi manual/tempel
-- lalu dicatat nomor serinya).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS emeterai_dokumen (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis_dokumen    ENUM('KUITANSI','INVOICE_PENJAMIN') NOT NULL,
  ref_id           BIGINT UNSIGNED NOT NULL COMMENT 'pembayaran.id (KUITANSI) / invoice_penjamin.id',
  nomor_dokumen    VARCHAR(40)   NOT NULL,
  tanggal_dokumen  DATE          NOT NULL,
  nominal          DECIMAL(16,2) NOT NULL,
  status           ENUM('PERLU','DIPROSES','TERBUBUH','GAGAL','DIBATALKAN') NOT NULL DEFAULT 'PERLU',
  cara             ENUM('INTEGRASI','MANUAL') NULL COMMENT 'INTEGRASI = lewat distributor Peruri; MANUAL = meterai dibubuhkan di luar SIMRS lalu dicatat',
  nomor_seri       VARCHAR(40)   NULL COMMENT 'Nomor seri / kode unik meterai elektronik',
  provider_ref     VARCHAR(100)  NULL,
  lampiran_id      BIGINT UNSIGNED NULL COMMENT 'PDF bermeterai (tabel lampiran, entitas emeterai_dokumen)',
  biaya            DECIMAL(12,2) NULL COMMENT 'Bea meterai yang dibukukan',
  jurnal_id        BIGINT UNSIGNED NULL,
  percobaan        SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  pesan_galat      VARCHAR(255)  NULL,
  diproses_by      BIGINT UNSIGNED NULL,
  diproses_at      DATETIME      NULL,
  terbubuh_at      DATETIME      NULL,
  catatan          VARCHAR(255)  NULL,
  created_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_emeterai_dok (jenis_dokumen, ref_id),
  UNIQUE KEY uq_emeterai_seri (nomor_seri),
  KEY idx_emeterai_status (status, tanggal_dokumen),
  CONSTRAINT fk_emeterai_jurnal FOREIGN KEY (jurnal_id) REFERENCES jurnal(id),
  CONSTRAINT chk_emeterai_nominal CHECK (nominal > 0 AND (biaya IS NULL OR biaya >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO akuntansi_pengaturan (kunci, nilai) VALUES
  ('emeterai', JSON_OBJECT('ambang', 5000000, 'tarif', 10000, 'kuitansi', TRUE, 'invoice_penjamin', TRUE, 'bukukan_biaya', TRUE));
