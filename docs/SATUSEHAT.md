# Integrasi Kemenkes: SATUSEHAT, SIRANAP (RS Online), RL SIRS 6.3

Dokumen ini menjelaskan cara menyiapkan dan memakai integrasi nasional Kemenkes
di SIMRS v2: **SATUSEHAT** (HL7 FHIR R4), **SIRANAP / RS Online v3** (ketersediaan
tempat tidur), dan **pelaporan RL SIRS revisi 6.3**. Format diverifikasi terhadap
dokumentasi resmi pada **November 2026**. Daftar sumber ada di bagian akhir.

> Setelah kredensial resmi diisi di **Konsol Sistem → Integrasi**, seluruh alur
> berjalan tanpa perubahan kode. Selama integrasi belum aktif (DEV tanpa
> kredensial), pelayanan tetap berjalan. Tombol SATUSEHAT hanya menampilkan status
> atau pesan "belum aktif", dan data klinis tetap diantrekan agar terkirim setelah
> integrasi diaktifkan.

---

## 1. Penyiapan (onboarding)

| Langkah | Di mana | Keterangan |
|---|---|---|
| 1 | Portal SATUSEHAT Platform (satusehat.kemkes.go.id/platform) | Daftarkan fasyankes dan ajukan kredensial **Sandbox** (staging). Hasilnya: **Organization ID**, **Client ID**, **Client Secret**. Satu Client ID hanya untuk satu Organization ID. |
| 2 | Konsol Sistem → Integrasi → SATUSEHAT | Isi Auth URL, FHIR Base URL, Organization ID, Client ID, Client Secret (tersimpan terenkripsi), **Latitude & Longitude** RS (wajib untuk `Location.position`). Mode DEV untuk sandbox. Tekan **Uji koneksi**: token didapat lalu `GET Organization/{id}`. |
| 3 | Master → Tenaga Kesehatan | Isi **NIK** dokter/apoteker/analis, lalu **Cari IHS dari NIK** (atau SATUSEHAT → Sinkron IHS → massal). NIK harus terdaftar di SISDMK. |
| 4 | Master → Unit / Kamar (atau SATUSEHAT → Mapping → Lokasi / Sinkron → "Buat Location yang belum ada") | Membuat **Organization sub-unit** (type `dept`, `partOf` RS) dan **Location** unit (`wa` untuk rawat inap/ICU, `ro` lainnya), lalu Location kamar (`ro`, `partOf` Location unit, kelas layanan). |
| 5 | Master → Obat (panel KFA) / SATUSEHAT → Mapping → Obat | Kode **KFA** produk (93xxxxxx), dicari langsung lewat API KFA v2. |
| 6 | Master → Parameter Lab / SATUSEHAT → Mapping | Kode **LOINC** parameter hasil dan panel/pemeriksaan lab/radiologi. |
| 7 | Uji di Sandbox | Daftarkan pasien ber-NIK uji → kunjungan → pulang. Periksa SATUSEHAT → Antrean dan detail kunjungan (bundle, respons, ID resource). |
| 8 | Produksi | Ajukan kredensial **Production**, ganti URL (lihat tabel host), mode PROD, lalu Uji koneksi. |

| Lingkungan | Auth URL | FHIR Base URL |
|---|---|---|
| Sandbox (DEV) | `https://api-satusehat-stg.dto.kemkes.go.id/oauth2/v1` | `https://api-satusehat-stg.dto.kemkes.go.id/fhir-r4/v1` |
| Production | `https://api-satusehat.kemkes.go.id/oauth2/v1` | `https://api-satusehat.kemkes.go.id/fhir-r4/v1` |

KFA v2 diakses di host yang sama dengan path `/kfa-v2` dan memakai token yang sama.

---

## 2. Alur per kunjungan (use case Rawat Jalan / IGD / Rawat Inap)

```
Pendaftaran ─▶ ENCOUNTER: POST Encounter "arrived"   (RI: langsung "in-progress")
  │               ↳ IHS pasien dicari otomatis dari NIK bila belum ada
Triase (IGD) ─▶ (status "triaged" ikut dalam statusHistory)
Mulai dilayani ▶ ENCOUNTER: PUT Encounter "in-progress" (hanya bila status berubah)
Batal ───────▶ ENCOUNTER: PUT Encounter "cancelled" (bila sudah pernah terkirim)
Pulang ──────▶ INTI:  bundle Condition (ICD-10) + Observation TTV (LOINC) + Procedure (ICD-9-CM)
               │       → PUT Encounter "finished" + diagnosis (Condition/{id}, use DD, rank)
               │         + hospitalization.dischargeDisposition + length
               ├─ LAB:       ServiceRequest + Specimen + Observation + DiagnosticReport
               ├─ RADIOLOGI: ServiceRequest (+ACSN) + Observation imaging + DiagnosticReport
               ├─ OBAT:      MedicationRequest + MedicationDispense (Medication "contained", KFA)
               ├─ KLINIS:    Condition keluhan/kondisi pulang + Observation triase + ClinicalImpression
               │             prognosis + CarePlan + Procedure edukasi + QuestionnaireResponse + NutritionOrder
               ├─ TINDAK_LANJUT: ServiceRequest rawat inap / SPRI / kontrol / rujukan
               ├─ ALERGI:    AllergyIntolerance (per pasien, sekali)
               └─ RESUME:    Composition (resume medis)
```

