# Bridging BPJS Kesehatan & Klaim JKN

Semua kredensial diisi **Super Admin** di *Konsol Sistem → Integrasi & Kredensial*
(tersimpan terenkripsi). Tidak ada yang perlu diubah di `.env` maupun kode.

| Integrasi | Isian | Dipakai untuk |
|---|---|---|
| BPJS_VCLAIM | Base URL, Kode PPK, Cons ID, Secret, User Key, URL iCare | Peserta, SEP 2.0, rujukan, kontrol/SPRI, PRB, LPK, monitoring, validasi biometrik alternatif, iCare |
| BPJS_ANTREAN | Base URL, User Key, **username & password WS RS**, opsi *antrean farmasi* (cons/secret boleh kosong = pakai VClaim) | Kirim antrean & TaskID; menerima panggilan Mobile JKN |
| BPJS_APLICARES | Base URL (tanpa `/rest`), Kode PPK, User Key opsional (kosong = VClaim) | Ketersediaan kamar otomatis |
| BPJS_APOTEK | Base URL, Kode apotek, User Key (cons/secret = VClaim) | Apotek Online: obat PRB / kronis belum stabil (23 hari) / kemoterapi |
| EKLAIM | URL ws.php, encryption key (64 hex), NIK coder, kode tarif, opsi *alur iDRG* | Grouping INA-CBG / iDRG, final, kirim klaim |

Saat integrasi belum aktif, endpoint menjawab **503 `INTEGRASI_NONAKTIF`** dan UI menampilkan
"Bridging belum aktif". Pendaftaran, pelayanan, dan farmasi tetap berjalan, dan petugas mengisi data secara manual.
Pengiriman TaskID dan Aplicares dilewati tanpa error.

## Format teknis (diverifikasi November 2026)

Semua body keluar dibentuk di **`backend/src/modules/bpjs/bpjs.payload.js`** (fungsi murni).
Bentuknya diuji di `backend/tests/bpjs-payload.test.js` (fetch tiruan, tanpa kredensial).

- **Header**: `X-cons-id`, `X-timestamp` (detik UTC, 10 digit), `X-signature` = base64(HMAC-SHA256(`consId&timestamp`, secret)), `user_key`.
- **Dekripsi respons**: kunci = SHA-256(consId + secret + timestamp), IV = 16 byte pertama, AES-256-CBC, lalu
  `LZString.decompressFromEncodedURIComponent`. Timestamp harus sama dengan header request. Ada vektor uji yang dicek silang dengan OpenSSL.
- **VClaim & Apotek Online**: `Content-Type: Application/x-www-form-urlencoded` untuk **semua** method (body tetap JSON).
  Kode sukses `metaData.code` "200". Kode "201" berarti data tidak ditemukan atau ditolak, dan pesan BPJS diteruskan ke petugas.
