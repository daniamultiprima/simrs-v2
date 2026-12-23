# Penilaian Perangkat Lunak sebagai Alat Kesehatan (SaMD) — SIMRS v2

Dokumen ini menjawab N2-22 (ANALISIS-GAP-2026-NOV): pernyataan **tujuan penggunaan (intended use)**,
**batasan**, dan **pengendalian** untuk fitur SIMRS v2 yang menghasilkan saran/peringatan klinis otomatis,
sebagai bahan penilaian RS dan pengembang terhadap **KMK HK.01.07/MENKES/951/2026** tentang Pedoman Izin Edar
Alat Kesehatan Berbasis Perangkat Lunak (ditetapkan 7 September 2026; mencakup *Software as a Medical
Device*, *Software in a Medical Device* & alat kesehatan berbasis kecerdasan buatan).

> Status sumber: ringkasan KMK 951/2026 diperoleh dari sumber sekunder (veritask.ai, 11-9-2026). Naskah
> resmi wajib dibaca Unit Hukum/Komite Medik RS sebelum penilaian final. Dokumen ini **bukan** pendapat
> hukum dan **bukan** klaim bahwa SIMRS v2 memiliki atau tidak memerlukan izin edar.

## 1. Pokok KMK 951/2026 yang relevan (sumber sekunder)

- Perangkat lunak dikategorikan alat kesehatan bila memiliki **tujuan medis independen** (diagnosis,
  skrining, pemantauan, penentuan keputusan klinis) dan kerjanya tidak melalui proses farmakologis.
- AI untuk diagnosis/skrining/keputusan klinis digolongkan **risiko sedang–tinggi**.
- Kewajiban produsen: tujuan penggunaan, kinerja, batasan, kebutuhan input data & integrasi; **validasi
  klinis** (termasuk lokal untuk produk yang dilatih ulang dengan data Indonesia); pengendalian perubahan
  model; pengawasan pascapemasaran (keluhan, KTD, FSCA, validasi kinerja); keamanan siber sepanjang
  siklus hidup; mitigasi bias data; privasi data; output dapat diintegrasikan ke SIKN/SATUSEHAT.

## 2. Inventaris fitur pendukung keputusan di SIMRS v2

| Fitur | Lokasi kode | Jenis logika | Klasifikasi awal (usulan) |
|---|---|---|---|
| CDSS keamanan obat (alergi, interaksi, duplikasi, dosis maksimum) | `backend/src/modules/cdss/cdss.service.js`, UI `features/cdss/*` | Berbasis aturan (tabel `cdss_interaksi`, `cdss_dosis`) yang **dikurasi RS** (apoteker & KFT) | Alat bantu pemeriksaan; **bukan** penentu terapi. Dinilai Komite Medik/KFT apakah termasuk SaMD risiko rendah |
| Skor peringatan dini NEWS2 (EWS) | `backend/src/modules/rme/ews.js`, `rme/ttv.js`, UI `News2Badge`, tab TTV | Rumus deterministik RCP 2017 dari tanda vital | Kalkulator skor tervalidasi luas; keputusan respons tetap klinisi |
| Pemicu RRT / peringatan respons segera | `backend/src/modules/rrt/rrt.service.js`, UI `features/rrt/*` | Ambang NEWS2 (≥ 7 aktivasi otomatis RRT; 5–6 atau satu parameter 3 → peringatan) | Alat bantu alur kerja eskalasi |
| Saran koding ICD-10/ICD-9-CM (+ICD-IM iDRG) berbasis AI | `backend/src/modules/ai/koding.js`, UI panel di editor koding klaim (`features/ai/*`) | Model bahasa (LLM) → saran kode + alasan + keyakinan; **setiap kode divalidasi ke master ICD lokal** (kode karangan/kategori ditolak) | Kemungkinan SaMD/AI risiko sedang (berdampak klaim & data klinis). Gerbang: DPIA disetujui DPO, bawaan hanya penyedia on-premise, pseudonimisasi, audit panggilan; koder menerima/menolak per kode, tidak ada tulis otomatis ke klaim |
| AI scribe (transkrip → draf SOAP CPPT) & draf ringkasan pulang | `backend/src/modules/ai/scribe.js`, UI tombol di tab CPPT & form Resume Medis | STT + LLM menghasilkan **draf** | Alat bantu dokumentasi; draf wajib ditinjau & disunting DPJP sebelum disimpan; persetujuan perekaman pasien; audio dihapus setelah transkripsi |

Fitur lain (indikator mutu, OPPE, rekap dosis radiasi, antibiogram, laporan PPRA) adalah **pelaporan
retrospektif** untuk manajemen mutu, bukan untuk keputusan klinis pasien individual.

## 3. Pernyataan tujuan penggunaan & batasan

### 3.1 CDSS keamanan obat
- **Tujuan:** memeriksa resep elektronik terhadap riwayat alergi tercatat, pasangan interaksi, duplikasi zat/kelas
  terapi, dan dosis maksimum per kali/per hari (anak: mg/kg/hari bila berat badan tercatat), lalu menampilkan
  peringatan berjenjang (INFO < PERINGATAN < MAYOR < KONTRAINDIKASI) kepada dokter & apoteker.
- **Pengguna:** dokter penulis resep, apoteker/TTK saat telaah resep.
- **Populasi:** semua pasien dengan resep elektronik.
- **Input:** daftar obat (master barang: zat aktif, kekuatan, kelas terapi), signa, alergi terstruktur pasien,
  berat badan terakhir, obat aktif 7 hari.