- **Antrean & coba ulang** (`satusehat_antrian`). Setiap fase memiliki status
  PENDING → PROSES → TERKIRIM / GAGAL / DILEWATI. Gangguan jaringan, 5xx, atau 429
  dicoba lagi otomatis (backoff 2, 4, 8, … menit, maksimal 8 kali, worker tiap 2
  menit). Penolakan data (4xx) atau prasyarat kurang berstatus **GAGAL** dengan
  daftar kekurangan. Petugas melengkapi data lalu menekan **Kirim ulang**.
- **Data susulan setelah pulang** (`satusehat/module.js`, `antrekanSusulan`). Fase klinis dibangun saat pulang; data yang
  baru lengkap SESUDAHNYA diantrekan ulang otomatis: obat diserahkan setelah pulang RJ (`resep.diserahkan` → OBAT, KLINIS),
  hasil lab/radiologi tervalidasi (`penunjang.selesai` → LAB, RADIOLOGI), diagnosis koder (`diagnosa.dibuat` → INTI, KLINIS),
  surat kontrol/SPRI/rujukan terbit (`bpjs.dokumen` → TINDAK_LANJUT). Kontrol ulang juga diambil dari isian *Tanggal kontrol*
  dialog Pulangkan; satu ServiceRequest kontrol per kunjungan (surat kontrol yang terbit belakangan tidak menggandakan).
- **Idempoten** (`satusehat_resource`). Data yang sudah punya ID tidak dikirim lagi.
  Data susulan (diagnosis atau TTV baru) ikut terkirim saat kirim ulang, dan diagnosis
  baru membuat Encounter "finished" di-PUT ulang. Sebelum membuat Encounter, sistem
  mencari dulu `Encounter?identifier=…|{no_registrasi}` untuk mencegah Encounter ganda
  setelah timeout.
- **Fase ENCOUNTER** tidak pernah menggagalkan pelayanan. Bila IHS pasien atau DPJP
  atau Location belum ada, statusnya DILEWATI dengan keterangan, lalu Encounter
  dikirim lengkap (pola *bundle* resmi, Encounter "finished" di dalam bundle) saat
  pasien pulang.
- **Detail per kunjungan** (`/satusehat/kunjungan/{id}`): status tiap fase,
  kekurangan data, bundle terakhir, respons OperationOutcome, ID resource, tombol
  **Pratinjau bundle**, dan **Kirim sekarang / Sinkron status Encounter**.

### Format waktu

Dokumentasi resmi mewajibkan **UTC `+00:00`**. Contoh: 17.35 WIB →
`2023-08-23T10:35:00+00:00`. Waktu lokal di database dikonversi dengan
`DB_TIMEZONE` (WIB/WITA/WIT) di `fhir.util.js#fhirDateTime`. `birthDate` memakai
format `YYYY-MM-DD`.

---

## 3. Matriks resource

