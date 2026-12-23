# Standar Data Input SIMRS v2

Kamus data yang memetakan setiap isian penting ke standarnya: ISO, regulasi nasional
(Kemendagri, Kemenkeu/DJP, BKN, BPJS), Kemenkes (KMK 1423/2022, SATUSEHAT/FHIR) dan
terminologi klinis (ICD, LOINC, SNOMED CT, UCUM, KFA, ATC). Kamus ini berlaku untuk form,
API, impor Excel, dan integrasi.

Kode aturan ditulis **sekali**, lalu dipakai di layar dan di server:

| Lapisan | Lokasi | Isi |
|---|---|---|
| Sumber aturan (TypeScript) | `frontend/src/lib/standar/*.ts` | fungsi murni: `cekX` (pesan galat / null), `normalX` (bentuk simpan / null), `validX`, `formatX` (tampilan), daftar ISO |
| Salinan backend (dibangkitkan) | `backend/src/core/standar/*.js` | hasil `node scripts/sinkron-standar.mjs`. **Jangan diedit langsung**; uji `tests/standar.test.js` gagal bila salinan usang |
| Skema Zod backend | `backend/src/core/standar/skema.js` → `zs.*` (alias di `zx.*`) | validasi + normalisasi saat menyimpan (opsional bawaan, `{ wajib: true }`) |
| Cek berbasis DB | `backend/src/core/standar/db.js` | peringatan kode wilayah NIK |
| Skema form | `frontend/src/lib/standar/form.ts` → `zf.*`, `CEK_FORMAT` | validasi react-hook-form (galat tampil di field) |
| Input bermasker | `frontend/src/components/ui/standar-input.tsx` | `NikInput`, `NpwpInput`, `NoBpjsInput`, `TeleponInput`, `RtRwInput`, `KodePosInput`, `UangInput`, `TanggalInput`, `NegaraCombobox`, `BahasaInput`, `NikInfo` |

## 1. Prinsip

1. **Bentuk simpan ≠ bentuk tampil.** Database menyimpan bentuk baku mesin (E.164, ISO 8601,
   digit saja). Layar menampilkan bentuk yang lazim di Indonesia (0812-3456-7890, DD/MM/YYYY,
   Rp 1.250.000).
2. **Normalisasi di server.** Input dari form, impor, maupun integrasi dirapikan oleh `zs.*`
   sebelum disimpan, jadi semua sumber menghasilkan data yang seragam.
3. **Galat vs peringatan.** Struktur yang pasti salah (NIK bulan 13, telepon 5 digit) adalah
   **galat**. Data yang mungkin benar tetapi janggal (NIK tidak cocok dengan tanggal lahir atau
   jenis kelamin, kode wilayah NIK tidak ada lagi, TTV di luar normal) hanya **peringatan**
   dan tetap boleh disimpan.
4. **Kompatibel dengan data lama.** Kolom lama tidak diganti; kode standar ditambahkan di kolom
   baru (`kewarganegaraan_kode`, `bahasa_kode`, `satuan_ucum`). Nilai lama yang dinormalisasi
   dicatat di `standar_data_cadangan`. Nilai lama yang tidak standar tetap terbaca, dan baru
   divalidasi ketat ketika **diubah**.

## 2. Kamus data

### 2.1 Waktu, uang, kontak

