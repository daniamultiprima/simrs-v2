# Analisis Gap Lanjutan — 17 November 2026

> **Status 18 Nov 2026: seluruh butir N1, N2 & N3 di dokumen ini SUDAH DIBANGUN** (migrasi 670–759, 790–793;
> 21 paket kerja), masing-masing dengan tes otomatis. Total suite backend 998 tes: 983 lolos, 0 gagal (15
> E2E dijalankan terpisah dan lolos). Instalasi dari nol (173 migrasi + seed), `tsc`, `eslint`, dan
> `next build` (374 halaman) lolos; backup terenkripsi teruji dapat dipulihkan.
>
> **Yang masih perlu diuji dengan pihak ketiga sebelum produksi** (adapter sudah ada, nonaktif bawaan, diuji
> dengan server tiruan): kredensial sandbox SATUSEHAT (ImagingStudy/DICOM Router, Rujukan, Kefarmasian, TTE,
> Klaim BPJS, Data Kelahiran, KYC mode terenkripsi), E-Klaim RS (SITB, special CMG, field 5.10.6, payor 73),
> VClaim trust-mark (surat kontrol & JumlahSEP untuk APM), distributor e-Meterai, bank SNAP BI & jembatan ECR
> EDC, TPA/asuransi, Dukcapil wajah (PKS), agen KTP-el, perangkat ICU (RTMMS/vendor), nurse call, PACS DICOMweb,
> WhatsApp Cloud API (template disetujui Meta), penyedia AI (wajib DPIA disetujui DPO). Format impor/ekspor
> SPEED, e-Watch, Si-INTAN, SIPD-BLUD/SAKTI, INAPROC, RL 3.19.x PPRA (Juknis Rev.7) perlu dicocokkan dengan
> templat resmi. Asumsi tiap integrasi tercatat di kepala berkas adapternya.

Lanjutan [ANALISIS-GAP-2026.md](ANALISIS-GAP-2026.md) (6 Nov 2026). Sejak analisis itu, hampir seluruh
backlog P1 dan sebagian besar P2 sudah dibangun: bed management, KRIS, MPP, ICU flowsheet, response
time IGD, RRT, utilisasi & pra-operasi OK, alergi terstruktur, formularium/LASA/PPRA, MESO/PTO/UDD,
PROGNAS, klaim elektronik + TTE resume + naik kelas, gerbang biometrik SEP, PDP, mode downtime,
asesmen keamanan, jasa pelayanan, pengkajian RM, dashboard direksi, API FHIR.

Dokumen ini memuat **apa yang masih belum ada**, dari 4 riset paralel:
1. regulasi Kemenkes, akreditasi & pelaporan nasional;
2. JKN/BPJS, penjamin lain & keuangan;
3. kebutuhan & keluhan RS (jurnal, Ombudsman, PERSI, KAK, vendor);
4. integrasi & teknologi.

Setiap butir sudah diperiksa terhadap kode (`backend/src`, `frontend/src`, `backend/database/migrations`)
per 17 Nov 2026.

**Status:** **Belum** = tidak ada kode · **Sebagian** = ada tetapi kurang (dijelaskan).
**Effort:** S (≤ beberapa hari) · M (1–3 minggu) · L (> 3 minggu). ⛓ = butuh pihak ketiga
(PKS, kredensial, perangkat, juknis). Sumber [P] = primer, [S] = sekunder.

---

## 1. Ringkasan

**Bug yang perlu segera diperbaiki**
- **Aging klaim JKN** (`klaim.service.js` `aging()`) hanya mengambil kunjungan ≤ 180 hari. Klaim yang
  belum terkirim lewat 6 bulan (kedaluwarsa, Perpres 82/2018) **hilang dari daftar tanpa peringatan**.
- **Surveilans SKDR** memakai dasar Permenkes 1501/2010 (sudah dicabut Permenkes 1/2026) dan tenggat
  seragam 24 jam. Dengue sekarang wajib dilapor ≤ 3 jam (SE P2P 861/2026).