| Resource | Sumber data SIMRS | Kode / sistem | Catatan format |
|---|---|---|---|
| Patient (cari) | `pasien.nik` | `identifier=https://fhir.kemkes.go.id/id/nik\|{NIK}` | ID disimpan di `pasien.ihs_number`; otomatis saat pasien dibuat / NIK diubah (event `pasien.dibuat`/`pasien.diubah`) |
| Patient bayi | `pasien_kontak` (hubungan **Ibu**, NIK) | cari `…/id/nik-ibu\|{NIK}&birthdate=`; daftar `POST Patient` (meta.profile Patient, identifier `nik-ibu`, `multipleBirthInteger` 0 = tunggal, address + `administrativeCode`, `birthPlace`) | Hanya pasien < 1 tahun tanpa NIK. Bayi kembar: pilih kandidat |
| Practitioner (cari) | `nakes.nik` | `…/id/nik\|{NIK}` | ID disimpan di `nakes.ihs_id` |
| Organization sub-unit | `unit` | identifier `http://sys-ids.kemkes.go.id/organization/{org}`, type `organization-type#dept`, `partOf Organization/{org}` | `satusehat_location.organization_id` |
| Location | `unit` / `kamar` | identifier `http://sys-ids.kemkes.go.id/location/{org}`, `physicalType` `wa`/`ro`, `mode instance`, `position` (lat/long RS), `managingOrganization`, kamar `partOf` unit + ext `LocationServiceClass` (`locationServiceClass-Inpatient` 1/2/3/vip/vvip) | Kelas ICU/KRIS/non-kelas tidak punya padanan dan dikirim tanpa ekstensi kelas |
| Encounter | `kunjungan` (+`kunjungan_bed`, `triase`) | identifier `http://sys-ids.kemkes.go.id/encounter/{org}\|{no_registrasi}`; class `v3-ActCode` AMB/EMER/IMP; participant `ATND`; statusHistory; location + ext `ServiceClass` (RJ/IGD `Outpatient#reguler`, RI `Inpatient` + `upgradeClassIndicator kelas-tetap`); `diagnosis.use diagnosis-role#DD` + rank; `hospitalization.dischargeDisposition` | Cara pulang → `home` (atas persetujuan/kontrol), `aadvice` (APS/kabur), `oth` (dirujuk/dirawat, teks), `exp` (meninggal) |
| Condition | `diagnosa` (PRIMER rank 1) | `http://hl7.org/fhir/sid/icd-10`, category `encounter-diagnosis`, clinicalStatus `active` | `onsetDateTime`, `recordedDate` |
| Observation TTV | `tanda_vital` | LOINC 8480-6 / 8462-4 (mm[Hg]), 8867-4 (`beats/min`, `/min`), 9279-1 (`breaths/min`, `/min`), 8310-5 (`C`, `Cel`), 59408-5 (%), 29463-7 (kg), 8302-2 (cm); category `vital-signs` | Satu Observation per nilai |
| Procedure | `prosedur` | `http://hl7.org/fhir/sid/icd-9-cm` | performedPeriod, performer.actor |
| ServiceRequest lab/rad | `order_penunjang_item` | LOINC; category SNOMED 108252007 (lab) / 363679005 (imaging); identifier `servicerequest/{org}`; rad: ACSN `http://sys-ids.kemkes.go.id/acsn/{org}` (`v2-0203#ACSN`) = accession PACS | priority `stat` untuk CITO |
| Specimen | per item lab | identifier `specimen/{org}` + assigner; type SNOMED (darah 119297000, urin 122575003, feses 119339001, sputum 119334006, ...) ditebak dari nama pemeriksaan | |
| Observation lab | `hasil_lab` | LOINC per parameter; `valueQuantity` (UCUM) atau `valueString`; interpretation `v3-ObservationInterpretation`; performer Practitioner + Organization | Parameter tanpa LOINC dilewati (peringatan) |
| DiagnosticReport | per item | identifier `diagnostic/{org}/lab` atau `/rad`; category `v2-0074` LAB/RAD | rad: `conclusion` + Observation imaging. ImagingStudy dibuat DICOM Router, bukan SIMRS |
| MedicationRequest / MedicationDispense | `resep`, `resep_item`, `barang.kfa_kode` | Medication **contained** (`#obat-{id}`), KFA `http://sys-ids.kemkes.go.id/kfa`, ext `MedicationType` (NC/SD), form `medication-form`; identifier `prescription/{org}` + `prescription-item/{org}`; route ATC (`http://www.whocc.no/atc` O/P/R/V/...), quantity `v3-orderableDrugForm`; dispense category `…/fhir/CodeSystem/medicationdispense-category`; dispense location = Location depo | Obat tanpa KFA dilewati (peringatan). Racikan = 1 Medication (SD) berisi bahan KFA |
| AllergyIntolerance | `pasien.alergi` | category wajib (medication/food/environment/biologic); code KFA bila teks cocok dengan obat ber-KFA | Teks bebas tanpa kode diberi peringatan |
| Composition | asesmen `RESUME_MEDIS` | type LOINC RJ 88645-7, RI 34105-7, IGD 97663-9; category LP173421-1; section ber-kode LOINC (10154-3, 10164-2, 8648-8, 10184-0, 8653-8, 18776-5) | Narrative di-escape (XSS) |

Kode di atas diuji di `backend/tests/satusehat-bundle.test.js`,
`satusehat-resource.test.js`, dan `satusehat-siklus-e2e.test.js` (server tiruan).

### Data klinis berkode (fase KLINIS & TINDAK_LANJUT, migrasi 230)

Kode diambil dari master **SATUSEHAT → Terminologi** (`terminologi`: subset SNOMED CT /
LOINC / Kemkes, dicari dengan nama Indonesia, display, sinonim, atau kode). Bawaan berisi
subset yang dipakai playbook; semua kode diverifikasi aktif di server terminologi HL7
(https://tx.fhir.org, SNOMED CT International 2025-02-01). RS dapat menambah kode (SCTID
dicek digit Verhoeff, LOINC dicek digit cek — validator bersama `core/standar/klinis.js`).
Klinisi memilih kode di **RME → tab Diagnosis → Data klinis berkode** (`kunjungan_terkode`).
Data yang sudah terkirim terkunci (tidak bisa dihapus/diganti).

