-- =============================================================================
-- 640 — ICU / HCU FLOWSHEET (lembar observasi intensif) + SKOR KEPARAHAN (P2-01)
--
-- Prinsip: TANDA VITAL TIDAK DIDUPLIKASI. Setiap baris observasi intensif menulis satu baris
-- `tanda_vital` (TD, nadi, RR, suhu, SpO2, AVPU, GCS, nyeri, GDS, skor NEWS2) sehingga data
-- yang sama tampil di tab TTV RME, lembar observasi, resume & SATUSEHAT. Tabel di sini hanya
-- menyimpan parameter KHUSUS intensif yang tidak ada di tanda_vital:
--   icu_observasi     : MAP invasif, CVP, irama, RASS, CPOT, pupil, dukungan napas & setelan ventilator
--   icu_infus         : infus kontinu / syringe pump (vasopresor, sedasi, insulin, …) + konsentrasi
--   icu_infus_titrasi : setiap perubahan dosis/laju (jejak titrasi; dasar volume infus per jam)
--   icu_cairan        : asupan & keluaran cairan (balans per jam / 24 jam)
--   icu_skor          : SOFA, APACHE II, qSOFA (dihitung SERVER, modules/icu/skor.js)
--
-- Acuan: Vincent JL dkk. Intensive Care Med 1996;22:707–10 (SOFA); Knaus WA dkk. Crit Care
-- Med 1985;13:818–29 (APACHE II); Singer M dkk. JAMA 2016;315:801–10 (qSOFA/Sepsis-3);
-- Sessler CN dkk. Am J Respir Crit Care Med 2002;166:1338–44 (RASS); Gélinas C dkk.
-- Am J Crit Care 2006;15:420–7 (CPOT).
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS icu_observasi (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id      BIGINT UNSIGNED NOT NULL,
  tanda_vital_id    BIGINT UNSIGNED NOT NULL COMMENT 'TTV + NEWS2 disimpan di tanda_vital (satu sumber)',
  waktu             DATETIME     NOT NULL,
  map_invasif       SMALLINT     NULL COMMENT 'MAP jalur arteri (mmHg); kosong = MAP dihitung dari TD non-invasif',
  cvp               DECIMAL(4,1) NULL COMMENT 'Tekanan vena sentral (mmHg)',
  irama             VARCHAR(30)  NULL COMMENT 'SINUS, SINUS_TAKIKARDIA, AF, SVT, VT, BLOK_AV, PACU, LAIN',
  rass              TINYINT      NULL COMMENT 'Richmond Agitation-Sedation Scale −5..+4',
  cpot              TINYINT      NULL COMMENT 'Critical-Care Pain Observation Tool 0–8 (pasien tidak dapat melapor nyeri)',
  pupil_kiri        DECIMAL(3,1) NULL COMMENT 'mm',
  pupil_kanan       DECIMAL(3,1) NULL COMMENT 'mm',
  refleks_kiri      ENUM('POSITIF','LAMBAT','NEGATIF') NULL,
  refleks_kanan     ENUM('POSITIF','LAMBAT','NEGATIF') NULL,
  dukungan_napas    ENUM('SPONTAN','NASAL','MASKER','NRM','HFNC','NIV','VENTILATOR') NULL,
  o2_lpm            DECIMAL(4,1) NULL COMMENT 'Aliran O2 (L/menit)',
  fio2              TINYINT UNSIGNED NULL COMMENT 'FiO2 (%) 21–100',
  vent_mode         VARCHAR(20)  NULL COMMENT 'VC, PC, PRVC, SIMV, PSV, CPAP, BIPAP, APRV',
  peep              DECIMAL(4,1) NULL COMMENT 'cmH2O',
  tidal_volume      SMALLINT     NULL COMMENT 'Vt (mL)',
  rr_set            TINYINT      NULL COMMENT 'Laju napas setelan (x/menit)',
  pressure_support  DECIMAL(4,1) NULL COMMENT 'PS / tekanan inspirasi (cmH2O)',
  pip               DECIMAL(4,1) NULL COMMENT 'Tekanan puncak (cmH2O)',
  plateau           DECIMAL(4,1) NULL COMMENT 'Tekanan plateau (cmH2O)',
  etco2             TINYINT      NULL COMMENT 'EtCO2 (mmHg)',
  catatan           VARCHAR(255) NULL,
  created_by        BIGINT UNSIGNED NULL,
  created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at        DATETIME     NULL,
  UNIQUE KEY uq_icu_obs_ttv (tanda_vital_id),
  KEY idx_icu_obs_kunjungan (kunjungan_id, waktu),
  CONSTRAINT fk_icu_obs_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_icu_obs_ttv FOREIGN KEY (tanda_vital_id) REFERENCES tanda_vital(id),
  CONSTRAINT chk_icu_obs_rass CHECK (rass IS NULL OR rass BETWEEN -5 AND 4),
  CONSTRAINT chk_icu_obs_cpot CHECK (cpot IS NULL OR cpot BETWEEN 0 AND 8),
  CONSTRAINT chk_icu_obs_fio2 CHECK (fio2 IS NULL OR fio2 BETWEEN 21 AND 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS icu_infus (
  id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id        BIGINT UNSIGNED NOT NULL,
  obat                VARCHAR(100) NOT NULL,
  barang_id           BIGINT UNSIGNED NULL COMMENT 'Tautan master obat (opsional)',
  kategori            ENUM('VASOPRESOR','INOTROPIK','SEDASI','ANALGESIK','INSULIN','ANTIARITMIA','ELEKTROLIT','CAIRAN','NUTRISI','LAINNYA') NOT NULL DEFAULT 'LAINNYA',
  vasoaktif           ENUM('NOREPINEFRIN','EPINEFRIN','DOPAMIN','DOBUTAMIN','VASOPRESIN','MILRINON','FENILEFRIN') NULL COMMENT 'Untuk skor SOFA kardiovaskular',
  sediaan             VARCHAR(150) NULL COMMENT 'mis. Norepinefrin 4 mg dalam 50 mL NaCl 0,9%',
  konsentrasi         DECIMAL(12,4) NULL COMMENT 'Jumlah obat per mL (satuan = konsentrasi_satuan)',
  konsentrasi_satuan  ENUM('MG_ML','MCG_ML','UNIT_ML') NULL,
  satuan_dosis        ENUM('MCG_KG_MENIT','MCG_MENIT','MG_JAM','MG_KG_JAM','UNIT_JAM','ML_JAM') NOT NULL DEFAULT 'ML_JAM',
  berat_badan         DECIMAL(5,1) NULL COMMENT 'Berat badan dosis (kg)',
  mulai_at            DATETIME     NOT NULL,
  selesai_at          DATETIME     NULL,
  status              ENUM('BERJALAN','BERHENTI') NOT NULL DEFAULT 'BERJALAN',
  catatan             VARCHAR(255) NULL,
  alasan_stop         VARCHAR(255) NULL,
  created_by          BIGINT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_icu_infus_kunjungan (kunjungan_id, status, mulai_at),
  CONSTRAINT fk_icu_infus_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_icu_infus_barang FOREIGN KEY (barang_id) REFERENCES barang(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS icu_infus_titrasi (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  infus_id     BIGINT UNSIGNED NOT NULL,
  waktu        DATETIME     NOT NULL,
  dosis        DECIMAL(10,3) NULL COMMENT 'Dosis dalam satuan_dosis infus',
  laju_ml_jam  DECIMAL(7,2) NOT NULL COMMENT 'Laju pompa (mL/jam); 0 = jeda',
  alasan       VARCHAR(255) NULL,
  created_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_icu_titrasi (infus_id, waktu),
  CONSTRAINT fk_icu_titrasi_infus FOREIGN KEY (infus_id) REFERENCES icu_infus(id) ON DELETE CASCADE,
  CONSTRAINT chk_icu_titrasi_laju CHECK (laju_ml_jam >= 0 AND laju_ml_jam <= 2000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS icu_cairan (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id  BIGINT UNSIGNED NOT NULL,
  waktu         DATETIME     NOT NULL,
  arah          ENUM('MASUK','KELUAR') NOT NULL,
  jenis         VARCHAR(20)  NOT NULL COMMENT 'MASUK: ORAL, ENTERAL, PARENTERAL, TRANSFUSI, OBAT, LAIN · KELUAR: URIN, DRAIN, NGT, MUNTAH, FESES, PERDARAHAN, ULTRAFILTRASI, LAIN',
  volume_ml     DECIMAL(7,1) NOT NULL,
  keterangan    VARCHAR(150) NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at    DATETIME     NULL,
  alasan_hapus  VARCHAR(255) NULL,
  KEY idx_icu_cairan (kunjungan_id, waktu),
  CONSTRAINT fk_icu_cairan_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT chk_icu_cairan_vol CHECK (volume_ml > 0 AND volume_ml <= 10000)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS icu_skor (
  id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id         BIGINT UNSIGNED NOT NULL,
  jenis                ENUM('SOFA','APACHE_II','QSOFA') NOT NULL,
  waktu                DATETIME     NOT NULL,
  skor                 SMALLINT     NOT NULL,
  prediksi_mortalitas  DECIMAL(5,2) NULL COMMENT 'APACHE II: % (estimasi populasi, Knaus 1985)',
  input                JSON         NOT NULL COMMENT 'Nilai yang dipakai menghitung',
  rincian              JSON         NOT NULL COMMENT 'Poin per komponen',
  lengkap              TINYINT(1)   NOT NULL DEFAULT 1 COMMENT '0 = ada komponen tanpa data',
  catatan              VARCHAR(255) NULL,
  created_by           BIGINT UNSIGNED NULL,
  created_at           DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at           DATETIME     NULL,
  KEY idx_icu_skor (kunjungan_id, jenis, waktu),
  CONSTRAINT fk_icu_skor_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
