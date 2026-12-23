-- =============================================================================
-- 809 — KIA OBSTETRI (RSIA): template persetujuan tindakan obstetri & neonatus,
--       ringkasan persalinan + klasifikasi Robson + decision-to-incision SC.
--
-- 1) TEMPLATE PERSETUJUAN (tabel consent_template, migrasi 110; modul backend/src/modules/consent)
--    Dasar: UU 17/2023 Pasal 293 (setiap tindakan pelayanan kesehatan perseorangan memerlukan
--    persetujuan; tindakan berisiko tinggi secara tertulis), Permenkes 290/2008 (isi penjelasan:
--    diagnosis & tata cara, tujuan, alternatif & risikonya, risiko & komplikasi, prognosis, perkiraan
--    pembiayaan — lihat juga migrasi 192; dalam keadaan gawat darurat tindakan penyelamatan jiwa
--    tidak menunggu persetujuan), Permenkes 24/2022 Pasal 31 (rekam medis elektronik; persetujuan
--    dapat ditandatangani secara elektronik). Konseling KB pascasalin mengikuti unsur konseling
--    pelayanan kontrasepsi (Permenkes 2/2025 tentang pelayanan kontrasepsi — rincian pasal belum
--    diverifikasi; sesuaikan dengan pedoman yang berlaku).
--    Semua template ber-jenis 'INFORMED' (ENUM jenis tidak diubah) sehingga alur, validasi isian
--    wajib, tanda tangan (wali untuk pasien belum dewasa/bayi — consent/kecakapan.js), saksi, dan
--    cetak/QR consent yang sudah ada langsung berlaku tanpa perubahan frontend.
--
--    !!! NASKAH WAJIB DITELAAH & DISAHKAN KOMITE MEDIK RS SEBELUM DIPAKAI !!!
--    Teks di bawah adalah draf netral; ubah dari API PATCH /consent/template/:id (Admin RS) bila
--    perlu. INSERT IGNORE: template yang sudah ada (mis. sudah disunting RS) tidak ditimpa.
--
-- 2) kia_persalinan_ringkas — satu baris per kunjungan persalinan ibu: waktu kala I–IV, onset,
--    metode induksi, presentasi, jumlah janin, riwayat SC, paritas, usia gestasi, cara persalinan,
--    indikasi & kategori urgensi SC (1–4) + waktu keputusan & insisi (decision-to-incision; PONEK
--    KMK HK.01.07/MENKES/560/2025 — target ≤ 30 menit untuk SC kategori 1), perdarahan, robekan
--    perineum, dan grup Robson (dihitung server — WHO Robson Classification Implementation Manual
--    2017; ALAT MUTU WHO, bukan kewajiban regulasi Indonesia).
-- Idempoten: CREATE TABLE IF NOT EXISTS & INSERT IGNORE.
-- =============================================================================
SET NAMES utf8mb4;

