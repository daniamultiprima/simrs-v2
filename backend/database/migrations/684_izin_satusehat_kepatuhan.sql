-- =============================================================================
--  684 — Izin dashboard kepatuhan 5 modul SATUSEHAT (N1-05) untuk manajemen & komite mutu.
--  Tidak ada kode izin baru (memakai satusehat.lihat — sudah dimiliki ADMIN & REKAM_MEDIS).
--  Database baru memperoleh izin yang sama dari database/seeds/izin-peran/satusehat-lanjut.js.
-- =============================================================================
SET NAMES utf8mb4;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'satusehat.lihat')
 WHERE kode IN ('MANAJEMEN','KOMITE_MUTU') AND JSON_VALID(izin)
   AND NOT JSON_CONTAINS(izin, '"satusehat.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