| Resource | Sumber data SIMRS | Kode / sistem (playbook) |
|---|---|---|
| Condition keluhan utama | `kunjungan_terkode` KELUHAN_UTAMA (kode + teks kata-kata pasien) | category `http://terminology.kemkes.go.id#chief-complaint`; code SNOMED < 404684003 (RJ §3) |
| Condition keluhan penyerta | KELUHAN_PENYERTA | category `condition-category#problem-list-item` |
| Condition kondisi saat pulang | KONDISI_PULANG; bila kosong otomatis dari `keadaan_pulang` SEMBUH/MEMBAIK → 268910001 | 359746009 stabil · 268910001 membaik · 162668006 tidak stabil (RJ §26) |
| Observation triase (IGD) | `triase.level` 1–5 (+ centang **DOA**) | category `survey`; LOINC 75910-0 CTAS; jawaban LA6112-2 / LA6113-0 / LA6114-8 / LA6115-5 / LA10137-0; DOA SNOMED 63238001 (Playbook IGD) |
| Observation sarana transportasi (IGD) | triase `data.transportasi` (Ambulans/Mobil/Motor/Lainnya; "Ambulans" di cara datang) | LOINC 74286-6 → LA9315-8 / SNOMED 71783008 / 90748009 / LA46-8 |
| ClinicalImpression prognosis | PROGNOSIS (+ ringkasan) | code SNOMED 20481000; prognosis 170968001 / 65872000 / 67334001 / 170969009; `problem` = Condition diagnosis terkirim (RJ §23); identifier `clinicalimpression/{org}` |
| CarePlan rencana rawat | `rencana_terapi` asesmen awal medis | category RJ SNOMED 736271009, RI 736353004, IGD Kemkes TK000068; intent `plan` (RJ §8, IGD Tabel 10) |
| CarePlan instruksi medik & keperawatan | `cppt.instruksi` | idem (RJ §9, IGD Tabel 11) |
| Procedure edukasi | EDUKASI (+ materi) | category SNOMED 409073007; code KPTL `10913` + SNOMED topik (84635008, 967006, 61310001, 712651001, 410082002, 698608004, 362978005) (RJ §21) |
| QuestionnaireResponse pengkajian resep | `resep.telaah` (checklist administratif/farmasetik/klinis) | `https://fhir.kemkes.go.id/Questionnaire/Q0007`; jawaban `clinical-term` OV000052 Sesuai / OV000053 Tidak Sesuai; klinis 3.2–3.5 `valueBoolean` (= ada masalah); item 4 = MedicationRequest terkirim (RJ §17) |
| NutritionOrder diet | `diet_order` (gizi) | `oralDiet.type` SNOMED < 182922004 lewat pemetaan subset DIET (kode lokal = referensi DIET); tanpa pemetaan dikirim teks + peringatan (RJ §20) |
| ServiceRequest rawat inap | kunjungan RI lanjutan (`kunjungan_asal_id`) / cara pulang DIRAWAT | category SNOMED 3457005; code 737481003; locationCode `v3-RoleCode#HOSP` (RJ §24) |
| ServiceRequest SPRI | `bpjs_dokumen` jenis SPRI | category `terminology.kemkes.go.id#inpatient-admission`, code `#spri`, `basedOn` SR rawat inap |
| ServiceRequest kontrol ulang | `bpjs_dokumen` SURAT_KONTROL, atau `tanggal_kontrol` resume bila cara pulang KONTROL | code 185389009; `occurrenceDateTime` = tanggal kontrol; locationCode `OF` |
| ServiceRequest rujukan eksternal | `rujukan` arah KELUAR | code 737492002; locationCode `HOSP` (FKRTL) / `PC` (FKTP); performer = nama faskes tujuan (display) |

Diuji di `backend/tests/satusehat-klinis.test.js` (fungsi murni + fetch tiruan).

### Paket B1 (17 Nov 2026) — ImagingStudy, kepatuhan, Playbook RI lanjutan, MPI tanpa NIK, KFA alkes

- **ImagingStudy (N1-04)**: ACSN `R`+YYMMDD+ID (≤ 16, VR SH) dibuat saat order radiologi (`imaging.acsn.js`);
  saat order DITERIMA → ServiceRequest ber-ACSN dikirim **sebelum pemeriksaan** + ORM^O01 ke broker MWL
  (`imaging.acsn_siap`); worker 5 menit memantau `GET ImagingStudy?identifier=…/acsn/{org}|{ACSN}` (15 mnt →
  6 jam, berhenti 14 hari); batal → PUT ServiceRequest `revoked`; DiagnosticReport/Observation radiologi
  menaut `ImagingStudy`. Halaman **SATUSEHAT → ImagingStudy (ACSN)** & panel di drawer order radiologi.
- **Kepatuhan 5 modul (N1-05)**: **SATUSEHAT → Kepatuhan SATUSEHAT** — Encounter, Condition, Medication,
  Specimen, ImagingStudy per periode/unit/jenis, alarm (< 95 % peringatan, < 80 % kritis, Encounter > 48 jam,
  ImagingStudy > 24 jam, antrean GAGAL, pasien tanpa NIK) + daftar kekurangan per kunjungan beserta alasannya.
- **Fase KLINIS_LANJUT (N2-09, `builders/klinis-lanjut.js`)**: FamilyMemberHistory (terkode RIWAYAT_KELUARGA),
  MedicationStatement (rekonsiliasi admisi obat rumah ber-KFA), MedicationAdministration (eMAR DIBERIKAN ber-KFA),
  Observation thorax 11391-0/abdomen 10191-5/kesadaran 67775-7/status psikologis 8693-4, ClinicalImpression
  312850006 (RPS), Goal (TUJUAN_PERAWATAN), RiskAssessment (PENILAIAN_RISIKO + luaran + risk-probability),
  Observation OC000055 + CarePlan 736372004 (form RENCANA_PULANG & MPP). Hanya data yang ada & terkode.
- **Pasien tanpa NIK (N2-13)**: MPI publik hanya NIK/NIK ibu — WNA/tak dikenal ditandai, data ditahan dengan
  alasan spesifik, tindak lanjut & IHS manual terverifikasi di **SATUSEHAT → Pasien tanpa NIK**.
- **KFA alkes (N2-14)**: `GET /satusehat/kfa?jenis=alkes` (product_type=alkes), mapping **Alkes & BMHP (KFA)**.

### Paket B2 (17 Nov 2026) — SMPK, Data Kelahiran, use case program, registri KJSU

