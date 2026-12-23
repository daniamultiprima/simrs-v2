-- =============================================================================
-- 822 — SHIFT KASIR · SETORAN KAS · SELISIH KAS · BUKTI KAS (BKM/BKK/TRF)
--
--  1. kasir_shift: kasir membuka shift (modal awal = uang kembalian di laci, CATATAN saja — uangnya
--     sudah bagian saldo akun kas kasir, jadi tidak dijurnal), menutup shift dengan HITUNG FISIK.
--       kas sistem = modal awal + tunai masuk (pembayaran, deposit) − tunai keluar (pembatalan,
--                    refund deposit, pengembalian dana, penggantian obat) di shift itu
--       selisih    = fisik − kas sistem → dijurnal saat tutup:
--                    kurang: Dr KAS.SELISIH_KURANG (5-3106)  / Cr KAS.TUNAI
--                    lebih : Dr KAS.TUNAI                    / Cr KAS.SELISIH_LEBIH (4-2104)
--     Setoran ke bank = transaksi kas TRANSFER (rekening kas kasir → rekening bank): Dr Bank / Cr Kas.
--     Satu kasir hanya boleh punya SATU shift BUKA (kolom virtual buka_kasir_id UNIQUE).
--  2. Setiap transaksi kasir dicap shift_id (shift BUKA milik pengguna saat transaksi) → laporan shift
--     tidak bergantung jam. Pembatalan dicap batal_shift_id (shift yang mengeluarkan uangnya).
--  3. transaksi_kas: penerima/penyetor & referensi untuk bukti kas, tautan shift (setoran).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS kasir_shift (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_shift         VARCHAR(30)  NOT NULL UNIQUE,
  kasir_id         BIGINT UNSIGNED NOT NULL,
  loket            VARCHAR(60)  NULL COMMENT 'Nama loket / tempat kasir (informasi)',
  status           ENUM('BUKA','TUTUP','DISETOR') NOT NULL DEFAULT 'BUKA',
  buka_kasir_id    BIGINT UNSIGNED AS (IF(status = 'BUKA', kasir_id, NULL)) VIRTUAL COMMENT 'UNIQUE: satu shift BUKA per kasir',
  modal_awal       DECIMAL(14,2) NOT NULL DEFAULT 0,
  dibuka_at        DATETIME     NOT NULL,
  catatan_buka     VARCHAR(255) NULL,
  ditutup_at       DATETIME     NULL,
  ditutup_oleh     BIGINT UNSIGNED NULL,
  sistem_tunai     DECIMAL(14,2) NULL COMMENT 'Kas sistem saat tutup (termasuk modal awal)',
  fisik_tunai      DECIMAL(14,2) NULL COMMENT 'Hasil hitung fisik saat tutup',
  selisih          DECIMAL(14,2) NULL COMMENT 'fisik − sistem (negatif = kurang)',
  pecahan          JSON         NULL COMMENT 'Rincian hitung per pecahan {"100000": 3, ...}',
  ringkasan        JSON         NULL COMMENT 'Snapshot ringkasan saat tutup (per metode, jumlah transaksi)',
  catatan_tutup    VARCHAR(255) NULL,
  jurnal_selisih_id BIGINT UNSIGNED NULL,
  setoran_kas_id   BIGINT UNSIGNED NULL COMMENT 'transaksi_kas TRANSFER kas → bank',
  disetor_at       DATETIME     NULL,
  disetor_oleh     BIGINT UNSIGNED NULL,
  UNIQUE KEY uq_shift_buka (buka_kasir_id),
  KEY idx_shift_kasir (kasir_id, dibuka_at),
  KEY idx_shift_status (status, dibuka_at),
  CONSTRAINT fk_shift_kasir FOREIGN KEY (kasir_id) REFERENCES pengguna(id),
  CONSTRAINT chk_shift_modal CHECK (modal_awal >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Kolom cap shift & indeks (idempoten: cek information_schema) ----------------
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pembayaran' AND COLUMN_NAME = 'shift_id');
SET @sql := IF(@ada = 0, 'ALTER TABLE pembayaran ADD COLUMN shift_id BIGINT UNSIGNED NULL COMMENT ''Shift kasir saat pembayaran diterima''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pembayaran' AND COLUMN_NAME = 'batal_shift_id');
SET @sql := IF(@ada = 0, 'ALTER TABLE pembayaran ADD COLUMN batal_shift_id BIGINT UNSIGNED NULL COMMENT ''Shift yang mengembalikan uang saat dibatalkan''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pembayaran' AND COLUMN_NAME = 'dibatalkan_oleh');
SET @sql := IF(@ada = 0, 'ALTER TABLE pembayaran ADD COLUMN dibatalkan_oleh BIGINT UNSIGNED NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'deposit_pasien' AND COLUMN_NAME = 'shift_id');
SET @sql := IF(@ada = 0, 'ALTER TABLE deposit_pasien ADD COLUMN shift_id BIGINT UNSIGNED NULL COMMENT ''TERIMA: shift penerima / REFUND: shift yang menyerahkan uang''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'deposit_pasien' AND COLUMN_NAME = 'batal_shift_id');
SET @sql := IF(@ada = 0, 'ALTER TABLE deposit_pasien ADD COLUMN batal_shift_id BIGINT UNSIGNED NULL', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'resep_kekosongan' AND COLUMN_NAME = 'bayar_shift_id');
SET @sql := IF(@ada = 0, 'ALTER TABLE resep_kekosongan ADD COLUMN bayar_shift_id BIGINT UNSIGNED NULL COMMENT ''Shift kasir yang menyerahkan penggantian''', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transaksi_kas' AND COLUMN_NAME = 'pihak');
SET @sql := IF(@ada = 0, 'ALTER TABLE transaksi_kas ADD COLUMN pihak VARCHAR(120) NULL COMMENT ''Diterima dari / dibayarkan kepada'' AFTER keterangan', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transaksi_kas' AND COLUMN_NAME = 'referensi');
SET @sql := IF(@ada = 0, 'ALTER TABLE transaksi_kas ADD COLUMN referensi VARCHAR(60) NULL COMMENT ''No. cek / slip setoran / referensi transfer'' AFTER pihak', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transaksi_kas' AND COLUMN_NAME = 'shift_id');
SET @sql := IF(@ada = 0, 'ALTER TABLE transaksi_kas ADD COLUMN shift_id BIGINT UNSIGNED NULL COMMENT ''Setoran shift kasir'' AFTER referensi', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pembayaran' AND INDEX_NAME = 'idx_bayar_shift');
SET @sql := IF(@ada = 0, 'ALTER TABLE pembayaran ADD KEY idx_bayar_shift (shift_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pembayaran' AND INDEX_NAME = 'idx_bayar_batal_shift');
SET @sql := IF(@ada = 0, 'ALTER TABLE pembayaran ADD KEY idx_bayar_batal_shift (batal_shift_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'deposit_pasien' AND INDEX_NAME = 'idx_deposit_shift');
SET @sql := IF(@ada = 0, 'ALTER TABLE deposit_pasien ADD KEY idx_deposit_shift (shift_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'deposit_pasien' AND INDEX_NAME = 'idx_deposit_batal_shift');
SET @sql := IF(@ada = 0, 'ALTER TABLE deposit_pasien ADD KEY idx_deposit_batal_shift (batal_shift_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'resep_kekosongan' AND INDEX_NAME = 'idx_kekosongan_shift');
SET @sql := IF(@ada = 0, 'ALTER TABLE resep_kekosongan ADD KEY idx_kekosongan_shift (bayar_shift_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'transaksi_kas' AND INDEX_NAME = 'idx_tk_shift');
SET @sql := IF(@ada = 0, 'ALTER TABLE transaksi_kas ADD KEY idx_tk_shift (shift_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---- Akun & pemetaan selisih kas (instalasi berjalan; DB baru dari coa.default.js) ----
INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '5-3106', 'Beban Selisih Kurang Kas Kasir', h.id, 4, 'BEBAN', 'D', 'BEBAN_LAIN', 'LAIN', 'OPERASI', 0
  FROM akun h WHERE h.kode = '5-3' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '5-3106') x);
INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '4-2104', 'Pendapatan Selisih Lebih Kas Kasir', h.id, 4, 'PENDAPATAN', 'K', 'PENDAPATAN_LAIN', NULL, 'OPERASI', 0
  FROM akun h WHERE h.kode = '4-2' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '4-2104') x);

INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT m.kunci, 0, a.id, m.ket FROM (
  SELECT 'KAS.SELISIH_KURANG' AS kunci, '5-3106' AS kode, 'Selisih kurang kas saat tutup shift kasir (ubah ke piutang karyawan bila dibebankan ke kasir)' AS ket
  UNION ALL SELECT 'KAS.SELISIH_LEBIH', '4-2104', 'Selisih lebih kas saat tutup shift kasir'
) m JOIN akun a ON a.kode = m.kode;

-- ---- Izin: kelola shift semua kasir (supervisor/keuangan) -------------------------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'kasir.shift_kelola')
 WHERE kode = 'KEUANGAN' AND NOT JSON_CONTAINS(izin, '"kasir.shift_kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
