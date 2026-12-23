-- =============================================================================
-- 756 — GRUP RS: KONSOLIDASI KPI (N3-04)
--
-- Hub menarik AGREGAT (bukan data pasien) dari setiap anggota secara terjadwal
-- (core/pekerja.js — pekerja `grup-rs-kpi`) per bulan kalender: kunjungan, BOR/ALOS/TOI/BTO
-- (rumus RL SIRS sama dengan modules/bi), pendapatan/penerimaan (hanya bila anggota
-- mengizinkan), klaim JKN & pending, INM (PMK 30/2022), kepatuhan 5 modul SATUSEHAT.
-- Disimpan sebagai potret JSON per RS per bulan + waktu tarik → umur data di dashboard.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS grup_kpi_snapshot (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  rs_kode      VARCHAR(20)  NOT NULL COMMENT 'Kode RS anggota (atau kode hub bila hub ikut layanan)',
  anggota_id   BIGINT UNSIGNED NULL COMMENT 'NULL = RS hub sendiri',
  periode      CHAR(7)      NOT NULL COMMENT 'YYYY-MM',
  dari         DATE         NOT NULL,
  sampai       DATE         NOT NULL,
  data         JSON         NOT NULL COMMENT 'Agregat KPI (lihat modules/grup-rs/kpi.js)',
  dihitung_at  DATETIME     NULL COMMENT 'Waktu data mart BI sumber terakhir dihitung (di RS sumber)',
  ditarik_at   DATETIME     NOT NULL,
  UNIQUE KEY uq_grup_kpi (rs_kode, periode),
  KEY idx_grup_kpi_periode (periode),
  CONSTRAINT fk_grup_kpi_anggota FOREIGN KEY (anggota_id) REFERENCES grup_anggota(id),
  CONSTRAINT chk_grup_kpi_periode CHECK (periode REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
