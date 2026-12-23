-- =============================================================================
-- 759 — IZIN GRUP RS (N3-04) untuk peran bawaan pada database yang SUDAH berjalan.
-- Database baru memperoleh izin yang sama dari database/seeds/izin-peran/grup-rs.js.
--
--   grup_rs.lihat    dashboard KPI grup (hub) / status keanggotaan (anggota)
--   grup_rs.kelola   konfigurasi hub/anggota, registrasi anggota, rotasi & cabut kunci M2M,
--                    pemetaan SSO — SENGAJA tidak diberikan ke peran mana pun selain Super Admin
--                    ("*"): kredensial M2M setara kredensial integrasi (pemisahan tugas).
--   grup_rs.master   terbitkan paket master (hub) / tinjau & terapkan paket master (anggota)
--   grup_rs.rujukan  rujukan internal grup (tetap memerlukan rujukan.lihat / rujukan.kelola)
--   grup_rs.sso      membuka RS anggota lewat SSO grup (di hub)
-- Aturan "izin peran ⊆ izin aktor" (KEAMANAN.md §2.2a): izin peran pelayanan ikut ke ADMIN.
-- =============================================================================
SET NAMES utf8mb4;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'grup_rs.lihat')
 WHERE kode IN ('MANAJEMEN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"grup_rs.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'grup_rs.sso')
 WHERE kode IN ('MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"grup_rs.sso"') AND NOT JSON_CONTAINS(izin, '"*"');

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'grup_rs.master')
 WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"grup_rs.master"') AND NOT JSON_CONTAINS(izin, '"*"');

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'grup_rs.rujukan')
 WHERE kode IN ('DOKTER', 'PENDAFTARAN', 'REKAM_MEDIS', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"grup_rs.rujukan"') AND NOT JSON_CONTAINS(izin, '"*"');
