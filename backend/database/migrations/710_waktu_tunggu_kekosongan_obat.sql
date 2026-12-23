-- =============================================================================
-- 710 — WAKTU TUNGGU OBAT (N2-25) & PENCATATAN KEKOSONGAN OBAT (N2-26)
--
-- Dasar:
--  - Kepmenkes 129/Menkes/SK/II/2008 tentang Standar Pelayanan Minimal RS — Farmasi:
--      waktu tunggu pelayanan obat jadi (non-racikan) ≤ 30 menit, obat racikan ≤ 60 menit;
--      dihitung sejak pasien menyerahkan resep sampai menerima obat.
--    Penjelasan publik Ditjen Keslan: https://keslan.kemkes.go.id/view_artikel/4229/
--  - Permenkes 72/2016 Standar Pelayanan Kefarmasian di RS (penyiapan & penyerahan obat).
--  - Permenkes 28/2014 & Perpres 82/2018 Ps. 82 (JKN): fasilitas kesehatan menjamin ketersediaan obat
--    dalam paket INA-CBG; pasien JKN tidak boleh dibebani biaya obat yang menjadi hak peserta. Obat
--    FORNAS/formularium yang kosong lalu dibeli sendiri oleh pasien → RS mengganti biayanya.
--    (Temuan Ombudsman Sumut & Papua Barat 2025: pasien JKN disuruh beli obat di luar.)
--
--  1. resep.racikan          : penanda racikan PER RESEP (otomatis dari item racikan; apoteker boleh
--                              mengoreksi saat telaah, mis. tablet digerus jadi puyer) — dasar pemisahan
--                              standar 30/60 menit.
--  2. resep_kekosongan       : item yang tidak/sebagian terlayani saat penyiapan + alasan + tindak lanjut
--                              (diganti / beli di luar), hak penggantian biaya pasien JKN, bukti beli,
--                              verifikasi, dan pembayaran pengembalian dana oleh kasir.
-- =============================================================================
SET NAMES utf8mb4;

ALTER TABLE resep
  ADD COLUMN racikan TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Resep racikan (standar waktu tunggu ≤ 60 menit; non-racikan ≤ 30 menit)' AFTER is_cito,
  ADD COLUMN racikan_sumber ENUM('OTOMATIS','APOTEKER') NOT NULL DEFAULT 'OTOMATIS' COMMENT 'OTOMATIS = dari item racikan; APOTEKER = dikoreksi saat telaah' AFTER racikan,
  ADD COLUMN racikan_alasan VARCHAR(255) NULL COMMENT 'Alasan koreksi penanda racikan oleh apoteker' AFTER racikan_sumber,
  ADD KEY idx_resep_serah (waktu_serah, depo_id);

-- Isi penanda untuk resep lama: racikan bila ada item ber-grup racikan (R1, R2, ...).
UPDATE resep r
   SET r.racikan = 1
 WHERE r.racikan = 0
   AND EXISTS (SELECT 1 FROM resep_item ri WHERE ri.resep_id = r.id AND ri.racikan_grup IS NOT NULL);

