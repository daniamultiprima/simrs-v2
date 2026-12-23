# Integrasi Wajib & Fitur Unit — SIMRS v2

Matriks sistem eksternal yang **wajib/diharapkan** terhubung dengan SIMRS rumah sakit di
Indonesia, dasar hukumnya, status di SIMRS v2, dan apa yang dibangun pada fase ini
(migrasi 270–281). Tidak termasuk sistem keuangan daerah (SIMKEUDA, SIBAJA, SIPD,
pelaporan BLUD) maupun LKPP.

> **Cara membaca status**
> - **Terintegrasi**: API resmi & terdokumentasi, dikirim otomatis.
> - **Adapter siap, menunggu spesifikasi/PKS**: data terstruktur, antrean, retry & log sudah
>   jalan; pengiriman otomatis aktif begitu RS menerima juknis/kredensial (Konsol Sistem →
>   Integrasi). Sebelum itu petugas menginput di aplikasi resmi lalu menandai
>   "dilaporkan manual" + nomor registrasinya, sehingga kepatuhan tetap terlacak.
> - **Ekspor**: aplikasi tidak menyediakan API untuk SIMRS; SIMRS menyiapkan berkas dengan
>   kolom isian aplikasi.
>
> Riset dilakukan November 2026. Sejumlah sumber bersifat sekunder (jurnal, materi
> sosialisasi, blog vendor); butir yang belum terkonfirmasi dari sumber primer ditandai
> **(verifikasi)**. Cocokkan dengan juknis/JDIH terbaru sebelum audit kepatuhan.

## 1. Matriks integrasi

