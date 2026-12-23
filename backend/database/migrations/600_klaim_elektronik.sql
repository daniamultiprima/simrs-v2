-- =============================================================================
-- 600 — BERKAS KLAIM ELEKTRONIK E-KLAIM & TTE RESUME (P1-01, P1-02 ANALISIS-GAP-2026)
--
-- Dasar: SEB integrasi RME–SATUSEHAT untuk klaim JKN (Juli 2026; tahap penuh bulan layanan
-- Juni 2027) — dokumen klaim elektronik lewat E-Klaim + TTE tersertifikasi pada resume medis.
-- Spesifikasi: Manual Web Service E-Klaim 5.8 (Kemenkes) metode file_upload / file_delete /
-- file_get ("boleh dipanggil kapan saja asalkan setelah new_claim dan sebelum claim_final"),
-- get_claim_status, claim_print.
--
-- klaim_berkas = satu baris per berkas pendukung klaim (PDF dibangkitkan server dari RME/billing,
-- PDF resume ber-TTE, atau unggahan manual) beserta status unggah ke E-Klaim (file_id) dan
-- antrean coba-ulang bila gagal. Berkas lama yang diganti tidak dihapus dari tabel (jejak).
-- =============================================================================

CREATE TABLE IF NOT EXISTS klaim_berkas (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id    BIGINT UNSIGNED NOT NULL,
  jenis           VARCHAR(30)  NOT NULL COMMENT 'RESUME_MEDIS | SEP | RINCIAN_TAGIHAN | HASIL_LAB | HASIL_RADIOLOGI | RESEP | IDENTITAS | RUANG_RAWAT | UNGGAHAN',
  file_class      VARCHAR(30)  NOT NULL COMMENT 'file_class E-Klaim: resume_medis, ruang_rawat, laboratorium, radiologi, penunjang_lain, resep_obat, tagihan, kartu_identitas, dokumen_kipi, bebas_biaya, surat_kematian, lain_lain',
  sumber          ENUM('OTOMATIS','TTE','UNGGAH') NOT NULL,
  judul           VARCHAR(200) NOT NULL,
  nama_berkas     VARCHAR(120) NOT NULL COMMENT 'file_name yang dikirim ke E-Klaim',
  lampiran_id     BIGINT UNSIGNED NOT NULL,
  tte_dokumen_id  BIGINT UNSIGNED NULL,
  hash            CHAR(64)     NOT NULL COMMENT 'SHA-256 isi berkas',
  sidik           CHAR(64)     NULL COMMENT 'SHA-256 isi halaman (tanpa tanggal buat PDF) — deteksi perubahan data sumber',
  ukuran          INT UNSIGNED NOT NULL,
  status          ENUM('SIAP','MENGUNGGAH','TERUNGGAH','GAGAL','DIGANTI','DIHAPUS') NOT NULL DEFAULT 'SIAP',
  eklaim_file_id  VARCHAR(20)  NULL COMMENT 'file_id dari respons file_upload (urut per nomor_sep)',
  upload_dc_bpjs  TINYINT(1)   NULL COMMENT '1 = diteruskan ke data center BPJS',
  pesan           VARCHAR(500) NULL,
  percobaan       INT UNSIGNED NOT NULL DEFAULT 0,
  coba_lagi_at    DATETIME     NULL COMMENT 'Jadwal coba-ulang otomatis (status GAGAL)',
  terunggah_at    DATETIME     NULL,
  created_by      BIGINT UNSIGNED NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_kberkas_kunjungan (kunjungan_id, status),
  KEY idx_kberkas_antrean (status, coba_lagi_at),
  CONSTRAINT fk_kberkas_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kberkas_lampiran  FOREIGN KEY (lampiran_id)  REFERENCES lampiran(id),
  CONSTRAINT fk_kberkas_tte       FOREIGN KEY (tte_dokumen_id) REFERENCES tte_dokumen(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Status klaim di sisi BPJS (get_claim_status → kdStatusSep/nmStatusSep) untuk rekonsiliasi.
ALTER TABLE klaim
  ADD COLUMN eklaim_status_kode VARCHAR(10)  NULL COMMENT 'kdStatusSep dari get_claim_status',
  ADD COLUMN eklaim_status_nama VARCHAR(100) NULL COMMENT 'nmStatusSep dari get_claim_status',
  ADD COLUMN eklaim_status_at   DATETIME     NULL;

-- Resume yang ditandatangani dari alur pulang dicari per kunjungan.
CREATE INDEX idx_tte_kunjungan_jenis ON tte_dokumen (kunjungan_id, jenis, status);
