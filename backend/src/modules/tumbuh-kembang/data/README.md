# Tabel LMS WHO (who-lms.json)

`who-lms.json` dibuat oleh `konversi-lms.mjs` dari tabel teks resmi WHO (tanpa perubahan nilai):

- WHO Child Growth Standards 2006 (0–60 bulan) — paket R `anthro` (WorldHealthOrganization), commit `b776d8a12b1c97369c748b561159fd2ec4f4db58`:
  https://github.com/WorldHealthOrganization/anthro/tree/b776d8a12b1c97369c748b561159fd2ec4f4db58/data-raw/growthstandards
  (`weianthro.txt`, `lenanthro.txt`, `wflanthro.txt`, `wfhanthro.txt`, `bmianthro.txt`, `hcanthro.txt`, `acanthro.txt`)
- WHO Growth Reference 2007 (5–19 tahun) — paket R `anthroplus` (WorldHealthOrganization), commit `7cfcdb39026e9a55de55732bc3cf14c82261bcf7`:
  https://github.com/WorldHealthOrganization/anthroplus/tree/7cfcdb39026e9a55de55732bc3cf14c82261bcf7/data-raw/growthstandards
  (`wfawho2007.txt`, `hfawho2007.txt`, `bfawho2007.txt`)

Metode perhitungan z-skor mengikuti kode R resmi kedua paket tersebut (lihat `../zscore.js`), divalidasi terhadap
nilai uji paket dan 933 baris `survey_who2007_z.csv` (anthroplus) — semua z TB/U, BB/U, IMT/U cocok persis.
