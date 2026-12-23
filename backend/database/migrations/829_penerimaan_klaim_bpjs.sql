-- =============================================================================
-- 829 — PENERIMAAN KLAIM BPJS: CICILAN, UANG MUKA KLAIM (UMK), DENDA KETERLAMBATAN (akuntansi/klaim-penerimaan.js)
--
--  PENERIMAAN    : satu transfer BPJS ke satu rekening = satu bukti (PKB) = satu jurnal (sumber PENERIMAAN_KLAIM):
--                    Dr kas-bank (uang diterima) + Dr Uang Muka Klaim BPJS (UMK yang diperhitungkan)
--                    Cr piutang klaim per klaim (cicilan) + Cr Pendapatan denda keterlambatan
--                  Klaim yang LUNAS (dibayar penuh sebesar nominal disetujui, atau ditandai pelunasan akhir) →
--                  sisa piutang dihapus ke SELISIH_KLAIM di jurnal yang sama, piutang LUNAS & status klaim DIBAYAR
--                  (posting otomatis KLAIM_DIBAYAR melewati piutang yang sudah lunas → tidak dobel).
--  UANG MUKA     : UMK dari BPJS (Dr kas-bank / Cr Uang Muka Klaim BPJS, liabilitas) dipotongkan pada penerimaan
--                  berikutnya (FIFO) — dicatat di klaim_penerimaan_umk.
--  DENDA         : ganti rugi keterlambatan (Perpres 82/2018) per Berita Acara → klaim_ba.denda_diterima diisi
--                  dari penerimaan (tidak lagi diketik manual bila sudah dibukukan).
--  BATAL         : jurnal dibalik, kartu piutang & status klaim dipulihkan (DIBAYAR → LAYAK), UMK & denda BA
--                  dipulihkan. Hanya penerimaan TERAKHIR per klaim / UMK yang belum dipakai yang bisa dibatalkan.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS klaim_penerimaan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_bukti         VARCHAR(30)  NOT NULL UNIQUE,
  jenis            ENUM('PELUNASAN','UANG_MUKA') NOT NULL,
  tanggal          DATE         NOT NULL,
  rekening_id      BIGINT UNSIGNED NOT NULL,
  nominal          DECIMAL(16,2) NOT NULL COMMENT 'Uang yang masuk ke rekening',
  total_klaim      DECIMAL(16,2) NOT NULL DEFAULT 0,
  total_denda      DECIMAL(16,2) NOT NULL DEFAULT 0,
  potong_uang_muka DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'UMK yang diperhitungkan pada penerimaan ini',
  terpakai         DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Jenis UANG_MUKA: bagian yang sudah dipotongkan',
  sisa_uang_muka   DECIMAL(16,2) AS (IF(jenis = 'UANG_MUKA' AND status = 'AKTIF', nominal - terpakai, 0)) STORED,
  referensi        VARCHAR(80)  NULL COMMENT 'No. SP2D / remitansi BPJS',
  keterangan       VARCHAR(255) NULL,
  jurnal_id        BIGINT UNSIGNED NULL,
  status           ENUM('AKTIF','BATAL') NOT NULL DEFAULT 'AKTIF',
  batal_at         DATETIME     NULL,
  batal_oleh       BIGINT UNSIGNED NULL,
  alasan_batal     VARCHAR(255) NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_kp_tanggal (tanggal),
  KEY idx_kp_jenis (jenis, status),
  KEY idx_kp_jurnal (jurnal_id),
  CONSTRAINT fk_kp_rek FOREIGN KEY (rekening_id) REFERENCES rekening_kas(id),
  CONSTRAINT chk_kp_nominal CHECK (nominal >= 0 AND terpakai >= 0 AND terpakai <= nominal)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS klaim_penerimaan_rinci (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penerimaan_id         BIGINT UNSIGNED NOT NULL,
  klaim_id              BIGINT UNSIGNED NOT NULL,
  piutang_id            BIGINT UNSIGNED NOT NULL,
  akun_id               BIGINT UNSIGNED NOT NULL COMMENT 'Akun piutang yang dikredit (dicek ulang saat batal)',
  jumlah                DECIMAL(16,2) NOT NULL,
  lunas                 TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = pelunasan akhir (klaim → DIBAYAR)',
  selisih               DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Sisa piutang yang dihapus ke SELISIH_KLAIM (+ = kurang bayar)',
  piutang_pembayaran_id BIGINT UNSIGNED NULL,
  batal                 TINYINT(1)   NOT NULL DEFAULT 0,
  KEY idx_kpr_penerimaan (penerimaan_id),
  KEY idx_kpr_klaim (klaim_id, batal),
  CONSTRAINT fk_kpr_pen FOREIGN KEY (penerimaan_id) REFERENCES klaim_penerimaan(id),
  CONSTRAINT fk_kpr_klaim FOREIGN KEY (klaim_id) REFERENCES klaim(id),
  CONSTRAINT fk_kpr_piutang FOREIGN KEY (piutang_id) REFERENCES piutang(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS klaim_penerimaan_denda (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penerimaan_id BIGINT UNSIGNED NOT NULL,
  ba_id         BIGINT UNSIGNED NULL COMMENT 'NULL = denda tanpa rincian BA',
  jumlah        DECIMAL(16,2) NOT NULL,
  batal         TINYINT(1)   NOT NULL DEFAULT 0,
  KEY idx_kpd_pen (penerimaan_id),
  KEY idx_kpd_ba (ba_id, batal),
  CONSTRAINT fk_kpd_pen FOREIGN KEY (penerimaan_id) REFERENCES klaim_penerimaan(id),
  CONSTRAINT fk_kpd_ba FOREIGN KEY (ba_id) REFERENCES klaim_ba(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS klaim_penerimaan_umk (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  penerimaan_id BIGINT UNSIGNED NOT NULL COMMENT 'Penerimaan pelunasan yang memotong',
  uang_muka_id  BIGINT UNSIGNED NOT NULL COMMENT 'Penerimaan jenis UANG_MUKA',
  jumlah        DECIMAL(16,2) NOT NULL,
  batal         TINYINT(1)   NOT NULL DEFAULT 0,
  KEY idx_kpu_pen (penerimaan_id),
  KEY idx_kpu_umk (uang_muka_id, batal),
  CONSTRAINT fk_kpu_pen FOREIGN KEY (penerimaan_id) REFERENCES klaim_penerimaan(id),
  CONSTRAINT fk_kpu_umk FOREIGN KEY (uang_muka_id) REFERENCES klaim_penerimaan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Akun & pemetaan (instalasi berjalan; DB baru dari coa.default.js) ----------------------------
INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '2-1603', 'Uang Muka Klaim BPJS Kesehatan', h.id, 4, 'LIABILITAS', 'K', 'LIABILITAS_PENDEK', NULL, 'OPERASI', 0
  FROM akun h WHERE h.kode = '2-1' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '2-1603') x);
INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '4-2105', 'Pendapatan Denda Keterlambatan Klaim BPJS', h.id, 4, 'PENDAPATAN', 'K', 'PENDAPATAN_LAIN', NULL, 'OPERASI', 0
  FROM akun h WHERE h.kode = '4-2' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '4-2105') x);

INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT m.kunci, 0, a.id, m.ket FROM (
  SELECT 'UANG_MUKA.KLAIM_BPJS' AS kunci, '2-1603' AS kode, 'Uang muka klaim (UMK) dari BPJS Kesehatan — dipotongkan pada pembayaran klaim berikutnya' AS ket
  UNION ALL SELECT 'PENDAPATAN.DENDA_KLAIM', '4-2105', 'Ganti rugi keterlambatan pembayaran klaim BPJS (Perpres 82/2018)'
) m JOIN akun a ON a.kode = m.kode AND a.is_header = 0;

-- ---- Perbaikan data: pelunasan klaim lama tidak tercatat di kartu piutang --------------------------
-- Posting KLAIM_DIBAYAR menaikkan piutang.terbayar tanpa baris piutang_pembayaran → laporan umur piutang
-- (sisa = nominal − dihapus − pembayaran s.d. tanggal) masih menghitung klaim yang sudah dibayar BPJS.
INSERT INTO piutang_pembayaran (piutang_id, tanggal, jumlah, jurnal_id, referensi)
SELECT p.id, j.tanggal, p.terbayar, j.id, CONCAT('Klaim JKN #', j.ref_id)
  FROM piutang p
  JOIN jurnal j ON j.sumber = 'KLAIM' AND j.ref_tipe = 'klaim:DIBAYAR' AND j.status = 'POSTED' AND j.ref_id = CAST(p.klaim_ref AS UNSIGNED)
 WHERE p.status_klaim = 'DIBAYAR' AND p.terbayar > 0
   AND NOT EXISTS (SELECT 1 FROM piutang_pembayaran pp WHERE pp.piutang_id = p.id AND pp.batal = 0);
