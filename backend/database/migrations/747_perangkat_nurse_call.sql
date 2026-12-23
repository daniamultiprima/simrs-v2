-- =============================================================================
-- 747 — GATEWAY PERANGKAT MEDIS (IHE PCD-01) & NURSE CALL (N3-13)
--
-- 1. DATA PERANGKAT (monitor pasien, ventilator, pompa infus)
--    Gateway perangkat mengirim HL7 v2 ORU^R01 profil IHE PCD-01 "Communicate PCD Data" (IHE PCD
--    Technical Framework Vol. 2, transaksi PCD-01; kode observasi ISO/IEEE 11073-10101 "MDC" di
--    OBX-3, identitas perangkat EUI-64 di OBX-18) ke pendengar MLLP Gateway HL7 yang sudah ada
--    (modules/hl7). Data TIDAK langsung menjadi rekam medis: masuk ANTRIAN VALIDASI per pasien per
--    slot waktu (perangkat_observasi) → perawat menyetujui/mengubah/menolak → baru ditulis ke
--    flowsheet ICU (tanda_vital + icu_observasi) dengan jejak sumber perangkat (Permenkes 24/2022:
--    isi rekam medis dicatat & diverifikasi tenaga kesehatan yang memberi pelayanan).
--      perangkat_medis       : master perangkat (identitas EUI-64/serial, jenis, bed tetap)
--      perangkat_peta_mdc    : pemetaan kode MDC (angka & REF ID) → parameter flowsheet (dapat diubah)
--      perangkat_observasi   : antrian validasi perawat
--
-- 2. NURSE CALL
--    Event panggilan dari sistem nurse call (HTTP webhook / MQTT / HL7 ORU^R40 IHE PCD ACM) per titik
--    panggil (bed, kamar mandi/toilet, kamar) → tampil realtime di bed board & manajemen bed, dengan
--    log waktu respons (panggil → hadir → selesai). Mendukung bukti kriteria KRIS K04 "Kelengkapan
--    tempat tidur: minimal 2 kotak kontak dan nurse call per TT" (Perpres 59/2024 Ps. 46A;
--    modules/kris/kriteria.js) — laporan cakupan titik nurse call per TT & keberfungsiannya.
--      nurse_call_titik      : titik panggil → bed / kamar
--      nurse_call_panggilan  : satu panggilan (siklus hidup + waktu respons)
--      nurse_call_event      : log setiap event masuk (idempoten per sumber + id event)
--
-- Integrasi (Konsol Sistem → Integrasi): PERANGKAT_MEDIS & NURSE_CALL — NONAKTIF bawaan.
-- =============================================================================
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS perangkat_medis (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode             VARCHAR(64)  NOT NULL COMMENT 'Identitas yang dikirim gateway: EUI-64 (OBX-18) / nomor seri / ID gateway',
  nama             VARCHAR(120) NOT NULL,
  jenis            ENUM('MONITOR','VENTILATOR','POMPA_INFUS','POMPA_SYRINGE','LAINNYA') NOT NULL,
  merek            VARCHAR(60)  NULL,
  model            VARCHAR(60)  NULL,
  no_seri          VARCHAR(60)  NULL,
  unit_id          BIGINT UNSIGNED NOT NULL COMMENT 'Unit pemilik (pembatasan akses antrian)',
  tempat_tidur_id  BIGINT UNSIGNED NULL COMMENT 'Bed tetap; kosong = perangkat bergerak (lokasi dari PV1-3)',
  aktif            TINYINT(1)   NOT NULL DEFAULT 1,
  catatan          VARCHAR(255) NULL,
  terakhir_data_at DATETIME     NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at       DATETIME     NULL,
  kode_aktif       VARCHAR(64)  AS (IF(deleted_at IS NULL, kode, NULL)) STORED,
  UNIQUE KEY uq_perangkat_kode (kode_aktif),
  KEY idx_perangkat_unit (unit_id),
  KEY idx_perangkat_bed (tempat_tidur_id),
  CONSTRAINT fk_perangkat_unit FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_perangkat_bed  FOREIGN KEY (tempat_tidur_id) REFERENCES tempat_tidur(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS perangkat_peta_mdc (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode_mdc    INT UNSIGNED NULL COMMENT 'Kode numerik ISO/IEEE 11073-10101 (partisi × 65536 + kode term), OBX-3.1',
  ref_id      VARCHAR(80)  NULL COMMENT 'REF ID MDC, mis. MDC_PULS_OXIM_SAT_O2 (OBX-3.2)',
  parameter   ENUM('sistolik','diastolik','nadi','respirasi','suhu','spo2','map_invasif','cvp','etco2','fio2','peep','tidal_volume','rr_set','pressure_support','pip','plateau','laju_infus') NOT NULL,
  prioritas   TINYINT UNSIGNED NOT NULL DEFAULT 10 COMMENT 'Bila dua kode memetakan parameter sama dalam satu pesan: angka kecil diutamakan',
  keterangan  VARCHAR(150) NULL,
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  updated_by  BIGINT UNSIGNED NULL,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_peta_kode (kode_mdc),
  UNIQUE KEY uq_peta_ref (ref_id),
  CONSTRAINT chk_peta_kunci CHECK (kode_mdc IS NOT NULL OR ref_id IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Pemetaan bawaan: hanya kode yang lazim di contoh IHE PCD-01 / Rosetta Terminology Mapping (RTMMS).
-- Kode numerik yang tidak dicantumkan (NULL) dicocokkan lewat REF ID; lengkapi dari ekspor RTMMS /
-- dokumen DEC vendor gateway (menu Perangkat → Pemetaan MDC).
INSERT IGNORE INTO perangkat_peta_mdc (kode_mdc, ref_id, parameter, prioritas, keterangan) VALUES
  (147842, 'MDC_ECG_HEART_RATE',          'nadi',         1, 'Laju jantung dari EKG'),
  (149530, 'MDC_PULS_OXIM_PULS_RATE',     'nadi',         2, 'Laju nadi dari oksimetri (cadangan bila EKG tidak ada)'),
  (150456, 'MDC_PULS_OXIM_SAT_O2',        'spo2',         1, 'Saturasi O2 (SpO2)'),
  (150021, 'MDC_PRESS_BLD_NONINV_SYS',    'sistolik',     1, 'Tekanan darah non-invasif sistolik'),
  (150022, 'MDC_PRESS_BLD_NONINV_DIA',    'diastolik',    1, 'Tekanan darah non-invasif diastolik'),
  (150035, 'MDC_PRESS_BLD_ART_ABP_MEAN',  'map_invasif',  1, 'Tekanan arteri rata-rata jalur arteri (ABP)'),
  (150019, 'MDC_PRESS_BLD_ART_MEAN',      'map_invasif',  2, 'Tekanan arteri rata-rata (ART)'),
  (150087, 'MDC_PRESS_BLD_VEN_CENT_MEAN', 'cvp',          1, 'Tekanan vena sentral rata-rata'),
  (151562, 'MDC_RESP_RATE',               'respirasi',    1, 'Laju napas'),
  (150364, 'MDC_TEMP_BODY',               'suhu',         1, 'Suhu tubuh'),
  (151708, 'MDC_AWAY_CO2_ET',             'etco2',        1, 'CO2 akhir ekspirasi (EtCO2)'),
  (NULL,   'MDC_PRESS_AWAY_END_EXP_POS',  'peep',         1, 'PEEP ventilator'),
  (NULL,   'MDC_VOL_AWAY_TIDAL',          'tidal_volume', 1, 'Volume tidal'),
  (NULL,   'MDC_FLOW_FLUID_PUMP',         'laju_infus',   1, 'Laju alir pompa infus (mL/jam) — dipetakan perawat ke infus kontinu');

CREATE TABLE IF NOT EXISTS perangkat_observasi (
  id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id       BIGINT UNSIGNED NOT NULL,
  pasien_id          BIGINT UNSIGNED NOT NULL,
  unit_id            BIGINT UNSIGNED NOT NULL,
  tempat_tidur_id    BIGINT UNSIGNED NULL,
  slot_mulai         DATETIME     NOT NULL COMMENT 'Awal slot pengamatan (interval dari konfigurasi integrasi, bawaan 60 menit)',
  waktu_observasi    DATETIME     NOT NULL COMMENT 'Waktu data terakhir yang masuk ke slot ini',
  nilai              JSON         NOT NULL COMMENT '{parameter: {nilai, satuan, kode_mdc, ref_id, perangkat_id, perangkat_kode, waktu}}',
  pompa              JSON         NULL COMMENT '[{perangkat_id, perangkat_kode, laju_ml_jam, waktu}] laju pompa infus',
  perangkat_ids      JSON         NOT NULL,
  peringatan         JSON         NULL COMMENT 'Daftar peringatan (satuan tak dikenal, di luar batas, identitas)',
  identitas_cocok    TINYINT(1)   NULL COMMENT '1 = PID-3 sama dengan pasien di bed; 0 = beda (validasi diblokir); NULL = PID kosong',
  no_rm_pesan        VARCHAR(30)  NULL COMMENT 'No. RM di PID-3 (bila ada)',
  jumlah_pesan       INT UNSIGNED NOT NULL DEFAULT 1,
  hl7_pesan_id       BIGINT UNSIGNED NULL COMMENT 'Pesan HL7 terakhir (log gateway, payload tersamar)',
  status             ENUM('MENUNGGU','DISETUJUI','DITOLAK','KEDALUWARSA') NOT NULL DEFAULT 'MENUNGGU',
  nilai_final        JSON         NULL COMMENT 'Nilai yang disetujui perawat (setelah koreksi)',
  diubah_perawat     TINYINT(1)   NOT NULL DEFAULT 0,
  alasan_tolak       VARCHAR(255) NULL,
  icu_observasi_id   BIGINT UNSIGNED NULL,
  tanda_vital_id     BIGINT UNSIGNED NULL,
  divalidasi_by      BIGINT UNSIGNED NULL,
  divalidasi_at      DATETIME     NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_pobs_slot (kunjungan_id, slot_mulai),
  KEY idx_pobs_status (status, unit_id, slot_mulai),
  CONSTRAINT fk_pobs_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_pobs_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT fk_pobs_unit      FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_pobs_bed       FOREIGN KEY (tempat_tidur_id) REFERENCES tempat_tidur(id),
  CONSTRAINT fk_pobs_icu       FOREIGN KEY (icu_observasi_id) REFERENCES icu_observasi(id),
  CONSTRAINT fk_pobs_ttv       FOREIGN KEY (tanda_vital_id) REFERENCES tanda_vital(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nurse_call_titik (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kode             VARCHAR(64)  NOT NULL COMMENT 'Kode titik panggil dari sistem nurse call (mis. RIMEL-301-A)',
  kode_hl7         VARCHAR(120) NULL COMMENT 'Lokasi HL7 PV1-3 "unit^kamar^bed" untuk event ORU^R40 (opsional)',
  nama             VARCHAR(120) NOT NULL,
  jenis_titik      ENUM('BED','TOILET','KAMAR') NOT NULL DEFAULT 'BED',
  unit_id          BIGINT UNSIGNED NOT NULL,
  kamar_id         BIGINT UNSIGNED NULL,
  tempat_tidur_id  BIGINT UNSIGNED NULL,
  aktif            TINYINT(1)   NOT NULL DEFAULT 1,
  terakhir_event_at DATETIME    NULL,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_nct_kode (kode),
  UNIQUE KEY uq_nct_hl7 (kode_hl7),
  KEY idx_nct_bed (tempat_tidur_id),
  KEY idx_nct_unit (unit_id),
  CONSTRAINT fk_nct_unit  FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_nct_kamar FOREIGN KEY (kamar_id) REFERENCES kamar(id),
  CONSTRAINT fk_nct_bed   FOREIGN KEY (tempat_tidur_id) REFERENCES tempat_tidur(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nurse_call_panggilan (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  titik_id         BIGINT UNSIGNED NOT NULL,
  unit_id          BIGINT UNSIGNED NOT NULL,
  kamar_id         BIGINT UNSIGNED NULL,
  tempat_tidur_id  BIGINT UNSIGNED NULL,
  kunjungan_id     BIGINT UNSIGNED NULL COMMENT 'Pasien yang menempati bed saat panggilan',
  jenis            ENUM('PANGGIL','DARURAT','TOILET') NOT NULL,
  status           ENUM('AKTIF','DITANGGAPI','HADIR','SELESAI','BATAL','KEDALUWARSA') NOT NULL DEFAULT 'AKTIF',
  sumber           ENUM('HTTP','MQTT','HL7','MANUAL') NOT NULL,
  dipanggil_at     DATETIME     NOT NULL,
  ditanggapi_at    DATETIME     NULL COMMENT 'Diakui di SIMRS (petugas menuju)',
  hadir_at         DATETIME     NULL COMMENT 'Petugas tiba di titik panggil (tombol hadir/presence atau SIMRS)',
  selesai_at       DATETIME     NULL,
  respon_detik     INT UNSIGNED NULL COMMENT 'dipanggil → hadir',
  durasi_detik     INT UNSIGNED NULL COMMENT 'dipanggil → selesai',
  ditutup_oleh     ENUM('PERANGKAT','PETUGAS','SISTEM') NULL,
  petugas_eksternal VARCHAR(80) NULL COMMENT 'ID/nama petugas dari sistem nurse call (badge)',
  ditanggapi_by    BIGINT UNSIGNED NULL,
  hadir_by         BIGINT UNSIGNED NULL,
  selesai_by       BIGINT UNSIGNED NULL,
  catatan          VARCHAR(255) NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  -- Satu panggilan terbuka per titik (terbuka = AKTIF/DITANGGAPI/HADIR).
  titik_terbuka    BIGINT UNSIGNED AS (IF(status IN ('AKTIF','DITANGGAPI','HADIR'), titik_id, NULL)) STORED,
  UNIQUE KEY uq_ncp_terbuka (titik_terbuka),
  KEY idx_ncp_unit_waktu (unit_id, dipanggil_at),
  KEY idx_ncp_status (status, dipanggil_at),
  KEY idx_ncp_bed (tempat_tidur_id, status),
  CONSTRAINT fk_ncp_titik FOREIGN KEY (titik_id) REFERENCES nurse_call_titik(id),
  CONSTRAINT fk_ncp_unit  FOREIGN KEY (unit_id) REFERENCES unit(id),
  CONSTRAINT fk_ncp_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS nurse_call_event (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  sumber         ENUM('HTTP','MQTT','HL7','MANUAL') NOT NULL,
  id_eksternal   VARCHAR(80)  NULL COMMENT 'ID event dari sistem nurse call (idempotensi)',
  titik_kode     VARCHAR(120) NOT NULL,
  jenis_event    VARCHAR(20)  NOT NULL,
  waktu_event    DATETIME     NOT NULL,
  panggilan_id   BIGINT UNSIGNED NULL,
  hasil          ENUM('DIPROSES','DIABAIKAN','GALAT') NOT NULL,
  pesan          VARCHAR(255) NULL,
  remote         VARCHAR(64)  NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_nce_eksternal (sumber, id_eksternal),
  KEY idx_nce_waktu (created_at),
  KEY idx_nce_panggilan (panggilan_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- Izin (config/permissions/perangkat.js) untuk peran bawaan — database yang sudah berjalan.
-- Database baru: database/seeds/izin-peran/perangkat.js. Peran "*" dilewati; idempoten.
-- -----------------------------------------------------------------------------
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'perangkat.lihat') WHERE kode IN ('PERAWAT', 'DOKTER', 'KEPALA_UNIT', 'ADMIN') AND NOT JSON_CONTAINS(izin, '"perangkat.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'perangkat.validasi') WHERE kode IN ('PERAWAT', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"perangkat.validasi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'perangkat.kelola') WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"perangkat.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'nurse_call.lihat') WHERE kode IN ('PERAWAT', 'DOKTER', 'KEPALA_UNIT', 'ADMIN', 'MANAJEMEN', 'KOMITE_MUTU') AND NOT JSON_CONTAINS(izin, '"nurse_call.lihat"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'nurse_call.tanggapi') WHERE kode IN ('PERAWAT', 'KEPALA_UNIT') AND NOT JSON_CONTAINS(izin, '"nurse_call.tanggapi"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'nurse_call.laporan') WHERE kode IN ('KEPALA_UNIT', 'ADMIN', 'MANAJEMEN', 'KOMITE_MUTU') AND NOT JSON_CONTAINS(izin, '"nurse_call.laporan"') AND NOT JSON_CONTAINS(izin, '"*"');
UPDATE peran SET izin = JSON_ARRAY_APPEND(izin, '$', 'nurse_call.kelola') WHERE kode IN ('ADMIN') AND NOT JSON_CONTAINS(izin, '"nurse_call.kelola"') AND NOT JSON_CONTAINS(izin, '"*"');
