-- =============================================================================
-- 176 · VARIABEL IDENTITAS PASIEN SESUAI KMK HK.01.07/MENKES/1423/2022
--
-- KMK 1423/2022 (Pedoman Variabel & Meta Data RME) — Lembar Identitas:
--   d  Nomor identitas lain khusus WNA (Paspor / KITAS)
--   k  Bahasa yang dikuasai             (kolom `bahasa` sudah ada)
--   u–ac Alamat domisili (bila berbeda dengan alamat identitas)
--   ad Nomor telepon rumah / tempat tinggal
-- Semua opsional di sistem; yang WAJIB saat pendaftaran tetap minimal
-- (nama, jenis kelamin, tanggal lahir, NIK/identitas) agar loket tetap cepat.
-- =============================================================================

ALTER TABLE pasien
  ADD COLUMN jenis_identitas_lain   ENUM('PASPOR','KITAS','KITAP','LAINNYA') NULL COMMENT 'Khusus WNA (KMK 1423 I.1.d)' AFTER nik,
  ADD COLUMN no_identitas_lain      VARCHAR(30)  NULL AFTER jenis_identitas_lain,
  ADD COLUMN telepon_rumah          VARCHAR(20)  NULL AFTER no_hp,
  ADD COLUMN domisili_sama          TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '1 = domisili sama dengan alamat identitas' AFTER kode_pos,
  ADD COLUMN alamat_domisili        VARCHAR(255) NULL AFTER domisili_sama,
  ADD COLUMN rt_domisili            VARCHAR(4)   NULL AFTER alamat_domisili,
  ADD COLUMN rw_domisili            VARCHAR(4)   NULL AFTER rt_domisili,
  ADD COLUMN kelurahan_domisili_kode VARCHAR(13) NULL AFTER rw_domisili,
  ADD COLUMN kode_pos_domisili      VARCHAR(6)   NULL AFTER kelurahan_domisili_kode,
  ADD KEY idx_pasien_identitas_lain (no_identitas_lain),
  ADD CONSTRAINT fk_pasien_wilayah_domisili FOREIGN KEY (kelurahan_domisili_kode) REFERENCES wilayah(kode);

-- Nilai referensi mengikuti value set KMK 1423 (kode lama dipertahankan).
UPDATE referensi SET nama = 'Penghayat Kepercayaan' WHERE kategori = 'AGAMA' AND kode = 'KEPERCAYAAN_LAIN' AND nama = 'Kepercayaan Lain';
UPDATE referensi SET nama = 'SLTP / Sederajat'      WHERE kategori = 'PENDIDIKAN' AND kode = 'SMP'     AND nama = 'SMP';
UPDATE referensi SET nama = 'SLTA / Sederajat'      WHERE kategori = 'PENDIDIKAN' AND kode = 'SMA_SMK' AND nama = 'SMA/SMK';
