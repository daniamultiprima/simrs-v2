-- =============================================================================
-- 663 — JASA PELAYANAN BERBASIS ATURAN (indeks/poin/tim) → penggajian (P2-16)
--
-- Sebelumnya jasa pelayanan (JASPEL) di slip gaji = komponen `jasa_pelayanan` tarif
-- tindakan yang DIKERJAKAN nakes tsb × satu persentase per periode (penggajian/periode.js).
-- Praktik remunerasi RS: jasa dibagi per TIM (DPJP/operator, anestesi, perawat/penata unit)
-- dengan porsi persentase per jenis layanan, sisanya "kebersamaan" dibagi menurut INDEKS
-- (poin) pegawai: indeks dasar (grade), posisi (jabatan), risiko, kegawatan, kinerja.
--
--   jaspel_faktor          faktor indeks + bobot (sumber nilai: MANUAL / GRADE / JABATAN)
--   jaspel_faktor_ref      nilai faktor per grade / jabatan (bawaan untuk pegawai)
--   jaspel_indeks_pegawai  nilai faktor khusus per pegawai (menimpa bawaan)
--   jaspel_aturan(+_peran) aturan distribusi per layanan / kategori layanan / unit → porsi peran
--   jaspel_periode         hasil distribusi yang DITETAPKAN untuk satu periode gaji
--   jaspel_hasil           rincian per pegawai (dibaca saat hitung slip → item JASPEL)
--
-- Kompatibel: periode gaji yang TIDAK punya jaspel_periode tetap memakai persentase lama.
-- Tabel baru saja + izin peran (idempoten).
-- =============================================================================

