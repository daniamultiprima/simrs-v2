-- =============================================================================
--  230 — SATUSEHAT: master TERMINOLOGI (subset SNOMED CT / LOINC / Kemkes) &
--  data klinis TERKODE per kunjungan (keluhan utama, prognosis, kondisi pulang,
--  edukasi) + fase antrean KLINIS & TINDAK_LANJUT.
--
--  Dasar (Playbook SATUSEHAT, dicek 2026-11):
--   - RJ  https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rme-rawat-jalan/
--         §3 Anamnesis (Condition chief-complaint, SNOMED < 404684003), §8–9 CarePlan,
--         §17 Pengkajian Resep (QuestionnaireResponse Q0007), §20 Diet (NutritionOrder),
--         §21 Edukasi (Procedure 409073007 + KPTL 10913), §23 Prognosis (ClinicalImpression
--         20481000), §24 Rencana Tindak Lanjut (ServiceRequest 3457005; SPRI),
--         §26 Kondisi saat meninggalkan RS (Condition problem-list-item).
--   - IGD https://satusehat.kemkes.go.id/platform/docs/id/interoperability/igd/
--         Triase CTAS (Observation LOINC 75910-0, jawaban LA6112-2…LA10137-0, DOA SNOMED
--         63238001), sarana transportasi (LOINC 74286-6).
--  Seluruh kode di bawah diverifikasi aktif lewat server terminologi HL7
--  (https://tx.fhir.org, SNOMED CT International 2025-02-01 & LOINC).
--  Lisensi: Indonesia anggota SNOMED International (2022) — fasyankes di Indonesia
--  memakai SNOMED CT tanpa biaya lisensi tambahan; LOINC bebas dipakai (lisensi LOINC).
-- =============================================================================

CREATE TABLE IF NOT EXISTS terminologi (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  subset      VARCHAR(30)  NOT NULL COMMENT 'KELUHAN | PROGNOSIS | KONDISI_PULANG | EDUKASI | TINDAK_LANJUT | DIET | TRIASE | TRANSPORTASI',
  sistem      ENUM('SNOMED','LOINC','KEMKES','KPTL') NOT NULL DEFAULT 'SNOMED',
  kode        VARCHAR(30)  NOT NULL,
  display     VARCHAR(255) NOT NULL COMMENT 'Display resmi (Inggris) — dikirim ke SATUSEHAT',
  nama        VARCHAR(255) NOT NULL COMMENT 'Label Bahasa Indonesia untuk klinisi',
  sinonim     VARCHAR(500) NULL COMMENT 'Kata kunci pencarian tambahan (istilah awam/daerah)',
  kode_lokal  VARCHAR(40)  NOT NULL DEFAULT '' COMMENT 'Pemetaan ke kode lokal, mis. kode referensi DIET',
  urutan      INT          NOT NULL DEFAULT 0,
  aktif       TINYINT(1)   NOT NULL DEFAULT 1,
  sumber      VARCHAR(80)  NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_terminologi (subset, sistem, kode, kode_lokal),
  KEY idx_terminologi_cari (subset, aktif, urutan)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Data klinis berkode per kunjungan (satu baris = satu resource SATUSEHAT).
CREATE TABLE IF NOT EXISTS kunjungan_terkode (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id  BIGINT UNSIGNED NOT NULL,
  jenis         ENUM('KELUHAN_UTAMA','KELUHAN_PENYERTA','PROGNOSIS','KONDISI_PULANG','EDUKASI') NOT NULL,
  sistem        ENUM('SNOMED','LOINC','KEMKES','KPTL') NOT NULL DEFAULT 'SNOMED',
  kode          VARCHAR(30)  NOT NULL,
  display       VARCHAR(255) NOT NULL,
  teks          VARCHAR(1000) NULL COMMENT 'Uraian bebas: keluhan dengan kata-kata pasien, materi edukasi, ringkasan prognosis',
  waktu         DATETIME     NOT NULL,
  nakes_id      BIGINT UNSIGNED NULL,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at    DATETIME     NULL,
  KEY idx_kterkode_kunjungan (kunjungan_id, jenis),
  CONSTRAINT fk_kterkode_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_kterkode_nakes     FOREIGN KEY (nakes_id)     REFERENCES nakes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Fase antrean baru: KLINIS (Condition keluhan/kondisi pulang, Observation triase,
-- ClinicalImpression, CarePlan, Procedure edukasi, QuestionnaireResponse, NutritionOrder)
-- & TINDAK_LANJUT (ServiceRequest rawat inap / SPRI / kontrol / rujukan).
ALTER TABLE satusehat_antrian
  MODIFY COLUMN resource ENUM('ENCOUNTER','INTI','LAB','RADIOLOGI','OBAT','KLINIS','TINDAK_LANJUT','ALERGI','RESUME') NOT NULL;

-- ---- Seed subset terminologi -------------------------------------------------
-- KELUHAN — temuan klinis (SNOMED < 404684003 |Clinical finding|) yang sering dipakai.
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, sinonim, urutan, sumber) VALUES
 ('KELUHAN','SNOMED','386661006','Fever','Demam','panas, meriang, febris',1,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','49727002','Cough','Batuk','batuk-batuk',2,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','11833005','Dry cough','Batuk kering',NULL,3,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','28743005','Productive cough','Batuk berdahak','dahak',4,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','267036007','Dyspnea','Sesak napas','sesak, dispnea, napas pendek',5,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','230145002','Difficulty breathing','Sulit bernapas',NULL,6,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','56018004','Wheezing','Mengi','napas berbunyi, wheezing',7,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','66857006','Hemoptysis','Batuk darah','hemoptisis',8,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','162397003','Pain in throat','Nyeri tenggorokan','sakit menelan, radang tenggorokan',9,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','64531003','Nasal discharge','Pilek','ingus, beringus, rinore',10,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','68235000','Nasal congestion','Hidung tersumbat','buntu',11,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','44169009','Loss of sense of smell','Hilang penciuman','anosmia',12,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','25064002','Headache','Sakit kepala','pusing kepala, nyeri kepala, sefalgia',13,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','404640003','Dizziness','Pusing','pening, vertigo, kliyengan',14,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','29857009','Chest pain','Nyeri dada','dada sakit, angina',15,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','80313002','Palpitations','Berdebar-debar','jantung berdebar, palpitasi',16,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','21522001','Abdominal pain','Nyeri perut','sakit perut',17,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','79922009','Epigastric pain','Nyeri ulu hati','maag, epigastrium',18,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','271681002','Stomach ache','Sakit lambung',NULL,19,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','116289008','Abdominal bloating','Perut kembung','begah',20,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','422587007','Nausea','Mual','eneg',21,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','422400008','Vomiting','Muntah',NULL,22,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','16932000','Nausea and vomiting','Mual dan muntah',NULL,23,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','62315008','Diarrhea','Diare','mencret, BAB cair',24,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','14760008','Constipation','Sembelit','susah BAB, konstipasi',25,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','8765009','Hematemesis','Muntah darah','hematemesis',26,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','2901004','Melena','BAB hitam','melena',27,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','131148009','Bleeding','Perdarahan','berdarah',28,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','18165001','Jaundice','Kuning','ikterik, sakit kuning',29,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','79890006','Loss of appetite','Nafsu makan menurun','tidak mau makan, anoreksia',30,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','448765001','Unintentional weight loss','Berat badan turun','kurus',31,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','84229001','Fatigue','Lemas','lelah, capek, lemah',32,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','271795006','Malaise and fatigue','Badan tidak enak & lemas','malaise',33,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','43724002','Chill','Menggigil',NULL,34,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','267038008','Edema','Bengkak (edema)','sembab',35,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','442672001','Swelling','Benjolan / pembengkakan','bengkak',36,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','271807003','Eruption','Ruam kulit','bintik merah, erupsi, ruam',37,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','418290006','Itching','Gatal','pruritus',38,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','126485001','Urticaria','Biduran','kaligata, urtikaria',39,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','161891005','Backache','Nyeri punggung','sakit pinggang, low back pain',40,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','57676002','Pain of joint','Nyeri sendi','linu, artralgia',41,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','68962001','Muscle pain','Nyeri otot','pegal, mialgia',42,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','22253000','Pain','Nyeri','sakit',43,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','44077006','Numbness','Kesemutan / baal','kebas, mati rasa',44,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','26544005','Muscle weakness','Kelemahan anggota gerak','lumpuh, lemah sebelah',45,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','91175000','Seizure','Kejang','step, konvulsi',46,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','271594007','Syncope','Pingsan','sinkop, tidak sadar sebentar',47,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','3006004','Disturbance of consciousness','Penurunan kesadaran',NULL,48,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','271782001','Drowsy','Mengantuk / lemah respons','somnolen',49,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','49650001','Dysuria','Nyeri saat berkemih','anyang-anyangan, disuria',50,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','162116003','Increased frequency of urination','Sering berkemih','sering kencing',51,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','34436003','Blood in urine','Kencing berdarah','hematuria',52,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','289530006','Vaginal bleeding','Perdarahan jalan lahir','perdarahan vagina, flek',53,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','271939006','Vaginal discharge','Keputihan','fluor albus',54,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','77386006','Pregnancy','Hamil (periksa kehamilan)','ANC, kehamilan',55,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','41652007','Pain in eye','Nyeri mata','sakit mata',56,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','703630003','Red eye','Mata merah',NULL,57,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','246636008','Hazy vision','Penglihatan kabur','pandangan buram, mata kabur',58,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','301354004','Pain of ear','Nyeri telinga','sakit telinga, otalgia',59,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','27355003','Toothache','Sakit gigi',NULL,60,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','193462001','Insomnia','Sulit tidur','insomnia',61,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','48694002','Anxiety','Cemas','gelisah, ansietas',62,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','366979004','Depressed mood','Suasana hati murung','sedih, depresi',63,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','125605004','Fracture of bone','Patah tulang','fraktur',64,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','125643001','Open wound','Luka terbuka','luka robek, vulnus',65,'SNOMED CT INT'),
 ('KELUHAN','SNOMED','125666000','Burn','Luka bakar','combustio',66,'SNOMED CT INT');

-- PROGNOSIS — ClinicalImpression.prognosisCodeableConcept (Playbook RJ §23).
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, sinonim, urutan, sumber) VALUES
 ('PROGNOSIS','SNOMED','170968001','Prognosis good','Baik (bonam)','ad bonam',1,'Playbook RJ §23'),
 ('PROGNOSIS','SNOMED','65872000','Fair prognosis','Cukup (dubia ad bonam)','dubia ad bonam',2,'Playbook RJ §23'),
 ('PROGNOSIS','SNOMED','67334001','Guarded prognosis','Meragukan (dubia ad malam)','dubia ad malam',3,'Playbook RJ §23'),
 ('PROGNOSIS','SNOMED','170969009','Prognosis bad','Buruk (malam)','ad malam',4,'Playbook RJ §23');

-- KONDISI_PULANG — Condition problem-list-item (Playbook RJ §26 / IGD).
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, sinonim, urutan, sumber) VALUES
 ('KONDISI_PULANG','SNOMED','359746009','Patient''s condition stable','Stabil',NULL,1,'Playbook RJ §26'),
 ('KONDISI_PULANG','SNOMED','268910001','Patient''s condition improved','Membaik / perbaikan','sembuh',2,'Playbook RJ §26'),
 ('KONDISI_PULANG','SNOMED','162668006','Patient''s condition unstable','Tidak stabil',NULL,3,'Playbook RJ §26');

