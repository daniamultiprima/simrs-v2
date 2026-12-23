# SIMRS v2

Sistem Informasi Manajemen Rumah Sakit — versi baru, ditulis ulang total.

| | v1 (lama) | v2 (baru) |
|---|---|---|
| Frontend | React 17 (CRA) + Bootstrap/MUI + **PHP** untuk cetak, laporan, layar antrean | **Next.js 16 + Tailwind CSS 4** — semua cetak/laporan/layar antrean pindah ke sini, **PHP dihapus** |
| Backend | Express, 1 file route 64.000 baris, ~1.300 endpoint copy-paste | **Express 5**, modular per domain, pabrik CRUD untuk master data |
| Database | 287 tabel, semua kolom `TEXT`, tanpa relasi | Skema ternormalisasi, tipe data tepat, foreign key, satu tabel `kunjungan` |
| Tampilan | Tetap (nama RS di-hardcode) | **Dinamis per RS**: logo, warna, font, kop dokumen, formulir asesmen |

Dokumentasi lanjutan:
- [docs/ALUR-PASIEN.md](docs/ALUR-PASIEN.md) — alur pelayanan & dasar regulasi (PMK 24/2022, SATUSEHAT, BPJS, KRIS)
- [docs/ARSITEKTUR.md](docs/ARSITEKTUR.md) — struktur folder, konvensi API, keamanan, kinerja, branding
- [docs/FORM-DINAMIS.md](docs/FORM-DINAMIS.md) — cara membuat/mengubah formulir asesmen
- [docs/FORMAT-DOKUMEN.md](docs/FORMAT-DOKUMEN.md) — **format setiap dokumen cetak & ekspor per RS** (kertas, kop, tanda tangan, bagian, label, kolom & nama berkas ekspor) diatur Super Admin tanpa ubah kode
- [docs/SPESIFIKASI-MENU.md](docs/SPESIFIKASI-MENU.md) — **seluruh menu & submenu: data, proses, input, output** + dasar regulasi terbaru (Permenkes 6/2026, dst.)
- [docs/ANALISIS-GAP.md](docs/ANALISIS-GAP.md) — gap v1→v2 & riset SIMRS pembanding (Khanza, SIMGOS, SaaS)
- [docs/ANALISIS-GAP-2026.md](docs/ANALISIS-GAP-2026.md) — **gap terhadap regulasi & praktik terbaru (Nov 2026)**: tabel per area, alur/data/menu tertinggal-berlebih, backlog P1–P3
- [docs/ANALISIS-GAP-2026-NOV.md](docs/ANALISIS-GAP-2026-NOV.md) — **gap lanjutan per 17 Nov 2026** (setelah backlog P1 dibangun): bug, tenggat terdekat, regulasi 2026 yang terlewat, backlog N1–N3
- [docs/KEAMANAN.md](docs/KEAMANAN.md) — model ancaman, kontrol keamanan (ISO 27001 / Permenkes 24/2022 / UU PDP), checklist go-live
- [docs/GRUP-RS.md](docs/GRUP-RS.md) — federasi grup RS (hub–anggota): KPI konsolidasi, master bersama, SSO grup, rujukan antar-RS
- [docs/SAMD.md](docs/SAMD.md) — intended use & batasan CDSS, NEWS2/RRT, saran koding & scribe AI (KMK 951/2026)
- [docs/HA-DR.md](docs/HA-DR.md) — target RPO/RTO, multi-instans, replikasi MySQL, backup binlog & PITR, prosedur failover
- [docs/OBSERVABILITAS.md](docs/OBSERVABILITAS.md) — `/health/ready`, metrik Prometheus `/metrics`, alert bawaan, panel Kesehatan Sistem
- [docs/KONTAINER-CI.md](docs/KONTAINER-CI.md) — Docker (backend, frontend, alat backup), docker compose, CI GitHub Actions
- [docs/BPJS.md](docs/BPJS.md) — bridging VClaim 2.0, Antrean RS / WS RS Mobile JKN, Aplicares, E-Klaim, iCare
- [docs/SATUSEHAT.md](docs/SATUSEHAT.md) — SATUSEHAT FHIR R4 (siklus Encounter, IHS, Location, KFA/LOINC), SIRANAP RS Online v3, RL SIRS 6.3
- [docs/PEMBAYARAN-ONLINE.md](docs/PEMBAYARAN-ONLINE.md) — pembayaran online QRIS / payment gateway (Midtrans, Xendit, Stripe): setup, webhook, keamanan, batasan
- [docs/INTEGRASI-WAJIB.md](docs/INTEGRASI-WAJIB.md) — **matriks integrasi wajib** (SITB, SIHA, SKDR, MPDN, ASIK, ASPAK, SIPNAP, Dukcapil, TTE PSrE) + modul unit baru (bank darah, CSSD, ambulans, rehab medik, odontogram, jenazah, retensi RM)
- [docs/ISTILAH.md](docs/ISTILAH.md) — pedoman penamaan & istilah baku (pengganti istilah lokal versi lama)
- [docs/CAKUPAN-V1.md](docs/CAKUPAN-V1.md) — status pemindahan setiap menu v1

