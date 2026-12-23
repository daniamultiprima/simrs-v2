# Alur Pasien SIMRS v2 — dari Datang sampai Pulang

Dokumen ini menjelaskan alur pelayanan yang dipakai SIMRS v2, beserta dasar
regulasi/standar yang menjadi acuan. Alur v1 disusun **per tabel/menu**; alur v2
disusun **mengikuti perjalanan pasien** (patient journey), sesuai konsep
*Encounter* pada SATUSEHAT (FHIR R4).

> ⚠️ Regulasi berubah dari waktu ke waktu. Sebelum go-live, minta tim Rekam
> Medis & Komite Medik memverifikasi ulang ketentuan terbaru (JDIH Kemenkes,
> surat edaran BPJS Kesehatan).

---

## 1. Dasar regulasi & standar yang diacu

| Topik | Acuan | Dampak ke desain v2 |
|---|---|---|
| Rekam Medis Elektronik | **PMK No. 24 Tahun 2022** tentang Rekam Medis (menggantikan PMK 269/2008). Fasyankes wajib menyelenggarakan RME dan terhubung ke platform **SATUSEHAT**. | Semua catatan klinis tersimpan terstruktur; data RM **tidak dihapus permanen** (soft delete + alasan + audit); jejak siapa mengubah apa (`audit_log`); identitas pasien berbasis **NIK**; kolom `ihs_number` (pasien) & `ihs_id` (nakes) disiapkan untuk integrasi SATUSEHAT. |
| Interoperabilitas | SATUSEHAT memakai **HL7 FHIR R4**. Status *Encounter*: `planned → arrived → triaged → in-progress → finished / cancelled`. | Tabel tunggal `kunjungan` dengan status `TERDAFTAR → MENUNGGU → TRIASE → DILAYANI → SELESAI / BATAL` (dipetakan 1:1, lihat `STATUS_FHIR` di `kunjungan.helpers.js`). Kode LOINC (lab) & KFA (obat) disiapkan di master. |
| Perlindungan data pribadi | **UU No. 27 Tahun 2022** (PDP). | Hak akses berbasis peran, cookie httpOnly, sesi dapat dicabut, password bcrypt, log audit, file medis tidak dapat diakses publik. |
| Antrean online JKN | BPJS Kesehatan — web service Antrean RS & **TaskID** (1–7, 99). Diberitakan mulai **1 Agustus 2026** pasien rawat jalan JKN wajib ambil antrean online lewat Mobile JKN & datang sesuai jadwal kontrol (IGD dikecualikan). | Modul antrean mendukung sumber `MOBILE_JKN`, `kode_booking`, kuota JKN per jadwal dokter, dan tabel `kunjungan_waktu` mencatat TaskID untuk dikirim ke BPJS. |
| Eligibilitas & klaim JKN | BPJS **VClaim** (peserta, rujukan, SEP). | Bridging VClaim ditulis ulang di Node.js (dekripsi AES-256 + LZString tanpa PHP). |
| Kelas rawat inap | **Perpres No. 59 Tahun 2024** — **KRIS** (Kelas Rawat Inap Standar), 12 kriteria. Tenggat awal 30 Juni 2025, kemudian diperpanjang hingga 31 Des 2025; kelas 1/2/3 belum dihapus. | Master `kelas` memuat KRIS di samping kelas lama; kunjungan menyimpan `kelas_id` (kelas rawat) dan `kelas_hak_id` (hak kelas penjamin) terpisah. |
| Pelayanan kefarmasian | Permenkes 72/2016 (standar pelayanan kefarmasian di RS). | Alur resep elektronik → **telaah** (administratif, farmasetik, klinis) → penyiapan → penyerahan; stok FEFO + kartu stok. |
| Pelaporan | **SIRS Online / RL** (revisi 6.x, 2025). | Laporan kunjungan, morbiditas (kelompok umur gaya RL 4), kematian, indikator RI (BOR, ALOS, TOI, BTO, NDR, GDR). |

Sumber riset: kemkes.go.id (RME wajib), sehatnegeriku.kemkes.go.id (integrasi
SATUSEHAT), dokumentasi SATUSEHAT & HL7 FHIR (Encounter status), pemberitaan
resmi terkait KRIS & antrean online Mobile JKN, serta jurnal kampus tentang SIRS
6.3 (2025).

---

## 2. Alur Rawat Jalan (RJ)