| # | Sistem | Sifat | Dasar hukum / acuan | API publik untuk SIMRS? | Status v2 | Dibangun fase ini |
|---|---|---|---|---|---|---|
| 1 | **SATUSEHAT** (FHIR R4) | Wajib | Permenkes 24/2022 (RME); PP 28/2024; SEB Kemenkes–BPJS HK.02.02/D/2431/2026 "No EMR, No Claim" (tahap lanjut klaim bulan layanan Juni 2027) **(verifikasi no. SEB)** | Ya | Terintegrasi (docs/SATUSEHAT.md) | Resource **Immunization** (modul Imunisasi) |
| 2 | BPJS VClaim, Antrean RS/Mobile JKN, Aplicares, Apotek Online, iCare | Wajib bagi RS mitra JKN | Perpres 82/2018 & perubahannya; katalog API BPJS | Ya | Terintegrasi (docs/BPJS.md) | — |
| 3 | E-Klaim INA-CBG / iDRG | Wajib bagi RS mitra JKN | Permenkes tarif JKN; juknis E-Klaim 5.10 | Ya (WS lokal) | Terintegrasi | — |
| 4 | SIRANAP / RS Online v3 | Wajib | Juknis RS Online v3 (27-01-2026); Permenkes 16/2024 (data TT untuk rujukan) | Ya | Terintegrasi | — |
| 5 | SIRS — RL revisi 6.3 | Wajib | Juknis SIRS 6.3 (Sesditjen Yankes, 15-11-2024) | Ya (sebagian) | Sebagian (dikerjakan agen RL) | — |
| 6 | Rujukan: **SISRUTE** / "SATUSEHAT Rujukan" | Wajib (rujukan berbasis kompetensi) | Permenkes 16/2024 (rujukan berbasis kompetensi, implementasi nasional 2026) | SISRUTE: bridging via kredensial Kemenkes; SATUSEHAT Rujukan: belum ada juknis publik | Modul rujukan + profil kompetensi RS sudah ada | Tidak dibangun. SISRUTE masih dipakai RS hingga 2025–2026; "SATUSEHAT Rujukan" baru muncul di sumber sekunder 2026 **(verifikasi)**. Data rujukan & kompetensi sudah terstruktur untuk dipetakan begitu juknis terbit |
| 7 | **SITB** (TBC) | Wajib lapor kasus | Perpres 67/2021 Penanggulangan TBC; Permenkes 67/2016 | Tidak (bridging lama SITT; juknis bridging SITB tidak publik) | Baru | **Adapter siap, menunggu spesifikasi/PKS**: notifikasi otomatis A15–A19, formulir TB.01/TB.03, antrean & retry |
| 8 | **SIHA 2.1** (HIV/AIDS & IMS) | Wajib lapor | Permenkes 23/2022 (HIV, AIDS & IMS) | Tidak | Baru | **Adapter siap, menunggu spesifikasi/PKS**: notifikasi B20–B24/Z21/O98.7 & A50–A64, akses khusus izin `surveilans.siha` |
| 9 | **SKDR / EWARS** — penyakit potensial KLB | Wajib (RS pelapor/sentinel sesuai penetapan Dinkes) | UU 17/2023 & PP 28/2024 (wabah); Permenkes 1/2026 tentang KLB, Wabah & Krisis Kesehatan (mencabut Permenkes 1501/2010 & 45/2014); tenggat W1 per penyakit: dengue ≤ 3 jam (SE Dirjen P2P HK.02.02/C/861/2026), suspek campak ≤ 24 jam (SE HK.02.02/C/1602/2026), lainnya 24 jam; Pedoman SKDR (24 penyakit) | Tidak | Baru | **Adapter siap, menunggu spesifikasi/PKS**: W1 otomatis dengan tenggat per penyakit + laporan kepatuhan + rekap mingguan W2 + cetak |
| 10 | **MPDN** — kematian ibu & perinatal | Wajib notifikasi | Pedoman AMP-SR; SE Dirjen Yankes (laporan ≤ tgl 4 bulan berikutnya) | Tidak | Baru | **Adapter siap, menunggu spesifikasi/PKS**: draf otomatis saat pemulangan meninggal (O00–O99 / bayi ≤ 28 hari) |
| 11 | **Imunisasi — ASIK** (Aplikasi Sehat IndonesiaKu) | Wajib catat & lapor | Permenkes 12/2017 Penyelenggaraan Imunisasi | Ya — lewat SATUSEHAT `Immunization` (ASIK & SATUSEHAT Mobile membaca dari SATUSEHAT) | Baru | **Terintegrasi** (SATUSEHAT) + ekspor input manual ASIK |
| 12 | SMILE / SSL-SMILE (logistik vaksin & obat program) | Untuk Dinkes/Puskesmas/IFK | Integrasi SSL–SMILE dengan SIHA/SITB/SISMAL (Agustus 2025) | Tidak untuk SIMRS | Tidak relevan langsung bagi RS | — |
| 13 | e-Kohort KIA | Puskesmas | — | — | Tidak relevan bagi RS (data RS mengalir via SATUSEHAT) | — |
| 14 | **ASPAK** (sarana, prasarana & alat kesehatan) | Wajib dimutakhirkan | Permenkes 31/2018 | Tidak | Data alat ada di modul Aset & Alat | **Ekspor** daftar alat dengan kolom isian ASPAK |
| 15 | **SIPNAP** (narkotika & psikotropika) | Wajib bulanan (≤ tgl 10) | Permenkes 3/2015 Ps. 45 | Tidak (unggah/impor di sipnap.kemkes.go.id) | Data stok ada | **Ekspor** rekap bulanan per sediaan |
| 16 | **Dukcapil** — verifikasi NIK | Bersyarat (PKS) | Permendagri 102/2019 hak akses data kependudukan; UU 27/2022 PDP | Ya, tetapi hanya untuk mitra ber-PKS via jaringan khusus | Baru | **Adapter siap, menunggu PKS** (hanya hasil cocok/tidak yang disimpan) |
| 17 | **TTE tersertifikasi** (PSrE: BSrE, Peruri, Privy, VIDA, …) | Wajib untuk resume/ringkasan pulang klaim JKN berbasis RME; dianjurkan untuk RME | PP 71/2019 Ps. 59–60; Permenkes 24/2022 Ps. 31; SEB 2431/2026; skor kredensialing BPJS 2026 | BSrE: Ya (API Esign Client Service); komersial: setelah kontrak | Baru | **Terintegrasi BSrE** + adapter generik Peruri/Privy/VIDA (menunggu spesifikasi & PKS) |
| 18 | Laporan kematian | Wajib (statistik penyebab kematian) | Surat keterangan kematian (MCCD) + Encounter `dischargeDisposition exp` | — | Sudah: surat kematian berkode ICD-10 + SATUSEHAT | Ditambah notifikasi MPDN. "e-MPDOC" tidak ditemukan sumbernya → tidak dibangun |
| 19 | Indikator Nasional Mutu (mutufasyankes) & e-reporting IKP | Wajib lapor | Permenkes 30/2022 (INM); Permenkes 11/2017 (KP) | Tidak | Data dihitung di modul Mutu/IKP; input manual ke portal | — |
| 20 | SISDMK / SATUSEHAT SDMK | Anjuran (pemutakhiran data nakes) | — | — | Practitioner IHS disinkronkan dari NIK nakes | — |
| 21 | SIDI | — | Tidak ditemukan sumber yang menyatakan wajib bagi RS | — | Tidak dibangun | — |
| 22 | Telemedisin (Halodoc dsb.) | Opsional | Permenkes 20/2019 (telemedisin antar-fasyankes) | Vendor | Tidak dibangun | — |
| 23 | Mobile JKN, e-Prescribing (SATUSEHAT MedicationRequest/Dispense) | — | — | Ya | Sudah | — |

