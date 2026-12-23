-- Alokasi bed & jadwal real-time tanpa tabrakan (dua perawat memilih bed yang sama, dua jadwal
-- operasi di ruang/dokter yang sama). Idempoten.
--
-- 1. bed_tahan            : tahanan singkat (± 5 menit) saat petugas memilih bed di dialog admisi /
--                           pindah bed / alokasi permintaan. Satu tahanan per bed (PK). Petugas lain
--                           melihat "sedang dipilih oleh X" dan server menolak admisi ke bed itu.
-- 2. kunci_sumber_daya    : baris kunci (advisory lock) untuk menyerialkan pemesanan sumber daya
--                           ber-slot (ruang OK, dokter operator/anestesi) di dalam transaksi
--                           tanpa mengunci tabel master (unit/nakes) yang dirujuk banyak FK.
-- 3. Jaring pengaman DB   : satu kunjungan hanya menempati satu bed (UNIQUE tempat_tidur.kunjungan_id)
--                           dan satu bed hanya punya satu segmen hunian terbuka (kunjungan_bed).
--                           Hanya dipasang bila data lama bersih (tanpa duplikat) agar migrasi tidak gagal.

CREATE TABLE IF NOT EXISTS bed_tahan (
  tempat_tidur_id  BIGINT UNSIGNED NOT NULL PRIMARY KEY,
  pengguna_id      BIGINT UNSIGNED NOT NULL,
  pengguna_nama    VARCHAR(150) NULL,
  token            VARCHAR(64)  NOT NULL COMMENT 'id dialog di klien — satu dialog satu tahanan',
  konteks          VARCHAR(20)  NULL COMMENT 'ADMISI | PINDAH | ALOKASI',
  ditahan_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  kedaluwarsa_at   DATETIME     NOT NULL,
  KEY idx_bed_tahan_token (token),
  KEY idx_bed_tahan_kedaluwarsa (kedaluwarsa_at),
  CONSTRAINT fk_bed_tahan_tt FOREIGN KEY (tempat_tidur_id) REFERENCES tempat_tidur(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kunci_sumber_daya (
  kunci       VARCHAR(80) NOT NULL PRIMARY KEY COMMENT 'mis. ok-ruang:5, ok-nakes:12',
  dipakai_at  DATETIME    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- UNIQUE tempat_tidur.kunjungan_id (NULL boleh banyak).
SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tempat_tidur' AND INDEX_NAME = 'uq_tt_kunjungan');
SET @dup := (SELECT COUNT(*) FROM (SELECT kunjungan_id FROM tempat_tidur WHERE kunjungan_id IS NOT NULL GROUP BY kunjungan_id HAVING COUNT(*) > 1) d);
SET @sql := IF(@ada = 0 AND @dup = 0, 'ALTER TABLE tempat_tidur ADD UNIQUE KEY uq_tt_kunjungan (kunjungan_id)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Satu segmen hunian terbuka per bed.
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kunjungan_bed' AND COLUMN_NAME = 'kunci_bed_terbuka');
SET @dup := (SELECT COUNT(*) FROM (SELECT tempat_tidur_id FROM kunjungan_bed WHERE keluar_at IS NULL GROUP BY tempat_tidur_id HAVING COUNT(*) > 1) d);
SET @sql := IF(@ada = 0 AND @dup = 0,
  "ALTER TABLE kunjungan_bed
     ADD COLUMN kunci_bed_terbuka BIGINT UNSIGNED GENERATED ALWAYS AS (IF(keluar_at IS NULL, tempat_tidur_id, NULL)) STORED COMMENT 'jaring pengaman: satu hunian terbuka per bed',
     ADD UNIQUE KEY uq_kbed_bed_terbuka (kunci_bed_terbuka)",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- Indeks pencarian bentrok dokter di jadwal operasi (operator / anestesi per tanggal).
SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jadwal_operasi' AND INDEX_NAME = 'idx_jop_operator_tgl');
SET @sql := IF(@ada = 0, 'ALTER TABLE jadwal_operasi ADD KEY idx_jop_operator_tgl (dokter_operator_id, tanggal_operasi)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jadwal_operasi' AND INDEX_NAME = 'idx_jop_anestesi_tgl');
SET @sql := IF(@ada = 0, 'ALTER TABLE jadwal_operasi ADD KEY idx_jop_anestesi_tgl (dokter_anestesi_id, tanggal_operasi)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