CREATE TABLE IF NOT EXISTS resep_kekosongan (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  resep_id              BIGINT UNSIGNED NOT NULL,
  resep_item_id         BIGINT UNSIGNED NOT NULL,
  barang_id             BIGINT UNSIGNED NOT NULL,
  depo_id               BIGINT UNSIGNED NOT NULL,
  pasien_id             BIGINT UNSIGNED NULL,
  kunjungan_id          BIGINT UNSIGNED NULL,
  jenis                 ENUM('SEBAGIAN','TIDAK_TERLAYANI') NOT NULL COMMENT 'Diturunkan dari jumlah diberikan vs diresepkan',
  qty_resep             DECIMAL(10,2) NOT NULL,
  qty_diberikan         DECIMAL(10,2) NOT NULL,
  qty_kurang            DECIMAL(10,2) NOT NULL,
  stok_saat_dicatat     DECIMAL(12,2) NOT NULL DEFAULT 0 COMMENT 'Stok layak (belum kedaluwarsa) di depo saat dicatat',
  alasan                ENUM('STOK_KOSONG','STOK_KURANG','BELUM_TERSEDIA','DITARIK_RUSAK_ED','KEPUTUSAN_KLINIS','PERMINTAAN_PASIEN','LAINNYA') NOT NULL,
  kekosongan            TINYINT(1) NOT NULL DEFAULT 1 COMMENT '1 = karena ketersediaan obat (dihitung di laporan kekosongan)',
  tindak_lanjut         ENUM('TIDAK_ADA','DIGANTI','BELI_LUAR') NOT NULL DEFAULT 'TIDAK_ADA',
  pengganti_barang_id   BIGINT UNSIGNED NULL COMMENT 'Obat pengganti (zat aktif sama / alternatif terapi)',
  konfirmasi_dokter     VARCHAR(150) NULL COMMENT 'Dokter/pihak yang menyetujui penggantian (PP 51/2009 Ps. 24)',
  resep_pengganti_id    BIGINT UNSIGNED NULL COMMENT 'Resep baru yang memuat obat pengganti',
  catatan               VARCHAR(500) NULL,
  -- Hak penggantian biaya pasien JKN
  penjamin_jenis        VARCHAR(20) NULL COMMENT 'Snapshot jenis penjamin kunjungan',
  is_fornas             TINYINT(1) NOT NULL DEFAULT 0,
  is_formularium        TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Termasuk formularium RS (FORMULARIUM/RESTRIKSI)',
  hak_penggantian       TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Pasien JKN + obat FORNAS/formularium kosong + dibeli di luar',
  penggantian_status    ENUM('TIDAK_BERLAKU','MENUNGGU_BUKTI','MENUNGGU_VERIFIKASI','DISETUJUI','DIBAYAR','DITOLAK') NOT NULL DEFAULT 'TIDAK_BERLAKU',
  beli_apotek           VARCHAR(150) NULL,
  beli_no_nota          VARCHAR(60) NULL,
  beli_tanggal          DATE NULL,
  beli_qty              DECIMAL(10,2) NULL,
  beli_nominal          DECIMAL(14,2) NULL,
  beli_lampiran_id      BIGINT UNSIGNED NULL COMMENT 'Foto/PDF nota (tabel lampiran, entitas resep_kekosongan)',
  bukti_oleh            BIGINT UNSIGNED NULL,
  bukti_at              DATETIME NULL,
  nominal_disetujui     DECIMAL(14,2) NULL,
  verifikasi_oleh       BIGINT UNSIGNED NULL,
  verifikasi_at         DATETIME NULL,
  verifikasi_catatan    VARCHAR(255) NULL,
  bayar_no_bukti        VARCHAR(30) NULL,
  bayar_metode          ENUM('TUNAI','TRANSFER') NULL,
  bayar_referensi       VARCHAR(80) NULL,
  bayar_penerima        VARCHAR(150) NULL,
  bayar_oleh            BIGINT UNSIGNED NULL COMMENT 'Kasir yang menyerahkan pengembalian dana',
  bayar_at              DATETIME NULL,
  created_by            BIGINT UNSIGNED NULL,
  created_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_kekosongan_item (resep_item_id),
  UNIQUE KEY uq_kekosongan_bukti_bayar (bayar_no_bukti),
  KEY idx_kekosongan_waktu (created_at, depo_id),
  KEY idx_kekosongan_barang (barang_id, created_at),
  KEY idx_kekosongan_ganti (penggantian_status, created_at),
  KEY idx_kekosongan_resep (resep_id),
  CONSTRAINT fk_kosong_resep     FOREIGN KEY (resep_id)      REFERENCES resep(id) ON DELETE CASCADE,
  CONSTRAINT fk_kosong_item      FOREIGN KEY (resep_item_id) REFERENCES resep_item(id) ON DELETE CASCADE,
  CONSTRAINT fk_kosong_barang    FOREIGN KEY (barang_id)     REFERENCES barang(id),
  CONSTRAINT fk_kosong_depo      FOREIGN KEY (depo_id)       REFERENCES unit(id),
  CONSTRAINT fk_kosong_pasien    FOREIGN KEY (pasien_id)     REFERENCES pasien(id),
  CONSTRAINT fk_kosong_kunjungan FOREIGN KEY (kunjungan_id)  REFERENCES kunjungan(id),
  CONSTRAINT fk_kosong_pengganti FOREIGN KEY (pengganti_barang_id) REFERENCES barang(id),
  CONSTRAINT fk_kosong_resep_pg  FOREIGN KEY (resep_pengganti_id)  REFERENCES resep(id) ON DELETE SET NULL,
  CONSTRAINT chk_kosong_qty CHECK (qty_kurang > 0 AND qty_diberikan >= 0),
  CONSTRAINT chk_kosong_nominal CHECK (beli_nominal IS NULL OR beli_nominal >= 0),
  CONSTRAINT chk_kosong_setuju CHECK (nominal_disetujui IS NULL OR nominal_disetujui >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
