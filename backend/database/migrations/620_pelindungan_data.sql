-- =============================================================================
-- 620 — PELINDUNGAN DATA PRIBADI (UU 27/2022 + PP 33/2026)
--
-- Dasar:
--  * UU 27/2022 tentang Pelindungan Data Pribadi (data kesehatan = data pribadi spesifik, Ps. 4);
--    hak subjek data Ps. 5–15; kewajiban pengendali Ps. 20–50 (dasar pemrosesan Ps. 20,
--    perekaman kegiatan pemrosesan Ps. 31, DPIA Ps. 34, notifikasi kegagalan ≤ 3×24 jam Ps. 46,
--    pejabat pelindungan data/DPO Ps. 53).
--  * PP 33/2026 tentang Pelaksanaan UU PDP — ditetapkan & diundangkan 16-07-2026, BERLAKU
--    16-01-2027 (Ps. 225). Layanan hak subjek (akses, salinan, pemutakhiran, penarikan
--    persetujuan, pembatasan) ≤ 3×24 jam sejak permintaan diterima & DIVERIFIKASI; notifikasi
--    kegagalan ≤ 3×24 jam sejak kegagalan dipastikan; ROPA & DPIA wajib; denda s.d. 2%
--    pendapatan tahunan (Ps. 185). (Ringkasan sekunder — cocokkan dengan naskah resmi.)
--  * Permenkes 24/2022 Ps. 26–33 (isi RM milik pasien, pembukaan isi RM) & Ps. 39 (retensi
--    ≥ 25 tahun) — permintaan PENGHAPUSAN data RM dibatasi masa retensi.
--
--   pdp_ropa / pdp_ropa_prosesor   catatan kegiatan pemrosesan (ROPA)
--   pdp_prosesor                   register prosesor pihak ketiga + PKS (lampiran: pdp_prosesor)
--   pdp_dpia                       penilaian dampak (DPIA) ber-versi
--   pdp_permintaan(+_log)          tiket hak subjek data dengan SLA & eskalasi
--   pdp_rilis / pdp_rilis_serah    pelepasan informasi / salinan RM (persetujuan, redaksi, serah)
--   pdp_insiden                    register insiden (kegagalan pelindungan data) + tenggat notifikasi
-- Tabel baru saja; tidak mengubah tabel bersama. Idempoten.
-- =============================================================================