## 2. Yang dibangun

### 2.1 Pelaporan Program & Surveilans — `modules/surveilans`, migrasi 270, menu *Integrasi Nasional → Pelaporan Program & Surveilans*

**Pemicu otomatis** (event setelah commit; tidak pernah menggagalkan pelayanan):

| Event | Aturan | Hasil |
|---|---|---|
| `diagnosa.dibuat` (baru, dipancarkan `rme/diagnosa.js`) | A15–A19 | Draf **SITB** (satu per pasien per 12 bulan) |
| | B20–B24, Z21, O98.7 / A50–A64 | Draf **SIHA** (HIV sekali seumur hidup; IMS per kunjungan) |
| | penyakit SKDR bertanda *segera* (difteri, campak, AFP, kolera, rabies, dll.) | Draf **W1**, tenggat 24 jam |
| `kunjungan.selesai` | pindai ulang semua diagnosis (koding belakangan) + pulang **meninggal**: perempuan usia subur dengan O00–O99/Z33–Z39 → IBU; bayi ≤ 28 hari / P95 → NEONATAL | Draf **MPDN**, tenggat 24 jam; kode ICD yang dilaporkan = penyebab pemicu (O…/Z33–Z39 ibu, P… neonatal), bukan sekadar diagnosis primer |
| Worker 10 menit | kasus SIAP/GAGAL jatuh tempo bila integrasinya aktif (backoff 5→10→20…≤720 menit, maks 6×); draf W2 minggu lalu disusun otomatis | |

**Alur antrean**: `DRAFT` → (lengkapi formulir program, *Verifikasi*) → `SIAP` → kirim → `TERKIRIM`
/ `GAGAL` (coba ulang) · `DILAPORKAN_MANUAL` (wajib no. registrasi aplikasi resmi) · `DIABAIKAN` (alasan wajib).
Formulir per program (`FORMULIR` di `surveilans.rules.js`) dirender dinamis di UI.

**SKDR W2**: minggu epidemiologi ISO (Senin) atau Minggu (konfigurasi `awal_minggu`),
kasus BARU per kunjungan per kode SKDR, koreksi manual oleh petugas (ditandai), final
(tidak bisa untuk minggu berjalan), kirim/manual, ekspor Excel & cetak `/cetak/skdr-w2/[id]`.
Daftar 24 penyakit + pola ICD-10 di tabel `skdr_penyakit` dapat disesuaikan pedoman terbaru.

