-- =============================================================================
-- 170 · PENAMAAN UMUM
--
-- Menyeragamkan istilah dengan nama yang lazim dipakai di rumah sakit
-- (Permenkes 72/2016, pedoman logistik RS) — bukan istilah lokal versi lama.
--
--   "amprahan"  →  "permintaan barang unit" (tabel logistik_permintaan_unit)
--
-- Migrasi 100 tetap membuat nama lama (riwayat migrasi tidak diubah), lalu
-- file ini mengganti namanya. Aman untuk database baru maupun yang sudah berjalan.
-- =============================================================================

RENAME TABLE logistik_amprahan      TO logistik_permintaan_unit,
             logistik_amprahan_item TO logistik_permintaan_unit_item;

ALTER TABLE logistik_permintaan_unit
  RENAME COLUMN no_amprahan TO no_permintaan;

ALTER TABLE logistik_permintaan_unit_item
  RENAME COLUMN amprahan_id TO permintaan_id;

-- Referensi mutasi stok yang sudah tercatat. (Audit log TIDAK diubah: isinya
-- berantai hash & harus tetap utuh sebagai bukti — entri lama tetap "logistik_amprahan".)
UPDATE stok_mutasi SET ref_tipe = 'PERMINTAAN_UNIT' WHERE ref_tipe = 'AMPRAHAN';

-- Menu bawaan: pertahankan kustomisasi Super Admin (label/ikon/urutan) dengan
-- mengganti kodenya, bukan membuat baris baru.
UPDATE menu SET kode = 'logistik-permintaan-unit', href = '/logistik/permintaan-unit'
 WHERE kode = 'logistik-amprahan'
   AND NOT EXISTS (SELECT 1 FROM (SELECT kode FROM menu WHERE kode = 'logistik-permintaan-unit') x);

-- ---- Nama data bawaan → istilah baku ---------------------------------------
-- Hanya mengubah baris yang namanya masih sama persis dengan bawaan, sehingga
-- nama yang sudah disesuaikan RS sendiri tidak tertimpa.
UPDATE unit    SET nama = 'Unit Hemodialisis'    WHERE kode = 'HD'       AND nama = 'Unit Hemodialisa';
UPDATE layanan SET nama = 'Hemodialisis Rutin'   WHERE kode = 'HD-RUTIN' AND nama = 'Hemodialisa Rutin';
UPDATE layanan SET nama = 'Hemodialisis Cito'    WHERE kode = 'HD-CITO'  AND nama = 'Hemodialisa Cito';

-- Bagan akun: "Hutang ..." → "Utang ..." (istilah SAK).
UPDATE akun SET nama = CONCAT('Utang', SUBSTRING(nama, 7)) WHERE nama LIKE 'Hutang %';