- **ImagingStudy SATUSEHAT tidak tersambung.** Tabel/kolom ACSN (migrasi 611) dan listener HL7 sudah
  ada, tetapi tidak ada kode yang mengisi ACSN, memicu MWL, atau memantau kedatangan ImagingStudy.
  Ini salah satu dari 5 modul wajib SE 971/2026.

**Tenggat terdekat**
- **31 Des 2026**: semua RS sudah melapor limbah B3 lewat SPEED (SE Dirjen Keslan 2266/2026). v2 belum
  punya modul limbah sama sekali.
- **16 Jan 2027**: PP 33/2026 PDP berlaku. Modul PDP sudah ada.
- **Juni 2027**: klaim JKN elektronik penuh. Playbook SATUSEHAT "Klaim BPJS V2" dan "TTE" sudah terbit
  (sandbox), jadi perlu dipantau.

**Regulasi 2026 yang terlewat di analisis 6 Nov:** Permenkes 1/2026 (KLB, wabah & bencana — rencana
bencana RS), Permenkes 5/2026 (resep elektronik bagian RME, unggah resep fisik, vigilans via SIKN),
SE 539/2026 (peserta JKN nonaktif sementara tidak boleh ditolak), SE 2266/2026 (limbah B3), SE
7066/2026 (klasifikasi RS baru), RL 3.19.8 PPRA (1 Jul 2026), POJK 36/2025 (risk sharing asuransi
swasta), PER-12/PJ/2026 (e-Bupot Coretax, 1 Okt 2026), KMK 951/2026 (perangkat lunak/AI sebagai alkes),
dan playbook SATUSEHAT Rujukan v6.1, Data Kelahiran, SMPK v1.5, TTE v1.1, Klaim BPJS V2.

**Tidak ditemukan regulasi primer baru antara 6 dan 17 Nov 2026.**

---

## 2. Backlog berprioritas

### P1 — Wajib regulasi, tenggat, atau bug

