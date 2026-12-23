-- =============================================================================
--  694 — Izin SATUSEHAT interoperabilitas lanjutan (paket B3: N1-10, N2-15, N2-16).
--    satusehat_interop.lihat         status Kefarmasian/TTE/Klaim, master faskes (MSI)
--    satusehat_interop.kirim         kirim ulang dokumen resep & TTE SATUSEHAT, sinkron MSI, mapping KPTL
--    satusehat_interop.klaim         alur Klaim BPJS via SATUSEHAT (Coverage, eligibilitas, Account,
--                                    ChargeItem, Invoice, ClaimResponse)
--    satusehat_interop.rujukan_masuk memutuskan rujukan masuk SATUSEHAT (terima / tolak / tunda)
--  Database baru memperoleh izin yang sama dari database/seeds/izin-peran/satusehat-interop.js.
-- =============================================================================
SET NAMES utf8mb4;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'satusehat_interop.lihat')
 WHERE kode IN ('ADMIN','REKAM_MEDIS','KODER','KEUANGAN','KEPALA_FARMASI') AND JSON_VALID(izin)
   AND NOT JSON_CONTAINS(izin, '"satusehat_interop.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'satusehat_interop.kirim')
 WHERE kode IN ('ADMIN','REKAM_MEDIS') AND JSON_VALID(izin)
   AND NOT JSON_CONTAINS(izin, '"satusehat_interop.kirim"') AND NOT JSON_CONTAINS(izin, '"*"');

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'satusehat_interop.klaim')
 WHERE kode IN ('ADMIN','KODER') AND JSON_VALID(izin)
   AND NOT JSON_CONTAINS(izin, '"satusehat_interop.klaim"') AND NOT JSON_CONTAINS(izin, '"*"');

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'satusehat_interop.rujukan_masuk')
 WHERE kode IN ('ADMIN','DOKTER','PENDAFTARAN') AND JSON_VALID(izin)
   AND NOT JSON_CONTAINS(izin, '"satusehat_interop.rujukan_masuk"') AND NOT JSON_CONTAINS(izin, '"*"');

-- Petugas pendaftaran perlu melihat daftar rujukan untuk mendaftarkan kunjungan dari rujukan masuk.
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'rujukan.lihat')
 WHERE kode IN ('PENDAFTARAN') AND JSON_VALID(izin)
   AND NOT JSON_CONTAINS(izin, '"rujukan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