| Isian | Standar | Disimpan | Ditampilkan / diinput | Aturan validasi |
|---|---|---|---|---|
| Tanggal (lahir, berlaku, dsb.) | ISO 8601 | `DATE` `YYYY-MM-DD` | `DD/MM/YYYY` (KMK 1423) lewat `TanggalInput` (masker + kalender, seragam di semua browser) | Tanggal harus ada di kalender (`2023-02-29` ditolak). Impor juga menerima `DD/MM/YYYY`, `DD-MM-YYYY`, `YYYYMMDD` |
| Tanggal lahir | ISO 8601 | `DATE` | `DD/MM/YYYY` + umur | Tidak di masa depan menurut zona RS, ≤ 150 tahun |
| Waktu kejadian | ISO 8601 | `DATETIME` = jam dinding zona RS (`TZ`, bawaan `Asia/Jakarta` = WIB, UTC+07:00) | `DD/MM/YYYY HH:mm`, 24 jam | Input ber-offset (`…Z`, `+08:00`) dikonversi ke zona RS. Untuk FHIR/API dikirim `keIso8601()` → `2026-11-04T08:15:00+07:00` |
| Jam | ISO 8601 | `TIME` `HH:mm[:ss]` | 24 jam | `00:00`–`23:59` |
| Uang | ISO 4217 **IDR** (numerik 360) | `DECIMAL(14,2)`, tidak pernah float | `Rp 1.250.000` (`UangInput`, pemisah ribuan otomatis) | Tarif/tagihan = **rupiah bulat** (`zs.rupiah`). Harga satuan barang boleh 2 desimal (`zx.money`). Parse format Indonesia (`1.250.000,50`). Pembulatan setengah menjauhi nol, dihitung tanpa galat float |
| Telepon / HP | ITU-T **E.164** | `+6281234567890` (maks 15 digit) | `0812-3456-7890`, `021-5551234`, `+60 123456789` (`TeleponInput`) | Seluler (NSN 8[1-9]…) 9–12 digit; tetap (kode area 2–7/9) 7–11 digit; bebas pulsa (80…) 9–11 digit; luar negeri `+kode` 8–15 digit. BPJS menerima `0812…` (`teleponLokal`), gateway WA menerima `62812…` (`teleponWa`) |
| Email | RFC 5322 (sintaks) + RFC 5321 (panjang) | domain huruf kecil | apa adanya | Bagian lokal ≤ 64, total ≤ 254, TLD huruf ≥ 2 |

### 2.2 Identitas

| Isian | Standar / dasar | Disimpan | Aturan |
|---|---|---|---|
| **NIK** | UU 23/2006 jo. UU 24/2013 Adminduk; PP 37/2007 ps. 37 | 16 digit | Struktur `PP KK CC DDMMYY NNNN`: kode provinsi harus salah satu dari 38 provinsi Kepmendagri, kab/kec ≠ `00`, DD 01–31 (perempuan +40 → 41–71), MM 01–12, tanggal ada di kalender, urut ≠ `0000`. **Galat** bila struktur salah. **Peringatan** bila tanggal lahir/jenis kelamin di NIK ≠ data pasien, atau kode kab/kec tidak ada di tabel `wilayah` (pemekaran). KMK 1423 mencatat NIK tak diketahui sebagai 16 angka 9; di SIMRS isian ini **dikosongkan**. Tampil `3201 0101 0180 0001` |
| No. KK | Adminduk | 16 digit | Provinsi valid, urut ≠ `0000` (struktur tanggal tidak dicek — tidak terdokumentasi resmi) |
| Paspor / KITAS / KITAP (WNA) | KMK 1423 I.1.d | huruf besar + angka, 4–30 | Spasi & tanda hubung dibuang |
| **NPWP** | PMK 112/PMK.03/2022 jo. PMK 136/2023 (berlaku penuh 1 Juli 2024), Coretax (PMK 81/2024) | **16 digit** | Orang pribadi penduduk: NIK = NPWP (struktur NIK dicek). Badan/WNA: `0` + 15 digit lama (15 digit otomatis diberi `0`). NITKU 22 digit = NPWP16 + 6 digit (`validNitku`). Tampil `0012 3456 7890 1000` |
| No. kartu BPJS (JKN-KIS) | BPJS Kesehatan | 13 digit | Bukan semua nol |
| Kode PPK BPJS | BPJS (VClaim) | 8 karakter | `NNNN` + huruf jenis faskes + `NNN`, mis. `0301R001` |
| Kode RS Kemenkes | KMK 844/2006 (lama, 7 digit); KMK HK.01.07/MENKES/2/2025 (kode sarana nasional/SATUSEHAT, 10 digit) | angka | 7, 10, atau 11 digit (11 = KMK 223/2022 yang sudah dicabut, diterima untuk data lama) |
| NIP ASN | Perka BKN 22/2007 | 18 digit | `YYYYMMDD` lahir + `YYYYMM` TMT + JK (1/2) + urut ≠ `000` (`parseNip`, `zs.nipAsn`). Tampil `19800101 200501 1 001` |
| NIP pegawai RS (`sdm_pegawai.nip`) | internal RS | 3–30 karakter `A–Z 0–9 spasi . / -` | Longgar: tidak semua pegawai RS adalah ASN |
| STR | UU 17/2023 ps. 260 (berlaku seumur hidup, diterbitkan Konsil/KKI) | huruf besar | `zs.noDokumen`: 5–80 karakter, huruf/angka/`. / - ( )`, harus memuat angka |
| SIP | UU 17/2023 ps. 263–264; PP 28/2024 (satu SIP satu tempat praktik, berlaku 5 tahun) | huruf besar | Sama dengan STR (format nomor ditetapkan Pemda/DPMPTSP, tidak seragam) |
| No. izin PBF/IPAK | Permenkes perizinan | teks | Bebas (format penerbit beragam) |

