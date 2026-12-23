# Analisis Gap 2026 — SIMRS v2 terhadap Regulasi & Praktik Terbaru

**Tanggal analisis:** 6 November 2026 · **Lingkup:** RS umum/swasta/BUMN/TNI-Polri (tanpa keuangan
daerah: SIMKEUDA/SIBAJA/SIPD/BLUD) · **Pembaruan dari:** [ANALISIS-GAP.md](ANALISIS-GAP.md) (gap v1→v2)

**Metode.** (1) Membaca dokumen sistem (`docs/*.md`), registry menu (`backend/src/config/menus/*.js`),
modul & rute (`backend/src/modules/*`), 62 migrasi / 266 tabel (`backend/database/migrations/*.sql`),
seed formulir (`backend/database/seeds/form-templates*.js`), dan 145 halaman frontend
(`frontend/src/app/(app)/**`). (2) Riset web 2025–2026: regulasi, surat edaran, juknis, jurnal, dan
halaman vendor. (3) **Setiap status "Belum" sudah diverifikasi dengan grep ke kode** (kata kunci & nama tabel).
Bukti dicantumkan sebagai path file/menu.

**Keterangan status:** **Ada** = sudah memenuhi · **Sebagian** = ada tetapi belum lengkap atau masih manual ·
**Belum** = tidak ditemukan di kode · **Berlebih** = duplikasi atau tidak perlu · **Salah alur/model** =
ada tetapi bentuk atau alurnya tidak sesuai acuan.
**Prioritas:** **Wajib** (regulasi/kredensialing/akreditasi) · **Penting** (operasional) · **Nilai tambah**.

> ⚠️ Sebagian sumber 2026 adalah sumber sekunder (berita, blog vendor/konsultan). Butir yang belum
> terkonfirmasi dari teks resmi ditandai **(verifikasi)**. Cocokkan dengan JDIH Kemenkes / surat resmi
> BPJS sebelum dipakai sebagai dasar audit kepatuhan.

---

## 1. Ringkasan eksekutif

**Posisi umum.** SIMRS v2 sudah **sangat lengkap** dibanding SIMRS pasar (Khanza, SIMGOS, SaaS). Bridging
BPJS (VClaim 2.0, Antrean/WS RS, Aplicares, Apotek Online, iCare, E-Klaim INA-CBG/iDRG) dan SATUSEHAT
(siklus Encounter, ±20 jenis resource, KFA/LOINC/SNOMED) sudah ada. Begitu juga RL SIRS 6.3 (RL 3.1–5.3),
13 INM, IKP, PPI, eMAR/BCMA, CDSS, bank darah, CSSD, retensi RM, TTE BSrE, audit berantai hash, dan 2FA.
Karena itu, gap yang tersisa **bukan modul inti**. Gap ada pada **gelombang regulasi Juni–November 2026**
dan pada **kedalaman klinis & operasional** di beberapa unit.

**Gelombang regulasi 2026 yang belum terakomodasi penuh:**

1. **"No EMR, No Claim"**. SEB Kemenkes–Kemendagri–BPJS–BSSN (ditandatangani 30 Juli 2026) mengatur
   klaim elektronik bersumber RME terintegrasi SATUSEHAT. Tahap awal berlaku untuk bulan layanan Agustus 2026
   bagi RS yang siap, dan tahap penuh untuk bulan layanan **Juni 2027**. Syaratnya: NIK tervalidasi
   Dukcapil, **TTE tersertifikasi pada resume/ringkasan pulang**, dan dokumen klaim elektronik lewat
   E-Klaim. **Di v2, metode `file_upload` E-Klaim (berkas pendukung klaim) belum dipakai sama sekali**,
   dan TTE masih berupa unggah PDF manual.
2. **SE Dirjen Yankes YM.02.02/D/971/2026** (11 Maret 2026, sumber sekunder) menetapkan 5 modul
   SATUSEHAT wajib: Encounter, Condition, MedicationRequest/Dispense, Specimen, **ImagingStudy**.
   Sanksinya penurunan status akreditasi. v2 belum punya dashboard kepatuhan per modul. ImagingStudy
   juga bergantung pada DICOM Router/PACS yang belum diintegrasikan (tanpa DICOM MWL).
3. **PP 33/2026 Pelindungan Data Pribadi** (berlaku **16 Januari 2027**) mewajibkan ROPA, DPIA, layanan
   hak subjek data ≤ 3×24 jam, register insiden, dan DPO. v2 sudah kuat pada kontrol teknis (masking,
   log akses, BTG), tetapi **belum punya alur kepatuhan PDP** (ROPA, DPIA, permintaan salinan/akses RM).
4. **Rekredensialing FKRTL 2026** (BPJS) memberi skor pada RME penuh, TTE minimal untuk DPJP,
   *self security assessment*, PKS PDP pihak ketiga, bed KRIS (bobot 10%), ruang isolasi ≥ 10%, dan
   alokasi TT JKN. **KRIS di v2 dimodelkan sebagai "kelas"**, bukan atribut kepatuhan ruangan, sehingga
   skor ini tidak bisa dihitung dari sistem.
5. **Permenkes 6/2026 tentang Rumah Sakit** (berlaku 12 Juni 2026; mencabut PMK 82/2013 SIMRS & PMK
   1171/2011 SIRS). Ps. 74 mewajibkan semua kegiatan dicatat & dilaporkan lewat sistem yang terintegrasi
   SIKN, dan data harus diperbarui setiap ada perubahan (nakes, alkes, penutupan layanan, kapasitas TT).
   Masa penyesuaian sampai 12 Juni 2028.
6. **STARKES (KMK 1596/2024)** masih berlaku. Butir yang belum ada di v2: **MPP (Manajer Pelayanan
   Pasien)**, **prosedur downtime SIMRS (MRMIK 13.1)**, **PPRA** (AWaRe, persetujuan antibiotik
   *Reserve*, kuantitas penggunaan), serta pelaporan PROGNAS (SIGIZI, PKBRS).

**10 gap teratas** (rincian di §2, backlog di §4):

| # | Gap | Dampak |
|---|---|---|
| 1 | E-Klaim `file_upload` + dokumen klaim elektronik otomatis | Klaim JKN tertunda saat tahap penuh Juni 2027 |
| 2 | TTE terintegrasi pada alur pulang/resume (tanpa unduh–unggah) | Syarat SEB 2431/2026 & skor kredensialing |
| 3 | Dashboard kepatuhan 5 modul SATUSEHAT + ImagingStudy (DICOM MWL/Router) | Risiko sanksi akreditasi (SE 971/2026) |
| 4 | Alur kepatuhan PDP (ROPA, DPIA, hak subjek data, register insiden) | Denda s.d. 2% pendapatan (PP 33/2026 Ps. 185) |
| 5 | KRIS sebagai atribut kamar + 12 kriteria + alokasi TT JKN/isolasi | Skor rekredensialing & kesiapan KRIS |
| 6 | Mode downtime & log gangguan | MRMIK 13.1 + bukti pengecualian PDF di SEB |
| 7 | MPP / case management + discharge planning sejak admisi | Elemen STARKES |
| 8 | Alergi terstruktur (kini teks bebas `pasien.alergi`) | Keamanan obat, CDSS, AllergyIntolerance SATUSEHAT |
| 9 | Keselamatan obat: LASA, formularium RS & restriksi, PPRA/AWaRe, MESO | STARKES PKPO/PROGNAS, Permenkes 72/2016 |
| 10 | ICU/HCU flowsheet & bed management lanjut (daftar tunggu, housekeeping) | Operasional unit kritis & alur pasien |

Ada juga **3 perbaikan cepat (S)** yang ditemukan saat verifikasi kode:

- INM "pelaporan hasil kritis" masih memakai proksi waktu validasi, padahal kolom `kritis_lapor_at` sudah ada.
- RL 3.3 mengisi DOA = 0, padahal `triase.data.doa` sudah tercatat.
- Halaman demo `/sistem/demo-media` ikut terbit di build produksi.

---

## 2. Tabel gap per area

