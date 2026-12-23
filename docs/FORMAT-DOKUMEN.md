# Format Dokumen & Ekspor (per rumah sakit)

Setiap **dokumen cetak** dan setiap **ekspor data** (Excel/CSV/PDF) dapat diubah formatnya
oleh Super Admin / Admin RS **tanpa mengubah kode**, sehingga SIMRS yang disewakan ke banyak
RS mengikuti standar dokumen masing-masing RS.

Menu: **Pengaturan RS → Format Dokumen & Ekspor** (`/pengaturan/format-dokumen`), juga
tautan dari *Identitas & Dokumen RS* dan *Konsol Super Admin*.
Izin: `pengaturan.format_dokumen` (Super Admin memegang `*`; Admin RS diberi lewat migrasi 560 & seed).
Semua perubahan tercatat di Jejak Audit (entitas `format_dokumen`).

## Lapisan konfigurasi

```
DOKUMEN : registri (config/dokumen/*.js) → Pengaturan → Dokumen (global) → override per dokumen
EKSPOR  : bawaan sistem → profil "Default semua ekspor" (_semua) → override per ekspor
```

- **Global** (tetap di *Identitas & Dokumen RS → Dokumen & Kop*): kop surat, warna, logo,
  logo kanan, baris kop, footer, ukuran kertas "ikut RS", font, kota tanda tangan, QR.
- **Per dokumen** (menang atas global): hanya field yang diubah yang disimpan (tabel
  `format_dokumen`, nilai JSON jarang), jadi perubahan global tetap mengalir ke field lain.
- Tanpa override, tampilan dokumen **identik dengan sebelumnya** (bawaan registri meniru
  margin 12/14 mm A4, 8 mm A5/A6, 3 mm struk; kop hanya di lembar penuh).

## Registri dokumen — `backend/src/config/dokumen/`

| Berkas | Isi |
|---|---|
| `kertas.js` | katalog kertas (A4, F4, Letter, Legal, A5, A6, B5, thermal 58/80 mm, kartu CR80, gelang dewasa/anak/bayi, stiker 33×15 … 100×150, kustom), font, placeholder, format sel Excel |
| `10-pendaftaran.js` | tiket antrean, bukti daftar, kartu pasien, gelang, label pasien, tracer RM |
| `20-rekam-medis.js` | resume, CPPT, asesmen, triase, RM 1, observasi, partograf, MAR, visite, odontogram, consent, konsul, rujukan, surat, checklist & laporan operasi, SEP, SKDR, BA pemusnahan RM, serah terima jenazah, surat tugas ambulans, KFR, MCU |
| `30-penunjang-farmasi.js` | hasil lab/radiologi/mikro/PA/endoskopi, label spesimen, permintaan darah, resep, etiket obat & gizi, formularium, CSSD, label alat, PO |
| `40-keuangan.js` | kuitansi, rincian tagihan, deposit, invoice penjamin, 7 laporan akuntansi, slip gaji, cetak tabel ekspor, & halaman laporan yang dicetak langsung (laporan manajemen, RL, rekap kasir) |
| `ekspor.js` | ekspor di browser (rekap kasir, akuntansi, RL, SDM, layanan, mutu, …) + awalan nama berkas |
| `index.js` | pemuat & validasi registri, pencocok rute → dokumen |

Skema entri dijelaskan di `config/dokumen/index.js`. **Menambah dokumen baru** = tambah entri
(kode, nama, rute, komponen, kertas, judul, ttd, bagian); uji `tests/format-dokumen.test.js`
gagal bila ada halaman `/cetak/**` yang belum terdaftar.

## Opsi per dokumen

- Kertas (katalog/kustom), orientasi, margin (mm), font & ukuran huruf dasar (isi diskalakan
  proporsional), saran jumlah rangkap.
- Kop, logo, logo kanan, judul & nomor, QR verifikasi, footer, nomor halaman ("Halaman x dari y",
  margin box `@page`), watermark (mis. SALINAN), judul kustom.
- Baris kepala & kaki tambahan dengan placeholder `{nama_rs} {nama_singkat_rs} {alamat_rs}
  {kota_rs} {telepon_rs} {kode_rs} {direktur} {judul} {nomor} {tanggal} {jam} {petugas}`.
- Tanda tangan: label per penanda tangan (dicocokkan dengan `role` di `<Signature>`/`<TtdKolom>`),
  tampil/sembunyi, baris "Kota, tanggal", kota khusus, nama/NIP/SIP, QR TTE di ruang tanda
  tangan, hingga 4 blok tambahan (mis. "Mengetahui, Kepala Ruangan").
- Bagian opsional (yang dibungkus komponen): resume (tanda vital, penunjang, obat dirawat, obat
  pulang, keadaan pulang), kuitansi (identitas RS, terbilang, rincian, waktu cetak), rincian
  tagihan (daftar pembayaran), hasil lab (keterangan flag), bukti daftar (antrean, barcode,
  pesan), kartu pasien (barcode, QR, pesan), gelang (barcode, QR, nama RS).
