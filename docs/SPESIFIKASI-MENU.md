# Spesifikasi Menu, Proses, Input & Output — SIMRS v2

Disusun ulang mengikuti regulasi & praktik terbaru (per November 2026), **bukan**
alur SIMRS lama. Semua unsur khusus pemerintah daerah (SIMKEUDA/BLUD, SIBAJA/PBJ
pemerintah, golongan PNS/eselon, kop Pemda) **dihapus** — sistem ini netral untuk
RS swasta, BUMN, TNI/Polri, maupun pemerintah.

## 0. Dasar regulasi & referensi

| Kode | Regulasi / referensi | Pengaruh ke sistem |
|---|---|---|
| R1 | **UU 17/2023** Kesehatan & **PP 28/2024** | Hak pasien (persetujuan, kerahasiaan), RME wajib, integrasi SIKN |
| R2 | **Permenkes 6/2026** tentang Rumah Sakit (berlaku 12 Jun 2026) — mencabut Permenkes 82/2013 (SIMRS), 1171/2011 (SIRS), 4/2018 (kewajiban RS & pasien), 85/2015 (pola tarif) | Ps. 67–68: indikator mutu, insiden keselamatan pasien, manajemen risiko · Ps. 71–72: tarif berbasis *unit cost* & pola tarif nasional · Ps. 73: laporan keuangan **diaudit** wajib dikirim ke Kemenkes tiap tahun · Ps. 74: semua kegiatan RS dicatat & dilaporkan lewat sistem yang terintegrasi SIKN · Ps. 12/83: klasifikasi **berbasis kompetensi** (Dasar/Madya/Utama/Paripurna), transisi s.d. 12 Jun 2028 |
| R3 | **Permenkes 24/2022** Rekam Medis | RME, integrasi **SATUSEHAT**, retensi, kerahasiaan, audit trail |
| R4 | **Permenkes 16/2024** Sistem Rujukan | Rujukan berbasis kompetensi lewat **SATUSEHAT Rujukan** (bertahap 2026) |
| R5 | **Perpres 59/2024** — KRIS | 12 kriteria ruang rawat inap, kelas standar |
| R6 | **KMK HK.01.07/MENKES/1596/2024** STARKES (akreditasi) | Sasaran keselamatan pasien, MRMIK, PPI, PMKP |
| R7 | **Indikator Mutu Nasional (INM)** RS — 13 indikator | Modul Mutu |
| R8 | **Permenkes 72/2016** Pelayanan Kefarmasian RS | Telaah resep, rekonsiliasi obat, formularium |
| R9 | **BPJS Kesehatan**: VClaim 2.0, Antrean RS/Mobile JKN (TaskID 1–7, 99), Aplicares, Apotek Online, validasi biometrik **FRISTA**/sidik jari untuk SEP | Modul Bridging BPJS |
| R10 | **INA-CBG (PMK 3/2023)** → transisi **iDRG** (uji coba KMK HK.01.07/Menkes/177/2026) | Koding detail ICD-10/ICD-9-CM + severity; E-Klaim |
| R11 | **SAK EP** (IAI, berlaku 1 Jan 2025, menggantikan SAK ETAP) | Modul Akuntansi |
| R12 | **PP 58/2023 & PMK 168/2023** PPh 21 tarif efektif (TER) | Payroll |
| R13 | **UU 27/2022** Pelindungan Data Pribadi | Persetujuan pemrosesan data, akses berbasis peran, log akses |
| R14 | SIRS Online revisi 6.3 (2025) | Laporan RL |

> Nomor & tanggal regulasi di atas diverifikasi dari JDIH Kemenkes (R2) dan
> sumber sekunder (lainnya). Komite RS tetap wajib memverifikasi aturan turunan terbaru.

## 1. Alur pasien terbaru (end-to-end)

