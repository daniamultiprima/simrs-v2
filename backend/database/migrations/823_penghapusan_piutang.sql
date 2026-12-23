-- =============================================================================
-- 823 — PENGHAPUSAN / PENYELESAIAN PIUTANG (write-off & potongan bayar penjamin)
--
--  piutang_penghapusan: mengurangi sisa piutang TANPA uang masuk.
--    jenis SELISIH_PENJAMIN : penjamin membayar kurang dari tagihan (potongan tarif / item ditolak yang
--                              disepakati) → Dr POTONGAN.PENJAMIN (4-1903, kontra pendapatan) / Cr Piutang
--    jenis HAPUS_BUKU       : piutang tak tertagih → Dr CKPN.CADANGAN (1-1290, memakai cadangan yang sudah
--                              dibentuk) atau Dr CKPN.BEBAN (5-2401, langsung beban) / Cr Piutang
--  Nilai > batas (Pengaturan → Piutang) wajib DIAJUKAN lalu DISETUJUI pengguna lain (akuntansi.setujui).
--  Kartu piutang: piutang.dihapus bertambah (kolom sisa = nominal − terbayar − dihapus).
--  Invoice penjamin: invoice_penjamin.penyelesaian = Σ penghapusan POSTED atas piutang dalam invoice →
--  sisa invoice = total − dibayar − penyelesaian (tidak ditagih ulang).
--  Tidak berlaku untuk porsi PASIEN tagihan kasir (lewat kasir) & piutang klaim BPJS (lewat modul Klaim).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS piutang_penghapusan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_bukti        VARCHAR(30)  NOT NULL UNIQUE,
  piutang_id      BIGINT UNSIGNED NOT NULL,
  tanggal         DATE         NOT NULL,
  jumlah          DECIMAL(16,2) NOT NULL,
  jenis           ENUM('SELISIH_PENJAMIN','HAPUS_BUKU') NOT NULL,
  dibebankan      ENUM('POTONGAN','CADANGAN','BEBAN') NOT NULL COMMENT 'Akun debit: potongan pendapatan / cadangan CKPN / beban kerugian kredit',
  alasan          VARCHAR(255) NOT NULL,
  referensi       VARCHAR(80)  NULL COMMENT 'No. surat penolakan / berita acara / remitansi penjamin',
  status          ENUM('DIAJUKAN','POSTED','DITOLAK','DIBATALKAN') NOT NULL DEFAULT 'DIAJUKAN',
  jurnal_id       BIGINT UNSIGNED NULL COMMENT 'Jurnal penghapusan, atau jurnal penerimaan piutang bila potongan dicatat bersama penerimaan',
  diajukan_oleh   BIGINT UNSIGNED NULL,
  diajukan_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  disetujui_oleh  BIGINT UNSIGNED NULL,
  disetujui_at    DATETIME     NULL,
  catatan_review  VARCHAR(255) NULL,
  dibatalkan_oleh BIGINT UNSIGNED NULL,
  dibatalkan_at   DATETIME     NULL,
  alasan_batal    VARCHAR(255) NULL,
  KEY idx_php_piutang (piutang_id, status),
  KEY idx_php_status (status, tanggal),
  KEY idx_php_jurnal (jurnal_id),
  CONSTRAINT fk_php_piutang FOREIGN KEY (piutang_id) REFERENCES piutang(id),
  CONSTRAINT chk_php_jumlah CHECK (jumlah > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'invoice_penjamin' AND COLUMN_NAME = 'penyelesaian');
SET @sql := IF(@ada = 0, 'ALTER TABLE invoice_penjamin ADD COLUMN penyelesaian DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT ''Potongan / penghapusan piutang tagihan dalam invoice (Akuntansi → Piutang)'' AFTER dibayar', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---- Akun kontra pendapatan potongan penjamin (instalasi berjalan; DB baru dari coa.default.js) ----
INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '4-1903', 'Potongan Tagihan Penjamin', h.id, 4, 'PENDAPATAN', 'D', 'PENDAPATAN_USAHA', NULL, 'OPERASI', 0
  FROM akun h WHERE h.kode = '4-1' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '4-1903') x);

INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT 'POTONGAN.PENJAMIN', 0, a.id, 'Potongan / selisih bayar penjamin (asuransi, perusahaan) yang disepakati — kontra pendapatan'
  FROM akun a WHERE a.kode = '4-1903';

-- ---- Izin: ajukan penghapusan piutang (persetujuan memakai akuntansi.setujui) -------------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'piutang.hapus')
 WHERE kode = 'KEUANGAN' AND NOT JSON_CONTAINS(izin, '"piutang.hapus"') AND NOT JSON_CONTAINS(izin, '"*"');
