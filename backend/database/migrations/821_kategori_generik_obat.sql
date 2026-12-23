-- =============================================================================
--  821 — KATEGORI OBAT: GENERIK / GENERIK BERMEREK / PATEN
--
--  barang.kategori_generik
--    GENERIK          = obat generik (nama zat aktif, mis. "Amlodipine 5 mg")
--    GENERIK_BERMEREK = obat generik bernama dagang (branded generic, mis. "Tensivask")
--    PATEN            = obat originator / inovator (mis. "Norvasc")
--    NULL             = belum diklasifikasikan (diisi farmasi di Master Data › Obat & Barang Farmasi)
--
--  Ditampilkan sebagai label saat dokter memilih obat di resep dan dipakai untuk menawarkan obat
--  pengganti dengan zat aktif sama. barang.is_generik (RL 3.17/3.18) tetap ada & diselaraskan:
--  GENERIK → 1, GENERIK_BERMEREK/PATEN → 0 (RL: generik bermerek termasuk "non generik").
--
--  Isi awal: is_generik = 1 → GENERIK, is_generik = 0 → PATEN (label lama "Non generik (paten)"),
--  is_generik kosong → GENERIK bila nama dagang diawali nama generik (tebakan yang sama dengan RL);
--  sisanya dibiarkan kosong. Hanya jenis OBAT. Idempoten.
-- =============================================================================
SET NAMES utf8mb4;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barang' AND COLUMN_NAME = 'kategori_generik');
SET @sql := IF(@ada = 0,
  "ALTER TABLE barang ADD COLUMN kategori_generik ENUM('GENERIK','GENERIK_BERMEREK','PATEN') NULL COMMENT 'Generik / generik bermerek / paten (originator); NULL = belum diklasifikasikan' AFTER is_generik, ADD KEY idx_barang_kategori_generik (kategori_generik)",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

UPDATE barang
   SET kategori_generik = CASE
         WHEN is_generik = 1 THEN 'GENERIK'
         WHEN is_generik = 0 THEN 'PATEN'
         WHEN nama_generik IS NOT NULL AND nama_generik <> '' AND nama LIKE CONCAT(nama_generik, '%') THEN 'GENERIK'
         ELSE NULL
       END
 WHERE kategori_generik IS NULL AND jenis = 'OBAT';

-- Selaraskan is_generik untuk baris yang kini berkategori (RL 3.17/3.18 membaca is_generik).
UPDATE barang SET is_generik = IF(kategori_generik = 'GENERIK', 1, 0)
 WHERE kategori_generik IS NOT NULL AND (is_generik IS NULL OR is_generik <> IF(kategori_generik = 'GENERIK', 1, 0));