Fase antrean baru (migrasi 685, enum diperluas dinamis): **SMPK, KIA, KELAHIRAN, GIGI, MCU, PROGRAM, REGISTRI** —
diantrekan HANYA bila datanya ada (kunjungan selesai, data disimpan/diverifikasi, atau *Pindai data lama*), memakai
worker/processRow yang sama. Sakelar per use case: **SATUSEHAT → Use Case Program** (`satusehat_usecase`; playbook
berlabel sandbox — Data Kelahiran, TB, HIV, Registrasi Kanker — nonaktif bawaan). Builder:
`builders/{smpk,kelahiran,gigi,mcu,program,registri}.js`, pemuat data `satusehat.usecase.data.js`.

| Use case | Sumber | Resource & kode utama |
|---|---|---|
| SMPK v1.5 | menu **SMPK** (`smpk`, `smpk_penyebab`; menautkan `surat` KET_KEMATIAN) | Observation 39016-1, 81956-5, 63238001 (DoA + performer pemeriksa), 69449-7 (Lampiran 3), TK000253–255, janin 45371-2/237364002/TK000256/57715-5/8339-4/18185-9/30525-0/TK000257 (focus ibu), perempuan TK000263/264/266, penyebab 79378-6 (line-number + interval 69440-6/TK000259–261/asked-unknown), 69441-4, TK000267–270, TK000635; Composition 64297-5 (section TK000258, 11374-6, 276507005, TK000271, 79378-6, 69441-4; contained Location LT000002/LT000005). Encounter DoA: serviceType 85 + reasonCode 63238001. Kode Tim Sentral Koder (`verify-code`) ditarik lewat GET Observation. Jenazah tanpa identitas/WNA: identifier `nik-sementara` (0-{ID 10 digit}-{YY}-{NNN}) / `paspor` |
| Data Kelahiran v1.0 (sandbox) | **SATUSEHAT → Data Kelahiran (Akta)** (`kia_kelahiran_akta`) | RelatedPerson NMTH/NFTH/pelapor-kelahiran/saksi-kelahiran, Observation 8339-4/89269-5/72150-6/OC000013/57715-5/365475008/883-9/882-1/tgl-lapor-kelahiran, DocumentReference surat-lahir/dokumen-buku-nikah/surat-kuasa, Task 444561001 → Nomor Transaksi (sinkron GET Task) |
| INC v2.7 / Neonatus v2.6 / SHK v2.1 | `kia_kelahiran`, Catatan Kebidanan, `kia_neonatal` (kegiatan shk) | ibu 18185-9, 93857-1, 57071-3, OC000013, 11996-6/11977-6/69043-8; bayi APGAR 9272-6/9274-2/9271-8, 8339-4, 89269-5, 8290-9, 57715-5, 76516-4, Procedure IMD 431868002, Procedure SHK 400984005 |
| Gigi v1.5 | odontogram FINAL | Observation OC000061 per gigi×permukaan (bodySite SNOMED Lampiran 1, komponen 32889-8 + 278544002/432680005/251335007/256509009/34026-5), oklusi 25272006, torus 46752004/11625007, palatum 32460-8, diastema 734009000, anomali 81256000, D/M/F-T |
| MCU v1.0 | MCU SELESAI | kelaikan 901681000000103, merokok 72166-2, alkohol 11331-6, lingkar perut 396552003, IMT 39156-5, visus 98505-1/98504-4, buta warna 193683001 |
| TB v4.3 / HIV Fase 1 (sandbox) | notifikasi SITB/SIHA terverifikasi | EpisodeOfCare TB-SO/TB-RO (satu per pasien) & HIV (waitlist), Q0001, 55277-8, 33248-6, 106229004 → tb-case-definition, CarePlan CP000006/TK000022, TK000034 kelompok populasi |
| Registri KJSU | menu **Registri KJSU** (registrar → verifikator) | EpisodeOfCare cancer/CVD/CAD/CKD + Composition TK000012/TK000006/TK000001/TK000014; TNM (cancer-t/n/m-category) + stage; NIHSS 72089-6, mRS 75859-9, disfagia 431765005; Killip OC000168, GRACE OC000169, PJR OC000176; hipertensi/DM/batu/eGFR. Ekspor bulanan ke RS pengampu (SE 46830/2024) |

Tidak dikirim (data v2 tidak cukup / tidak ada value set publik — disimpan lokal): ANC & PNC (butuh EpisodeOfCare
& kode kunjungan K1–K6/KF1–KF4), sampel/hasil SHK berbasis Specimen DBS, TCM/BTA dari ringkasan SITB, HIV per reagen,
audiometri/spirometri MCU, ekstensi Patient Religion/FamilyRelationshipStatus/HeadofFamilyName & marriageDate,
Encounter.episodeOfCare (butuh PUT Encounter).

Belum dikirim:

- **Immunization** — dikerjakan modul `imunisasi` (migrasi 271, `immunization.builder.js`).
- ClinicalImpression *rasional klinis* (TK000056) — belum ada isian penalaran klinis terstruktur;
  skor ADL WHODAS 2.0 (715823002) — form RS memakai kategori Mandiri/Bantuan, bukan skor WHODAS.