- **Antrean RS**: body JSON (`application/json`), `metadata` huruf kecil, kode angka 200 (ref/* = 1).
  Respons terenkripsi, kecuali dashboard. `waktu` TaskID dalam **milidetik**.
- **Aplicares**: JSON, tidak terenkripsi, `metadata.code` 1, angka dikirim sebagai string.
- **iCare FKRTL**: `POST {url}` (mis. `…/wsihs/api/rs/validate`), `application/json`, body `{"param": noKartu, "kodedokter": <int>}`.
  Respons terenkripsi berisi `{url}`.
- **E-Klaim**: AES-256-CBC + tanda tangan 10 byte HMAC-SHA256, `base64(sig‖iv‖cipher)`. Respons dibungkus
  `----BEGIN/END ENCRYPTED DATA----` dan diverifikasi sebelum didekripsi. Content-Type `application/x-www-form-urlencoded`.

### Temuan & perbaikan

| Endpoint | Masalah | Perbaikan |
|---|---|---|
| Semua VClaim GET | Content-Type tidak dikirim (katalog mencantumkannya juga untuk GET) | Dikirim `Application/x-www-form-urlencoded` |
| `PUT /SEP/2.0/update` | Mengirim `jaminan.noLP` (tidak ada di katalog update) | Dihapus; field disusun persis katalog |
| `POST /SEP/2.0/insert` | Aturan "isi kosong" tidak ditegakkan | Ditegakkan untuk: `flagProcedure`/`kdPenunjang` bila `tujuanKunj`="0", `poli.tujuan`/`dpjpLayan` untuk RI, data KLL bila `lakaLantas`="0", `pembiayaan`/`penanggungJawab` bila tidak naik kelas. `noTelp` hanya angka. `diagAwal`/poli huruf besar |
| `PUT /SEP/2.0/updtglplg` | `noSuratMeninggal`/`tglMeninggal` bisa terisi untuk status selain 4 | Dikosongkan bila `statusPulang` ≠ 4. Tgl meninggal ≤ tgl pulang |
| Draf SEP | RI tanpa SPRI, IGD tanpa PPK perujuk, kontrol tanpa SKDP, diagnosis awal kosong | RI: rujukan & `skdp` = SPRI (asal 2, PPK RS). IGD: `poli.tujuan`="IGD", perujuk = RS. Kontrol: `skdp` = surat kontrol + `assesmentPel` "5". Diagnosis awal dari RME |
| Rencana kontrol | Katalog baru punya `/RencanaKontrol/v2/Insert|Update` (+ `formPRB`) | v1 tetap dipakai. Otomatis pindah ke v2 bila `formPRB` diisi |
| Validasi biometrik | Belum ada alternatif bila sidik jari/FRISTA gagal | `GET /SEP/FingerPrint/randomquestion/...` & `POST /SEP/FingerPrint/randomanswer` |
| PRB | Endpoint rekap potensi PRB belum ada | `GET /prbpotensi/tahun/{t}/bulan/{b}` + saran kelayakan lokal dari ICD-10 |
| `POST /antrean/updatewaktu` | Waktu task bisa sama/mundur (ditolak BPJS). `jenisresep` belum didukung | Waktu digeser +1 detik setelah task sebelumnya. `jenisresep` (Tidak ada/Racikan/Non racikan) dikirim pada task 5 bila antrean farmasi aktif, lalu `POST /antrean/farmasi/add` |
| `POST /antrean/add` | Sisa kuota JKN/non-JKN dihitung dari total campuran | Dihitung per jenis pasien. Semua tipe/format sesuai katalog |
| TaskID farmasi | Task 6 tercatat saat obat *selesai* disiapkan | 6 = telaah apoteker (mulai layan farmasi), 7 = obat siap (dan penyerahan sebagai cadangan) |
| WS RS | Endpoint antrean farmasi belum ada | `POST /ambilantreanfarmasi`, `POST /statusantreanfarmasi` |
| Aplicares | `user_key` tidak pernah dikirim, PPK delete/read tanpa fallback, deteksi "sudah ada" terlalu longgar | `user_key` opsional (fallback VClaim). PPK fallback ke VClaim. Regex diperketat |
| Apotek Online | Hanya proxy generik `/sjpresep/v3/insert` | Alur lengkap: simpan resep (KDJNSOBAT 1 PRB/2 kronis/3 kemoterapi, `NORESEP` maks 5 digit, tanggal `YYYY-MM-DD HH:mm:ss`), obat non-racikan/racikan v3, hapus resep, daftar resep |
| E-Klaim `new_claim` | Duplikat SEP (E2007 "Duplikasi nomor SEP") tidak dikenali (regex "duplikat") | Dikenali lewat `error_no` E2007 |
| E-Klaim `set_claim_data` | `cara_masuk`, `sistole`/`diastole`, IGD (`jenis_rawat` 3), `obat_kronis`, dan sebagian kategori tarif belum diisi | Mengikuti manual 5.8: 18 kategori `tarif_rs`, `cara_masuk` (gp/hosp-trans/mp/outp/inp/emd/born/other), RJ/IGD kelas 3 |
| E-Klaim grouper | Format iDRG (`response_inacbg`, `special_cmg_option` di tingkat atas) tidak terbaca | Mendukung 5.8 & 5.10. Opsi alur iDRG: `idrg_diagnosa_set` → `idrg_procedure_set` → `grouper{grouper:idrg}` → `idrg_grouper_final` → `idrg_to_inacbg_import` → `grouper{grouper:inacbg}`, lalu `inacbg_grouper_final` sebelum `claim_final` |
| Draf SEP (hak kelas) | `klsRawatHak` diisi kelas BED (RI) atau selalu "3" bila hak kelas belum dicatat di kunjungan | Diambil dari VClaim `peserta.hakKelas` saat draf dibuat. Form SEP memberi peringatan bila kelas bed lebih tinggi dari hak (isi naik kelas) |
| `POST /antrean/add` | `estimasidilayani` bisa sebelum waktu daftar (daftar sore, jam praktik mulai pagi) | Pendaftaran hari yang sama: estimasi tidak lebih awal dari waktu daftar |
| TaskID 99 | Setelah `/antrean/batal`, penolakan "sudah dibatalkan" dicoba ulang 10× | Dianggap terkirim |
| Surat kontrol / SPRI / PRB / rujukan keluar / LPK | Klik ganda / kirim ulang menerbitkan dokumen kedua di BPJS | `sekaliJalan` + tolak bila dokumen yang sama sudah tersimpan (409) |

### Rujukan dokumentasi

- Katalog trust-mark BPJS (VClaim 2.0, Antrean RS, Aplicares, Apotek Online, iCare): https://dvlp.bpjs-kesehatan.go.id:8888/trust-mark/
  - Server ini tidak dapat diakses dari lingkungan pengembangan, sehingga dipakai salinan teksnya:
    https://github.com/sinnersman/simrs-api/tree/pmaster/resources/bpjs-catalog-source (`vclaim.txt`, `antreanrs.txt`, `aplicares.txt`, `apotek.txt`, `icare.txt`; Okt 2026).
- Pustaka TrustMark Node (pembanding header/Content-Type/dekripsi): https://github.com/ssecd/jkn (`src/fetcher.ts`, `src/antrean.ts`, `src/icare.ts`, `src/apotek/*`).
- Manual Web Service E-Klaim 5.8: https://inacbg.kemkes.go.id/DL/Manual%20Web%20Service%205.8.0b.pdf
- Alur iDRG E-Klaim 5.10 (koleksi Postman + log nyata, Sep 2025): https://github.com/dnaftali/idrg-php
- Aturan obat kronis 7 + 23 hari (Permenkes 3/2023): https://medminutes.io/blog/30-hari-vs-7-plus-23-hari-obat-kronis-bpjs-fktp-fkrtl/

> Bila BPJS/Kemenkes memperbarui katalog, cukup ubah `bpjs.payload.js` (bentuk body) atau string path
> di `backend/src/modules/bpjs/*.js`, lalu jalankan `node --test tests/bpjs-*.test.js`.

## Integrasi per menu

| Menu | Integrasi |
|---|---|
| Pasien (form & detail) | Tombol **Cek peserta BPJS** (NIK / No. kartu): badge status, hak kelas, faskes. Form pasien bisa *Isi otomatis* nama, NIK, No. kartu, tgl lahir, JK, No. HP |
| Pendaftaran | Cek peserta, FRISTA/sidik jari, pilih rujukan FKTP/RS (multi), **pilih surat kontrol/SPRI**, terbitkan & cetak SEP setelah daftar. Kunjungan RJ (JKN & non-JKN) dilaporkan ke `/antrean/add` |
| RME (ruang kerja) | iCare JKN, **Terbitkan/Cetak SEP** (RJ/IGD/RI ber-SPRI) |
| Form SEP | Draf otomatis dari kunjungan (DPJP & poli dari mapping, diagnosis awal, SPRI/surat kontrol), pilih rujukan & surat kontrol. Rujukan asal & tgl/PPK rujukan dilengkapi dari VClaim |
| Antrean | TaskID otomatis: 1–2 admisi, 3 daftar/check-in, 4 mulai layan, 5 pulang, 6 telaah farmasi, 7 obat siap, 99 batal (+ `/antrean/batal`). Kirim jadwal dokter ke BPJS (*Antrean Online → Data BPJS*) |
| Rawat inap | SPRI saat admisi. Tgl pulang SEP saat pulang (meninggal → No. surat kematian). Aplicares otomatis saat bed berubah |
| Pulang RJ | Surat kontrol BPJS. **Saran PRB** dari diagnosis, lalu form SRB setelah pulang |
| Farmasi (laci resep) | Panel **Apotek Online**: porsi 23 hari obat kronis / obat PRB / kemoterapi, kode obat BPJS (diingat per barang), kirim & hapus |
| Klaim JKN | E-Klaim: new_claim, set_claim_data (koding + tarif RS per kategori), grouper (INA-CBG / iDRG), final, kirim. **Tgl pulang SEP** & **LPK** dari halaman klaim |

## WS RS (didaftarkan ke BPJS)

`https://<domain-rs>/api/v1/bpjs/ws-rs`, dengan endpoint:

- `GET /token` (header `x-username`, `x-password`)
- `POST /statusantrean`, `/ambilantrean`, `/sisaantrean`, `/batalantrean`, `/checkin`, `/pasienbaru`
- `POST /jadwaloperasirs`, `/jadwaloperasipasien`
- `POST /ambilantreanfarmasi`, `/statusantreanfarmasi`

Semua endpoint kecuali `/token` memakai header `x-token` dan `x-username`.

Respons berbentuk `{ metadata: { code, message }, response }` dengan kode angka:

- 200: sukses
- 201: gagal; pesan menjelaskan kondisi
- 202: pasien baru (hanya di ambil antrean)

Nomor antrean booking memakai penghitung yang sama dengan antrean poli harian, sehingga tidak bentrok
dengan pasien loket. Check-in pasien lama otomatis membuat kunjungan RJ.

## TaskID

Dicatat di `kunjungan_waktu` dan dikirim ke BPJS **setelah transaksi commit**.

- Task dikirim berurutan. Waktu task yang lebih besar selalu setelah task sebelumnya.
- Gagal kirim dicoba ulang otomatis tiap 2 menit (maks 10 kali).
- Pantau di *Bridging BPJS → Antrean Online → Status TaskID*.

## Klaim JKN

`DRAFT → KODING → SIAP → GROUPED → FINAL → TERKIRIM → LAYAK / PENDING / DISPUTE / TIDAK_LAYAK → DIBAYAR`

- **Audit pra-kirim** (error memblokir FINAL):
  - diagnosis utama dan resume medis
  - CPPT terverifikasi
  - SEP & tgl pulang SEP, LOS
  - readmisi ≤ 30 hari dengan diagnosis sama, SEP ganda
  - prosedur tanpa tindakan, selisih tarif ekstrem
  - obat non-FORNAS, hasil penunjang, tagihan
  - aturan koding ICD-10 (`KODING_ICD`: penyebab luar V01–Y98 sebagai diagnosis utama = error;
    `KODING_ICD_ATURAN`: jenis kelamin, umur, asterisk, kode gejala R sebagai utama = peringatan)
- **Aging**: hari kerja sejak pulang vs batas kirim (default 10 hari kerja, diatur di `PUT /klaim/pengaturan`).
- **Metrik**: pending rate, nilai klaim vs tarif RS, proksi indeks case-mix.
- Event `klaim.status` dipancarkan setiap perubahan status (untuk jurnal akuntansi).

## Master ICD-10 & ICD-9-CM (impor & sinkron)

Halaman *Master Data → ICD-10 & ICD-9-CM* (`/master/icd`). Kode di sini dipakai RME (diagnosis/prosedur),
koding klaim, SEP, dan laporan. Bawaan seed hanya ±35 kode ICD-10 contoh.

**Lisensi & data bawaan**

- **ICD-9-CM prosedur (Volume 3)**: domain publik (dikembangkan NCHS/CMS, pemerintah federal AS, 17 U.S.C. §105;
  [CMS: "a public domain web site"](https://www.cms.gov/about-cms/web-policies-important-links/about-website/link-to-us);
  UMLS ICD9CM *restriction level 0*). Berkas resmi
  [CMS v32](https://www.cms.gov/medicare/coding-billing/icd-10-codes/icd-9-cm-diagnosis-procedure-codes-abbreviated-and-full-code-titles)
  (`CMS32_DESC_LONG_SG.txt`, 3.882 kode) **dibundel** di `backend/database/data/icd9cm-cms-v32.txt.gz`
  (lihat `ICD9CM-LISENSI.txt`). Muat: tombol *Impor ICD → Data bawaan ICD-9-CM*, atau `node scripts/import-icd.js --bawaan`.
- **ICD-10**: hak cipta WHO. Redistribusi butuh izin WHO, jadi berkas lengkap **tidak** dibundel. RS mengimpor
  berkas resmi yang dimilikinya: tabel E-Klaim/iDRG, file Kemenkes/WHO, atau sinkron BPJS.

**Format berkas yang diterima** (`.txt/.csv/.tsv/.gz`, maks 15 MB / 100.000 baris; Excel → simpan sebagai CSV UTF-8)

| Format | Contoh | Catatan |
|---|---|---|
| E-Klaim / iDRG (`idr_codes`, `icd10`, `icd9cm`) | `code;code2;description;system;validcode;accpdx;asterisk;im` | Ekspor tabel dari MySQL E-Klaim (phpMyAdmin/HeidiSQL → CSV). `str` juga dikenali sebagai judul. Bila ada beberapa `system` (`ICD_10_2010`, `ICD_10_2010_IM`, `ICD_9CM_…`, `ICD_O_…`), yang diimpor hanya sistem yang cocok dengan jenis, default yang barisnya terbanyak (iDRG: `_IM`). Bisa dipilih di isian *Sistem* |
| WHO / Kemenkes CSV | `A00.0;Kolera …` atau `kode,nama` | Pemisah koma/titik koma/tab/pipa dikenali otomatis. Header dikenali dari nama kolom (kode/code/icd…, nama/description/str/title…). Tanpa header → kolom kode & judul ditebak dari isinya. Baris blok `A00-A09` dilewati |
| CMS "KODE judul" | `8952 Electrocardiogram` | Kode tanpa titik → titik disisipkan (ICD-9: setelah 2 digit `89.52`; ICD-10: setelah 3 karakter `A00.0`) |
| JSON baris (UI impor generik) | `{"jenis":"icd10","rows":[{"code":"A09","description":"…"}]}` | Maks 20.000 baris per permintaan |

**Aturan upsert (keputusan)**

1. Kode baru disisipkan dengan judul dari berkas.
2. **Nama kode yang sudah ada tidak diubah**, kecuali opsi *Timpa nama* dicentang. Walaupun dicentang, nama yang
   pernah diubah RS (`nama_manual = 1`, mis. nama Indonesia) tetap dipertahankan.
3. Judul berbahasa Inggris (CMS/E-Klaim/BPJS/WHO) selalu disimpan di `nama_en` dan ikut dicari.
4. Flag dari berkas menimpa nilai lama. Flag hasil hitung hanya mengisi yang masih kosong. Impor tidak pernah menghapus
   atau menonaktifkan kode.
5. Satu transaksi per impor (batch 1.000 baris). Riwayat di tabel `icd_impor`. Commit dicatat di audit log (`IMPORT`).

**Flag & aturan koding** (`backend/src/modules/master/icd.rules.js`, migrasi `235_icd_master_lengkap.sql`)

| Flag | Sumber / hitung | Dipakai |
|---|---|---|
| `validcode` | Berkas E-Klaim. Tanpa kolom: kode yang punya subkode dalam berkas = 0 (kategori), sisanya = 1 hanya bila berkas ≥ 1.000 kode (dianggap lengkap) | Peringatan "gunakan subkode" |
| `accpdx` (Y/N) | Berkas E-Klaim. Tanpa kolom: N untuk asterisk & penyebab luar | Peringatan bila jadi diagnosis utama |
| `asterisk` / `dagger` | Berkas, tanda `*`/`†` pada kode, atau daftar kategori asterisk ICD-10 Vol. 1 (G01*, H36*, M14* …) | Asterisk sebagai utama → peringatan (WHO Vol. 2 §3.1.3: dagger = kode utama) |
| `penyebab_luar` | V01–Y98 | **Error** bila diagnosis utama (WHO Vol. 2; sudah diblokir di RME), cedera S00–T98 tanpa kode V–Y → peringatan |
| `jenis_kelamin` | Catatan *male/female only* ICD-10 Vol. 1 (N40–N51, C60–C63 = L; O00–O99, N70–N98, C51–C58 = P, dst.) | Peringatan |
| `umur_min/maks_tahun` | P00–P96 & Z38 < 1 tahun, O00–O99 10–55 tahun | Peringatan |
| — | Rule MB3 (WHO Vol. 2 §4.4): kode gejala R00–R99 sebagai utama padahal ada diagnosis pasti | Peringatan |

Peringatan muncul di RME (respons tambah/ubah diagnosis → `peringatan_koding`, ditampilkan sebagai toast) dan di
**audit klaim** (aturan `KODING_ICD` = error, `KODING_ICD_ATURAN` = peringatan). Flag dari berkas E-Klaim selalu
diutamakan di atas hasil hitung.

**Sinkron BPJS VClaim**: *Sinkron BPJS* memanggil `GET /referensi/diagnosa/{kata kunci}` (maks 30 kata kunci). Nama BPJS
`"A00.0 - Cholera …"` dibersihkan dari awalan kode. Bila VClaim belum aktif → 503 `INTEGRASI_NONAKTIF`, dan UI menampilkan
"Bridging belum aktif". Kata kunci yang tidak ditemukan (kode 201) dilewati.

**Endpoint** (`/api/v1/master/icd`, izin tulis `master.kelola`)

- `GET /status`: jumlah, flag, sumber, 10 impor terakhir, data bawaan, status VClaim.
- `GET /icd10|icd9cm?q&page&flag&aktif`, `POST /icd10|icd9cm`, `PATCH /icd10|icd9cm/:kode` (ubah nama → `nama_manual=1`).
- `POST /import`: multipart `file` **atau** JSON `teks`/`rows`, plus `jenis`, `format` (auto/csv/eklaim/cms/bawaan/rows), `mode`
  (preview/commit), `kolom` (pemetaan `{kode, nama, …}` nama header atau indeks), `sistem`, `bahasa` (id/en), `timpa_nama`.
  Preview dan commit memakai payload yang sama.
- `POST /sync-bpjs`: `{ kata_kunci: [...], mode, timpa_nama? }`.

CLI untuk berkas besar: `node scripts/import-icd.js --jenis icd10 --file icd10.csv [--format eklaim] [--sistem ICD_10_2010_IM] [--preview]`.

## Pengujian dengan server tiruan (DEV/QA)

`backend/scripts/mock-integrasi/server.js` meniru VClaim, Antrean RS, Aplicares, Apotek Online, iCare, SATUSEHAT (OAuth + FHIR + KFA),
E-Klaim, SIRANAP, WhatsApp, SMTP, SITB/SIHA/SKDR/MPDN, TTE BSrE, Dukcapil, dan Midtrans/Xendit/Stripe (termasuk mengirim webhook
bertanda tangan). Setiap permintaan direkam beserta daftar pelanggaran format (`validasi.js`: header & HMAC BPJS, bentuk body katalog,
tipe angka/string, tanggal, FHIR UTC/referensi/kode). Kredensial di dalamnya palsu.

```
node scripts/mock-integrasi/server.js --port 4990 --smtp 2525 --app http://127.0.0.1:4000
GET  /__log?dari=<no>&layanan=BPJS_VCLAIM   POST /__bayar {provider, order_id}   POST /__atur {hakKelas, dukcapil, gagal}
```

Isi Konsol → Integrasi (mode Development) dengan URL server tiruan (daftar URL di kepala berkas). Payment gateway memakai host resmi
yang tertanam di kode, sehingga backend harus dijalankan dengan `INTEGRASI_IZINKAN_LOKAL=true INTEGRASI_TIRUAN_URL=http://127.0.0.1:4990`
(hanya host Midtrans/Xendit/Stripe yang dialihkan; **ditolak saat `NODE_ENV=production`** — server tidak mau start).
Uji otomatis: `tests/integrasi-kirim.test.js` (menjalankan server tiruan sebagai proses anak).

## Hanya bisa dipastikan dengan kredensial asli

- Kode respons BPJS untuk TaskID/antrean ganda. Saat ini dianggap terkirim bila pesan berisi "sudah ada / sudah pernah / exist".
- Path produksi iCare (`/wsihs` vs `/ihs`): isi sesuai surat aktivasi BPJS di kolom *URL iCare*.
- Base URL Aplicares produksi (`new-api…/aplicaresws` vs `apijkn…/aplicaresws`), dan apakah `user_key` diwajibkan.
- Bentuk persis respons WS RS antrean farmasi dan nama kunci referensi obat Apotek Online. UI sudah menerima `kode/nama` maupun `kodeobat/namaobat`.
- Nama metode iDRG di versi E-Klaim yang terpasang di RS. Uji di menu Klaim dengan satu SEP percobaan.
