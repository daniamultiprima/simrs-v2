-- =============================================================================
-- 623 — Izin bawaan modul Pelindungan Data, Permintaan Subjek Data, Downtime, Asesmen Keamanan.
-- Union (tidak menghapus penyesuaian RS). Izin peran pelayanan ikut diberikan ke ADMIN
-- (aturan "izin peran ⊆ izin aktor", KEAMANAN.md §2.2a). `pdp.dpo` sengaja TIDAK diberikan
-- ke peran mana pun — Admin memberikannya ke akun DPO yang ditunjuk (izin tambahan pengguna).
-- database/seeds/seed.js memuat daftar yang sama untuk instalasi baru (IZIN_PDP_DOWNTIME).
-- =============================================================================
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pdp.lihat')
 WHERE kode IN ('ADMIN', 'REKAM_MEDIS', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"pdp.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pdp.kelola')
 WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"pdp.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pdp.insiden')
 WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"pdp.insiden"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'permintaan_data.lihat')
 WHERE kode IN ('ADMIN', 'REKAM_MEDIS', 'MANAJEMEN', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"permintaan_data.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'permintaan_data.kelola')
 WHERE kode IN ('ADMIN', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"permintaan_data.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'permintaan_data.setujui')
 WHERE kode IN ('ADMIN', 'MANAJEMEN', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"permintaan_data.setujui"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'permintaan_data.serahkan')
 WHERE kode IN ('ADMIN', 'REKAM_MEDIS') AND NOT JSON_CONTAINS(izin, '"permintaan_data.serahkan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'downtime.lihat')
 WHERE kode IN ('ADMIN', 'REKAM_MEDIS', 'MANAJEMEN', 'KEPALA_UNIT', 'DOKTER', 'PERAWAT', 'PENDAFTARAN', 'APOTEKER', 'KEPALA_FARMASI') AND NOT JSON_CONTAINS(izin, '"downtime.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'downtime.kelola')
 WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"downtime.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'downtime.snapshot')
 WHERE kode IN ('ADMIN', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"downtime.snapshot"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'asesmen_keamanan.lihat')
 WHERE kode IN ('ADMIN', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"asesmen_keamanan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'asesmen_keamanan.kelola')
 WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"asesmen_keamanan.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