- ServiceRequest konsultasi (11429006) untuk konsul antarpoli.
- Extension Encounter Playbook RJ v7.0 (`EncounterToFacility`, `HealthcareService`).

---

## 4. KFA (Kamus Farmasi & Alat Kesehatan)

- Pencarian: `GET {host}/kfa-v2/products/all?page=1&size=20&product_type=farmasi&keyword=…`.
  Hasil ada di `items.data`.
- Detail: `GET {host}/kfa-v2/products?identifier=kfa&code=93xxxxxx`. Hasil ada di `result`.
- Endpoint SIMRS: `GET /api/v1/satusehat/kfa?q=` dan `GET /api/v1/satusehat/kfa/{kode}`
  (izin `satusehat.mapping` atau `master.kelola`).
- Pilih kode **produk (93…)** sesuai merek, kekuatan, dan sediaan. Kode template (92…)
  hanya untuk racikan atau generik.

---

## 5. SIRANAP / RS Online v3 (ketersediaan tempat tidur)

Rujukan: *Petunjuk Teknis Integrasi Data RS Online Versi 3* (27-01-2026).

| Item | Nilai |
|---|---|
| Base URL | `https://sirs.kemkes.go.id/fo/index.php` |
| Header | `X-rs-id` (kode RS), `X-Timestamp` (detik UNIX UTC), `X-pass` (**password apa adanya, bukan MD5**; MD5 hanya pada layanan SIRANAP lama), `Content-Type: application/json` |
| Referensi | `GET Referensi/tempat_tidur` → `tempat_tidur[]` (sumber `id_tt`) |
| Kirim | `POST Fasyankes` / `PUT Fasyankes` (dengan `id_t_tt`), field string: `id_tt, ruang, jumlah_ruang, jumlah, terpakai, terpakai_suspek, terpakai_konfirmasi, antrian, prepare, prepare_plan`, `covid: 0` |
| Respons | Selalu HTTP 200: `{fasyankes:[{status, message}]}`. Galat ("Lengkapi parameter…", `{"status":"false","response":"Gagal Login"}`) dikenali dari `message` (`bacaRespon`) |

Pemetaan **ruang (unit RI/ICU) × kelas → `id_tt`** dilakukan di SATUSEHAT → SIRANAP.
Sebelum POST pertama, SIMRS mengambil daftar `GET Fasyankes` untuk menemukan
`id_t_tt` yang sudah ada agar tidak membuat baris ganda. Data dikirim otomatis saat
event `bed.berubah` (admisi, pindah, pulang, ubah status bed; debounce 5 detik), tiap
4 jam (RL 1.3 wajib diperbarui minimal 2× sehari), dan lewat tombol sinkron manual.

---

## 6. Pelaporan RL — SIRS revisi 6.3

Rujukan: *Petunjuk Teknis Pelaporan SIRS Revisi 6.3* (Sesditjen Yankes, 15-11-2024),
berlaku untuk data mulai Januari 2025.

- RL 1.x dan RL 2 dilaporkan via RS Online, ASPAK, dan SISDMK.
- RL 3–5 dilaporkan via `https://sirs6.kemkes.go.id/v3`. Laporan bulanan paling
  lambat tanggal 10; laporan tahunan paling lambat 31 Maret.
- **Kemenkes tidak menyediakan API unggah RL.** Menu Pelaporan menampilkan dan
  mengekspor CSV dengan urutan kolom formulir SIRS 6.3 untuk diinput atau disalin.

