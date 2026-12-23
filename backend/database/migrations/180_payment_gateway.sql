-- =============================================================================
-- 180 · PEMBAYARAN ONLINE (PAYMENT GATEWAY: MIDTRANS, XENDIT, STRIPE — QRIS & LINK)
--
-- Pasien membayar tagihan lewat QRIS / halaman pembayaran provider (dari layar
-- kasir maupun portal pasien). Setelah provider mengonfirmasi LUNAS (webhook
-- terverifikasi + cek ulang status ke API provider), sistem mencatatnya lewat
-- jalur pembayaran kasir yang SAMA (kuitansi, event pembayaran.dibuat, jurnal).
--
-- Kredensial TIDAK disimpan di sini — Super Admin mengisinya di Konsol Sistem →
-- Integrasi (tabel `integrasi`, terenkripsi AES-256-GCM). Lihat docs/PEMBAYARAN-ONLINE.md.
-- =============================================================================

-- ---- 1. Metode pembayaran baru: GATEWAY (semua pembayaran lewat payment gateway) ----
-- Dipisah dari QRIS mesin EDC agar rekonsiliasi dengan laporan settlement provider mudah.
ALTER TABLE pembayaran
  MODIFY metode ENUM('TUNAI','DEBIT','KREDIT','TRANSFER','QRIS','GATEWAY') NOT NULL;

-- ---- 2. Transaksi pembayaran online -------------------------------------------
CREATE TABLE IF NOT EXISTS pembayaran_online (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  provider            ENUM('MIDTRANS','XENDIT','STRIPE') NOT NULL,
  order_id            VARCHAR(50)  NOT NULL COMMENT 'ID unik buatan SIMRS yang dikirim ke provider',
  tagihan_id          BIGINT UNSIGNED NOT NULL,
  pembayaran_id       BIGINT UNSIGNED NULL COMMENT 'Pembayaran kasir yang tercatat saat LUNAS',
  jumlah              DECIMAL(14,2) NOT NULL COMMENT 'Dihitung server dari sisa tagihan (bukan dari klien)',
  mata_uang           CHAR(3)      NOT NULL DEFAULT 'IDR',
  metode              ENUM('QRIS','LINK') NOT NULL COMMENT 'QRIS = QR tampil di layar; LINK = halaman pembayaran provider',
  saluran             VARCHAR(40)  NULL COMMENT 'Saluran aktual dari provider (qris, gopay, bca_va, card, ...)',
  status              ENUM('MENUNGGU','DIBAYAR','KEDALUWARSA','DIBATALKAN','GAGAL','PERLU_TINJAU') NOT NULL DEFAULT 'MENUNGGU',
  status_provider     VARCHAR(40)  NULL,
  ref_provider        VARCHAR(100) NULL COMMENT 'transaction_id / payment_request_id / session id',
  ref_provider_2      VARCHAR(100) NULL COMMENT 'Ref tambahan (payment_id Xendit, payment_intent Stripe)',
  qr_string           TEXT         NULL COMMENT 'Isi QRIS (dirender sendiri jadi gambar QR di browser)',
  qr_url              VARCHAR(500) NULL COMMENT 'URL gambar QR dari provider (diproksikan server, tidak di-hotlink)',
  redirect_url        VARCHAR(1000) NULL COMMENT 'Halaman pembayaran provider',
  kedaluwarsa_at      DATETIME     NOT NULL,
  dibayar_at          DATETIME     NULL,
  dicek_at            DATETIME     NULL COMMENT 'Terakhir cek status ke API provider (pembatas polling)',
  sumber              ENUM('KASIR','PORTAL') NOT NULL,
  dibuat_oleh         BIGINT UNSIGNED NULL COMMENT 'Pengguna kasir (sumber KASIR)',
  pasien_id           BIGINT UNSIGNED NULL COMMENT 'Pasien portal (sumber PORTAL)',
  catatan             VARCHAR(255) NULL COMMENT 'Alasan gagal / perlu tinjau',
  webhook_terakhir    JSON         NULL COMMENT 'Isi webhook terakhir TANPA tanda tangan/rahasia',
  webhook_terakhir_at DATETIME     NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_po_order (order_id),
  UNIQUE KEY uq_po_ref (provider, ref_provider),
  UNIQUE KEY uq_po_pembayaran (pembayaran_id),
  KEY idx_po_tagihan (tagihan_id, status),
  KEY idx_po_status (status, kedaluwarsa_at),
  KEY idx_po_created (created_at),
  CONSTRAINT fk_po_tagihan    FOREIGN KEY (tagihan_id)    REFERENCES tagihan(id),
  CONSTRAINT fk_po_pembayaran FOREIGN KEY (pembayaran_id) REFERENCES pembayaran(id),
  CONSTRAINT chk_po_jumlah    CHECK (jumlah > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- 3. Akuntansi: akun kliring payment gateway ---------------------------------
-- Dana dari provider masuk ke saldo merchant dulu (settlement T+1 dst.), jadi dicatat
-- di "Kas Transit Payment Gateway" lalu dipindah ke bank saat settlement (jurnal kas-bank).
-- Hanya bila bagan akun sudah dimuat (database baru: dimuat dari coa.default.js).
INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, arus_kas, is_header)
SELECT '1-1121', 'Kas Transit Payment Gateway (QRIS/VA Online)', h.id, 4, 'ASET', 'D', 'ASET_LANCAR', 'KAS', 0
  FROM akun h
 WHERE h.kode = '1-11'
   AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '1-1121') x);

INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT 'KAS.GATEWAY', 0, a.id, 'Penerimaan kasir lewat payment gateway (Midtrans/Xendit/Stripe)'
  FROM akun a WHERE a.kode = '1-1121';

INSERT IGNORE INTO rekening_kas (kode, nama, jenis, akun_id)
SELECT 'GATEWAY', 'Kas Transit Payment Gateway', 'BANK', a.id
  FROM akun a WHERE a.kode = '1-1121';