**Ekspor**: `GET /surveilans/ekspor/aspak` (alat ALKES aktif: ruangan, merek, tipe, seri,
AKL/AKD, kelas risiko, tahun, sumber, kondisi, kalibrasi) & `GET /surveilans/ekspor/sipnap?bulan=`
(stok awal, pemasukan, penggunaan, pemusnahan, penyesuaian, stok akhir — mutasi antar-depo
tidak dihitung sebagai pemasukan).

**Keamanan**: data SIHA hanya untuk izin `surveilans.siha` (tidak diberikan ke peran bawaan);
akses kasus tunduk aturan pasien rahasia/BTG & log akses RM; integrasi_log hanya menyimpan
ringkasan (program, id lokal, ICD) — **tanpa NIK/nama/status HIV**; audit perubahan isian
hanya mencatat nama field.

### 2.2 Imunisasi — `modules/imunisasi`, migrasi 271, menu *Pelayanan → Imunisasi*

Master vaksin (kode KFA wajib untuk SATUSEHAT, rute, jumlah dosis seri) · pencatatan
pemberian (validasi: vaksin kedaluwarsa ditolak, dosis di luar seri ditolak, dosis ganda
ditolak, waktu tidak boleh di masa depan) · event `imunisasi.dicatat` → kirim `POST /Immunization`
(vaccineCode KFA, patient, encounter, lotNumber, route, doseQuantity, performer AP,
reasonCode program/pilihan, protocolApplied) · prasyarat belum lengkap (IHS pasien, KFA,
Encounter terkirim) **tidak** dihitung gagal, ditunggu worker 5 menit · ekspor daftar
untuk input manual ASIK. Kode `reasonCode` & `route` mengikuti contoh playbook — **uji di
sandbox SATUSEHAT sebelum produksi**.

### 2.3 Tanda Tangan Elektronik — `modules/tte`, migrasi 272, menu *Rekam Medis & Klaim → Tanda Tangan Elektronik*

Adapter **pluggable** (`tte.adapters.js`): `sign / verify / status`.

- **BSRE** — API Esign Client Service: `POST /api/sign/pdf` (multipart `file`, `nik`,
  `passphrase`, `tampilan` invisible atau visible+QR `linkQR/page/xAxis/yAxis/width/height`,
  `reason`, `location`; respons PDF + header `id_dokumen`), `POST /api/sign/verify`
  (`signed_file`), `GET /api/user/status/{nik}`; HTTP Basic.
- **PERURI / PRIVY / VIDA / LAINNYA** — adapter generik JSON, **menunggu spesifikasi & PKS**
  (API komersial memakai alur registrasi/OTP masing-masing; sesuaikan sebelum produksi).

Alur: unggah PDF (cetak → "Simpan sebagai PDF") → penanda tangan ditetapkan (akun → NIK
sertifikat di `tte_penanda_tangan`) → passphrase → PSrE → PDF bertanda tangan disimpan
sebagai lampiran baru (asli tidak ditimpa) + SHA-256 asli & hasil → unduh / verifikasi
(hash lokal + PSrE). Passphrase **tidak disimpan, tidak di-log, tidak di-audit**; dibatasi
5 percobaan/15 menit/pengguna.

### 2.4 Verifikasi NIK Dukcapil — `modules/dukcapil` (migrasi 272)

`POST /dukcapil/verifikasi { pasien_id }` → web service Dukcapil (konfigurasi PKS: base URL
jaringan khusus, path, user ID, password, IP) → bandingkan NIK/nama/tanggal lahir/jenis
kelamin → simpan **hanya** hasil (`SESUAI` / `TIDAK_SESUAI` / `TIDAK_DITEMUKAN` / `GAGAL`) +
hash NIK. Bentuk permintaan mengikuti pola umum mitra (`nik, user_id, password, ip_user`,
respons `content[]`) — **cocokkan dengan dokumen teknis PKS**. Tanpa PKS, NIK tetap tervalidasi
lewat SATUSEHAT (Patient by NIK) & VClaim.

