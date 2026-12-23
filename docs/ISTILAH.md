# Penamaan & Istilah Baku

SIMRS v2 memakai istilah yang **lazim di dunia kedokteran & perumahsakitan Indonesia**
(KBBI, Permenkes, standar akreditasi, SAK), bukan istilah lokal/daerah dari versi lama.
Pedoman ini dipakai untuk menu, judul halaman, label formulir, pesan, dan dokumen cetak.

## Istilah yang diganti

| Sebelumnya (v1 / tidak baku) | Sekarang | Dasar |
|---|---|---|
| Amprahan, verif amprahan | **Permintaan Barang Unit** (URL `/logistik/permintaan-unit`, nomor `PBU-…`) | Istilah logistik RS umum; "amprahan" adalah istilah lokal |
| SitanganPaten, Verif CPPT PJRM | **Verifikasi CPPT** (tanda tangan DPJP, konfirmasi instruksi lisan/TBaK) | SKP 2 STARKES (komunikasi efektif) |
| SIPOP (cetak etiket/resep) | **Etiket Obat**, **Cetak Resep** | Standar pelayanan kefarmasian (Permenkes 72/2016) |
| Hemodialisa | **Hemodialisis** | KBBI & regulasi pelayanan dialisis |
| Hutang | **Utang** (Utang Usaha, Utang PPh 21, …) | SAK EP / PSAK |
| Kwitansi | **Kuitansi** | KBBI |
| Antrian | **Antrean** | KBBI (konsisten dengan "Antrean Online" BPJS) |
| Diagnosa (label & pesan) | **Diagnosis** | Istilah medis baku (ICD-10) |
| BHP | **BMHP** (Bahan Medis Habis Pakai) | Permenkes 72/2016 |
| Komplain | **Pengaduan** (menu "Survei Kepuasan & Pengaduan") | UU 17/2023 & Permenkes kewajiban RS |
| Konsul | **Konsultasi** (antar dokter / antar-poli) | Bahasa baku |
| Persetujuan (Consent) | **Persetujuan Umum & Tindakan** (general consent & persetujuan tindakan kedokteran) | Permenkes 290/2008 |
| Kasir & Billing | **Kasir & Tagihan** | Bahasa baku |
| Purchase Order | **Pesanan Pembelian (PO)** | Bahasa baku, singkatan umum dipertahankan |
| Audit Log | **Jejak Audit** | Permenkes 24/2022 |
| PPI, Insiden (IKP), PRB, LPK | **Pengendalian Infeksi (PPI)**, **Insiden Keselamatan Pasien**, **Program Rujuk Balik**, **Lembar Pengajuan Klaim** | Nama lengkap agar mudah dipahami pengguna baru |
| Gizi, Inventaris Alat, Aturan CDSS Obat | **Pelayanan Gizi**, **Inventaris & Kalibrasi Alat**, **Aturan Keamanan Obat (CDSS)** | Lebih deskriptif |

Pencarian menu (Ctrl+K) tetap mengenali kata lama seperti "amprahan", "hutang", "komplain",
"hemodialisa" sebagai kata kunci, sehingga pengguna lama tidak tersesat.

## Istilah yang sengaja TIDAK diubah

| Istilah | Alasan |
|---|---|
| "Diagnosa Awal", "Konsul dokter" pada SEP | Mengikuti format resmi dokumen/isian BPJS VClaim |
| "Kecepatan waktu tanggap komplain" | Nama resmi Indikator Mutu Nasional |
| Komite Medik, Stock Opname, TTV, Askep, SEP, SPRI, DPJP | Istilah resmi/umum di RS |

## Catatan teknis

- Perubahan nama tabel (`logistik_amprahan` → `logistik_permintaan_unit`) dan data bawaan
  (unit/layanan HD, bagan akun "Hutang …") dilakukan oleh migrasi
  `170_penamaan_umum.sql` — aman untuk database baru maupun yang sudah berjalan, dan nama yang
  sudah disesuaikan RS tidak ditimpa.
- **Audit log tidak diubah** (berantai hash): entri lama tetap mencatat nama entitas lama.
- Nama teknis internal (nama tabel `hutang`, `diagnosa`; URL API `/hemodialisa`, `/akuntansi/hutang`)
  dipertahankan agar integrasi & data tidak rusak — yang dilihat pengguna sudah memakai istilah baku.
- Alamat lama `/logistik/amprahan` dialihkan otomatis ke `/logistik/permintaan-unit`.