| ID | Pekerjaan | Dasar | Status v2 | Effort |
|---|---|---|---|---|
| N1-01 | Perbaiki **aging klaim**: tampilkan klaim > 6 bulan sebagai KEDALUWARSA (bukan disembunyikan) + peringatan H-30 | Perpres 82/2018 | Bug | S |
| N1-02 | **Surveilans KLB sesuai Permenkes 1/2026**: tenggat per penyakit (dengue 3 jam, dll.), ganti dasar hukum, tenggat tampil di worklist | Permenkes 1/2026 [P]; SE P2P 861/2026 [P] | Sebagian (`surveilans.service.js:93` 24 jam tetap) | S |
| N1-03 | **Limbah B3**: logbook timbulan per jenis, neraca per semester, manifest/Festronik pengangkut berizin, ekspor laporan SPEED | SE Keslan 2266/2026 [P], PP 22/2021 | Belum | M |
| N1-04 | **ImagingStudy end-to-end**: ACSN saat order radiologi (≤ 16 karakter), ServiceRequest dikirim **sebelum** pemeriksaan, MWL/ORM ke modalitas, pantau `ImagingStudy?identifier=acsn` | SATUSEHAT DICOM [P]; SE 971/2026 [S] | Sebagian (skema ada, tidak terpanggil) | M ⛓ PACS |
| N1-05 | **Dashboard kepatuhan 5 modul SATUSEHAT** (Encounter, Condition, Medication, Specimen, ImagingStudy) + daftar kekurangan per kunjungan | SE 971/2026 [S]; SATUSEHAT RME 1-9-2026 [P] | Sebagian (hanya Encounter & Condition di BI) | S |
| N1-06 | **E-Klaim**: `sitb_validate` untuk diagnosis TB A15–A19 | Manual WS E-Klaim 5.10 [S] | Belum | S |
| N1-07 | **E-Klaim stage 2 / Special CMG** (prosthesis, prosedur, obat, investigasi) + pilihan di UI | Manual E-Klaim 5.10 [S]; PMK 3/2023 [P] | Belum (hanya stage 1) | S |
| N1-08 | **E-Klaim field 5.10.6**: persalinan (usia kehamilan, G/P/A, SHK), APGAR, ventilator, dializer single use, kantong darah, alteplase, payor 73 bayi baru lahir, `generate_claim_number` non-JKN | Manual E-Klaim 5.10 [S] | Belum (APGAR sudah ada di `kia/kelahiran.js` tapi tidak dikirim) | M |
| N1-09 | **Peserta JKN nonaktif sementara**: status "JKN tertunda", surat untuk Dinsos (reaktivasi), pengingat 3 bulan, konversi ke JKN + SEP setelah aktif | SE Dirjen Keslan 539/2026 [P] | Sebagian | S–M |
| N1-10 | **SATUSEHAT Rujukan** (juknis v6.1 sudah terbit): Task pra-permintaan & rekomendasi faskes, Bundle ServiceRequest+CarePlan, persetujuan RI/IGD, rujuk balik, Master Sarana Index | Playbook Rujukan v6.1 21-8-2026 [P]; Permenkes 16/2024 | Sebagian (hanya SR rujukan keluar) | L ⛓ |
| N1-11 | **PPRA format SIRS RL 3.19.x** (% pasien dapat antibiotik, pola kuman/MDRO, **3.19.8 kepatuhan antibiotik empiris pneumonia/sepsis/ISK**) + line list isolat untuk NCC | Kepdirjen 1476/2026; RL 3.19.8 [S] — **verifikasi juknis Rev.7 dulu** | Sebagian (DDD/AWaRe/antibiogram ada) | M |
| N1-12 | **Rekam dosis radiasi** (CTDIvol/DLP/DAP/kVp/mAs) + ekspor Si-INTAN/DRL | Perba BAPETEN 4/2020 [P] | Belum | M |
| N1-13 | **Registri KJSU** (kanker TNM/stadium, stroke NIHSS/onset, jantung, uronefrologi) via SATUSEHAT | SE Yankes 46830/2024 [P] (wajib RS vertikal & pengampuan) | Belum | L |
| N1-14 | **Keuangan BLU/BLUD** (LK basis SAP: LRA/LO/LPE/SAL, RBA, SIPD-BLUD, SAKTI) — **hanya bila menyasar RSUD/RS vertikal** | Permendagri 79/2018 [P] | Belum | L |

### P2 — Penting (pendapatan, akreditasi, keluhan publik, keandalan)

**JKN & penjamin**

| ID | Pekerjaan | Dasar / bukti | Status | Effort |
|---|---|---|---|---|
| N2-01 | Pending/dispute terstruktur: kategori alasan, SLA, lampiran jawaban, eskalasi TKMKB, impor hasil verifikasi | DJSN/Kontan 4-11-2026 [S]; ARSSI pending 13,7% | Sebagian | M |
| N2-02 | Denda keterlambatan bayar BPJS 1%/bulan + tanggal BA kelengkapan | Perpres 82/2018 [S] | Belum | S |
| N2-03 | Multi-penjamin/COB berjenjang: KLL (Jasa Raharja s.d. Rp20 jt lalu BPJS), KLL + KK, JKN + asuransi tambahan (selisih naik kelas); data LP polisi & GL JR Care | BPJS Kes 2025 [S]; PKS JR Care [P] | Belum (satu `penjamin_id` per kunjungan) | L |
| N2-04 | Kasus kecelakaan kerja BPJS TK (e-PLKK), Taspen/Asabri: data kasus, GL, tenggat 12 bulan | BPJS TK 25-5-2026 [P] | Sebagian | M |
| N2-05 | **Risk sharing asuransi swasta 5%** (maks Rp300 rb RJ / Rp3 jt RI) sebagai porsi pasien | POJK 36/2025, berlaku 22-3-2026 [P] | Belum | S |
| N2-06 | Klaim alat bantu kesehatan non-CBG (kacamata, ABD, protesa, korset, kruk): plafon per kelas, frekuensi | Permenkes 3/2023 Ps. 47 [P] | Belum | M |
| N2-07 | Deteksi potensi kecurangan internal: pola per DPJP/koder, fragmentasi, cloning CPPT, register kasus | Permenkes 16/2019 [P] | Sebagian (audit pra-kirim) | M |
| N2-08 | Coretax: PPh 21 bukan pegawai (dokter mitra, BP21), PPh 23 vendor (BPPU), ekspor XML | PER-12/PJ/2026 [S] | Belum | M |