### 2.3 Data demografi pasien (KMK HK.01.07/MENKES/1423/2022)

| Isian | Disimpan | Kode KMK 1423 | FHIR / SATUSEHAT | Standar lain |
|---|---|---|---|---|
| Nama | KAPITAL, spasi tunggal, NFC, tanpa gelar | — | `Patient.name.text` | Harus sesuai identitas resmi (KTP/KK/akta/paspor). Bayi: `BY NY <NAMA IBU>`. Tak dikenal: `MR X 2` (angka & kurung diizinkan) |
| Jenis kelamin | `L` / `P` | 1 / 2 (0 tidak diketahui, 3 tidak dapat ditentukan, 4 tidak mengisi) | `male` / `female` (`unknown`/`other` untuk 0/3/4) — `http://hl7.org/fhir/administrative-gender` | `jkKeKmk`, `jkKeFhir`, `jkDari` |
| Agama | kode referensi `ISLAM`, … | 1 Islam, 2 Kristen (Protestan), 3 Katolik, 4 Hindu, 5 Buddha, 6 Konghucu, 7 Penghayat, 8 Lain-lain | SATUSEHAT belum menetapkan CodeSystem → dikirim sebagai kode KMK | `referensi.meta.kmk` |
| Pendidikan | `SD`, `SMP`, `SMA_SMK`, `D1`, `D3`, `D4`, `S1`, `S2`, `S3` | 0 Tidak sekolah … 8 S3 | — | ISCED 2011 (`meta.isced`) |
| Pekerjaan | `PNS`, `TNI_POLRI`, … | 0 Tidak bekerja, 1 PNS, 2 TNI/POLRI, 3 BUMN, 4 Pegawai swasta/wirausaha, 5 Lain-lain | — | KBJI 2014 golongan pokok bila dapat dipetakan (`meta.kbji`) |
| Status kawin | `BELUM_KAWIN`, `KAWIN`, `CERAI_HIDUP`, `CERAI_MATI` | 1 / 2 / 3 / 4 | `S` / `M` / `D` / `W` — `http://terminology.hl7.org/CodeSystem/v3-MaritalStatus` | `statusKawinFhir()` |
| Hubungan keluarga | `DIRI_SENDIRI`, `AYAH`, `IBU`, … | 1 Diri sendiri, 2 Orang tua, 3 Anak, 4 Suami/Istri, 5 Kerabat/Saudara, 6 Lain-lain | v3-RoleCode `ONESELF`, `FTH`, `MTH`, `CHILD`, `HUSB`, `WIFE`, `SIB`, `EXT` | |
| Kewarganegaraan | `kewarganegaraan` (nama Indonesia) + **`kewarganegaraan_kode`** (alpha-2) | WNI/WNA | extension `citizenshipStatus` | **ISO 3166-1** (alpha-2/alpha-3/numerik, 249 entri, nama Indonesia) → `NegaraCombobox` |
| Bahasa dikuasai | `bahasa` (nama, dipisah koma) + **`bahasa_kode`** (tag dipisah koma) | teks bebas | `Patient.communication.language` (`urn:ietf:bcp:47`, SATUSEHAT: `id-ID`) | **BCP 47** (RFC 5646): ISO 639-1, atau ISO 639-3 untuk bahasa daerah (`jv`, `su`, `mad`, `min`, `bug`, `ban`, `ace`, `bjn`, `bbc`, `mak`, `sas`, `bew`, …) → `BahasaInput` |
| Golongan darah | `golongan_darah` A/B/AB/O/`-` + `rhesus` +/−/? | KMK tidak menetapkan value set | — | SNOMED CT: A 112144000, B 112149005, AB 165743006, O 58460004, RhD+ 165747007, RhD− 165746003; LOINC 883-9 (ABO), 10331-7 (Rh), 882-1 (panel) |
| Suku | teks bebas | teks bebas | — | |

