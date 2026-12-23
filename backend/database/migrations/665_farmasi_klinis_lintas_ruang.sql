-- =============================================================================
-- 665 — FARMASI KLINIS LINTAS RUANG RAWAT (PTO & UDD)
--
-- Apoteker klinis melayani semua ruang rawat inap, tetapi akunnya biasanya dibatasi ke unit farmasi
-- (pengguna.unit_ids) → worklist PTO kosong & ruangan UDD ditolak. Izin baru
-- `farmasi_klinis.semua_ruang` (config/permissions/farmasi-klinis.js) membuka PTO/UDD untuk ruang
-- rawat inap/intensif mana pun, HANYA di modul tersebut (modules/klinis-common/akses.js). Aturan pasien
-- rahasia & log akses RM tetap berlaku. Database baru memperolehnya dari database/seeds/seed.js.
-- =============================================================================
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'farmasi_klinis.semua_ruang')
 WHERE kode IN ('APOTEKER', 'KEPALA_FARMASI', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"farmasi_klinis.semua_ruang"') AND NOT JSON_CONTAINS(izin, '"*"');