-- EDUKASI — Procedure.code (bersama KPTL 10913), kategori 409073007 Education (Playbook RJ §21).
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, sinonim, urutan, sumber) VALUES
 ('EDUKASI','SNOMED','84635008','Disease process or condition education','Edukasi penyakit / kondisi','diagnosis, perjalanan penyakit',1,'Playbook RJ §21'),
 ('EDUKASI','SNOMED','967006','Medication education','Edukasi obat','cara minum obat',2,'Playbook RJ §21'),
 ('EDUKASI','SNOMED','61310001','Nutrition education','Edukasi gizi / diet','makanan',3,'Playbook RJ §21'),
 ('EDUKASI','SNOMED','712651001','Education about pain','Edukasi manajemen nyeri',NULL,4,'Playbook RJ §21'),
 ('EDUKASI','SNOMED','410082002','Rehabilitation therapy education','Edukasi rehabilitasi','fisioterapi, latihan',5,'Playbook RJ §21'),
 ('EDUKASI','SNOMED','698608004','Hand washing education','Edukasi cuci tangan','PPI, kebersihan tangan',6,'Playbook RJ §21'),
 ('EDUKASI','SNOMED','362978005','Medical equipment or device education','Edukasi penggunaan alat kesehatan','alat bantu',7,'Playbook RJ §21');