| Kode | Isi | Catatan implementasi |
|---|---|---|
| RL 1 | Profil + TT per ruang/kelas + SDM | Ringkasan pendukung RS Online |
| RL 3.1 | Indikator: BOR, ALOS, BTO, TOI, NDR, GDR per ruang + rata-rata | Dari data RL 3.2 |
| RL 3.2 | Rawat inap: awal bulan, masuk, pindahan, dipindahkan, keluar hidup, mati L/P < 48 jam & ≥ 48 jam, lama dirawat, akhir bulan, hari perawatan + rincian per kelas (VVIP/VIP/I/II/III/Khusus), alokasi TT | Baris per ruang; petakan ke jenis pelayanan SIRS saat input |
| RL 3.3 | Rawat darurat: rujukan/non rujukan, tindak lanjut, mati di IGD L/P, DOA, luka-luka, false emergency | Kategori otomatis (Kebidanan, Psikiatrik, Bayi, Anak, Geriatri, Bedah, Non bedah). KLL dan kekerasan diisi manual. DOA belum tercatat |
| RL 3.4 | Pengunjung baru/lama | Pasien unik |
| RL 3.5 | Kunjungan RJ per poli: dalam/luar kab/kota × L/P, baris 66 & 77 | Dibanding kota RS di Pengaturan |
| RL 3.6 | Kebidanan: 10 kelompok kegiatan (buku KIA, ANC, persalinan 3.1–3.4, komplikasi obstetri & non obstetri, aborsi, prematur, nifas) × rujukan medis RS/Bidan/Puskesmas/Faskes lain, hidup/mati, rujukan non medis, non rujukan, dirujuk | Form RME **KIA & KB → Kebidanan** (`kia_kebidanan`). Asal rujukan bawaan dari cara masuk; hidup/mati & dirujuk dari status pulang. Kematian hanya pada komplikasi penyebab utama; buku KIA 1× per ibu |
| RL 3.7 | Neonatal, bayi & balita (baris A 1–7, B 8–17) dengan kolom sama seperti RL 3.6 | Form RME **KIA & KB → Neonatal/Bayi/Balita** (`kia_neonatal`): status lahir, usia gestasi, berat lahir, komplikasi, imunisasi, skrining, gizi buruk. Baris 1 (berat × gestasi), 3 (kematian neonatal dari kunjungan bayi), 4.3 BBLR, 8, 9, 17 otomatis. Juknis mencetak "10.7" → ditulis 11.7 |
| RL 3.8 | Laboratorium: jumlah & rata-rata nilai L/P per pemeriksaan | |
| RL 3.9 | Radiologi: jumlah per pemeriksaan | Kelompokkan ke baris SIRS saat input |
| RL 3.10 | Rujukan: masuk (Puskesmas/RS/faskes lain), dikembalikan, dirujuk keluar, diterima kembali | |
| RL 3.11 | Gigi & mulut: jumlah per 16 jenis kegiatan (tahunan) | Tindakan × pemetaan **Baris RL** di Master Layanan (`layanan.rl_baris` = `RL3.11:<no>`); termasuk tindakan odontogram yang memakai layanan |
| RL 3.12 | Pembedahan: 16 spesialisasi × khusus/besar/sedang/kecil/total | Operasi SELESAI; **golongan operasi** & **spesialisasi** diisi di Laporan Operasi (`laporan_operasi.golongan_operasi`, `spesialisasi_rl`). Tanpa golongan → tidak dihitung (peringatan); tanpa spesialisasi → Lain-lain |
| RL 3.13 | Rehabilitasi medik: 7 kelompok × jenis tindakan (tahunan) | Tindakan × `rl_baris` `RL3.13:<no>`; layanan KFR-FT/OT/TW/OP yang belum dipetakan → baris "Lain-lain" kelompoknya. Baris Fisioterapi/Okupasi/Wicara Anak = langsung + seluruh tindakan kelompoknya pada pasien < 18 th; TOTAL tanpa ganda |
| RL 3.14 | Pelayanan khusus: EKG, EMG, Echo, Endoskopi, HD, ..., Homecare 16.1–16.5, lesi pra-kanker serviks | Tindakan × `rl_baris` `RL3.14:<no>`; kategori ENDOSKOPI/HEMODIALISA otomatis baris 4/5 |
| RL 3.15 | Kesehatan jiwa: 8 jenis kegiatan × L/P (tahunan) | Satu kunjungan pada terapi utama (tindakan `RL3.15:<no>` bernilai terbesar). Kunjungan berdiagnosis utama F00–F99 tanpa tindakan terpetakan → Pemeriksaan Psikiatri |
| RL 3.16 | KB: 8 metode × pasca persalinan/pasca keguguran/interval/total, komplikasi, kegagalan, efek samping, drop out (tahunan) | Form RME **KIA & KB → Pelayanan KB** (`kia_kb`) |
| RL 3.17 | Pengadaan obat: jumlah item & item tersedia per generik/non-generik × Fornas (tahunan) | Master obat aktif; tersedia = stok > 0 akhir periode (periode lampau dari `stok_mutasi`). Generik dari isian **Obat generik** (`barang.is_generik`), kosong = tebakan nama |
| RL 3.18 | Farmasi resep: generik/non-generik × Fornas, kolom RJ/IGD/RI (per R/) | Tahunan; generik = isian Master Obat, kosong = nama diawali nama generik |
| RL 3.19 | Cara bayar | Tahunan |
| RL 4.1 | Morbiditas RI: per ICD-10, 25 kelompok umur × L/P, hidup+mati & mati L/P/total | Jam lahir tidak tercatat, sehingga bayi < 1 hari masuk ke "1–23 jam" |
| RL 4.2 / 4.3 | 10 besar penyakit / kematian RI (3 karakter ICD; tanpa O80, O82, R, V–Z) | |
| RL 5.1 | Morbiditas RJ: kasus baru per umur × L/P + jumlah kunjungan L/P | |
| RL 5.2 / 5.3 | 10 besar kasus baru / kunjungan RJ | |

