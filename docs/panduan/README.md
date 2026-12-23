# Sumber Buku "Sistem Informasi Manajemen Rumah Sakit"

Hasil jadi: [`../Sistem-Informasi-Manajemen-Rumah-Sakit.pdf`](../Sistem-Informasi-Manajemen-Rumah-Sakit.pdf) (A4, ±1.188 halaman, daftar isi & bookmark bisa diklik).

| Isi | Keterangan |
|---|---|
| `bab/NN-*.html` | Isi per bab (fragmen HTML). Urutan bab = urutan nama berkas. Setiap `<h1>`/`<h2>` wajib ber-`id`; menu memakai `id="m-<href, '/'→'-'>"` (mis. `/rawat-inap/manajemen-bed` → `m-rawat-inap-manajemen-bed`). |
| `img/` | Tangkapan layar asli bersorotan (kotak/lingkaran merah bernomor = langkah di teks). |
| `gaya.css` | Gaya cetak (Paged.js): sampul, daftar isi, kepala/kaki halaman, kotak info, tabel isian & galat, catatan. |
| `meta.json` | Nama RS, versi, tanggal di sampul. |
| `menu.json` | Peta menu × peran (dibuat `alat/peta-menu.mjs` dari database demo). |
| `alat/lib.mjs` | Pustaka Playwright: login, `foto()` dengan sorotan, `sorotMenu()`. |
| `alat/bangun.mjs` | Perakit PDF: gabung bab → daftar isi + nomor halaman (Paged.js) → PDF (Chromium), kompres gambar ke `_img-pdf/`, cek id/tautan/gambar. |
| `alat/bab02-peran.mjs` | Membangkitkan ulang Bab "Peran Pengguna & Akun" dari `menu.json` + bab lain. |

## Membangun ulang PDF
Alat ini dibuat di folder kerja sementara dengan susunan `<akar>/qa/panduan/*.mjs` dan `<akar>/panduan/{bab,img,gaya.css,…}`
(skrip mencari folder `panduan` dua tingkat di atas lokasinya). Untuk membangun ulang:
1. Siapkan folder `<akar>/qa` berisi `node_modules` dengan `playwright@1.56.1` (+ `npx playwright install chromium`), `pagedjs@0.4.3`, `sharp@0.33.5`.
2. Salin `alat/*.mjs` ke `<akar>/qa/panduan/`, dan isi folder ini (bab, img, gaya.css, meta.json, menu.json) ke `<akar>/panduan/`.
3. Dari `<akar>/qa`: `node panduan/bangun.mjs` → `<akar>/panduan/Sistem-Informasi-Manajemen-Rumah-Sakit.pdf`.
   Pratinjau satu bab: `node panduan/bangun.mjs --bab 05 --png 6` (PDF + PNG halaman di `<akar>/panduan/pratinjau/`).

## Lingkungan saat tangkapan layar diambil
Database khusus `simrs_panduan` (MySQL uji, port 3307): instalasi bersih + data demo, satu akun per peran, password
semua akun `demo12345` (HANYA untuk pelatihan/dokumentasi — jangan dipakai di server produksi). Frontend produksi
`next start` + backend menunjuk database tersebut.