INSERT IGNORE INTO consent_template (kode, nama, jenis, isi, fields) VALUES
('OBS_SC', 'Persetujuan Tindakan Obstetri: Sectio Caesarea (Operasi Sesar)', 'INFORMED',
'Saya yang bertanda tangan di bawah ini menyatakan telah menerima penjelasan dari {{nama_dokter}} mengenai rencana tindakan {{tindakan}} (sectio caesarea / operasi sesar) terhadap {{nama_pasien}} (No. RM {{no_rm}}) dengan indikasi {{indikasi}} dan kategori urgensi {{kategori_urgensi}}.\nPenjelasan yang saya terima meliputi:\n1. Diagnosis, indikasi, tata cara, dan tujuan tindakan. Pembiusan dijelaskan dan disetujui pada formulir persetujuan anestesi tersendiri.\n2. Risiko dan komplikasi yang dapat terjadi, antara lain: perdarahan (dapat memerlukan transfusi darah atau tindakan lanjutan, termasuk pengangkatan rahim pada keadaan tertentu), infeksi luka operasi atau rongga panggul, cedera organ sekitar (kandung kemih, saluran kemih, usus, pembuluh darah), sumbatan pembuluh darah (trombosis/emboli), reaksi obat, dan cedera pada bayi. Risiko khusus yang telah dijelaskan: {{risiko}}.\n3. Pengaruh terhadap kehamilan berikutnya, antara lain risiko robekan rahim pada bekas luka operasi, kelainan letak atau perlekatan plasenta, perlengketan rongga perut, kemungkinan persalinan berikutnya memerlukan operasi, serta anjuran jarak kehamilan dan pilihan kontrasepsi.\n4. Alternatif tindakan beserta risikonya: {{alternatif}}.\n5. Prognosis: {{prognosis}}. Perkiraan biaya: {{biaya}}.\nSaya memahami bahwa bila selama operasi ditemukan keadaan yang mengancam jiwa ibu dan/atau bayi, dokter dapat melakukan tindakan tambahan yang diperlukan untuk menyelamatkan nyawa, dan hal tersebut akan dijelaskan kepada saya/keluarga sesegera mungkin. Saya telah diberi kesempatan bertanya dan memahami penjelasan tersebut. Dengan ini saya menyatakan {{keputusan}} dilakukannya tindakan tersebut.',
JSON_ARRAY(
  JSON_OBJECT('key','diagnosis','label','Diagnosis (kerja & banding)','wajib',true),
  JSON_OBJECT('key','dasar_diagnosis','label','Dasar diagnosis (anamnesis, pemeriksaan, USG/CTG)','wajib',false),
  JSON_OBJECT('key','tindakan','label','Tindakan (SC elektif / SC darurat)','wajib',true),
  JSON_OBJECT('key','indikasi','label','Indikasi SC (ibu / janin)','wajib',true),
  JSON_OBJECT('key','kategori_urgensi','label','Kategori urgensi SC (1 = ancaman segera jiwa ibu/janin … 4 = elektif)','wajib',true),
  JSON_OBJECT('key','tata_cara','label','Tata cara (jenis sayatan, perkiraan lama operasi)','wajib',true),
  JSON_OBJECT('key','tujuan','label','Tujuan','wajib',true),
  JSON_OBJECT('key','risiko','label','Risiko & komplikasi khusus pasien ini (selain risiko umum di naskah)','wajib',true),
  JSON_OBJECT('key','prognosis','label','Prognosis','wajib',true),
  JSON_OBJECT('key','alternatif','label','Alternatif (mis. persalinan pervaginam / induksi bila memungkinkan) & risikonya','wajib',true),
  JSON_OBJECT('key','biaya','label','Perkiraan biaya (mis. sesuai tarif RS / ditanggung penjamin)','wajib',true))),

('OBS_INDUKSI', 'Persetujuan Tindakan Obstetri: Induksi Persalinan', 'INFORMED',
'Saya yang bertanda tangan di bawah ini menyatakan telah menerima penjelasan dari {{nama_dokter}} mengenai rencana {{tindakan}} terhadap {{nama_pasien}} (No. RM {{no_rm}}) dengan metode {{metode}} atas indikasi {{indikasi}}.\nPenjelasan yang saya terima meliputi:\n1. Tujuan induksi, yaitu memulai proses persalinan sebelum terjadi secara alami karena pertimbangan keselamatan ibu dan/atau janin, serta tata cara dan perkiraan lamanya proses (dapat berlangsung lebih dari satu hari).\n2. Metode yang dapat digunakan: pematangan leher rahim dengan obat (misoprostol) atau balon kateter, dan/atau pemberian oksitosin melalui infus, disertai pemantauan kontraksi rahim dan denyut jantung janin selama induksi.\n3. Risiko dan komplikasi, antara lain: kontraksi rahim berlebihan yang dapat memengaruhi kondisi janin, gawat janin, induksi tidak berhasil sehingga memerlukan operasi sesar, robekan rahim (terutama pada rahim dengan bekas operasi), perdarahan setelah persalinan, infeksi, efek samping obat (mual, muntah, demam, menggigil), dan rasa tidak nyaman saat pemasangan balon. Risiko khusus yang telah dijelaskan: {{risiko}}.\n4. Alternatif beserta risikonya: {{alternatif}}.\n5. Prognosis: {{prognosis}}. Perkiraan biaya: {{biaya}}.\nSaya memahami bahwa metode induksi dapat diubah atau dihentikan sesuai perkembangan kondisi ibu dan janin, dan bahwa persetujuan tersendiri akan diminta bila diperlukan tindakan lain (misalnya operasi sesar), kecuali dalam keadaan gawat darurat. Saya telah diberi kesempatan bertanya dan memahami penjelasan tersebut. Dengan ini saya menyatakan {{keputusan}} dilakukannya tindakan tersebut.',
JSON_ARRAY(
  JSON_OBJECT('key','diagnosis','label','Diagnosis (usia kehamilan, kondisi ibu & janin)','wajib',true),
  JSON_OBJECT('key','dasar_diagnosis','label','Dasar diagnosis (skor Bishop, CTG, USG, dsb.)','wajib',false),
  JSON_OBJECT('key','tindakan','label','Tindakan (induksi persalinan / pematangan serviks)','wajib',true),
  JSON_OBJECT('key','metode','label','Metode induksi (misoprostol / oksitosin / balon kateter / amniotomi)','wajib',true),
  JSON_OBJECT('key','indikasi','label','Indikasi induksi','wajib',true),
  JSON_OBJECT('key','tata_cara','label','Tata cara (dosis/jadwal, pemantauan)','wajib',true),
  JSON_OBJECT('key','tujuan','label','Tujuan','wajib',true),
  JSON_OBJECT('key','risiko','label','Risiko & komplikasi khusus pasien ini (mis. bekas SC)','wajib',true),
  JSON_OBJECT('key','prognosis','label','Prognosis','wajib',true),
  JSON_OBJECT('key','alternatif','label','Alternatif (mis. menunggu persalinan spontan dengan pemantauan, SC terencana) & risikonya','wajib',true),
  JSON_OBJECT('key','biaya','label','Perkiraan biaya (mis. sesuai tarif RS / ditanggung penjamin)','wajib',true))),

