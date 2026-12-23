-- =============================================================================
-- 664 — DATA MART HARIAN untuk DASHBOARD DIREKSI (BI) — backlog P2-11 (ANALISIS-GAP-2026 §2.19)
--
-- Agregat harian per DIMENSI (RS · UNIT · PENJAMIN · DPJP · GRUP INA-CBG/iDRG) dihitung oleh
-- job idempoten (modules/bi/bi.service.js: hapus rentang tanggal → hitung ulang dalam satu
-- transaksi). API dashboard hanya membaca tabel ini (SUM per periode) sehingga ringan walau
-- data transaksi bertahun-tahun. Sumber kebenaran tetap tabel transaksi; tabel ini boleh
-- dikosongkan & dihitung ulang kapan saja (POST /bi/hitung-ulang).
--
-- Metrik (kolom `n` = cacah, `nilai` = jumlah rupiah/hari):
--   KUNJUNGAN_RJ|IGD|RI  n = kunjungan (tanggal daftar)       · PASIEN_BARU n
--   RI_KELUAR            n = pasien keluar hidup+mati (D), nilai = lama dirawat (LD)
--   RI_MATI / RI_MATI48  n = keluar mati seluruhnya / mati ≥ 48 jam
--   RI_HP                n = hari perawatan (sensus harian, sama dengan RL 3.2) · RI_TT n = TT aktif
--   PENDAPATAN           nilai = item tagihan (akrual, tanggal item)
--   PENERIMAAN           nilai = pembayaran kasir (kas, tanggal bayar)
--   KLAIM_TARIF_RS / KLAIM_TARIF_KLAIM  n = klaim, nilai = tarif RS / tarif grouper (tanggal pulang)
-- =============================================================================
CREATE TABLE IF NOT EXISTS bi_agregat_harian (
  tanggal       DATE          NOT NULL,
  metrik        VARCHAR(30)   NOT NULL,
  dimensi       ENUM('RS','UNIT','PENJAMIN','DPJP','GRUP') NOT NULL,
  dimensi_id    BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '0 = tingkat RS / grup (kode di dimensi_kode)',
  dimensi_kode  VARCHAR(40)   NOT NULL DEFAULT '' COMMENT 'Kode grup INA-CBG/iDRG (dimensi GRUP)',
  n             DECIMAL(14,2) NOT NULL DEFAULT 0,
  nilai         DECIMAL(18,2) NOT NULL DEFAULT 0,
  dihitung_at   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tanggal, metrik, dimensi, dimensi_id, dimensi_kode),
  KEY idx_bi_metrik (metrik, dimensi, tanggal)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Data mart harian Dashboard Direksi (dapat dihitung ulang)';

CREATE TABLE IF NOT EXISTS bi_hitung_log (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  dari          DATE          NOT NULL,
  sampai        DATE          NOT NULL,
  sumber        ENUM('JADWAL','MANUAL') NOT NULL,
  baris         INT           NOT NULL DEFAULT 0,
  durasi_ms     INT           NOT NULL DEFAULT 0,
  status        ENUM('OK','GAGAL','DILEWATI') NOT NULL,
  pesan         VARCHAR(255)  NULL,
  pengguna_id   BIGINT UNSIGNED NULL,
  created_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_bi_log_waktu (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Izin: bi.lihat (buka dashboard; angka rupiah tetap butuh laporan.keuangan) & bi.kelola (hitung ulang).
-- MANAJEMEN (direksi) & ADMIN. Super Admin memegang '*'. Seed menambahkan hal yang sama untuk instalasi baru.
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bi.lihat')
 WHERE kode IN ('MANAJEMEN','ADMIN') AND NOT JSON_CONTAINS(izin, '"bi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bi.kelola')
 WHERE kode IN ('MANAJEMEN','ADMIN') AND NOT JSON_CONTAINS(izin, '"bi.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