**SATUSEHAT lanjutan**

| ID | Pekerjaan | Dasar | Status | Effort |
|---|---|---|---|---|
| N2-09 | Langkah Playbook Rawat Inap v6.0 yang belum dikirim: FamilyMemberHistory, MedicationStatement, **MedicationAdministration (dari eMAR)**, Observation fisik/fungsional, ClinicalImpression, Goal, RiskAssessment, CarePlan discharge planning | Playbook RI v6.0 [P] | Belum | M–L |
| N2-10 | **SMPK** (sertifikat penyebab kematian WHO: I.a–I.d + interval, ICD per baris) → Composition + Observation | Playbook SMPK v1.5 [P] | Sebagian (surat kematian teks bebas) | M |
| N2-11 | **Data Kelahiran → akta digital SIAK**: RelatedPerson, Observation bayi, DocumentReference SKL, Task akta | Playbook Data Kelahiran v1.0 [P]; peluncuran 11-8-2026 [P] | Sebagian | M ⛓ |
| N2-12 | Use case lain: TB (EpisodeOfCare, ganti entri ganda SITB), SHK, HIV, Gigi, MCU, ANC/INC/PNC | Daftar modul SATUSEHAT [P] | Belum | M per modul |
| N2-13 | Pasien tanpa NIK (WNA/paspor, tak dikenal) di MPI SATUSEHAT | Menu MPI SATUSEHAT [P] | Belum (Encounter tertahan) | S–M |
| N2-14 | KFA ALKES/BMHP (pencarian masih dikunci `farmasi`) | Rilis SATUSEHAT 7.16 [P] | Sebagian | S |
| N2-15 | Kefarmasian: DocumentReference resep + nomor resep nasional | Playbook Kefarmasian v1.3 [P] | Belum | M ⛓ |
| N2-16 | TTE via SATUSEHAT (Provenance/Task) & Klaim BPJS via SATUSEHAT (ChargeItem/Invoice/Coverage) — **pantau, masih sandbox** | Playbook TTE v1.1, Klaim V2 [P] | Belum | M / L |

**Regulasi & akreditasi lain**

| ID | Pekerjaan | Dasar | Status | Effort |
|---|---|---|---|---|
| N2-17 | MFK: K3RS (tertusuk jarum + PEP, PAK), **rencana bencana RS + simulasi + registrasi korban massal**, inventaris B3/MSDS, log utilitas, ICRA | STARKES MFK; Permenkes 1/2026 Ps. 104–105 [P]; Permenkes 66/2016 | Belum | M–L |
| N2-18 | Audit klinis, OPPE per DPJP, indikator luaran (mortalitas, readmisi, ILO) otomatis dari RME | STARKES PMKP/KPS; arah akreditasi berbasis luaran [S] | Belum | M |
| N2-19 | Klasifikasi RS model baru (Dasar–Paripurna + kelas A–D tarif + layanan unggulan) | Permenkes 6/2026; SE 7066/2026 [P] | Sebagian | S |
| N2-20 | Unggah resep fisik/luar ke SIKN | Permenkes 5/2026 Ps. 78 [P] (juknis belum) | Sebagian | S |
| N2-21 | Vigilans alat kesehatan (KTD alkes) + ekspor e-Watch | Permenkes 5/2026 Ps. 104 [P] | Belum | S |
| N2-22 | Penilaian SaMD (CDSS, EWS/RRT, saran koding AI): dokumen intended use & validasi | KMK 951/2026 [S] | Belum | S |
| N2-23 | Registrasi penelitian & rekam kegiatan peserta didik (RS pendidikan) | Permenkes 6/2026 Ps. 30, 34 [P] | Belum | M |