('OBS_ALAT', 'Persetujuan Tindakan Obstetri: Persalinan dengan Alat (Vakum / Forsep)', 'INFORMED',
'Saya yang bertanda tangan di bawah ini menyatakan telah menerima penjelasan dari {{nama_dokter}} mengenai tindakan {{tindakan}} terhadap {{nama_pasien}} (No. RM {{no_rm}}) atas indikasi {{indikasi}}.\nPenjelasan yang saya terima meliputi:\n1. Tujuan dan tata cara tindakan, yaitu membantu kelahiran bayi pada kala II persalinan dengan alat (vakum atau forsep) disertai pemantauan kondisi ibu dan janin.\n2. Risiko dan komplikasi pada ibu, antara lain: robekan jalan lahir (perineum, vagina, leher rahim) termasuk robekan derajat berat, perdarahan, serta gangguan berkemih atau buang air besar sementara.\n3. Risiko dan komplikasi pada bayi, antara lain: benjolan atau lecet kulit kepala, memar wajah, bayi kuning, dan yang jarang terjadi: perdarahan di bawah kulit kepala atau di dalam kepala serta cedera saraf wajah. Risiko khusus yang telah dijelaskan: {{risiko}}.\n4. Kemungkinan tindakan tidak berhasil sehingga diperlukan operasi sesar.\n5. Alternatif beserta risikonya: {{alternatif}}.\n6. Prognosis: {{prognosis}}. Perkiraan biaya: {{biaya}}.\nSaya telah diberi kesempatan bertanya dan memahami penjelasan tersebut. Dengan ini saya menyatakan {{keputusan}} dilakukannya tindakan tersebut.',
JSON_ARRAY(
  JSON_OBJECT('key','diagnosis','label','Diagnosis (kala II, kondisi ibu & janin)','wajib',true),
  JSON_OBJECT('key','dasar_diagnosis','label','Dasar diagnosis (pemeriksaan dalam, DJJ)','wajib',false),
  JSON_OBJECT('key','tindakan','label','Tindakan (ekstraksi vakum / ekstraksi forsep)','wajib',true),
  JSON_OBJECT('key','indikasi','label','Indikasi (mis. kala II lama, gawat janin, ibu tidak boleh mengejan)','wajib',true),
  JSON_OBJECT('key','tata_cara','label','Tata cara','wajib',true),
  JSON_OBJECT('key','tujuan','label','Tujuan','wajib',true),
  JSON_OBJECT('key','risiko','label','Risiko & komplikasi khusus pasien ini','wajib',true),
  JSON_OBJECT('key','prognosis','label','Prognosis','wajib',true),
  JSON_OBJECT('key','alternatif','label','Alternatif (mis. SC, menunggu dengan pemantauan) & risikonya','wajib',true),
  JSON_OBJECT('key','biaya','label','Perkiraan biaya (mis. sesuai tarif RS / ditanggung penjamin)','wajib',true))),

