-- =============================================================================
--  745 — BRIDGING TPA / ASURANSI SWASTA HOST-TO-HOST (ANALISIS-GAP-2026-NOV N3-05)
--
--  Dasar & konteks:
--   - Kerja sama RS–asuransi/TPA (Third Party Administrator, mis. AdMedika, Owlexa, dll.): eligibilitas
--     peserta, Guarantee Letter / Letter of Guarantee (GL/LOG) awal, tambahan (top-up), LOG final
--     sebelum pasien pulang (fast-track discharge), lalu klaim elektronik.
--   - UU 40/2014 Perasuransian & POJK 36/2025 (risk sharing peserta) — angka porsi penjamin/pasien
--     dihitung dari kontrak penjamin yang sudah ada (modul kontrak/billing), modul ini TIDAK mengubahnya.
--   - UU 27/2022 PDP: data yang dikirim ke TPA hanya yang diperlukan untuk penjaminan; log integrasi
--     tanpa rahasia & tanpa isi rekam medis.
--
--  ASUMSI: TPA tidak menerbitkan API publik. Kontrak pesan adalah KONTRAK ADAPTER GENERIK SIMRS
--  (modules/tpa/tpa.adapter.js) — path & nama field respons dikonfigurasi per slot koneksi
--  (Konsol Sistem → Integrasi → TPA_1 … TPA_6). TPA tanpa koneksi (slot kosong) dicatat MANUAL.
-- =============================================================================
SET NAMES utf8mb4;