---

## Modul

| Kelompok | Modul |
|---|---|
| Pendaftaran | Antrean & anjungan (check-in booking Mobile JKN / portal), pendaftaran RJ/IGD, data pasien (MPI), booking online & portal pasien |
| Pelayanan | Rawat jalan, IGD (triase), rawat inap (bed KRIS), RME (TTV/NEWS2, asesmen dinamis, CPPT + verifikasi, diagnosis ICD, tindakan), konsul, eMAR (6 benar, scan gelang), BMHP, askep SDKI/SLKI/SIKI, visite, clinical pathway, consent bertanda tangan digital, kamar operasi (checklist WHO), hemodialisa, MCU |
| Penunjang | Laboratorium (+ LIS), radiologi (+ PACS/DICOM), patologi anatomi, mikrobiologi (+ antibiogram), endoskopi, farmasi (telaah, FEFO, CDSS interaksi/dosis/alergi, FORNAS), stok, gizi, paket layanan |
| Rekam medis & klaim | Koding, kelengkapan, klaim JKN (audit pra-kirim, E-Klaim INA-CBG, aging), surat keterangan, pelaporan RL SIRS, SATUSEHAT, rujukan berbasis kompetensi, SIRANAP |
| Bridging BPJS | VClaim 2.0 lengkap, Antrean RS + WS RS, Aplicares, Apotek Online, iCare |
| Keuangan | Kasir, kontrak penjamin & tagihan kolektif, akuntansi SAK EP (jurnal otomatis, piutang, hutang, kas & bank, aset, laporan keuangan, unit cost) |
| Unit & pelaporan wajib | Bank darah (BDRS), CSSD, ambulans, rehab medik (KFR), odontogram, pemulasaraan jenazah, retensi & pemusnahan RM + peminjaman berkas, imunisasi (SATUSEHAT/ASIK), notifikasi SITB/SIHA/SKDR/MPDN, ekspor ASPAK/SIPNAP, TTE tersertifikasi (BSrE), verifikasi NIK Dukcapil (adapter) |
| Manajemen | SDM & penggajian (PPh 21 TER, BPJS), logistik & pengadaan, aset & kalibrasi alat, mutu (13 INM, IKP, risiko), PPI, kepuasan & komplain, laporan & dashboard |
| Sistem | Konsol Super Admin (tampilan, kredensial terenkripsi, menu, keamanan), pengguna berjenjang, 2FA, audit berantai, backup terenkripsi |
| Dokumen, ekspor & impor | Dokumen cetak standar (gelang SKP 1 berwarna, checklist WHO, lembar observasi TTV/NEWS2, partograf, RM 1, label spesimen & stiker RM berbarcode, formularium, formulir STARKES: pra-anestesi/sedasi, catatan anestesi, edukasi terintegrasi, DNR, transfusi), ekspor server Excel/CSV streaming (`/ekspor`, data pribadi disamarkan, diaudit), impor massal berpratinjau & uji coba (`/impor`: pasien, obat + stok awal, tarif, ICD, nakes, pegawai, pemasok, COA, saldo awal) |