**Kebutuhan pasien & petugas (keluhan publik/jurnal)**

| ID | Pekerjaan | Bukti | Status | Effort |
|---|---|---|---|---|
| N2-24 | Notifikasi proaktif: estimasi menit tunggu, "giliran ±3 lagi", **obat siap diambil**, survei otomatis | Ombudsman 2025 (obat 3 jam, tunggu 4–6 jam) [P] | Sebagian | S |
| N2-25 | Waktu tunggu obat dipisah racikan (≤60') & non-racikan (≤30') | Keslan 20-11-2025 [P]; Kepmenkes 129/2008 | Sebagian | S |
| N2-26 | Pencatatan kekosongan obat: item tidak terlayani/diganti/beli luar, penggantian ke pasien JKN | Ombudsman Sumut & Papbar 2025 [P] | Sebagian | S–M |
| N2-27 | Estimasi biaya sebelum layanan (RI/operasi/paket) | Komisi IX; Republika 2026 [S] | Belum | M |
| N2-28 | Kurangi beban dokumentasi: templat/teks cepat CPPT, salin dari CPPT sebelumnya, resep favorit/ulang | Scoping review 2025; jurnal RSUD [S] | Belum | S–M |
| N2-29 | APM/kiosk **SEP mandiri** (rujukan/kontrol → biometrik → SEP → antrean poli) | KAK RSUD; PERSI Award 2025 [S] | Sebagian (kiosk antrean saja) | M |
| N2-30 | Aplikasi/PWA staf + **push notification** (nilai kritis, konsul, verifikasi CPPT, TTE) + worklist "pasien saya" DPJP | DPJP Mobile Kariadi [P] | Sebagian (manifest saja) | M |
| N2-31 | WhatsApp Business resmi (template HSM, webhook status, opt-out) | Meta pricing 1-7-2025 [P] | Sebagian (gateway generik) | S–M ⛓ |

**Keandalan & keamanan**

| ID | Pekerjaan | Dasar | Status | Effort |
|---|---|---|---|---|
| N2-32 | HA/DR: replikasi MySQL, PITR binlog, RPO/RTO; Socket.IO adapter & worker ber-lock agar bisa multi-instans | MRMIK; KAK (uptime, RTO) [S] | Belum (backup harian, RPO ±24 jam) | M–L |
| N2-33 | Observabilitas: metrik, alert (antrean SATUSEHAT/BPJS macet), uptime | Praktik operasi | Sebagian (`/health`) | S–M |
| N2-34 | CI/CD + kontainer (89 berkas uji belum jalan otomatis) | Praktik rekayasa | Belum | S–M |
| N2-35 | Autosave draf formulir klinis (data hilang saat listrik padam) | Jurnal Babel 2024 [S] | Belum | S |
| N2-36 | Penerusan log keamanan ke SIEM | Perpres 82/2022; TTX BSSN–Kemenkes 27-10-2026 [P] | Sebagian | S |
| N2-37 | HL7 v2 ADT keluar (A01/A04/A08/A03, A40 gabung pasien) ke LIS/RIS/PACS | HL7 v2.5.1; IHE [P] | Belum | M |
| N2-38 | Barcode GS1/UDI obat, alkes & implan (implan masih teks bebas) | GS1; KFA ALKES | Belum | S–M |
| N2-39 | Viewer DICOMweb (QIDO/WADO-RS, OHIF) di RME | DICOM PS3.18 [P] | Sebagian | M ⛓ PACS |

