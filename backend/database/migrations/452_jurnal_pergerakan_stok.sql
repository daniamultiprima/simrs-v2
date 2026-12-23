-- =============================================================================
-- 452 — JURNAL OTOMATIS PERGERAKAN STOK
--
--   Pemakaian BMHP/alkes ke pasien (ditagihkan)  → Dr HPP BMHP/Alkes        / Cr Persediaan
--   Pemakaian barang oleh unit (tidak ditagihkan) → Dr Beban pemakaian (unit) / Cr Persediaan
--   Pemusnahan rusak / kedaluwarsa                → Dr Beban kerugian persediaan / Cr Persediaan
--   Stock opname: selisih kurang                  → Dr Beban selisih kurang  / Cr Persediaan
--                 selisih lebih                   → Dr Persediaan            / Cr Pendapatan selisih lebih
--   Transfer antar depo/gudang                    → hanya bila akun persediaan asal ≠ tujuan
--
-- Akun beban dapat diatur di Akuntansi → Master → Pemetaan Akun (kunci STOK.*),
-- termasuk pemetaan KHUSUS UNIT (mis. beban pemakaian BMHP IGD ≠ beban Poli).
-- =============================================================================

INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '5-1104', 'Beban Pemakaian BMHP & Barang Unit', h.id, 4, 'BEBAN', 'D', 'BEBAN_POKOK', 'POKOK_PELAYANAN', 'OPERASI', 0
  FROM akun h WHERE h.kode = '5-1' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '5-1104') x);

INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '5-3104', 'Beban Kerugian Persediaan Rusak / Kedaluwarsa', h.id, 4, 'BEBAN', 'D', 'BEBAN_LAIN', 'LAIN', 'OPERASI', 0
  FROM akun h WHERE h.kode = '5-3' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '5-3104') x);

INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '5-3105', 'Beban Selisih Kurang Persediaan (Stock Opname)', h.id, 4, 'BEBAN', 'D', 'BEBAN_LAIN', 'LAIN', 'OPERASI', 0
  FROM akun h WHERE h.kode = '5-3' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '5-3105') x);

INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '4-2103', 'Pendapatan Selisih Lebih Persediaan (Stock Opname)', h.id, 4, 'PENDAPATAN', 'K', 'PENDAPATAN_LAIN', NULL, 'OPERASI', 0
  FROM akun h WHERE h.kode = '4-2' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '4-2103') x);

INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT 'STOK.BEBAN_PEMAKAIAN', 0, a.id, 'Beban pemakaian BMHP/barang oleh unit (atur per unit bila perlu)' FROM akun a WHERE a.kode = '5-1104';
INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT 'STOK.BEBAN_RUSAK', 0, a.id, 'Pemusnahan persediaan rusak / kedaluwarsa' FROM akun a WHERE a.kode = '5-3104';
INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT 'STOK.SELISIH_KURANG', 0, a.id, 'Stock opname: fisik lebih kecil dari catatan' FROM akun a WHERE a.kode = '5-3105';
INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT 'STOK.SELISIH_LEBIH', 0, a.id, 'Stock opname: fisik lebih besar dari catatan' FROM akun a WHERE a.kode = '4-2103';

-- Penanda mutasi stok yang sudah dijurnal (idempotensi & rekonsiliasi). jurnal_id NULL =
-- diperiksa tetapi tidak perlu jurnal (mis. transfer antar depo dengan akun persediaan sama).
-- Sengaja TANPA foreign key agar pembersihan kartu stok (data uji/demo) tidak terhalang.
CREATE TABLE IF NOT EXISTS akuntansi_stok_jurnal (
  mutasi_id   BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  kategori    VARCHAR(20)  NOT NULL COMMENT 'BMHP_PASIEN | PEMAKAIAN_UNIT | PEMUSNAHAN | OPNAME | TRANSFER',
  jurnal_id   BIGINT UNSIGNED NULL,
  nilai       DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Nilai persediaan baris ini (qty × harga beli batch, bertanda)',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_asj_jurnal (jurnal_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