- Label: jumlah label per cetak (label pasien, label spesimen).
- Struk/kartu/label (`NarrowPrint`): ganti ukuran media → isi rancangan **diskalakan** agar pas
  (mis. struk 80 → 58 mm). Varian yang dipilih pengguna (label A4 3×10, gelang bayi) tetap.
- Halaman aplikasi yang dicetak langsung (`<GayaKertas kode="…">`): kertas, orientasi, margin.

Editor menampilkan **pratinjau langsung** dengan data contoh (komponen cetak yang sama),
tombol **Kembalikan default**, dan **Pratinjau dokumen nyata (draf)** — membuka halaman cetak
asli (ID data diisi) memakai draf yang belum disimpan (`?draf_format=1`, draf di localStorage).

## Opsi per ekspor

Pola nama berkas (`{berkas} {modul} {judul} {tanggal} {tanggal_id} {jam} {periode} {kode_rs}
{rs} {pengguna}`), judul & nama sheet, baris identitas RS / periode / diekspor oleh / filter,
baris tambahan, susunan-judul-sembunyikan kolom (dicocokkan lewat kunci atau judul asli; kolom
lain tampil/sembunyi), format tanggal (termasuk nama bulan Indonesia), angka, rupiah, bekukan
header, lebar kolom otomatis, filter otomatis, baris TOTAL, pemisah CSV bawaan (`,`/`;`),
desimal koma di CSV, identitas di CSV, orientasi cetak.

Diterapkan di:
- **Server**: `modules/ekspor` (streaming XLSX/CSV; lebar otomatis dari 200 baris pertama),
  CSV laporan manajemen (`modules/laporan`).
- **Browser**: `lib/export-excel.ts`, `lib/export-csv.ts`, `components/shared/export-menu.tsx`
  (laporan, RL, akuntansi, master, daftar). Ekspor dikenali dari `kode` atau **awalan nama
  berkas** (registri `ekspor.js`).
- **PDF / Cetak tabel**: menu Ekspor → "PDF / Cetak tabel" (ekspor data layar) membuka
  `/cetak/tabel` ber-kop (format dokumen `tabel`, bawaan A4 lanskap).

## Cara kerja di frontend

- `lib/format-dokumen.ts` — `useFormatDokumen()` (TanStack Query 60 dtk; dokumen dikenali dari
  rute), `ambilFormatEkspor()`, placeholder, padanan `terapkanKolom`/`namaBerkas`.
- `components/print/print-layout.tsx` — `PrintDocument` (kertas, margin, kop, judul, watermark,
  nomor halaman, baris kepala/kaki, QR, ttd tambahan), `Signature` membaca aturan tanda tangan.
- `components/print/format-dokumen.tsx` — `<Bagian>`, `useBagianFn`, `useLabelJumlah`,
  `useTtd`, `<GayaKertas>`, `<Watermark>`.
- `features/antrean/narrow-print.tsx` — media struk/kartu/label + skala isi.
- Cache: backend menyimpan cache 60 dtk yang dibersihkan saat menyimpan; tab cetak baru selalu
  memuat ulang konfigurasi, sehingga perubahan langsung berlaku di cetakan berikutnya.

## API — `/api/v1/format-dokumen`

| Metode | Path | Keterangan |
|---|---|---|
| GET | `/registri` | katalog kertas/font/placeholder + daftar dokumen & ekspor |
| GET | `/dokumen/efektif?kode=\|rute=` | konfigurasi efektif (null bila tidak terdaftar) |
| GET | `/ekspor/efektif?kode=\|berkas=` | konfigurasi ekspor efektif + identitas RS & pengguna |
| GET | `/` | daftar + status diubah *(izin)* |
| GET/PUT/DELETE | `/dokumen/:kode` | detail, simpan `{nilai, versi}` (409 bila versi basi), reset *(izin)* |
| GET/PUT/DELETE | `/ekspor/:kode` | idem untuk ekspor; `_semua` = default semua ekspor *(izin)* |
| GET | `/ekspor/:kode/kolom` | kolom dataset server (untuk penyusun kolom) *(izin)* |
| GET/POST | `/profil` | unduh / impor profil JSON (`mode`: gabung \| ganti) *(izin)* |

Profil JSON (`jenis: "simrs-format-dokumen"`, `versi_format: 1`) memuat override `dokumen` &
`ekspor`; kode yang tidak dikenal versi aplikasi tujuan dilewati, isian tidak valid ditolak.

## Batasan

- Opsi **bagian** hanya untuk bagian yang sudah dibungkus komponennya (daftar di atas); dokumen
  lain bisa diatur kertas/kop/judul/ttd/watermark tetapi isi tabelnya tetap.
- Tanda tangan yang ditulis langsung di komponen (bukan `<Signature>`/`<TtdKolom>`, mis. consent,
  kuitansi lama) hanya bisa ditambah blok tambahan; kuitansi sudah memakai aturan "Kasir".
- Nomor halaman memakai `@page` margin box (Chrome/Edge ≥ 131).
- Tiket anjungan (kiosk publik tanpa login) memakai ukuran 80 mm bawaannya.
- Kolom ekspor di browser dicocokkan dengan kunci/judul asli yang dikirim halaman; tombol
  "Muat kolom" untuk ekspor browser memakai kolom terakhir yang pernah diekspor di browser itu.