### 2.5 Konfigurasi (Konsol Super Admin → Integrasi)

Kode baru di `INTEGRASI_DEF`: `SITB`, `SIHA`, `SKDR`, `MPDN` (kategori PELAPORAN; field
base URL, path, jenis autentikasi bearer/basic/header, username, field ID respons, token di
vault), `TTE` (penyedia, base URL, username, tampilan, URL QR, password di vault),
`DUKCAPIL` (kategori IDENTITAS). `DUKCAPIL` & `TTE` boleh beralamat jaringan privat
(gateway lokal/VPN).

## 3. Fitur unit vs SIMRS populer

Pembanding: SIMRS Khanza, SIMGOS v2, Trustmedis, KMS, Kardia HIS, MedMinutes (halaman fitur vendor
& jurnal evaluasi; lihat juga docs/ANALISIS-GAP.md).

| Fitur yang diiklankan | Status v2 sebelum | Tindakan |
|---|---|---|
| Bridging alat lab, PACS | Ada | — |
| MCU, Hemodialisa | Ada | — |
| **Bank darah RS (BDRS)** — permintaan, golongan, crossmatch, stok kantong, transfusi & reaksi | Belum | **Dibangun** (`bank-darah`, migrasi 275) |
| **CSSD / sterilisasi** — siklus alat, load, indikator, Bowie-Dick, distribusi, recall | Belum | **Dibangun** (`cssd`, 276) |
| **Ambulans** — armada, kru, order, penugasan, km/BBM, tarif per km | Belum | **Dibangun** (`ambulans`, 277) |
| **Rehabilitasi medik (KFR)** — asesmen SpKFR, program, sesi, evaluasi, formulir KFR | Belum | **Dibangun** (`rehab-medik`, 278) |
| **Odontogram** — FDI, permukaan, DMF-T/def-t, riwayat per kunjungan | Belum | **Dibangun** (`odontogram`, 279) |
| **Pemulasaraan jenazah** — register, lemari pendingin, layanan, serah terima, visum | Belum | **Dibangun** (`jenazah`, 280) |
| **Retensi & pemusnahan RM + peminjaman berkas (tracer)** | Belum | **Dibangun** (`retensi-rm`, 281) |
| Imunisasi & pelaporan program (SITB/SKDR/…) | Belum | **Dibangun** (2.1–2.2) |
| TTE tersertifikasi | Belum | **Dibangun** (2.3) |
| Dashboard eksekutif / KPI | Ada (dashboard, 13 INM, akuntansi) | — |
| IPSRS (pemeliharaan alat) | Ada (modul Aset & Alat: preventif, kalibrasi, perbaikan) | Sarana gedung/utilitas belum |
| Survei/kuesioner | Ada (kepuasan & komplain) | — |
| Jadwal operasi online | Ada (kamar operasi + WS jadwal operasi Mobile JKN) | — |
| Laundry/linen | Belum | Tidak dibangun (prioritas rendah) |
| Kemoterapi (protokol regimen, BSA, siklus) | Belum | Tidak dibangun — perlu master regimen & verifikasi farmasi klinis |
| Telekonsultasi | Belum | Tidak dibangun (opsional) |

Ringkasan modul unit (rincian di kode masing-masing modul):

