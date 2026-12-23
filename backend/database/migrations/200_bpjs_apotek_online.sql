-- =============================================================================
--  200 — BRIDGING BPJS: APOTEK ONLINE (obat PRB / kronis belum stabil / kemoterapi)
--   - barang.kode_obat_bpjs : kode obat referensi Apotek Online (DPHO) untuk tiap barang
--   - bpjs_dokumen.jenis    : + APOTEK_RESEP (No. SEP resep / "noApotik" dari /sjpresep/v3/insert)
--   Porsi 23 hari obat kronis memakai kolom resep_item.kronis / qty_kronis / kronis_status (migrasi 150).
-- =============================================================================

ALTER TABLE barang
  ADD COLUMN kode_obat_bpjs VARCHAR(20) NULL COMMENT 'Kode obat Apotek Online / DPHO BPJS' AFTER kfa_kode;

ALTER TABLE bpjs_dokumen
  MODIFY jenis ENUM('SEP','RUJUKAN_KELUAR','RUJUKAN_KHUSUS','SURAT_KONTROL','SPRI','PRB','LPK','PENGAJUAN_SEP','APOTEK_RESEP') NOT NULL;
