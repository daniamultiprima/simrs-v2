-- =============================================================================
-- 715 — ESTIMASI BIAYA SEBELUM LAYANAN (N2-27)
--
-- Dasar: hak pasien atas informasi perkiraan biaya pengobatan sebelum tindakan
-- (Permenkes 290/2008 Ps. 7 ayat (3) — penjelasan persetujuan tindakan memuat perkiraan pembiayaan;
-- UU 17/2023 tentang Kesehatan — hak pasien memperoleh informasi & penjelasan yang memadai;
-- STARKES bab HPK — informasi biaya kepada pasien/keluarga). Keluhan publik "tagihan tidak transparan"
-- (Komisi IX DPR; pemberitaan 2026).
--
--  1. estimasi_biaya      : dokumen estimasi bernomor (EST-YYYYMMDD-NNNN) per pasien, opsional tertaut ke
--                           kunjungan. Rentang MIN–MAKS dihitung dari tarif aktual (tarif_layanan per kelas,
--                           tarif kamar per kelas × LOS, harga paket) + kontrak penjamin (diskon, eksklusi,
--                           plafon, risk sharing POJK 36/2025) atau aturan JKN (naik kelas PMK 3/2023 Ps. 48).
--                           Snapshot hasil hitung disimpan (tarif bisa berubah kemudian).
--                           Siklus: DRAF → DITERBITKAN (berlaku s.d. tanggal) → DISETUJUI (pasien/wali
--                           menandatangani lembar cetak; petugas mencatat nama & hubungan) / BATAL.
--  2. estimasi_biaya_item : rincian item + status jaminan per item (ditanggung / tidak / sebagian).
--  3. Izin estimasi_biaya.{lihat,buat,batal} untuk peran bawaan (database berjalan; database baru dari
--     database/seeds/izin-peran/estimasi-biaya.js). Peran berizin "*" dilewati; idempoten.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS estimasi_biaya (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_estimasi           VARCHAR(30)  NOT NULL,
  pasien_id             BIGINT UNSIGNED NOT NULL,
  kunjungan_id          BIGINT UNSIGNED NULL COMMENT 'Kunjungan yang ditautkan (pembanding biaya berjalan di kasir)',
  penjamin_id           BIGINT UNSIGNED NOT NULL,
  kontrak_id            BIGINT UNSIGNED NULL COMMENT 'Kontrak penjamin yang dipakai saat hitung (snapshot)',
  jenis_layanan         ENUM('RAWAT_INAP','OPERASI','TINDAKAN','PAKET','RAWAT_JALAN') NOT NULL,
  kelas_id              BIGINT UNSIGNED NULL COMMENT 'Kelas kamar/tarif yang dipilih',
  los_min               SMALLINT UNSIGNED NULL COMMENT 'Perkiraan lama rawat minimum (hari)',
  los_maks              SMALLINT UNSIGNED NULL,
  tanggal_rencana       DATE NULL COMMENT 'Rencana tanggal layanan (dasar tarif & kontrak berlaku)',
  dokter_id             BIGINT UNSIGNED NULL COMMENT 'DPJP / operator yang merencanakan',
  diagnosa_kerja        VARCHAR(255) NULL,
  rencana_tindakan      VARCHAR(500) NULL,
  total_min             DECIMAL(14,2) NOT NULL DEFAULT 0,
  total_maks            DECIMAL(14,2) NOT NULL DEFAULT 0,
  diskon_min            DECIMAL(14,2) NOT NULL DEFAULT 0,
  diskon_maks           DECIMAL(14,2) NOT NULL DEFAULT 0,
  ditanggung_min        DECIMAL(14,2) NOT NULL DEFAULT 0,
  ditanggung_maks       DECIMAL(14,2) NOT NULL DEFAULT 0,
  pasien_min            DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Perkiraan bagian yang dibayar pasien (min)',
  pasien_maks           DECIMAL(14,2) NOT NULL DEFAULT 0,
  input                 JSON NOT NULL COMMENT 'Isian petugas (untuk hitung ulang / salin revisi)',
  hasil                 JSON NOT NULL COMMENT 'Rincian hitung (per skenario, peringatan, dasar jaminan)',
  status                ENUM('DRAF','DITERBITKAN','DISETUJUI','BATAL') NOT NULL DEFAULT 'DRAF',
  berlaku_sampai        DATE NULL COMMENT 'Diisi saat diterbitkan',
  catatan               VARCHAR(500) NULL,
  diterbitkan_at        DATETIME NULL,
  diterbitkan_by        BIGINT UNSIGNED NULL,
  persetujuan_nama      VARCHAR(150) NULL COMMENT 'Nama pasien/wali yang menandatangani lembar estimasi',
  persetujuan_hubungan  ENUM('DIRI_SENDIRI','SUAMI_ISTRI','ANAK','ORANG_TUA','SAUDARA','WALI','LAINNYA') NULL,
  persetujuan_at        DATETIME NULL,
  persetujuan_by        BIGINT UNSIGNED NULL COMMENT 'Petugas yang mencatat persetujuan',
  batal_at              DATETIME NULL,
  batal_alasan          VARCHAR(255) NULL,
  batal_by              BIGINT UNSIGNED NULL,
  revisi_dari_id        BIGINT UNSIGNED NULL COMMENT 'Estimasi asal bila dibuat sebagai revisi',
  created_by            BIGINT UNSIGNED NULL,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_estimasi_no (no_estimasi),
  KEY idx_estimasi_pasien (pasien_id, created_at),
  KEY idx_estimasi_kunjungan (kunjungan_id, status),
  KEY idx_estimasi_status (status, created_at),
  CONSTRAINT fk_est_pasien    FOREIGN KEY (pasien_id)      REFERENCES pasien(id),
  CONSTRAINT fk_est_kunjungan FOREIGN KEY (kunjungan_id)   REFERENCES kunjungan(id),
  CONSTRAINT fk_est_penjamin  FOREIGN KEY (penjamin_id)    REFERENCES penjamin(id),
  CONSTRAINT fk_est_kontrak   FOREIGN KEY (kontrak_id)     REFERENCES kontrak_penjamin(id),
  CONSTRAINT fk_est_kelas     FOREIGN KEY (kelas_id)       REFERENCES kelas(id),
  CONSTRAINT fk_est_dokter    FOREIGN KEY (dokter_id)      REFERENCES nakes(id),
  CONSTRAINT fk_est_revisi    FOREIGN KEY (revisi_dari_id) REFERENCES estimasi_biaya(id),
  CONSTRAINT chk_est_los CHECK (los_min IS NULL OR los_maks IS NULL OR los_maks >= los_min),
  CONSTRAINT chk_est_rentang CHECK (total_maks >= total_min AND pasien_maks >= pasien_min)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS estimasi_biaya_item (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  estimasi_id         BIGINT UNSIGNED NOT NULL,
  urutan              SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  jenis               ENUM('LAYANAN','KAMAR','PAKET','MANUAL') NOT NULL,
  sumber              ENUM('ADMINISTRASI','TINDAKAN','LAB','RADIOLOGI','OBAT','KAMAR','LAINNYA') NOT NULL COMMENT 'Kategori tagihan (dasar aturan kontrak)',
  layanan_id          BIGINT UNSIGNED NULL,
  paket_id            BIGINT UNSIGNED NULL,
  kelas_id            BIGINT UNSIGNED NULL,
  deskripsi           VARCHAR(255) NOT NULL,
  qty_min             DECIMAL(10,2) NOT NULL,
  qty_maks            DECIMAL(10,2) NOT NULL,
  harga_min           DECIMAL(14,2) NOT NULL,
  harga_maks          DECIMAL(14,2) NOT NULL,
  subtotal_min        DECIMAL(14,2) NOT NULL,
  subtotal_maks       DECIMAL(14,2) NOT NULL,
  per_hari            TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Jumlah dikalikan lama rawat',
  tidak_dijamin       TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Ditandai petugas: tidak dijamin penjamin',
  status_jaminan      ENUM('DITANGGUNG','SEBAGIAN','TIDAK_DITANGGUNG','BAYAR_SENDIRI','BELUM_DIPASTIKAN') NOT NULL,
  keterangan_jaminan  VARCHAR(255) NULL,
  KEY idx_esti_estimasi (estimasi_id, urutan),
  CONSTRAINT fk_esti_estimasi FOREIGN KEY (estimasi_id) REFERENCES estimasi_biaya(id) ON DELETE CASCADE,
  CONSTRAINT fk_esti_layanan  FOREIGN KEY (layanan_id)  REFERENCES layanan(id),
  CONSTRAINT fk_esti_paket    FOREIGN KEY (paket_id)    REFERENCES paket_layanan(id),
  CONSTRAINT fk_esti_kelas    FOREIGN KEY (kelas_id)    REFERENCES kelas(id),
  CONSTRAINT chk_esti_qty CHECK (qty_min >= 0 AND qty_maks >= qty_min),
  CONSTRAINT chk_esti_harga CHECK (harga_min >= 0 AND harga_maks >= harga_min)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Izin peran bawaan ------------------------------------------------------------------------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'estimasi_biaya.lihat')
 WHERE kode IN ('PENDAFTARAN', 'KASIR', 'DOKTER', 'PERAWAT', 'KEUANGAN', 'MANAJEMEN', 'MPP', 'KEPALA_UNIT', 'ADMIN')
   AND NOT JSON_CONTAINS(izin, '"estimasi_biaya.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'estimasi_biaya.buat')
 WHERE kode IN ('PENDAFTARAN', 'KASIR', 'MPP', 'ADMIN')
   AND NOT JSON_CONTAINS(izin, '"estimasi_biaya.buat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'estimasi_biaya.batal')
 WHERE kode IN ('PENDAFTARAN', 'KASIR', 'MPP', 'ADMIN')
   AND NOT JSON_CONTAINS(izin, '"estimasi_biaya.batal"') AND NOT JSON_CONTAINS(izin, '"*"');
