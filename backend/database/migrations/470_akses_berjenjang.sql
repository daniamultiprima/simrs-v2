-- =============================================================================
-- 470 — AKSES BERJENJANG (least privilege) — lihat docs/KEAMANAN.md §"Model akses 470"
--
--  1. Depo farmasi per petugas: izin baru `farmasi.semua_depo` + peran KEPALA_FARMASI.
--     Petugas farmasi lain dibatasi depo pada unit kerja akunnya (pengguna.unit_ids).
--  2. Laporan per peran: izin `laporan.keuangan|klinis|operasional|kasir`.
--  3. Admin RS hanya boleh menetapkan peran yang seluruh izinnya ia miliki → ADMIN diberi
--     gabungan izin peran pelayanan yang memang ia kelola (bukan Keuangan/SDM/Logistik/
--     Manajemen/Kepala Unit — akun peran itu dikelola Super Admin).
--
-- Idempoten (union JSON; tidak menghapus izin yang sudah ada). Pada database BARU peran
-- dibuat oleh seed.js (yang memuat aturan yang sama); di sini untuk instalasi yang berjalan.
-- =============================================================================

-- 1. Peran Kepala Instalasi Farmasi (semua depo).
INSERT IGNORE INTO peran (kode, nama, level, deskripsi, izin, is_sistem)
VALUES ('KEPALA_FARMASI', 'Kepala Instalasi Farmasi', 60, 'Supervisi seluruh depo farmasi: telaah, penyerahan, stok, laporan farmasi',
        JSON_ARRAY('dashboard.lihat', 'pasien.lihat', 'antrean.lihat', 'antrean.kelola', 'rme.lihat', 'farmasi.lihat', 'farmasi.telaah',
                   'farmasi.serah', 'farmasi.stok', 'farmasi.semua_depo', 'laporan.lihat', 'laporan.ekspor', 'laporan.operasional',
                   'emar.lihat', 'cdss.kelola', 'logistik.lihat', 'logistik.minta', 'logistik.terima', 'ikp.lapor'), 1);

-- 2. Laporan per peran (peran bawaan).
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'laporan.kasir')
 WHERE kode IN ('KASIR', 'KEUANGAN', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"laporan.kasir"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'laporan.keuangan')
 WHERE kode IN ('KEUANGAN', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"laporan.keuangan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'laporan.klinis')
 WHERE kode IN ('REKAM_MEDIS', 'KODER', 'MANAJEMEN', 'KEPALA_UNIT', 'KOMITE_MUTU') AND NOT JSON_CONTAINS(izin, '"laporan.klinis"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'laporan.operasional')
 WHERE kode IN ('ADMIN', 'APOTEKER', 'KEPALA_FARMASI', 'REKAM_MEDIS', 'KODER', 'MANAJEMEN', 'KEPALA_UNIT', 'KEUANGAN', 'LOGISTIK', 'KOMITE_MUTU')
   AND NOT JSON_CONTAINS(izin, '"laporan.operasional"') AND NOT JSON_CONTAINS(izin, '"*"');

-- Peran buatan Admin (bukan bawaan) yang sudah memegang laporan.lihat: pertahankan perilaku lama
-- (semua kategori) agar pekerjaan harian tidak terhenti — Admin dapat memangkasnya per peran.
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'laporan.kasir')
 WHERE is_sistem = 0 AND JSON_CONTAINS(izin, '"laporan.lihat"') AND NOT JSON_CONTAINS(izin, '"laporan.kasir"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'laporan.keuangan')
 WHERE is_sistem = 0 AND JSON_CONTAINS(izin, '"laporan.lihat"') AND NOT JSON_CONTAINS(izin, '"laporan.keuangan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'laporan.klinis')
 WHERE is_sistem = 0 AND JSON_CONTAINS(izin, '"laporan.lihat"') AND NOT JSON_CONTAINS(izin, '"laporan.klinis"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'laporan.operasional')
 WHERE is_sistem = 0 AND JSON_CONTAINS(izin, '"laporan.lihat"') AND NOT JSON_CONTAINS(izin, '"laporan.operasional"') AND NOT JSON_CONTAINS(izin, '"*"');

-- 3. ADMIN = ADMIN ∪ izin peran pelayanan yang ia kelola (agar tetap bisa membuat akun dokter,
--    perawat, apoteker, kasir, dst. di bawah aturan "peran ⊆ izin aktor").
UPDATE peran a
  JOIN (
    SELECT JSON_ARRAYAGG(x.kode) AS izin
      FROM (
        SELECT DISTINCT jt.kode
          FROM peran r,
               JSON_TABLE(r.izin, '$[*]' COLUMNS (kode VARCHAR(100) PATH '$')) jt
         WHERE r.kode IN ('ADMIN', 'PENDAFTARAN', 'DOKTER', 'PERAWAT', 'APOTEKER', 'KEPALA_FARMASI', 'LAB', 'RADIOLOGI', 'KASIR',
                          'REKAM_MEDIS', 'KODER', 'NUTRISIONIS', 'KOMITE_MUTU', 'TERAPIS', 'PETUGAS_CSSD', 'PETUGAS_AMBULANS', 'PETUGAS_JENAZAH')
           AND jt.kode IS NOT NULL AND jt.kode <> '*'
      ) x
  ) g
   SET a.izin = g.izin
 WHERE a.kode = 'ADMIN' AND NOT JSON_CONTAINS(a.izin, '"*"') AND g.izin IS NOT NULL;

-- 4. Masa transisi depo: bila SUDAH ada petugas farmasi aktif yang belum ditugaskan ke depo mana pun,
--    set Pengaturan → Keamanan "depo_tanpa_penugasan" = SEMUA (perilaku lama) agar pelayanan tidak
--    terhenti. Setelah Admin mengisi unit kerja (depo) para petugas, Super Admin mengubahnya ke TOLAK.
--    Instalasi baru (belum ada pengguna) memakai bawaan TOLAK.
INSERT INTO pengaturan (kunci, nilai, is_publik)
SELECT 'keamanan', JSON_OBJECT('depo_tanpa_penugasan', 'SEMUA'), 0
  FROM DUAL
 WHERE EXISTS (
   SELECT 1
     FROM pengguna u JOIN peran r ON r.id = u.peran_id
    WHERE u.deleted_at IS NULL AND u.aktif = 1
      AND NOT JSON_CONTAINS(r.izin, '"*"')
      AND (JSON_CONTAINS(r.izin, '"farmasi.telaah"') OR JSON_CONTAINS(r.izin, '"farmasi.serah"') OR JSON_CONTAINS(r.izin, '"farmasi.stok"'))
      AND NOT JSON_CONTAINS(r.izin, '"farmasi.semua_depo"') AND NOT JSON_CONTAINS(r.izin, '"akses.semua_unit"')
      AND NOT EXISTS (SELECT 1 FROM unit un WHERE un.jenis = 'FARMASI' AND JSON_CONTAINS(COALESCE(u.unit_ids, JSON_ARRAY()), CAST(un.id AS JSON)))
 )
ON DUPLICATE KEY UPDATE nilai = IF(JSON_CONTAINS_PATH(nilai, 'one', '$.depo_tanpa_penugasan'), nilai, JSON_SET(nilai, '$.depo_tanpa_penugasan', 'SEMUA'));