('OBS_KURETASE', 'Persetujuan Tindakan Obstetri: Kuretase / Evakuasi Isi Rahim', 'INFORMED',
'Saya yang bertanda tangan di bawah ini menyatakan telah menerima penjelasan dari {{nama_dokter}} mengenai tindakan {{tindakan}} terhadap {{nama_pasien}} (No. RM {{no_rm}}) atas indikasi {{indikasi}}.\nPenjelasan yang saya terima meliputi:\n1. Tujuan dan tata cara tindakan, yaitu mengeluarkan sisa jaringan kehamilan atau plasenta dari rongga rahim untuk menghentikan perdarahan dan mencegah infeksi, termasuk pembiusan/pengurangan nyeri yang akan diberikan dan pemeriksaan jaringan bila diperlukan.\n2. Risiko dan komplikasi, antara lain: perdarahan, infeksi, robekan atau perforasi dinding rahim yang dapat memerlukan tindakan lanjutan, sisa jaringan sehingga diperlukan tindakan ulang, perlengketan rongga rahim, dan reaksi obat/pembiusan. Risiko khusus yang telah dijelaskan: {{risiko}}.\n3. Alternatif beserta risikonya: {{alternatif}}.\n4. Prognosis: {{prognosis}}. Perkiraan biaya: {{biaya}}.\nSaya telah diberi kesempatan bertanya dan memahami penjelasan tersebut. Dengan ini saya menyatakan {{keputusan}} dilakukannya tindakan tersebut.',
JSON_ARRAY(
  JSON_OBJECT('key','diagnosis','label','Diagnosis (mis. abortus inkomplet, sisa plasenta)','wajib',true),
  JSON_OBJECT('key','dasar_diagnosis','label','Dasar diagnosis (pemeriksaan, USG)','wajib',false),
  JSON_OBJECT('key','tindakan','label','Tindakan (kuretase / aspirasi vakum manual)','wajib',true),
  JSON_OBJECT('key','indikasi','label','Indikasi','wajib',true),
  JSON_OBJECT('key','tata_cara','label','Tata cara (termasuk pembiusan/pengurangan nyeri)','wajib',true),
  JSON_OBJECT('key','tujuan','label','Tujuan','wajib',true),
  JSON_OBJECT('key','risiko','label','Risiko & komplikasi khusus pasien ini','wajib',true),
  JSON_OBJECT('key','prognosis','label','Prognosis','wajib',true),
  JSON_OBJECT('key','alternatif','label','Alternatif (mis. penanganan dengan obat, menunggu/ekspektatif bila sesuai) & risikonya','wajib',true),
  JSON_OBJECT('key','biaya','label','Perkiraan biaya (mis. sesuai tarif RS / ditanggung penjamin)','wajib',true))),