Kolom: **Item** · **Sumber/dasar** · **Status** · **Bukti di SIMRS v2** · **Prioritas** · **Rekomendasi**.
Kode sumber [S#] mengacu ke daftar sumber di §5.

### 2.1 Pendaftaran & MPI

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Identitas berbasis NIK, IHS, bayi via NIK ibu | Permenkes 24/2022 [S5]; SATUSEHAT | Ada | `pasien.nik/ihs_number`; SATUSEHAT.md §3 (Patient bayi) | — | — |
| Variabel identitas KMK 1423/2022 (WNA, domisili, telepon rumah) | KMK 1423/2022 [S20] | Ada | migrasi `176_pasien_kmk1423.sql` | — | — |
| NIK **tervalidasi Dukcapil** sebagai identitas tunggal klaim | SEB 2431/2026 [S1][S2] | Sebagian | adapter `modules/dukcapil` (menunggu PKS) | Wajib | Ajukan PKS Dukcapil. Sambil menunggu, simpan **sumber validasi NIK** per pasien (Dukcapil/VClaim/SATUSEHAT + waktu) dan jadikan butir audit pra-klaim |
| Deteksi & gabung pasien ganda | MRMIK 6 (satu No. RM) [S9] | Ada | `pasien-gabung/gabung.similar.js`, menu Gabung Pasien Ganda | — | — |
| Validasi biometrik JKN (FRISTA/sidik jari; RI ≥ 17 th sadar sejak 24-02-2025) | BPJS [S13][S14] | Sebagian | `bpjs/vclaim.routes.js:390–400`, `features/bpjs/fingerprint-status.tsx` (cek status + pertanyaan acak) | Wajib | Tambah **aturan peringatan/blokir** penerbitan SEP RI tanpa validasi biometrik (dengan pengecualian beralasan) + laporan kepatuhan biometrik harian per loket |
| Antrean online Mobile JKN, check-in, kuota per jadwal | BPJS Antrean RS; berita 1-8-2026 [S15] (verifikasi cakupan) | Ada | `bpjs/antrean-online.routes.js`, WS RS `/checkin` | — | Pantau rasio booking vs walk-in di dashboard |
| Surat kontrol digital (penghentian surat kontrol manual) | BPJS Jakut 1-9-2026 (regional) [S16] | Ada | menu Rencana Kontrol & SPRI (VClaim) | — | — |
| Jam lahir bayi | RL 4.1 (kelompok umur jam) [S12] | Belum | `pasien.tanggal_lahir DATE`; SATUSEHAT.md §6 catatan RL 4.1 | Penting | Tambah `pasien.jam_lahir`, isi otomatis dari catatan persalinan (`kia_neonatal`) |
| Pra-admisi / daftar tunggu rawat inap & operasi elektif | Praktik bed management [S31] | Belum | tidak ada tabel daftar tunggu (grep `waiting|daftar tunggu` = 0) | Penting | Tabel `rencana_rawat` (SPRI → antrean bed → admisi) yang terhubung ke jadwal operasi |

### 2.2 Rawat Jalan

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| RME RJ lengkap (TTV/NEWS2, asesmen dinamis, CPPT, ICD, tindakan, order, resep, surat) | Permenkes 24/2022 | Ada | `modules/rme`, `/kunjungan/[id]` | — | — |
| PRMRJ | STARKES | Ada | form `PRMRJ` (140_klinis_lanjut_2_form.sql) | — | — |
| Konsul antarpoli → ServiceRequest konsultasi SATUSEHAT | SATUSEHAT playbook RJ | Sebagian | `modules/konsul`; SATUSEHAT.md "Belum dikirim: ServiceRequest konsultasi" | Penting | Kirim ServiceRequest (SNOMED 11429006) saat konsul dibuat, dan jawaban konsul sebagai bagian Encounter |
| Waktu tunggu RJ (INM) | PMK 30/2022 [S10] | Ada | `mutu/inm-auto.js` (TaskID 3→4) | — | — |
| Kemoterapi (regimen, BSA, siklus, verifikasi farmasi klinis) | Apotek Online kemoterapi; praktik onkologi | Belum | INTEGRASI-WAJIB.md §3 "Tidak dibangun" | Penting | Modul regimen + order set siklus yang terhubung ke Apotek Online KDJNSOBAT=3 |
| Telekonsultasi / telemedisin | PP 28/2024 (telemedisin, mis. Ps. 561 menurut ringkasan) [S21]; Permenkes 20/2019 | Belum | grep `telemedi` = 0 | Nilai tambah | Telekonsultasi pasca-kontrol non-JKN lewat portal (video pihak ketiga + RME + e-resep + bayar online) |
| Analitik no-show & overbooking | Praktik antrean | Belum | grep `no.?show` = 0 | Nilai tambah | Tandai booking tidak hadir (TaskID 99/tanpa check-in) dan tampilkan laporan per dokter |

### 2.3 Gawat Darurat (IGD)

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Triase 5 level, DOA, sarana transportasi | Playbook SATUSEHAT IGD | Ada | tabel `triase`, `satusehat/bundle.builder.js:1017` | — | — |
| Pendaftaran cepat tanpa identitas (Mr. X) | Praktik IGD | Ada | `core/standar/teks.js:55` | — | — |
| Triase sebelum registrasi; waktu **tiba** terpisah dari waktu daftar | Permenkes 47/2018 Kegawatdaruratan (response time) | Salah alur (ringan) | triase dikunci ke `kunjungan_id`; tidak ada `waktu_tiba` (grep = 0) | Penting | Tambah `kunjungan.waktu_tiba` (diisi triase/satpam) dan hitung response time tiba→triase→dokter |
| LOS IGD / *boarding* (menunggu kamar) | Praktik mutu IGD | Belum | tidak ada metrik | Penting | Laporan LOS IGD dan waktu keputusan rawat → masuk kamar |
| RL 3.3 DOA | Juknis SIRS 6.3 [S12] | Salah alur | `pelaporan/rl.service.js:491` mengisi DOA = 0, padahal `triase.data.doa` tercatat | Wajib | Hitung DOA L/P dari `triase.data.doa` (perbaikan cepat) |
| Aktivasi tim reaksi cepat / *code blue* dari NEWS2 | STARKES (pelayanan pasien risiko tinggi) | Belum | NEWS2 hanya dihitung & dicetak (`rme/ews.js`, `dokumen/module.js:173`) | Penting | Notifikasi realtime ke perawat penanggung jawab & tim RRT bila skor ≥ ambang, dengan log respons |

### 2.4 Rawat Inap, Bed Management & KRIS

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Bed board, admisi, pindah bed, segmen tarif kamar | — | Ada | `rawat-inap.routes.js` (bed-board, admit, pindah-bed) | — | — |
| Aplicares & SIRANAP otomatis saat bed berubah | Juknis RS Online v3 | Ada | `bpjs/aplicares.js`, `modules/siranap` | — | — |
| **KRIS sebagai kepatuhan ruangan** (12 kriteria, maks. bed/kamar, sekat, KM dalam, outlet O₂, pemisahan jenis kelamin/usia/infeksi) | Perpres 59/2024 Ps. 46A & 103B [S7]; implementasi masih menunggu revisi Perpres (s.d. Mar 2026: 57,28% RS memenuhi) [S8] | **Salah model** | KRIS dimasukkan ke master `kelas` (`001_schema.sql:247`). Tabel `kamar` hanya punya `is_isolasi` | Wajib | Pisahkan: `kelas` = kelas tarif/hak. Tambah `kamar.kris_status` + tabel `kamar_kris_kriteria` (12 butir, bukti foto, tgl verifikasi) + kapasitas maks. Aplicares/SIRANAP membaca atribut ini |
| Rasio isolasi ≥ 10% TT & alokasi TT JKN (swasta ≥ 60%) | Rekredensialing FKRTL 2026 [S2] | Belum | tidak ada `alokasi_jkn` di `tempat_tidur` | Wajib | Kolom `tempat_tidur.alokasi_jkn` + laporan skor sarana tempat tidur |
| Housekeeping & *turnaround* bed | Praktik bed management [S31] | Sebagian | status `DIBERSIHKAN` saja (`tempat_tidur.status`) | Penting | Tugas kebersihan (mulai/selesai/petugas) dan metrik waktu kosong→siap |
| Estimasi pulang & waktu **order pulang** vs keluar ruangan | Praktik alur pasien | Belum | `kunjungan.waktu_selesai` saja | Penting | `rencana_pulang_tgl`, `order_pulang_at`, `keluar_ruang_at` untuk metrik *discharge before noon* |
| **MPP / case manager** (skrining, asesmen, implementasi, discharge planning) | STARKES KMK 1596/2024 [S9] | Belum | grep `mpp|manajer pelayanan|case manager` = 0 | Wajib | Form MPP A/B + worklist MPP + tautan ke `RENCANA_PULANG` & klaim (LOS vs tarif) |
| Visite DPJP & kehadiran dokter | INM visite | Ada | `modules/visite` | — | — |
| Integrasi nurse call | Fitur SIMRS pasar [S27] | Belum | grep `nurse.?call` = 0 | Nilai tambah | Adapter event (MQTT/HTTP) dari perangkat nurse call ke bed board & log respons |

### 2.5 Kamar Operasi (OK)

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Jadwal + Mobile JKN, WHO Surgical Safety Checklist (incl. penandaan lokasi), laporan operasi & anestesi, INM 4/6 | WHO SSC [S30]; INM | Ada | `jadwal_operasi`, `laporan_operasi`, `kamar-operasi/module.js:49` | — | — |
| Checklist pra-bedah serah terima ruangan → OK | STARKES | Sebagian | form umum `TRANSFER_SBAR` | Penting | Template "Checklist Pra-Operasi" (puasa, consent, darah, penandaan, alat bantu) dengan tanda tangan serah terima |
| Utilisasi OK (mulai tepat waktu, turnover, pembatalan) | Praktik manajemen OK | Belum | tidak ada laporan (grep `utilisasi` = 0 relevan) | Penting | Laporan dari `mulai_at/selesai_at/status` |
| Ketertelusuran set CSSD → operasi/pasien | Recall sterilisasi (CSSD) | Sebagian | `276_cssd.sql` tanpa `jadwal_operasi_id/pasien_id` | Penting | Scan label set saat time-out → simpan relasi set↔operasi, sehingga recall menunjukkan pasien terdampak |
| Implan (lot/UDI) | Keamanan alkes | Salah model (ringan) | `laporan_operasi.implan VARCHAR(500)` | Nilai tambah | Tabel `implan_pasien` (barang, lot, UDI, kedaluwarsa) yang terhubung ke stok |

### 2.6 ICU / HCU

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Kriteria masuk/keluar ICU | STARKES | Ada | form `KRITERIA_MASUK_ICU/KELUAR_ICU` | — | — |
| Jenis unit HCU/NICU/PICU/VK/perinatologi/jiwa | KRIS tidak berlaku untuk intensif, perinatal, jiwa [S7]; SIRANAP | Salah model | `unit.jenis` hanya `ICU`, `RAWAT_INAP`, … (100_logistik.sql:17, 130_…) | Penting | Perluas enum. Jenis ini dikecualikan dari penilaian KRIS & dipetakan ke `id_tt` SIRANAP |
| ICU flowsheet (TTV per jam, ventilator, balans cairan, titrasi drip) | Praktik ICU / HIS internasional | Belum | grep `balans|flowsheet|ventilator` hanya PPI/seed | Penting | Lembar observasi intensif terstruktur (grid per jam) + perhitungan balans 24 jam |
| Skor keparahan (SOFA/APACHE II/qSOFA) | Praktik ICU; data severity | Belum | grep `apache|sofa` = 0 | Nilai tambah | Kalkulator skor dari data TTV/lab yang otomatis terisi |
| Surveilans VAP/IADP | PPI | Ada | `modules/ppi` | — | — |

### 2.7 Penunjang (Lab/Rad/PA/Mikro/BDRS)

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Order → sampel → hasil → validasi, nilai kritis, LIS (HMAC) | — | Ada | `modules/penunjang`, `modules/lis` | — | — |
| Dokumentasi lapor nilai kritis (penerima, baca ulang) | SKP 2, INM | Ada | migrasi `191_audit_form_lapor_kritis.sql` | — | — |
| INM hasil kritis memakai waktu lapor yang terdokumentasi | PMK 30/2022 [S10] | Salah alur | `mutu/inm-auto.js:85–98` memakai `waktu_selesai`, tidak memakai `kritis_lapor_at` | Wajib | Ganti rumus: `kritis_lapor_at − MIN(hasil kritis)` ≤ 30 menit (perbaikan cepat) |
| **ImagingStudy SATUSEHAT** (DICOM Router), DICOM MWL ke modalitas | SE 971/2026 (5 modul wajib) [S3] | Sebagian | ACSN dikirim (`satusehat/bundle.builder.js:386`); PACS hanya tautan viewer (`core/integrasi.js:138`); grep `worklist|mwl|imagingstudy` = 0 implementasi | Wajib | Integrasi MWL (HL7 ORM / DICOM MWL lewat broker) agar ACSN sama di modalitas. Dokumentasikan instalasi DICOM Router dan pantau ImagingStudy per order |
| HL7 v2 / ASTM gateway (alat & middleware umum) | IHE LTW/SWF [S29] | Belum | LIS hanya JSON proprietari (`lis` routes) | Penting | Gateway HL7 v2 ORM/ORU (MLLP) → API LIS internal |
| PA, mikrobiologi + antibiogram, endoskopi | — | Ada | `/patologi-anatomi`, `/mikrobiologi/antibiogram`, `/endoskopi` | — | — |
| BDRS (crossmatch, transfusi, reaksi) | — | Ada | `modules/bank-darah` | — | — |

### 2.8 Farmasi, formularium & e-resep

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| E-resep → telaah → siapkan → serah (PIO), FEFO, rekonsiliasi, eMAR/BCMA, CDSS | Permenkes 72/2016 | Ada | `farmasi.routes.js:107–111`, `modules/emar`, `modules/cdss` | — | — |
| Apotek Online (PRB/kronis 23 hari/kemoterapi), antrean farmasi TaskID 6–7 | BPJS; indikator kepatuhan FKRTL 2026 (integrasi Apotek Online) [S17] | Ada | BPJS.md (Apotek Online) | — | — |
| Formularium RS (status, restriksi FORNAS, usulan obat non-formularium) | Permenkes 72/2016; INM Fornas | Sebagian | hanya `barang.is_fornas` & cetak formularium (`dokumen/module.js:275`) | Wajib | `formularium_rs` (status, restriksi peresepan maks., spesialis berwenang) + alur permintaan non-formularium ber-persetujuan KFT |
| Obat **LASA** / NORUM + *tall-man lettering* | STARKES SKP 3 | Belum | `barang` hanya `high_alert` (140_klinis_lanjut.sql); grep `\blasa\b` = 0 | Wajib | Flag `lasa` + pasangan LASA, tampil di resep, eMAR & label |
| **PPRA**: kategori AWaRe, persetujuan antibiotik *Reserve*, DDD/100 hari rawat, Gyssens | Permenkes 28/2021 [S22]; PROGNAS PPRA [S11] | Sebagian | hanya antibiogram (`penunjang/hasil-lanjut.service.js:169`); tabel `antibiotik` tanpa AWaRe | Wajib | `barang.aware` (pakai klasifikasi nasional), alur persetujuan Reserve (PPRA), laporan kuantitas DDD dan formulir evaluasi kualitatif |
| Pelaporan efek samping obat (MESO / e-MESO BPOM) | Permenkes 72/2016 (farmasi klinis) [S24] | Belum | grep `meso` = 0 (`efek samping` hanya untuk KB) | Penting | Form ESO (Naranjo) dari eMAR/CPPT + ekspor format e-MESO |
| PTO / visite apoteker, UDD, dispensing steril/sitostatika | Permenkes 72/2016 | Belum | grep `pemantauan terapi|unit dose|aseptik` = 0 | Penting | Catatan PTO terstruktur. UDD RI (penyiapan per jadwal eMAR, retur otomatis) |
| SIPNAP | Permenkes 3/2015 | Ada (ekspor) | `GET /surveilans/ekspor/sipnap` | — | — |

### 2.9 Gizi

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Skrining MST/NRS-2002/STRONGkids, ADIME, order diet, distribusi, etiket, sisa makanan | SPM gizi; STARKES | Ada | `modules/gizi`, SPESIFIKASI-MENU §3.3 | — | — |
| NutritionOrder SATUSEHAT | Playbook RJ | Ada | SATUSEHAT.md (NutritionOrder) | — | Lengkapi pemetaan subset DIET |
| Pelaporan PROGNAS gizi (SIGIZI: gizi buruk/stunting) | STARKES PROGNAS [S11] | Belum | grep `stunting|sigizi` = 0 (RL 3.7 hanya menghitung gizi buruk) | Wajib | Register kasus gizi buruk/stunting anak + ekspor isian SIGIZI |

### 2.10 Rehabilitasi Medik

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Asesmen SpKFR, program, sesi, evaluasi, formulir KFR, RL 3.13 | — | Ada | `modules/rehab-medik`, `rl3-kegiatan.js` | — | — |
| *Episode of care* untuk layanan berseri (KFR, HD) & SEP berulang | Praktik klaim JKN | Sebagian | per kunjungan; tidak ada entitas episode | Nilai tambah | Entitas `episode` (EpisodeOfCare FHIR) untuk rekap program & klaim |

### 2.11 Rekam Medis, Koding & Retensi

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| ICD-10/ICD-9-CM + aturan WHO, impor ICD-10-IM iDRG | MRMIK 9; iDRG | Ada | `master/icd.rules.js`, BPJS.md (Master ICD) | — | — |
| Kelengkapan RM untuk klaim | MRMIK 7 | Ada | `klaim/klaim.audit.js` | — | — |
| Pengkajian RM tahunan (sampel, akurasi/keterbacaan/kelengkapan) | MRMIK 12 [S9] | Sebagian | grep `analisis kuantitatif|kualitatif` = 0 | Penting | Modul audit sampel RM (instrumen kuantitatif-kualitatif, skor per unit/DPJP) |
| **TTE tersertifikasi pada resume/ringkasan pulang**, terintegrasi alur | SEB 2431/2026 [S1][S2]; Permenkes 24/2022 Ps. 31 | Sebagian | `modules/tte`: PDF diunggah manual (INTEGRASI-WAJIB.md §2.3 "cetak → Simpan sebagai PDF → unggah") | Wajib | PDF resume dirender server dari `RESUME_MEDIS` → tanda tangan DPJP satu klik (BSrE/PSrE) → dilampirkan otomatis ke klaim. Blok `claim_final` bila belum ber-TTE |
| Retensi & pemusnahan, tracer berkas | Permenkes 24/2022 Ps. 39 | Ada | `modules/retensi-rm` | — | — |
| **Pelepasan informasi / salinan RM** (pasien, kuasa, asuransi, penegak hukum) | Permenkes 24/2022 (isi RM milik pasien); PP 33/2026 (akses/salinan ≤ 3×24 jam) [S6] | Belum | grep `salinan rekam|pelepasan informasi` = 0 | Wajib | Alur permintaan → verifikasi identitas/kuasa → persetujuan → rilis (watermark, log) dengan pemantau tenggat |
| **Prosedur downtime** (terencana/tidak) | MRMIK 13.1 [S9]; pengecualian PDF di SEB (bukti gangguan) [S2] | Belum | grep `downtime` hanya alat | Wajib | Log gangguan (mulai/selesai/sebab/bukti provider), snapshot read-only berkala (sensus pasien, alergi, obat aktif), formulir kertas resmi, mode **input susulan** bertanda |
| Saran koding berbantuan AI (manusia tetap memutuskan) | Praktik RS 2025–2026 [S28] | Belum | grep `llm|ai` = 0 relevan | Nilai tambah | Mesin saran kode + skor keyakinan, wajib dikonfirmasi koder, diaudit. Lakukan DPIA dulu (PP 33/2026 menjadikan AI pemicu DPIA) |

### 2.12 Keuangan, Kasir, Akuntansi & Klaim (JKN, asuransi, iDRG)

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Kasir, deposit, QRIS/payment gateway, kontrak & tagihan penjamin | — | Ada | `/kasir`, `/kasir/deposit`, `/kasir/pembayaran-online`, `/kontrak-penjamin` | — | — |
| E-Klaim INA-CBG + opsi alur iDRG | KMK 177/2026 (uji coba iDRG) [S18]; PMK 3/2023 | Ada | `klaim/klaim.service.js:279–362`, BPJS.md | — | Pantau penetapan tarif iDRG |
| **E-Klaim `file_upload`/`file_get`/`file_delete`** (berkas pendukung: resume_medis, ruang_rawat, laboratorium, radiologi, penunjang_lain, resep_obat, tagihan, kartu_identitas, dokumen_kipi, lain_lain) | Manual WS E-Klaim 5.8 §"Upload file" [S19]; SEB 2431/2026 [S1] | **Belum** | metode yang dipakai hanya `new_claim, set_claim_data, grouper, claim_final, send_claim_individual, reedit_claim` (grep) | Wajib | Generator berkas otomatis dari RME/billing → `file_upload` per `file_class`. Tambah `get_claim_status`/`claim_print` untuk rekonsiliasi |
| Selisih biaya naik kelas JKN | Perpres 82/2018 Ps. 51; PMK 51/2018 | Sebagian | `bpjs.payload.js:640–643` mengisi `upgrade_class_*`, `add_payment_pct` kosong; billing pasien tidak menghitung | Penting | Hitung selisih dari hasil grouper per kelas (dan batas VIP) → item tagihan pasien, isi `add_payment_pct` |
| Audit pra-klaim, aging, CMI | — | Ada | BPJS.md (Klaim JKN) | — | Tambah butir: NIK tervalidasi, TTE resume, berkas terunggah |
| Akuntansi SAK EP, unit cost, laporan tahunan Kemenkes | Permenkes 6/2026 Ps. 72–73 | Ada | `/akuntansi/*`, `akuntansi/unit-cost.js` | — | — |
| Jasa pelayanan berbasis aturan (indeks/poin, tim) | Praktik remunerasi RS | Sebagian | `penggajian/periode.js:127` (persentase komponen jaspel tarif) | Penting | Aturan distribusi per tim/peran/indeks + simulasi |
| Klaim asuransi swasta / TPA (eligibilitas, e-claim) | Praktik RS swasta | Belum | grep `admedika|tpa` = 0 | Nilai tambah | Adapter eligibilitas & kirim klaim TPA, mulai dari mitra terbesar |
| Anggaran/RKAP & pengendalian anggaran | Praktik RS swasta | Belum | grep `anggaran|budget` di akuntansi = 0 | Nilai tambah | Anggaran per pusat biaya + realisasi vs anggaran |

### 2.13 Logistik, Aset & IPSRS

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| PR→PO→penerimaan→hutang, ABC-VEN, gudang, permintaan unit | — | Ada | `/logistik/*` | — | — |
| Inventaris, pemeliharaan & kalibrasi alat | STARKES MFK | Ada | `/alat`, `/alat/perbaikan` | — | — |
| ASPAK & pembaruan data alkes (Ps. 74) | Permenkes 31/2018; Permenkes 6/2026 Ps. 74 [S4] | Sebagian | ekspor `/surveilans/ekspor/aspak` | Wajib | Penanda "perlu dilaporkan" saat alat masuk/keluar/rusak + riwayat pelaporan |
| Sarana gedung & utilitas (listrik, air, gas medis, genset), limbah B3 (manifest), K3/APAR | STARKES MFK | Belum | INTEGRASI-WAJIB.md §3 "Sarana gedung/utilitas belum"; grep `limbah|genset|apar` = 0 relevan | Penting | Modul IPSRS sarana: jadwal inspeksi, log utilitas, neraca & manifest limbah B3 |
| Laundry/linen | Fitur SIMRS pasar | Belum | INTEGRASI-WAJIB.md §3 | Nilai tambah | Siklus linen kotor→cuci→distribusi per ruangan |

### 2.14 SDM

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Pegawai, kredensial (STR seumur hidup), jadwal, presensi, cuti, lembur, payroll TER + BPJS | UU 17/2023; PMK 168/2023 | Ada | `sdm_kredensial.berlaku_sampai NULL = seumur hidup` (090_sdm.sql) | — | — |
| Pembaruan data tenaga (SISDMK / RL 2) | Permenkes 6/2026 Ps. 74 [S4]; Juknis SIRS 6.3 | Belum | tidak ada ekspor SISDMK | Wajib | Ekspor format isian SISDMK + penanda perubahan (masuk/keluar/mutasi) |
| Duplikasi data nakes vs pegawai (STR/SIP di dua tempat) | Satu sumber kebenaran | Salah model | `nakes.no_str/no_sip/sip_berlaku` dan `sdm_kredensial` | Penting | Jadikan `sdm_kredensial` sumber, `nakes` membaca view, pengingat SIP dari satu tempat |
| SKP/Plataran Sehat (syarat perpanjangan SIP) | UU 17/2023 | Belum | grep `skp|plataran` = 0 relevan | Nilai tambah | Rekap SKP per nakes dari diklat |

### 2.15 Mutu, Keselamatan Pasien & PPI

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| 13 INM, indikator RS/unit, IKP, manajemen risiko, kepuasan & komplain | PMK 30/2022 [S10]; Permenkes 6/2026 Ps. 67–68 | Ada | `/mutu`, `/mutu/insiden`, `/mutu/risiko`, `/kepuasan` | — | — |
| Pelaporan INM (mutufasyankes) & IKP nasional | INTEGRASI-WAJIB.md #19 | Sebagian (input manual) | tidak ada ekspor format portal | Penting | Ekspor sesuai kolom portal + jejak "sudah dilaporkan" per bulan |
| PPI: HAIs, kebersihan tangan, APD, audit bundle | STARKES PPI | Ada | `modules/ppi` | — | — |
| Survei budaya keselamatan | STARKES PMKP | Sebagian | `survei_template` generik | Nilai tambah | Template survei budaya keselamatan baku + analisis per dimensi |
| Audit klinis / audit medis | STARKES PMKP | Belum | grep `audit klinis|audit medis` = 0 | Nilai tambah | Modul audit klinis berbasis clinical pathway (`pathway_pasien`) |

### 2.16 Pelaporan (RL, INM, surveilans, PROGNAS)

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| RL 3.1–3.19, 4.1–4.3, 5.1–5.3 (SIRS 6.3) | Juknis SIRS 6.3 [S12] | Ada | `pelaporan/rl*.js` | — | Perbaiki DOA (2.3) |
| SIRANAP/RS Online v3 | Juknis RS Online v3 | Ada | `modules/siranap` | — | Tambah status **penutupan layanan sementara** (Ps. 74) |
| SITB, SIHA, SKDR, MPDN | Perpres 67/2021; Permenkes 23/2022; dst. | Sebagian (adapter menunggu juknis) | `modules/surveilans` | Wajib | Tetap pakai "dilaporkan manual + no. registrasi" sambil menunggu juknis |
| PROGNAS: SIGIZI, PKBRS (SIGA), PPRA | STARKES PROGNAS (harus 100%) [S11] | Belum | grep `sigizi|siga|pkbrs` = 0 | Wajib | Paket laporan PROGNAS (lihat 2.8, 2.9) + ekspor KB dari `kia_kb` |
| Laporan keuangan tahunan diaudit ke Kemenkes | Permenkes 6/2026 Ps. 73 | Ada | SPESIFIKASI-MENU §3.7 | — | — |

### 2.17 Integrasi Eksternal

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| SATUSEHAT (Encounter, Condition, Observation, Procedure, ServiceRequest, Specimen, DiagnosticReport, MedReq/Disp, AllergyIntolerance, Composition, Immunization, dll.) | Permenkes 24/2022; SE 971/2026 [S3] | Ada | SATUSEHAT.md §3 | — | — |
| **Dashboard kepatuhan 5 modul wajib** (per bulan/unit, target, alarm) | SE 971/2026 [S3] | Belum | menu SATUSEHAT hanya antrean & status per kunjungan | Wajib | Halaman "Kepatuhan SATUSEHAT": % kunjungan dengan Encounter/Condition/MedReq-Disp/Specimen/ImagingStudy terkirim + daftar kekurangan |
| Resource tambahan (pemeriksaan fisik terstruktur, riwayat keluarga, RiskAssessment, Goal, konsul, ekstensi Encounter RJ v7) | Playbook SATUSEHAT | Belum | SATUSEHAT.md "Belum dikirim" | Penting | Ubah field formulir asesmen kunci menjadi berkode lalu petakan |
| **SATUSEHAT Rujukan / SISRUTE** (profil kompetensi, notifikasi rujukan masuk) | Permenkes 16/2024; implementasi 2026 [S25][S26] | Belum (menunggu juknis) | INTEGRASI-WAJIB.md #6; `modules/rujukan` (5 endpoint) | Wajib | Siapkan feed kompetensi (ICD-9-CM, spesialis aktif, kapasitas ICU/NICU/OK/VK) dan inbox rujukan masuk. Aktifkan saat juknis terbit |
| BPJS (VClaim, Antrean, Aplicares, Apotek, iCare) | Katalog BPJS | Ada | BPJS.md | — | — |
| API M2M berbasis FHIR antar RME–TTE–SATUSEHAT–E-Klaim–VClaim | SEB 2431/2026 [S2] | Sebagian | FHIR hanya keluar ke SATUSEHAT | Penting | Lapisan FHIR R4 baca-saja internal (Patient, Encounter, Composition, DocumentReference) [S29] |
| Dukcapil, TTE PSrE komersial | — | Sebagian (adapter) | `modules/dukcapil`, `tte.adapters.js` | Wajib | Selesaikan PKS/kontrak |

### 2.18 Portal Pasien & Engagement

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Portal PWA (OTP, booking non-JKN, antrean, riwayat, hasil, tagihan, surat), izin WA/email | UU PDP (persetujuan) | Ada | `portal/module.js` (`/preferensi izin_wa/izin_email`) | — | — |
| Permintaan salinan/ringkasan RM & hak subjek data dari portal | PP 33/2026 [S6] | Belum | tidak ada endpoint | Wajib | Formulir permintaan → alur 2.11 (pelepasan informasi) |
| Telekonsultasi, pengingat minum obat, materi edukasi | Fitur SIMRS pasar [S27] | Belum | — | Nilai tambah | Bertahap setelah P1 |
| Data pasien di SATUSEHAT Mobile | Ekosistem SATUSEHAT | Sebagian (tidak langsung) | data terkirim ke SATUSEHAT | — | Informasikan kepada pasien di portal |

### 2.19 Manajemen & BI Dashboard

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Dashboard eksekutif, mutu, SDM, BPJS | — | Sebagian | `dashboard` hanya `GET /ringkasan` (1 endpoint) | Penting | Data mart harian (tabel agregat) + drill-down per unit/DPJP/penjamin |
| KPI regulasi 2026 (skor rekredensialing BPJS, cakupan SATUSEHAT, % resume ber-TTE, % klaim elektronik) | [S2][S3] | Belum | — | Wajib | Satu halaman "Kepatuhan Regulasi" untuk direksi |
| Case-mix/CMI & margin per grup INA-CBG/iDRG | Transisi iDRG [S18] | Sebagian | proksi CMI di klaim (BPJS.md) | Penting | Analisis tarif RS vs tarif klaim per grup & DPJP |
| Prediksi (kebutuhan bed, LOS) | HIS internasional | Belum | grep `forecast|prediksi` = 0 relevan | Nilai tambah | Mulai dari tren musiman sederhana |

### 2.20 Keamanan & Privasi

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| 2FA, RBAC berjenjang, pembatasan unit, BTG, masking, log akses RM, audit hash berantai, backup terenkripsi | Permenkes 24/2022; ISO 27001 | Ada | KEAMANAN.md §2–5 | — | — |
| **ROPA, DPIA, register insiden PDP (3×24 jam), layanan hak subjek data (3×24 jam), DPO** | UU 27/2022; **PP 33/2026, berlaku 16-01-2027** [S6] | Belum (hanya prosedur di dokumen) | KEAMANAN.md §3.3/§4 (prosedural); grep `ropa|dpia|subjek data` = 0 | Wajib | Modul "Pelindungan Data": register pemrosesan, DPIA ber-versi, tiket permintaan subjek dengan SLA, register insiden + templat notifikasi |
| Register PKS prosesor pihak ketiga (vendor, PG, WA, cloud) | Rekredensialing 2026 (kriteria PKS PDP) [S2] | Belum | — | Wajib | Daftar prosesor + dokumen PKS + masa berlaku, terhubung ke Konsol Integrasi |
| *Self security assessment* / pentest pihak ketiga | Rekredensialing 2026 [S2] | Belum | KEAMANAN.md tanpa pentest | Wajib | Asesmen berkala (OWASP ASVS) + laporan, simpan bukti |
| Pengiriman log ke SIEM | ISO 27001 A.8.15–16 | Sebagian | log JSON terstruktur (`middlewares/request-context.js:9`) | Penting | Konfigurasi forwarder + aturan peringatan |
| Kepatuhan PSE Komdigi | PP 71/2019 | Sebagian (checklist) | KEAMANAN.md §7 | Wajib | Tampilkan kebijakan privasi & kontak DPO di portal |

### 2.21 Infrastruktur & Operasi

| Item | Sumber/dasar | Status | Bukti | Prioritas | Rekomendasi |
|---|---|---|---|---|---|
| Ketersediaan tinggi (replikasi MySQL, failover), RPO/RTO terdefinisi | MRMIK 2.2/5 (backup off-site) [S9] | Belum | ARSITEKTUR.md: 1 API + 1 MySQL; grep `replica|failover` = 0 | Penting | Replika baca + prosedur failover teruji, target RPO ≤ 15 menit / RTO ≤ 4 jam |
| Observabilitas (metrik, alerting, uptime) | Praktik operasi | Sebagian | hanya `GET /health` (`app.js:53`) | Penting | Endpoint metrik (latensi, antrean integrasi, worker) + pemantau eksternal |
| Artefak deploy & CI (container/IaC, pipeline uji) | Praktik rekayasa | Belum | tidak ada Dockerfile/compose/CI di repo; 77 berkas uji | Penting | Pipeline CI menjalankan `node --test` + build, serta paket rilis |
| Mode downtime | MRMIK 13.1 | Belum | lihat 2.11 | Wajib | — |
| Dokumen kinerja (PERFORMA.md) | — | Belum (dokumen) | `docs/` tidak memuat PERFORMA.md; ada `scripts/perf` | Nilai tambah | Tulis hasil uji beban & batas kapasitas |

---

## 3. Alur, data & menu

### 3.1 Alur — ALUR-PASIEN.md dibanding regulasi/praktik terbaru

| # | Temuan | Jenis | Rekomendasi |
|---|---|---|---|
| A1 | §1 menulis KRIS "diperpanjang hingga 31 Des 2025". Per Maret 2026, revisi Perpres belum terbit dan baru 57,28% RS yang memenuhi 12 kriteria [S8] | Usang | Perbarui status. KRIS dicatat sebagai kepatuhan ruangan (2.4) |
| A2 | Regulasi 2026 belum disebut di ALUR: Permenkes 6/2026, SEB 2431/2026 (No EMR No Claim), SE 971/2026, PP 33/2026, kredensialing 2026 | Usang | Tambah ke tabel §1 (SPESIFIKASI-MENU sudah memuat Permenkes 6/2026) |
| A3 | Alur RJ/RI tidak memuat **validasi biometrik → SEP**, **general consent**, dan **TTE resume** sebelum pulang | Tertinggal | Sisipkan langkah sesuai SPESIFIKASI-MENU §1 + gerbang TTE |
| A4 | Alur klaim berhenti di "kasir/penjamin". Belum ada **unggah berkas klaim elektronik** & status verifikasi | Tertinggal | Tambah tahap Koding → TTE → berkas (`file_upload`) → kirim → status |
| A5 | IGD: registrasi (meskipun Mr. X) mendahului triase dan tidak ada **waktu tiba** | Salah alur ringan | Catat waktu tiba saat pasien masuk; triase boleh mendahului kelengkapan identitas |
| A6 | RI: tidak ada **pra-admisi/daftar tunggu**, **MPP**, dan **discharge planning sejak admisi** | Tertinggal | Tambah langkah 0 (permintaan bed) & MPP |
| A7 | Alur unit yang modulnya sudah ada tidak terdokumentasi: OK, ICU, VK/persalinan + **registrasi bayi baru lahir**, HD/KFR berseri, pasien penunjang saja (APS lab/rad), rujukan masuk, pasien meninggal → jenazah, pulang APS | Tertinggal (dokumen) | Tambah subbab alur per unit |
| A8 | Belum ada alur **downtime** (sebelum, selama, pemulihan + input susulan) | Tertinggal | Tambah §"Alur saat SIMRS tidak tersedia" |
| A9 | RJ pasien umum: farmasi menyerahkan obat sebelum kasir. Banyak RS mewajibkan bayar dulu untuk penjamin UMUM | Perlu konfigurasi | Opsi aturan layanan "serah obat setelah lunas/deposit" per penjamin |
| A10 | Rujukan: dua jalur terpisah (VClaim vs rujukan internal/SISRUTE) tanpa titik temu | Berlebih/terpecah | Satu alur rujukan keluar yang otomatis membuat dokumen VClaim bila JKN dan payload SATUSEHAT Rujukan |

### 3.2 Data/variabel yang tertinggal atau salah model

| # | Data | Acuan | Kondisi sekarang | Usulan |
|---|---|---|---|---|
| D1 | Alergi terstruktur (zat, kategori, reaksi, keparahan, status verifikasi) | SATUSEHAT AllergyIntolerance (category wajib); KMK 1423 | `pasien.alergi VARCHAR(255)` (001_schema.sql:442) | Tabel `pasien_alergi` (KFA/SNOMED), migrasi teks lama, dipakai CDSS |
| D2 | KRIS per kamar, kapasitas, alokasi JKN, isolasi | Perpres 59/2024; kredensialing 2026 | KRIS = baris `kelas` | Atribut `kamar`/`tempat_tidur` (2.4) |
| D3 | Jenis unit HCU/NICU/PICU/VK/perinatologi/jiwa | KRIS (pengecualian), SIRANAP | enum `unit.jenis` terbatas | Perluas enum |
| D4 | Waktu tiba IGD, order pulang, keluar ruang, estimasi pulang | Mutu IGD/RI | tidak ada | Kolom waktu di `kunjungan` |
| D5 | Jam lahir neonatus | RL 4.1 | tidak ada | `pasien.jam_lahir` |
| D6 | Status & sumber validasi NIK | SEB 2431/2026 | hanya `dukcapil_verifikasi` (bila PKS) | `pasien.nik_valid_sumber/waktu` |
| D7 | LASA, AWaRe, restriksi formularium | STARKES/Permenkes 28/2021 | tidak ada | Kolom di `barang` + `formularium_rs` |
| D8 | Implan (lot/UDI) | Ketertelusuran alkes | teks bebas | `implan_pasien` |
| D9 | Relasi set CSSD ↔ operasi/pasien | Recall sterilisasi | tidak ada | `cssd_pemakaian` |
| D10 | STR/SIP ganda di `nakes` & `sdm_kredensial` | Satu sumber kebenaran | duplikasi | Satukan |
| D11 | Pemeriksaan fisik, riwayat keluarga, risiko sebagai data berkode | Playbook SATUSEHAT | teks bebas di `asesmen` JSON | Field berkode pada template inti |
| D12 | DOA RL 3.3 | Juknis SIRS 6.3 | 0 padahal `triase.data.doa` ada | Pakai data triase |

### 3.3 Menu tertinggal / berlebih (dibanding registry `config/menus/*.js`)

**Tertinggal** (usulan grup → menu):
- Pelayanan → **Manajer Pelayanan Pasien (MPP)**, **Daftar Tunggu Rawat Inap/Operasi**, **ICU Flowsheet** (atau tab RME khusus unit ICU)
- Penunjang → **Formularium RS**, **PPRA (Antibiotik)**, **Pelaporan ESO/MESO**
- Rekam Medis & Klaim → **Berkas Klaim Elektronik**, **Pelepasan Informasi RM**, **Audit/Pengkajian RM**
- Integrasi Nasional → **Kepatuhan SATUSEHAT (5 modul)**, **Kepatuhan Regulasi & Kredensialing**
- Logistik & Aset → **Sarana & Utilitas (IPSRS)**, **Limbah B3**, *(opsional)* **Laundry/Linen**
- Keamanan & Audit → **Pelindungan Data (ROPA/DPIA/Permintaan Subjek/Insiden)**, **Log Downtime**
- Pengaturan RS → **Kepatuhan KRIS per Kamar**

**Berlebih / perlu dirapikan:**

| Menu | Temuan | Usulan |
|---|---|---|
| `bpjs-rujukan` (/bpjs/rujukan) & `rujukan` (/rujukan) | Dua menu "Rujukan" berlabel sama di grup berbeda | Ubah label: "Rujukan VClaim" vs "Rujukan & Kompetensi", atau gabung dengan tab |
| `odontogram` (/odontogram) | Juga tersedia sebagai tab RME unit gigi | Jadikan worklist poli gigi, atau sembunyikan secara bawaan |
| `logistik-persetujuan`, `akuntansi-persetujuan`, persetujuan cuti | Persetujuan tersebar | Satu kotak masuk "Persetujuan Saya" untuk semua jenis |
| `obat-kronis` (grup Penjamin) vs panel Apotek Online (Farmasi) | Satu proses, dua tempat | Tautkan silang. Menu utama di Farmasi |
| `/sistem/demo-media` (halaman tanpa menu) | Halaman demo ikut terbit di produksi | Keluarkan dari build produksi / batasi ke `NODE_ENV=development` |
| `siranap` di bawah path `/satusehat/siranap` | Path menyesatkan (SIRANAP ≠ SATUSEHAT) | Pindah ke `/siranap` (dengan redirect) |

---

## 4. Backlog berprioritas

Estimasi: **S** ≤ 1 minggu-orang · **M** 2–4 minggu-orang · **L** > 4 minggu-orang. Dependensi eksternal ditandai ⛓.

### P1 — Wajib regulasi / kredensialing / akreditasi

| ID | Pekerjaan | Dasar | Effort | Catatan teknis |
|---|---|---|---|---|
| P1-01 | **Berkas klaim elektronik E-Klaim**: generator PDF/berkas (resume, SEP, rincian tagihan, hasil lab/rad, resep, identitas) → `file_upload` per `file_class`; `file_get/file_delete`; `get_claim_status`, `claim_print`; status di halaman Klaim | SEB 2431/2026 [S1][S2]; Manual E-Klaim 5.8 [S19] | M | Tambah di `klaim.service.js` + audit pra-klaim "berkas lengkap" |
| P1-02 | **TTE terintegrasi alur pulang**: render server resume/ringkasan pulang → TTE DPJP satu klik → lampiran klaim; gerbang `claim_final` | SEB 2431/2026; Permenkes 24/2022 Ps. 31 | M | Pakai `modules/tte` (adapter BSrE) tanpa unduh-unggah ⛓ sertifikat DPJP |
| P1-03 | **Dashboard kepatuhan SATUSEHAT 5 modul** (+ alarm, daftar kekurangan per kunjungan) | SE 971/2026 [S3] | S–M | Query `satusehat_resource`/`satusehat_antrian` |
| P1-04 | **ImagingStudy**: integrasi MWL/broker HL7 ORM untuk ACSN + panduan DICOM Router + pemantauan per order | SE 971/2026 | M ⛓ PACS | — |
| P1-05 | **Pelindungan Data (PP 33/2026)**: ROPA, DPIA, tiket hak subjek (SLA 3×24 jam), **pelepasan informasi/salinan RM**, register insiden & notifikasi, register PKS prosesor, kontak DPO di portal | UU 27/2022; PP 33/2026 [S6]; kredensialing [S2] | M | Tenggat 16-01-2027 |
| P1-06 | **Mode downtime**: log gangguan + bukti, snapshot read-only terenkripsi berkala, formulir cetak, input susulan bertanda | MRMIK 13.1 [S9]; pengecualian SEB [S2] | M | — |
| P1-07 | **KRIS & sarana TT**: pisahkan KRIS dari `kelas`, checklist 12 kriteria per kamar, kapasitas, alokasi JKN, rasio isolasi, laporan skor sarana TT | Perpres 59/2024 [S7]; kredensialing 2026 [S2] | M | Sesuaikan pemetaan Aplicares/SIRANAP |
| P1-08 | **MPP**: form skrining/asesmen/implementasi, worklist, integrasi discharge planning & estimasi LOS | STARKES [S9] | S–M | Template di `form_template` + halaman worklist |
| P1-09 | **Alergi terstruktur** + migrasi teks lama + CDSS + AllergyIntolerance berkode | SATUSEHAT; SKP | M | Pertahankan `pasien.alergi` sebagai ringkasan turunan |
| P1-10 | **Keselamatan obat**: LASA + tall-man; formularium RS & restriksi; PPRA (AWaRe, persetujuan Reserve, DDD/100 hari rawat) | STARKES; Permenkes 28/2021 [S22]; PROGNAS [S11] | M | — |
| P1-11 | **Perbaikan cepat data**: INM hasil kritis pakai `kritis_lapor_at`; RL 3.3 DOA dari `triase.data.doa` | PMK 30/2022; SIRS 6.3 | S | `mutu/inm-auto.js:85`, `pelaporan/rl.service.js:491` |
| P1-12 | **Gerbang biometrik SEP** (peringatan/blokir + pengecualian beralasan) + laporan kepatuhan | BPJS [S13][S14] | S | `vclaim.routes.js` + form SEP |
| P1-13 | **SATUSEHAT Rujukan/SISRUTE**: feed profil kompetensi + inbox rujukan masuk + rujukan keluar terpadu | Permenkes 16/2024 [S25][S26] | L ⛓ juknis | Siapkan model data sekarang |
| P1-14 | **Self security assessment & pentest** berkala + penyimpanan bukti | Kredensialing 2026 [S2] | S (+ jasa luar) | Checklist OWASP ASVS L2 |
| P1-15 | **Pembaruan data Ps. 74**: ekspor SISDMK, penanda ASPAK, status penutupan layanan di SIRANAP | Permenkes 6/2026 [S4] | M | — |
| P1-16 | **PROGNAS**: ekspor SIGIZI (gizi buruk/stunting), PKBRS (dari `kia_kb`), laporan PPRA | STARKES PROGNAS [S11] | M | Gabung dengan P1-10 untuk PPRA |
| P1-17 | **Pemutakhiran dokumen**: ALUR-PASIEN (A1–A8), SPESIFIKASI-MENU, KEAMANAN (PP 33/2026) | — | S | — |

### P2 — Operasional penting

| ID | Pekerjaan | Effort |
|---|---|---|
| P2-01 | ICU/HCU flowsheet (grid per jam, ventilator, balans cairan, titrasi) + skor SOFA/APACHE II | L |
| P2-02 | Perluas `unit.jenis` (HCU, NICU, PICU, VK, PERINATOLOGI, JIWA) + pemetaan SIRANAP/KRIS | S |
| P2-03 | Bed management lanjut: daftar tunggu/permintaan bed, tugas housekeeping & turnaround, estimasi/order pulang, papan okupansi realtime | M |
| P2-04 | OK: checklist pra-operasi, utilisasi OK, relasi set CSSD ↔ operasi/pasien untuk recall | M |
| P2-05 | IGD: `waktu_tiba`, response time, LOS/boarding; aktivasi RRT/code blue dari NEWS2 | S–M |
| P2-06 | Selisih biaya naik kelas JKN (hitung dari grouper, `add_payment_pct`, tagihan pasien) | M |
| P2-07 | Farmasi klinis: MESO/e-MESO, PTO/visite apoteker, UDD rawat inap | M |
| P2-08 | IPSRS sarana & utilitas, limbah B3 (manifest), inspeksi K3/APAR | M |
| P2-09 | Gateway HL7 v2/ASTM untuk LIS/RIS (ORM/ORU, MLLP) | M |
| P2-10 | Ekspor INM (mutufasyankes) & IKP nasional + jejak "sudah dilaporkan" | S |
| P2-11 | BI/data mart: KPI direksi, CMI & margin per grup, kepatuhan regulasi, drill-down | L |
| P2-12 | Infrastruktur: replikasi MySQL & failover teruji, metrik & alerting, CI/CD & artefak rilis | M–L |
| P2-13 | Satukan data STR/SIP (`nakes` ↔ `sdm_kredensial`) | S–M |
| P2-14 | Kemoterapi (regimen, BSA, siklus, verifikasi, Apotek Online kemoterapi) | L |
| P2-15 | Pengkajian RM tahunan (sampling, instrumen kuantitatif/kualitatif) | S |
| P2-16 | Jasa pelayanan berbasis aturan (indeks/poin/tim) | M |
| P2-17 | Jam lahir & registrasi otomatis bayi baru lahir dari catatan persalinan | S |
| P2-18 | SATUSEHAT tambahan: ServiceRequest konsul, Observation pemeriksaan fisik berkode, riwayat keluarga, ekstensi Encounter RJ v7 | M |
| P2-19 | Lapisan FHIR R4 baca-saja internal (Patient/Encounter/Composition/DocumentReference) untuk M2M | M |
| P2-20 | Opsi aturan "serah obat setelah lunas" per penjamin (A9) | S |

### P3 — Nilai tambah

| ID | Pekerjaan | Effort |
|---|---|---|
| P3-01 | Telekonsultasi via portal (video pihak ketiga, e-resep, bayar online) | L |
| P3-02 | Saran koding AI dengan konfirmasi manusia + DPIA; uji coba dokumentasi ambient | L |
| P3-03 | Integrasi nurse call ke bed board | M ⛓ perangkat |
| P3-04 | Eligibilitas & e-claim asuransi swasta/TPA | M |
| P3-05 | Anggaran/RKAP & realisasi; ekspor e-Bupot | M |
| P3-06 | Laundry/linen | S–M |
| P3-07 | Registri implan (lot/UDI) | S |
| P3-08 | Rekap SKP/Plataran Sehat | S |
| P3-09 | Survei budaya keselamatan & audit klinis | S–M |
| P3-10 | Episode of care (KFR/HD/ANC) | M |
| P3-11 | Analitik no-show & prediksi kebutuhan bed | S–M |
| P3-12 | Rapikan menu: label Rujukan, kotak masuk persetujuan tunggal, odontogram, path SIRANAP, keluarkan `/sistem/demo-media` dari produksi | S |
| P3-13 | Portal: pengingat obat, materi edukasi | M |

**Urutan yang disarankan.** P1-11 dan P1-12 (cepat), lalu P1-03 dan P1-01/P1-02 (paket klaim
elektronik, sebelum Juni 2027), lalu P1-05 (sebelum 16-01-2027), lalu P1-07, P1-08, P1-09 dan P1-10.
P1-06 dikerjakan paralel. P1-13 menunggu juknis.

---

## 5. Sumber

**Regulasi & kebijakan**
- [S1] Kemenkes — SEB integrasi RME–SATUSEHAT untuk klaim JKN (30-07-2026): https://keslan.kemkes.go.id/read/4087/kemenkes-perkuat-tata-kelola-klaim-jkn-melalui-integrasi-rekam-medis-elektronik-dengan-satusehat · Bisnis (Agustus 2026 klaim elektronik): https://finansial.bisnis.com/read/20260731/215/1992660/cegah-fraud-mulai-agustus-2026-rs-didorong-terapkan-klaim-elektronik
- [S2] Ringkasan SEB HK.02.02/D/2431/2026 & kriteria (re)kredensialing FKRTL 2026 (sekunder, dari materi paparan; **verifikasi**): https://legawa.com/2026/10/07/rme-terintegrasi-satusehat-kredensialing-fkrtl/
- [S3] SE YM.02.02/D/971/2026 — 5 modul SATUSEHAT wajib & sanksi (sekunder; **verifikasi**): https://medminutes.io/blog/surat-edaran-rme-2026-sanksi-1306-rs-audit-mandiri/
- [S4] Permenkes 6/2026 tentang Rumah Sakit: https://pasal.id/peraturan/permen/permenkes-no-6-tahun-2026 · sosialisasi: https://keslan.kemkes.go.id/read/3903/sosialisasi-peraturan-menteri-kesehatan-nomor-6-tahun-2026-tentang-rumah-sakit · ringkasan Ps. 74 (sekunder): https://medminutes.io/blog/kewajiban-sistem-informasi-rs-berubah-permenkes-6-2026/
- [S5] Permenkes 24/2022 Rekam Medis: https://pasal.id/peraturan/permen/permenkes-no-24-tahun-2022 · PP 28/2024: https://peraturan.bpk.go.id/Details/294077
- [S6] PP 33/2026 Pelindungan Data Pribadi (berlaku 16-01-2027): https://siplawfirm.id/resources/pp-33-2026-pelindungan-data-pribadi · https://katadata.co.id/amp/finansial/makro/6a9979b7c5745/pp-pelindungan-data-pribadi-berlaku-januari-2027-ini-aturan-baru-data-anak · https://teknologi.bisnis.com/read/20260901/84/2000553/penerapan-aturan-pp-pelindungan-data-pribadi-butuh-dukungan-otoritas-independen
- [S7] Perpres 59/2024 (KRIS, Ps. 103B): https://news.ddtc.co.id/berita/nasional/1802530/perpres-jkn-direvisi-rs-wajib-terapkan-kris-mulai-juni-tahun-depan · Kemenkes: https://kemkes.go.id/id/kelas-rawat-inap-standar-jamin-pelayanan-pasien-tak-dibeda-bedakan
- [S8] Status KRIS Maret 2026 (57,28% RS memenuhi; revisi Perpres belum terbit): https://www.cnbcindonesia.com/news/20260330060230-4-722298/sistem-kelas-123-bpjs-kesehatan-dihapus-dan-diganti-kris-kapan
- [S9] STARKES KMK 1596/2024 — ringkasan MRMIK (13.1 downtime, 12 pengkajian, 4 penyebaran data): https://medminutes.io/mrmik/ · perbandingan KMK 1128 vs 1596: https://medminutes.io/mrmik/kmk-1128-vs-1596/
- [S10] INM (PMK 30/2022) — portal INM Kemenkes: https://keslan.kemkes.go.id/inm/index/117950 · pedoman analisis mutu 2026: https://legawa.com/2026/02/12/pedoman-analisis-mutu-rumah-sakit/
- [S11] PROGNAS STARKES (KIA/MPDN, TB/SITB, HIV/SIHA, Gizi/SIGIZI, PKBRS/SIGA, PPRA): https://medminutes.io/prognas/
- [S12] Juknis SIRS revisi 6.3 (salinan): https://arissusanto.com/wp-content/uploads/2024/11/JUKNIS-SIRS-6.3-2025.pdf
- [S13] Validasi biometrik SEP RJ & RI (RSPON–BPJS): https://keslan.kemkes.go.id/read/3601/rspon-mahar-mardjono-jakarta-dan-bpjs-kesehatan-optimalkan-integrasi-sistem-pelayanan-guna-perkuat-layanan-digital-jkn
- [S14] Monev validasi biometrik FKRTL (Juli 2026): https://rri.co.id/meulaboh/kesehatan/2596972/bpjs-kesehatan-meulaboh-sosialisasi-monitoring-dan-evaluasi-validasi-biometrik
- [S15] Antrean online Mobile JKN 1-8-2026 (sumber tunggal; **verifikasi**): https://www.gebrak.id/2026/08/aturan-baru-bpjs-kesehatan-berlaku-1-agustus-2026-pasien-rawat-jalan-kini-wajib-daftar-antrean-online-lewat-mobile-jkn.html · https://finansial.bisnis.com/read/20260805/215/1993721/cara-daftar-rawat-jalan-pakai-bpjs-kesehatan-lewat-mobile-jkn
- [S16] Surat kontrol digital (Jakarta Utara, 1-9-2026): https://rri.co.id/kesehatan/2685757/bpjs-kesehatan-jakarta-utara-wajibkan-surat-kontrol-digital-mulai-1-september
- [S17] Indikator kepatuhan FKRTL 2026 (jadwal dokter, Apotek Online, RME): https://rri.co.id/surakarta/kesehatan/2436829/bpjs-kesehatan-surakarta-perkuat-digitalisasi-layanan-jkn
- [S18] iDRG — KMK 177/2026 tim uji coba, tarif masih INA-CBG: https://medminutes.io/blog/kmk-177-2026-uji-coba-idrg-data-rumah-sakit/ · https://legawa.com/2026/06/02/idrg-sistem-baru-pembiayaan-jkn-dan-tantangan-mitigasi-risiko-keuangan-rumah-sakit/
- [S19] Manual Web Service E-Klaim 5.8 (metode `file_upload`, `file_class`, `get_claim_status`, `claim_print`): https://inacbg.kemkes.go.id/DL/Manual%20Web%20Service%205.8.0b.pdf
- [S20] KMK 1423/2022 variabel & metadata RME (penelitian kesesuaian): https://eprints.poltekkesjogja.ac.id/19470/
- [S21] Telemedisin — PP 28/2024 & Permenkes 20/2019: https://www.hukumonline.com/klinik/a/aturan-tentang-konsultasi-dokter-jarak-jauh-itelemedicine-i-lt5db2b3d5e618b · https://kebijakankesehatanindonesia.net/publikasi/arsip-pengantar/3938-regulasi-permenkes-nomor-20-tahun-2019-tentang-penyelenggaraan-pelayanan-telemedicine-antar-fasilitas-pelayanan-kesehatan
- [S22] Permenkes 28/2021 Pedoman Penggunaan Antibiotik (AWaRe, Reserve via PPRA): https://legawa.com/2025/08/21/panduan-program-ppra-untuk-rumah-sakit-indonesia/ · https://journal.uinjkt.ac.id/index.php/pbsj/article/view/46946
- [S23] UU PDP — turunan & lembaga: https://www.hukumonline.com/berita/a/menanti-disahkannya-aturan-turunan-uu-pdp-lt68fae7fbe057d
- [S24] e-MESO BPOM (pelaporan efek samping obat): https://e-meso.pom.go.id/
- [S25] Rujukan berbasis kompetensi (Kemenkes): https://kemkes.go.id/id/pemerintah-siapkan-penghapusan-rujukan-berjenjang-pasien-jkn-akan-langsung-ke-rs-yang-paling-kompeten
- [S26] Fungsi SIMRS untuk SATUSEHAT Rujukan (sekunder): https://medminutes.io/blog/satusehat-rujukan-2026-fungsi-simrs-kesiapan-rs/ · Integrasi SIMRS terpusat RS vertikal (Agustus 2026): https://keslan.kemkes.go.id/read/4209/42-rs-vertikal-kemenkes-percepat-integrasi-simrs-terpusat-dan-satusehat

**Pasar, jurnal & praktik internasional**
- [S27] Fitur SIMRS pasar: Trustmedis (bed management, telemedicine, patient portal) https://www.softwaresuggest.com/trustmedis · perbandingan Khanza/SIMGOS/platform modular https://medminutes.io/blog/cara-memilih-simrs-direktur-rs-tipe-b-c-khanza-simgos-2026/ · Khanza + SATUSEHAT (RSUD) https://jabarprov.go.id/en/berita/rsud-cabangbungin-terpilih-nasional-dalam-pengembangan-dokumen-klaim-elektronik-satusehat-24770
- [S28] AI koding di RS Indonesia: PERSI/RS Sari Asih https://www.persi.or.id/wp-content/uploads/2025/10/RS-Sari-Asih-Bintaro-AI-Kecepatan-dan-Konsistensi-Koding-INA-Grouper-iDRG.pdf · RSUP Wahidin (Agustus 2026) https://keslan.kemkes.go.id/read/4134/optimalkan-pendapatan-dan-mutu-rekam-medis-rsup-dr-wahidin-sudirohusodo-perkuat-kualitas-klaim-berbasis-ai · akurasi AI vs manual https://ojs.poltekkes-malang.ac.id/JIKI/article/download/6545/1177/15275
- [S29] HL7 FHIR R4 https://hl7.org/fhir/R4/ · profil IHE (SWF, LTW, PIX/PDQ) https://profiles.ihe.net/ · HIMSS EMRAM https://www.himss.org/maturity-models/emram
- [S30] WHO Surgical Safety Checklist: https://www.who.int/teams/integrated-health-services/patient-safety/research/safe-surgery
- [S31] Evaluasi SIMRS (HOT-Fit/TAM): JISAD 2025 https://jurnal.unmer.ac.id/index.php/jisad/article/download/16186/7554/57688 · kendala adopsi (pelatihan, SOP, jaringan/server) 2026 https://jurnal.stikeskesdam4dip.ac.id/index.php/Anestesi/article/download/2596/1773/10904 · ringkasan keluhan pengguna & SUS Khanza di [ANALISIS-GAP.md](ANALISIS-GAP.md) §B

**Implikasi temuan jurnal untuk v2.** Keluhan yang paling sering muncul adalah pelatihan, SOP,
jaringan/server, data ganda, dan integrasi antarunit. v2 sudah menjawab sebagian (bantuan kontekstual,
satu kunjungan terintegrasi). Yang belum dijawab adalah **downtime/ketersediaan** (P1-06, P2-12) dan
**pengukuran adopsi** (usulan: survei SUS/HOT-Fit berkala lewat `survei_template` untuk pengguna
internal, P3).

---

## 6. Catatan verifikasi & batasan

- Nomor SEB "2431/2026" berasal dari sumber sekunder [S2]. Rilis resmi Kemenkes [S1] tidak menyebut
  nomornya, dan sumber lain menyebut penanda tangan 4 atau 5 lembaga (dengan KPK). Konfirmasi ke teks SEB.
- SE 971/2026 dan daftar 5 modul wajib hanya ditemukan di blog vendor [S3]. Cek di Ditjen Yankes.
- Status "wajib" antrean online Mobile JKN per 1-8-2026 berasal dari satu sumber berita [S15].
- KRIS: per Maret 2026 revisi Perpres belum terbit [S8]. Jadwal final mengikuti Perpres/Permenkes turunan.
- iDRG: masih uji coba, tarif belum ditetapkan [S18]. v2 sudah menyediakan alur iDRG di E-Klaim.
- Butir yang **tidak dimasukkan** karena di luar lingkup: SIMKEUDA/SIBAJA/SIPD/BLUD, e-Kohort, SMILE, ePuskesmas.
- Analisis ini tidak mengubah kode. Semua status "Belum" diperiksa dengan grep pada
  `backend/src`, `frontend/src`, `backend/database` per 6 November 2026. Agen lain sedang mengubah kode
  secara paralel, jadi periksa ulang butir sebelum dikerjakan.
