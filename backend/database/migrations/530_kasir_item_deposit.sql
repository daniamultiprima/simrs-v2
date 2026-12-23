-- =============================================================================
-- 530 — KASIR: ITEM MANUAL · DEPOSIT / UANG MUKA PASIEN · OVERRIDE KONTRAK
--
--  1. Item tagihan manual oleh kasir (izin kasir.item): dipilih dari master layanan/tarif
--     (termasuk item ADMINISTRASI), qty + alasan wajib, tercatat siapa yang menambah.
--     ref_tipe = 'kasir_manual' (ref_id NULL) → bisa dihapus kasir selama tagihan TERBUKA.
--  2. Deposit / uang muka pasien (terutama rawat inap):
--       terima  → Dr Kas/Bank (per metode)      / Cr Uang Muka Pasien (liabilitas)
--       pakai   → pembayaran metode DEPOSIT     : Dr Uang Muka Pasien / Cr Piutang pasien
--       refund  → diajukan kasir, DISETUJUI petugas lain (kasir.deposit_setuju):
--                 Dr Uang Muka Pasien / Cr Kas/Bank
--  3. Tanggungan / diskon diisi MANUAL pada penjamin berkontrak: finalisasi tidak lagi
--     menimpanya diam-diam — kasir memilih "terapkan kontrak" atau "pertahankan manual"
--     (dengan alasan, diaudit).
-- =============================================================================

-- ---- 1. Item manual -----------------------------------------------------------
ALTER TABLE tagihan_item
  ADD COLUMN layanan_id BIGINT UNSIGNED NULL COMMENT 'Master layanan (item manual kasir)' AFTER ref_id,
  ADD COLUMN alasan_manual VARCHAR(255) NULL COMMENT 'Alasan item ditambahkan manual oleh kasir' AFTER waktu,
  ADD COLUMN created_by BIGINT UNSIGNED NULL COMMENT 'Pengguna yang menambah item manual' AFTER alasan_manual,
  ADD KEY idx_titem_layanan (layanan_id);

-- ---- 3. Override kontrak --------------------------------------------------------
ALTER TABLE tagihan
  ADD COLUMN penyesuaian_manual TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = diskon/tanggungan diubah manual kasir (penjamin berkontrak)' AFTER dibayar,
  ADD COLUMN kontrak_dilewati_alasan VARCHAR(255) NULL COMMENT 'Alasan mempertahankan nilai manual saat finalisasi (kontrak tidak diterapkan)' AFTER penyesuaian_manual;

-- ---- 2. Deposit -----------------------------------------------------------------
ALTER TABLE pembayaran
  MODIFY metode ENUM('TUNAI','DEBIT','KREDIT','TRANSFER','QRIS','GATEWAY','DEPOSIT') NOT NULL;

CREATE TABLE IF NOT EXISTS deposit_pasien (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_transaksi    VARCHAR(30)  NOT NULL UNIQUE,
  pasien_id       BIGINT UNSIGNED NOT NULL,
  kunjungan_id    BIGINT UNSIGNED NULL COMMENT 'Kunjungan terkait (mis. rawat inap) — informasi',
  jenis           ENUM('TERIMA','PAKAI','REFUND') NOT NULL,
  status          ENUM('SAH','MENUNGGU','DITOLAK','BATAL') NOT NULL DEFAULT 'SAH' COMMENT 'REFUND menunggu persetujuan = MENUNGGU (saldo sudah dicadangkan)',
  metode          ENUM('TUNAI','TRANSFER','QRIS') NULL COMMENT 'TERIMA / REFUND',
  jumlah          DECIMAL(14,2) NOT NULL,
  referensi       VARCHAR(60)  NULL,
  keterangan      VARCHAR(255) NULL,
  tagihan_id      BIGINT UNSIGNED NULL COMMENT 'PAKAI: tagihan yang dibayar',
  pembayaran_id   BIGINT UNSIGNED NULL COMMENT 'PAKAI: baris pembayaran metode DEPOSIT',
  dibuat_oleh     BIGINT UNSIGNED NOT NULL,
  waktu           DATETIME     NOT NULL,
  disetujui_oleh  BIGINT UNSIGNED NULL,
  disetujui_at    DATETIME     NULL,
  alasan_tolak    VARCHAR(255) NULL,
  dibatalkan_at   DATETIME     NULL,
  alasan_batal    VARCHAR(255) NULL,
  KEY idx_deposit_pasien (pasien_id, status),
  KEY idx_deposit_waktu (waktu),
  KEY idx_deposit_status (status, jenis),
  UNIQUE KEY uq_deposit_pembayaran (pembayaran_id),
  CONSTRAINT fk_deposit_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_deposit_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_deposit_tagihan FOREIGN KEY (tagihan_id) REFERENCES tagihan(id),
  CONSTRAINT fk_deposit_pembayaran FOREIGN KEY (pembayaran_id) REFERENCES pembayaran(id),
  CONSTRAINT fk_deposit_pembuat FOREIGN KEY (dibuat_oleh) REFERENCES pengguna(id),
  CONSTRAINT chk_deposit_jumlah CHECK (jumlah > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Akun liabilitas uang muka pasien + pemetaan (instalasi berjalan; DB baru dimuat dari coa.default.js).
INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '2-1602', 'Uang Muka / Deposit Pasien', h.id, 4, 'LIABILITAS', 'K', 'LIABILITAS_PENDEK', NULL, 'OPERASI', 0
  FROM akun h WHERE h.kode = '2-1' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '2-1602') x);
INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT 'UANG_MUKA.PASIEN', 0, a.id, 'Deposit / uang muka pasien (liabilitas sampai dipakai membayar tagihan atau dikembalikan)' FROM akun a WHERE a.kode = '2-1602';
INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT 'KAS.DEPOSIT', 0, a.id, 'Pembayaran tagihan memakai deposit: Dr Uang muka pasien / Cr Piutang pasien' FROM akun a WHERE a.kode = '2-1602';

-- Izin baru untuk peran bawaan (union, idempoten).
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kasir.item')
 WHERE kode = 'KASIR' AND NOT JSON_CONTAINS(izin, '"kasir.item"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kasir.deposit')
 WHERE kode = 'KASIR' AND NOT JSON_CONTAINS(izin, '"kasir.deposit"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kasir.deposit_setuju')
 WHERE kode = 'KEUANGAN' AND NOT JSON_CONTAINS(izin, '"kasir.deposit_setuju"') AND NOT JSON_CONTAINS(izin, '"*"');
-- Model akses 470 (docs/KEAMANAN.md §2.2a): izin baru peran pelayanan (KASIR) juga untuk ADMIN.
-- (kasir.deposit_setuju TIDAK — milik Keuangan, pemisahan tugas.) Instalasi yang sudah menjalankan
-- versi awal 530 menerima hibah yang sama lewat 531.
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kasir.item')
 WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"kasir.item"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kasir.deposit')
 WHERE kode = 'ADMIN' AND NOT JSON_CONTAINS(izin, '"kasir.deposit"') AND NOT JSON_CONTAINS(izin, '"*"');