('KB_PASCASALIN', 'Persetujuan Pelayanan Kontrasepsi Pascasalin (IUD / Implan)', 'INFORMED',
'Saya yang bertanda tangan di bawah ini menyatakan telah menerima konseling pelayanan kontrasepsi dari {{nama_dokter}} dan secara sukarela memilih {{tindakan}} dengan metode {{metode_kontrasepsi}} dan waktu pemasangan {{waktu_pemasangan}} untuk {{nama_pasien}} (No. RM {{no_rm}}).\nKonseling yang saya terima meliputi:\n1. Pilihan metode kontrasepsi yang tersedia (tanpa hormon, hormonal, jangka panjang, dan permanen) beserta efektivitas, keuntungan, dan keterbatasan masing-masing.\n2. Cara kerja, tata cara, dan waktu pemasangan metode yang dipilih (pascaplasenta, segera setelah persalinan, atau pada masa nifas), serta hasil penapisan kelayakan medis.\n3. Efek samping dan risiko yang mungkin terjadi, antara lain pada IUD: terlepas sendiri (lebih sering pada pemasangan pascaplasenta), perubahan pola haid, nyeri, infeksi, dan perforasi rahim (jarang); pada implan: perubahan pola haid, nyeri atau memar di lokasi pemasangan, dan kesulitan pencabutan (jarang). Risiko khusus yang telah dijelaskan: {{risiko}}.\n4. Lama perlindungan, kembalinya kesuburan setelah alat dilepas, jadwal kontrol, dan tanda bahaya yang harus segera diperiksakan.\n5. Hak saya untuk memilih, menolak, atau menghentikan penggunaan kontrasepsi kapan saja tanpa memengaruhi pelayanan kesehatan yang saya terima.\n6. Alternatif beserta risikonya: {{alternatif}}. Perkiraan biaya: {{biaya}}.\nSaya telah diberi kesempatan bertanya dan memahami penjelasan tersebut. Dengan ini saya menyatakan {{keputusan}} dilakukannya pelayanan kontrasepsi tersebut.',
JSON_ARRAY(
  JSON_OBJECT('key','diagnosis','label','Kondisi / diagnosis (mis. pascasalin, status obstetri)','wajib',true),
  JSON_OBJECT('key','tindakan','label','Tindakan (pemasangan IUD / implan)','wajib',true),
  JSON_OBJECT('key','metode_kontrasepsi','label','Metode yang dipilih (mis. IUD Cu pascaplasenta, implan 1 batang)','wajib',true),
  JSON_OBJECT('key','waktu_pemasangan','label','Waktu pemasangan (pascaplasenta ≤10 menit / pascasalin ≤48 jam / masa nifas)','wajib',true),
  JSON_OBJECT('key','penapisan','label','Hasil penapisan kelayakan medis (kontraindikasi yang dinilai)','wajib',true),
  JSON_OBJECT('key','tata_cara','label','Tata cara','wajib',true),
  JSON_OBJECT('key','tujuan','label','Tujuan (menunda/menjarangkan/membatasi kehamilan)','wajib',true),
  JSON_OBJECT('key','risiko','label','Risiko & efek samping khusus pasien ini','wajib',true),
  JSON_OBJECT('key','prognosis','label','Prognosis / efektivitas yang diharapkan','wajib',true),
  JSON_OBJECT('key','alternatif','label','Alternatif metode (termasuk metode tanpa hormon & tidak memakai kontrasepsi) & risikonya','wajib',true),
  JSON_OBJECT('key','biaya','label','Perkiraan biaya (mis. sesuai tarif RS / ditanggung penjamin)','wajib',true),
  JSON_OBJECT('key','pendamping','label','Pasangan / keluarga yang turut menerima konseling (bila ada)','wajib',false))),

