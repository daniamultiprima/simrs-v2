-- =============================================================================
-- 673 — PENCEGAHAN KECURANGAN (FRAUD) JKN INTERNAL RS (ANALISIS-GAP-2026-NOV N2-07)
--
-- Dasar: Permenkes 36/2015 jo. Permenkes 16/2019 tentang Pencegahan dan Penanganan Kecurangan
-- (Fraud) serta Pengenaan Sanksi Administrasi terhadap Kecurangan dalam Pelaksanaan Program JKN.
-- FKRTL wajib membangun sistem pencegahan kecurangan: kebijakan & pedoman, budaya, pendekatan
-- manajemen klinis berbasis kendali mutu & biaya, serta TIM PENCEGAHAN KECURANGAN JKN internal RS
-- (unsur komite medik, SPI, perekam medis/koder, dll.) yang melakukan deteksi dini, monitoring &
-- evaluasi, menerima pengaduan, dan melaporkan kepada direktur RS.
--
-- Register kasus dugaan (jenis kecurangan FKRTL menurut Permenkes), tindak lanjut, dan laporan.
-- Akses HANYA dengan izin `klaim.fraud` (peran baru TIM_PK_JKN — migrasi 674).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS klaim_fraud_kasus (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_kasus         VARCHAR(30)  NOT NULL,
  tgl_temuan       DATE         NOT NULL,
  sumber           ENUM('ANALITIK','AUDIT_KLAIM','PENGADUAN','HASIL_VERIFIKASI','LAINNYA') NOT NULL DEFAULT 'ANALITIK',
  jenis            VARCHAR(40)  NOT NULL COMMENT 'Jenis kecurangan FKRTL (Permenkes 36/2015 jo. 16/2019) — daftar di modules/klaim/fraud.js',
  kunjungan_id     BIGINT UNSIGNED NULL,
  terlapor_tipe    ENUM('DPJP','KODER','UNIT','PETUGAS_LAIN','TIDAK_DIKETAHUI') NOT NULL DEFAULT 'TIDAK_DIKETAHUI',
  terlapor_nakes_id    BIGINT UNSIGNED NULL,
  terlapor_pengguna_id BIGINT UNSIGNED NULL,
  terlapor_unit_id     BIGINT UNSIGNED NULL,
  uraian           TEXT         NOT NULL,
  indikator        JSON         NULL COMMENT 'Indikator analitik yang memicu (snapshot)',
  nilai_potensi    DECIMAL(14,2) NULL COMMENT 'Potensi kerugian / selisih klaim (Rp)',
  status           ENUM('DUGAAN','INVESTIGASI','TERBUKTI','TIDAK_TERBUKTI','DITUTUP') NOT NULL DEFAULT 'DUGAAN',
  kesimpulan       TEXT         NULL,
  rekomendasi      TEXT         NULL COMMENT 'Rekomendasi tim PK kepada direktur (pembinaan, koreksi klaim, pengembalian, sanksi)',
  nilai_pengembalian DECIMAL(14,2) NULL COMMENT 'Nilai klaim yang dikoreksi/dikembalikan',
  ditutup_at       DATETIME     NULL,
  created_by       BIGINT UNSIGNED NULL,
  updated_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_fraud_no (no_kasus),
  KEY idx_fraud_status (status, tgl_temuan),
  KEY idx_fraud_jenis (jenis, tgl_temuan),
  KEY idx_fraud_kunjungan (kunjungan_id),
  CONSTRAINT fk_fraud_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_fraud_nakes     FOREIGN KEY (terlapor_nakes_id) REFERENCES nakes(id),
  CONSTRAINT fk_fraud_pengguna  FOREIGN KEY (terlapor_pengguna_id) REFERENCES pengguna(id),
  CONSTRAINT fk_fraud_unit      FOREIGN KEY (terlapor_unit_id) REFERENCES unit(id),
  CONSTRAINT fk_fraud_oleh      FOREIGN KEY (created_by) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS klaim_fraud_tindak_lanjut (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kasus_id     BIGINT UNSIGNED NOT NULL,
  tanggal      DATE         NOT NULL,
  tindakan     ENUM('KLARIFIKASI','AUDIT_MEDIS','AUDIT_KODING','PEMBINAAN','KOREKSI_KLAIM','PENGEMBALIAN','LAPOR_DIREKTUR','SANKSI','LAINNYA') NOT NULL,
  catatan      TEXT         NOT NULL,
  pengguna_id  BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_fraud_tl (kasus_id, tanggal),
  CONSTRAINT fk_fraud_tl_kasus FOREIGN KEY (kasus_id) REFERENCES klaim_fraud_kasus(id) ON DELETE CASCADE,
  CONSTRAINT fk_fraud_tl_oleh  FOREIGN KEY (pengguna_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