### 2.4 Alamat

| Isian | Standar | Disimpan | Aturan |
|---|---|---|---|
| Kode wilayah | Kepmendagri 300.2.2-2138/2025 jo. 300.2.2-2430/2025 (38 provinsi; data `cahyadsn/wilayah`) | tanpa titik `1271041001` (bentuk tabel `wilayah`); tampil bertitik `12.71.04.1001` (pola 2.2.2.4, `formatKodeWilayah`) | Kelurahan/desa level 4. Kab 01–69, kota 71–99; digit pertama desa 1 = kelurahan, 2 = desa |
| RT / RW | KMK 1423 (3 digit) | `005` | 1–3 digit dipadatkan nol. `000` diterima (wilayah tanpa RT tertulis 000 di KTP-el). Teks `RT 5` dirapikan |
| Kode pos | Pos Indonesia | 5 digit, digit pertama 1–9 | Spasi dibuang |
| Alamat jalan | — | teks ≤ 255, spasi rapi | — |
| Domisili | KMK 1423 I.1.u–ac | kolom `*_domisili` | Aturan sama dengan alamat identitas |

### 2.5 Klinis & farmasi

| Isian | Standar | Aturan / catatan |
|---|---|---|
| Diagnosis | **ICD-10** WHO versi 2010 (dipakai Kemenkes & INA-CBG; iDRG memakai ICD-10-IM) | `normalIcd10`: `e119` → `E11.9`; tanda `*`/`†` diterima |
| Prosedur | **ICD-9-CM** 2010 | `normalIcd9cm`: `8744` → `87.44` |
| Pemeriksaan lab | **LOINC** (`http://loinc.org`) | Pola `NNNNN-N` + digit cek Mod 10 diperiksa |
| Satuan lab/TTV | **UCUM** (`http://unitsofmeasure.org`) | `lab_parameter.satuan` = label tampilan (tidak diubah); `satuan_ucum` = kode (otomatis dari ejaan lokal: `10^3/µL` → `10*3/uL`, `mmHg` → `mm[Hg]`, `°C` → `Cel`) |
| Konsep klinis | **SNOMED CT** (Indonesia anggota SNOMED International sejak 2022) | SCTID 6–18 digit, partisi valid, digit cek Verhoeff |
| Obat / alkes | **KFA** (`http://sys-ids.kemkes.go.id/kfa`) | 8 digit: 91 zat aktif (BZA), 92 produk virtual (POV), 93 produk aktual (POA), 8x alkes |
| Kelas terapi | **ATC** WHO (`http://www.whocc.no/atc`) | Tingkat 1–5, mis. `A10BA02` |
| Rute pemberian | Kode rute WHO ATC/DDD (dipakai SATUSEHAT MedicationRequest) + SNOMED CT | `RUTE_PEMBERIAN`: O, SL, P (IV/IM/SC/IC), R, V, N, Inhal, TD, topikal, mata, telinga, implan |
| Bentuk sediaan | SATUSEHAT `medication-form` | (dikelola modul SATUSEHAT) |

### 2.6 Tanda-tanda vital (profil vital signs FHIR / SATUSEHAT)

