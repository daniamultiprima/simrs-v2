-- =============================================================================
--  160 (lanjutan 3) — izin keamanan untuk peran yang relevan.
--  Rekam Medis meninjau akses darurat & melihat log akses RM (hak pasien atas
--  informasi siapa yang mengakses datanya); Admin RS mengelola sesi & reset 2FA.
-- =============================================================================
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'keamanan.akses_log')
 WHERE kode IN ('ADMIN', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"keamanan.akses_log"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'keamanan.btg_tinjau')
 WHERE kode IN ('ADMIN', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"keamanan.btg_tinjau"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'keamanan.sesi')
 WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"keamanan.sesi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'keamanan.reset_2fa')
 WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"keamanan.reset_2fa"') AND NOT JSON_CONTAINS(izin, '"*"');