```
PRA-KUNJUNGAN  Mobile JKN / web booking (kuota per jadwal dokter, jadwal disinkron ke BPJS)
      │        pengingat H-1 (WA/email)
KEDATANGAN     Anjungan: scan QR kode booking → check-in (WS RS) → TaskID 1/3
      │        Pasien baru → admisi; pasien lama ber-booking → langsung antrean poli
VERIFIKASI     NIK & IHS SATUSEHAT · JKN: cek peserta → validasi biometrik (FRISTA/sidik jari)
      │        → rujukan (FKTP/RS/SATUSEHAT Rujukan) atau surat kontrol → SEP 2.0
PERSETUJUAN    General consent digital (hak & kewajiban, privasi data — UU PDP) sekali per episode
PELAYANAN      Triase (IGD) → asesmen awal → CPPT terintegrasi + verifikasi DPJP
      │        → informed consent sebelum tindakan berisiko → order penunjang (hasil kritis ≤ 30 mnt)
      │        → e-resep + telaah farmasi (formularium) → clinical pathway
RAWAT INAP     SPRI (elektif) → penempatan bed KRIS → sinkron Aplicares & SIRANAP
      │        → visite DPJP, risiko jatuh, gizi, PPI → (kamar operasi: jadwal, checklist WHO)
PULANG         Resume medis → rencana kontrol (surat kontrol VClaim) / PRB / rujuk balik
      │        → update tanggal pulang SEP → e-resep pulang → edukasi
BILLING/KLAIM  Tagihan otomatis → kasir (umum) / koding → E-Klaim (INA-CBG/iDRG) → kirim klaim
      │        → verifikasi BPJS (layak/pending/dispute) → pembayaran → piutang & jurnal
PASCA          Kirim bundle ke SATUSEHAT · laporan RL · survei kepuasan · penanganan komplain
```

## 2. Tingkatan pengguna & akses

| Level | Peran | Wewenang utama |
|---|---|---|
| 100 | **Super Admin** (pemilik sistem) | Konsol Sistem: nama/ikon/favicon aplikasi, warna & logo, **kredensial integrasi** (BPJS, SATUSEHAT, E-Klaim, SIRANAP, SMTP, WA), menu (ubah nama/urutan/ikon/sembunyikan, tautan kustom), kebijakan keamanan, mode pemeliharaan, log integrasi |
| 80 | Admin RS | Master data, pengguna & peran di bawahnya, identitas & kop dokumen RS, formulir asesmen |
| 60 | Kepala Instalasi / Ruangan / Manajemen | Pemantauan unit, verifikasi, persetujuan berjenjang (cuti, PR, jurnal), laporan |
| 40 | Staf (dokter, perawat, apoteker, kasir, dll.) | Sesuai peran fungsional |
| 20 | Terbatas | Baca-saja tertentu (auditor, magang) |

Aturan: tidak bisa mengelola level setara/lebih tinggi; tidak bisa memberi izin yang tidak dimiliki;
menu = izin efektif ∩ menu peran − menu disembunyikan per pengguna; izin efektif = izin peran +
izin tambahan − izin dicabut per pengguna.

---

## 3. Menu & submenu

Format: **Submenu** — *Data* · *Proses* · *Input* → *Output*

### 3.1 Dashboard
- **Dashboard Eksekutif** — *Data* kunjungan, bed, pendapatan, klaim, mutu · *Proses* agregasi harian · *Input* filter periode/unit → *Output* kartu KPI, tren 14 hari, BOR/ALOS, top diagnosa, status klaim, INM bulan berjalan.
- **Dashboard Unit** — worklist & capaian per unit sesuai pengguna.

### 3.2 Pendaftaran
- **Antrean** — *Data* `antrean` · *Proses* panggil/ulang/lewati/selesai, TaskID · *Input* loket, jenis → *Output* layar TV + suara, TaskID ke BPJS.
- **Check-in Mobile JKN** — *Data* booking JKN · *Proses* scan QR / kode booking, cocokkan pasien, buat kunjungan · *Input* kode booking → *Output* kunjungan + antrean poli + TaskID.
- **Pendaftaran Kunjungan** (RJ/IGD) — *Data* `kunjungan` · *Proses* cari/buat pasien, cek JKN, rujukan/surat kontrol, SEP, general consent · *Input* pasien, poli/dokter, penjamin, cara masuk → *Output* no. registrasi, SEP, bukti daftar, label, gelang.
- **Data Pasien (MPI)** — *Data* `pasien`, `pasien_kontak`, foto & scan identitas · *Proses* deduplikasi NIK, sinkron IHS SATUSEHAT, gabung data ganda · *Input* identitas, alamat, penanggung → *Output* No. RM, kartu pasien ber-QR.
- **Jadwal Dokter** — *Proses* kuota JKN, sinkron `updatejadwaldokter` ke BPJS · *Output* jadwal untuk anjungan & Mobile JKN.