('NEO_RESUSITASI_RUJUKAN', 'Persetujuan Tindakan Neonatus: Resusitasi Lanjutan / Stabilisasi & Rujukan', 'INFORMED',
'Saya yang bertanda tangan di bawah ini, selaku orang tua/wali dari {{nama_pasien}} (No. RM {{no_rm}}), menyatakan telah menerima penjelasan dari {{nama_dokter}} mengenai kondisi bayi dan rencana tindakan {{tindakan}} atas indikasi {{indikasi}}.\nPenjelasan yang saya terima meliputi:\n1. Tujuan dan tata cara tindakan, yang dapat meliputi bantuan napas (ventilasi), pemasangan alat bantu napas atau intubasi, kompresi dada, pemberian obat dan cairan, pemasangan akses pembuluh darah (misalnya kateter umbilikal), serta stabilisasi sebelum dan selama perujukan.\n2. Risiko dan komplikasi, antara lain: cedera saluran napas, kebocoran udara paru, infeksi, gangguan pembuluh darah akibat pemasangan kateter, perubahan kondisi selama perjalanan rujukan, serta kemungkinan tindakan tidak berhasil. Risiko khusus yang telah dijelaskan: {{risiko}}.\n3. Bila bayi dirujuk: alasan rujukan, fasilitas tujuan ({{tujuan_rujukan}}), pendampingan petugas selama perjalanan, dan kemungkinan biaya di fasilitas tujuan.\n4. Alternatif beserta risikonya: {{alternatif}}.\n5. Prognosis: {{prognosis}}. Perkiraan biaya: {{biaya}}.\nSaya memahami bahwa dalam keadaan gawat darurat tindakan penyelamatan jiwa bayi dapat dilakukan lebih dahulu dan penjelasan diberikan sesegera mungkin. Saya telah diberi kesempatan bertanya dan memahami penjelasan tersebut. Dengan ini saya menyatakan {{keputusan}} dilakukannya tindakan tersebut.',
JSON_ARRAY(
  JSON_OBJECT('key','diagnosis','label','Diagnosis / kondisi bayi (mis. asfiksia, gangguan napas, BBLR)','wajib',true),
  JSON_OBJECT('key','dasar_diagnosis','label','Dasar diagnosis (APGAR, pemeriksaan)','wajib',false),
  JSON_OBJECT('key','tindakan','label','Tindakan (resusitasi lanjutan / stabilisasi / rujukan)','wajib',true),
  JSON_OBJECT('key','indikasi','label','Indikasi tindakan / alasan rujukan','wajib',true),
  JSON_OBJECT('key','tujuan_rujukan','label','Fasilitas tujuan rujukan (bila dirujuk)','wajib',false),
  JSON_OBJECT('key','tata_cara','label','Tata cara','wajib',true),
  JSON_OBJECT('key','tujuan','label','Tujuan','wajib',true),
  JSON_OBJECT('key','risiko','label','Risiko & komplikasi khusus bayi ini','wajib',true),
  JSON_OBJECT('key','prognosis','label','Prognosis','wajib',true),
  JSON_OBJECT('key','alternatif','label','Alternatif & risikonya','wajib',true),
  JSON_OBJECT('key','biaya','label','Perkiraan biaya (mis. sesuai tarif RS / ditanggung penjamin)','wajib',true))),

('NEO_FOTOTERAPI', 'Persetujuan Tindakan Neonatus: Fototerapi', 'INFORMED',
'Saya yang bertanda tangan di bawah ini, selaku orang tua/wali dari {{nama_pasien}} (No. RM {{no_rm}}), menyatakan telah menerima penjelasan dari {{nama_dokter}} mengenai tindakan {{tindakan}} atas indikasi {{indikasi}}.\nPenjelasan yang saya terima meliputi:\n1. Tujuan dan tata cara fototerapi, yaitu penyinaran dengan lampu khusus untuk menurunkan kadar bilirubin (kuning) pada bayi, dengan mata bayi ditutup pelindung, pemantauan suhu, cairan, dan kadar bilirubin berkala, serta dukungan agar bayi tetap menyusu.\n2. Risiko dan efek samping, antara lain: kehilangan cairan (dehidrasi), perubahan suhu tubuh, ruam kulit, buang air besar lebih encer, iritasi mata bila pelindung terlepas, perubahan warna kulit menjadi kecokelatan (jarang), dan pemisahan sementara dari ibu. Risiko khusus yang telah dijelaskan: {{risiko}}.\n3. Kemungkinan diperlukan tindakan lanjutan (misalnya transfusi tukar) bila kadar bilirubin tetap tinggi atau terus meningkat; tindakan tersebut memerlukan persetujuan tersendiri.\n4. Alternatif beserta risikonya: {{alternatif}}.\n5. Prognosis: {{prognosis}}. Perkiraan biaya: {{biaya}}.\nSaya telah diberi kesempatan bertanya dan memahami penjelasan tersebut. Dengan ini saya menyatakan {{keputusan}} dilakukannya tindakan tersebut.',
JSON_ARRAY(
  JSON_OBJECT('key','diagnosis','label','Diagnosis (mis. hiperbilirubinemia neonatal) & kadar bilirubin','wajib',true),
  JSON_OBJECT('key','dasar_diagnosis','label','Dasar diagnosis (usia bayi dalam jam, faktor risiko)','wajib',false),
  JSON_OBJECT('key','tindakan','label','Tindakan (fototerapi konvensional / intensif)','wajib',true),
  JSON_OBJECT('key','indikasi','label','Indikasi','wajib',true),
  JSON_OBJECT('key','tata_cara','label','Tata cara (perkiraan lama, pemantauan)','wajib',true),
  JSON_OBJECT('key','tujuan','label','Tujuan','wajib',true),
  JSON_OBJECT('key','risiko','label','Risiko & efek samping khusus bayi ini','wajib',true),
  JSON_OBJECT('key','prognosis','label','Prognosis','wajib',true),
  JSON_OBJECT('key','alternatif','label','Alternatif (mis. observasi & pemeriksaan bilirubin berkala) & risikonya','wajib',true),
  JSON_OBJECT('key','biaya','label','Perkiraan biaya (mis. sesuai tarif RS / ditanggung penjamin)','wajib',true)));