| TTV | LOINC | UCUM | Satuan tampil | Batas wajar (galat) | Normal dewasa (peringatan) | Presisi |
|---|---|---|---|---|---|---|
| Sistolik | 8480-6 | `mm[Hg]` | mmHg | 40–300 | 90–139 | bulat |
| Diastolik | 8462-4 | `mm[Hg]` | mmHg | 20–200 (dan < sistolik) | 60–89 | bulat |
| Nadi | 8867-4 | `/min` | x/menit | 20–250 | 60–100 | bulat |
| Respirasi | 9279-1 | `/min` | x/menit | 4–80 | 12–20 | bulat |
| Suhu | 8310-5 | `Cel` | °C | 30–45 | 36,0–37,5 | 1 desimal |
| SpO₂ | 59408-5 | `%` | % | 50–100 | 95–100 | bulat |
| Berat badan | 29463-7 | `kg` | kg | 0,3–400 | — | 2 desimal (bayi) |
| Tinggi badan | 8302-2 | `cm` | cm | 20–260 | — | 1 desimal |
| IMT | 39156-5 | `kg/m2` | kg/m² | 5–100 | 18,5–24,9 | 1 desimal |
| Skala nyeri (NRS) | 72514-3 | `{score}` | 0–10 | 0–10 | — | bulat |
| Lingkar kepala | 9843-4 | `cm` | cm | 20–70 | — | 1 desimal |

Sumber tunggal: `TTV` di `lib/standar/klinis.ts`. Dipakai backend `rme/ttv.js` dan layar
`ttv-tab.tsx`, yang menampilkan peringatan kuning bila nilai di luar normal dewasa.

### 2.7 Teks bebas & berkas

| Isian | Batas / standar |
|---|---|
| Nama orang | ≤ 150 karakter; huruf (semua aksara), spasi, `. , ' -`. Angka, `( ) /` diizinkan untuk nama sementara |
| Tempat lahir | ≤ 80 |
| Alamat, keterangan, alergi | ≤ 255 |
| Catatan | ≤ 2.000 (klinis ≤ 10.000); baris baru dipertahankan, maksimal 1 baris kosong berturutan |
| Semua teks | Unicode NFC; karakter kontrol & zero-width dibuang; spasi ganda dirapikan |
| Dokumen cetak/arsip | PDF/A (ISO 19005) untuk arsip jangka panjang. RME disimpan minimal 25 tahun sejak kunjungan terakhir (Permenkes 24/2022 ps. 39) |
| Gambar | JPEG (ISO/IEC 10918-1), PNG (ISO/IEC 15948); WEBP/SVG hanya untuk branding |
| Citra radiologi | DICOM (ISO 12052); KMK 1423 juga menerima JPG/GIF sebagai lampiran hasil |

## 3. Migrasi & data lama

| Migrasi | Isi |
|---|---|
| `260_standar_data.sql` | Kolom baru `pasien.kewarganegaraan_kode`, `pasien.bahasa_kode`, `lab_parameter.satuan_ucum`, dan tabel `standar_data_cadangan`. Normalisasi telepon → E.164 (`pasien.no_hp`, `pasien.telepon_rumah`, `pasien_kontak.no_hp`, `nakes.no_hp`, `pengguna.no_hp`, `sdm_pegawai.no_hp`, `pemasok.telepon`), RT/RW → 3 digit, kode pos tanpa spasi, NPWP 15 → 16 digit. Aturan SQL identik dengan `cekTelepon`/`normalRtRw` |
| `261_referensi_standar.sql` (dibangkitkan `scripts/gen-sql-standar.mjs`) | Referensi `NEGARA` (249, ISO 3166-1), `BAHASA` (BCP 47), `JENIS_KELAMIN`; `meta` kode KMK/FHIR/ISCED/KBJI untuk AGAMA, PENDIDIKAN, PEKERJAAN, STATUS_KAWIN, HUBUNGAN; pengisian `kewarganegaraan_kode`, `bahasa_kode`, `satuan_ucum` untuk data lama |
| `database/seeds/standar.js` | Isi yang sama dengan 261, dipanggil `seed.js` (idempoten) |

**Tidak ada data yang hilang.** Setiap nilai yang diubah tercatat di `standar_data_cadangan`
(`nilai_lama`, `nilai_baru`, `status = DINORMALISASI`). Nilai yang tidak bisa dinormalisasi
dibiarkan apa adanya dan dicatat `status = TIDAK_VALID` untuk dibersihkan petugas:

```sql
SELECT tabel, kolom, baris_id, nilai_lama FROM standar_data_cadangan WHERE status = 'TIDAK_VALID';
-- Mengembalikan satu nilai: UPDATE pasien SET no_hp = '<nilai_lama>' WHERE id = <baris_id>;
```

