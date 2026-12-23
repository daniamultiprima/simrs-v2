-- =============================================================================
-- 643 — IZIN MODUL KLINIS KRITIS (ICU flowsheet, RRT/Code Blue) untuk peran bawaan.
--   icu.lihat / icu.tulis           : lembar observasi intensif, balans cairan, titrasi, skor SOFA/APACHE II
--   rrt.lihat / rrt.aktifkan / rrt.respon : log & papan RRT, aktivasi manual, respons tim
-- Idempoten (union JSON, tidak menghapus izin). Pada database BARU peran dibuat seed.js
-- (blok "Klinis kritis 640–643" memuat aturan yang sama).
-- ADMIN ikut memegang izin ini (aturan "izin peran ⊆ izin aktor", lihat migrasi 470).
-- =============================================================================
DROP PROCEDURE IF EXISTS _kk_beri_izin;
CREATE PROCEDURE _kk_beri_izin(IN p_peran VARCHAR(40), IN p_izin VARCHAR(100))
BEGIN
  UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', p_izin)
   WHERE kode = p_peran AND NOT JSON_CONTAINS(izin, JSON_QUOTE(p_izin)) AND NOT JSON_CONTAINS(izin, '"*"');
END;

CALL _kk_beri_izin('DOKTER', 'icu.lihat');
CALL _kk_beri_izin('DOKTER', 'icu.tulis');
CALL _kk_beri_izin('DOKTER', 'rrt.lihat');
CALL _kk_beri_izin('DOKTER', 'rrt.aktifkan');
CALL _kk_beri_izin('DOKTER', 'rrt.respon');
CALL _kk_beri_izin('PERAWAT', 'icu.lihat');
CALL _kk_beri_izin('PERAWAT', 'icu.tulis');
CALL _kk_beri_izin('PERAWAT', 'rrt.lihat');
CALL _kk_beri_izin('PERAWAT', 'rrt.aktifkan');
CALL _kk_beri_izin('KEPALA_UNIT', 'icu.lihat');
CALL _kk_beri_izin('KEPALA_UNIT', 'rrt.lihat');
CALL _kk_beri_izin('KOMITE_MUTU', 'rrt.lihat');
CALL _kk_beri_izin('MANAJEMEN', 'rrt.lihat');
CALL _kk_beri_izin('ADMIN', 'icu.lihat');
CALL _kk_beri_izin('ADMIN', 'icu.tulis');
CALL _kk_beri_izin('ADMIN', 'rrt.lihat');
CALL _kk_beri_izin('ADMIN', 'rrt.aktifkan');
CALL _kk_beri_izin('ADMIN', 'rrt.respon');

DROP PROCEDURE IF EXISTS _kk_beri_izin;
