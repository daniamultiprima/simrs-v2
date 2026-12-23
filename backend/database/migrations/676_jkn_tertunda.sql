-- =============================================================================
--  676 — PESERTA JKN NONAKTIF SEMENTARA ("JKN tertunda — reaktivasi") (N1-09)
--
--  Dasar: SE Dirjen Pelayanan Kesehatan HK.02.02/D/539/2026 (Feb 2026) — RS tidak boleh menolak
--  pasien yang status kepesertaan JKN-nya dinonaktifkan sementara oleh BPJS Kesehatan; layanan
--  sesuai indikasi medis (prioritas gawat darurat, hemodialisis, kanker, katastrofik) tetap
--  diberikan; berlaku paling lama 3 (tiga) bulan sejak BPJS menyatakan status nonaktif sementara;
--  administrasi (pencatatan, koding, klaim) tetap berjalan dan dikoordinasikan dengan BPJS/Dinkes.
--  Reaktivasi peserta PBI diusulkan melalui Dinas Sosial → RS menerbitkan surat keterangan
--  membutuhkan pelayanan kesehatan (cetak /cetak/surat-jkn-tertunda/[id]).
--  Setelah peserta aktif kembali: penjamin kunjungan dikonversi ke JKN (riwayat penjamin beraudit)
--  dan SEP diajukan dengan pengajuan penjaminan backdate (VClaim pengajuanSEP jnsPengajuan = 1).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS jkn_tertunda (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id        BIGINT UNSIGNED NOT NULL,
  pasien_id           BIGINT UNSIGNED NOT NULL,
  no_kartu            CHAR(13)     NOT NULL,
  jenis_peserta       VARCHAR(80)  NULL COMMENT 'Segmen peserta dari VClaim (mis. PBI APBN, PBPU)',
  keterangan_status   VARCHAR(150) NULL COMMENT 'Keterangan status peserta dari BPJS (mis. NONAKTIF SEMENTARA)',
  tanggal_nonaktif    DATE         NOT NULL COMMENT 'Tanggal BPJS menyatakan nonaktif sementara',
  batas_layanan       DATE         NOT NULL COMMENT 'tanggal_nonaktif + 3 bulan (SE 539/2026)',
  dinsos_tujuan       VARCHAR(150) NULL COMMENT 'Dinas Sosial tujuan surat (kab/kota domisili)',
  status              ENUM('MENUNGGU','AKTIF_KEMBALI','DIKONVERSI','TIDAK_AKTIF','BATAL') NOT NULL DEFAULT 'MENUNGGU',
  surat_no            VARCHAR(40)  NULL,
  surat_tanggal       DATE         NULL,
  surat_oleh          BIGINT UNSIGNED NULL,
  tanggal_aktif       DATE         NULL COMMENT 'Tanggal kepesertaan aktif kembali',
  konversi_at         DATETIME     NULL,
  konversi_oleh       BIGINT UNSIGNED NULL,
  riwayat_penjamin_id BIGINT UNSIGNED NULL COMMENT 'kunjungan_penjamin_riwayat saat konversi ke JKN',
  catatan             VARCHAR(500) NULL,
  alasan_tutup        VARCHAR(255) NULL,
  created_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_jknt_kunjungan (kunjungan_id),
  UNIQUE KEY uq_jknt_surat (surat_no),
  KEY idx_jknt_status (status, batas_layanan),
  KEY idx_jknt_pasien (pasien_id),
  CONSTRAINT fk_jknt_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_jknt_pasien    FOREIGN KEY (pasien_id)    REFERENCES pasien(id),
  CONSTRAINT chk_jknt_batas    CHECK (batas_layanan >= tanggal_nonaktif)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
