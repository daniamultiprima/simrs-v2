-- =============================================================================
--  743 — IZIN PAKET G1: Layanan AI (N3-01/N3-02) & Telekonsultasi/Tele-ekspertise (N3-03)
--  Database BARU memperoleh izin yang sama dari database/seeds/izin-peran/ai-telekonsultasi.js.
--  Catatan: izin ai.kelola TIDAK cukup untuk mengaktifkan fitur AI — DPIA wajib DISETUJUI DPO (pdp.dpo).
-- =============================================================================
SET NAMES utf8mb4;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ai.klinis') WHERE kode IN ('DOKTER', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"ai.klinis"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ai.koding') WHERE kode IN ('KODER', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"ai.koding"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ai.kelola') WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"ai.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'ai.audit') WHERE kode IN ('KOMITE_MUTU', 'MANAJEMEN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"ai.audit"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'telekonsultasi.lihat') WHERE kode IN ('DOKTER', 'PENDAFTARAN', 'KEPALA_UNIT', 'MANAJEMEN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"telekonsultasi.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'telekonsultasi.layani') WHERE kode IN ('DOKTER', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"telekonsultasi.layani"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'telekonsultasi.kelola') WHERE kode IN ('PENDAFTARAN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"telekonsultasi.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'telekonsultasi.ekspertise') WHERE kode IN ('DOKTER', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"telekonsultasi.ekspertise"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'telekonsultasi.mitra') WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"telekonsultasi.mitra"') AND NOT JSON_CONTAINS(izin, '"*"');
