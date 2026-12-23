-- =============================================================================
--  689 — Admin RS (peran ADMIN) memegang seluruh izin registri KJSU (N1-13).
--  Model akses berjenjang: ADMIN wajib memegang semua izin peran DOKTER agar dapat membuat akun
--  dokter/verifikator (tests/akses-berjenjang.test.js). Database baru: seeds/izin-peran/satusehat-program.js.
-- =============================================================================
SET NAMES utf8mb4;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'registri.lihat')
 WHERE kode = 'ADMIN' AND JSON_VALID(izin) AND NOT JSON_CONTAINS(izin, '"registri.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'registri.tulis')
 WHERE kode = 'ADMIN' AND JSON_VALID(izin) AND NOT JSON_CONTAINS(izin, '"registri.tulis"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'registri.verifikasi')
 WHERE kode = 'ADMIN' AND JSON_VALID(izin) AND NOT JSON_CONTAINS(izin, '"registri.verifikasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'registri.ekspor')
 WHERE kode = 'ADMIN' AND JSON_VALID(izin) AND NOT JSON_CONTAINS(izin, '"registri.ekspor"') AND NOT JSON_CONTAINS(izin, '"*"');
