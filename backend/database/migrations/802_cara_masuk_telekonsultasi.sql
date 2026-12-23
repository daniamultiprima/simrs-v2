-- Kunjungan TELEKONSULTASI (video pasien–dokter, modul telekonsultasi) ditandai dengan cara masuk tersendiri.
-- Sebelumnya kunjungan yang dibentuk saat dokter membuka ruang video tercatat "Datang Sendiri" sehingga di
-- laporan & statistik tidak bisa dibedakan dari kunjungan tatap muka (satu-satunya penanda: catatan teks).
-- Idempoten.
INSERT IGNORE INTO referensi (kategori, kode, nama, urutan) VALUES ('CARA_MASUK', 'TELEKONSULTASI', 'Telekonsultasi (video)', 95);

-- Kunjungan telekonsultasi yang sudah ada.
UPDATE kunjungan k JOIN tele_sesi s ON s.kunjungan_id = k.id
   SET k.cara_masuk = 'TELEKONSULTASI'
 WHERE k.cara_masuk = 'DATANG_SENDIRI';