### 3.3 Pelayanan
- **Rawat Jalan / Gawat Darurat** — worklist, triase, RME (TTV+NEWS2, asesmen, CPPT, diagnosis, tindakan, order, resep, consent, surat) → resume & tagihan.
- **Rawat Inap** — bed board KRIS, admisi/SPRI, pindah bed, visite, pulang → biaya kamar, sinkron Aplicares/SIRANAP.
- **Kamar Operasi** — *Data* jadwal operasi, tim, checklist, laporan operasi & anestesi · *Proses* penjadwalan (terekspos ke Mobile JKN), *WHO Surgical Safety Checklist* (sign-in, time-out, sign-out), penundaan (INM 6) · *Output* laporan operasi, tindakan & BHP ke tagihan.
- **Persetujuan (Consent)** — general consent & informed consent ber-tanda tangan digital (pasien/wali, saksi, dokter) · pasien belum dewasa (default < 18 th, dapat diatur 18–21 di Aturan Layanan; kecuali sudah/pernah menikah) wajib ditandatangani orang tua/wali — Permenkes 290/2008 Ps. 1 ("bukan anak"), UU 35/2014 Ps. 1, KUHPerdata Ps. 330 · *Output* PDF berkode QR verifikasi.
- **Gizi** — skrining (MST dewasa · NRS-2002 dewasa rawat inap · STRONGkids anak) → asesmen gizi ADIME (diagnosis gizi terstandar IDNT domain NI/NC/NB, format PES) → order diet (jenis, bentuk, frekuensi; peringatan alergi) → produksi & distribusi per ruangan → etiket makanan → sisa makanan (Comstock 6 poin, total/per komponen) · *Output* rekap porsi, etiket, laporan sisa makanan (SPM ≤ 20 %).

### 3.4 Penunjang
- **Laboratorium / Radiologi** — order → terima (tagihan) → sampel → hasil (flag & nilai kritis) → validasi; lampiran PDF/gambar/DICOM dilihat langsung di web (zoom, putar, window/level).
- **Farmasi** — e-resep → telaah → siapkan → serahkan (FEFO) · rekonsiliasi obat · antrean farmasi (TaskID 6–7) · penjualan bebas.
- **Stok Obat & BMHP** — penerimaan, mutasi antar depo, opname, rusak/kedaluwarsa, kartu stok, ABC-VEN.

### 3.5 Rekam Medis & Klaim
- **Koding & Kelengkapan RM** — *Proses* verifikasi kelengkapan (resume, CPPT terverifikasi, consent, hasil), koding ICD-10/ICD-9-CM sesuai kaidah iDRG (diagnosis utama, sekunder, komorbid, severity) · *Output* status lengkap/tidak, daftar kekurangan.
- **Klaim JKN** — *Proses* berkas klaim → E-Klaim (new claim, set data, grouping INA-CBG/iDRG, final, kirim online) → LPK (VClaim) → status verifikasi BPJS (layak/pending/dispute/tidak layak) → pembayaran → jurnal piutang · *Output* rekap klaim, selisih tarif RS vs tarif klaim.
- **Surat Keterangan** — sakit, sehat, lahir, kematian, visum, bebas narkoba, rujukan, kontrol.
- **Pelaporan RL (SIRS 6.3)** — RL 1–5 per periode → ekspor.
- **SATUSEHAT** — status kirim per kunjungan & resource, antrean kirim ulang, mapping kode (LOINC, KFA, SNOMED), sinkron IHS pasien & nakes.

