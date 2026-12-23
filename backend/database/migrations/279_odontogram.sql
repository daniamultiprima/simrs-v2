-- =============================================================================
-- 279 — ODONTOGRAM (pelayanan gigi & mulut)
--
-- Acuan: PMK 269/2008 tentang Rekam Medis (lampiran formulir odontogram:
-- oklusi, torus palatinus/mandibularis, palatum, diastema, gigi anomali, foto
-- & rontgen, D-M-F), notasi FDI (gigi tetap 11–48, sulung 51–85), kode
-- kondisi standar odontogram PDGI (sou, car, amf, cof, mis, rrx, ...).
--
-- RIWAYAT TIDAK PERNAH DITIMPA: setiap kunjungan memiliki SNAPSHOT sendiri
-- (odonto_pemeriksaan). Saat kunjungan baru membuka odontogram, isi gigi
-- disalin dari pemeriksaan terakhir sebagai titik awal, lalu disimpan sebagai
-- baris baru. Pemeriksaan yang sudah FINAL terkunci.
-- =============================================================================

CREATE TABLE IF NOT EXISTS odonto_pemeriksaan (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pasien_id           BIGINT UNSIGNED NOT NULL,
  kunjungan_id        BIGINT UNSIGNED NOT NULL,
  dokter_id           BIGINT UNSIGNED NULL,
  tanggal             DATETIME     NOT NULL,
  dasar_id            BIGINT UNSIGNED NULL COMMENT 'Pemeriksaan sebelumnya yang disalin sebagai titik awal',
  oklusi              ENUM('NORMAL_BITE','CROSS_BITE','STEEP_BITE') NULL,
  torus_palatinus     ENUM('TIDAK_ADA','KECIL','SEDANG','BESAR','MULTIPEL') NULL,
  torus_mandibularis  ENUM('TIDAK_ADA','SISI_KIRI','SISI_KANAN','KEDUA_SISI') NULL,
  palatum             ENUM('DALAM','SEDANG','RENDAH') NULL,
  diastema            VARCHAR(255) NULL COMMENT 'Kosong = tidak ada; isi lokasi & lebar bila ada',
  gigi_anomali        VARCHAR(255) NULL COMMENT 'Kosong = tidak ada; isi keterangan bila ada',
  lain_lain           TEXT         NULL,
  foto_jumlah         TINYINT UNSIGNED NULL,
  foto_jenis          VARCHAR(60)  NULL COMMENT 'Digital / intraoral',
  rontgen_jumlah      TINYINT UNSIGNED NULL,
  rontgen_jenis       VARCHAR(60)  NULL COMMENT 'Dental / PA / OPG / Ceph',
  d_tetap             TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'DMF-T: Decayed',
  m_tetap             TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'DMF-T: Missing',
  f_tetap             TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'DMF-T: Filled',
  d_sulung            TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'def-t: decayed',
  e_sulung            TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'def-t: indikasi ekstraksi',
  f_sulung            TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'def-t: filled',
  status              ENUM('DRAFT','FINAL') NOT NULL DEFAULT 'DRAFT',
  final_at            DATETIME     NULL,
  final_by            BIGINT UNSIGNED NULL,
  created_by          BIGINT UNSIGNED NULL,
  updated_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_odonto_kunjungan (kunjungan_id),
  KEY idx_odonto_pasien (pasien_id, tanggal),
  CONSTRAINT fk_odonto_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_odonto_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_odonto_dokter    FOREIGN KEY (dokter_id)    REFERENCES nakes(id),
  CONSTRAINT fk_odonto_dasar     FOREIGN KEY (dasar_id)     REFERENCES odonto_pemeriksaan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Hanya gigi yang TIDAK "sou" (sehat) disimpan.
CREATE TABLE IF NOT EXISTS odonto_gigi (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pemeriksaan_id  BIGINT UNSIGNED NOT NULL,
  gigi            TINYINT UNSIGNED NOT NULL COMMENT 'Notasi FDI 11–48 / 51–85',
  kondisi         VARCHAR(5)   NULL COMMENT 'Kode kondisi seluruh gigi (mis, rrx, fmc, ...)',
  permukaan       JSON         NULL COMMENT '{"O":"car","M":"amf"} — kode per permukaan',
  catatan         VARCHAR(255) NULL,
  UNIQUE KEY uq_odonto_gigi (pemeriksaan_id, gigi),
  CONSTRAINT fk_odonto_gigi_pemeriksaan FOREIGN KEY (pemeriksaan_id) REFERENCES odonto_pemeriksaan(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS odonto_tindakan (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pemeriksaan_id  BIGINT UNSIGNED NOT NULL,
  gigi            TINYINT UNSIGNED NULL,
  permukaan       VARCHAR(8)   NULL COMMENT 'Gabungan permukaan, mis. "MO" / "MOD"',
  icd10_kode      VARCHAR(10)  NULL,
  icd9_kode       VARCHAR(10)  NULL,
  tindakan        VARCHAR(255) NOT NULL,
  layanan_id      BIGINT UNSIGNED NULL,
  tindakan_id     BIGINT UNSIGNED NULL COMMENT 'Baris tindakan (tagihan) yang dibentuk',
  keterangan      VARCHAR(255) NULL,
  dibatalkan_at   DATETIME     NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_odonto_tindakan_pemeriksaan (pemeriksaan_id),
  CONSTRAINT fk_odonto_tindakan_pemeriksaan FOREIGN KEY (pemeriksaan_id) REFERENCES odonto_pemeriksaan(id),
  CONSTRAINT fk_odonto_tindakan_layanan     FOREIGN KEY (layanan_id)     REFERENCES layanan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
