-- =============================================================================
-- 790 — IZIN ADMIN RS = GABUNGAN IZIN PERAN LAYANAN YANG IA KELOLA (aturan akses berjenjang, migrasi 470)
--
-- Admin RS hanya boleh menetapkan peran yang izinnya ⊆ izinnya sendiri (modules/pengguna). Agar Admin RS
-- tetap bisa membuat akun DOKTER, PERAWAT, APOTEKER, KASIR & PENDAFTARAN setelah modul-modul baru
-- (migrasi 654–759) menambah izin ke peran-peran itu, ADMIN diberi gabungan izin kelima peran tersebut —
-- DIHITUNG DINAMIS (tidak ada daftar izin tertulis di sini, jadi modul baru berikutnya cukup menjalankan
-- ulang logika yang sama di database/seeds/seed.js).
--
-- PEMISAHAN TUGAS: izin keuangan/penggajian `akuntansi.jurnal` & `gaji.proses` TIDAK pernah ikut.
-- Peran berizin "*" (Super Admin) tidak disentuh. Idempoten.
-- =============================================================================
SET NAMES utf8mb4;

DROP TEMPORARY TABLE IF EXISTS _izin_admin_gabungan;
CREATE TEMPORARY TABLE _izin_admin_gabungan (kode VARCHAR(100) NOT NULL PRIMARY KEY) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO _izin_admin_gabungan (kode)
SELECT jt.kode
  FROM peran p,
       JSON_TABLE(p.izin, '$[*]' COLUMNS (kode VARCHAR(100) PATH '$')) jt
 WHERE p.kode IN ('ADMIN', 'DOKTER', 'PERAWAT', 'APOTEKER', 'KASIR', 'PENDAFTARAN')
   AND jt.kode IS NOT NULL
   AND (p.kode = 'ADMIN' OR jt.kode NOT IN ('*', 'akuntansi.jurnal', 'gaji.proses'));

-- Tabel sementara MySQL tidak boleh dirujuk dua kali dalam satu pernyataan → lewat variabel sesi.
SET @izin_admin_gabungan := (SELECT JSON_ARRAYAGG(kode) FROM _izin_admin_gabungan);

UPDATE peran
   SET izin = @izin_admin_gabungan
 WHERE kode = 'ADMIN'
   AND NOT JSON_CONTAINS(izin, '"*"')
   AND @izin_admin_gabungan IS NOT NULL;

SET @izin_admin_gabungan := NULL;

DROP TEMPORARY TABLE IF EXISTS _izin_admin_gabungan;
