-- =============================================================================
-- 671 — PENDING & DISPUTE KLAIM JKN TERSTRUKTUR (ANALISIS-GAP-2026-NOV N2-01)
--
-- Latar: pending klaim nasional ±13,7% (ARSSI); DJSN (Kontan 4-11-2026) meminta penyelesaian
-- pending bersama RS–BPJS. Klaim yang berstatus PENDING/DISPUTE dicatat sebagai "kasus sengketa"
-- dengan kategori alasan, tenggat tanggapan (SLA — dapat diatur, sesuaikan dengan PKS/juknis
-- verifikasi yang berlaku), jawaban + lampiran bukti (tabel `lampiran`, entitas 'klaim_sengketa'),
-- eskalasi ke TKMKB (Tim Kendali Mutu & Kendali Biaya) untuk dispute, riwayat, dan impor massal
-- hasil verifikasi BPJS (CSV/XLSX dengan pratinjau).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS klaim_sengketa (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  klaim_id         BIGINT UNSIGNED NOT NULL,
  kunjungan_id     BIGINT UNSIGNED NOT NULL COMMENT 'Salinan untuk pemeriksaan akses (unit, pasien rahasia)',
  jenis            ENUM('PENDING','DISPUTE') NOT NULL,
  kategori         ENUM('KODING','BUKTI_LAYANAN','INDIKASI_MEDIS','EPISODE_BERULANG','ADMINISTRASI','TARIF','OBAT_ALKES','LAINNYA') NOT NULL DEFAULT 'LAINNYA',
  alasan           TEXT         NULL COMMENT 'Catatan/alasan verifikator BPJS',
  sumber           ENUM('MANUAL','IMPOR') NOT NULL DEFAULT 'MANUAL',
  tgl_terima       DATE         NOT NULL COMMENT 'Tanggal hasil verifikasi diterima RS',
  tenggat          DATE         NOT NULL COMMENT 'Batas tanggapan RS (SLA dari pengaturan klaim_lanjut)',
  status           ENUM('TERBUKA','DIJAWAB','ESKALASI','SELESAI','DITUTUP') NOT NULL DEFAULT 'TERBUKA',
  hasil            ENUM('LAYAK','TIDAK_LAYAK','PENDING_ULANG') NULL COMMENT 'Hasil akhir saat ditutup',
  jawaban          TEXT         NULL,
  tgl_jawab        DATE         NULL,
  dijawab_by       BIGINT UNSIGNED NULL,
  tkmkb_tgl        DATE         NULL COMMENT 'Tanggal eskalasi ke TKMKB',
  tkmkb_catatan    TEXT         NULL,
  tkmkb_hasil      ENUM('LAYAK','TIDAK_LAYAK') NULL,
  tkmkb_hasil_tgl  DATE         NULL,
  pic_id           BIGINT UNSIGNED NULL COMMENT 'Penanggung jawab tanggapan (pengguna)',
  selesai_at       DATETIME     NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_ksengketa_klaim (klaim_id, status),
  KEY idx_ksengketa_status (status, tenggat),
  KEY idx_ksengketa_kategori (kategori, tgl_terima),
  CONSTRAINT fk_ksengketa_klaim     FOREIGN KEY (klaim_id)     REFERENCES klaim(id),
  CONSTRAINT fk_ksengketa_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_ksengketa_jawab     FOREIGN KEY (dijawab_by)   REFERENCES pengguna(id),
  CONSTRAINT fk_ksengketa_pic       FOREIGN KEY (pic_id)       REFERENCES pengguna(id),
  CONSTRAINT fk_ksengketa_oleh      FOREIGN KEY (created_by)   REFERENCES pengguna(id),
  CONSTRAINT chk_ksengketa_tenggat CHECK (tenggat >= tgl_terima)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS klaim_sengketa_riwayat (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sengketa_id  BIGINT UNSIGNED NOT NULL,
  aksi         VARCHAR(30)  NOT NULL COMMENT 'BUAT | UBAH | JAWAB | LAMPIRAN | HAPUS_LAMPIRAN | ESKALASI | HASIL_TKMKB | TUTUP',
  catatan      VARCHAR(1000) NULL,
  pengguna_id  BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_ksriwayat (sengketa_id, id),
  CONSTRAINT fk_ksriwayat_sengketa FOREIGN KEY (sengketa_id) REFERENCES klaim_sengketa(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS klaim_verifikasi_impor (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama_berkas  VARCHAR(200) NOT NULL,
  format       VARCHAR(10)  NOT NULL,
  total        INT UNSIGNED NOT NULL DEFAULT 0,
  diproses     INT UNSIGNED NOT NULL DEFAULT 0,
  dilewati     INT UNSIGNED NOT NULL DEFAULT 0,
  ringkasan    JSON         NULL COMMENT 'Jumlah per status hasil verifikasi',
  pengguna_id  BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_kvimpor (created_at),
  CONSTRAINT fk_kvimpor_pengguna FOREIGN KEY (pengguna_id) REFERENCES pengguna(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
