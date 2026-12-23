-- =============================================================================
-- 727 — CICILAN / JANJI BAYAR PIUTANG PASIEN (N3-10)
--
-- Praktik RS: sisa tagihan pasien umum yang tidak dapat dilunasi saat pulang dibuat JADWAL ANGSURAN
-- (diajukan kasir, DISETUJUI petugas keuangan lain — pemisahan tugas), jaminan opsional
-- (KTP/BPKB/surat pernyataan, disimpan sebagai keterangan + lampiran), pengingat jatuh tempo lewat
-- notifikasi (pemicu CICILAN_JATUH_TEMPO, persetujuan pasien UU PDP tetap berlaku).
--
-- Pembayaran angsuran TETAP lewat kasir (POST /billing/tagihan/:id/bayar) → kuitansi, jurnal
-- Dr Kas / Cr Piutang pasien (posting.js postPembayaran) tidak berubah. Alokasi ke angsuran dihitung
-- ulang dari pembayaran sah setelah rencana dibuat (idempoten; pembatalan kuitansi ikut terkoreksi).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS cicilan_rencana (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_rencana           VARCHAR(30)   NOT NULL,
  tagihan_id           BIGINT UNSIGNED NOT NULL,
  pasien_id            BIGINT UNSIGNED NULL,
  total                DECIMAL(16,2) NOT NULL COMMENT 'Sisa tagihan saat diajukan (dijadwalkan)',
  jumlah_angsuran      TINYINT UNSIGNED NOT NULL,
  baseline_pembayaran_id BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Pembayaran dengan id > nilai ini dialokasikan ke angsuran',
  status               ENUM('DIAJUKAN','AKTIF','DITOLAK','LUNAS','BATAL') NOT NULL DEFAULT 'DIAJUKAN',
  alasan               VARCHAR(255)  NOT NULL COMMENT 'Alasan pasien mengangsur',
  jaminan_jenis        ENUM('TIDAK_ADA','KTP','KK','BPKB','SERTIFIKAT','SURAT_PERNYATAAN','LAINNYA') NOT NULL DEFAULT 'TIDAK_ADA',
  jaminan_keterangan   VARCHAR(255)  NULL,
  penanggung_nama      VARCHAR(150)  NULL,
  penanggung_hubungan  VARCHAR(60)   NULL,
  penanggung_hp        VARCHAR(30)   NULL,
  diajukan_by          BIGINT UNSIGNED NOT NULL,
  diajukan_at          DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  diputuskan_by        BIGINT UNSIGNED NULL,
  diputuskan_at        DATETIME      NULL,
  catatan_keputusan    VARCHAR(255)  NULL,
  dibatalkan_by        BIGINT UNSIGNED NULL,
  alasan_batal         VARCHAR(255)  NULL,
  lunas_at             DATETIME      NULL,
  created_at           DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  -- Satu rencana berjalan (DIAJUKAN/AKTIF) per tagihan.
  tagihan_aktif        BIGINT UNSIGNED GENERATED ALWAYS AS (IF(status IN ('DIAJUKAN','AKTIF'), tagihan_id, NULL)) STORED,
  UNIQUE KEY uq_cicilan_no (no_rencana),
  UNIQUE KEY uq_cicilan_tagihan_aktif (tagihan_aktif),
  KEY idx_cicilan_status (status, diajukan_at),
  KEY idx_cicilan_pasien (pasien_id),
  KEY idx_cicilan_tagihan (tagihan_id),
  CONSTRAINT fk_cicilan_tagihan FOREIGN KEY (tagihan_id) REFERENCES tagihan(id),
  CONSTRAINT fk_cicilan_pasien FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT chk_cicilan_total CHECK (total > 0 AND jumlah_angsuran BETWEEN 1 AND 36)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS cicilan_angsuran (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  rencana_id       BIGINT UNSIGNED NOT NULL,
  ke               TINYINT UNSIGNED NOT NULL,
  jatuh_tempo      DATE          NOT NULL,
  nominal          DECIMAL(16,2) NOT NULL,
  terbayar         DECIMAL(16,2) NOT NULL DEFAULT 0,
  status           ENUM('BELUM','SEBAGIAN','LUNAS') NOT NULL DEFAULT 'BELUM',
  lunas_at         DATETIME      NULL,
  UNIQUE KEY uq_angsuran_ke (rencana_id, ke),
  KEY idx_angsuran_tempo (status, jatuh_tempo),
  CONSTRAINT fk_angsuran_rencana FOREIGN KEY (rencana_id) REFERENCES cicilan_rencana(id) ON DELETE CASCADE,
  CONSTRAINT chk_angsuran_nominal CHECK (nominal > 0 AND terbayar >= 0 AND terbayar <= nominal)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO notifikasi_template (kode, nama, kanal, pemicu, subjek, isi) VALUES
  ('CICILAN_JATUH_TEMPO_WA', 'Pengingat angsuran tagihan (WA)', 'WA', 'CICILAN_JATUH_TEMPO', NULL,
   'Yth. {nama}, angsuran ke-{ke} tagihan {no_tagihan} di {rs} sebesar {nominal} jatuh tempo {jatuh_tempo}. Pembayaran dapat dilakukan di kasir. Abaikan pesan ini bila sudah membayar. Balas STOP untuk berhenti.'),
  ('CICILAN_JATUH_TEMPO_EMAIL', 'Pengingat angsuran tagihan (Email)', 'EMAIL', 'CICILAN_JATUH_TEMPO', 'Pengingat angsuran tagihan {no_tagihan}',
   'Yth. {nama},\n\nAngsuran ke-{ke} tagihan {no_tagihan} sebesar {nominal} jatuh tempo pada {jatuh_tempo}. Pembayaran dapat dilakukan di kasir {rs}.\nAbaikan pesan ini bila Anda sudah membayar.\n\nSalam,\n{rs}');

-- WhatsApp Cloud API (migrasi 711): urutan parameter template HSM sesuai teks di atas.
UPDATE notifikasi_template SET wa_parameter = JSON_ARRAY('nama', 'ke', 'no_tagihan', 'rs', 'nominal', 'jatuh_tempo'), wa_kategori = 'UTILITY'
 WHERE kode = 'CICILAN_JATUH_TEMPO_WA' AND wa_parameter IS NULL;