- **Bank Darah** — aturan ABO/Rh per komponen, interpretasi crossmatch, FEFO, golongan pasien dikunci (deteksi salah sampel), tagihan BPPD & crossmatch, observasi PRA/15 menit/PASCA, reaksi → event `darah.reaksi`, cetak formulir & label.
- **CSSD** — Bowie-Dick harian wajib untuk sterilisator prevakum, indikator kimia/biologis, kedaluwarsa per kemasan, recall otomatis saat indikator biologis gagal, cetak label QR & bukti distribusi.
- **Ambulans** — armada jenazah hanya untuk order jenazah, SIM kru berlaku, odometer konsisten, tarif FLAT/PER_KM, tagihan otomatis bila terkait kunjungan, cetak surat tugas/SPJ.
- **Rehab Medik** — program terapi JSON, jadwal idempoten, sesi diblok hingga evaluasi ulang, tagihan per sesi, tab RME, cetak program & formulir KFR.
- **Odontogram** — snapshot per kunjungan (riwayat tidak ditimpa), validasi permukaan per jenis gigi, DMF-T/def-t, tindakan + tagihan, kunci FINAL, tab RME (unit gigi), cetak.
- **Jenazah** — draf otomatis dari pemulangan meninggal, slot pendingin satu jenazah, visum terbuka memblok serah terima, tagihan layanan, cetak berita acara.
- **Retensi RM** — aturan ≥ 25 tahun untuk RME (Permenkes 24/2022 Ps. 39), berkas kertas 5+2 tahun, pengecualian pelestarian, usulan → persetujuan berjenjang → eksekusi tim ≥ 2 dengan berita acara ber-hash; RME **tidak dihapus fisik** (ditandai), dokumen yang dilestarikan dicatat; tracer peminjaman berkas.

## 4. Menunggu spesifikasi / PKS

| Sistem | Yang dibutuhkan RS | Setelah diterima |
|---|---|---|
| SITB, SIHA, SKDR, MPDN | Juknis bridging (endpoint, autentikasi, format) & akun/token dari pengelola program / Dinkes | Isi Konsol → Integrasi; bila format berbeda dari payload netral, tambah pemetaan di `surveilans/adapter.js` (`PEMETAAN`) |
| Dukcapil | PKS hak akses + dokumen teknis + jaringan/VPN & IP terdaftar | Isi Konsol → Integrasi `DUKCAPIL`; sesuaikan `bentukPermintaan`/`bandingkan` bila perlu |
| TTE Peruri / Privy / VIDA | Kontrak & dokumentasi API penyedia | Ganti adapter `GENERIK` di `tte/tte.adapters.js` |
| TTE BSrE | Rekomendasi/registrasi instansi ke BSrE + instalasi Esign Client Service + sertifikat tiap penanda tangan | Isi Konsol → Integrasi `TTE` (BSRE) |
| SATUSEHAT Rujukan / SISRUTE | Juknis resmi rujukan berbasis kompetensi untuk SIMRS | Petakan dari modul rujukan |
| Imunisasi | Uji `Immunization` di sandbox SATUSEHAT; isi kode KFA vaksin | Aktif otomatis |

## 5. Peran & izin

Izin baru: `surveilans.lihat|kelola|siha|ekspor`, `imunisasi.lihat|catat`,
`tte.lihat|unggah|tandatangan|kelola` (+ izin modul unit: `darah.*`, `cssd.*`, `ambulans.*`,
`rehab.*`, `odontogram.*`, `jenazah.*`, `retensi_rm.*`, `berkas_rm.*`). Peran bawaan baru:
`TERAPIS`, `PETUGAS_CSSD`, `PETUGAS_AMBULANS`, `PETUGAS_JENAZAH`. Pemberian izin awal ada di
`database/seeds/seed.js` (blok `IZIN_MODUL_UNIT`). `surveilans.siha` sengaja tidak diberikan
ke peran mana pun.

## 6. Pengujian

`tests/surveilans.test.js`, `tests/imunisasi.test.js`, `tests/tte.test.js` (+ uji modul unit
`bank-darah`, `cssd`, `ambulans`, `rehab-medik`, `odontogram`, `jenazah`, `retensi-rm`):
fungsi murni + E2E di dalam proses (`createApp().listen(0)`) terhadap DB uji dengan server
eksternal **ditiru** lewat `globalThis.fetch` — termasuk retry/backoff, idempotensi pemicu,
validasi formulir, dan pemeriksaan bahwa NIK/passphrase tidak bocor ke log.

## Sumber

