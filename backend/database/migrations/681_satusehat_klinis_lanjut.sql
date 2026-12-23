-- =============================================================================
--  681 — SATUSEHAT fase KLINIS_LANJUT: langkah Playbook Rawat Inap v6.0 yang belum dikirim (N2-09).
--
--  Dasar: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rawat-inap-new/ (dibaca 2026-11-17)
--    §3 FamilyMemberHistory (condition.code SNOMED < 416471007 |Family history of clinical finding|)
--    §7 Goal (description SNOMED < 404684003 |Clinical finding|)
--    §14 RiskAssessment (code SNOMED < 225338004 |Risk assessment|, prediction.outcome < 64572001 |Disease|,
--        qualitativeRisk http://terminology.hl7.org/CodeSystem/risk-probability)
--  Semua kode seed diverifikasi aktif & berada di bawah ECL di atas lewat https://tx.fhir.org
--  (SNOMED CT International 2026-07-01, $lookup + $subsumes) pada 2026-11-17.
--  Sumber data lain fase ini (eMAR, rekonsiliasi obat, asesmen, rencana pulang, MPP) sudah ada.
-- =============================================================================
SET NAMES utf8mb4;

ALTER TABLE satusehat_antrian
  MODIFY COLUMN resource ENUM('ENCOUNTER','INTI','LAB','RADIOLOGI','OBAT','KLINIS','KLINIS_LANJUT','TINDAK_LANJUT','ALERGI','RESUME') NOT NULL;

ALTER TABLE kunjungan_terkode
  MODIFY COLUMN jenis ENUM('KELUHAN_UTAMA','KELUHAN_PENYERTA','PROGNOSIS','KONDISI_PULANG','EDUKASI',
                           'RIWAYAT_KELUARGA','TUJUAN_PERAWATAN','PENILAIAN_RISIKO') NOT NULL,
  ADD COLUMN luaran_kode    VARCHAR(30)  NULL COMMENT 'PENILAIAN_RISIKO: prediction.outcome SNOMED (< 64572001 Disease)' AFTER teks,
  ADD COLUMN luaran_display VARCHAR(255) NULL AFTER luaran_kode,
  ADD COLUMN kualitatif     ENUM('negligible','low','moderate','high','certain') NULL COMMENT 'PENILAIAN_RISIKO: qualitativeRisk (risk-probability)' AFTER luaran_display;

-- ---- Subset terminologi baru ---------------------------------------------------------------
-- RIWAYAT_KELUARGA — SNOMED < 416471007 (display = preferred term SNOMED CT INT 2026-07-01).
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, sinonim, urutan, sumber) VALUES
 ('RIWAYAT_KELUARGA','SNOMED','160357008','FH: Hypertension','Riwayat keluarga hipertensi','darah tinggi',1,'SNOMED CT INT'),
 ('RIWAYAT_KELUARGA','SNOMED','160303001','Family history of diabetes mellitus','Riwayat keluarga diabetes melitus','kencing manis, dm, gula',2,'SNOMED CT INT'),
 ('RIWAYAT_KELUARGA','SNOMED','266894000','FH: Cardiovascular disease','Riwayat keluarga penyakit jantung & pembuluh darah','jantung',3,'SNOMED CT INT'),
 ('RIWAYAT_KELUARGA','SNOMED','297242006','Family history of ischemic heart disease','Riwayat keluarga penyakit jantung koroner','pjk, serangan jantung',4,'SNOMED CT INT'),
 ('RIWAYAT_KELUARGA','SNOMED','275104002','Family history of stroke','Riwayat keluarga stroke','strok',5,'SNOMED CT INT'),
 ('RIWAYAT_KELUARGA','SNOMED','160377001','Family history of asthma','Riwayat keluarga asma','sesak, mengi',6,'SNOMED CT INT'),
 ('RIWAYAT_KELUARGA','SNOMED','160280002','FH: Tuberculosis','Riwayat keluarga tuberkulosis','tbc, tb paru',7,'SNOMED CT INT'),
 ('RIWAYAT_KELUARGA','SNOMED','289916006','Family history of kidney disease','Riwayat keluarga penyakit ginjal','ginjal',8,'SNOMED CT INT'),
 ('RIWAYAT_KELUARGA','SNOMED','275937001','Family history of malignant neoplasm','Riwayat keluarga kanker','keganasan, tumor ganas',9,'SNOMED CT INT'),
 ('RIWAYAT_KELUARGA','SNOMED','429740004','Family history of breast cancer','Riwayat keluarga kanker payudara','ca mammae',10,'SNOMED CT INT'),
 ('RIWAYAT_KELUARGA','SNOMED','160341008','FH: Epilepsy','Riwayat keluarga epilepsi','ayan, kejang',11,'SNOMED CT INT');

