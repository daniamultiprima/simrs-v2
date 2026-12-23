-- =============================================================================
--  060 — BRIDGING BPJS KESEHATAN & KLAIM JKN
--   - bpjs_dokumen   : salinan lokal dokumen yang diterbitkan via VClaim
--                      (SEP, rujukan keluar, surat kontrol, SPRI, PRB, LPK, pengajuan)
--   - bpjs_booking   : booking antrean (Mobile JKN lewat WS RS / didaftarkan RS ke Antrean BPJS)
--   - bpjs_aplicares_ruang : pemetaan ruang × kelas lokal → kode ruang/kelas Aplicares
--   - klaim, klaim_riwayat : alur klaim JKN (koding → grouping E-Klaim → kirim → verifikasi → bayar)
-- =============================================================================

CREATE TABLE IF NOT EXISTS bpjs_dokumen (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jenis         ENUM('SEP','RUJUKAN_KELUAR','RUJUKAN_KHUSUS','SURAT_KONTROL','SPRI','PRB','LPK','PENGAJUAN_SEP') NOT NULL,
  nomor         VARCHAR(40)  NOT NULL COMMENT 'No. SEP / No. rujukan / No. surat kontrol / No. SRB / No. SEP (LPK)',
  kunjungan_id  BIGINT UNSIGNED NULL,
  pasien_id     BIGINT UNSIGNED NULL,
  no_kartu      VARCHAR(13)  NULL,
  tanggal       DATE         NULL,
  status        ENUM('AKTIF','DIUBAH','DIHAPUS') NOT NULL DEFAULT 'AKTIF',
  payload       JSON         NULL COMMENT 'Data yang dikirim ke BPJS',
  respons       JSON         NULL COMMENT 'Respons BPJS (sudah didekripsi)',
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_bpjs_dok (jenis, nomor),
  KEY idx_bpjs_dok_kunjungan (kunjungan_id),
  KEY idx_bpjs_dok_kartu (no_kartu, tanggal),
  CONSTRAINT fk_bpjs_dok_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_bpjs_dok_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Booking antrean JKN. Nomor antrean diambil dari penghitung yang SAMA dengan antrean
-- poli harian (ANTREAN-POLI-<unit>-<YYYYMMDD>) sehingga tidak bentrok dengan pasien loket.
CREATE TABLE IF NOT EXISTS bpjs_booking (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode_booking       VARCHAR(40)  NOT NULL UNIQUE,
  sumber             ENUM('MOBILE_JKN','RS') NOT NULL DEFAULT 'MOBILE_JKN',
  tanggal_periksa    DATE         NOT NULL,
  unit_id            BIGINT UNSIGNED NOT NULL,
  nakes_id           BIGINT UNSIGNED NOT NULL,
  jadwal_id          BIGINT UNSIGNED NULL,
  jam_praktek        VARCHAR(11)  NOT NULL COMMENT 'HH:mm-HH:mm',
  pasien_id          BIGINT UNSIGNED NULL,
  nomor_kartu        VARCHAR(13)  NULL,
  nik                CHAR(16)     NULL,
  no_hp              VARCHAR(20)  NULL,
  jenis_pasien       ENUM('JKN','NON JKN') NOT NULL DEFAULT 'JKN',
  jenis_kunjungan    TINYINT      NOT NULL DEFAULT 1 COMMENT '1 rujukan FKTP, 2 rujukan internal, 3 kontrol, 4 rujukan antar RS',
  nomor_referensi    VARCHAR(40)  NULL COMMENT 'No. rujukan / no. surat kontrol',
  nomor              INT          NOT NULL,
  nomor_antrean      VARCHAR(10)  NOT NULL,
  estimasi_dilayani  BIGINT       NOT NULL COMMENT 'epoch milidetik',
  pasien_baru        TINYINT(1)   NOT NULL DEFAULT 0,
  status             ENUM('BOOKING','CHECKIN','SELESAI','BATAL') NOT NULL DEFAULT 'BOOKING',
  checkin_at         DATETIME     NULL,
  antrean_id         BIGINT UNSIGNED NULL,
  kunjungan_id       BIGINT UNSIGNED NULL,
  keterangan_batal   VARCHAR(255) NULL,
  terkirim_bpjs      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Untuk sumber RS: sudah dilaporkan via /antrean/add',
  respon_bpjs        VARCHAR(255) NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_booking_jadwal (tanggal_periksa, unit_id, nakes_id, status),
  KEY idx_booking_kartu (nomor_kartu, tanggal_periksa),
  CONSTRAINT fk_booking_unit   FOREIGN KEY (unit_id)   REFERENCES unit(id),
  CONSTRAINT fk_booking_nakes  FOREIGN KEY (nakes_id)  REFERENCES nakes(id),
  CONSTRAINT fk_booking_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Antrean kirim TaskID dengan percobaan ulang.
ALTER TABLE kunjungan_waktu
  ADD COLUMN percobaan TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER respon_bpjs,
  ADD COLUMN terakhir_coba DATETIME NULL AFTER percobaan,
  ADD KEY idx_kwaktu_kirim (terkirim_bpjs, percobaan);

-- Pemetaan ke Aplicares (ketersediaan kamar). Satu baris = satu "ruang" Aplicares
-- (gabungan unit rawat inap × kelas lokal).
CREATE TABLE IF NOT EXISTS bpjs_aplicares_ruang (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  unit_id        BIGINT UNSIGNED NOT NULL,
  kelas_id       BIGINT UNSIGNED NOT NULL,
  kode_kelas     VARCHAR(10)  NOT NULL COMMENT 'VVP, VIP, UTM, KL1, KL2, KL3, ICU, ICCU, NIC, PIC, IGD, UGD, SAL, HCU, ISO',
  kode_ruang     VARCHAR(20)  NOT NULL,
  nama_ruang     VARCHAR(100) NOT NULL,
  aktif          TINYINT(1)   NOT NULL DEFAULT 1,
  terdaftar      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Sudah dibuat di Aplicares (create)',
  terakhir_sync  DATETIME     NULL,
  status_sync    VARCHAR(255) NULL,
  UNIQUE KEY uq_aplicares (unit_id, kelas_id),
  CONSTRAINT fk_apl_unit  FOREIGN KEY (unit_id)  REFERENCES unit(id),
  CONSTRAINT fk_apl_kelas FOREIGN KEY (kelas_id) REFERENCES kelas(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- KLAIM JKN
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS klaim (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id     BIGINT UNSIGNED NOT NULL UNIQUE,
  no_sep           VARCHAR(30)  NULL,
  status           ENUM('DRAFT','KODING','SIAP','GROUPED','FINAL','TERKIRIM','LAYAK','PENDING','DISPUTE','TIDAK_LAYAK','DIBAYAR') NOT NULL DEFAULT 'DRAFT',
  koding           JSON         NULL COMMENT '{ diagnosa:[{kode,tipe}], prosedur:[{kode}] } — hasil koder (boleh beda dari RME)',
  tarif_rs         DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Total tagihan RS',
  tarif_klaim      DECIMAL(14,2) NULL COMMENT 'Tarif hasil grouper (INA-CBG/iDRG)',
  kode_grup        VARCHAR(20)  NULL COMMENT 'Kode CBG / iDRG',
  deskripsi_grup   VARCHAR(255) NULL,
  severity         VARCHAR(10)  NULL,
  hasil_grouper    JSON         NULL,
  berkas           JSON         NULL COMMENT 'Checklist kelengkapan berkas klaim',
  coder_id         BIGINT UNSIGNED NULL,
  catatan          VARCHAR(500) NULL,
  catatan_verifikator VARCHAR(500) NULL,
  tgl_kirim        DATE         NULL,
  tgl_verifikasi   DATE         NULL,
  tgl_bayar        DATE         NULL,
  nominal_disetujui DECIMAL(14,2) NULL,
  nominal_dibayar  DECIMAL(14,2) NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_klaim_status (status, updated_at),
  KEY idx_klaim_sep (no_sep),
  CONSTRAINT fk_klaim_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_klaim_coder     FOREIGN KEY (coder_id)     REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS klaim_riwayat (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  klaim_id     BIGINT UNSIGNED NOT NULL,
  dari_status  VARCHAR(20)  NULL,
  ke_status    VARCHAR(20)  NOT NULL,
  catatan      VARCHAR(500) NULL,
  pengguna_id  BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_kriwayat (klaim_id, id),
  CONSTRAINT fk_kriwayat_klaim FOREIGN KEY (klaim_id) REFERENCES klaim(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
