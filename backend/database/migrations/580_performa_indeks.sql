-- =============================================================================
-- 580 — INDEKS PERFORMA (hasil uji volume ±1 jt kunjungan / 200 rb pasien, lihat docs/PERFORMA.md)
--
-- Setiap indeks dijaga information_schema → aman dijalankan ulang (idempoten).
-- Hanya MENAMBAH indeks / kolom tersembunyi — tidak mengubah data maupun bentuk respons API.
-- =============================================================================
SET NAMES utf8mb4;

-- Prosedur bantu: tambah indeks/kolom hanya bila belum ada.
DROP PROCEDURE IF EXISTS _perf_tambah_indeks;
CREATE PROCEDURE _perf_tambah_indeks(IN p_tabel VARCHAR(64), IN p_indeks VARCHAR(64), IN p_ddl TEXT)
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_tabel)
     AND NOT EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_tabel AND INDEX_NAME = p_indeks) THEN
    SET @ddl := p_ddl;
    PREPARE st FROM @ddl;
    EXECUTE st;
    DEALLOCATE PREPARE st;
  END IF;
END;

-- Lepas indeks lama HANYA bila indeks pengganti (awalan sama, lebih lengkap) sudah ada.
DROP PROCEDURE IF EXISTS _perf_ganti_indeks;
CREATE PROCEDURE _perf_ganti_indeks(IN p_tabel VARCHAR(64), IN p_lama VARCHAR(64), IN p_baru VARCHAR(64))
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_tabel AND INDEX_NAME = p_baru)
     AND EXISTS (SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = p_tabel AND INDEX_NAME = p_lama) THEN
    SET @ddl := CONCAT('ALTER TABLE `', p_tabel, '` DROP INDEX `', p_lama, '`');
    PREPARE st FROM @ddl;
    EXECUTE st;
    DEALLOCATE PREPARE st;
  END IF;
END;

-- 1) antrean.kunjungan_id TIDAK berindeks, padahal dipakai subquery daftar kunjungan
--    (kode antrean per baris), detail kunjungan, mulai/pulang/batal (… FOR UPDATE!).
--    Tanpa indeks: setiap baris daftar kunjungan memindai seluruh antrean (750 rb baris)
--    → daftar kunjungan hari ini 46–180 dtk, worklist RI aktif > 2 menit; transaksi
--    pulang/batal mengunci seluruh tabel antrean.
CALL _perf_tambah_indeks('antrean', 'idx_antrean_kunjungan',
  'ALTER TABLE antrean ADD INDEX idx_antrean_kunjungan (kunjungan_id, jenis)');

-- 2) Worklist "pasien aktif" (IGD belum selesai, RI dirawat, dashboard): status NOT IN
--    ('SELESAI','BATAL') hanya menyisakan ratusan baris dari 1 jt → indeks diawali status.
CALL _perf_tambah_indeks('kunjungan', 'idx_kunjungan_status',
  'ALTER TABLE kunjungan ADD INDEX idx_kunjungan_status (status, jenis, waktu_daftar)');

-- 3) Daftar pasien tanpa filter: COUNT(*) & halaman dalam (OFFSET) memakai indeks sempit
--    (deleted_at, id) — bukan memindai baris pasien yang lebar.
CALL _perf_tambah_indeks('pasien', 'idx_pasien_hapus',
  'ALTER TABLE pasien ADD INDEX idx_pasien_hapus (deleted_at)');

-- 4) Cari No. RM berakhiran ("…3938"): kolom tersembunyi REVERSE(no_rm) berindeks
--    → LIKE '8393%' (range scan). INVISIBLE: tidak ikut SELECT * / INSERT tanpa daftar kolom.
SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pasien' AND COLUMN_NAME = 'no_rm_balik');
SET @sql := IF(@ada = 0,
  "ALTER TABLE pasien ADD COLUMN no_rm_balik VARCHAR(12) GENERATED ALWAYS AS (REVERSE(no_rm)) VIRTUAL INVISIBLE COMMENT 'Indeks cari akhiran No. RM (core/cari.js)'",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;
CALL _perf_tambah_indeks('pasien', 'idx_pasien_rm_balik',
  'ALTER TABLE pasien ADD INDEX idx_pasien_rm_balik (no_rm_balik)');

-- 5) (Dipindah ke 581: cari nama pasien memakai indeks penutup (nama, deleted_at); FULLTEXT
--    ngram yang sempat ada di versi awal migrasi ini dilepas lagi oleh 581.)

-- 6) Konsol antrean SATUSEHAT: urut updated_at (bawaan) & filter status — sebelumnya
--    filesort seluruh antrean (±1 jt baris) setiap kali halaman dibuka.
CALL _perf_tambah_indeks('satusehat_antrian', 'idx_ssantrian_update',
  'ALTER TABLE satusehat_antrian ADD INDEX idx_ssantrian_update (updated_at)');
CALL _perf_tambah_indeks('satusehat_antrian', 'idx_ssantrian_status_update',
  'ALTER TABLE satusehat_antrian ADD INDEX idx_ssantrian_status_update (status, updated_at)');

-- 7) Laporan akuntansi (neraca saldo, laba rugi, posisi keuangan, buku besar): agregat
--    SUM(debit/kredit) per akun atas ±1,7 jt baris jurnal_detail. Indeks PENUTUP (covering)
--    → join jurnal ↔ detail cukup membaca indeks, tanpa lompat ke baris tabel.
--    Indeks lama (jurnal_id) & (akun_id, jurnal_id) adalah awalan indeks baru → dilepas
--    (FK tetap terlayani indeks baru; biaya tulis tidak bertambah).
CALL _perf_tambah_indeks('jurnal_detail', 'idx_jd_jurnal_cover',
  'ALTER TABLE jurnal_detail ADD INDEX idx_jd_jurnal_cover (jurnal_id, akun_id, debit, kredit, unit_id)');
CALL _perf_ganti_indeks('jurnal_detail', 'idx_jd_jurnal', 'idx_jd_jurnal_cover');
CALL _perf_tambah_indeks('jurnal_detail', 'idx_jd_akun_cover',
  'ALTER TABLE jurnal_detail ADD INDEX idx_jd_akun_cover (akun_id, jurnal_id, debit, kredit)');
CALL _perf_ganti_indeks('jurnal_detail', 'idx_jd_akun', 'idx_jd_akun_cover');

-- 8) Kartu stok: saldo awal & saldo berjalan = SUM(qty) per barang/depo/rentang waktu →
--    qty ikut di indeks (covering). Indeks lama (barang_id, unit_id, created_at) = awalannya.
CALL _perf_tambah_indeks('stok_mutasi', 'idx_mutasi_kartu',
  'ALTER TABLE stok_mutasi ADD INDEX idx_mutasi_kartu (barang_id, unit_id, created_at, qty)');
CALL _perf_ganti_indeks('stok_mutasi', 'idx_mutasi_barang', 'idx_mutasi_kartu');

-- 9) Daftar jurnal (Akuntansi → Jurnal): filter & urut j.tanggal tanpa status — indeks lama
--    diawali status sehingga daftar memindai seluruh jurnal (±600 rb baris).
CALL _perf_tambah_indeks('jurnal', 'idx_jurnal_tgl',
  'ALTER TABLE jurnal ADD INDEX idx_jurnal_tgl (tanggal)');

DROP PROCEDURE IF EXISTS _perf_tambah_indeks;
DROP PROCEDURE IF EXISTS _perf_ganti_indeks;
