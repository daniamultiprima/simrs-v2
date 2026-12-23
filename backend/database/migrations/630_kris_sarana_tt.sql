-- =============================================================================
-- 630 — KRIS SEBAGAI ATRIBUT KEPATUHAN RUANGAN + JENIS UNIT RAWAT KHUSUS
--       (backlog P1-07 & P2-02, docs/ANALISIS-GAP-2026.md §2.4/§2.6)
--
-- Sebelumnya KRIS dimodelkan sebagai baris master `kelas` (001_schema.sql), sehingga
-- kepatuhan 12 kriteria, kapasitas, alokasi TT JKN, dan rasio isolasi tidak bisa dihitung.
-- Model baru:
--   * `kelas`         = kelas TARIF / HAK penjamin saja (VVIP, VIP, I, II, III, ICU, ...).
--   * `kamar.kris_*`  = atribut kepatuhan ruangan KRIS (Perpres 59/2024 Ps. 46A):
--                       peruntukan KRIS, status & skor penilaian 12 kriteria, kapasitas maks,
--                       pembagian ruang (jenis kelamin, usia, isolasi/penyakit infeksi).
--   * `kamar_kris_penilaian` = riwayat penilaian 12 kriteria per kamar (hasil per butir,
--                       bukti foto lewat lampiran entitas `kamar_kris_penilaian`).
--   * `tempat_tidur.alokasi_jkn` = TT dialokasikan untuk peserta JKN (dibaca Aplicares &
--                       laporan skor sarana TT).
--   * `unit.jenis` + HCU, ICCU, NICU, PICU, PERINATOLOGI, JIWA, VK — unit rawat yang
--                       dikecualikan dari penilaian KRIS (intensif, perinatal, jiwa, ruang
--                       dengan fasilitas khusus) & dipetakan ke tipe TT SIRANAP.
--
-- MIGRASI DATA (aman, tanpa menghapus):
--   * kamar yang memakai kelas lama "KRIS" → kris_peruntukan = 1, kapasitas_maks = 4,
--     status BELUM_DINILAI (belum ada bukti penilaian). Baris kelas "KRIS" TIDAK dihapus
--     (dirujuk kunjungan, segmen bed, tarif, pemetaan Aplicares/SIRANAP) — hanya diganti
--     namanya bila masih nama bawaan, sebagai kelas tarif ruang standar. Admin dapat
--     memindahkan kamar ke kelas tarif yang sesuai lewat Master → Kamar.
--   * kamar di unit intensif (ICU) → DIKECUALIKAN (Ps. 46A: perawatan intensif).
--   * TT di kelas VIP/VVIP → alokasi_jkn = 0; TT lain → 1 (perilaku Aplicares tidak berubah).
-- =============================================================================
SET NAMES utf8mb4;

-- ---- unit.jenis: tambah jenis unit rawat khusus tanpa menghapus nilai yang ada ----
SET @ct := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'unit' AND COLUMN_NAME = 'jenis');
SET @ct := IF(INSTR(@ct, "'HCU'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'HCU')"), @ct);
SET @ct := IF(INSTR(@ct, "'ICCU'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'ICCU')"), @ct);
SET @ct := IF(INSTR(@ct, "'NICU'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'NICU')"), @ct);
SET @ct := IF(INSTR(@ct, "'PICU'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'PICU')"), @ct);
SET @ct := IF(INSTR(@ct, "'PERINATOLOGI'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'PERINATOLOGI')"), @ct);
SET @ct := IF(INSTR(@ct, "'JIWA'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'JIWA')"), @ct);
SET @ct := IF(INSTR(@ct, "'VK'") = 0, CONCAT(LEFT(@ct, LENGTH(@ct) - 1), ",'VK')"), @ct);
SET @sql := CONCAT('ALTER TABLE unit MODIFY jenis ', @ct, ' NOT NULL');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ---- kamar: atribut KRIS & pembagian ruang ---------------------------------------
ALTER TABLE kamar
  ADD COLUMN kris_peruntukan   TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = kamar disiapkan sebagai ruang KRIS (peserta JKN)' AFTER is_isolasi,
  ADD COLUMN kris_status       ENUM('BELUM_DINILAI','MEMENUHI','BELUM_MEMENUHI','DIKECUALIKAN') NOT NULL DEFAULT 'BELUM_DINILAI' AFTER kris_peruntukan,
  ADD COLUMN kris_skor         TINYINT UNSIGNED NULL COMMENT 'Jumlah kriteria terpenuhi (0–12) pada penilaian terakhir' AFTER kris_status,
  ADD COLUMN kris_dinilai_at   DATE         NULL AFTER kris_skor,
  ADD COLUMN kris_alasan_kecuali VARCHAR(255) NULL COMMENT 'Dasar pengecualian (intensif, perinatologi, jiwa, fasilitas khusus)' AFTER kris_dinilai_at,
  ADD COLUMN kapasitas_maks    TINYINT UNSIGNED NULL COMMENT 'Kapasitas maksimal TT kamar (KRIS: ≤ 4)' AFTER kris_alasan_kecuali,
  ADD COLUMN peruntukan_jk     ENUM('L','P','CAMPUR') NOT NULL DEFAULT 'CAMPUR' COMMENT 'Pembagian ruang menurut jenis kelamin' AFTER kapasitas_maks,
  ADD COLUMN peruntukan_usia   ENUM('DEWASA','ANAK','BAYI','CAMPUR') NOT NULL DEFAULT 'CAMPUR' COMMENT 'Pembagian ruang menurut usia' AFTER peruntukan_jk,
  ADD COLUMN jenis_isolasi     ENUM('AIRBORNE','DROPLET','KONTAK','IMUNOKOMPROMI') NULL COMMENT 'Diisi untuk kamar isolasi (penyakit infeksi/non-infeksi)' AFTER peruntukan_usia,
  ADD COLUMN tekanan_negatif   TINYINT(1)   NOT NULL DEFAULT 0 AFTER jenis_isolasi,
  ADD KEY idx_kamar_kris (kris_status, kris_peruntukan);

