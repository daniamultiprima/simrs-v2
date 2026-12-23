-- =============================================================================
-- 700 — SURVEILANS KLB: TENGGAT LAPOR PER PENYAKIT (N1-02)
--
-- Dasar hukum diperbarui:
--   * Permenkes 1/2026 tentang Kejadian Luar Biasa, Wabah, dan Krisis Kesehatan — Ps. 174 huruf b
--     MENCABUT Permenkes 1501/MENKES/PER/X/2010 (jenis penyakit menular tertentu yang dapat
--     menimbulkan wabah) dan huruf d Permenkes 45/2014 (penyelenggaraan surveilans). Ps. 4 ayat (3)–(4):
--     surveilans KLB lewat sistem kewaspadaan dini (deteksi dini, kajian, peringatan, kesiapsiagaan);
--     Ps. 23 ayat (4): jenis penyakit potensial KLB ditetapkan Menteri.
--   * SE Dirjen P2P HK.02.02/C/861/2026 (18-02-2026) huruf B.2.c: fasyankes yang melayani/merawat
--     pasien Dengue WAJIB melapor ke dinkes kab/kota dalam 3 (tiga) jam (PE ≤ 1×24 jam).
--   * SE Dirjen P2P HK.02.02/C/1602/2026 (27-03-2026, kewaspadaan campak): seluruh kasus suspek
--     campak dilaporkan maksimal 24 jam melalui sistem surveilans yang ditetapkan.
--   * Penyakit potensial KLB lain: 24 jam (praktik laporan W1 Pedoman SKDR) — dapat diubah Admin
--     di menu Surveilans → Daftar Penyakit SKDR bila terbit SE/juknis baru.
--
-- Perubahan:
--   skdr_penyakit.tenggat_jam     tenggat lapor W1 per penyakit (NULL = tidak memicu W1)
--   skdr_penyakit.dasar_tenggat   rujukan regulasi tenggat (tampil di worklist & laporan kepatuhan)
--   surveilans_kasus.skdr_kode    kode SKDR penyakit pemicu W1 (pengelompokan laporan kepatuhan)
--   surveilans_kasus.tenggat_jam  salinan tenggat SAAT notifikasi dibuat (perubahan master kemudian
--                                 tidak mengubah tenggat kasus lama → laporan kepatuhan konsisten)
--   surveilans_kasus.dasar_tenggat, terdeteksi_at (waktu diagnosis ditegakkan = awal hitung tenggat)
-- Setiap ADD COLUMN dijaga information_schema → aman dijalankan ulang.
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'skdr_penyakit' AND COLUMN_NAME = 'tenggat_jam');
SET @sql := IF(@ada = 0,
  "ALTER TABLE skdr_penyakit
     ADD COLUMN tenggat_jam SMALLINT UNSIGNED NULL COMMENT 'Tenggat lapor W1 (jam) sejak diagnosis; NULL = tidak memicu W1' AFTER segera,
     ADD COLUMN dasar_tenggat VARCHAR(255) NULL COMMENT 'Dasar regulasi tenggat (Permenkes 1/2026, SE P2P)' AFTER tenggat_jam",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

ALTER TABLE skdr_penyakit MODIFY COLUMN segera TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = penyakit potensial KLB (Permenkes 1/2026) → notifikasi W1 dengan tenggat_jam';

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'surveilans_kasus' AND COLUMN_NAME = 'tenggat_jam');
SET @sql := IF(@ada = 0,
  "ALTER TABLE surveilans_kasus
     ADD COLUMN skdr_kode VARCHAR(4) NULL COMMENT 'Kode SKDR penyakit pemicu (W1)' AFTER icd10_kode,
     ADD COLUMN tenggat_jam SMALLINT UNSIGNED NULL COMMENT 'Tenggat lapor (jam) saat notifikasi dibuat' AFTER batas_lapor_at,
     ADD COLUMN dasar_tenggat VARCHAR(255) NULL COMMENT 'Dasar regulasi tenggat' AFTER tenggat_jam,
     ADD COLUMN terdeteksi_at DATETIME NULL COMMENT 'Waktu diagnosis/kematian = awal hitung tenggat' AFTER dasar_tenggat",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

ALTER TABLE surveilans_kasus MODIFY COLUMN batas_lapor_at DATETIME NULL COMMENT 'Tenggat pelaporan = terdeteksi_at + tenggat_jam (dengue 3 jam, campak & KLB lain 24 jam, MPDN 24 jam)';

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'surveilans_kasus' AND INDEX_NAME = 'idx_surv_tenggat');
SET @sql := IF(@ada = 0, 'ALTER TABLE surveilans_kasus ADD INDEX idx_surv_tenggat (program, batas_lapor_at)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Nilai awal tenggat: hanya diisi bila masih kosong (tidak menimpa penyesuaian Admin).
UPDATE skdr_penyakit SET tenggat_jam = 24, dasar_tenggat = 'Permenkes 1/2026 (sistem kewaspadaan dini KLB); Pedoman SKDR — laporan W1 1×24 jam'
 WHERE segera = 1 AND tenggat_jam IS NULL AND kode NOT IN ('C', 'K');
UPDATE skdr_penyakit SET tenggat_jam = 3, dasar_tenggat = 'SE Dirjen P2P HK.02.02/C/861/2026 huruf B.2.c — lapor ke dinkes kab/kota ≤ 3 jam'
 WHERE kode = 'C' AND tenggat_jam IS NULL;
UPDATE skdr_penyakit SET tenggat_jam = 24, dasar_tenggat = 'SE Dirjen P2P HK.02.02/C/1602/2026 — suspek campak dilaporkan maksimal 24 jam'
 WHERE kode = 'K' AND tenggat_jam IS NULL;

-- Kasus lama: salin tenggat 24 jam & waktu deteksi dari waktu pembuatan (perilaku sebelumnya).
UPDATE surveilans_kasus SET tenggat_jam = 24, terdeteksi_at = created_at,
       dasar_tenggat = IF(program = 'MPDN', 'Pedoman AMP-SR — notifikasi kematian ibu/perinatal ≤ 24 jam', 'Tenggat seragam 24 jam (sebelum Permenkes 1/2026)')
 WHERE batas_lapor_at IS NOT NULL AND tenggat_jam IS NULL;
UPDATE surveilans_kasus SET skdr_kode = SUBSTRING_INDEX(SUBSTRING_INDEX(kunci, 'SKDR-', -1), ':', 1)
 WHERE program = 'W1' AND skdr_kode IS NULL AND kunci LIKE '%:SKDR-%';