CREATE TABLE IF NOT EXISTS jaspel_faktor (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode           VARCHAR(20)  NOT NULL UNIQUE,
  nama           VARCHAR(100) NOT NULL,
  bobot          DECIMAL(6,2) NOT NULL DEFAULT 1 COMMENT 'Pengali nilai faktor dalam poin',
  sumber         ENUM('MANUAL','GRADE','JABATAN') NOT NULL DEFAULT 'MANUAL' COMMENT 'Asal nilai bawaan pegawai',
  nilai_default  DECIMAL(8,2) NOT NULL DEFAULT 0 COMMENT 'Nilai bila tidak ada nilai khusus/ref',
  keterangan     VARCHAR(255) NULL,
  urutan         INT          NOT NULL DEFAULT 0,
  aktif          TINYINT(1)   NOT NULL DEFAULT 1,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT chk_jfaktor_bobot CHECK (bobot >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jaspel_faktor_ref (
  faktor_id      BIGINT UNSIGNED NOT NULL,
  ref_tipe       ENUM('GRADE','JABATAN') NOT NULL,
  ref_id         BIGINT UNSIGNED NOT NULL,
  nilai          DECIMAL(8,2) NOT NULL,
  PRIMARY KEY (faktor_id, ref_tipe, ref_id),
  CONSTRAINT fk_jfref_faktor FOREIGN KEY (faktor_id) REFERENCES jaspel_faktor(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jaspel_indeks_pegawai (
  pegawai_id     BIGINT UNSIGNED NOT NULL,
  faktor_id      BIGINT UNSIGNED NOT NULL,
  nilai          DECIMAL(8,2) NOT NULL,
  updated_by     BIGINT UNSIGNED NULL,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (pegawai_id, faktor_id),
  CONSTRAINT fk_jip_pegawai FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id) ON DELETE CASCADE,
  CONSTRAINT fk_jip_faktor  FOREIGN KEY (faktor_id)  REFERENCES jaspel_faktor(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jaspel_aturan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  nama             VARCHAR(120) NOT NULL,
  layanan_id       BIGINT UNSIGNED NULL COMMENT 'Paling spesifik',
  kategori_layanan VARCHAR(20)  NULL COMMENT 'layanan.kategori: TINDAKAN, OPERASI, KONSULTASI, VISITE, LAB, ...',
  unit_id          BIGINT UNSIGNED NULL COMMENT 'Unit tempat tindakan dilakukan',
  aktif            TINYINT(1)   NOT NULL DEFAULT 1,
  catatan          VARCHAR(255) NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at       DATETIME     NULL,
  KEY idx_jaturan_aktif (aktif, deleted_at),
  CONSTRAINT fk_jaturan_layanan FOREIGN KEY (layanan_id) REFERENCES layanan(id),
  CONSTRAINT fk_jaturan_unit    FOREIGN KEY (unit_id)    REFERENCES unit(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jaspel_aturan_peran (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  aturan_id  BIGINT UNSIGNED NOT NULL,
  peran      ENUM('PELAKSANA','DPJP','OPERATOR','ANESTESI','TIM_UNIT','KEBERSAMAAN') NOT NULL,
  profesi    VARCHAR(30)  NULL COMMENT 'Khusus TIM_UNIT: hanya pegawai unit dengan profesi nakes ini (NULL = semua)',
  persen     DECIMAL(5,2) NOT NULL,
  urutan     INT          NOT NULL DEFAULT 0,
  KEY idx_jperan_aturan (aturan_id),
  CONSTRAINT fk_jperan_aturan FOREIGN KEY (aturan_id) REFERENCES jaspel_aturan(id) ON DELETE CASCADE,
  CONSTRAINT chk_jperan_persen CHECK (persen > 0 AND persen <= 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jaspel_periode (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  gaji_periode_id       BIGINT UNSIGNED NOT NULL UNIQUE,
  bulan_layanan         CHAR(7)      NOT NULL COMMENT 'YYYY-MM bulan tindakan yang dibagikan',
  sumber_pool           ENUM('DITAGIH','DIBAYAR') NOT NULL DEFAULT 'DITAGIH' COMMENT 'DIBAYAR = hanya tindakan pada tagihan LUNAS',
  persen_dibagi         DECIMAL(5,2) NOT NULL DEFAULT 100 COMMENT '% komponen jasa pelayanan tarif yang dibagikan ke pegawai',
  jumlah_tindakan       INT          NOT NULL DEFAULT 0,
  total_jasa            DECIMAL(16,2) NOT NULL DEFAULT 0 COMMENT 'Σ komponen jasa pelayanan tarif',
  total_pool            DECIMAL(16,2) NOT NULL DEFAULT 0,
  total_tersalur        DECIMAL(16,2) NOT NULL DEFAULT 0,
  total_tidak_tersalur  DECIMAL(16,2) NOT NULL DEFAULT 0,
  ringkasan             JSON         NULL COMMENT 'per aturan, tidak tersalur (alasan), konfigurasi',
  ditetapkan_by         BIGINT UNSIGNED NULL,
  ditetapkan_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_jperiode_gaji FOREIGN KEY (gaji_periode_id) REFERENCES gaji_periode(id) ON DELETE CASCADE,
  CONSTRAINT chk_jperiode_bulan CHECK (bulan_layanan REGEXP '^[0-9]{4}-(0[1-9]|1[0-2])$')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS jaspel_hasil (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  jaspel_periode_id  BIGINT UNSIGNED NOT NULL,
  pegawai_id         BIGINT UNSIGNED NOT NULL,
  poin               DECIMAL(10,4) NOT NULL DEFAULT 0,
  langsung           DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Porsi peran langsung (pelaksana/DPJP/operator/anestesi)',
  tim                DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Porsi tim unit (dibagi poin)',
  kebersamaan        DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Porsi kebersamaan (dibagi poin)',
  total              DECIMAL(14,2) NOT NULL DEFAULT 0 COMMENT 'Rupiah bulat — masuk slip sebagai item JASPEL',
  jumlah_tindakan    INT          NOT NULL DEFAULT 0,
  UNIQUE KEY uq_jhasil (jaspel_periode_id, pegawai_id),
  CONSTRAINT fk_jhasil_periode FOREIGN KEY (jaspel_periode_id) REFERENCES jaspel_periode(id) ON DELETE CASCADE,
  CONSTRAINT fk_jhasil_pegawai FOREIGN KEY (pegawai_id) REFERENCES sdm_pegawai(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---- Faktor indeks bawaan (dapat diubah RS) ----------------------------------
INSERT IGNORE INTO jaspel_faktor (kode, nama, bobot, sumber, nilai_default, keterangan, urutan) VALUES
  ('DASAR',     'Indeks dasar (grade)',          1.00, 'GRADE',   1.00, 'Basic index: jenjang/grade pegawai', 10),
  ('POSISI',    'Indeks posisi (jabatan)',       1.00, 'JABATAN', 1.00, 'Tanggung jawab jabatan struktural/fungsional', 20),
  ('RISIKO',    'Indeks risiko',                 1.00, 'MANUAL',  1.00, 'Risiko pekerjaan (paparan infeksi, radiasi, B3)', 30),
  ('KEGAWATAN', 'Indeks kegawatdaruratan',       1.00, 'MANUAL',  0.00, 'Unit gawat darurat/intensif/kamar operasi', 40),
  ('KINERJA',   'Indeks kinerja',                1.00, 'MANUAL',  1.00, 'Hasil penilaian kinerja (0–2)', 50);

INSERT IGNORE INTO jaspel_faktor_ref (faktor_id, ref_tipe, ref_id, nilai)
SELECT f.id, 'GRADE', g.id, CASE g.kode WHEN 'G1' THEN 1.00 WHEN 'G2' THEN 1.50 WHEN 'G3' THEN 2.00 WHEN 'G4' THEN 3.00 WHEN 'G5' THEN 4.00 END
  FROM jaspel_faktor f JOIN sdm_grade g ON g.kode IN ('G1','G2','G3','G4','G5') WHERE f.kode = 'DASAR';

INSERT IGNORE INTO jaspel_faktor_ref (faktor_id, ref_tipe, ref_id, nilai)
SELECT f.id, 'JABATAN', j.id,
       CASE j.kode WHEN 'DIR' THEN 4.00 WHEN 'KABID' THEN 3.00 WHEN 'KAINS' THEN 2.50 WHEN 'KARU' THEN 2.00 WHEN 'DSP' THEN 3.00
                   WHEN 'DU' THEN 2.00 WHEN 'PRW' THEN 1.50 WHEN 'BDN' THEN 1.50 WHEN 'APT' THEN 1.50 ELSE 1.00 END
  FROM jaspel_faktor f JOIN sdm_jabatan j ON j.kode IN ('DIR','KABID','KAINS','KARU','DSP','DU','PRW','BDN','APT','ADM') WHERE f.kode = 'POSISI';

-- ---- Izin (union idempoten; pada DB baru peran SDM/KEUANGAN/MANAJEMEN dibuat seed.js) ----
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'jaspel.lihat')
 WHERE kode IN ('SDM', 'KEUANGAN', 'MANAJEMEN') AND NOT JSON_CONTAINS(izin, '"jaspel.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'jaspel.kelola')
 WHERE kode = 'SDM' AND NOT JSON_CONTAINS(izin, '"jaspel.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