```
 [Mobile JKN / Anjungan / Loket]
          │  ambil nomor antrean (task 1)
          ▼
 ┌──────────────────┐   panggil (task 2)   ┌────────────────────────────┐
 │  ANTREAN ADMISI  │ ───────────────────▶ │  ADMISI / PENDAFTARAN       │
 └──────────────────┘                      │ • cari pasien (RM/NIK/BPJS) │
                                           │ • pasien baru → No. RM      │
                                           │ • cek kepesertaan BPJS      │
                                           │ • rujukan & SEP             │
                                           │ • pilih poli + dokter       │
                                           └─────────────┬──────────────┘
                                 kunjungan dibuat (task 3)│ + biaya admin otomatis
                                                         ▼
                                           ┌────────────────────────────┐
                                           │  ANTREAN POLI (MENUNGGU)    │
                                           └─────────────┬──────────────┘
                                     dokter mulai (task 4)│ status DILAYANI
                                                         ▼
 ┌───────────────────────────────────────────────────────────────────────┐
 │ RUANG KERJA RME (/kunjungan/:id)                                       │
 │  TTV + NEWS2 → Asesmen awal (form dinamis) → CPPT (SOAP)               │
 │  → Diagnosis ICD-10 & Prosedur ICD-9 → Tindakan (masuk tagihan)       │
 │  → Order Lab/Radiologi → Resep elektronik → Surat (sakit, kontrol)    │
 └─────────────┬───────────────────────────────┬─────────────────────────┘
               │ selesai poli (task 5)          │
               ▼                                ▼
   ┌────────────────────┐             ┌────────────────────────────────┐
   │ FARMASI            │             │ PENUNJANG                       │
   │ telaah → siapkan   │             │ terima → sampel → hasil →       │
   │ (task 6) → serah   │             │ validasi → hasil tampil di RME  │
   │ (task 7) potong    │             └────────────────────────────────┘
   │ stok FEFO          │
   └─────────┬──────────┘
             ▼
   ┌────────────────────┐
   │ KASIR              │  tagihan sudah terbentuk otomatis → finalisasi →
   │                    │  bayar (tunai/debit/QRIS) / ditanggung penjamin
   └────────────────────┘
```

## 3. Alur Gawat Darurat (IGD)

1. Pasien datang → **pendaftaran cepat** (boleh tanpa identitas lengkap — "Mr. X",
   dilengkapi kemudian).
2. **Triase** level 1–5 (Resusitasi, Emergensi, Urgen, Semi-urgen, Tidak urgen) →
   status `TRIASE`, daftar IGD otomatis diurutkan berdasarkan level.
3. Pemeriksaan & tatalaksana di RME (sama dengan RJ).
4. Disposisi: **pulang**, **dirujuk**, **meninggal**, atau **rawat inap**.
   Pilihan "Rawat Inapkan" membuat kunjungan RI baru yang tertaut ke kunjungan IGD
   (`kunjungan_asal_id`) — menggantikan tabel `rawat_inap_rawat_darurat` di v1,
   dan seluruh hasil pemeriksaan IGD tetap terlihat di RI (permintaan v1:
   "hasil pemeriksaan RJ/IGD ikut ke RI").

## 4. Alur Rawat Inap (RI)

1. **Admisi RI** dari IGD/RJ atau langsung: pilih ruang, kelas (termasuk KRIS),
   bed yang **kosong** (dikunci di database agar tidak dobel), DPJP, penjamin.
2. Bed menjadi `TERISI`; biaya kamar dihitung per **segmen penempatan**
   (`kunjungan_bed`) — pindah kamar otomatis membuat segmen baru dengan tarif kelas baru.
3. Harian: CPPT terintegrasi oleh semua PPA, **verifikasi DPJP**, TTV & EWS,
   asesmen (gizi, risiko jatuh, ICU masuk/keluar, rencana pulang), order, resep.
4. **Pulang**: cara pulang & keadaan pulang, resume medis, bed → `DIBERSIHKAN`,
   biaya kamar final masuk tagihan.

## 5. Status kunjungan & aturan transisi

| Status v2 | FHIR | Masuk dari | Keluar ke |
|---|---|---|---|
| TERDAFTAR | planned | booking online | MENUNGGU, BATAL |
| MENUNGGU | arrived | pendaftaran / check-in | TRIASE, DILAYANI, BATAL |
| TRIASE | triaged | triase IGD | DILAYANI, BATAL |
| DILAYANI | in-progress | dokter mulai / admisi RI | SELESAI |
| SELESAI | finished | pulang | – (RME masih bisa dilengkapi 2×24 jam) |
| BATAL | cancelled | – | – |

Transisi di luar tabel ditolak server (`assertTransition`).

## 6. Perbandingan singkat v1 → v2

| v1 (lama) | v2 (baru) |
|---|---|
| `registrasi_pasien` + `rawat_inap` + puluhan tabel `*_rawat_jalan/_inap/_darurat` | Satu tabel `kunjungan` + tabel klinis yang merujuk `kunjungan_id` |
| ±40 tabel asesmen berbeda | `form_template` (bisa diubah RS) + `asesmen` (isi JSON tervalidasi) |
| No. registrasi acak, No. RM `MAX()+1` | `nomor_urut` terkunci transaksi — tidak mungkin ganda |
| Tagihan diinput terpisah | Tagihan **terbentuk otomatis** dari tindakan, obat, penunjang, kamar |
| Nama RS hardcode di PHP | Kop, logo, warna, font dari Pengaturan |
| Event socket dikirim dari browser (bisa dipalsukan) | Event hanya dikirim server setelah data tersimpan |
