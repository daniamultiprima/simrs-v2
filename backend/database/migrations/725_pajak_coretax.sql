-- =============================================================================
-- 725 — PAJAK: e-BUPOT CORETAX (BP21, BPPU, BPMP, BPA1) & PENYALURAN JASA DOKTER MITRA (N2-08)
--
-- Dasar:
--  - PER-24/PJ/2021 jo. PER-11/PJ/2025 jo. PER-12/PJ/2026 (berlaku 1-10-2026): bukti pemotongan PPh 21/26
--    & PPh unifikasi dibuat di Coretax; BP21 mencakup PPh 21 final & tidak final bukan pegawai.
--  - PMK 168/2023: PPh 21 bukan pegawai = tarif Ps. 17 × (50% × bruto), tidak kumulatif.
--  - UU PPh Ps. 23 jo. PMK 141/PMK.03/2015: PPh 23 atas jasa lain 2%, sewa harta 2%.
--  - PMK 136/2023 & PER-6/PJ/2024: NIK sebagai NPWP 16 digit, NITKU 22 digit.
-- Tabel:
--  pajak_objek   master kode objek pajak (sesuai sheet REF converter resmi DJP) — dapat ditambah RS
--  pajak_lawan   identitas lawan transaksi (dokter mitra, vendor): NPWP/NIK 16 digit, NITKU, PTKP
--  bukti_potong  BP21 & BPPU yang dibuat SIMRS (BPMP/BPA1 disusun dari slip gaji saat ekspor)
--  jaspel_mitra  penyaluran jasa pelayanan dokter mitra (bukan pegawai) + PPh 21 + jurnal
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS pajak_objek (
  kode        VARCHAR(12)  NOT NULL PRIMARY KEY COMMENT 'Kode objek pajak Coretax, mis. 24-104-36',
  nama        VARCHAR(255) NOT NULL,
  jenis       ENUM('PPH21','PPH23') NOT NULL,
  bukti       ENUM('BPMP','BP21','BPPU','BPA1') NOT NULL,
  metode      ENUM('TARIF','PS17','TER') NOT NULL DEFAULT 'TARIF' COMMENT 'PS17 = tarif Pasal 17 progresif atas DPP; TER = tarif efektif rata-rata',
  tarif       DECIMAL(6,3) NULL COMMENT 'Persen (metode TARIF)',
  deemed      DECIMAL(6,2) NOT NULL DEFAULT 100 COMMENT 'Norma/DPP sebagai persen bruto (bukan pegawai: 50)',
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_pajak_objek_tarif CHECK (tarif IS NULL OR (tarif >= 0 AND tarif <= 100)),
  CONSTRAINT chk_pajak_objek_deemed CHECK (deemed > 0 AND deemed <= 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Kode & tarif dari sheet REF converter resmi DJP (BP21 v4, BPMP v3, BPPU v3) — dipilih yang lazim di RS.
INSERT IGNORE INTO pajak_objek (kode, nama, jenis, bukti, metode, tarif, deemed) VALUES
  ('21-100-01', 'Penghasilan yang diterima oleh Pegawai Tetap', 'PPH21', 'BPMP', 'TER', NULL, 100),
  ('21-100-07', 'Imbalan kepada Tenaga Ahli (Pengacara, Akuntan, Arsitek, Dokter, Konsultan, Notaris, PPAT, Penilai, Aktuaris)', 'PPH21', 'BP21', 'PS17', NULL, 50),
  ('21-100-18', 'Imbalan kepada Penasihat, Pengajar, Pelatih, Penceramah, Penyuluh, dan Moderator', 'PPH21', 'BP21', 'PS17', NULL, 50),
  ('21-100-20', 'Imbalan kepada Pemberi Jasa dalam Segala Bidang', 'PPH21', 'BP21', 'PS17', NULL, 50),
  ('24-100-02', 'Sewa dan Penghasilan Lain Sehubungan dengan Penggunaan Harta (selain tanah/bangunan)', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-01', 'Jasa Teknik', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-02', 'Jasa Manajemen', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-03', 'Jasa Konsultan', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-04', 'Jasa Penilai (Appraisal)', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-06', 'Jasa Akuntansi, Pembukuan, dan Atestasi Laporan Keuangan', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-07', 'Jasa Hukum', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-16', 'Jasa Pengolahan Limbah', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-17', 'Jasa Penyedia Tenaga Kerja dan/atau Tenaga Ahli (Outsourcing Services)', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-24', 'Jasa Sehubungan dengan Software atau Hardware atau Sistem Komputer, termasuk Perawatan, Pemeliharaan dan Perbaikan', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-25', 'Jasa Pembuatan dan/atau Pengelolaan Website', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-26', 'Jasa Internet termasuk Sambungannya', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-27', 'Jasa Penyimpanan, Pengolahan dan/atau Penyaluran Data, Informasi, dan/atau Program', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-28', 'Jasa Instalasi/Pemasangan Mesin, Peralatan, Listrik, Telepon, Air, Gas, AC dan/atau TV Kabel', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-29', 'Jasa Perawatan/Perbaikan/Pemeliharaan Mesin, Peralatan, Listrik, Telepon, Air, Gas, AC dan/atau TV Kabel', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-30', 'Jasa Perawatan Kendaraan dan/atau Alat Transportasi', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-32', 'Jasa Penyelidikan dan Keamanan', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-35', 'Jasa Pembasmian Hama', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-36', 'Jasa Kebersihan atau Cleaning Service', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-37', 'Jasa Sedot Septic Tank', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-39', 'Jasa Katering atau Tata Boga', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-41', 'Jasa Logistik', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-45', 'Jasa Laboratorium dan/atau Pengujian', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-46', 'Jasa Pengelolaan Parkir', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-54', 'Jasa Pencetakan/Penerbitan', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-56', 'Jasa Pengangkutan/Ekspedisi (selain yang diatur Pasal 15 UU PPh)', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-60', 'Jasa Pelatihan dan/atau Kursus', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-62', 'Jasa Sertifikasi', 'PPH23', 'BPPU', 'TARIF', 2, 100),
  ('24-104-64', 'Jasa Tester', 'PPH23', 'BPPU', 'TARIF', 2, 100);

CREATE TABLE IF NOT EXISTS pajak_lawan (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis       ENUM('ORANG_PRIBADI','BADAN') NOT NULL,
  nama        VARCHAR(150) NOT NULL,
  npwp        CHAR(16)     NULL COMMENT 'NPWP 16 digit / NIK (orang pribadi)',
  nitku       CHAR(22)     NULL COMMENT 'ID TKU 22 digit; kosong = NPWP + 000000',
  ptkp        VARCHAR(5)   NULL COMMENT 'Status PTKP (BP21 orang pribadi)',
  alamat      VARCHAR(255) NULL,
  email       VARCHAR(150) NULL,
  nakes_id    BIGINT UNSIGNED NULL COMMENT 'Dokter/nakes mitra (penerima BP21)',
  pemasok_id  BIGINT UNSIGNED NULL COMMENT 'Pemasok logistik (penerima BPPU)',
  catatan     VARCHAR(255) NULL,
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  created_by  BIGINT UNSIGNED NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pajak_lawan_nakes (nakes_id),
  UNIQUE KEY uq_pajak_lawan_pemasok (pemasok_id),
  KEY idx_pajak_lawan_npwp (npwp),
  KEY idx_pajak_lawan_nama (nama),
  CONSTRAINT fk_pajak_lawan_nakes FOREIGN KEY (nakes_id) REFERENCES nakes(id),
  CONSTRAINT fk_pajak_lawan_pemasok FOREIGN KEY (pemasok_id) REFERENCES pemasok(id),
  CONSTRAINT chk_pajak_lawan_npwp CHECK (npwp IS NULL OR npwp REGEXP '^[0-9]{16}$'),
  CONSTRAINT chk_pajak_lawan_nitku CHECK (nitku IS NULL OR nitku REGEXP '^[0-9]{22}$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS bukti_potong (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_bukti         VARCHAR(30)  NOT NULL COMMENT 'Nomor internal SIMRS (BPT-YYYYMMDD-NNNN)',
  jenis            ENUM('BP21','BPPU') NOT NULL,
  masa_tahun       SMALLINT UNSIGNED NOT NULL,
  masa_bulan       TINYINT UNSIGNED NOT NULL,
  lawan_id         BIGINT UNSIGNED NOT NULL,
  counterpart_tin  CHAR(16)     NOT NULL COMMENT 'Snapshot NPWP/NIK saat dibuat',
  counterpart_nitku CHAR(22)    NOT NULL,
  nama             VARCHAR(150) NOT NULL,
  ptkp             VARCHAR(5)   NULL,
  kode_objek       VARCHAR(12)  NOT NULL,
  fasilitas        VARCHAR(20)  NOT NULL DEFAULT 'N/A',
  bruto            DECIMAL(16,2) NOT NULL,
  deemed           DECIMAL(6,2)  NOT NULL DEFAULT 100,
  dpp              DECIMAL(16,2) NOT NULL,
  tarif            DECIMAL(6,3)  NOT NULL,
  pph              DECIMAL(16,2) NOT NULL,
  dokumen_jenis    VARCHAR(30)  NOT NULL DEFAULT 'CommercialInvoice',
  dokumen_no       VARCHAR(60)  NOT NULL,
  dokumen_tanggal  DATE         NOT NULL,
  tanggal_potong   DATE         NOT NULL,
  sumber           ENUM('JASPEL_MITRA','HUTANG','MANUAL') NOT NULL,
  ref_tipe         VARCHAR(30)  NULL,
  ref_id           BIGINT UNSIGNED NULL,
  jurnal_id        BIGINT UNSIGNED NULL,
  status           ENUM('AKTIF','BATAL') NOT NULL DEFAULT 'AKTIF',
  no_bupot_djp     VARCHAR(40)  NULL COMMENT 'Nomor bukti potong dari Coretax setelah diunggah',
  dilaporkan_at    DATETIME     NULL,
  alasan_batal     VARCHAR(255) NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  -- Satu bukti potong AKTIF per sumber transaksi (idempoten).
  ref_aktif        VARCHAR(80) GENERATED ALWAYS AS (IF(status = 'AKTIF' AND ref_id IS NOT NULL, CONCAT(sumber, ':', ref_tipe, ':', ref_id), NULL)) STORED,
  UNIQUE KEY uq_bupot_no (no_bukti),
  UNIQUE KEY uq_bupot_ref_aktif (ref_aktif),
  KEY idx_bupot_masa (masa_tahun, masa_bulan, jenis, status),
  KEY idx_bupot_lawan (lawan_id),
  KEY idx_bupot_ref (ref_tipe, ref_id),
  CONSTRAINT fk_bupot_lawan FOREIGN KEY (lawan_id) REFERENCES pajak_lawan(id),
  CONSTRAINT fk_bupot_objek FOREIGN KEY (kode_objek) REFERENCES pajak_objek(kode),
  CONSTRAINT fk_bupot_jurnal FOREIGN KEY (jurnal_id) REFERENCES jurnal(id),
  CONSTRAINT chk_bupot_nilai CHECK (bruto >= 0 AND dpp >= 0 AND pph >= 0 AND masa_bulan BETWEEN 1 AND 12)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jaspel_mitra (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  gaji_periode_id  BIGINT UNSIGNED NOT NULL COMMENT 'Periode distribusi jasa pelayanan (jaspel_periode.gaji_periode_id)',
  bulan_layanan    CHAR(7)      NOT NULL,
  nakes_id         BIGINT UNSIGNED NOT NULL,
  lawan_id         BIGINT UNSIGNED NOT NULL,
  bruto            DECIMAL(16,2) NOT NULL,
  dpp              DECIMAL(16,2) NOT NULL,
  pph21            DECIMAL(16,2) NOT NULL,
  neto             DECIMAL(16,2) NOT NULL,
  tanggal          DATE         NOT NULL COMMENT 'Tanggal penetapan = tanggal pemotongan',
  status           ENUM('DITETAPKAN','DIBAYAR','BATAL') NOT NULL DEFAULT 'DITETAPKAN',
  bukti_potong_id  BIGINT UNSIGNED NULL,
  jurnal_id        BIGINT UNSIGNED NULL,
  jurnal_bayar_id  BIGINT UNSIGNED NULL,
  rekening_id      BIGINT UNSIGNED NULL,
  referensi_bayar  VARCHAR(80)  NULL,
  dibayar_at       DATETIME     NULL,
  ditetapkan_by    BIGINT UNSIGNED NULL,
  dibayar_by       BIGINT UNSIGNED NULL,
  alasan_batal     VARCHAR(255) NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  aktif_key        VARCHAR(50) GENERATED ALWAYS AS (IF(status <> 'BATAL', CONCAT(gaji_periode_id, ':', nakes_id), NULL)) STORED,
  UNIQUE KEY uq_jaspel_mitra_aktif (aktif_key),
  KEY idx_jaspel_mitra_periode (gaji_periode_id, status),
  CONSTRAINT fk_jmitra_periode FOREIGN KEY (gaji_periode_id) REFERENCES gaji_periode(id),
  CONSTRAINT fk_jmitra_nakes FOREIGN KEY (nakes_id) REFERENCES nakes(id),
  CONSTRAINT fk_jmitra_lawan FOREIGN KEY (lawan_id) REFERENCES pajak_lawan(id),
  CONSTRAINT fk_jmitra_bupot FOREIGN KEY (bukti_potong_id) REFERENCES bukti_potong(id),
  CONSTRAINT fk_jmitra_rekening FOREIGN KEY (rekening_id) REFERENCES rekening_kas(id),
  CONSTRAINT chk_jmitra_nilai CHECK (bruto > 0 AND pph21 >= 0 AND neto = bruto - pph21)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