CREATE TABLE IF NOT EXISTS pdp_prosesor (
  id                         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama                       VARCHAR(150) NOT NULL,
  jenis                      ENUM('VENDOR_SIMRS','PAYMENT_GATEWAY','PESAN_WA_SMS_EMAIL','CLOUD_HOSTING','LAB_RUJUKAN','ASURANSI_TPA','ARSIP_DOKUMEN','LAINNYA') NOT NULL,
  layanan                    VARCHAR(255) NOT NULL COMMENT 'Layanan / pemrosesan yang dilakukan atas nama RS',
  kode_integrasi             VARCHAR(40)  NULL COMMENT 'Kode di Konsol Integrasi (integrasi.kode) bila terhubung',
  kategori_data              JSON         NULL,
  lokasi_data                ENUM('DALAM_NEGERI','LUAR_NEGERI','CAMPURAN') NOT NULL DEFAULT 'DALAM_NEGERI',
  negara                     VARCHAR(120) NULL,
  no_pks                     VARCHAR(80)  NULL,
  tanggal_pks                DATE         NULL,
  berlaku_sampai             DATE         NULL,
  klausul_pdp                TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'PKS memuat kewajiban PDP prosesor',
  klausul_notifikasi_insiden TINYINT(1)   NOT NULL DEFAULT 0,
  klausul_audit              TINYINT(1)   NOT NULL DEFAULT 0,
  kontak_nama                VARCHAR(120) NULL,
  kontak_email               VARCHAR(150) NULL,
  kontak_telepon             VARCHAR(20)  NULL,
  status                     ENUM('AKTIF','BERAKHIR','DIHENTIKAN') NOT NULL DEFAULT 'AKTIF',
  catatan                    VARCHAR(1000) NULL,
  created_by                 BIGINT UNSIGNED NULL,
  updated_by                 BIGINT UNSIGNED NULL,
  created_at                 DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at                 DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at                 DATETIME     NULL,
  KEY idx_pdpprs_status (status, berlaku_sampai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pdp_ropa (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode                  VARCHAR(30)  NOT NULL UNIQUE,
  nama                  VARCHAR(200) NOT NULL,
  unit_pemilik          VARCHAR(120) NULL,
  tujuan                VARCHAR(1000) NOT NULL,
  dasar_pemrosesan      ENUM('PERSETUJUAN','KONTRAK','KEWAJIBAN_HUKUM','KEPENTINGAN_VITAL','TUGAS_PUBLIK','KEPENTINGAN_SAH') NOT NULL COMMENT 'UU PDP Ps. 20 ayat (2)',
  dasar_hukum           VARCHAR(255) NULL COMMENT 'Regulasi pendukung (mis. Permenkes 24/2022)',
  consent_template_kode VARCHAR(40)  NULL COMMENT 'Tautan ke consent_template.kode bila dasar = PERSETUJUAN',
  kategori_subjek       JSON         NULL,
  kategori_data         JSON         NULL,
  data_spesifik         TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Data kesehatan/biometrik/genetika/anak/keuangan (Ps. 4)',
  data_anak             TINYINT(1)   NOT NULL DEFAULT 0,
  sumber_data           VARCHAR(255) NULL,
  sistem                VARCHAR(255) NULL COMMENT 'Modul SIMRS / sistem yang memproses',
  penerima              VARCHAR(500) NULL COMMENT 'Pihak ketiga penerima (BPJS, Kemenkes/SATUSEHAT, asuransi, ...)',
  transfer_luar_negeri  TINYINT(1)   NOT NULL DEFAULT 0,
  negara_tujuan         VARCHAR(120) NULL,
  retensi               VARCHAR(255) NULL,
  langkah_keamanan      VARCHAR(1000) NULL,
  perlu_dpia            TINYINT(1)   NOT NULL DEFAULT 0,
  status                ENUM('DRAF','AKTIF','DIHENTIKAN') NOT NULL DEFAULT 'DRAF',
  ditinjau_at           DATE         NULL,
  tinjau_berikut        DATE         NULL,
  created_by            BIGINT UNSIGNED NULL,
  updated_by            BIGINT UNSIGNED NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at            DATETIME     NULL,
  KEY idx_pdpropa_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pdp_ropa_prosesor (
  ropa_id     BIGINT UNSIGNED NOT NULL,
  prosesor_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (ropa_id, prosesor_id),
  KEY idx_pdprp_prosesor (prosesor_id),
  CONSTRAINT fk_pdprp_ropa     FOREIGN KEY (ropa_id)     REFERENCES pdp_ropa(id),
  CONSTRAINT fk_pdprp_prosesor FOREIGN KEY (prosesor_id) REFERENCES pdp_prosesor(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pdp_dpia (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_dpia          VARCHAR(30)  NOT NULL UNIQUE,
  grup_id          BIGINT UNSIGNED NULL COMMENT 'id DPIA versi 1 (semua versi satu penilaian)',
  versi            SMALLINT UNSIGNED NOT NULL DEFAULT 1,
  judul            VARCHAR(200) NOT NULL,
  ropa_id          BIGINT UNSIGNED NULL,
  pemicu           JSON         NULL COMMENT 'SKALA_BESAR, DATA_SPESIFIK, TEKNOLOGI_BARU, ...',
  deskripsi        TEXT         NOT NULL,
  kebutuhan        TEXT         NULL COMMENT 'Kebutuhan & proporsionalitas pemrosesan',
  risiko           JSON         NULL COMMENT '[{risiko, kemungkinan 1-5, dampak 1-5, mitigasi, kemungkinan_residu, dampak_residu}]',
  skor_tertinggi   TINYINT UNSIGNED NULL COMMENT 'Skor residu tertinggi (kemungkinan × dampak)',
  tingkat          ENUM('RENDAH','SEDANG','TINGGI','SANGAT_TINGGI') NULL,
  status           ENUM('DRAF','DIAJUKAN','DISETUJUI','PERLU_REVISI','DIGANTI') NOT NULL DEFAULT 'DRAF',
  saran_dpo        TEXT         NULL,
  diajukan_at      DATETIME     NULL,
  diputus_by       BIGINT UNSIGNED NULL,
  diputus_at       DATETIME     NULL,
  tinjau_berikut   DATE         NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_pdpdpia_grup (grup_id, versi),
  KEY idx_pdpdpia_status (status),
  CONSTRAINT fk_pdpdpia_ropa FOREIGN KEY (ropa_id) REFERENCES pdp_ropa(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pdp_permintaan (
  id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_tiket                VARCHAR(30)  NOT NULL UNIQUE,
  jenis                   ENUM('AKSES','SALINAN_RM','KOREKSI','PENGHAPUSAN','KEBERATAN','PENARIKAN_PERSETUJUAN','PEMBATASAN') NOT NULL,
  sumber                  ENUM('LOKET','PORTAL','EMAIL','SURAT','TELEPON') NOT NULL DEFAULT 'LOKET',
  pasien_id               BIGINT UNSIGNED NULL,
  pemohon_nama            VARCHAR(150) NOT NULL,
  pemohon_hubungan        ENUM('DIRI_SENDIRI','ORANG_TUA_WALI','SUAMI_ISTRI','ANAK','AHLI_WARIS','KUASA','PENJAMIN','PENEGAK_HUKUM','PENGADILAN','LAINNYA') NOT NULL DEFAULT 'DIRI_SENDIRI',
  pemohon_identitas_jenis ENUM('KTP','PASPOR','KITAS','SIM','LAINNYA') NULL,
  pemohon_identitas_no    VARCHAR(40)  NULL,
  pemohon_hp              VARCHAR(20)  NULL,
  pemohon_email           VARCHAR(150) NULL,
  uraian                  VARCHAR(2000) NOT NULL,
  rincian                 JSON         NULL COMMENT 'Koreksi: [{data, nilai_lama, nilai_baru}]; salinan: {dokumen, periode}',
  status                  ENUM('BARU','DIVERIFIKASI','DIPROSES','MENUNGGU_PEMOHON','SELESAI','DITOLAK','DIBATALKAN') NOT NULL DEFAULT 'BARU',
  diterima_at             DATETIME     NOT NULL,
  tenggat_verifikasi_at   DATETIME     NOT NULL,
  terverifikasi_at        DATETIME     NULL,
  terverifikasi_by        BIGINT UNSIGNED NULL,
  metode_verifikasi       VARCHAR(255) NULL,
  otorisasi               ENUM('TIDAK_PERLU','SURAT_KUASA','PERSETUJUAN_UMUM','PENETAPAN_PENGADILAN','PERMINTAAN_RESMI_APH','PERSETUJUAN_PASIEN_PENJAMIN','DOKUMEN_AHLI_WARIS') NULL,
  consent_id              BIGINT UNSIGNED NULL COMMENT 'Persetujuan (consent) yang dijadikan dasar otorisasi',
  sla_jam                 SMALLINT UNSIGNED NOT NULL DEFAULT 72,
  tenggat_at              DATETIME     NULL COMMENT 'terverifikasi_at + sla_jam',
  eskalasi_level          TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '0 normal · 1 mendekati tenggat · 2 lewat tenggat',
  eskalasi_at             DATETIME     NULL,
  pic_id                  BIGINT UNSIGNED NULL,
  keputusan               ENUM('DIPENUHI','DIPENUHI_SEBAGIAN','DITOLAK_RETENSI','DITOLAK_LAIN') NULL,
  hasil                   VARCHAR(2000) NULL,
  dasar_penolakan         VARCHAR(500) NULL,
  selesai_at              DATETIME     NULL,
  selesai_by              BIGINT UNSIGNED NULL,
  created_by              BIGINT UNSIGNED NULL,
  created_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at              DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_pdpreq_status (status, tenggat_at),
  KEY idx_pdpreq_pasien (pasien_id),
  CONSTRAINT fk_pdpreq_pasien  FOREIGN KEY (pasien_id)  REFERENCES pasien(id),
  CONSTRAINT fk_pdpreq_consent FOREIGN KEY (consent_id) REFERENCES consent(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pdp_permintaan_log (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  permintaan_id BIGINT UNSIGNED NOT NULL,
  aksi          VARCHAR(40)  NOT NULL,
  catatan       VARCHAR(1000) NULL,
  pengguna_id   BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pdpreqlog (permintaan_id, id),
  CONSTRAINT fk_pdpreqlog FOREIGN KEY (permintaan_id) REFERENCES pdp_permintaan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pdp_rilis (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  permintaan_id       BIGINT UNSIGNED NOT NULL UNIQUE,
  dokumen             JSON         NOT NULL COMMENT '[{jenis, kunjungan_id?, keterangan?}]',
  periode_dari        DATE         NULL,
  periode_sampai      DATE         NULL,
  redaksi             VARCHAR(1000) NULL COMMENT 'Bagian yang disamarkan & alasannya (data pihak ketiga, dsb.)',
  watermark           VARCHAR(120) NOT NULL DEFAULT 'SALINAN',
  jumlah_halaman      SMALLINT UNSIGNED NULL,
  biaya               DECIMAL(14,2) NOT NULL DEFAULT 0,
  biaya_lunas         TINYINT(1)   NOT NULL DEFAULT 0,
  no_kuitansi         VARCHAR(40)  NULL,
  status              ENUM('DISIAPKAN','DISETUJUI','DISERAHKAN') NOT NULL DEFAULT 'DISIAPKAN',
  disiapkan_by        BIGINT UNSIGNED NULL,
  disiapkan_at        DATETIME     NULL,
  disetujui_by        BIGINT UNSIGNED NULL,
  disetujui_at        DATETIME     NULL,
  catatan_persetujuan VARCHAR(500) NULL,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_pdprilis_req FOREIGN KEY (permintaan_id) REFERENCES pdp_permintaan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pdp_rilis_serah (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  rilis_id             BIGINT UNSIGNED NOT NULL,
  metode               ENUM('AMBIL_LANGSUNG','EMAIL_TERENKRIPSI','PORTAL','POS_TERCATAT','KURIR') NOT NULL,
  penerima_nama        VARCHAR(150) NOT NULL,
  penerima_hubungan    VARCHAR(60)  NULL,
  penerima_identitas_no VARCHAR(40) NULL,
  diserahkan_at        DATETIME     NOT NULL,
  hash_berkas          CHAR(64)     NULL COMMENT 'SHA-256 berkas salinan yang diserahkan (bila elektronik)',
  no_resi              VARCHAR(60)  NULL,
  catatan              VARCHAR(500) NULL,
  petugas_id           BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pdpserah (rilis_id),
  CONSTRAINT fk_pdpserah_rilis FOREIGN KEY (rilis_id) REFERENCES pdp_rilis(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pdp_insiden (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  no_insiden            VARCHAR(30)  NOT NULL UNIQUE,
  judul                 VARCHAR(200) NOT NULL,
  jenis                 ENUM('AKSES_TIDAK_SAH','KEBOCORAN','KEHILANGAN_PERANGKAT','RANSOMWARE_MALWARE','SALAH_KIRIM','PERUBAHAN_TIDAK_SAH','KETIDAKTERSEDIAAN','LAINNYA') NOT NULL,
  sumber_temuan         ENUM('LOG_SISTEM','LAPORAN_PETUGAS','LAPORAN_PASIEN','PROSESOR','AUDIT','LAINNYA') NOT NULL DEFAULT 'LAPORAN_PETUGAS',
  waktu_kejadian        DATETIME     NULL,
  waktu_diketahui       DATETIME     NOT NULL,
  waktu_dipastikan      DATETIME     NULL COMMENT 'Kegagalan dipastikan → mulai hitung 3×24 jam',
  kronologi             TEXT         NOT NULL,
  kategori_data         JSON         NULL,
  data_spesifik         TINYINT(1)   NOT NULL DEFAULT 0,
  jumlah_subjek         INT UNSIGNED NULL,
  dampak                VARCHAR(2000) NULL,
  tingkat               ENUM('RENDAH','SEDANG','TINGGI','KRITIS') NOT NULL DEFAULT 'SEDANG',
  prosesor_id           BIGINT UNSIGNED NULL,
  penahanan             TEXT         NULL,
  pemulihan             TEXT         NULL,
  status                ENUM('INVESTIGASI','DIPASTIKAN','DITANGANI','DITUTUP','BUKAN_INSIDEN') NOT NULL DEFAULT 'INVESTIGASI',
  wajib_notifikasi      TINYINT(1)   NOT NULL DEFAULT 1,
  alasan_tanpa_notifikasi VARCHAR(500) NULL,
  tenggat_notifikasi_at DATETIME     NULL,
  notif_subjek_at       DATETIME     NULL,
  notif_subjek_cara     VARCHAR(255) NULL,
  notif_lembaga_at      DATETIME     NULL,
  notif_lembaga_ref     VARCHAR(120) NULL,
  lapor_bssn_at         DATETIME     NULL,
  pelajaran             TEXT         NULL,
  ditutup_at            DATETIME     NULL,
  created_by            BIGINT UNSIGNED NULL,
  updated_by            BIGINT UNSIGNED NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_pdpins_status (status, tenggat_notifikasi_at),
  CONSTRAINT fk_pdpins_prosesor FOREIGN KEY (prosesor_id) REFERENCES pdp_prosesor(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Templat ROPA awal (DRAF — wajib ditinjau & disesuaikan DPO RS) -------------
INSERT IGNORE INTO pdp_ropa (kode, nama, unit_pemilik, tujuan, dasar_pemrosesan, dasar_hukum, consent_template_kode, kategori_subjek, kategori_data, data_spesifik, data_anak, sumber_data, sistem, penerima, retensi, langkah_keamanan, perlu_dpia, status) VALUES
('ROPA-01', 'Pendaftaran & identitas pasien', 'Instalasi Rekam Medis / Admisi',
 'Identifikasi pasien, pembuatan nomor rekam medis, penjadwalan & pendaftaran kunjungan.',
 'KEWAJIBAN_HUKUM', 'Permenkes 24/2022 Ps. 13–14; KMK 1423/2022', NULL,
 JSON_ARRAY('Pasien', 'Keluarga / penanggung jawab'), JSON_ARRAY('Identitas (nama, NIK, tanggal lahir)', 'Kontak (HP, email, alamat)', 'Penjamin / no. BPJS'), 1, 1,
 'Pasien / keluarga, KTP-el, Dukcapil (verifikasi NIK)', 'Pendaftaran, Data Pasien, Antrean', 'BPJS Kesehatan (penjaminan), Kemenkes SATUSEHAT',
 'Mengikuti rekam medis: ≥ 25 tahun sejak kunjungan terakhir', 'RBAC, masking NIK/HP/alamat, log akses RM, audit berantai hash', 0, 'DRAF'),
('ROPA-02', 'Rekam medis elektronik & pelayanan klinis', 'Komite Medik / Instalasi Rekam Medis',
 'Pencatatan asesmen, diagnosis, tindakan, terapi, dan hasil penunjang untuk pelayanan pasien.',
 'KEWAJIBAN_HUKUM', 'UU 17/2023 Ps. 296; Permenkes 24/2022', 'GENERAL',
 JSON_ARRAY('Pasien'), JSON_ARRAY('Data kesehatan', 'Hasil laboratorium/radiologi', 'Riwayat obat & alergi'), 1, 1,
 'Tenaga kesehatan, alat penunjang (LIS/PACS)', 'RME, Penunjang, Farmasi, Rawat Inap', 'Tenaga kesehatan pemberi asuhan; faskes rujukan',
 '≥ 25 tahun sejak kunjungan terakhir (Permenkes 24/2022 Ps. 39)', 'Pembatasan unit, pasien rahasia + BTG, 2FA, backup terenkripsi', 1, 'DRAF'),
('ROPA-03', 'Penjaminan & klaim JKN / asuransi', 'Unit Casemix / Penjaminan',
 'Penerbitan SEP, koding, dan pengajuan klaim ke BPJS Kesehatan / asuransi.',
 'KEWAJIBAN_HUKUM', 'Perpres 82/2018 jo. 59/2024; SEB No EMR No Claim 2026', 'GENERAL',
 JSON_ARRAY('Pasien peserta JKN / asuransi'), JSON_ARRAY('Identitas', 'Diagnosis & prosedur (ICD)', 'Resume medis', 'Rincian biaya'), 1, 0,
 'RME, kasir', 'Bridging BPJS, Klaim, E-Klaim', 'BPJS Kesehatan, perusahaan asuransi/TPA',
 'Berkas klaim 10 tahun / mengikuti RM', 'Kredensial terenkripsi di brankas, TLS, log integrasi', 0, 'DRAF'),
('ROPA-04', 'Pelaporan wajib (SATUSEHAT, RL SIRS, surveilans)', 'Instalasi Rekam Medis',
 'Pengiriman data pelayanan ke platform nasional sesuai kewajiban regulasi.',
 'KEWAJIBAN_HUKUM', 'Permenkes 24/2022 Ps. 45; Permenkes 6/2026 Ps. 74', NULL,
 JSON_ARRAY('Pasien'), JSON_ARRAY('Identitas (NIK/IHS)', 'Data kunjungan & klinis terstandar'), 1, 1,
 'RME', 'SATUSEHAT, Pelaporan', 'Kementerian Kesehatan',
 'Mengikuti rekam medis', 'OAuth2 client credentials, TLS, antrean kirim tercatat', 0, 'DRAF'),
('ROPA-05', 'Portal pasien & notifikasi', 'Humas / Pelayanan Pelanggan',
 'Booking, informasi antrean, hasil, tagihan, dan pengingat melalui portal, WhatsApp, atau email.',
 'PERSETUJUAN', 'UU 27/2022 Ps. 20 ayat (2) huruf a', 'GENERAL',
 JSON_ARRAY('Pasien'), JSON_ARRAY('Kontak (HP, email)', 'Jadwal & antrean', 'Ringkasan hasil yang dirilis'), 1, 0,
 'Pasien', 'Portal Pasien, Notifikasi', 'Penyedia gateway WhatsApp/email (prosesor)',
 'Selama persetujuan berlaku; log notifikasi 1 tahun', 'OTP, sesi httpOnly, persetujuan per kanal', 0, 'DRAF'),
('ROPA-06', 'Kepegawaian, kredensial & penggajian', 'Bagian SDM',
 'Administrasi pegawai, kredensial/STR-SIP, presensi, dan penggajian.',
 'KONTRAK', 'UU 13/2003; UU 17/2023 (STR/SIP)', NULL,
 JSON_ARRAY('Pegawai', 'Keluarga pegawai'), JSON_ARRAY('Identitas', 'NPWP & rekening', 'Data keluarga', 'Riwayat pendidikan & kredensial'), 1, 0,
 'Pegawai, Konsil/KKI', 'SDM, Penggajian', 'Bank penyalur gaji, BPJS Ketenagakerjaan/Kesehatan, DJP',
 'Masa kerja + 5 tahun (kebijakan RS)', 'maskPegawai, izin sdm.kelola, audit', 0, 'DRAF');