### 3.6 Bridging BPJS (menu khusus)
- **Kepesertaan** — cek NIK / No. kartu · status, kelas, faskes, PRB, histori pelayanan.
- **SEP** — buat (2.0), ubah, hapus, cari, update tanggal pulang, SEP internal, suplesi Jasa Raharja & data induk kecelakaan, pengajuan & approval penjaminan (backdate/fingerprint), status validasi sidik jari.
- **Rujukan** — cari rujukan masuk (FKTP/RS, multi), rujukan keluar (buat/ubah/hapus/daftar), rujukan khusus, spesialistik & sarana tujuan.
- **Rencana Kontrol & SPRI** — buat/ubah/hapus surat kontrol & SPRI, daftar per tanggal/kartu, jadwal dokter & poli tujuan.
- **PRB** — buat/ubah/hapus SRB, obat PRB, rekap potensi.
- **LPK** — lembar pengajuan klaim (diagnosis, prosedur, DPJP) per SEP.
- **Monitoring** — kunjungan, klaim (status), histori pelayanan peserta, klaim Jasa Raharja.
- **Referensi & Mapping** — poli, dokter DPJP, faskes, diagnosa, prosedur, kelas, ruang rawat; mapping ke unit & dokter lokal.
- **Antrean Online** — dashboard waktu tunggu (per tanggal/bulan), daftar booking, kirim/kirim-ulang TaskID, log.
- **Aplicares** — ketersediaan kamar per kelas (otomatis saat bed berubah + manual).

### 3.7 Keuangan & Akuntansi (SAK EP)
- **Kasir** — tagihan, pembayaran multi-metode, rekap shift.
- **Piutang** — pasien, asuransi/perusahaan, **piutang klaim BPJS** (umur piutang, cadangan kerugian kredit).
- **Hutang** — faktur pemasok (dari penerimaan barang), jatuh tempo, pembayaran, umur hutang.
- **Kas & Bank** — kas masuk/keluar, transfer, rekonsiliasi bank.
- **Jurnal** — jurnal umum (manual + persetujuan), **jurnal otomatis** (pendapatan saat tagihan final, kas saat bayar, persediaan & hutang saat penerimaan, HPP saat obat diserahkan, penyusutan bulanan, penyesuaian klaim BPJS).
- **Aset Tetap** — register aset, penyusutan (garis lurus/saldo menurun), mutasi & penghapusan.
- **Tutup Buku** — bulanan & tahunan (jurnal penutup, kunci periode).
- **Laporan Keuangan** — laporan posisi keuangan, laba rugi & penghasilan komprehensif lain, perubahan ekuitas, arus kas, buku besar, neraca saldo, CALK; **paket laporan tahunan ke Kemenkes (Ps. 73 Permenkes 6/2026)**.
- **Unit Cost & Tarif** — perhitungan biaya satuan per layanan (Ps. 72) sebagai dasar usulan tarif.
- **Master Akuntansi** — bagan akun (COA) standar RS, pusat biaya, rekening bank, pemetaan akun otomatis, periode.

### 3.8 Logistik & Pengadaan (umum)
- **Perencanaan Kebutuhan** — metode konsumsi/epidemiologi, ABC-VEN, stok minimum.
- **Permintaan Pembelian (PR)** — pengajuan unit → persetujuan berjenjang (atasan) → PO.
- **Purchase Order (PO)** — pemasok, harga, termin → cetak PO.
- **Penerimaan Barang** — cek PO, batch & kedaluwarsa → stok + hutang.
- **Retur Pemasok**.
- **Gudang Umum (non-medis)** — stok ATK, linen, rumah tangga.
- **permintaan barang unit** — unit → gudang/depo → persetujuan → distribusi.
- **Aset & Pemeliharaan Alat** — inventaris alat, jadwal pemeliharaan & **kalibrasi** alat kesehatan, riwayat perbaikan.
- **Master Pemasok**.