### P3 — Nilai tambah & diferensiasi

| ID | Pekerjaan | Catatan | Effort |
|---|---|---|---|
| N3-01 | Saran koding AI ICD-10/ICD-9/iDRG + skor keyakinan (koder tetap memutuskan) | PERSI 2025; kriteria pembanding vendor 2026. Butuh DPIA & penilaian SaMD | M–L |
| N3-02 | AI scribe/ambient (SOAP & ringkasan pulang dari percakapan) | Epic, Siloam, vendor lokal. DPIA wajib | L ⛓ |
| N3-03 | Telekonsultasi pasien + tele-expertise antar-RS (hub–spoke) | Kemenkes TeleNICU 16-9-2026 | L |
| N3-04 | Multi-RS/grup: master bersama, konsolidasi laporan, SSO | Arah SIMRS terpusat 42 RS vertikal | L |
| N3-05 | Bridging TPA host-to-host (eligibilitas, GL online, fast-track discharge) | AdMedika 2025 | M ⛓ |
| N3-06 | Chatbot WA dua arah (daftar, batal, cek antrean, komplain bertiket) | Brosur vendor | M |
| N3-07 | Portal lanjutan: resep ulang kronis, pengingat obat, akses keluarga/wali, komplain online bertiket | MySiloam | M |
| N3-08 | e-Meterai pada kuitansi/invoice > Rp5 juta | UU 10/2020 | M ⛓ |
| N3-09 | Patient-level costing (biaya riil vs tarif CBG/iDRG) | Kesiapan iDRG | L |
| N3-10 | Cicilan/janji bayar piutang pasien | Praktik RS | S–M |
| N3-11 | Bank via SNAP BI & integrasi EDC (ECR) | BI SNAP [P] | M ⛓ |
| N3-12 | Dukcapil biometrik wajah, pembaca e-KTP/IKD | Dukcapil 2026 [S] | M ⛓ |
| N3-13 | Integrasi perangkat ICU (IHE PCD), nurse call ke bed board | IHE PCD; KRIS K04 | L ⛓ |
| N3-14 | Transfusi closed-loop di samping pasien, pelacakan ASI perah | HIMSS EMRAM 6–7 | S–M |
| N3-15 | Serah terima dinas SBAR otomatis & klasifikasi ketergantungan pasien | Jurnal keperawatan 2025 | M |
| N3-16 | Portal MCU korporat (HR unduh hasil & rekap) | Pasar MCU | M |
| N3-17 | Riwayat lintas fasyankes dari SATUSEHAT RME + KYC SATUSEHAT Mobile | SATUSEHAT RME [P] | M ⛓ |
| N3-18 | IHE PIX/PDQ, XDS/MHD (grup RS/HIE); i18n portal (pasien WNA) | — | M |
| N3-19 | INAPROC/Katalog v6, SAKTI/SIMAK-BMN (RS pemerintah) | Kepka LKPP 177/2024 [S] | M–L ⛓ |
| N3-20 | Anggaran/RKAP & realisasi per pusat biaya (RS swasta) | — | M–L |
| N3-21 | Pantau: QR waktu tunggu Kemenkes, pola tarif nasional/pagu tarif (Permenkes 6/2026 Ps. 71) | Belum ada instrumen/pagu | S |

**Urutan yang disarankan.** N1-01, N1-02, N1-05, N1-06, N1-07 (semua S, cepat), lalu N1-03 (tenggat
31 Des 2026) dan N1-04. Setelah itu N1-09, N1-08, dan paket keluhan publik N2-24 s.d. N2-28 (S–M). P1
yang L (N1-10, N1-13, N1-14) dijadwalkan sesuai segmen RS sasaran.

---

## 3. Keluhan pengguna SIMRS (jurnal & publik) dan posisi v2

