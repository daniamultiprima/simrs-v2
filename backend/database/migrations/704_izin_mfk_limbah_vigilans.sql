-- =============================================================================
-- 704 — IZIN PAKET C1: MFK (K3RS, bencana, B3/MSDS, utilitas, ICRA), LIMBAH B3, VIGILANS ALKES
--
-- Izin baru (config/permissions/mfk.js) untuk DATABASE YANG SUDAH BERJALAN; database baru memperolehnya
-- dari database/seeds/izin-peran/mfk.js (berkas ini dibangkitkan dari peta yang sama).
-- Peran baru K3RS_KESLING: Petugas K3RS & Kesehatan Lingkungan (sanitarian) — pengelola laporan
-- K3RS/PEP (Permenkes 66/2016), logbook & manifes limbah B3 (PP 22/2021, SE Keslan 2266/2026),
-- inventaris B3/MSDS. Persetujuan ICRA tetap di Komite Mutu & PPI (pemisahan tugas).
-- Peran berizin "*" (Super Admin) dilewati; idempoten (JSON_CONTAINS).
-- =============================================================================
SET NAMES utf8mb4;

INSERT IGNORE INTO peran (kode, nama, level, deskripsi, izin, is_sistem) VALUES
  ('K3RS_KESLING', 'Petugas K3RS & Kesehatan Lingkungan', 40, 'K3RS (kecelakaan kerja, pajanan & PEP, PAK), limbah B3, bahan B3/MSDS, kesiapsiagaan bencana',
   JSON_ARRAY('dashboard.lihat'), 1);

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'b3.inventaris') WHERE kode IN ('K3RS_KESLING', 'LOGISTIK', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"b3.inventaris"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'b3.kelola') WHERE kode IN ('K3RS_KESLING', 'LOGISTIK') AND NOT JSON_CONTAINS(izin, '"b3.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'b3.lihat') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'LOGISTIK', 'MANAJEMEN', 'KEPALA_UNIT', 'LAB') AND NOT JSON_CONTAINS(izin, '"b3.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bencana.kelola') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"bencana.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bencana.korban') WHERE kode IN ('ADMIN', 'DOKTER', 'PERAWAT', 'PENDAFTARAN') AND NOT JSON_CONTAINS(izin, '"bencana.korban"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'bencana.lihat') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'LOGISTIK', 'MANAJEMEN', 'ADMIN', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"bencana.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'icra.ajukan') WHERE kode IN ('LOGISTIK', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"icra.ajukan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'icra.lihat') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'LOGISTIK', 'MANAJEMEN', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"icra.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'icra.setujui') WHERE kode IN ('KOMITE_MUTU') AND NOT JSON_CONTAINS(izin, '"icra.setujui"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'k3rs.kelola') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU') AND NOT JSON_CONTAINS(izin, '"k3rs.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'k3rs.lapor') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'LOGISTIK', 'ADMIN', 'KEPALA_UNIT', 'DOKTER', 'PERAWAT', 'PENDAFTARAN', 'APOTEKER', 'LAB', 'RADIOLOGI', 'NUTRISIONIS', 'TERAPIS', 'PETUGAS_CSSD', 'PETUGAS_AMBULANS', 'PETUGAS_JENAZAH', 'KASIR', 'REKAM_MEDIS', 'KODER', 'KEUANGAN', 'SDM') AND NOT JSON_CONTAINS(izin, '"k3rs.lapor"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'k3rs.lihat') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'MANAJEMEN', 'SDM') AND NOT JSON_CONTAINS(izin, '"k3rs.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'limbah_b3.catat') WHERE kode IN ('K3RS_KESLING', 'LOGISTIK', 'KEPALA_UNIT', 'PERAWAT', 'PETUGAS_CSSD') AND NOT JSON_CONTAINS(izin, '"limbah_b3.catat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'limbah_b3.kelola') WHERE kode IN ('K3RS_KESLING', 'LOGISTIK') AND NOT JSON_CONTAINS(izin, '"limbah_b3.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'limbah_b3.lihat') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'LOGISTIK', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"limbah_b3.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'mfk.lihat') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'LOGISTIK', 'MANAJEMEN', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"mfk.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'utilitas.catat') WHERE kode IN ('K3RS_KESLING', 'LOGISTIK') AND NOT JSON_CONTAINS(izin, '"utilitas.catat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'utilitas.kelola') WHERE kode IN ('LOGISTIK') AND NOT JSON_CONTAINS(izin, '"utilitas.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'utilitas.lihat') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'LOGISTIK', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"utilitas.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'vigilans_alkes.kelola') WHERE kode IN ('KOMITE_MUTU', 'LOGISTIK') AND NOT JSON_CONTAINS(izin, '"vigilans_alkes.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'vigilans_alkes.lapor') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'LOGISTIK', 'ADMIN', 'KEPALA_UNIT', 'DOKTER', 'PERAWAT', 'APOTEKER', 'LAB', 'RADIOLOGI', 'TERAPIS', 'PETUGAS_CSSD') AND NOT JSON_CONTAINS(izin, '"vigilans_alkes.lapor"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'vigilans_alkes.lihat') WHERE kode IN ('K3RS_KESLING', 'KOMITE_MUTU', 'LOGISTIK', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"vigilans_alkes.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