-- 1. MASTER TPA ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tpa_mitra (
  id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode                   VARCHAR(20)  NOT NULL,
  nama                   VARCHAR(120) NOT NULL,
  slot_integrasi         VARCHAR(10)  NULL COMMENT 'TPA_1..TPA_6 (Konsol Integrasi); NULL = pencatatan manual (portal/email TPA)',
  metode_status          ENUM('WEBHOOK','POLLING','KEDUANYA') NOT NULL DEFAULT 'KEDUANYA',
  interval_polling_menit SMALLINT UNSIGNED NOT NULL DEFAULT 15,
  ambang_tambahan_persen TINYINT UNSIGNED NOT NULL DEFAULT 80 COMMENT 'Peringatan top-up bila tanggungan berjalan ≥ x% nilai GL',
  wajib_gl_ri            TINYINT(1)   NOT NULL DEFAULT 1 COMMENT 'Rawat inap wajib GL awal sebelum LOG final',
  kontak                 VARCHAR(255) NULL,
  catatan                VARCHAR(500) NULL,
  aktif                  TINYINT(1)   NOT NULL DEFAULT 1,
  created_by             BIGINT UNSIGNED NULL,
  updated_by             BIGINT UNSIGNED NULL,
  created_at             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at             DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at             DATETIME     NULL,
  UNIQUE KEY uq_tpa_kode (kode),
  UNIQUE KEY uq_tpa_slot (slot_integrasi),
  CONSTRAINT chk_tpa_interval CHECK (interval_polling_menit BETWEEN 1 AND 1440),
  CONSTRAINT chk_tpa_ambang   CHECK (ambang_tambahan_persen BETWEEN 50 AND 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. PEMETAAN TPA ↔ PENJAMIN (satu TPA melayani banyak asuransi; satu penjamin satu TPA) --------
CREATE TABLE IF NOT EXISTS tpa_penjamin (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tpa_id         BIGINT UNSIGNED NOT NULL,
  penjamin_id    BIGINT UNSIGNED NOT NULL,
  kode_payor     VARCHAR(40)  NOT NULL COMMENT 'Kode asuransi/payor di sistem TPA',
  kode_provider  VARCHAR(40)  NULL COMMENT 'Kode RS di TPA untuk payor ini (kosong = kode provider slot)',
  aktif          TINYINT(1)   NOT NULL DEFAULT 1,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tpapj_penjamin (penjamin_id),
  KEY idx_tpapj_tpa (tpa_id),
  CONSTRAINT fk_tpapj_tpa      FOREIGN KEY (tpa_id)      REFERENCES tpa_mitra(id),
  CONSTRAINT fk_tpapj_penjamin FOREIGN KEY (penjamin_id) REFERENCES penjamin(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. CEK ELIGIBILITAS PESERTA --------------------------------------------------
CREATE TABLE IF NOT EXISTS tpa_eligibilitas (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tpa_id         BIGINT UNSIGNED NOT NULL,
  penjamin_id    BIGINT UNSIGNED NOT NULL,
  pasien_id      BIGINT UNSIGNED NOT NULL,
  kunjungan_id   BIGINT UNSIGNED NULL,
  no_peserta     VARCHAR(60)  NOT NULL,
  jenis_layanan  ENUM('RJ','IGD','RI') NOT NULL,
  sumber         ENUM('TPA','MANUAL') NOT NULL,
  hasil          ENUM('ELIGIBLE','TIDAK_ELIGIBLE','GAGAL') NOT NULL,
  ref_tpa        VARCHAR(80)  NULL,
  plan           VARCHAR(150) NULL COMMENT 'Produk/plan manfaat dari TPA',
  sisa_limit     DECIMAL(14,2) NULL COMMENT 'Sisa limit manfaat menurut TPA',
  pesan          VARCHAR(255) NULL,
  pengguna_id    BIGINT UNSIGNED NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_tpael_pasien (pasien_id, created_at),
  KEY idx_tpael_kunjungan (kunjungan_id),
  CONSTRAINT fk_tpael_tpa       FOREIGN KEY (tpa_id)       REFERENCES tpa_mitra(id),
  CONSTRAINT fk_tpael_penjamin  FOREIGN KEY (penjamin_id)  REFERENCES penjamin(id),
  CONSTRAINT fk_tpael_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT fk_tpael_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. KASUS PENJAMINAN TPA (satu per kunjungan & penjamin) ----------------------
CREATE TABLE IF NOT EXISTS tpa_kasus (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_kasus         VARCHAR(30)  NOT NULL,
  kunjungan_id     BIGINT UNSIGNED NOT NULL,
  penjamin_id      BIGINT UNSIGNED NOT NULL,
  tpa_id           BIGINT UNSIGNED NOT NULL,
  pasien_id        BIGINT UNSIGNED NOT NULL,
  no_peserta       VARCHAR(60)  NOT NULL,
  jenis_layanan    ENUM('RJ','IGD','RI') NOT NULL,
  eligibilitas_id  BIGINT UNSIGNED NULL,
  status           ENUM('BARU','GL_MENUNGGU','GL_DISETUJUI','GL_DITOLAK','FINAL_MENUNGGU','FINAL_DISETUJUI','FINAL_DITOLAK',
                        'KLAIM_MENUNGGU','KLAIM_DITERIMA','KLAIM_DITOLAK','BATAL') NOT NULL DEFAULT 'BARU',
  ref_gl_tpa       VARCHAR(80)  NULL COMMENT 'No. GL/LOG awal dari TPA',
  nilai_gl         DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Nilai GL disetujui kumulatif (awal + tambahan)',
  ref_final_tpa    VARCHAR(80)  NULL,
  nilai_final      DECIMAL(14,2) NULL COMMENT 'Nilai LOG final disetujui (batas tanggungan penjamin)',
  ref_klaim_tpa    VARCHAR(80)  NULL,
  nilai_klaim      DECIMAL(14,2) NULL,
  alasan_batal     VARCHAR(255) NULL,
  catatan          VARCHAR(500) NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tpakasus_no (no_kasus),
  UNIQUE KEY uq_tpakasus_kunjungan (kunjungan_id, penjamin_id),
  KEY idx_tpakasus_status (status, updated_at),
  KEY idx_tpakasus_tpa (tpa_id, status),
  CONSTRAINT fk_tpakasus_kunjungan FOREIGN KEY (kunjungan_id)    REFERENCES kunjungan(id),
  CONSTRAINT fk_tpakasus_penjamin  FOREIGN KEY (penjamin_id)     REFERENCES penjamin(id),
  CONSTRAINT fk_tpakasus_tpa       FOREIGN KEY (tpa_id)          REFERENCES tpa_mitra(id),
  CONSTRAINT fk_tpakasus_pasien    FOREIGN KEY (pasien_id)       REFERENCES pasien(id),
  CONSTRAINT fk_tpakasus_elig      FOREIGN KEY (eligibilitas_id) REFERENCES tpa_eligibilitas(id),
  CONSTRAINT chk_tpakasus_gl CHECK (nilai_gl >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. TRANSAKSI KE TPA (GL awal, tambahan, final, klaim, batal) -------------------
CREATE TABLE IF NOT EXISTS tpa_transaksi (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kasus_id           BIGINT UNSIGNED NOT NULL,
  jenis              ENUM('GL_AWAL','TAMBAHAN','FINAL','KLAIM','BATAL') NOT NULL,
  ref_rs             VARCHAR(60)  NOT NULL COMMENT 'Referensi unik SIMRS (kunci idempotensi di sisi TPA)',
  sumber             ENUM('TPA','MANUAL') NOT NULL,
  status             ENUM('MENGIRIM','MENUNGGU','DISETUJUI','DISETUJUI_SEBAGIAN','DITOLAK','GAGAL_KIRIM','DIBATALKAN') NOT NULL DEFAULT 'MENGIRIM',
  status_tpa         VARCHAR(40)  NULL COMMENT 'Nilai status asli dari TPA',
  ref_tpa            VARCHAR(80)  NULL,
  nilai_diajukan     DECIMAL(14,2) NOT NULL DEFAULT 0,
  nilai_disetujui    DECIMAL(14,2) NULL,
  rincian            JSON         NOT NULL COMMENT 'Snapshot angka (tagihan, kontrak, plafon, risk sharing) saat diajukan',
  pesan              VARCHAR(500) NULL,
  diajukan_by        BIGINT UNSIGNED NULL,
  diajukan_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  diputus_at         DATETIME     NULL,
  diputus_sumber     ENUM('RESPON','WEBHOOK','POLLING','CEK_MANUAL','MANUAL') NULL,
  diputus_by         BIGINT UNSIGNED NULL,
  cek_terakhir_at    DATETIME     NULL,
  jumlah_cek         INT UNSIGNED NOT NULL DEFAULT 0,
  UNIQUE KEY uq_tpatrx_ref (ref_rs),
  KEY idx_tpatrx_kasus (kasus_id, jenis),
  KEY idx_tpatrx_status (status, cek_terakhir_at),
  CONSTRAINT fk_tpatrx_kasus FOREIGN KEY (kasus_id) REFERENCES tpa_kasus(id),
  CONSTRAINT chk_tpatrx_nilai CHECK (nilai_diajukan >= 0 AND (nilai_disetujui IS NULL OR nilai_disetujui >= 0))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. WEBHOOK MASUK (idempotensi per event TPA) -----------------------------------
CREATE TABLE IF NOT EXISTS tpa_webhook_masuk (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tpa_id         BIGINT UNSIGNED NOT NULL,
  event_id       VARCHAR(80)  NOT NULL,
  ref_rs         VARCHAR(60)  NULL,
  transaksi_id   BIGINT UNSIGNED NULL,
  hasil          VARCHAR(30)  NOT NULL,
  pesan          VARCHAR(255) NULL,
  diterima_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tpawh_event (tpa_id, event_id),
  KEY idx_tpawh_trx (transaksi_id),
  CONSTRAINT fk_tpawh_tpa FOREIGN KEY (tpa_id) REFERENCES tpa_mitra(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. IZIN PERAN BAWAAN (database berjalan; database baru: seeds/izin-peran/tpa.js) -------------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'tpa.lihat') WHERE kode IN ('PENDAFTARAN', 'KASIR', 'KEUANGAN', 'KODER', 'MPP', 'PERAWAT', 'KEPALA_UNIT', 'MANAJEMEN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"tpa.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'tpa.eligibilitas') WHERE kode IN ('PENDAFTARAN', 'KASIR', 'MPP', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"tpa.eligibilitas"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'tpa.ajukan') WHERE kode IN ('PENDAFTARAN', 'KASIR', 'MPP', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"tpa.ajukan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'tpa.klaim') WHERE kode IN ('KASIR', 'KEUANGAN', 'KODER') AND NOT JSON_CONTAINS(izin, '"tpa.klaim"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'tpa.kelola') WHERE kode IN ('KEUANGAN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"tpa.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
