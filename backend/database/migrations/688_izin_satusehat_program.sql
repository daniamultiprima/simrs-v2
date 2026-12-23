-- =============================================================================
--  688 — Izin paket B2 (SMPK, Data Kelahiran, use case program, registri KJSU) untuk peran bawaan.
--  Izin baru: registri.lihat · registri.tulis (Registrar) · registri.verifikasi (Verifikator) ·
--  registri.ekspor — SE Yankes HK.02.02/D/46830/2024 butir 3 (registrar & verifikator ditetapkan
--  Direktur; peran bawaan hanya titik awal, penetapan orang dilakukan admin di menu Peran).
--  Database baru memperoleh izin yang sama dari database/seeds/izin-peran/satusehat-program.js.
-- =============================================================================
SET NAMES utf8mb4;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'registri.lihat')
 WHERE kode IN ('REKAM_MEDIS','KODER','DOKTER','MANAJEMEN','KOMITE_MUTU') AND JSON_VALID(izin)
   AND NOT JSON_CONTAINS(izin, '"registri.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'registri.tulis')
 WHERE kode IN ('REKAM_MEDIS','KODER') AND JSON_VALID(izin)
   AND NOT JSON_CONTAINS(izin, '"registri.tulis"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'registri.verifikasi')
 WHERE kode IN ('DOKTER') AND JSON_VALID(izin)
   AND NOT JSON_CONTAINS(izin, '"registri.verifikasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'registri.ekspor')
 WHERE kode IN ('REKAM_MEDIS','MANAJEMEN') AND JSON_VALID(izin)
   AND NOT JSON_CONTAINS(izin, '"registri.ekspor"') AND NOT JSON_CONTAINS(izin, '"*"');
