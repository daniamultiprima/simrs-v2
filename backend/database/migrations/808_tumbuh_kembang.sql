-- =============================================================================
-- 808 — TUMBUH KEMBANG ANAK: antropometri WHO (z-skor otomatis) & skrining perkembangan SDIDTK
--   Permenkes 2/2020 Standar Antropometri Anak (WHO 2006 0–60 bln, WHO 2007 5–18 th)
--   Permenkes 66/2014 Pemantauan Pertumbuhan, Perkembangan, dan Gangguan Tumbuh Kembang Anak (KPSP, TDD, TDL, KMME, CHAT, GPPH)
-- Modul backend: src/modules/tumbuh-kembang. Idempoten (CREATE TABLE IF NOT EXISTS, INSERT IGNORE).
-- =============================================================================

CREATE TABLE IF NOT EXISTS tk_pengukuran (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  pasien_id         BIGINT UNSIGNED NOT NULL,
  kunjungan_id      BIGINT UNSIGNED NULL,
  tanggal           DATE NOT NULL,
  umur_hari         SMALLINT UNSIGNED NOT NULL COMMENT 'Umur (hari) pada tanggal ukur, dari tanggal lahir pasien',
  jenis_kelamin     CHAR(1) NOT NULL COMMENT 'Salinan jenis kelamin pasien saat dihitung (L/P)',
  standar           ENUM('WHO2006','WHO2007') NULL COMMENT 'WHO 2006 (< 60 bln) / WHO Reference 2007 (60–228 bln)',
  bb_kg             DECIMAL(5,2) NULL,
  pb_tb_cm          DECIMAL(5,1) NULL COMMENT 'Hasil ukur apa adanya',
  cara_ukur         ENUM('TERLENTANG','BERDIRI') NULL COMMENT 'PB terlentang / TB berdiri',
  pb_tb_koreksi_cm  DECIMAL(5,2) NULL COMMENT 'Setelah koreksi ±0,7 cm (Permenkes 2/2020) — dipakai menghitung z-skor',
  lk_cm             DECIMAL(4,1) NULL COMMENT 'Lingkar kepala',
  lila_cm           DECIMAL(4,1) NULL COMMENT 'Lingkar lengan atas',
  edema             TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Edema bilateral (z-skor berbasis berat tidak dihitung)',
  imt               DECIMAL(5,2) NULL,
  z_bb_u            DECIMAL(5,2) NULL,
  z_tb_u            DECIMAL(5,2) NULL,
  z_bb_tb           DECIMAL(5,2) NULL COMMENT 'BB/PB (< 24 bln) atau BB/TB',
  z_imt_u           DECIMAL(5,2) NULL,
  z_lk_u            DECIMAL(5,2) NULL,
  z_lila_u          DECIMAL(5,2) NULL,
  kat_bb_u          VARCHAR(30) NULL,
  kat_tb_u          VARCHAR(30) NULL,
  kat_bb_tb         VARCHAR(30) NULL,
  kat_imt_u         VARCHAR(30) NULL,
  kat_lk_u          VARCHAR(30) NULL,
  flag_z            VARCHAR(60) NULL COMMENT 'Indikator dengan z-skor di luar rentang wajar WHO (dipisah koma)',
  stunting          TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'TB/U < -2 SD',
  wasting           TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'BB/PB-TB < -2 SD (balita) / IMT/U < -2 SD (5–18 th)',
  underweight       TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'BB/U < -2 SD (balita)',
  gizi_buruk        TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'BB/PB-TB < -3 SD / LiLA < 11,5 cm (6–59 bln) / edema; IMT/U < -3 SD (5–18 th)',
  gizi_lebih        TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Gizi lebih/obesitas',
  catatan           VARCHAR(500) NULL,
  petugas_id        BIGINT UNSIGNED NULL COMMENT 'Nakes yang mengukur',
  dicatat_oleh      BIGINT UNSIGNED NOT NULL,
  created_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at        DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_tk_ukur_pasien (pasien_id, tanggal),
  KEY idx_tk_ukur_tanggal (tanggal),
  KEY idx_tk_ukur_kunjungan (kunjungan_id),
  CONSTRAINT fk_tk_ukur_pasien FOREIGN KEY (pasien_id) REFERENCES pasien (id),
  CONSTRAINT fk_tk_ukur_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan (id),
  CONSTRAINT chk_tk_ukur_isi CHECK (bb_kg IS NOT NULL OR pb_tb_cm IS NOT NULL OR lk_cm IS NOT NULL OR lila_cm IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Pengukuran antropometri anak + z-skor WHO (Permenkes 2/2020)';

CREATE TABLE IF NOT EXISTS tk_skrining (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  pasien_id      BIGINT UNSIGNED NOT NULL,
  kunjungan_id   BIGINT UNSIGNED NULL,
  tanggal        DATE NOT NULL,
  jenis          ENUM('KPSP','TDD','TDL','KMME','CHAT','GPPH') NOT NULL,
  umur_bulan     SMALLINT UNSIGNED NOT NULL COMMENT 'Umur bulan pada tanggal skrining (KPSP: dibulatkan, sisa >= 16 hari → +1)',
  kelompok       VARCHAR(10) NOT NULL DEFAULT '-' COMMENT 'Kelompok instrumen: KPSP umur jadwal (3..72), TDD 0-6/6-9/…/36+, lainnya -',
  jawaban        JSON NOT NULL,
  skor           SMALLINT NULL COMMENT 'KPSP jumlah Ya · TDD jumlah Tidak · KMME jumlah Ya · CHAT jumlah Tidak · GPPH total · TDL baris terkecil',
  hasil          VARCHAR(30) NOT NULL,
  rincian        JSON NULL,
  rujuk          TINYINT(1) NOT NULL DEFAULT 0,
  tindak_lanjut  VARCHAR(500) NULL,
  catatan        VARCHAR(500) NULL,
  petugas_id     BIGINT UNSIGNED NULL,
  dicatat_oleh   BIGINT UNSIGNED NOT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  deleted_at     DATETIME NULL,
  PRIMARY KEY (id),
  KEY idx_tk_skr_pasien (pasien_id, tanggal),
  KEY idx_tk_skr_tanggal (tanggal, jenis),
  KEY idx_tk_skr_kunjungan (kunjungan_id),
  CONSTRAINT fk_tk_skr_pasien FOREIGN KEY (pasien_id) REFERENCES pasien (id),
  CONSTRAINT fk_tk_skr_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Skrining perkembangan SDIDTK (Permenkes 66/2014)';

-- Butir instrumen (tabel konfigurasi). sampel = 1 → transkripsi CONTOH, wajib diverifikasi/dilengkapi petugas.
CREATE TABLE IF NOT EXISTS tk_instrumen_item (
  id        INT UNSIGNED NOT NULL AUTO_INCREMENT,
  jenis     ENUM('KPSP','TDD','TDL','KMME','CHAT','GPPH') NOT NULL,
  kelompok  VARCHAR(10) NOT NULL DEFAULT '-',
  nomor     TINYINT UNSIGNED NOT NULL,
  kode      VARCHAR(10) NULL COMMENT 'Kode butir (CHAT: A1..A9, B1..B5)',
  teks      TEXT NOT NULL,
  domain    ENUM('GERAK_KASAR','GERAK_HALUS','BICARA_BAHASA','SOSIALISASI_KEMANDIRIAN') NULL COMMENT 'KPSP',
  sumber    VARCHAR(255) NULL,
  sampel    TINYINT(1) NOT NULL DEFAULT 0,
  aktif     TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tk_item (jenis, kelompok, nomor)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Butir instrumen SDIDTK (Permenkes 66/2014 lampiran)';

-- KPSP: HANYA umur 3 & 6 bulan (SAMPEL, transkripsi Permenkes 66/2014 lampiran hlm. 172–174; gambar pada formulir asli).
-- Kelompok lain (9–72 bulan, lampiran hlm. 174–193) belum ditranskripsi → form memakai mode ringkas (jumlah "Ya").
INSERT IGNORE INTO tk_instrumen_item (jenis, kelompok, nomor, kode, teks, domain, sumber, sampel) VALUES
('KPSP','3',1,NULL,'Pada waktu bayi telentang, apakah masing-masing lengan dan tungkai bergerak dengan mudah? Jawab TIDAK bila salah satu atau kedua tungkai atau lengan bayi bergerak tak terarah/tak terkendali.','GERAK_KASAR','Permenkes 66/2014 lampiran hlm. 172',1),
('KPSP','3',2,NULL,'Pada waktu bayi telentang apakah ia melihat dan menatap wajah anda?','SOSIALISASI_KEMANDIRIAN','Permenkes 66/2014 lampiran hlm. 172',1),
('KPSP','3',3,NULL,'Apakah bayi dapat mengeluarkan suara-suara lain (ngoceh) disamping menangis?','BICARA_BAHASA','Permenkes 66/2014 lampiran hlm. 172',1),
('KPSP','3',4,NULL,'Pada waktu bayi telentang, apakah ia dapat mengikuti gerakan anda dengan menggerakkan kepalanya dari kanan/kiri ke tengah? (lihat gambar pada formulir)','GERAK_HALUS','Permenkes 66/2014 lampiran hlm. 172',1),
('KPSP','3',5,NULL,'Pada waktu bayi telentang, apakah ia dapat mengikuti gerakan anda dengan menggerakkan kepalanya dari satu sisi hampir sampai pada sisi yang lain? (lihat gambar pada formulir)','GERAK_HALUS','Permenkes 66/2014 lampiran hlm. 172',1),
('KPSP','3',6,NULL,'Pada waktu anda mengajak bayi berbicara dan tersenyum, apakah ia tersenyum kembali kepada anda?','SOSIALISASI_KEMANDIRIAN','Permenkes 66/2014 lampiran hlm. 172',1),
('KPSP','3',7,NULL,'Pada waktu bayi telungkup di alas yang datar, apakah ia dapat mengangkat kepalanya seperti pada gambar ini? (lihat gambar pada formulir)','GERAK_KASAR','Permenkes 66/2014 lampiran hlm. 172',1),
('KPSP','3',8,NULL,'Pada waktu bayi telungkup di alas yang datar, apakah ia dapat mengangkat kepalanya sehingga membentuk sudut 45° seperti pada gambar? (lihat gambar pada formulir)','GERAK_KASAR','Permenkes 66/2014 lampiran hlm. 172',1),
('KPSP','3',9,NULL,'Pada waktu bayi telungkup di alas yang datar, apakah ia dapat mengangkat kepalanya dengan tegak seperti pada gambar? (lihat gambar pada formulir)','GERAK_KASAR','Permenkes 66/2014 lampiran hlm. 173',1),
('KPSP','3',10,NULL,'Apakah bayi suka tertawa keras walau tidak digelitik atau diraba-raba?','BICARA_BAHASA','Permenkes 66/2014 lampiran hlm. 173',1),
('KPSP','6',1,NULL,'Pada waktu bayi telentang, apakah ia dapat mengikuti gerakan anda dengan menggerakkan kepala sepenuhnya dari satu sisi ke sisi yang lain? (lihat gambar pada formulir)','GERAK_HALUS','Permenkes 66/2014 lampiran hlm. 173',1),
('KPSP','6',2,NULL,'Dapatkah bayi mempertahankan posisi kepala dalam keadaan tegak dan stabil? Jawab TIDAK bila kepala bayi cenderung jatuh ke kanan/kiri atau ke dadanya.','GERAK_KASAR','Permenkes 66/2014 lampiran hlm. 173',1),
('KPSP','6',3,NULL,'Sentuhkan pensil di punggung tangan atau ujung jari bayi (jangan meletakkan di atas telapak tangan bayi). Apakah bayi dapat menggenggam pensil itu selama beberapa detik?','GERAK_HALUS','Permenkes 66/2014 lampiran hlm. 173',1),
('KPSP','6',4,NULL,'Ketika bayi telungkup di alas datar, apakah ia dapat mengangkat dada dengan kedua lengannya sebagai penyangga seperti pada gambar? (lihat gambar pada formulir)','GERAK_KASAR','Permenkes 66/2014 lampiran hlm. 173',1),
('KPSP','6',5,NULL,'Pernahkah bayi mengeluarkan suara gembira bernada tinggi atau memekik tetapi bukan menangis?','BICARA_BAHASA','Permenkes 66/2014 lampiran hlm. 173',1),
('KPSP','6',6,NULL,'Pernahkah bayi berbalik paling sedikit dua kali, dari telentang ke telungkup atau sebaliknya?','GERAK_KASAR','Permenkes 66/2014 lampiran hlm. 173',1),
('KPSP','6',7,NULL,'Pernahkah anda melihat bayi tersenyum ketika melihat mainan yang lucu, gambar atau binatang peliharaan pada saat ia bermain sendiri?','SOSIALISASI_KEMANDIRIAN','Permenkes 66/2014 lampiran hlm. 173',1),
('KPSP','6',8,NULL,'Dapatkah bayi mengarahkan matanya pada benda kecil sebesar kacang, kismis atau uang logam? Jawab TIDAK jika ia tidak dapat mengarahkan matanya.','GERAK_HALUS','Permenkes 66/2014 lampiran hlm. 173',1),
('KPSP','6',9,NULL,'Dapatkah bayi meraih mainan yang diletakkan agak jauh namun masih berada dalam jangkauan tangannya?','GERAK_HALUS','Permenkes 66/2014 lampiran hlm. 174',1),
('KPSP','6',10,NULL,'Pada posisi bayi telentang, pegang kedua tangannya lalu tarik perlahan-lahan ke posisi duduk. Dapatkah bayi mempertahankan lehernya secara kaku seperti gambar di sebelah kiri? Jawab TIDAK bila kepala bayi jatuh kembali seperti gambar sebelah kanan. (lihat gambar pada formulir)','GERAK_KASAR','Permenkes 66/2014 lampiran hlm. 174',1);

-- TDD: instrumen lengkap per kelompok umur (Permenkes 66/2014 lampiran hlm. 197–200).
INSERT IGNORE INTO tk_instrumen_item (jenis, kelompok, nomor, kode, teks, domain, sumber, sampel) VALUES
('TDD','0-6',1,NULL,'Pada waktu bayi tidur kemudian anda berbicara atau membuat kegaduhan, apakah bayi akan bergerak atau terbangun dari tidurnya?',NULL,'Permenkes 66/2014 lampiran hlm. 197',0),
('TDD','0-6',2,NULL,'Pada waktu bayi tidur telentang dan anda duduk di dekat kepala bayi pada posisi yang tidak terlihat oleh bayi, kemudian anda bertepuk tangan dengan keras, apakah bayi terkejut atau mengerdipkan matanya atau menegangkan tubuh sambil mengangkat kaki tangannya ke atas?',NULL,'Permenkes 66/2014 lampiran hlm. 197',0),
('TDD','0-6',3,NULL,'Apabila ada suara nyaring (misal suara batuk, salak anjing, piring jatuh ke lantai dan lain-lainnya), apakah bayi terkejut atau terlompat?',NULL,'Permenkes 66/2014 lampiran hlm. 197',0),
('TDD','6-9',1,NULL,'Pada waktu bayi sedang tidur, kemudian anda berbicara atau membuat kegaduhan, apakah bayi akan bergerak atau terbangun dari tidurnya?',NULL,'Permenkes 66/2014 lampiran hlm. 197',0),
('TDD','6-9',2,NULL,'Pada waktu bayi tidur telentang dan anda duduk di dekat kepala bayi pada posisi yang tidak terlihat oleh bayi, kemudian anda bertepuk tangan dengan keras, apakah bayi terkejut atau mengerdipkan matanya atau menegangkan tubuh sambil mengangkat kaki tangannya ke atas?',NULL,'Permenkes 66/2014 lampiran hlm. 197',0),
('TDD','6-9',3,NULL,'Apabila ada suara nyaring (suara batuk, salak anjing, piring jatuh ke lantai dan lain-lainnya), apakah bayi terkejut atau terlompat?',NULL,'Permenkes 66/2014 lampiran hlm. 197',0),
('TDD','6-9',4,NULL,'Anda berada di sisi yang tidak terlihat oleh bayi, sebut namanya atau bunyikan sesuatu, apakah bayi memalingkan kepala mencari sumber suara?',NULL,'Permenkes 66/2014 lampiran hlm. 197',0),
('TDD','9-12',1,NULL,'Pada waktu bayi tidur, kemudian anda berbicara atau membuat kegaduhan, apakah bayi akan bergerak atau terbangun dari tidurnya?',NULL,'Permenkes 66/2014 lampiran hlm. 198',0),
('TDD','9-12',2,NULL,'Pada waktu bayi telentang dan anda duduk di dekat kepalanya pada posisi yang tidak terlihat bayi, kemudian anda tepuk tangan dengan keras. Apakah bayi terkejut atau mengerdipkan matanya atau menegangkan tubuh sambil mengangkat kaki tangannya ke atas?',NULL,'Permenkes 66/2014 lampiran hlm. 198',0),
('TDD','9-12',3,NULL,'Apabila ada suara nyaring (suara batuk, salak anjing, piring jatuh ke lantai dan lain-lainnya), apakah bayi terkejut atau terlompat?',NULL,'Permenkes 66/2014 lampiran hlm. 198',0),
('TDD','9-12',4,NULL,'Anda berada di samping atau belakang bayi dan tidak terlihat oleh bayi, sebutkan namanya atau bunyikan sesuatu, apakah bayi langsung memalingkan kepala ke arah sumber suara tersebut di samping atau belakangnya?',NULL,'Permenkes 66/2014 lampiran hlm. 198',0),
('TDD','12-24',1,NULL,'Pada waktu anak tidur kemudian anda berbicara atau membuat kegaduhan, apakah anak akan bergerak atau terbangun dari tidurnya?',NULL,'Permenkes 66/2014 lampiran hlm. 198',0),
('TDD','12-24',2,NULL,'Pada waktu anak tidur telentang dan anda duduk di dekat kepala anak pada posisi yang tidak terlihat oleh anak, kemudian anda bertepuk tangan dengan keras, apakah anak terkejut atau mengerdipkan matanya atau menegangkan tubuh sambil mengangkat kaki tangannya ke atas?',NULL,'Permenkes 66/2014 lampiran hlm. 198',0),
('TDD','12-24',3,NULL,'Apabila ada suara nyaring (misal suara batuk, salak anjing, piring jatuh ke lantai dan lain-lainnya), apakah anak terkejut atau terlompat?',NULL,'Permenkes 66/2014 lampiran hlm. 198',0),
('TDD','12-24',4,NULL,'Tanpa terlihat oleh anak, buat suara yang menarik perhatian anak, apakah anak langsung mengetahui posisi anda sebagai sumber suara yang berpindah-pindah?',NULL,'Permenkes 66/2014 lampiran hlm. 198',0),
('TDD','12-24',5,NULL,'Ucapkan kata-kata yang mudah dan sederhana, dapatkah anak menirukan anda?',NULL,'Permenkes 66/2014 lampiran hlm. 198',0),
('TDD','24-36',1,NULL,'Tutup mulut anda dengan buku/kertas, tanpa melihat gerakan bibir anda, tanyakan pada anak: "Pegang matamu", "Pegang kakimu". Apakah anak memegang mata dan kakinya dengan benar?',NULL,'Permenkes 66/2014 lampiran hlm. 199',0),
('TDD','24-36',2,NULL,'Pilih gambar dari majalah/buku bergambar. Tutup mulut anda dengan buku/kertas, tanpa melihat gerakan bibir anda, tanyakan pada anak: "Tunjukkan gambar kucing (atau anjing, kuda, mobil, orang rumah, bunga, dan sebagainya)?" Dapatkah anak menunjukkan gambar yang dimaksud dengan benar?',NULL,'Permenkes 66/2014 lampiran hlm. 199',0),
('TDD','24-36',3,NULL,'Tutup mulut anda dengan buku/kertas, tanpa melihat gerakan bibir anda, perintahkan anak untuk mengerjakan sesuatu seperti: "Berikan boneka itu kepada saya", "Taruh kubus-kubus ini di atas meja/kursi", dan sebagainya. Apakah anak dapat mengerjakan perintah tersebut dengan benar?',NULL,'Permenkes 66/2014 lampiran hlm. 199',0),
('TDD','36+',1,NULL,'Perlihatkan benda-benda yang ada di sekeliling anak seperti sendok, cangkir, bola, bunga dan sebagainya. Suruh anak menyebutkan nama benda-benda tersebut. Apakah anak dapat menyebutkan nama benda-benda tersebut dengan benar?',NULL,'Permenkes 66/2014 lampiran hlm. 199',0),
('TDD','36+',2,NULL,'Suruh anak duduk, anda duduk dalam jarak 3 meter di depan anak. Suruh anak mengulangi angka-angka yang telah anda ucapkan: "Empat", "Satu", "Delapan" atau menirukan dengan menggunakan jari tangannya. Kemudian tutup mulut anda dengan buku/kertas, ucapkan 4 angka yang berlainan. Apakah anak dapat mengulangi atau menirukan ucapan anda dengan menggunakan jari tangannya? (Anda dapat mengulanginya dengan suara yang lebih keras)',NULL,'Permenkes 66/2014 lampiran hlm. 199',0);

-- KMME: 12 pertanyaan (Permenkes 66/2014 lampiran hlm. 202–203).
INSERT IGNORE INTO tk_instrumen_item (jenis, kelompok, nomor, kode, teks, domain, sumber, sampel) VALUES
('KMME','-',1,NULL,'Apakah anak anda seringkali terlihat marah tanpa sebab yang jelas? (seperti banyak menangis, mudah tersinggung atau bereaksi berlebihan terhadap hal-hal yang sudah biasa dihadapinya)',NULL,'Permenkes 66/2014 lampiran hlm. 202',0),
('KMME','-',2,NULL,'Apakah anak anda tampak menghindar dari teman-teman atau anggota keluarganya? (seperti ingin merasa sendirian, menyendiri atau merasa sedih sepanjang waktu, kehilangan minat terhadap hal-hal yang biasa sangat dinikmati)',NULL,'Permenkes 66/2014 lampiran hlm. 202',0),
('KMME','-',3,NULL,'Apakah anak anda terlihat berperilaku merusak dan menentang terhadap lingkungan di sekitarnya? (seperti melanggar peraturan yang ada, mencuri, seringkali melakukan perbuatan yang berbahaya bagi dirinya, atau menyiksa binatang atau anak-anak lainnya) dan tampak tidak perduli dengan nasihat-nasihat yang sudah diberikan kepadanya?',NULL,'Permenkes 66/2014 lampiran hlm. 202',0),
('KMME','-',4,NULL,'Apakah anak anda memperlihatkan adanya perasaan ketakutan atau kecemasan berlebihan yang tidak dapat dijelaskan asalnya dan tidak sebanding dengan anak lain seusianya?',NULL,'Permenkes 66/2014 lampiran hlm. 202',0),
('KMME','-',5,NULL,'Apakah anak anda mengalami keterbatasan oleh karena adanya konsentrasi yang buruk atau mudah teralih perhatiannya, sehingga mengalami penurunan dalam aktivitas sehari-hari atau prestasi belajarnya?',NULL,'Permenkes 66/2014 lampiran hlm. 202',0),
('KMME','-',6,NULL,'Apakah anak anda menunjukkan perilaku kebingungan sehingga mengalami kesulitan dalam berkomunikasi dan membuat keputusan?',NULL,'Permenkes 66/2014 lampiran hlm. 202',0),
('KMME','-',7,NULL,'Apakah anak anda menunjukkan adanya perubahan pola tidur? (seperti sulit tidur sepanjang waktu, terjaga sepanjang hari, sering terbangun di waktu tidur malam oleh karena mimpi buruk, mengigau)',NULL,'Permenkes 66/2014 lampiran hlm. 202–203',0),
('KMME','-',8,NULL,'Apakah anak anda mengalami perubahan pola makan? (seperti kehilangan nafsu makan, makan berlebihan atau tidak mau makan sama sekali)',NULL,'Permenkes 66/2014 lampiran hlm. 203',0),
('KMME','-',9,NULL,'Apakah anak anda seringkali mengeluh sakit kepala, sakit perut atau keluhan-keluhan fisik lainnya?',NULL,'Permenkes 66/2014 lampiran hlm. 203',0),
('KMME','-',10,NULL,'Apakah anak anda seringkali mengeluh putus asa atau berkeinginan untuk mengakhiri hidupnya?',NULL,'Permenkes 66/2014 lampiran hlm. 203',0),
('KMME','-',11,NULL,'Apakah anak anda menunjukkan adanya kemunduran perilaku atau kemampuan yang sudah dimilikinya? (seperti mengompol kembali, menghisap jempol, atau tidak mau berpisah dengan orang tua/pengasuhnya)',NULL,'Permenkes 66/2014 lampiran hlm. 203',0),
('KMME','-',12,NULL,'Apakah anak anda melakukan perbuatan yang berulang-ulang tanpa alasan yang jelas?',NULL,'Permenkes 66/2014 lampiran hlm. 203',0);

-- CHAT: A (alo anamnesis, 9) + B (pengamatan, 5) — Permenkes 66/2014 lampiran hlm. 205–206
-- (sumber asli: American Academy of Pediatrics, Pediatrics 107:5, May 2001).
INSERT IGNORE INTO tk_instrumen_item (jenis, kelompok, nomor, kode, teks, domain, sumber, sampel) VALUES
('CHAT','-',1,'A1','Apakah anak senang diayun-ayun atau diguncang-guncang naik turun (bounced) di paha anda?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',2,'A2','Apakah anak tertarik (memperhatikan) anak lain?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',3,'A3','Apakah anak suka memanjat-manjat, seperti memanjat tangga?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',4,'A4','Apakah anak suka bermain "ciluk ba", "petak umpet"?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',5,'A5','Apakah anak pernah bermain seolah-olah membuat secangkir teh menggunakan mainan berbentuk cangkir dan teko, atau permainan lain?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',6,'A6','Apakah anak pernah menunjuk atau meminta sesuatu dengan menunjukkan jari?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',7,'A7','Apakah anak pernah menggunakan jari untuk menunjuk ke sesuatu agar anda melihat ke sana?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',8,'A8','Apakah anak dapat bermain dengan mainan yang kecil (mobil atau kubus)?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',9,'A9','Apakah anak pernah memberikan suatu benda untuk menunjukkan sesuatu?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',10,'B1','Pengamatan: Selama pemeriksaan apakah anak menatap (kontak mata) dengan pemeriksa?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',11,'B2','Pengamatan: Usahakan menarik perhatian anak, kemudian pemeriksa menunjuk sesuatu di ruangan pemeriksaan sambil mengatakan: "Lihat itu ada bola (atau mainan lain)!". Perhatikan mata anak, apakah ia melihat ke benda yang ditunjuk, bukan melihat tangan pemeriksa?',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',12,'B3','Pengamatan: Usahakan menarik perhatian anak, berikan mainan gelas/cangkir dan teko. Katakan pada anak: "Buatkan secangkir susu buat mama!"',NULL,'Permenkes 66/2014 lampiran hlm. 205',0),
('CHAT','-',13,'B4','Pengamatan: Tanyakan pada anak: "Tunjukkan mana gelas!" (gelas dapat diganti dengan nama benda lain yang dikenal anak dan ada di sekitar kita). Apakah anak menunjukkan benda tersebut dengan jarinya? Atau sambil menatap wajah anda ketika menunjuk ke suatu benda?',NULL,'Permenkes 66/2014 lampiran hlm. 206',0),
('CHAT','-',14,'B5','Pengamatan: Apakah anak dapat menumpuk beberapa kubus/balok menjadi suatu menara?',NULL,'Permenkes 66/2014 lampiran hlm. 206',0);

-- GPPH: Abbreviated Conners Rating Scale, 10 butir bernilai 0–3 (Permenkes 66/2014 lampiran hlm. 208).
INSERT IGNORE INTO tk_instrumen_item (jenis, kelompok, nomor, kode, teks, domain, sumber, sampel) VALUES
('GPPH','-',1,NULL,'Tidak kenal lelah, atau aktivitas yang berlebihan',NULL,'Permenkes 66/2014 lampiran hlm. 208',0),
('GPPH','-',2,NULL,'Mudah menjadi gembira, impulsif',NULL,'Permenkes 66/2014 lampiran hlm. 208',0),
('GPPH','-',3,NULL,'Mengganggu anak-anak lain',NULL,'Permenkes 66/2014 lampiran hlm. 208',0),
('GPPH','-',4,NULL,'Gagal menyelesaikan kegiatan yang telah dimulai, rentang perhatian pendek',NULL,'Permenkes 66/2014 lampiran hlm. 208',0),
('GPPH','-',5,NULL,'Menggerak-gerakkan anggota badan atau kepala secara terus menerus',NULL,'Permenkes 66/2014 lampiran hlm. 208',0),
('GPPH','-',6,NULL,'Kurang perhatian, mudah teralihkan',NULL,'Permenkes 66/2014 lampiran hlm. 208',0),
('GPPH','-',7,NULL,'Permintaannya harus segera dipenuhi, mudah menjadi frustrasi',NULL,'Permenkes 66/2014 lampiran hlm. 208',0),
('GPPH','-',8,NULL,'Sering dan mudah menangis',NULL,'Permenkes 66/2014 lampiran hlm. 208',0),
('GPPH','-',9,NULL,'Suasana hatinya mudah berubah dengan cepat dan drastis',NULL,'Permenkes 66/2014 lampiran hlm. 208',0),
('GPPH','-',10,NULL,'Ledakan kekesalan, tingkah laku eksplosif dan tak terduga',NULL,'Permenkes 66/2014 lampiran hlm. 208',0);