## Persyaratan

- **Node.js ≥ 22.12** (disarankan 24 LTS). Node 22.0 di Laragon/nvm **tidak cukup** — Tailwind 4 di
  Turbopack butuh `require()` modul ESM. Cek dengan `node -v`; jika perlu `nvm install 24 && nvm use 24`.
- **MySQL 8** (MySQL Laragon sudah cukup).

## Menjalankan pertama kali

```bash
# 1. Backend
cd v2/backend
cp .env.example .env          # lalu isi DB_* dan buat JWT secret acak (lihat komentar di file)
npm install
npm run db:migrate            # membuat database simrs_v2 + semua tabel
npm run db:seed               # data awal: peran, admin, referensi, unit contoh, tarif, obat, formulir
npm run dev                   # API di http://localhost:4000

# 2. Frontend (terminal lain)
cd v2/frontend
cp .env.example .env.local
npm install
npm run dev                   # aplikasi di http://localhost:3000
```

Situs pemasaran & informasi produk (simrs.dania.id) ada di folder terpisah `v2/web/` — proyek Next.js
sendiri, tidak bergantung pada backend/database. Jalankan dengan `cd v2/web && npm install && npm run dev -- -p 3200`;
detailnya di [web/README.md](web/README.md).

Login awal: **admin** dengan password yang dicetak oleh `db:seed` (atau nilai
`SEED_ADMIN_PASSWORD` di `.env`). **Segera ganti** lewat menu profil → Ganti password.

### Data wilayah (provinsi → kelurahan/desa)