Ekstensi telepon (`… ext 12`) tidak disimpan di bentuk E.164, tetapi tetap ada di tabel cadangan.

## 4. Kelonggaran yang disengaja

| Hal | Perilaku | Alasan |
|---|---|---|
| NIK tidak cocok dengan tanggal lahir/JK | Peringatan (layar `NikInfo` + `peringatan_standar` di respons API) | Data Dukcapil di lapangan ada yang salah rekam; pasien tetap harus dilayani |
| Kode kab/kec NIK tidak ada di data wilayah | Peringatan (`GET /pasien/cek-nik`) | NIK memakai kode wilayah saat pertama terdaftar; pemekaran mengubah kode |
| NIK lama yang tidak berstruktur standar | Tetap boleh disimpan selama tidak diubah (PATCH pasien) | Data hasil migrasi v1 tidak boleh membuat pasien tak bisa diedit |
| NIK di master nakes/pegawai (`zx.nik`) | Struktur dicek saat dikirim | Data SDM sedikit dan dikelola admin. Bila NIK lama tidak standar, perbaiki NIK-nya |
| Pengaturan RS (kode RS, PPK, kode pos, email, NPWP) | Nilai lama tetap terbaca; validasi ketat hanya saat nilai diubah | Pengaturan tidak boleh "hilang" ke nilai bawaan |
| Telepon RS (kop surat) | Tidak diubah ke E.164 | Teks tampilan, sering berisi beberapa nomor |
| STR/SIP/no. izin | Hanya pola karakter | Format nomor tidak seragam secara nasional (beda Konsil/Pemda) |
| NIP pegawai RS | Bukan validasi NIP ASN | RS swasta memakai nomor induk internal |
| No. KK | Tanpa cek tanggal | Struktur digit tanggal pada KK tidak terdokumentasi resmi |
| Jenis kelamin KMK 0/3/4 | Tidak disimpan (kolom enum L/P) | Alur BPJS/SATUSEHAT/INA-CBG mensyaratkan L/P; kode 0/3/4 tersedia di `JENIS_KELAMIN` untuk pelaporan |
| Agama/pendidikan/pekerjaan ke FHIR | Kode KMK (system lokal) | SATUSEHAT belum menetapkan CodeSystem; kode HL7 v3-ReligiousAffiliation tidak dipakai agar tidak salah petik |
| Nama pasien | Angka & kurung diizinkan | Penamaan sementara IGD (`MR X 2`) dan bayi kembar |
| Uang `zx.money` | 2 desimal | Harga satuan obat (HPP per tablet) dan jurnal akuntansi; tarif & tagihan memakai `zx.rupiah` (bulat) |
| Bahasa di luar daftar | Nama disimpan, kode kosong | KMK 1423 menyebut bahasa sebagai teks bebas |
| LOINC/KFA/ICD-9 lama yang salah format | Ditolak hanya saat field itu dikirim | Data lama tetap terbaca |

## 5. Contoh pemakaian

```js
// backend — skema modul
import { zs } from '../../core/standar/skema.js';
const schema = z.object({ no_hp: zs.telepon(), nik: zs.nik({ wajib: true }), tarif: zs.rupiah(), rt: zs.rtRw() });

// backend — fungsi murni (impor Excel, integrasi)
import { normalTelepon, parseNik, cekNikKonsisten, keIso8601, teleponLokal } from '../../core/standar/index.js';
```

```tsx
// frontend — form
import { zf } from "@/lib/standar/form";
import { NikInput, NikInfo, TeleponInput } from "@/components/ui/standar-input";
const schema = z.object({ nik: zf.nik(), no_hp: zf.telepon() });
<Controller name="nik" control={control} render={({ field }) => <NikInput {...field} />} />
<NikInfo nik={watch("nik")} tanggalLahir={watch("tanggal_lahir")} jenisKelamin={watch("jenis_kelamin")} />
```

Setelah mengubah `frontend/src/lib/standar/*.ts`:
`cd backend && node scripts/sinkron-standar.mjs && node scripts/gen-sql-standar.mjs` (yang kedua
hanya bila daftar referensi berubah; migrasi yang sudah berjalan tidak dijalankan ulang, jadi
database lama memperoleh perubahan lewat `npm run db:seed`).