- **Batasan:** hanya sebaik basis aturan yang dikurasi RS (tidak ada basis pengetahuan pihak ketiga);
  tidak menilai fungsi ginjal/hati, interaksi obat–penyakit, kehamilan/laktasi kecuali tercatat sebagai aturan;
  alergi teks bebas lama mungkin tidak terbaca; parsing signa tidak bergaya baku dapat gagal (tidak ada peringatan
  dosis ≠ dosis aman). Hanya KONTRAINDIKASI yang menahan resep dan **dapat dilanjutkan dengan alasan override**
  yang tercatat (`cdss_override`).
- **Bukan pengganti** telaah farmasi (Permenkes 72/2016) maupun penilaian dokter.

### 3.2 Skor NEWS2 (EWS)
- **Tujuan:** menghitung skor NEWS2 dari tanda vital dewasa secara otomatis & konsisten untuk membantu deteksi dini
  perburukan klinis.
- **Pengguna:** perawat, dokter ruangan, tim RRT.
- **Populasi yang sesuai:** pasien **dewasa** (≥ 16 tahun) non-obstetri. **Tidak tervalidasi** untuk anak (pakai
  PEWS), ibu hamil/nifas (pakai MEOWS), dan pasien PPOK dengan target SpO₂ 88–92 % (skala SpO₂-2 belum dipakai —
  v2 memakai skala 1).
- **Input:** respirasi, SpO₂, oksigen tambahan, sistolik, nadi, kesadaran (ACVPU), suhu. Parameter kosong =
  skor tidak lengkap.
- **Batasan:** salah input/alat ukur → skor salah; skor tidak menggantikan *clinical concern* perawat/dokter.

### 3.3 Pemicu RRT
- **Tujuan:** mempercepat eskalasi — NEWS2 ≥ 7 mengaktifkan RRT otomatis + alarm realtime; 5–6 atau satu parameter
  bernilai 3 memberi peringatan ke ruangan & DPJP.
- **Batasan:** pasien di ICU/HCU/NICU/PICU/ICCU/OK/IGD tidak memicu otomatis; Code Blue selalu manual; kegagalan
  jaringan/notifikasi dapat menunda alarm — **prosedur manual (telepon/kode panggilan RS) tetap berlaku**.

## 4. Penanda di antarmuka

Setiap fitur di atas menampilkan penanda yang sama:

> **"Alat bantu keputusan, bukan pengganti penilaian klinis."**

Komponen: `frontend/src/components/samd/penanda-alat-bantu.tsx` (`PenandaAlatBantu`, `TEKS_SAMD`). Dipasang di:
daftar peringatan CDSS (`features/cdss/cdss-alerts.tsx`), halaman aturan CDSS (`features/cdss/cdss-page.tsx`),
form input TTV/NEWS2 (`features/rme/workspace/ttv-tab.tsx`), badge NEWS2 (tooltip, `features/rme/components.tsx`),
halaman RRT (`features/rrt/rrt-page.tsx`). Fitur pendukung keputusan baru **wajib** memakai komponen yang sama.

## 5. Pengendalian yang sudah ada di v2

| Aspek KMK 951/2026 | Pengendalian v2 |
|---|---|
| Pengawasan manusia | Tidak ada keputusan otomatis yang mengubah terapi; override CDSS beralasan & tercatat; RRT dapat dibatalkan/ditutup dengan luaran |
| Jejak & akuntabilitas | Jejak audit berantai hash (`core/audit.js`), log override CDSS, log aktivasi RRT |
| Pengendalian perubahan | Aturan CDSS = data master yang diubah lewat izin `cdss.kelola` & teraudit; rumus NEWS2/ambang RRT di kode dengan uji otomatis (`tests/news2.test.js`, `tests/klinis-kritis.test.js`) |
| Keamanan siber | Autentikasi + 2FA, izin per endpoint, enkripsi kredensial, rate limit (docs/KEAMANAN.md) |
| Privasi | Payload realtime RRT tanpa nama/No. RM; minimisasi data (core/mask.js) |
| Interoperabilitas | Observasi TTV/skor dapat dikirim ke SATUSEHAT (modul satusehat) |

## 6. Celah & tindak lanjut yang direkomendasikan

1. **Penetapan status regulasi** oleh RS bersama pengembang setelah membaca naskah resmi KMK 951/2026: apakah
   CDSS berbasis aturan internal & kalkulator NEWS2 termasuk SaMD yang memerlukan izin edar, atau fitur sistem
   informasi tanpa tujuan medis independen.
2. **Validasi lokal**: audit retrospektif sensitivitas/spesifisitas peringatan CDSS (sampel resep + telaah
   apoteker) dan kinerja NEWS2→RRT (kejadian perburukan/henti jantung tak terduga vs skor sebelumnya) — dapat
   memakai modul Audit Klinis (`/mutu/audit-klinis`).
3. **Pemantauan pascapemakaian**: laporkan malfungsi perangkat lunak yang berkontribusi pada insiden melalui
   modul IKP (`/mutu/insiden`) dan, bila tergolong alkes, vigilans alkes (`/alat/vigilans`).
4. **Skala SpO₂-2 & EWS anak/obstetri** belum ada — jangan gunakan NEWS2 untuk populasi tersebut.
5. **Saran koding AI & scribe (N3-01, N3-02 — sudah dibangun, NONAKTIF bawaan)**: sebelum diaktifkan di produksi wajib
   DPIA disetujui DPO (gerbang di kode), evaluasi akurasi pada dataset lokal (menu Layanan AI → Evaluasi: % diterima,
   kode tidak valid, kalibrasi keyakinan, kesesuaian dengan koding final), pengukuran bias, pengendalian versi model,
   dan penanda "Saran AI — verifikasi sebelum digunakan"; keputusan koding & isi RME tetap pada koder/DPJP.