-- -----------------------------------------------------------------------------
-- Ringkasan persalinan per kunjungan persalinan ibu (+ Robson, decision-to-incision SC)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS kia_persalinan_ringkas (
  id                    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  kunjungan_id          BIGINT UNSIGNED NOT NULL COMMENT 'Kunjungan persalinan ibu',
  pasien_id             BIGINT UNSIGNED NOT NULL COMMENT 'Pasien ibu',
  mulai_kala1_at        DATETIME     NULL COMMENT 'Mulai kala I (inpartu)',
  pembukaan_lengkap_at  DATETIME     NULL COMMENT 'Pembukaan lengkap = mulai kala II',
  lahir_bayi_at         DATETIME     NULL COMMENT 'Bayi (pertama) lahir = akhir kala II',
  lahir_plasenta_at     DATETIME     NULL COMMENT 'Plasenta lahir = akhir kala III',
  akhir_kala4_at        DATETIME     NULL COMMENT 'Akhir kala IV (±2 jam pascapersalinan)',
  paritas               TINYINT UNSIGNED NULL COMMENT 'Jumlah persalinan sebelumnya (0 = nulipara)',
  riwayat_sc            TINYINT UNSIGNED NULL COMMENT 'Jumlah SC sebelumnya',
  onset                 ENUM('SPONTAN','INDUKSI','SC_SEBELUM_PERSALINAN') NULL COMMENT 'Awal persalinan (Robson)',
  induksi_metode        JSON         NULL COMMENT 'Metode induksi: ["MISOPROSTOL","OKSITOSIN","BALON_KATETER","AMNIOTOMI","LAINNYA"]',
  jumlah_janin          TINYINT UNSIGNED NULL,
  presentasi            ENUM('KEPALA','SUNGSANG','LINTANG') NULL COMMENT 'LINTANG termasuk letak oblik',
  usia_gestasi_minggu   TINYINT UNSIGNED NULL,
  cara_persalinan       ENUM('SPONTAN','SPONTAN_PENYULIT','VAKUM','FORSEP','SC') NULL,
  indikasi_sc           VARCHAR(500) NULL,
  sc_kategori           TINYINT UNSIGNED NULL COMMENT 'Kategori urgensi SC 1–4',
  sc_keputusan_at       DATETIME     NULL COMMENT 'Waktu keputusan SC',
  sc_insisi_at          DATETIME     NULL COMMENT 'Waktu insisi kulit',
  perdarahan_ml         SMALLINT UNSIGNED NULL,
  robekan_perineum      TINYINT UNSIGNED NULL COMMENT '0 = utuh/tidak ada, 1–4 = derajat robekan',
  robson_group          VARCHAR(3)   NULL COMMENT 'Grup Robson 1, 2a, 2b, 3, 4a, 4b, 5–10 (NULL = data belum lengkap)',
  catatan               VARCHAR(1000) NULL,
  created_by            BIGINT UNSIGNED NULL,
  updated_by            BIGINT UNSIGNED NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_persalinan_kunjungan (kunjungan_id),
  KEY idx_persalinan_lahir (lahir_bayi_at),
  KEY idx_persalinan_robson (robson_group),
  CONSTRAINT fk_persalinan_kunjungan FOREIGN KEY (kunjungan_id) REFERENCES kunjungan(id),
  CONSTRAINT fk_persalinan_pasien    FOREIGN KEY (pasien_id) REFERENCES pasien(id),
  CONSTRAINT chk_persalinan_sc_kat   CHECK (sc_kategori IS NULL OR sc_kategori BETWEEN 1 AND 4),
  CONSTRAINT chk_persalinan_perineum CHECK (robekan_perineum IS NULL OR robekan_perineum BETWEEN 0 AND 4)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