-- TUJUAN — tujuan perawatan (Goal.description), SNOMED < 404684003.
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, sinonim, urutan, sumber) VALUES
 ('TUJUAN','SNOMED','1156446004','Demonstrates adequate pain control','Nyeri terkontrol','nyeri berkurang',1,'SNOMED CT INT'),
 ('TUJUAN','SNOMED','2004005','Blood pressure within reference range','Tekanan darah dalam batas normal','tensi normal',2,'SNOMED CT INT'),
 ('TUJUAN','SNOMED','166921001','Blood glucose within reference range','Gula darah dalam batas normal','gds normal',3,'SNOMED CT INT'),
 ('TUJUAN','SNOMED','22803001','Normal respiratory function','Fungsi pernapasan normal','sesak berkurang, napas normal',4,'SNOMED CT INT'),
 ('TUJUAN','SNOMED','298006005','Wound healed','Luka sembuh','penyembuhan luka',5,'SNOMED CT INT'),
 ('TUJUAN','SNOMED','165245003','Independent walking','Mampu berjalan mandiri','mobilisasi mandiri',6,'SNOMED CT INT');

-- RISIKO — jenis penilaian risiko (RiskAssessment.code), SNOMED < 225338004.
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, sinonim, urutan, sumber) VALUES
 ('RISIKO','SNOMED','414191008','Fall risk assessment','Penilaian risiko jatuh','morse, humpty dumpty, jatuh',1,'SNOMED CT INT'),
 ('RISIKO','SNOMED','225392000','Assessment of risk of pressure injury','Penilaian risiko luka tekan','braden, dekubitus',2,'SNOMED CT INT'),
 ('RISIKO','SNOMED','443749004','Assessment of risk of venous thromboembolism','Penilaian risiko tromboemboli vena','vte, dvt, padua, caprini',3,'SNOMED CT INT'),
 ('RISIKO','SNOMED','441829007','Assessment for risk of cardiovascular disease','Penilaian risiko penyakit kardiovaskular','skor framingham, jantung',4,'SNOMED CT INT'),
 ('RISIKO','SNOMED','772788006','Assessment of risk of type 2 diabetes mellitus','Penilaian risiko diabetes melitus tipe 2','findrisc',5,'SNOMED CT INT'),
 ('RISIKO','SNOMED','394683006','Diabetic foot risk assessment','Penilaian risiko kaki diabetik','kaki diabetes',6,'SNOMED CT INT'),
 ('RISIKO','SNOMED','225337009','Suicide risk assessment','Penilaian risiko bunuh diri','bunuh diri',7,'SNOMED CT INT');

-- RISIKO_LUARAN — penyakit yang diprediksi (RiskAssessment.prediction.outcome), SNOMED < 64572001.
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, sinonim, urutan, sumber) VALUES
 ('RISIKO_LUARAN','SNOMED','1163215007','Pressure injury','Luka tekan (dekubitus)','dekubitus',1,'SNOMED CT INT'),
 ('RISIKO_LUARAN','SNOMED','429098002','Thromboembolism of vein','Tromboemboli vena','vte, dvt',2,'SNOMED CT INT'),
 ('RISIKO_LUARAN','SNOMED','49601007','Disorder of cardiovascular system','Penyakit kardiovaskular','jantung',3,'SNOMED CT INT'),
 ('RISIKO_LUARAN','SNOMED','22298006','Myocardial infarction','Infark miokard','serangan jantung',4,'SNOMED CT INT'),
 ('RISIKO_LUARAN','SNOMED','230690007','Cerebrovascular accident','Stroke','strok',5,'SNOMED CT INT'),
 ('RISIKO_LUARAN','SNOMED','44054006','Type 2 diabetes mellitus','Diabetes melitus tipe 2','dm tipe 2',6,'SNOMED CT INT');