| Keluhan | Posisi v2 |
|---|---|
| Beban dokumentasi, kerja ganda | Sebagian — form dinamis & satu kunjungan; teks cepat, salin-maju, input suara belum (N2-28, N3-02) |
| Lambat, server/jaringan, data hilang | Sebagian — indeks performa & mode downtime; autosave, HA, alert belum (N2-32–35) |
| Pelatihan & evaluasi pengisian kurang | Sebagian — bantuan kontekstual, pengkajian RM; dasbor kepatuhan pengisian per petugas & mode latihan belum |
| TTE, verifikasi, modul keperawatan/keuangan | Sudah |
| Antrean & waktu tunggu obat (Ombudsman) | Sebagian — TaskID, layar farmasi; ETA, notifikasi, racikan belum (N2-24–25) |
| Obat kosong, disuruh beli di luar | Sebagian — ROP ada; pencatatan kekosongan belum (N2-26) |
| Tagihan tidak transparan | Sebagian — rincian di portal; estimasi biaya belum (N2-27) |
| Menunggu kamar 1–2 hari | Sudah sebagian besar — daftar tunggu bed, boarding IGD |

---

## 4. Catatan verifikasi

- SE 971/2026 (5 modul wajib) masih dari sumber sekunder; cek di Ditjen Yankes.
- Penomoran RL 3.19.1–3.19.8 PPRA berasal dari Juknis SIRS Rev.7 yang hanya terlihat di blog; di Juknis
  6.3, RL 3.19 adalah "Cara Bayar". Unduh juknis resmi di sirs.kemkes.go.id sebelum membangun N1-11.
- Manual E-Klaim 5.10 yang dirujuk adalah salinan (netlify), bukan domain Kemenkes. Cocokkan nama field
  dengan E-Klaim yang terpasang di RS (N1-06–08).
- Playbook TTE, Klaim BPJS V2, Kefarmasian, Data Kelahiran & TB masih sandbox; belum ada SE yang
  mewajibkan produksinya.
- Akreditasi berbasis luaran baru berupa pernyataan pejabat (24-7-2026); indikatornya belum terbit.
- Tidak ditemukan dasar konkret untuk: Permenkes AI, kewajiban pusat data dalam negeri untuk RS swasta,
  revisi INM 2026, kewajiban CKG di RS, Permenkes telemedisin baru.
- Banyak bukti pasar berasal dari MedMinutes (juga pesaing). Makalah PERSI Award 2025 adalah naskah yang
  dikirim, belum tentu pemenang.
- Dokumen KAK SIMRS 2024–2026 yang lengkap tidak bisa diunduh publik; frekuensi fitur per KAK tidak bisa
  dihitung.

---

## 5. Sumber utama

**Regulasi (primer)**
- Permenkes 1/2026 KLB, Wabah & Krisis Kesehatan: https://www.peraturan.go.id/files/permenkes-no-1-tahun-2026.pdf
- SE Dirjen P2P HK.02.02/C/861/2026 (dengue ≤ 3 jam): https://jdih.kemkes.go.id/storage/documents/pdfs/2026sedirjenpp861.pdf
- Permenkes 5/2026 (Ps. 78 resep, Ps. 104 vigilans): https://www.peraturan.go.id/files/permenkes-no-5-tahun-2026.pdf
- Permenkes 6/2026 Rumah Sakit: https://keslan.kemkes.go.id/unduhan/fileunduhan1781756445_389608.pdf
- SE Dirjen Keslan HK.02.02/D/2266/2026 limbah B3: https://keslan.kemkes.go.id/unduhan/fileunduhan1781657987_109889.pdf
- SE Dirjen Keslan HK.02.02/D/7066/2026 klasifikasi RS: https://keslan.kemkes.go.id/unduhan/fileunduhan1792477331_450993.pdf
- SE Dirjen Yankes HK.02.02/D/46830/2024 KJSU: https://keslan.kemkes.go.id/unduhan/fileunduhan_1735012970_885405.pdf
- SE 539/2026 peserta JKN nonaktif: https://kemkes.go.id/id/keselamatan-pasien-prioritas-rs-tak-boleh-tolak-peserta-jkn-nonaktif-sementara
- Perba BAPETEN 4/2020 & Si-INTAN: https://www.bapeten.go.id/upload/78/5bfbb0dff7-0742-pengumuman-alamat-pengganti-web-si-intanrev.pdf
- POJK 36/2025: https://www.ojk.go.id/id/berita-dan-kegiatan/siaran-pers/
- Permenkes 3/2023 (alat bantu kesehatan): https://pasal.id/en/peraturan/permen/permenkes-no-3-tahun-2023
- Permenkes 16/2019 & Tim PK-JKN: https://kemkes.go.id/id/cegah-fraud-kemenkes-bentuk-tim-pencegahan

