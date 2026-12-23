-- =============================================================================
--  090 — SDM (KEPEGAWAIAN) & PENGGAJIAN — untuk RS non-PNS
-- =============================================================================
--  Tidak memakai konsep golongan PNS / eselon. Jenjang gaji memakai "grade"
--  internal RS. Kepatuhan:
--   - UU 17/2023: STR berlaku seumur hidup, SIP berlaku 5 tahun (selama STR berlaku)
--   - UU 13/2003 jo. UU 6/2023 & PP 35/2021: cuti tahunan 12 hari, upah lembur 1/173
--   - PP 58/2023 & PMK 168/2023: PPh 21 tarif efektif rata-rata (TER) + Pasal 17 di masa terakhir
--   - Iuran BPJS Kesehatan (Perpres 82/2018 jo. perubahannya) & BPJS Ketenagakerjaan
-- =============================================================================

SET NAMES utf8mb4;

-- ---------------------------------------------------------------- MASTER
CREATE TABLE IF NOT EXISTS sdm_jabatan (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode        VARCHAR(20)  NOT NULL UNIQUE,
  nama        VARCHAR(120) NOT NULL,
  jenis       ENUM('STRUKTURAL','FUNGSIONAL','PELAKSANA') NOT NULL DEFAULT 'PELAKSANA',
  aktif       TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Grade = jenjang gaji internal RS (bukan golongan PNS).
CREATE TABLE IF NOT EXISTS sdm_grade (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode            VARCHAR(20)  NOT NULL UNIQUE,
  nama            VARCHAR(120) NOT NULL,
  gaji_pokok_min  DECIMAL(14,2) NOT NULL DEFAULT 0,
  gaji_pokok_max  DECIMAL(14,2) NOT NULL DEFAULT 0,
  aktif           TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_shift (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode          VARCHAR(10)  NOT NULL UNIQUE COMMENT 'mis. P, S, M, OFF',
  nama          VARCHAR(60)  NOT NULL,
  jam_mulai     TIME         NULL,
  jam_selesai   TIME         NULL,
  is_libur      TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = OFF / libur (tanpa jam)',
  warna         VARCHAR(7)   NOT NULL DEFAULT '#0E7C86',
  aktif         TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_hari_libur (
  tanggal   DATE         NOT NULL PRIMARY KEY,
  nama      VARCHAR(150) NOT NULL,
  jenis     ENUM('NASIONAL','CUTI_BERSAMA','INTERNAL') NOT NULL DEFAULT 'NASIONAL'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_jenis_cuti (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode            VARCHAR(20)  NOT NULL UNIQUE,
  nama            VARCHAR(100) NOT NULL,
  kuota_tahunan   INT          NULL COMMENT 'NULL = tidak memakai saldo',
  maks_hari       INT          NULL COMMENT 'Maks hari per pengajuan',
  hitung_kalender TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = hari kalender (mis. melahirkan), 0 = hari kerja',
  butuh_lampiran  TINYINT(1)   NOT NULL DEFAULT 0,
  dibayar         TINYINT(1)   NOT NULL DEFAULT 1,
  aktif           TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- PEGAWAI
CREATE TABLE IF NOT EXISTS sdm_pegawai (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nip                  VARCHAR(30)  NOT NULL UNIQUE COMMENT 'Nomor induk pegawai internal RS',
  nik                  CHAR(16)     NULL UNIQUE,
  nama                 VARCHAR(150) NOT NULL,
  gelar_depan          VARCHAR(30)  NULL,
  gelar_belakang       VARCHAR(60)  NULL,
  jenis_kelamin        ENUM('L','P') NOT NULL,
  tempat_lahir         VARCHAR(80)  NULL,
  tanggal_lahir        DATE         NULL,
  agama                VARCHAR(40)  NULL,
  status_kawin         VARCHAR(40)  NULL,
  ptkp                 ENUM('TK/0','TK/1','TK/2','TK/3','K/0','K/1','K/2','K/3') NOT NULL DEFAULT 'TK/0',
  npwp                 VARCHAR(30)  NULL COMMENT 'Sejak 2024 NIK berfungsi sebagai NPWP orang pribadi',
  no_hp                VARCHAR(20)  NULL,
  email                VARCHAR(150) NULL,
  alamat               VARCHAR(255) NULL,
  bank_nama            VARCHAR(60)  NULL,
  bank_rekening        VARCHAR(40)  NULL,
  bank_atas_nama       VARCHAR(150) NULL,
  no_bpjs_kes          VARCHAR(20)  NULL,
  no_bpjs_tk           VARCHAR(20)  NULL,
  ikut_bpjs_kes        TINYINT(1)   NOT NULL DEFAULT 1,
  ikut_bpjs_tk         TINYINT(1)   NOT NULL DEFAULT 1,
  ikut_jp              TINYINT(1)   NOT NULL DEFAULT 1 COMMENT 'Jaminan Pensiun (tidak wajib bila usia ≥ usia pensiun)',
  status_kepegawaian   ENUM('TETAP','KONTRAK','MITRA','MAGANG','PARUH_WAKTU') NOT NULL DEFAULT 'KONTRAK',
  tanggal_masuk        DATE         NOT NULL,
  tanggal_keluar       DATE         NULL,
  alasan_keluar        VARCHAR(255) NULL,
  unit_id              BIGINT UNSIGNED NULL,
  jabatan_id           BIGINT UNSIGNED NULL,
  grade_id             BIGINT UNSIGNED NULL,
  atasan_pegawai_id    BIGINT UNSIGNED NULL,
  nakes_id             BIGINT UNSIGNED NULL UNIQUE,
  pengguna_id          BIGINT UNSIGNED NULL UNIQUE,
  foto_lampiran_id     BIGINT UNSIGNED NULL,
  aktif                TINYINT(1)   NOT NULL DEFAULT 1,
  created_by           BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at           DATETIME     NULL,
  KEY idx_pegawai_nama (nama),
  KEY idx_pegawai_unit (unit_id, aktif),
  CONSTRAINT fk_sdm_peg_unit    FOREIGN KEY (unit_id)           REFERENCES unit(id),
  CONSTRAINT fk_sdm_peg_jabatan FOREIGN KEY (jabatan_id)        REFERENCES sdm_jabatan(id),
  CONSTRAINT fk_sdm_peg_grade   FOREIGN KEY (grade_id)          REFERENCES sdm_grade(id),
  CONSTRAINT fk_sdm_peg_atasan  FOREIGN KEY (atasan_pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE SET NULL,
  CONSTRAINT fk_sdm_peg_nakes   FOREIGN KEY (nakes_id)          REFERENCES nakes(id) ON DELETE SET NULL,
  CONSTRAINT fk_sdm_peg_user    FOREIGN KEY (pengguna_id)       REFERENCES pengguna(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_riwayat (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id   BIGINT UNSIGNED NOT NULL,
  jenis        ENUM('JABATAN','MUTASI','STATUS','GRADE') NOT NULL,
  tanggal      DATE         NOT NULL,
  unit_id      BIGINT UNSIGNED NULL,
  jabatan_id   BIGINT UNSIGNED NULL,
  grade_id     BIGINT UNSIGNED NULL,
  status       VARCHAR(20)  NULL,
  no_sk        VARCHAR(60)  NULL,
  keterangan   VARCHAR(255) NULL,
  created_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_riwayat_peg (pegawai_id, tanggal),
  CONSTRAINT fk_sdm_riw_peg FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_pendidikan (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id   BIGINT UNSIGNED NOT NULL,
  jenjang      VARCHAR(20)  NOT NULL,
  institusi    VARCHAR(150) NOT NULL,
  jurusan      VARCHAR(150) NULL,
  tahun_lulus  SMALLINT     NULL,
  no_ijazah    VARCHAR(60)  NULL,
  CONSTRAINT fk_sdm_pend_peg FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_keluarga (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id     BIGINT UNSIGNED NOT NULL,
  nama           VARCHAR(150) NOT NULL,
  hubungan       ENUM('SUAMI','ISTRI','ANAK','ORANG_TUA','LAINNYA') NOT NULL,
  nik            CHAR(16)     NULL,
  tanggal_lahir  DATE         NULL,
  is_tanggungan  TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Tanggungan PTKP (maks 3)',
  CONSTRAINT fk_sdm_kel_peg FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- KREDENSIAL
CREATE TABLE IF NOT EXISTS sdm_kredensial (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id      BIGINT UNSIGNED NOT NULL,
  jenis           ENUM('STR','SIP','SIK','SERTIFIKAT_KOMPETENSI','SERTIFIKAT_PELATIHAN','LAINNYA') NOT NULL,
  nomor           VARCHAR(80)  NOT NULL,
  instansi        VARCHAR(150) NULL,
  tempat_praktik  VARCHAR(150) NULL COMMENT 'Untuk SIP',
  tanggal_terbit  DATE         NULL,
  berlaku_sampai  DATE         NULL COMMENT 'NULL = seumur hidup (STR menurut UU 17/2023)',
  lampiran_id     BIGINT UNSIGNED NULL,
  keterangan      VARCHAR(255) NULL,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at      DATETIME     NULL,
  KEY idx_kred_berlaku (berlaku_sampai),
  CONSTRAINT fk_sdm_kred_peg FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Surat Penugasan Klinis + Rincian Kewenangan Klinis (clinical privileges)
CREATE TABLE IF NOT EXISTS sdm_kewenangan_klinis (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id          BIGINT UNSIGNED NOT NULL,
  no_surat            VARCHAR(80)  NULL,
  tanggal_mulai       DATE         NOT NULL,
  berlaku_sampai      DATE         NOT NULL,
  rincian             JSON         NOT NULL COMMENT '[{ kewenangan, kategori: MANDIRI|SUPERVISI }]',
  status              ENUM('DIAJUKAN','DISETUJUI','DITOLAK') NOT NULL DEFAULT 'DIAJUKAN',
  diajukan_by         BIGINT UNSIGNED NOT NULL,
  disetujui_by        BIGINT UNSIGNED NULL,
  disetujui_at        DATETIME     NULL,
  catatan             VARCHAR(255) NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sdm_kk_peg FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- JADWAL & PRESENSI
CREATE TABLE IF NOT EXISTS sdm_jadwal (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id   BIGINT UNSIGNED NOT NULL,
  tanggal      DATE         NOT NULL,
  shift_id     BIGINT UNSIGNED NOT NULL,
  unit_id      BIGINT UNSIGNED NULL,
  status       ENUM('DRAFT','TERBIT') NOT NULL DEFAULT 'DRAFT',
  updated_by   BIGINT UNSIGNED NULL,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_jadwal (pegawai_id, tanggal, shift_id),
  KEY idx_jadwal_unit (unit_id, tanggal),
  CONSTRAINT fk_sdm_jad_peg   FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE,
  CONSTRAINT fk_sdm_jad_shift FOREIGN KEY (shift_id)   REFERENCES sdm_shift(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_tukar_dinas (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jadwal_id          BIGINT UNSIGNED NOT NULL COMMENT 'Jadwal pemohon yang ditukar',
  pemohon_id         BIGINT UNSIGNED NOT NULL COMMENT 'sdm_pegawai',
  pengganti_id       BIGINT UNSIGNED NOT NULL COMMENT 'sdm_pegawai',
  alasan             VARCHAR(255) NOT NULL,
  status             ENUM('DIAJUKAN','DISETUJUI','DITOLAK','BATAL') NOT NULL DEFAULT 'DIAJUKAN',
  pemohon_user_id    BIGINT UNSIGNED NOT NULL,
  disetujui_by       BIGINT UNSIGNED NULL,
  disetujui_at       DATETIME     NULL,
  catatan            VARCHAR(255) NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sdm_td_jadwal FOREIGN KEY (jadwal_id) REFERENCES sdm_jadwal(id) ON DELETE CASCADE,
  CONSTRAINT fk_sdm_td_pem    FOREIGN KEY (pemohon_id) REFERENCES sdm_pegawai(id),
  CONSTRAINT fk_sdm_td_peng   FOREIGN KEY (pengganti_id) REFERENCES sdm_pegawai(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_presensi (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id           BIGINT UNSIGNED NOT NULL,
  tanggal              DATE         NOT NULL COMMENT 'Tanggal jadwal (shift malam: tanggal mulai shift)',
  jam_masuk            DATETIME     NULL,
  jam_pulang           DATETIME     NULL,
  sumber               ENUM('MESIN','MANUAL') NOT NULL DEFAULT 'MESIN',
  terlambat_menit      INT          NOT NULL DEFAULT 0,
  pulang_cepat_menit   INT          NOT NULL DEFAULT 0,
  keterangan           VARCHAR(255) NULL,
  updated_by           BIGINT UNSIGNED NULL,
  updated_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_presensi (pegawai_id, tanggal),
  CONSTRAINT fk_sdm_pres_peg FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- CUTI & LEMBUR
CREATE TABLE IF NOT EXISTS sdm_saldo_cuti (
  pegawai_id     BIGINT UNSIGNED NOT NULL,
  tahun          SMALLINT     NOT NULL,
  jenis_cuti_id  BIGINT UNSIGNED NOT NULL,
  kuota          DECIMAL(5,1) NOT NULL DEFAULT 0,
  terpakai       DECIMAL(5,1) NOT NULL DEFAULT 0,
  PRIMARY KEY (pegawai_id, tahun, jenis_cuti_id),
  CONSTRAINT fk_sdm_saldo_peg   FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE,
  CONSTRAINT fk_sdm_saldo_jenis FOREIGN KEY (jenis_cuti_id) REFERENCES sdm_jenis_cuti(id),
  CONSTRAINT chk_sdm_saldo CHECK (terpakai >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_cuti (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id           BIGINT UNSIGNED NOT NULL,
  jenis_cuti_id        BIGINT UNSIGNED NOT NULL,
  tanggal_mulai        DATE         NOT NULL,
  tanggal_selesai      DATE         NOT NULL,
  jumlah_hari          DECIMAL(5,1) NOT NULL,
  alasan               VARCHAR(255) NOT NULL,
  pengganti_id         BIGINT UNSIGNED NULL COMMENT 'Pegawai yang menggantikan tugas',
  status               ENUM('DIAJUKAN','DISETUJUI','DITOLAK','BATAL') NOT NULL DEFAULT 'DIAJUKAN',
  pemohon_user_id      BIGINT UNSIGNED NOT NULL,
  disetujui_by         BIGINT UNSIGNED NULL,
  disetujui_at         DATETIME     NULL,
  catatan_persetujuan  VARCHAR(255) NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_cuti_peg (pegawai_id, tanggal_mulai),
  KEY idx_cuti_status (status),
  CONSTRAINT fk_sdm_cuti_peg   FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE,
  CONSTRAINT fk_sdm_cuti_jenis FOREIGN KEY (jenis_cuti_id) REFERENCES sdm_jenis_cuti(id),
  CONSTRAINT chk_sdm_cuti_tgl CHECK (tanggal_selesai >= tanggal_mulai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_lembur (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id        BIGINT UNSIGNED NOT NULL,
  tanggal           DATE         NOT NULL,
  jam_mulai         DATETIME     NOT NULL,
  jam_selesai       DATETIME     NOT NULL,
  durasi_menit      INT          NOT NULL,
  jenis_hari        ENUM('KERJA','LIBUR') NOT NULL,
  alasan            VARCHAR(255) NOT NULL,
  status            ENUM('DIAJUKAN','DISETUJUI','DITOLAK','BATAL') NOT NULL DEFAULT 'DIAJUKAN',
  upah              DECIMAL(14,2) NULL COMMENT 'Dihitung saat disetujui (snapshot)',
  pemohon_user_id   BIGINT UNSIGNED NOT NULL,
  disetujui_by      BIGINT UNSIGNED NULL,
  disetujui_at      DATETIME     NULL,
  periode_id        BIGINT UNSIGNED NULL COMMENT 'Periode gaji yang membayar',
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_lembur_peg (pegawai_id, tanggal),
  CONSTRAINT fk_sdm_lembur_peg FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE,
  CONSTRAINT chk_sdm_lembur CHECK (jam_selesai > jam_mulai)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- PENGEMBANGAN
CREATE TABLE IF NOT EXISTS sdm_diklat (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id       BIGINT UNSIGNED NOT NULL,
  nama             VARCHAR(200) NOT NULL,
  penyelenggara    VARCHAR(150) NULL,
  jenis            ENUM('INTERNAL','EKSTERNAL','DARING') NOT NULL DEFAULT 'INTERNAL',
  tanggal_mulai    DATE         NOT NULL,
  tanggal_selesai  DATE         NOT NULL,
  jam_pelajaran    DECIMAL(6,1) NOT NULL DEFAULT 0,
  no_sertifikat    VARCHAR(80)  NULL,
  lampiran_id      BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_diklat_peg (pegawai_id, tanggal_mulai),
  CONSTRAINT fk_sdm_diklat_peg FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sdm_penilaian (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pegawai_id       BIGINT UNSIGNED NOT NULL,
  periode          VARCHAR(10)  NOT NULL COMMENT 'mis. 2026 atau 2026-S2',
  penilai_user_id  BIGINT UNSIGNED NOT NULL,
  indikator        JSON         NOT NULL COMMENT '[{ nama, bobot, target, capaian, skor }]',
  nilai_akhir      DECIMAL(5,2) NOT NULL,
  predikat         VARCHAR(30)  NOT NULL,
  catatan          VARCHAR(500) NULL,
  status           ENUM('DRAFT','FINAL') NOT NULL DEFAULT 'DRAFT',
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_penilaian (pegawai_id, periode),
  CONSTRAINT fk_sdm_nilai_peg FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------- PENGGAJIAN
-- Parameter (persentase iuran, batas upah, dll.) — bisa diubah tanpa ubah kode.
CREATE TABLE IF NOT EXISTS gaji_parameter (
  kunci        VARCHAR(40)  NOT NULL PRIMARY KEY,
  nilai        DECIMAL(16,4) NOT NULL,
  keterangan   VARCHAR(255) NOT NULL,
  updated_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gaji_ptkp (
  status   VARCHAR(5)   NOT NULL PRIMARY KEY,
  nilai    DECIMAL(14,2) NOT NULL,
  kategori_ter CHAR(1)  NOT NULL COMMENT 'A / B / C (PP 58/2023)'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tabel tarif efektif rata-rata (TER) bulanan. batas_atas NULL = tak terbatas.
CREATE TABLE IF NOT EXISTS gaji_ter (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kategori      CHAR(1)       NOT NULL,
  batas_bawah   DECIMAL(16,2) NOT NULL,
  batas_atas    DECIMAL(16,2) NULL,
  tarif_persen  DECIMAL(6,3)  NOT NULL,
  UNIQUE KEY uq_ter (kategori, batas_bawah)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gaji_komponen (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode          VARCHAR(30)  NOT NULL UNIQUE,
  nama          VARCHAR(100) NOT NULL,
  jenis         ENUM('PENDAPATAN','POTONGAN') NOT NULL,
  sifat         ENUM('TETAP','TIDAK_TETAP') NOT NULL DEFAULT 'TETAP',
  kena_pajak    TINYINT(1)   NOT NULL DEFAULT 1,
  dasar_bpjs    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = termasuk upah dasar iuran BPJS & lembur',
  is_sistem     TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Dihitung otomatis (lembur, jasa pelayanan, BPJS, PPh21)',
  urutan        INT          NOT NULL DEFAULT 0,
  aktif         TINYINT(1)   NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Nominal komponen tetap per pegawai (berulang tiap bulan).
CREATE TABLE IF NOT EXISTS gaji_komponen_pegawai (
  pegawai_id    BIGINT UNSIGNED NOT NULL,
  komponen_id   BIGINT UNSIGNED NOT NULL,
  nominal       DECIMAL(14,2) NOT NULL,
  PRIMARY KEY (pegawai_id, komponen_id),
  CONSTRAINT fk_sdm_gkp_peg  FOREIGN KEY (pegawai_id)  REFERENCES sdm_pegawai(id) ON DELETE CASCADE,
  CONSTRAINT fk_sdm_gkp_komp FOREIGN KEY (komponen_id) REFERENCES gaji_komponen(id),
  CONSTRAINT chk_sdm_gkp CHECK (nominal >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gaji_periode (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tahun                 SMALLINT     NOT NULL,
  bulan                 TINYINT      NOT NULL,
  tanggal_bayar         DATE         NOT NULL,
  status                ENUM('DRAFT','DIHITUNG','DISETUJUI','DIKUNCI') NOT NULL DEFAULT 'DRAFT',
  jasa_pelayanan_persen DECIMAL(5,2) NOT NULL DEFAULT 0 COMMENT '% komponen jasa pelayanan tindakan yang dibagikan',
  total_bruto           DECIMAL(16,2) NOT NULL DEFAULT 0,
  total_potongan        DECIMAL(16,2) NOT NULL DEFAULT 0,
  total_neto            DECIMAL(16,2) NOT NULL DEFAULT 0,
  catatan               VARCHAR(255) NULL,
  dihitung_by           BIGINT UNSIGNED NULL,
  dihitung_at           DATETIME     NULL,
  disetujui_by          BIGINT UNSIGNED NULL,
  disetujui_at          DATETIME     NULL,
  dikunci_by            BIGINT UNSIGNED NULL,
  dikunci_at            DATETIME     NULL,
  created_by            BIGINT UNSIGNED NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_periode (tahun, bulan),
  CONSTRAINT chk_sdm_periode_bulan CHECK (bulan BETWEEN 1 AND 12)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Slip gaji per pegawai per periode (snapshot data saat dihitung).
CREATE TABLE IF NOT EXISTS gaji_slip (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  periode_id            BIGINT UNSIGNED NOT NULL,
  pegawai_id            BIGINT UNSIGNED NOT NULL,
  nama                  VARCHAR(150) NOT NULL,
  nip                   VARCHAR(30)  NOT NULL,
  unit_nama             VARCHAR(120) NULL,
  jabatan_nama          VARCHAR(120) NULL,
  ptkp                  VARCHAR(5)   NOT NULL,
  kategori_ter          CHAR(1)      NOT NULL,
  total_pendapatan      DECIMAL(14,2) NOT NULL DEFAULT 0,
  upah_bpjs             DECIMAL(14,2) NOT NULL DEFAULT 0,
  bpjs_kes_pegawai      DECIMAL(14,2) NOT NULL DEFAULT 0,
  bpjs_kes_perusahaan   DECIMAL(14,2) NOT NULL DEFAULT 0,
  jht_pegawai           DECIMAL(14,2) NOT NULL DEFAULT 0,
  jht_perusahaan        DECIMAL(14,2) NOT NULL DEFAULT 0,
  jp_pegawai            DECIMAL(14,2) NOT NULL DEFAULT 0,
  jp_perusahaan         DECIMAL(14,2) NOT NULL DEFAULT 0,
  jkk                   DECIMAL(14,2) NOT NULL DEFAULT 0,
  jkm                   DECIMAL(14,2) NOT NULL DEFAULT 0,
  bruto_pajak           DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Penghasilan bruto untuk PPh 21 bulan ini',
  tarif_ter             DECIMAL(6,3)  NOT NULL DEFAULT 0,
  pph21                 DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Negatif = pengembalian kelebihan potong (masa Desember)',
  metode_pph            ENUM('TER','PASAL17') NOT NULL DEFAULT 'TER',
  total_potongan        DECIMAL(14,2) NOT NULL DEFAULT 0,
  neto                  DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Gaji diterima (take home pay)',
  bank_nama             VARCHAR(60)  NULL,
  bank_rekening         VARCHAR(40)  NULL,
  bank_atas_nama        VARCHAR(150) NULL,
  detail                JSON         NULL COMMENT 'Rincian perhitungan PPh (untuk transparansi)',
  UNIQUE KEY uq_slip (periode_id, pegawai_id),
  KEY idx_slip_peg (pegawai_id),
  CONSTRAINT fk_sdm_slip_periode FOREIGN KEY (periode_id) REFERENCES gaji_periode(id) ON DELETE CASCADE,
  CONSTRAINT fk_sdm_slip_peg     FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS gaji_slip_item (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  slip_id      BIGINT UNSIGNED NOT NULL,
  komponen_kode VARCHAR(30)  NOT NULL,
  nama         VARCHAR(120) NOT NULL,
  jenis        ENUM('PENDAPATAN','POTONGAN') NOT NULL,
  kena_pajak   TINYINT(1)   NOT NULL DEFAULT 1,
  nominal      DECIMAL(14,2) NOT NULL,
  is_manual    TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1 = input manual periode ini (insentif, potongan koperasi) — dipertahankan saat hitung ulang',
  keterangan   VARCHAR(255) NULL,
  KEY idx_item_slip (slip_id),
  CONSTRAINT fk_sdm_item_slip FOREIGN KEY (slip_id) REFERENCES gaji_slip(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- =============================================================================
--  DATA AWAL
-- =============================================================================
INSERT IGNORE INTO sdm_shift (kode, nama, jam_mulai, jam_selesai, is_libur, warna) VALUES
  ('P',   'Pagi',          '07:00', '14:00', 0, '#0EA5E9'),
  ('S',   'Siang / Sore',  '14:00', '21:00', 0, '#F59E0B'),
  ('M',   'Malam',         '21:00', '07:00', 0, '#6366F1'),
  ('N',   'Non-shift',     '08:00', '16:00', 0, '#10B981'),
  ('OFF', 'Libur',         NULL,    NULL,    1, '#94A3B8');

INSERT IGNORE INTO sdm_jenis_cuti (kode, nama, kuota_tahunan, maks_hari, hitung_kalender, butuh_lampiran, dibayar) VALUES
  ('TAHUNAN',    'Cuti tahunan',                 12,   12, 0, 0, 1),
  ('SAKIT',      'Sakit (dengan surat dokter)',  NULL, NULL, 0, 1, 1),
  ('MELAHIRKAN', 'Cuti melahirkan',              NULL, 90, 1, 1, 1),
  ('GUGUR',      'Keguguran kandungan',          NULL, 45, 1, 1, 1),
  ('MENIKAH',    'Pekerja menikah',              NULL, 3,  0, 0, 1),
  ('NIKAH_ANAK', 'Menikahkan / khitanan / baptis anak', NULL, 2, 0, 0, 1),
  ('ISTRI_LAHIR','Istri melahirkan / keguguran', NULL, 2,  0, 0, 1),
  ('DUKA',       'Keluarga inti meninggal',      NULL, 2,  0, 0, 1),
  ('DUKA_SERUMAH','Anggota keluarga serumah meninggal', NULL, 1, 0, 0, 1),
  ('BESAR',      'Cuti besar / istirahat panjang', NULL, NULL, 0, 0, 1),
  ('TANPA_UPAH', 'Izin tanpa upah',              NULL, NULL, 0, 0, 0);

-- Hari libur nasional & cuti bersama 2026 (SKB 3 Menteri). PERIKSA & SESUAIKAN
-- setiap tahun dengan SKB terbaru — tanggal hari raya keagamaan bisa bergeser.
INSERT IGNORE INTO sdm_hari_libur (tanggal, nama, jenis) VALUES
  ('2026-01-01', 'Tahun Baru 2026 Masehi', 'NASIONAL'),
  ('2026-01-16', 'Isra Mikraj Nabi Muhammad SAW', 'NASIONAL'),
  ('2026-02-17', 'Tahun Baru Imlek 2577 Kongzili', 'NASIONAL'),
  ('2026-03-19', 'Hari Suci Nyepi Tahun Baru Saka 1948', 'NASIONAL'),
  ('2026-03-20', 'Idul Fitri 1447 H', 'NASIONAL'),
  ('2026-03-21', 'Idul Fitri 1447 H', 'NASIONAL'),
  ('2026-04-03', 'Wafat Yesus Kristus', 'NASIONAL'),
  ('2026-04-05', 'Kebangkitan Yesus Kristus (Paskah)', 'NASIONAL'),
  ('2026-05-01', 'Hari Buruh Internasional', 'NASIONAL'),
  ('2026-05-14', 'Kenaikan Yesus Kristus', 'NASIONAL'),
  ('2026-05-27', 'Idul Adha 1447 H', 'NASIONAL'),
  ('2026-05-31', 'Hari Raya Waisak 2570 BE', 'NASIONAL'),
  ('2026-06-01', 'Hari Lahir Pancasila', 'NASIONAL'),
  ('2026-06-16', 'Tahun Baru Islam 1448 H', 'NASIONAL'),
  ('2026-08-17', 'Hari Kemerdekaan Republik Indonesia', 'NASIONAL'),
  ('2026-08-25', 'Maulid Nabi Muhammad SAW', 'NASIONAL'),
  ('2026-12-25', 'Hari Raya Natal', 'NASIONAL'),
  ('2026-03-18', 'Cuti bersama Idul Fitri', 'CUTI_BERSAMA'),
  ('2026-03-23', 'Cuti bersama Idul Fitri', 'CUTI_BERSAMA'),
  ('2026-03-24', 'Cuti bersama Idul Fitri', 'CUTI_BERSAMA'),
  ('2026-12-24', 'Cuti bersama Natal', 'CUTI_BERSAMA');

INSERT IGNORE INTO sdm_jabatan (kode, nama, jenis) VALUES
  ('DIR', 'Direktur', 'STRUKTURAL'),
  ('KABID', 'Kepala Bidang', 'STRUKTURAL'),
  ('KAINS', 'Kepala Instalasi', 'STRUKTURAL'),
  ('KARU', 'Kepala Ruangan', 'STRUKTURAL'),
  ('DU', 'Dokter Umum', 'FUNGSIONAL'),
  ('DSP', 'Dokter Spesialis', 'FUNGSIONAL'),
  ('PRW', 'Perawat', 'FUNGSIONAL'),
  ('BDN', 'Bidan', 'FUNGSIONAL'),
  ('APT', 'Apoteker', 'FUNGSIONAL'),
  ('ADM', 'Staf Administrasi', 'PELAKSANA');

INSERT IGNORE INTO sdm_grade (kode, nama, gaji_pokok_min, gaji_pokok_max) VALUES
  ('G1', 'Grade 1 — Pelaksana pemula', 3000000, 4500000),
  ('G2', 'Grade 2 — Pelaksana', 4000000, 6000000),
  ('G3', 'Grade 3 — Profesional', 5500000, 9000000),
  ('G4', 'Grade 4 — Profesional senior', 8000000, 14000000),
  ('G5', 'Grade 5 — Manajerial', 12000000, 25000000);

-- Parameter iuran & pajak. Nilai batas upah diperbarui tiap tahun oleh BPJS/pemerintah.
INSERT IGNORE INTO gaji_parameter (kunci, nilai, keterangan) VALUES
  ('BPJS_KES_PERUSAHAAN',  4.0000, 'Iuran BPJS Kesehatan dibayar pemberi kerja (% upah)'),
  ('BPJS_KES_PEGAWAI',     1.0000, 'Iuran BPJS Kesehatan dipotong dari pegawai (% upah)'),
  ('BPJS_KES_BATAS_UPAH',  12000000.0000, 'Batas atas upah dasar iuran BPJS Kesehatan (Rp)'),
  ('JHT_PERUSAHAAN',       3.7000, 'Jaminan Hari Tua — pemberi kerja (%)'),
  ('JHT_PEGAWAI',          2.0000, 'Jaminan Hari Tua — pegawai (%)'),
  ('JP_PERUSAHAAN',        2.0000, 'Jaminan Pensiun — pemberi kerja (%)'),
  ('JP_PEGAWAI',           1.0000, 'Jaminan Pensiun — pegawai (%)'),
  ('JP_BATAS_UPAH',        10547400.0000, 'Batas atas upah iuran Jaminan Pensiun (Rp) — perbarui tiap tahun sesuai pengumuman BPJS TK'),
  ('JKK_PERSEN',           0.5400, 'Jaminan Kecelakaan Kerja — kelompok risiko (0,24–1,74%)'),
  ('JKM_PERSEN',           0.3000, 'Jaminan Kematian (%)'),
  ('BIAYA_JABATAN_PERSEN', 5.0000, 'Biaya jabatan PPh 21 (% bruto)'),
  ('BIAYA_JABATAN_MAKS_BULAN', 500000.0000, 'Maks biaya jabatan per bulan (Rp 6 juta/tahun)'),
  ('LEMBUR_PEMBAGI',       173.0000, 'Upah sejam = upah sebulan ÷ 173 (PP 35/2021)'),
  ('HARI_KERJA_SEMINGGU',  6.0000, 'Pola kerja: 5 atau 6 hari per minggu (menentukan pengali lembur hari libur)'),
  ('TOLERANSI_TERLAMBAT',  5.0000, 'Toleransi keterlambatan presensi (menit)'),
  ('MAKS_JAM_MINGGU',      40.0000, 'Batas jam kerja per minggu untuk peringatan jadwal'),
  ('MIN_ISTIRAHAT_JAM',    8.0000, 'Minimal jeda antar shift (jam) untuk peringatan jadwal');

-- PTKP per tahun (UU HPP; berlaku sejak 2016 s.d. sekarang). Kategori TER sesuai PP 58/2023.
INSERT IGNORE INTO gaji_ptkp (status, nilai, kategori_ter) VALUES
  ('TK/0', 54000000, 'A'), ('TK/1', 58500000, 'A'), ('TK/2', 63000000, 'B'), ('TK/3', 67500000, 'B'),
  ('K/0',  58500000, 'A'), ('K/1',  63000000, 'B'), ('K/2',  67500000, 'B'), ('K/3',  72000000, 'C');

INSERT IGNORE INTO gaji_komponen (kode, nama, jenis, sifat, kena_pajak, dasar_bpjs, is_sistem, urutan) VALUES
  ('GAPOK',        'Gaji pokok',                 'PENDAPATAN', 'TETAP',       1, 1, 0, 10),
  ('TUNJ_JABATAN', 'Tunjangan jabatan',          'PENDAPATAN', 'TETAP',       1, 1, 0, 20),
  ('TUNJ_FUNGSI',  'Tunjangan fungsional / profesi', 'PENDAPATAN', 'TETAP',   1, 1, 0, 30),
  ('TUNJ_RISIKO',  'Tunjangan risiko',           'PENDAPATAN', 'TETAP',       1, 1, 0, 40),
  ('TUNJ_TRANSPORT','Tunjangan transport',       'PENDAPATAN', 'TIDAK_TETAP', 1, 0, 0, 50),
  ('TUNJ_MAKAN',   'Tunjangan makan',            'PENDAPATAN', 'TIDAK_TETAP', 1, 0, 0, 60),
  ('INSENTIF',     'Insentif',                   'PENDAPATAN', 'TIDAK_TETAP', 1, 0, 0, 70),
  ('THR',          'Tunjangan Hari Raya',        'PENDAPATAN', 'TIDAK_TETAP', 1, 0, 0, 80),
  ('BONUS',        'Bonus',                      'PENDAPATAN', 'TIDAK_TETAP', 1, 0, 0, 90),
  ('LEMBUR',       'Upah lembur',                'PENDAPATAN', 'TIDAK_TETAP', 1, 0, 1, 100),
  ('JASPEL',       'Jasa pelayanan',             'PENDAPATAN', 'TIDAK_TETAP', 1, 0, 1, 110),
  ('POT_KOPERASI', 'Potongan koperasi',          'POTONGAN',   'TIDAK_TETAP', 0, 0, 0, 210),
  ('POT_PINJAMAN', 'Angsuran pinjaman',          'POTONGAN',   'TIDAK_TETAP', 0, 0, 0, 220),
  ('POT_LAIN',     'Potongan lain-lain',         'POTONGAN',   'TIDAK_TETAP', 0, 0, 0, 230);

-- -----------------------------------------------------------------------------
-- TARIF EFEKTIF RATA-RATA (TER) BULANAN — Lampiran PP 58/2023.
-- ⚠️ Bagian SDM/Keuangan WAJIB mencocokkan tabel ini dengan lampiran PP 58/2023
--    / PMK 168/2023 yang berlaku sebelum dipakai untuk pelaporan pajak.
-- -----------------------------------------------------------------------------
INSERT IGNORE INTO gaji_ter (kategori, batas_bawah, batas_atas, tarif_persen) VALUES
-- Kategori A (TK/0, TK/1, K/0)
('A',0,5400000,0),('A',5400000.01,5650000,0.25),('A',5650000.01,5950000,0.5),('A',5950000.01,6300000,0.75),
('A',6300000.01,6750000,1),('A',6750000.01,7500000,1.25),('A',7500000.01,8550000,1.5),('A',8550000.01,9650000,1.75),
('A',9650000.01,10050000,2),('A',10050000.01,10350000,2.25),('A',10350000.01,10700000,2.5),('A',10700000.01,11050000,3),
('A',11050000.01,11600000,3.5),('A',11600000.01,12500000,4),('A',12500000.01,13750000,5),('A',13750000.01,15100000,6),
('A',15100000.01,16950000,7),('A',16950000.01,19750000,8),('A',19750000.01,24150000,9),('A',24150000.01,26450000,10),
('A',26450000.01,28000000,11),('A',28000000.01,30050000,12),('A',30050000.01,32400000,13),('A',32400000.01,35400000,14),
('A',35400000.01,39100000,15),('A',39100000.01,43850000,16),('A',43850000.01,47800000,17),('A',47800000.01,51400000,18),
('A',51400000.01,56300000,19),('A',56300000.01,62200000,20),('A',62200000.01,68600000,21),('A',68600000.01,77500000,22),
('A',77500000.01,89000000,23),('A',89000000.01,103000000,24),('A',103000000.01,125000000,25),('A',125000000.01,157000000,26),
('A',157000000.01,206000000,27),('A',206000000.01,337000000,28),('A',337000000.01,454000000,29),('A',454000000.01,550000000,30),
('A',550000000.01,695000000,31),('A',695000000.01,910000000,32),('A',910000000.01,1400000000,33),('A',1400000000.01,NULL,34),
-- Kategori B (TK/2, TK/3, K/1, K/2)
('B',0,6200000,0),('B',6200000.01,6500000,0.25),('B',6500000.01,6850000,0.5),('B',6850000.01,7300000,0.75),
('B',7300000.01,9200000,1),('B',9200000.01,10750000,1.5),('B',10750000.01,11250000,2),('B',11250000.01,11600000,2.5),
('B',11600000.01,12600000,3),('B',12600000.01,13600000,4),('B',13600000.01,14950000,5),('B',14950000.01,16400000,6),
('B',16400000.01,18450000,7),('B',18450000.01,21850000,8),('B',21850000.01,26000000,9),('B',26000000.01,27700000,10),
('B',27700000.01,29350000,11),('B',29350000.01,31450000,12),('B',31450000.01,33950000,13),('B',33950000.01,37100000,14),
('B',37100000.01,41100000,15),('B',41100000.01,45800000,16),('B',45800000.01,49500000,17),('B',49500000.01,53800000,18),
('B',53800000.01,58500000,19),('B',58500000.01,64000000,20),('B',64000000.01,71000000,21),('B',71000000.01,80000000,22),
('B',80000000.01,93000000,23),('B',93000000.01,109000000,24),('B',109000000.01,129000000,25),('B',129000000.01,163000000,26),
('B',163000000.01,211000000,27),('B',211000000.01,374000000,28),('B',374000000.01,459000000,29),('B',459000000.01,555000000,30),
('B',555000000.01,704000000,31),('B',704000000.01,957000000,32),('B',957000000.01,1405000000,33),('B',1405000000.01,NULL,34),
-- Kategori C (K/3)
('C',0,6600000,0),('C',6600000.01,6950000,0.25),('C',6950000.01,7350000,0.5),('C',7350000.01,7800000,0.75),
('C',7800000.01,8850000,1),('C',8850000.01,9800000,1.25),('C',9800000.01,10950000,1.5),('C',10950000.01,11200000,1.75),
('C',11200000.01,12050000,2),('C',12050000.01,12950000,3),('C',12950000.01,14150000,4),('C',14150000.01,15550000,5),
('C',15550000.01,17050000,6),('C',17050000.01,19500000,7),('C',19500000.01,22700000,8),('C',22700000.01,26600000,9),
('C',26600000.01,28100000,10),('C',28100000.01,30100000,11),('C',30100000.01,32600000,12),('C',32600000.01,35400000,13),
('C',35400000.01,38900000,14),('C',38900000.01,43000000,15),('C',43000000.01,47400000,16),('C',47400000.01,51200000,17),
('C',51200000.01,55800000,18),('C',55800000.01,60400000,19),('C',60400000.01,66700000,20),('C',66700000.01,74500000,21),
('C',74500000.01,83200000,22),('C',83200000.01,95600000,23),('C',95600000.01,110000000,24),('C',110000000.01,134000000,25),
('C',134000000.01,169000000,26),('C',169000000.01,221000000,27),('C',221000000.01,390000000,28),('C',390000000.01,463000000,29),
('C',463000000.01,561000000,30),('C',561000000.01,709000000,31),('C',709000000.01,965000000,32),('C',965000000.01,1419000000,33),
('C',1419000000.01,NULL,34);
