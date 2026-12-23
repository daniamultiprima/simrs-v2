-- =============================================================================
-- 818 — RUJUK KE RS LAIN (rujukan keluar dari RJ / IGD / RI) lengkap.
--
--  * status DIBUAT  : rujukan keluar sudah dicatat dokter, belum dikirim (belum ada nomor BPJS /
--                     belum dikirim ke SATUSEHAT / pasien belum berangkat).
--  * tipe_bpjs      : tipe rujukan VClaim (Rujukan/2.0/insert tipeRujukan 0 penuh, 1 partial,
--                     2 rujuk balik). NULL = rujukan non-BPJS / umum.
--  * gawat_darurat  : rujukan gawat darurat dari IGD (PMK 47/2018: stabilisasi sebelum dirujuk,
--                     komunikasi dengan faskes tujuan, didampingi tenaga kesehatan).
--  * kontak_tujuan_*: petugas faskes tujuan yang menyatakan sanggup menerima (komunikasi pra-rujukan).
--  * persetujuan_*  : persetujuan pasien/keluarga untuk dirujuk (PMK 290/2008); DARURAT = tanpa
--                     persetujuan karena kondisi gawat darurat (Pasal 4) — wajib dicatat di RM.
--  * ttv_dirujuk    : TTV saat dirujuk (lembar transfer / serah terima).
--  * bpjs_*         : waktu terbit & masa berlaku nomor rujukan keluar VClaim.
--  * izin bpjs.rujukan untuk DOKTER: rujukan keluar BPJS diterbitkan dari layar pemeriksaan
--    (setara bpjs.kontrol untuk surat kontrol).
-- Idempoten.
-- =============================================================================
SET NAMES utf8mb4;

SET @tipe := (SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rujukan' AND COLUMN_NAME = 'status');
SET @sql := IF(@tipe NOT LIKE '%DIBUAT%',
  "ALTER TABLE rujukan MODIFY COLUMN status ENUM('DIBUAT','DIKIRIM','DITUNDA','DITERIMA','DITOLAK','SELESAI','BATAL') NOT NULL DEFAULT 'DIKIRIM'",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rujukan' AND COLUMN_NAME = 'tipe_bpjs');
SET @sql := IF(@ada = 0,
  "ALTER TABLE rujukan
     ADD COLUMN tipe_bpjs             ENUM('PENUH','PARTIAL','RUJUK_BALIK') NULL COMMENT 'tipeRujukan VClaim 0/1/2; NULL = non-BPJS' AFTER jenis,
     ADD COLUMN gawat_darurat         TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Rujukan gawat darurat (IGD)' AFTER tipe_bpjs,
     ADD COLUMN poli_tujuan_kode      VARCHAR(10)  NULL COMMENT 'Kode poli/spesialistik BPJS tujuan' AFTER poli_tujuan,
     ADD COLUMN sarana_tujuan         VARCHAR(255) NULL COMMENT 'Sarana / pemeriksaan yang dibutuhkan (rujukan partial)' AFTER poli_tujuan_kode,
     ADD COLUMN tgl_rencana_kunjungan DATE         NULL AFTER sarana_tujuan,
     ADD COLUMN kondisi_stabil        TINYINT(1)   NULL COMMENT '1 stabil, 0 tidak stabil saat dirujuk' AFTER kondisi_saat_dirujuk,
     ADD COLUMN tindakan_stabilisasi  TEXT         NULL COMMENT 'Tindakan stabilisasi sebelum/selama transport' AFTER kondisi_stabil,
     ADD COLUMN ttv_dirujuk           JSON         NULL COMMENT 'TTV saat dirujuk {sistolik,diastolik,nadi,respirasi,suhu,spo2,gcs,kesadaran,waktu}' AFTER tindakan_stabilisasi,
     ADD COLUMN kontak_tujuan_nama    VARCHAR(150) NULL COMMENT 'Petugas faskes tujuan yang menerima konfirmasi' AFTER pendamping,
     ADD COLUMN kontak_tujuan_waktu   DATETIME     NULL AFTER kontak_tujuan_nama,
     ADD COLUMN persetujuan           ENUM('SETUJU','DARURAT') NULL COMMENT 'Persetujuan dirujuk; DARURAT = tanpa persetujuan (PMK 290/2008 ps.4)' AFTER kontak_tujuan_waktu,
     ADD COLUMN persetujuan_nama      VARCHAR(120) NULL AFTER persetujuan,
     ADD COLUMN persetujuan_hubungan  VARCHAR(40)  NULL AFTER persetujuan_nama,
     ADD COLUMN bpjs_dibuat_at        DATETIME     NULL AFTER no_rujukan_bpjs,
     ADD COLUMN bpjs_berlaku_sampai   DATE         NULL AFTER bpjs_dibuat_at",
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

SET @ada := (SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rujukan' AND INDEX_NAME = 'idx_rujukan_bpjs');
SET @sql := IF(@ada = 0, 'ALTER TABLE rujukan ADD KEY idx_rujukan_bpjs (no_rujukan_bpjs)', 'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bpjs.rujukan')
 WHERE kode IN ('DOKTER') AND NOT JSON_CONTAINS(izin, '"bpjs.rujukan"') AND NOT JSON_CONTAINS(izin, '"*"');