-- ---- tempat_tidur: alokasi JKN ------------------------------------------------------
ALTER TABLE tempat_tidur
  ADD COLUMN alokasi_jkn TINYINT(1) NOT NULL DEFAULT 1 COMMENT '1 = TT dialokasikan untuk peserta JKN (Aplicares, skor sarana TT)' AFTER status;

-- ---- Riwayat penilaian 12 kriteria per kamar ----------------------------------------
CREATE TABLE IF NOT EXISTS kamar_kris_penilaian (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kamar_id      BIGINT UNSIGNED NOT NULL,
  tanggal       DATE         NOT NULL COMMENT 'Tanggal verifikasi lapangan',
  hasil         JSON         NOT NULL COMMENT '{ "K01": { "memenuhi": true, "catatan": "..." }, ... } — kode di modules/kris/kriteria.js',
  skor          TINYINT UNSIGNED NOT NULL COMMENT 'Jumlah kriteria terpenuhi',
  memenuhi      TINYINT(1)   NOT NULL COMMENT '1 = seluruh 12 kriteria terpenuhi',
  penilai       VARCHAR(150) NOT NULL COMMENT 'Nama tim/petugas penilai',
  catatan       VARCHAR(1000) NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_kris_penilaian_kamar (kamar_id, tanggal),
  CONSTRAINT fk_kris_penilaian_kamar FOREIGN KEY (kamar_id) REFERENCES kamar(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Migrasi data -----------------------------------------------------------------
UPDATE kamar km JOIN kelas kl ON kl.id = km.kelas_id
   SET km.kris_peruntukan = 1, km.kapasitas_maks = COALESCE(km.kapasitas_maks, 4)
 WHERE kl.kode = 'KRIS';

UPDATE kamar km JOIN unit u ON u.id = km.unit_id
   SET km.kris_status = 'DIKECUALIKAN', km.kris_alasan_kecuali = 'Perawatan intensif — dikecualikan dari KRIS (Perpres 59/2024 Ps. 46A)'
 WHERE u.jenis = 'ICU' AND km.kris_status = 'BELUM_DINILAI';

UPDATE kamar km SET km.jenis_isolasi = 'KONTAK' WHERE km.is_isolasi = 1 AND km.jenis_isolasi IS NULL;

UPDATE tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id JOIN kelas kl ON kl.id = km.kelas_id
   SET tt.alokasi_jkn = 0
 WHERE kl.kode IN ('VIP', 'VVIP');

-- Kelas "KRIS" lama → kelas tarif ruang standar (nama bawaan saja; nama yang sudah disesuaikan RS tidak ditimpa).
UPDATE kelas SET nama = 'Kelas Standar (tarif ruang KRIS)'
 WHERE kode = 'KRIS' AND nama = 'KRIS (Kelas Rawat Inap Standar)';

-- Target skor sarana TT (dapat diubah di halaman Kepatuhan KRIS). PP 47/2021 Ps. 18: TT KRIS
-- ≥ 60% (RS pemerintah) / ≥ 40% (RS swasta); kredensialing FKRTL 2026: isolasi ≥ 10% TT,
-- alokasi TT JKN RS swasta ≥ 60% (verifikasi ke surat resmi BPJS).
INSERT IGNORE INTO pengaturan (kunci, nilai, is_publik) VALUES
  ('sarana_tt', JSON_OBJECT('kepemilikan', 'SWASTA', 'target_kris_persen', 40, 'target_jkn_persen', 60, 'target_isolasi_persen', 10, 'maks_bed_kris', 4), 0);
