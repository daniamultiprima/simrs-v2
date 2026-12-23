# Naskah Demo SIMRS DMP — Rumah Sakit Ibu & Anak

Hasil jadi: `Naskah-Demo-RSIA-SIMRS-DMP.pdf` (A4, daftar isi bisa diklik).

- `bab/NN-*.html` — isi per bab (pola sama dengan `../demo/`). Setiap `<h1>`/`<h2>` wajib ber-id unik.
- `img/` — tangkapan layar asli dari https://demo-simrs.dania.id (diambil setelah `siapkan-demo-rsia.sh`, 26-11-2026).
- `gaya.css` (salinan `../demo/gaya.css` + kelas `.kalimat`, `.bukti`, `table.rapat`, `figure.hp`), `meta.json`.
- `alat/bangun-demo-rsia.mjs` — perakit PDF (Paged.js + Chromium). Salin ke folder yang punya `node_modules`
  berisi `playwright`, `pagedjs`, `sharp`, lalu: `node bangun-demo-rsia.mjs` (lengkap) atau
  `node bangun-demo-rsia.mjs --bab 04 --png 4` (pratinjau satu bab). Konstanta `ROOT` menunjuk folder ini.
