-- =============================================================================
-- 729 — AKUN, PEMETAAN JURNAL & IZIN PAKET F1 (Coretax, e-Meterai, cicilan, SNAP/EDC, penggantian obat)
--
-- Database BARU memperoleh akun & pemetaan dari akuntansi/coa.default.js dan izin dari
-- database/seeds/izin-peran/pajak-keuangan.js; migrasi ini untuk database yang SUDAH BERJALAN.
-- Akun/pemetaan hanya ditambahkan bila bagan akun sudah dimuat & kunci belum ada (tidak menimpa
-- pemetaan yang sudah diubah RS).
-- Jurnal baru:
--   jasa dokter mitra   Dr JASPEL_MITRA.BEBAN (5-1201) / Cr JASPEL_MITRA.HUTANG (2-1201) + Cr PAJAK.PPH21 (2-1401)
--   utang jasa vendor   Dr beban / Cr utang usaha (neto) + Cr PAJAK.PPH23 (2-1402)
--   penggantian obat    Dr PENGGANTIAN_OBAT.BEBAN (5-1105) / Cr KAS.TUNAI | KAS.TRANSFER
--   bea meterai         Dr EMETERAI.BEBAN (5-2210) / Cr EMETERAI.KREDIT (2-1901, ubah ke 1-1402 bila deposit di muka)
-- =============================================================================
SET NAMES utf8mb4;

INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '5-1105', 'Beban Penggantian Obat Pasien JKN (Beli di Luar)', h.id, 4, 'BEBAN', 'D', 'BEBAN_POKOK', 'POKOK_PELAYANAN', 'OPERASI', 0
  FROM akun h WHERE h.kode = '5-1' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '5-1105') x);

INSERT INTO akun (kode, nama, induk_id, level, tipe, saldo_normal, kategori, fungsi_beban, arus_kas, is_header)
SELECT '5-2210', 'Beban Bea Meterai', h.id, 4, 'BEBAN', 'D', 'BEBAN_USAHA', 'ADMINISTRASI_UMUM', 'OPERASI', 0
  FROM akun h WHERE h.kode = '5-2' AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM akun WHERE kode = '5-2210') x);

INSERT IGNORE INTO akun_pemetaan (kunci, unit_id, akun_id, keterangan)
SELECT m.kunci, 0, a.id, m.ket FROM (
  SELECT 'PAJAK.PPH21' AS kunci, '2-1401' AS kode, 'PPh 21 dipotong atas jasa bukan pegawai (BP21)' AS ket
  UNION ALL SELECT 'PAJAK.PPH23', '2-1402', 'PPh 23 dipotong atas jasa vendor (BPPU)'
  UNION ALL SELECT 'JASPEL_MITRA.BEBAN', '5-1201', 'Beban jasa pelayanan dokter mitra (bukan pegawai)'
  UNION ALL SELECT 'JASPEL_MITRA.HUTANG', '2-1201', 'Utang jasa pelayanan dokter mitra'
  UNION ALL SELECT 'PENGGANTIAN_OBAT.BEBAN', '5-1105', 'Pengembalian biaya obat JKN yang dibeli pasien di luar (obat kosong)'
  UNION ALL SELECT 'EMETERAI.BEBAN', '5-2210', 'Bea meterai elektronik kuitansi/invoice'
  UNION ALL SELECT 'EMETERAI.KREDIT', '2-1901', 'Lawan bea meterai: utang ke distributor (atau deposit di muka)'
) m JOIN akun a ON a.kode = m.kode;

UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pajak.lihat') WHERE kode IN ('KEUANGAN', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"pajak.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'pajak.kelola') WHERE kode IN ('KEUANGAN') AND NOT JSON_CONTAINS(izin, '"pajak.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'emeterai.lihat') WHERE kode IN ('KEUANGAN', 'KASIR', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"emeterai.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'emeterai.kelola') WHERE kode IN ('KEUANGAN', 'KASIR') AND NOT JSON_CONTAINS(izin, '"emeterai.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'cicilan.lihat') WHERE kode IN ('KEUANGAN', 'KASIR', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"cicilan.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'cicilan.ajukan') WHERE kode IN ('KEUANGAN', 'KASIR') AND NOT JSON_CONTAINS(izin, '"cicilan.ajukan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'cicilan.setujui') WHERE kode IN ('KEUANGAN') AND NOT JSON_CONTAINS(izin, '"cicilan.setujui"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'edc.kelola') WHERE kode IN ('KEUANGAN') AND NOT JSON_CONTAINS(izin, '"edc.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
