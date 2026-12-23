-- =============================================================================
-- 674 — IZIN & PERAN KLAIM JKN LANJUTAN (ANALISIS-GAP-2026-NOV N2-07)
--
-- `klaim.fraud` (config/permissions/bpjs.js) membuka analitik pola kecurangan & register kasus.
-- Permenkes 36/2015 jo. 16/2019: deteksi & penanganan dilakukan TIM PENCEGAHAN KECURANGAN JKN RS,
-- sehingga izin ini HANYA diberikan ke peran baru TIM_PK_JKN (Admin RS menugaskan anggota tim).
-- Fitur N1-06/07/08, N2-01, N2-02 memakai izin klaim yang sudah ada (klaim.lihat/koding/kelola).
-- Database baru: database/seeds/izin-peran/klaim-lanjut.js.
-- =============================================================================
SET NAMES utf8mb4;

INSERT IGNORE INTO peran (kode, nama, deskripsi, izin, is_sistem)
VALUES ('TIM_PK_JKN', 'Tim Pencegahan Kecurangan JKN', 'Deteksi pola kecurangan klaim, register kasus dugaan & tindak lanjut (Permenkes 16/2019)',
        JSON_ARRAY('dashboard.lihat', 'klaim.lihat', 'klaim.fraud'), 1);

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'klaim.fraud')
 WHERE kode = 'TIM_PK_JKN' AND NOT JSON_CONTAINS(izin, '"klaim.fraud"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'klaim.lihat')
 WHERE kode = 'TIM_PK_JKN' AND NOT JSON_CONTAINS(izin, '"klaim.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