- Permenkes 24/2022 Pasal 31 (TTE pada RME) — ringkasan: https://medminutes.io/tte/dasar-hukum/ ; teks: https://pasal.id/peraturan/permen/permenkes-no-24-tahun-2022
- SEB Kemenkes–BPJS 2431/2026 & kredensialing FKRTL 2026 (RME, TTE tersertifikasi, SATUSEHAT): https://legawa.com/2026/10/07/rme-terintegrasi-satusehat-kredensialing-fkrtl/
- BSrE API Esign Client Service (endpoint & field): https://github.com/pemkotbekasi/node-esign-BSrE ; https://www.npmjs.com/package/@rahadiana/node-esign-bsre ; https://github.com/Diskominfotik-Banda-Aceh/E-Sign-BSrE-PHP
- Privy & ARSSI — TTE tersertifikasi di rekam medis (2026): https://pasardana.id/news/2026/5/12/gandeng-privy-asosiasi-rumah-sakit-swasta-siap-implementasi-tanda-tangan-elektronik-tersertifikasi-di-rekam-medis
- SITB: policy brief Kemenkes (pemanfaatan SITB di RS ±55%, inhouse belum terintegrasi): https://repository.badankebijakan.kemkes.go.id/id/eprint/4960/ ; integrasi TB SIMRS→SATUSEHAT (UGM): https://etd.repository.ugm.ac.id/penelitian/detail/249527
- SIHA/SITB–SSL SMILE (Agustus 2025): https://farmalkes.kemkes.go.id/2025/08/integrasi-ssl-smile-perkuat-sistem-logistik-kesehatan-nasional/
- SKDR (24 penyakit, W1/W2): https://www.jica.go.jp/indonesian/overseas/indonesia/information/topics/2024/1557424_55964.html ; panduan aplikasi SKDR: https://Mail.mutupelayanankesehatan.net/images/2022/Buku%20Panduan%20Penggunaan%20Aplikasi%20SKDR.pdf ; buletin SKDR 2025: https://dinkes.sumbarprov.go.id/images/2025/02/file/BULETIN_SKDR_M-03_TAHUN_2025_compressed.pdf
- MPDN: https://www.persi.or.id/wp-content/uploads/2023/11/16.MPDN-aplikasi-pendukung-PP-AKI-PERSI01-Muhamad-Ilhamy.pdf ; https://dinkes.bangka.go.id/berita/pertemuan-analisa-dan-verifikasi-maternal-perinatal-death-notification-mpdn-di-kabupaten-bangka-tahun-2025
- ASIK & SATUSEHAT Mobile (imunisasi digital): https://kemkes.go.id/id/kemenkes-luncurkan-sertifikat-dan-notifikasi-imunisasi-digital-di-puncak-pekan-imunisasi-dunia-2024
- SIPNAP (Permenkes 3/2015, tenggat tgl 10): https://pasal.id/peraturan/permen/permenkes-no-3-tahun-2015 ; https://farmalkes.kemkes.go.id/wp-content/uploads/2026/10/Downtime-SIPNAP.pdf
- ASPAK: https://persi.or.id/wp-content/uploads/2020/07/materi_drandi_web160720.pdf
- Rujukan berbasis kompetensi 2026 / SISRUTE: https://www.nu.or.id/nasional/mulai-2026-pasien-bpjs-bisa-langsung-dirujuk-ke-rs-sesuai-kompetensi-qkwPj ; https://medminutes.io/blog/satusehat-rujukan-2026-fungsi-simrs-kesiapan-rs/ ; https://keslan.kemkes.go.id/read/1099/pertemuan-koordinasi-sistem-rujukan-terintegrasi-sisrute
- Integrasi SIMRS terpusat & SATUSEHAT RS vertikal (Agustus 2026): https://keslan.kemkes.go.id/read/4209/42-rs-vertikal-kemenkes-percepat-integrasi-simrs-terpusat-dan-satusehat
- Dukcapil — hak akses verifikasi untuk RS: https://industri.kontan.co.id/news/mitra-keluarga-mika-gandeng-dukcapil-untuk-hak-akses-verifikasi-pasien
