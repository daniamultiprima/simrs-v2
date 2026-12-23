-- =============================================================================
--  040 — Kasir, Surat, Laporan & Dashboard
--  Indeks tambahan agar laporan berbasis rentang tanggal tidak memindai
--  seluruh tabel, plus kolom alasan hapus surat.
-- =============================================================================

-- Pendapatan per periode (tagihan_item.waktu)
ALTER TABLE tagihan_item ADD KEY idx_titem_waktu (waktu);

-- Rekap kasir per kasir per hari
ALTER TABLE pembayaran ADD KEY idx_bayar_kasir (kasir_id, waktu);

-- Daftar tagihan per tanggal tanpa filter status
ALTER TABLE tagihan ADD KEY idx_tagihan_created (created_at);

-- Laporan pasien pulang / kematian / indikator rawat inap
ALTER TABLE kunjungan ADD KEY idx_kunjungan_selesai (jenis, waktu_selesai);

-- Laporan pasien baru
ALTER TABLE pasien ADD KEY idx_pasien_created (created_at);

-- Laporan pemakaian obat
ALTER TABLE stok_mutasi ADD KEY idx_mutasi_jenis_waktu (jenis, created_at);

-- Kunjungan_bed untuk hari perawatan (overlap periode)
ALTER TABLE kunjungan_bed ADD KEY idx_kbed_periode (masuk_at, keluar_at);

-- Surat: alasan hapus (soft delete wajib beralasan) + pencarian per tanggal dibuat
ALTER TABLE surat ADD COLUMN alasan_hapus VARCHAR(255) NULL AFTER deleted_at;