-- TINDAK_LANJUT — ServiceRequest.code (kategori 3457005 Patient referral, Playbook RJ §24).
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, urutan, sumber) VALUES
 ('TINDAK_LANJUT','SNOMED','737481003','Inpatient care management','Rawat inap',1,'Playbook RJ §24'),
 ('TINDAK_LANJUT','SNOMED','185389009','Follow-up visit','Kontrol ulang',2,'Playbook RJ §24'),
 ('TINDAK_LANJUT','SNOMED','11429006','Consultation','Konsultasi',3,'Playbook RJ §24'),
 ('TINDAK_LANJUT','SNOMED','737492002','Outpatient care management','Rujukan eksternal (rawat jalan)',4,'Playbook RJ §24'),
 ('TINDAK_LANJUT','KEMKES','spri','Surat Perintah Rawat Inap','SPRI',5,'Playbook RJ §24');

-- TRIASE — jawaban CTAS (Observation LOINC 75910-0, Playbook IGD) + DOA.
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, kode_lokal, urutan, sumber) VALUES
 ('TRIASE','LOINC','LA6112-2','1','Level 1 — Resusitasi','1',1,'Playbook IGD'),
 ('TRIASE','LOINC','LA6113-0','2 or more','Level 2 — Emergensi','2',2,'Playbook IGD'),
 ('TRIASE','LOINC','LA6114-8','3','Level 3 — Urgen','3',3,'Playbook IGD'),
 ('TRIASE','LOINC','LA6115-5','4','Level 4 — Kurang urgen','4',4,'Playbook IGD'),
 ('TRIASE','LOINC','LA10137-0','5','Level 5 — Tidak urgen','5',5,'Playbook IGD'),
 ('TRIASE','SNOMED','63238001','Dead on arrival at hospital','Meninggal saat tiba (DOA)','DOA',6,'Playbook IGD');

