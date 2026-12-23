-- =============================================================================
-- 356 — STATUS "PROSES" UNTUK ANTREAN KIRIM INTEGRASI (klaim atomik)
--
-- Tanpa status antara, dua pengirim (klik "Kirim" petugas + worker berkala, atau
-- klik ganda / Enter ganda) dapat membaca baris SIAP/GAGAL yang sama lalu sama-sama
-- mengirim → notifikasi kasus ganda ke aplikasi program (SITB/SIHA/SKDR/MPDN) atau
-- dua kali penandatanganan di PSrE. Pengirim kini mengklaim baris dengan
--   UPDATE … SET status = 'PROSES' WHERE id = ? AND status IN (…)
-- dan hanya pemenang klaim yang memanggil sistem eksternal. Baris PROSES yang macet
-- (proses mati di tengah jalan) dipulihkan worker / boleh diklaim ulang setelah jeda.
-- =============================================================================

ALTER TABLE surveilans_kasus
  MODIFY status ENUM('DRAFT','SIAP','PROSES','TERKIRIM','DILAPORKAN_MANUAL','GAGAL','DIABAIKAN') NOT NULL DEFAULT 'DRAFT';

ALTER TABLE skdr_laporan
  MODIFY status ENUM('DRAFT','FINAL','PROSES','TERKIRIM','DILAPORKAN_MANUAL','GAGAL') NOT NULL DEFAULT 'DRAFT';

ALTER TABLE tte_dokumen
  MODIFY status ENUM('MENUNGGU','PROSES','DITANDATANGANI','GAGAL','DIBATALKAN') NOT NULL DEFAULT 'MENUNGGU';