**SATUSEHAT (primer)**
- Daftar modul penerapan: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/
- Rawat Inap v6.0: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rawat-inap-new/
- Rujukan v6.1: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/rujukan/
- SMPK v1.5: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/smpk/
- Data Kelahiran v1.0: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/data-kelahiran/
- TTE v1.1: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/tanda-tangan-elektronik/
- Klaim BPJS V2: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/klaim-bpjs/
- Kefarmasian v1.3: https://satusehat.kemkes.go.id/platform/docs/id/interoperability/kefarmasian/
- Sistem DICOM: https://satusehat.kemkes.go.id/platform/docs/id/dicom-system/
- SATUSEHAT RME (1-9-2026): https://kemkes.go.id/id/satusehat-rme-dukung-bpjs-kesehatan-wujudkan-pembiayaan-berbasis-mutu-dan-outcome
- Akta lahir digital SATUSEHAT–SIAK: https://kemkes.go.id/id/integrasi-satusehat-siak-bayi-lahir-bisa-dapat-akta-kelahiran-kk-dan-kia-sekaligus

**JKN, keuangan & pasar (sekunder kecuali disebut)**
- Manual WS E-Klaim 5.10 (salinan): https://eklaim-manual-ws.netlify.app/
- Pending klaim (DJSN): https://insight.kontan.co.id/news/penyelesaian-pending-klaim-perlu-perbaikan-bersama-antara-rs-dan-bpjs-kesehatan
- BPJS TK–Jasa Raharja [P]: https://www.bpjsketenagakerjaan.go.id/berita/29593/
- e-Bupot PER-12/PJ/2026: https://news.ddtc.co.id/berita/nasional/1822887/
- RL 3.19.8 PPRA: https://legawa.com/2026/06/29/panduan-lengkap-perubahan-pelaporan-sirs-online-rl-3-19-8-strategi-rumah-sakit-menghadapi-era-baru-pengendalian-resistensi-antimikroba/
- KMK 951/2026 SaMD: https://veritask.ai/id/artikel/kepmenkes-951-2026-perketat-aturan-alat-kesehatan-berbasis-ai
- Ombudsman (waktu tunggu & kekosongan obat): https://ombudsman.go.id/perwakilan/news/r/pwkmedia--ombudsman-sumut-tegur-rsud-tanjung-pura-terkait-kekurangan-obat-untuk-pasien-bpjs
- Waktu tunggu obat (Keslan) [P]: https://keslan.kemkes.go.id/view_artikel/4229/mengapa-saat-mengambil-resep-obat-menunggu-lama
- PERSI Award 2025 (APM, AI koding, telekonsultasi): https://www.persi.or.id/wp-content/uploads/2025/10/
- SIMRS terpusat 42 RS vertikal [P]: https://keslan.kemkes.go.id/read/4209/42-rs-vertikal-kemenkes-percepat-integrasi-simrs-terpusat-dan-satusehat
- Panduan KAK SIMRS: https://medminutes.io/blog/kerangka-acuan-kerja-pengadaan-simrs-spesifikasi-wajib-dikunci/
- TTX siber BSSN–Kemenkes [P]: https://keslan.kemkes.go.id/read/4484/