-- TRANSPORTASI — sarana kedatangan IGD (Observation LOINC 74286-6, Playbook IGD).
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, kode_lokal, urutan, sumber) VALUES
 ('TRANSPORTASI','LOINC','LA9315-8','Ground ambulance','Ambulans','AMBULANS',1,'Playbook IGD'),
 ('TRANSPORTASI','SNOMED','71783008','Automobile','Mobil','MOBIL',2,'Playbook IGD'),
 ('TRANSPORTASI','SNOMED','90748009','Motorcycle','Sepeda motor','MOTOR',3,'Playbook IGD'),
 ('TRANSPORTASI','LOINC','LA46-8','Other','Lainnya (jalan kaki, angkutan umum, dll.)','LAINNYA',4,'Playbook IGD');

-- DIET — NutritionOrder.oralDiet.type (SNOMED < 182922004 |Dietary regime|, Playbook RJ §20).
-- kode_lokal = kode referensi DIET bawaan; satu diet lokal boleh dipetakan ke >1 kode.
INSERT IGNORE INTO terminologi (subset, sistem, kode, display, nama, kode_lokal, urutan, sumber) VALUES
 ('DIET','SNOMED','435771000124106','General healthful diet','Diet biasa','BIASA',1,'SNOMED CT INT'),
 ('DIET','SNOMED','1148499005','Decreased simple carbohydrate diet','Diet DM (rendah gula sederhana)','DM',2,'SNOMED CT INT'),
 ('DIET','SNOMED','437421000124105','Decreased sodium diet','Diet rendah garam','RG',3,'SNOMED CT INT'),
 ('DIET','SNOMED','1055201009','Decreased protein and/or protein derivative diet','Diet rendah protein','RP',4,'SNOMED CT INT'),
 ('DIET','SNOMED','436721000124103','Increased energy diet','Diet tinggi kalori','TKTP',5,'SNOMED CT INT'),
 ('DIET','SNOMED','1055200005','Increased protein and/or protein derivative diet','Diet tinggi protein','TKTP',6,'SNOMED CT INT'),
 ('DIET','SNOMED','1055207008','Decreased fat and oil diet','Diet rendah lemak','RL',7,'SNOMED CT INT'),
 ('DIET','SNOMED','437421000124105','Decreased sodium diet','Diet jantung — rendah garam','JANTUNG',8,'SNOMED CT INT'),
 ('DIET','SNOMED','436711000124106','Decreased cholesterol diet','Diet jantung — rendah kolesterol','JANTUNG',9,'SNOMED CT INT'),
 ('DIET','SNOMED','1055201009','Decreased protein and/or protein derivative diet','Diet ginjal — rendah protein','GINJAL',10,'SNOMED CT INT'),
 ('DIET','SNOMED','437401000124100','Decreased potassium diet','Diet ginjal — rendah kalium','GINJAL',11,'SNOMED CT INT'),
 ('DIET','SNOMED','435731000124108','Liquid diet','Diet cair / formula','CAIR',12,'SNOMED CT INT'),
 ('DIET','SNOMED','435741000124103','Clear liquid diet','Diet cair jernih','',13,'SNOMED CT INT'),
 ('DIET','SNOMED','435751000124101','Full liquid diet','Diet cair penuh','',14,'SNOMED CT INT'),
 ('DIET','SNOMED','1156444001','Decreased plant fiber diet','Diet rendah serat','',15,'SNOMED CT INT'),
 ('DIET','SNOMED','1156443007','Increased plant fiber diet','Diet tinggi serat','',16,'SNOMED CT INT'),
 ('DIET','SNOMED','439061000124104','Fluid restricted diet','Diet restriksi cairan','',17,'SNOMED CT INT'),
 ('DIET','SNOMED','1255829004','International Dysphagia Diet Standardisation Initiative Framework - Soft and Bite Sized Level 6 food','Makanan lunak (IDDSI 6)','',18,'SNOMED CT INT'),
 ('DIET','SNOMED','1255825005','International Dysphagia Diet Standardisation Initiative Framework - Pureed Level 4 food','Makanan saring (IDDSI 4)','',19,'SNOMED CT INT');