### 3.9 SDM (non-PNS)
- **Data Pegawai** — biodata, kepegawaian (status: tetap/kontrak/mitra), unit, jabatan, dokumen.
- **Kredensial & Kewenangan Klinis** — STR/SIP (pengingat kedaluwarsa), surat penugasan klinis (komite medik/keperawatan).
- **Jadwal Dinas** — pola shift per unit, tukar dinas.
- **Presensi** — rekap hadir/terlambat/alpa (impor mesin/manual).
- **Cuti & Izin** — pengajuan → persetujuan atasan → saldo cuti.
- **Lembur**.
- **Penggajian** — komponen tetap/tidak tetap, **PPh 21 TER** (PMK 168/2023, rekalkulasi Desember), iuran **BPJS Kesehatan & Ketenagakerjaan** (JHT, JP, JKK, JKM) → slip gaji (email), jurnal beban gaji.
- **Jasa Pelayanan** — distribusi jasa medis dari komponen jasa pelayanan tindakan.
- **Diklat & Penilaian Kinerja**.

### 3.10 Mutu & Keselamatan Pasien
- **Indikator Mutu Nasional (13 INM)** — input numerator/denominator per bulan per unit, sebagian otomatis dari data (waktu tunggu RJ, hasil kritis lab, formularium, visite, penundaan operasi) → capaian vs standar, grafik.
- **Indikator Mutu RS & Unit** — indikator tambahan yang ditetapkan RS.
- **Insiden Keselamatan Pasien** — laporan KTD/KNC/KTC/KPC/sentinel (anonim boleh), grading risiko, investigasi sederhana / RCA, tindak lanjut.
- **Manajemen Risiko** — register risiko, skor (dampak × kemungkinan), mitigasi.
- **PPI** — surveilans HAIs (ISK, IDO, VAP, phlebitis/IADP), kepatuhan kebersihan tangan & APD, audit bundles.
- **Survei Kepuasan & Komplain** — kuesioner (anjungan/QR), komplain & waktu tanggap.

### 3.11 Laporan
Kunjungan, morbiditas (RL 4), kematian, indikator RI, pendapatan, obat, pasien baru, waktu tunggu, klaim, mutu — semua ekspor **Excel (.xlsx)** & cetak.

### 3.12 Pengaturan RS (Admin RS)
Master data (unit, nakes, jadwal, kamar & bed, kelas/KRIS, layanan & tarif, lab, obat, referensi, **kompetensi layanan RS**), formulir asesmen, pengguna & peran, identitas & kop dokumen, aturan layanan (No. RM, biaya admin, depo default).

### 3.13 Konsol Super Admin
- **Aplikasi** — nama aplikasi, judul tab, favicon, ikon PWA, footer, pengumuman, mode pemeliharaan.
- **Tampilan** — logo terang/gelap, warna utama & aksen, font, sudut, gaya sidebar, tema default, gambar login.
- **Integrasi & Kredensial** — BPJS VClaim/Antrean/Aplicares/Apotek, SATUSEHAT, E-Klaim, SIRANAP, SMTP, WhatsApp; mode DEV/PROD; tersimpan terenkripsi; tombol **Uji koneksi**.
- **Menu** — ubah label, ikon, urutan, aktif; tautan kustom (internal/eksternal).
- **Keamanan** — panjang password minimal, logout otomatis saat idle, batas gagal login.
- **Log Integrasi & Info Sistem** — semua panggilan BPJS/SATUSEHAT/dst. dengan status & durasi.

---

## 4. Teknologi pendukung (gratis, open-source)

| Kebutuhan | Teknologi | Lisensi |
|---|---|---|
| Lihat PDF di dalam web (zoom, putar, cari, cetak) | pdf.js (`pdfjs-dist`) | Apache-2.0 |
| Gambar: zoom, geser, putar, balik, kontras | `react-zoom-pan-pinch` + CSS filter | MIT |
| DICOM dasar (window/level) | `dicom-parser` + kanvas | MIT |
| Tanda tangan digital | `signature_pad` | MIT |
| Kamera (foto pasien, scan dokumen) | MediaDevices API + `browser-image-compression` | MIT |
| Pindai QR/barcode via kamera | `@zxing/browser` | MIT |
| QR code dokumen & kartu | `qrcode` | MIT |
| Ekspor Excel | `exceljs` | MIT |
| Editor teks kaya | Tiptap (`@tiptap/react`) | MIT |
| Suara panggilan antrean | Web Speech API (bawaan browser) | — |
| Realtime | Socket.IO | MIT |
| Ikon | lucide | ISC |
