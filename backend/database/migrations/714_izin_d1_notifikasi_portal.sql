-- =============================================================================
-- 714 — IZIN PAKET D1 (waktu tunggu & kekosongan obat, notifikasi proaktif, WhatsApp, portal lanjutan)
--
-- Izin baru (src/config/permissions/notifikasi-portal.js):
--   obat_kosong.lihat/verifikasi/bayar · wa_inbox.lihat/balas · resep_ulang.lihat/validasi · edukasi.kelola
-- Database baru memperolehnya dari database/seeds/izin-peran/notifikasi-portal.js.
-- Prinsip least privilege: verifikasi penggantian biaya JKN oleh Kepala Instalasi Farmasi (bukan
-- petugas yang mencatat), pembayaran pengembalian dana hanya oleh kasir. ADMIN memegang semua izin peran
-- bawaan agar dapat menetapkan peran tsb (aturan peran berjenjang).
-- =============================================================================
SET NAMES utf8mb4;
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'obat_kosong.lihat')
 WHERE kode IN ('APOTEKER', 'KEPALA_FARMASI', 'KEUANGAN', 'MANAJEMEN', 'KOMITE_MUTU', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"obat_kosong.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'resep_ulang.lihat')
 WHERE kode IN ('APOTEKER', 'KEPALA_FARMASI', 'DOKTER', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"resep_ulang.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'resep_ulang.validasi')
 WHERE kode IN ('APOTEKER', 'KEPALA_FARMASI', 'DOKTER', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"resep_ulang.validasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'obat_kosong.verifikasi')
 WHERE kode IN ('KEPALA_FARMASI', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"obat_kosong.verifikasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'obat_kosong.bayar')
 WHERE kode IN ('KASIR', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"obat_kosong.bayar"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'wa_inbox.lihat')
 WHERE kode IN ('PENDAFTARAN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"wa_inbox.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'wa_inbox.balas')
 WHERE kode IN ('PENDAFTARAN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"wa_inbox.balas"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'edukasi.kelola')
 WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"edukasi.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