## 6. Rujukan

Diperiksa November 2026.

- **KMK HK.01.07/MENKES/1423/2022** tentang Pedoman Variabel dan Meta Data pada Penyelenggaraan RME:
  https://jdih.kemkes.go.id/documents/keputusan-menteri-kesehatan-nomor-hk0107menkes14232022
- **Permenkes 24/2022** tentang Rekam Medis (ps. 14 identitas minimal; ps. 39 retensi 25 tahun):
  https://peraturan.bpk.go.id / https://pasal.id/peraturan/permen/permenkes-no-24-tahun-2022
- **SATUSEHAT** FHIR Patient (identifier NIK/KK/paspor, extension citizenshipStatus, communication `urn:ietf:bcp:47`):
  https://satusehat.kemkes.go.id/platform/docs/id/fhir/resources/patient/ ;
  MedicationRequest (rute WHO ATC, KFA): https://satusehat.kemkes.go.id/platform/docs/id/fhir/resources/medication-request/ ;
  pemeriksaan fisik/TTV: https://dokumentasisatusehat-stg.dto.kemkes.go.id/modul-interoperabilitas/rawat-jalan/pengiriman-data-hasil-pemeriksaan-fisik
- **HL7 FHIR R4** Vital Signs: https://hl7.org/fhir/R4/observation-vitalsigns.html ; AdministrativeGender, v3-MaritalStatus, v3-RoleCode: https://terminology.hl7.org
- **NIK**: UU 23/2006 jo. UU 24/2013 (Adminduk), PP 37/2007 ps. 37 — https://peraturan.bpk.go.id
- **Kode wilayah**: Kepmendagri 300.2.2-2138/2025 jo. 300.2.2-2430/2025 — data https://github.com/cahyadsn/wilayah
- **NPWP 16 digit**: PMK 112/PMK.03/2022, PMK 136 Tahun 2023 — https://jdih.kemenkeu.go.id/dok/pmk-136-tahun-2023/summary ; https://pajak.go.id/en/node/103413 ; Coretax PMK 81/2024
- **STR/SIP**: UU 17/2023 tentang Kesehatan ps. 260–266, 449; PP 28/2024; SE HK.02.01/MENKES/6/2024 —
  https://www.kemkes.go.id/id/surat-izin-praktik-tenaga-medis-dan-tenaga-kesehatan-bisa-digunakan-sampai-masa-berlaku-habis
- **Kode sarana kesehatan**: KMK HK.01.07/MENKES/2/2025 — https://pasal.id/peraturan/permen/kepmenkes-hk-01-07-menkes-2-2025
- **NIP ASN**: Perka BKN 22/2007 — https://peraturan.bpk.go.id/Download/250999/Perka%20BKN%20Nomor%2022%20Tahun%202007.pdf
- **ITU-T E.164**: https://www.itu.int/rec/T-REC-E.164 ; **RFC 5322 / 5321** (email): https://www.rfc-editor.org/rfc/rfc5321
- **ISO 8601**, **ISO 3166-1**, **ISO 4217** (https://www.iso.org/iso-4217-currency-codes.html), **ISO 639 / BCP 47 (RFC 5646)**: https://www.rfc-editor.org/rfc/rfc5646
- **ISCED 2011** (UNESCO), **KBJI 2014** (BPS)
- **LOINC** https://loinc.org (ABO+Rh: https://loinc.org/LL2972-9) ; **UCUM** https://ucum.org ; **SNOMED CT** https://www.snomed.org/members/indonesia ; **ATC/DDD** https://www.whocc.no
- **PDF/A** ISO 19005; **DICOM** ISO 12052; **JPEG** ISO/IEC 10918-1; **PNG** ISO/IEC 15948

Belum terverifikasi dari teks resmi, sehingga validasinya sengaja longgar: struktur digit No. KK,
arti awalan & checksum kode sarana 10 digit KMK 2/2025, tata letak NI PPPK, dan struktur nomor
SEP/PPK (disimpulkan dari contoh katalog BPJS).