Terisi **otomatis** saat backend pertama kali jalan (±91 ribu baris dari snapshot bawaan, tanpa
internet) dan dicek pembaruannya **setiap minggu** dari sumber terbuka gratis
[cahyadsn/wilayah](https://github.com/cahyadsn/wilayah) (Kepmendagri 300.2.2-2138/2430 Tahun 2025, MIT).
Status & tombol "Cek pembaruan" ada di **Konsol Super Admin → Info Sistem → Data Wilayah**.

```bash
npm run wilayah                    # cek & perbarui dari internet
npm run wilayah -- --snapshot      # muat dari snapshot bawaan (offline)
npm run wilayah -- --file=x.sql    # impor wilayah.sql yang diunduh manual
```

Kode lama yang dihapus Kemendagri hanya dinonaktifkan (alamat pasien lama tetap terbaca).

### Data demo

Untuk demo/pelatihan, isi database dengan gambaran RS yang sedang beroperasi. Semua nama orang,
perusahaan, asuransi dan pemasok **fiktif**. Nama obat generik, kode ICD-10/ICD-9-CM/LOINC dan
istilah Kemenkes memakai yang nyata.

```bash
cd v2/backend
npm run db:reset              # disarankan: database kosong khusus demo
npm run db:demo               # bawaan: 2 pasien, 15 obat, 8 BMHP, 10 barang umum, 3 pemasok
npm run db:demo -- --pasien=5 --obat=20 --bmhp=10 --barang-umum=12
npm run db:demo -- --bantuan  # semua opsi
```

- **Isi.** Unit, kamar dan bed (status campuran), dokter, perawat dan pegawai beserta STR/SIP
  (sebagian SIP hampir habis), jadwal praktik dan jadwal dinas 1 minggu, akun per peran,
  asuransi/perusahaan dengan kontrak (diskon/plafon), obat dan BMHP dengan batch (ada yang hampir
  dan sudah kedaluwarsa), tarif, parameter lab ber-LOINC, paket layanan dan MCU, logistik
  (PR → PO → penerimaan, permintaan unit), saldo awal kas/bank, aset USG dengan penyusutan,
  indikator mutu (INM), insiden KNC, risiko, PPI, pengaduan, survei, alat medis dengan kalibrasi,
  dan template notifikasi.
- **Pasien 1 (BPJS, hipertensi + DM).** Rawat jalan ±3 minggu lalu (lab, radiologi, resep
  kronis, tagihan ditanggung BPJS), lalu IGD 2 hari lalu dengan nilai kritis dan konsultasi
  Sp.PD, dan sekarang **masih dirawat inap** (CPPT, visite, eMAR, diet, askep).
- **Pasien 2 (anak, asuransi, alergi obat).** Rawat jalan Poli Anak ±10 hari lalu (dengan surat
  sakit, dibayar QRIS) dan kontrol **hari ini** (antrean menunggu).
- **Alur.** Semua transaksi dijalankan lewat API aplikasi: penomoran, tagihan, jurnal otomatis,
  stok dan audit sama persis seperti dari layar. Backend dijalankan di dalam proses seeder dengan
  "jam demo" yang dimundurkan, sehingga riwayat benar-benar bertanggal lampau.
  - Bisa juga memakai backend yang sedang berjalan dengan `API_URL=http://localhost:4000`.
    Dengan cara ini semua riwayat tercatat pada waktu sekarang.
- **Akun demo.** Antara lain `demo.admin`, `dr.siti`, `dr.andi`, `ns.dewi`, `apt.fajar`,
  `lab.rizky`, `rad.agus`, `dr.nurul`, `kasir.lina`, `daftar.yusuf`, `keu.hendra`, `koder.maya`,
  `karu.lusiana`, `log.bambang` dan `mutu.sari`; daftar lengkap dicetak di akhir.
  - Password semua akun sama: env `DEMO_PASSWORD`, bawaan `Demo12345!`.
  - Radiologi: `rad.agus` (radiografer) menerima order & mengisi draf ekspertise; validasi
    ekspertise wajib oleh dokter → pakai `dr.nurul` (dr. Nurul Fadhilah Syam, Sp.Rad — peran
    RADIOLOGI, nakes dokter spesialis radiologi).
- **Aman diulang.** Setiap langkah dicatat di tabel `_demo_data`. Menjalankan ulang hanya
  melanjutkan langkah yang belum ada, tanpa menggandakan data.
  - Data "hari ini" (antrean, kontrol) mengikuti tanggal saat pertama dijalankan.
- **Pengaman.** Seeder ditolak bila `NODE_ENV=production`. Seeder juga ditolak bila database
  sudah berisi pasien atau kunjungan non-demo, kecuali dengan `--paksa`. Penanda data demo:
  - catatan berisi `[DEMO]`;
  - NIK berakhiran 9001+;
  - kartu BPJS berawalan `000999`;
  - nomor HP `0812-0000-xxxx`;
  - NIP berawalan `DEMO-`.
- **Menghapus data demo.** Pakai database khusus demo, lalu `npm run db:reset` (atau hapus
  database tersebut). Penghapusan sebagian tidak disediakan karena data demo saling terkait
  dengan jurnal, stok, audit dan nomor urut; `--hapus` hanya menampilkan petunjuk ini.

## Impor data dari sistem lain (Excel/CSV)

Menu **Pengaturan RS → Impor Data** (`/impor`): pilih jenis → unduh templat → isi →
**Periksa** (validasi per baris dengan skema formulir yang sama) → **Uji coba** (dijalankan di
transaksi lalu dibatalkan) → **Proses**. CSV boleh UTF-8/ANSI, pemisah `,` `;` atau TAB; nilai
berawalan `= + - @` ditolak. Riwayat di tabel `impor_log` + jejak audit. Butuh izin `impor.proses`
dan izin modul tujuan. Ekspor massal: menu **Pusat Ekspor Data** (`/ekspor`) atau tombol
**Ekspor** di halaman daftar (nama berkas `<modul>-<tanggal>.xlsx`).

## Memindahkan data dari v1

```bash
cd v2/backend
# V1_DB_NAME = nama database v1 (default "simrs")
V1_DB_NAME=simrs npm run etl:v1 -- --dry-run   # simulasi, tidak menulis apa pun
V1_DB_NAME=simrs npm run etl:v1                # migrasi sungguhan (aman diulang)
```

Yang dipindahkan: wilayah, referensi, unit/poli/ruangan, dokter & petugas, kelas, kamar, bed, ICD-10,
master tindakan + tarif, obat + stok, pasien + penanggung jawab, pengguna (password lama tetap bisa
dipakai dan otomatis di-upgrade ke bcrypt), kunjungan & diagnosa. Laporan per baris yang gagal ditulis
ke `scripts/etl-report-*.json`. Detail opsi ada di kepala file `scripts/etl-v1.js`.

## Backup & keamanan

```bash
cd v2/backend
npm run backup                 # mysqldump → gzip → AES-256-GCM (isi BACKUP_KEY di .env, BERBEDA dari APP_KEY)
npm run backup -- --simpan     # backup pengaman SEBELUM migrasi/upgrade — tidak ikut dirotasi (hapus manual)
npm run restore -- <file>      # pulihkan ke database lain (lihat docs/KEAMANAN.md)
```

Sebelum go-live: aktifkan **wajib 2FA** untuk Admin RS ke atas (Konsol Super Admin → Keamanan),
pakai HTTPS (`COOKIE_SECURE=true`), jadwalkan backup harian, dan buat user database dengan hak terbatas
(SQL tersedia di `docs/KEAMANAN.md`).

## Produksi (ringkas)

```bash
cd v2/backend  && NODE_ENV=production npm start
cd v2/frontend && npm run build && npm start
```

- Set `COOKIE_SECURE=true` dan pakai **HTTPS**.
- Letakkan nginx di depan Next.js (port 3000); cukup satu domain — `/api`, `/files`, `/socket.io`
  sudah diteruskan Next.js ke backend. Aktifkan header `Upgrade`/`Connection` di nginx untuk websocket.
- Jalankan dengan process manager (pm2 / systemd), backup database harian.

## Mengganti identitas untuk RS penyewa

1. Login sebagai admin → **Pengaturan → Identitas & Tampilan**.
2. Tab *Identitas RS*: nama, alamat, kontak, direktur.
3. Tab *Branding*: unggah logo, pilih warna utama/aksen, font, gaya sidebar — berubah langsung.
4. Tab *Dokumen*: kop surat (baris yayasan/grup, logo kanan), warna kop, font dokumen, kota tanda tangan.
5. Menu **Formulir Asesmen**: sesuaikan formulir klinis dengan standar RS tersebut.
6. **Master Data**: unit/poli, dokter & jadwal, kamar & bed, tarif, obat.

Tidak perlu mengubah kode maupun build ulang.

## Perintah yang berguna

| Lokasi | Perintah | Fungsi |
|---|---|---|
| backend | `npm run dev` | API + auto-restart |
| backend | `npm test` | unit test (NEWS2, dekripsi BPJS) |
| backend | `npm run db:migrate` | jalankan migrasi baru |
| backend | `npm run db:reset` | ⚠️ hapus & buat ulang database (khusus development) |
| backend | `npm run db:demo` | isi data demo (pasien, transaksi, master) — lihat "Data demo" |
| frontend | `npm run dev` | aplikasi mode pengembangan |
| frontend | `npm run build` | build produksi (juga memeriksa TypeScript) |

## Layar publik (tanpa login)

| URL | Dipasang di |
|---|---|
| `/kiosk` | Anjungan Pendaftaran Mandiri (layar sentuh + printer struk 80 mm) |
| `/display/antrean?jenis=ADMISI` | TV ruang tunggu pendaftaran (suara panggilan otomatis) |
| `/display/antrean?jenis=POLI&unit=3,4` | TV ruang tunggu poli tertentu |
| `/display/farmasi` | TV antrean farmasi |