Semua formulir RL 3.1–3.19 kini dibangkitkan (judul, baris & urutan kolom mengikuti juknis 6.3 hlm. 27–52;
salinan: https://arissusanto.com/wp-content/uploads/2024/11/JUKNIS-SIRS-6.3-2025.pdf). Definisi baris & agregasi:
`backend/src/modules/pelaporan/rl3-kegiatan.js` (uji: `tests/rl-kegiatan.test.js`); query: `rl3-kegiatan.service.js`.
Kebutuhan pemetaan / pengisian agar angka lengkap:

- **Master → Layanan & Tindakan → Baris RL**: petakan setiap layanan gigi, rehab medik, pelayanan khusus & jiwa
  ke baris RL 3.11/3.13/3.14/3.15. Tindakan dengan layanan belum dipetakan tidak terhitung (seed hanya memetakan EKG).
- **Laporan Operasi**: isi golongan operasi & spesialisasi (RL 3.12).
- **RME → tab KIA & KB**: catatan kebidanan, neonatal/bayi/balita, dan pelayanan KB (RL 3.6, 3.7, 3.16).
  Bayi baru lahir sebaiknya didaftarkan sebagai pasien/kunjungan sendiri agar kematian neonatal (baris 3) & status
  hidup/mati/dirujuk bayi terbaca; kelahiran yang dicatat di kunjungan ibu hanya mengisi baris 1/2/4–8.
- **Master Obat → Obat generik**: isi bila tebakan dari nama tidak tepat (RL 3.17/3.18).

---

## 7. Keamanan

- Client Secret dan password SIRANAP disimpan terenkripsi (`core/vault.js`) dan tidak
  pernah dikirim ke browser. `integrasi_log` mencatat setiap panggilan **tanpa**
  token atau rahasia, dan tanpa data pribadi: NIK di URL disamarkan, body request/response
  diringkas menjadi `resourceType`/`id`/status per entry (OperationOutcome tetap utuh).
  Bundle & respons lengkap tersimpan di `satusehat_antrian` (detail per kunjungan).
- POST (tidak idempoten) tidak diulang langsung setelah timeout/5xx ambigu; pengulangan
  diserahkan ke worker yang mencari Encounter/Location/Patient bayi dulu agar tidak ganda.
  Semua panggilan menolak redirect (anti SSRF).
- ID dari server (`Encounter`, `Patient`, `Location`) divalidasi dengan regex
  `SAFE_ID_RE` sebelum dipakai di path URL. NIK divalidasi 16 digit. Kode KFA/LOINC
  divalidasi formatnya.
- Izin:
  - `satusehat.lihat`, `satusehat.kirim`, `satusehat.mapping`.
  - Cari IHS pasien juga boleh untuk `pasien.tambah` / `pasien.ubah`.
  - IHS nakes, Location, dan KFA juga boleh untuk `master.kelola`.
  - Semua aksi tulis dicatat di `audit_log`.
- Narrative Composition di-escape (XHTML) untuk mencegah injeksi.

## 8. Yang hanya bisa diverifikasi dengan kredensial asli

- Penerimaan validator SATUSEHAT terhadap: SpO2 59408-5 (belum ada contoh resmi),
  Specimen.type hasil tebakan, alergi teks tanpa kode, dan Location tanpa ekstensi kelas
  (ICU/KRIS).
- Bentuk respons `POST Patient` bayi (MPI mengembalikan `data.patient_id`; kode juga
  menerima `id`).
- Pemetaan `id_tt` SIRANAP (dari `Referensi/tempat_tidur`), serta apakah PUT
  menerima `id_t_tt` dan `id_tt` bersamaan (juknis tidak konsisten). SIMRS mengirim
  keduanya.
- Kuota/rate-limit produksi (klien sudah menangani 429 dengan coba ulang).
- Fase KLINIS/TINDAK_LANJUT (contoh JSON lengkap hanya ada di koleksi Postman):
  struktur `linkId` QuestionnaireResponse Q0007 (SIMRS memakai 1.x/2.x/3.x + item 4
  MedicationRequest), display jawaban CTAS (dipakai display resmi LOINC), display kode
  Kemkes `inpatient-admission`/`spri`/`TK000068`/KPTL 10913, dan performer ServiceRequest
  rujukan berupa display nama faskes (ID Organization faskes tujuan belum tersedia).

## Sumber

- SATUSEHAT Platform docs:
  - Encounter: https://satusehat.kemkes.go.id/platform/docs/id/fhir/resources/encounter/
  - Location: https://satusehat.kemkes.go.id/platform/docs/id/fhir/resources/location/
  - Organization: https://satusehat.kemkes.go.id/platform/docs/id/fhir/resources/organization/
  - Medication: https://satusehat.kemkes.go.id/platform/docs/id/fhir/resources/medication/
  - AllergyIntolerance: https://satusehat.kemkes.go.id/platform/docs/id/fhir/resources/allergy-intolerance/
- Playbook:
  - Rawat Jalan: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rme-rawat-jalan/
  - IGD: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/igd/
  - Rawat Inap: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rawat-inap-new/
  - Kefarmasian: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/kefarmasian/
- MPI / pasien bayi:
  - https://satusehat.kemkes.go.id/platform/docs/id/master-data/master-patient-index/rest-api-mpi/
  - https://satusehat.kemkes.go.id/platform/docs/id/master-data/master-patient-index/pasien-bayi/
- KFA: https://satusehat.kemkes.go.id/platform/docs/id/master-data/kfa/rest-api-kfa/
- Postman resmi "SATUSEHAT PUBLIC": https://www.postman.com/satusehat/workspace/satusehat-public
  (01 Rawat Jalan, 02 Rawat Inap, 03 IGD, 04 Farmasi, 49 Data Kelahiran, Master Data API v2.0)
- RS Online v3: https://sirs.kemkes.go.id/fo/downloads/bridging_rs_online_versi3_27012026.pdf
- Juknis SIRS 6.3 (salinan): https://arissusanto.com/wp-content/uploads/2024/11/JUKNIS-SIRS-6.3-2025.pdf
- PMK 1171/2011 SIRS: https://jdih.kemkes.go.id/common/dokumen/PMK%20No.%201171%20ttg%20Sistem%20Informasi%20Rumah%20Sakit.pdf
