# Naskah Demo SIMRS DMP

Hasil jadi: `Naskah-Demo-SIMRS-DMP.pdf` (A4, daftar isi bisa diklik).

- `bab/NN-*.html` — isi per bab (pola sama dengan buku panduan `../panduan/`).
- Gambar dirujuk sebagai `img/...` dan otomatis disalin dari `../panduan/img/` saat dibangun.
- `gaya.css`, `meta.json` — gaya cetak & sampul.
- `alat/bangun-demo.mjs` — perakit PDF (Paged.js + Chromium). Jalankan dari folder yang punya `node_modules` berisi `playwright`, `pagedjs`, `sharp`:
  `node bangun-demo.mjs` (lengkap) atau `node bangun-demo.mjs --bab 08 --png 4` (pratinjau satu bab).
  Konstanta `ROOT`/`ROOT_PANDUAN` di awal skrip menunjuk folder ini dan folder panduan.
