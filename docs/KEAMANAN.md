# Keamanan SIMRS v2

Dokumen ini untuk tim IT rumah sakit, petugas pelindung data (DPO), dan auditor.
Isinya: ancaman yang dihadapi, kontrol yang sudah ada di aplikasi, pemetaan ke
regulasi, prosedur insiden, dan daftar periksa operasional.

> Rujukan pasal di bawah sebagai panduan teknis, **bukan nasihat hukum**. Minta
> bagian hukum/DPO memverifikasi sebelum dipakai untuk audit resmi.

---

## 1. Model ancaman (ringkas)

| Aset | Ancaman utama | Kontrol di aplikasi |
|---|---|---|
| Rekam medis & data pasien (data pribadi spesifik) | Petugas membuka RM pasien yang tidak ia rawat (IDOR / rasa ingin tahu); kebocoran massal lewat daftar | Pembatasan per unit (`assertAksesKunjungan`), pasien **rahasia** + akses darurat (break-the-glass) tercatat, log "siapa membuka RM", masking NIK/BPJS/HP/alamat di daftar |
| Akun petugas | Password ditebak/dibocorkan, sesi dicuri | Kebijakan password, lockout & rate limit login, **2FA TOTP**, rotasi refresh token + deteksi pemakaian ulang, cabut sesi seketika |
| Jejak audit | Dihapus/diubah untuk menutupi tindakan | Audit **append-only** (trigger DB) + **rantai hash** SHA-256 yang bisa diverifikasi |
| Transaksi kasir | Pembayaran tercatat dobel (klik/kirim ulang) | `Idempotency-Key` di `POST /billing/tagihan/:id/bayar` |
| Server & jaringan | SSRF lewat URL integrasi, DoS JSON, XSS, clickjacking | Validasi URL integrasi, batas kedalaman/ukuran JSON, CSP + header keamanan, batas unggahan |
| Ketersediaan data | Ransomware, kerusakan disk, salah hapus | Backup terenkripsi AES-256-GCM + rotasi + uji restore |

Pelaku yang diperhitungkan: orang luar via internet, **orang dalam yang sah tapi
melampaui wewenang** (risiko terbesar di RS), perangkat terinfeksi di jaringan RS.

---

## 2. Kontrol yang tersedia di aplikasi

### 2.1 Autentikasi & sesi
- **2FA TOTP (RFC 6238)** — menu *Akun → Keamanan & 2FA*. Rahasia disimpan terenkripsi
  (APP_KEY). 10 kode pemulihan (sekali pakai, disimpan sebagai hash). Kode yang sudah
  dipakai tidak bisa dipakai ulang (anti-replay).
- **Wajib 2FA per level peran** — *Pengaturan → Keamanan → `wajib_2fa_level`*.
  Default `0` (tidak wajib). **Rekomendasi: 80** (admin & manajemen). Pengguna yang
  terkena wajib tapi belum aktif hanya bisa membuka halaman aktivasi 2FA.
- **Sesi**: setiap login = satu "keluarga" sesi. Pengguna bisa melihat & mencabut sesi
  di perangkat lain; Admin bisa melihat/mencabut semua sesi seorang pengguna
  (*Keamanan → Sesi*). Pencabutan berlaku **seketika** (token akses ikut ditolak).
  Pemakaian ulang refresh token lama ⇒ semua sesi pengguna dicabut (indikasi pencurian).
- Ganti password / aktifkan 2FA ⇒ sesi lain dicabut. Koneksi realtime (Socket.IO) sesi
  yang dicabut diputus saat itu juga.
- **Penguncian akun** menghitung password salah **dan** kode 2FA salah (password benar
  tidak mereset penghitung sebelum kode 2FA lolos). Status "akun nonaktif" baru
  disebut setelah password benar (cegah enumerasi akun).
- **Antar-tab**: logout / sesi habis di satu tab ⇒ tab lain ikut ke halaman login;
  pengguna lain login di satu tab ⇒ tab lain dimuat ulang dengan identitas baru
  (tidak ada layar yang tetap menampilkan data pengguna sebelumnya).
- Hak akses akun sendiri (peran, izin, **batas unit/depo, tautan nakes**) tidak bisa
  diubah sendiri; password sendiri hanya lewat *Ganti Password* (wajib password lama).

### 2.2 Akses klinis
- Pengguna dengan `unit_ids` hanya bisa membuka kunjungan unit tsb **atau** yang
  terkait unitnya (order penunjang ke unitnya, resep di depo-nya, konsul ke unitnya,
  bed di kamar unitnya). Izin `akses.semua_unit` melewati pembatasan ini.
- **Pasien rahasia** (VIP, kasus kekerasan, permintaan pasien): hanya pemegang izin
  `akses.rahasia`. Petugas lain bisa membuka **akses darurat 60 menit** dengan alasan
  tertulis; setiap akses darurat ditinjau oleh pihak lain (*Keamanan → Akses darurat*).
- **Log akses RM**: setiap pembukaan RM dicatat (dipadatkan per 5 menit) dan tampil
  di tab *Keamanan* pada detail pasien — dasar menjawab permintaan pasien
  "siapa yang membuka data saya".
- **Masking**: NIK, no. BPJS, no. HP, email, alamat disamarkan di daftar/pencarian.
  Data lengkap hanya untuk izin `akses.lihat_lengkap` dan di halaman detail yang sah.

### 2.2a Model akses berjenjang (migrasi 470)
Prinsip *least privilege*: izin modul membuka layar, aturan di bawah ini membatasi **data
mana** yang boleh dibuka. Semua ditegakkan di **server**; frontend hanya menyembunyikan.

| Aturan | Ditegakkan di | Bawaan per peran |
|---|---|---|
| **Depo farmasi per petugas** — petugas farmasi (izin `farmasi.telaah/serah/stok`) hanya membuka depo pada *unit kerja* akunnya (`pengguna.unit_ids`, unit berjenis FARMASI): worklist & detail resep, telaah/siapkan/serahkan/batal/retur, penjualan bebas, stok (lihat, kartu, penerimaan, opname, pemusnahan, transfer **asal**), Apotek Online, ekspor resep/stok, QR resep. Depo **tujuan** transfer bebas. | `farmasi/akses-depo.js` (`depoScope`, `assertDepo`, `guardDepoResep`); pemilih depo memakai `GET /farmasi/depo-saya` | `farmasi.semua_depo` / `akses.semua_unit` / `*` → semua depo (peran **Kepala Instalasi Farmasi**, Admin RS, Super Admin). Dokter/perawat (bukan petugas farmasi) tidak dibatasi depo. Demo: apt.fajar → Depo RJ, apt.meilani → Depo RI & IGD, ttk.dimas → Gudang Farmasi. |
| **Petugas farmasi tanpa penugasan depo** | *Konsol Sistem → Keamanan* `depo_tanpa_penugasan` | `TOLAK` (bawaan, tidak bisa membuka depo mana pun). Instalasi lama yang saat migrasi masih punya petugas tanpa depo otomatis `SEMUA` (masa transisi) — isi depo tiap petugas lalu ubah ke `TOLAK`. |
| **Laporan per peran** — tiap laporan punya kategori; pembacanya wajib `laporan.<kategori>` (selain `laporan.lihat`). Laporan operasional/klinis yang memuat kolom rupiah tetap bisa dibuka, tetapi kolom & ringkasan rupiah **dihapus server** bila tanpa `laporan.keuangan`. Laporan baru yang belum dipetakan = `keuangan` (paling ketat). | `laporan/laporan.akses.js`; `GET /laporan/akses`; dataset ekspor tagihan/pembayaran/kunjungan/diagnosis; widget pendapatan dashboard | Kasir: `kasir` (Penerimaan Kasir) saja · Keuangan: `keuangan`+`kasir`+`operasional` · Manajemen: semua · Rekam Medis, Koder, Kepala Unit, Komite Mutu: `klinis`+`operasional` · Apoteker, Kepala Farmasi, Logistik, Admin RS: `operasional`. Peran buatan Admin yang sudah punya `laporan.lihat` diberi keempat kategori saat migrasi (perilaku lama) — pangkas per peran. |
| **Endpoint opsi lintas modul** wajib izin modul yang memakainya: `/akuntansi/akun/options` (izin akuntansi/piutang/utang/kas/aset), `/pengguna/options` (pengguna, SDM, risiko/mutu, TTE, keamanan), `/logistik/gudang/options`, pemasok (rekening bank!), grade gaji, komponen gaji, kontrak MCU, kru ambulans. Harga beli/margin barang disamarkan bagi non-pengelola persediaan. | `createCrudRouter({ lihat: [...] })` (`core/crud.js`), `redactBarang` | — |
| **Token verifikasi dokumen (QR)** hanya boleh dibuat oleh yang berhak **melihat dokumen itu**: izin yang sama dengan endpoint lihat/cetaknya + pembatasan unit + pasien rahasia/BTG + depo (dicatat di log akses RM sebagai CETAK). Jenis generik (ringkasan dari klien) hanya untuk penulis dokumen (`rme.tulis`, `surat.tambah`, `consent.buat`, `pengaturan.ubah`). Cetakan MCU memakai jenis `MCU` (ringkasan live dari DB). | `verifikasi/akses.js` | — |
| **Penetapan peran**: selain level harus di bawah aktor, **seluruh izin peran tujuan wajib dimiliki aktor** (Super Admin dikecualikan) — pesan galat menyebut izin yang kurang (`PERAN_MELEBIHI_IZIN`). Berlaku juga untuk **reset password** akun lain (mencegah ambil-alih akun berhak lebih tinggi). `GET /peran` mengembalikan `bisa_ditetapkan` untuk UI. | `pengguna/pengguna.routes.js` | Admin RS memegang gabungan izin peran pelayanan yang ia kelola (Pendaftaran, Dokter, Perawat, Apoteker, Kepala Farmasi, Lab, Radiologi, Kasir, Rekam Medis, Koder, Gizi, Komite Mutu, Terapis, CSSD, Ambulans, Jenazah). Akun **Keuangan, SDM, Logistik, Manajemen, Kepala Unit** dikelola Super Admin (pemisahan tugas). Migrasi yang menambah izin ke peran pelayanan **harus** juga menambahkannya ke ADMIN (seed.js menghitung ulang otomatis). |
| **Data pribadi pegawai/nakes** (NIK, HP, email, alamat, NPWP, rekening, no. BPJS, keluarga) utuh hanya bagi pengelola SDM (`sdm.kelola`; master nakes juga `master.kelola`). Pemegang `sdm.lihat` (kepala unit, manajemen), `gaji.proses`, dan semua pengguna dropdown nakes melihat versi tersamar; ekspor pegawai ikut tersamar. | `maskPegawai`/`bolehLihatPiiPegawai` (`core/mask.js`) | — |

### 2.3 Integritas audit
- Setiap baris `audit_log` disambung ke rantai hash (`seq`, `prev_hash`, `hash`).
- Trigger DB menolak UPDATE/DELETE (kecuali pengisian hash satu kali).
- *Keamanan → Integritas* memverifikasi seluruh rantai; perubahan, penghapusan,
  atau penyisipan baris akan terdeteksi beserta nomor urutnya.

### 2.4 API
- `X-Request-Id` di setiap respons (dan di pesan error) untuk penelusuran insiden.
- Log kejadian keamanan (JSON, `console.warn`): login gagal, 401/403 beruntun, dsb. — dapat
  diteruskan ke **SIEM** (§2.4b).
- Rate limit per IP **dan** per pengguna (aman untuk jaringan RS yang berbagi IP NAT).
- Skema masukan ketat (Zod `.strict()` pada rute sensitif), batas kedalaman JSON 20 &
  50.000 node, batas ukuran unggahan (`UPLOAD_MAX_MB`).
- URL integrasi (E-Klaim, WhatsApp, LIS, dsb.) divalidasi: di produksi wajib HTTPS
  ke alamat publik; alamat jaringan lokal hanya untuk integrasi yang memang lokal.
- File publik disajikan dengan `Content-Security-Policy: sandbox` (SVG tidak bisa
  menjalankan skrip).

### 2.4a Klien API FHIR (mesin-ke-mesin, migrasi 615)
Lapisan FHIR R4 baca-saja `/api/v1/fhir/r4` (detail: [INTEROPERABILITAS.md §2](INTEROPERABILITAS.md)).
- **Kredensial klien**: `client_id` publik + secret acak 256-bit yang tampil **sekali** saat dibuat/dirotasi.
  Yang disimpan hanya HMAC-SHA256 (pepper turunan `APP_KEY`), dibandingkan konstan-waktu.
- **Token**: OAuth2 `client_credentials` (RFC 6749 §4.4) → JWT HS256 **15 menit** dengan kunci turunan
  `APP_KEY` yang **berbeda** dari kunci sesi pengguna (token sesi ≠ token API). Rotasi secret / cabut klien
  menggugurkan semua token yang sudah terbit (`token_berlaku_sejak`). Alternatif: header `X-API-Key`.
- **Hak minimum**: scope `system/<Resource>.read` per resource; wildcard `system/*.read` hanya bila diberikan
  eksplisit. Pasien **rahasia** tidak terlihat dan NIK/No. BPJS/telepon/alamat tidak dikirim kecuali scope
  khusus `simrs/pasien-rahasia.read` / `simrs/identitas-lengkap.read`. Daftar IP/CIDR & masa berlaku per klien.
- **ID opak** (AES satu blok, bukan nomor urut), parameter pencarian tak dikenal ditolak (400), tanpa operasi tulis.
- **Batas laju** per klien (`FHIR_RATE_LIMIT`, bawaan 120/menit → 429 OperationOutcome) & per IP di endpoint token.
- **Jejak**: setiap token & pembacaan → `fhir_akses_log` (klien, resource, ID pasien yang datanya keluar, IP);
  penerbitan token & perubahan klien → `audit_log` berantai. Token/secret tidak pernah dicatat.
- Kelola di **Sistem → Klien API FHIR** (izin `fhir_api.lihat` / `fhir_api.kelola`). Setiap klien wajib punya
  dasar PKS pemrosesan data (UU 27/2022 Ps. 51) — catat di kolom deskripsi.

### 2.4b Penerusan log keamanan ke SIEM (N2-36, migrasi 721)
Dasar: Perpres 82/2022 (pelindungan IIV — pemantauan & pelaporan insiden siber), TTX BSSN–Kemenkes
27-10-2026, ISO/IEC 27001:2022 A.8.15/A.8.16.
- Konfigurasi di **Konsol → Integrasi → "SIEM — penerusan log keamanan"** (NONAKTIF bawaan; kredensial
  terenkripsi; tombol *Uji koneksi* mengirim peristiwa `SIEM_UJI`). Protokol:
  - `SYSLOG_TLS` — syslog **RFC 5424** di atas TLS (RFC 5425, port 6514), framing octet-counting;
    CA privat lewat env `SIEM_CA_FILE`; validasi sertifikat hanya boleh dimatikan di mode DEV.
  - `SYSLOG_TCP` — RFC 5424 di atas TCP (RFC 6587); mode PROD hanya ke alamat jaringan lokal.
  - `HTTP` — POST JSON `{sumber, host, versi, events:[…]}`, `Authorization: Bearer` (opsional) dan
    `X-Simrs-Signature: sha256=HMAC(secret, "<X-Simrs-Timestamp>.<body>")` (opsional).
- Sumber: setiap `securityLog` (login gagal, 2FA, akses ditolak/401 beruntun, break-the-glass, paksa
  logout, reset 2FA, rantai audit rusak, unduh snapshot downtime, akses metrik ditolak) + opsional
  (centang "kirim audit akses") login sukses/logout & perubahan pengguna, peran, integrasi,
  pengaturan, sesi, akses darurat, klien FHIR.
- **Minimisasi (UU 27/2022)**: hanya waktu, peristiwa, request id, id pengguna, username, IP, metode,
  path (segmen ≥ 6 digit — NIK/No. kartu — disamarkan `:x`), kode galat, id target/pasien internal.
  No. RM, alasan teks bebas, pesan galat, isi data **tidak** dikirim.
- Andal: outbox `siem_antrian` (hanya saat aktif; maks. 50.000 tertunda), pekerja ber-kunci tiap
  15 dtk (≤ 200 peristiwa/putaran), coba ulang 1→60 menit, GAGAL setelah 20 percobaan; kegagalan
  tercatat di log integrasi; antrean & umurnya dipantau (OBSERVABILITAS.md). Terkirim dihapus
  setelah 7 hari, gagal setelah 30 hari.
- Asumsi: belum ada format SIEM nasional/BSSN yang mengikat → facility 10 (security/authorization),
  MSGID = nama peristiwa, STRUCTURED-DATA "-", MSG = JSON ASCII. Sesuaikan parser di sisi SIEM.

### 2.5 Frontend
- CSP: hanya sumber dari aplikasi sendiri; `object-src 'none'`, `frame-ancestors 'self'`,
  `form-action 'self'`; ditambah `nosniff`, `Referrer-Policy`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy`.
- Catatan: aplikasi memakai *Partial Prerendering* Next.js yang **tidak kompatibel**
  dengan CSP nonce, sehingga `script-src` memakai `'unsafe-inline'` (tanpa
  `'unsafe-eval'` di produksi). Perlindungan XSS utama tetap: React meng-escape
  output dan HTML dari editor disanitasi di server.
- HTTPS: set `ENABLE_HSTS=true` (frontend) dan `COOKIE_SECURE=true` (backend)
  setelah HTTPS aktif.

### Realtime (Socket.IO)

- Hanya SERVER yang mengirim event (setelah commit); klien tidak bisa mem-broadcast.
- Room **publik** hanya `display:*` (sinyal "segarkan", tanpa data) dan `antrean:*`
  (nomor antrean + unit, tanpa identitas pasien).
- Room **staf** (`kunjungan:*`, `farmasi:*`, `lab:*`, `radiologi:*`, `kasir:*`, `unit:*`)
  wajib sesi login: cookie `simrs_at` divalidasi saat koneksi (akun aktif, versi token,
  sesi belum dicabut), lalu tiap `join` dicek: izin modul, hak akses kunjungan (pembatasan
  unit, pasien rahasia, break-the-glass — dicatat di log akses RM), `unit:SISTEM` (alert
  observabilitas) hanya pemegang `sistem.kelola`, `unit:KEAMANAN` hanya
  peninjau keamanan, `unit:nakes-<id>` hanya nakes tsb. Join yang ditolak dibalas `join:ditolak`.
- Sesi dicek ulang tiap 5 menit: logout, sesi dicabut, akun nonaktif, atau password
  diganti → koneksi diputus. Uji: `tests/socket-auth.test.js`.

---

## 3. Pemetaan regulasi

### 3.1 ISO/IEC 27001:2022 — Annex A (kontrol terkait aplikasi)

| Kontrol | Implementasi |
|---|---|
| A.5.15 Kontrol akses, A.5.18 Hak akses | RBAC izin per peran, pembatasan unit, pasien rahasia |
| A.5.17 Informasi autentikasi | Kebijakan password, hash bcrypt, 2FA |
| A.5.24–A.5.28 Manajemen insiden & bukti | Prosedur §4, request-id, audit berantai hash |
| A.5.33 Perlindungan catatan | Audit append-only + verifikasi integritas |
| A.5.34 Privasi & PII | Masking, log akses RM, minimisasi data di daftar |
| A.8.2 Hak akses istimewa | Level peran, admin tidak bisa mengelola level di atasnya, akses darurat ditinjau |
| A.8.3 Pembatasan akses informasi | `assertAksesKunjungan`, `akses.lihat_lengkap` |
| A.8.5 Autentikasi aman | TOTP, lockout, rotasi token, cabut sesi seketika |
| A.8.12 Pencegahan kebocoran data | Masking, CSP, ekspor tercatat di audit |
| A.8.13 Backup informasi | `npm run backup` terenkripsi + rotasi + uji restore; `tests/trigger-backup.test.js` menjaga agar dump selalu dapat dipulihkan (trigger tanpa titik koma di badan — migrasi 791–793) |
| A.8.15 Logging, A.8.16 Pemantauan | Audit log, log kejadian keamanan, log login |
| A.8.24 Kriptografi | AES-256-GCM (backup, kredensial integrasi), SHA-256 (rantai audit) |
| A.8.26 Persyaratan keamanan aplikasi, A.8.28 Secure coding | Validasi skema, query berparameter, OWASP ASVS L2 |

Kontrol organisasi (kebijakan, SDM, fisik, pemasok) di luar cakupan aplikasi —
lihat daftar periksa §6.

### 3.2 Permenkes 24/2022 tentang Rekam Medis

| Kewajiban | Implementasi |
|---|---|
| RME wajib menjaga **kerahasiaan, integritas, ketersediaan** | Pembatasan akses + masking; audit berantai hash; backup terenkripsi |
| Akses RM hanya oleh tenaga yang berwenang | RBAC, pembatasan unit, pasien rahasia, akses darurat tercatat |
| Jejak siapa mengisi/mengubah RM | Audit log per aksi + log akses RM |
| Penyimpanan RM jangka panjang & dapat dipulihkan | Backup bulanan disimpan 12 bulan; simpan salinan tahunan secara offline sesuai kebijakan retensi RS |
| Pembukaan isi RM ke pihak lain sesuai ketentuan | Surat/resume dicetak dari aplikasi & tercatat di audit |

### 3.3 UU 27/2022 tentang Pelindungan Data Pribadi

| Kewajiban | Implementasi / tindakan |
|---|---|
| Data kesehatan = **data pribadi spesifik** | Masking default, akses dibatasi, log akses |
| Keamanan pemrosesan (kerahasiaan, integritas) | Seluruh kontrol §2 |
| Hak subjek data mengetahui pemrosesan | Tab *Keamanan* di detail pasien (siapa membuka RM) |
| **Notifikasi kegagalan pelindungan data paling lambat 3×24 jam** kepada subjek data dan lembaga | Prosedur §4 |
| Penunjukan pejabat/petugas pelindung data (DPO) untuk pemrosesan data spesifik skala besar | Tindakan organisasi — tunjuk DPO RS |
| Rekam aktivitas pemrosesan | Audit log + log akses RM sebagai bukti teknis |

---

## 4. Penanganan insiden

1. **Deteksi** — sumber: log kejadian keamanan, *Keamanan → Integritas* gagal,
   lonjakan akses darurat, laporan pengguna. Catat waktu & `X-Request-Id`.
2. **Penahanan** (≤ 1 jam)
   - Akun dicurigai: *Keamanan → Sesi → Cabut semua sesi*, nonaktifkan pengguna,
     reset 2FA bila perangkat hilang.
   - Kebocoran kredensial integrasi: ganti di portal pihak ketiga & di *Konsol →
     Integrasi*.
   - Server terkompromi: putus dari jaringan, **jangan matikan** sebelum bukti diamankan.
3. **Pengamanan bukti** — ekspor `audit_log`, `login_log`, `akses_rm_log`,
   `akses_darurat` dan log server ke media terpisah; catat hash file (SHA-256).
4. **Analisis** — lingkup data & jumlah pasien terdampak (query `akses_rm_log` per
   pengguna & rentang waktu).
5. **Notifikasi** — bila data pribadi terdampak: DPO memberitahu subjek data dan
   lembaga pelindungan data **≤ 3×24 jam** (isi: data apa, kapan & bagaimana, upaya
   penanganan). Laporkan juga ke direksi; untuk insiden siber berat pertimbangkan
   lapor ke BSSN (CSIRT sektor kesehatan).
6. **Pemulihan** — pulihkan dari backup ke database uji, verifikasi, baru alihkan.
   Ganti `APP_KEY`/`JWT_*` bila server bocor (semua sesi otomatis tidak berlaku).
7. **Pelajaran** — laporan pasca-insiden dalam 14 hari; perbarui dokumen ini.

---

## 5. Backup & pemulihan

```bash
npm run backup                                   # DB + uploads → BACKUP_DIR
npm run backup -- --simpan                       # backup pengaman sebelum migrasi/upgrade (dikecualikan dari rotasi)
npm run restore -- --file=<db-…sql.gz.enc> --target=simrs_uji
npm run restore -- --file=<uploads-…bin.gz.enc> --uploads-to=uploads_uji
```

- `.env`: `BACKUP_KEY` (≥ 32 karakter, **berbeda dari APP_KEY**), `BACKUP_DIR`,
  `MYSQLDUMP_PATH`, `MYSQL_PATH`. Simpan salinan `BACKUP_KEY` di brankas fisik/
  password manager terpisah — tanpa kunci backup tidak dapat dibuka.
- Format: gzip → AES-256-GCM (kunci scrypt + salt acak per file). File yang rusak
  atau dimanipulasi ditolak saat restore.
- Rotasi otomatis: 14 harian, 8 mingguan (Minggu), 12 bulanan (tanggal 1).
- Restore **menolak** menimpa database produksi kecuali dengan `--force`.
- Status terakhir tampil di *Keamanan → Backup* (dari `BACKUP_DIR/status.json`).

**Penjadwalan (Windows Task Scheduler)** — harian 02:00:

```
schtasks /Create /SC DAILY /ST 02:00 /TN "SIMRS Backup" /RU SYSTEM ^
  /TR "cmd /c cd /d C:\simrs\v2\backend && npm run backup >> backups\backup.log 2>&1"
```

Linux (cron): `0 2 * * * cd /opt/simrs/v2/backend && npm run backup >> backups/backup.log 2>&1`

**Aturan 3-2-1**: 3 salinan, 2 media berbeda, 1 di luar lokasi/offline (mis. disk
eksternal yang dilepas setiap minggu). **Uji restore minimal sebulan sekali.**

**Backup inkremental binlog & PITR** (RPO ±15 menit): `BACKUP_BINLOG=true` + jadwal
`npm run backup -- --binlog` tiap 15 menit (salinan binlog terenkripsi AES-256-GCM dengan
`BACKUP_KEY` yang sama) → pulihkan ke titik waktu dengan
`npm run restore -- --pitr --file=… --target=… --sampai="YYYY-MM-DD HH:MM:SS"`.
Replikasi, failover & target RPO/RTO: [HA-DR.md](HA-DR.md).

Federasi antar-RS satu grup (kunci M2M HMAC, nonce, rotasi/cabut, SSO grup, hanya agregat lintas RS): [GRUP-RS.md](GRUP-RS.md). Gerbang fitur AI (DPIA wajib, on-premise bawaan, pseudonimisasi, audit panggilan): modul `backend/src/modules/ai/` & [SAMD.md](SAMD.md).

---

## 6. Daftar periksa operasional

### Sebelum go-live
- [ ] `NODE_ENV=production`, `APP_KEY`/`JWT_*`/`BACKUP_KEY` acak & unik per instalasi
- [ ] HTTPS aktif (sertifikat valid), lalu `COOKIE_SECURE=true` & `ENABLE_HSTS=true`
- [ ] Password admin bawaan diganti; 2FA aktif untuk semua akun admin
- [ ] `wajib_2fa_level` = 80 (atau lebih rendah sesuai kebijakan)
- [ ] `unit_ids` diisi untuk petugas unit (perawat poli/ruangan, dsb.) **dan depo untuk setiap petugas farmasi**
- [ ] *Konsol Sistem → Keamanan* → "Petugas yang belum ditugaskan ke depo" = **Tidak bisa membuka depo mana pun** (`TOLAK`)
- [ ] Tinjau izin `laporan.*` peran buatan sendiri (migrasi 470 memberi semua kategori agar tidak memutus pekerjaan)
- [ ] Database diakses aplikasi dengan **user khusus berhak minimal** (di bawah)
- [ ] Port MySQL (3306) tidak terbuka ke internet/jaringan tamu — hanya dari server aplikasi
- [ ] Firewall: hanya 443 (dan 80 → redirect) yang terbuka ke pengguna
- [ ] Backup terjadwal + satu kali uji restore berhasil
- [ ] File `info.txt` / catatan berisi kredensial dihapus dari server & repositori

### User database berhak minimal

```sql
CREATE USER 'simrs_app'@'10.0.0.%' IDENTIFIED BY '<password-acak-panjang>';
GRANT SELECT, INSERT, UPDATE, DELETE, EXECUTE ON simrs_v2.* TO 'simrs_app'@'10.0.0.%';
-- audit_log: tidak boleh DELETE dari aplikasi (trigger juga menolak).
-- Migrasi (DDL) dijalankan dengan user terpisah oleh admin, bukan oleh aplikasi:
CREATE USER 'simrs_migrasi'@'localhost' IDENTIFIED BY '<password-lain>';
GRANT ALL PRIVILEGES ON simrs_v2.* TO 'simrs_migrasi'@'localhost';
-- User backup (read-only + yang dibutuhkan mysqldump):
CREATE USER 'simrs_backup'@'localhost' IDENTIFIED BY '<password-lain>';
GRANT SELECT, SHOW VIEW, TRIGGER, EVENT, LOCK TABLES, PROCESS ON *.* TO 'simrs_backup'@'localhost';
-- Tambahan bila memakai PITR (BACKUP_BINLOG=true & --binlog, lihat HA-DR.md §4):
GRANT RELOAD, REPLICATION CLIENT, REPLICATION SLAVE ON *.* TO 'simrs_backup'@'localhost';
FLUSH PRIVILEGES;
```

### Rutin
- Harian: cek *Keamanan → Backup* berhasil; tinjau akses darurat baru.
- Mingguan: tinjau login gagal & sesi aneh; salin backup ke media offline.
- Bulanan: verifikasi *Integritas audit*; uji restore; tinjau pengguna nonaktif/pindah unit
  (cabut akses); patch OS, MySQL, Node.js, dan `npm audit`.
- Tahunan: penilaian risiko, pelatihan kesadaran keamanan (phishing!), uji penetrasi
  oleh pihak independen.

### Infrastruktur
- Antivirus/EDR di server & PC klinis; nonaktifkan USB autorun.
- Server di ruang terkunci; UPS; log akses ruang server.
- PC bersama di nurse station: set auto-lock layar OS; aplikasi juga logout otomatis
  bila sesi tidak aktif sesuai pengaturan.

---

## 7. Kepatuhan PSE (Komdigi)

SIMRS yang diakses publik (portal pasien, pendaftaran online) membuat RS menjadi
**Penyelenggara Sistem Elektronik lingkup privat** (PP 71/2019 jo. Permenkominfo
5/2020). Daftar periksa:

- [ ] Pendaftaran PSE di OSS / portal PSE Komdigi (nama sistem, URL, jenis data)
- [ ] Kebijakan privasi & syarat layanan tampil di portal pasien
- [ ] Data center/penyimpanan sesuai ketentuan (data kesehatan diutamakan di Indonesia)
- [ ] Kontak pengaduan & DPO dicantumkan
- [ ] Prosedur notifikasi kegagalan pelindungan data (§4) disetujui direksi
- [ ] Integrasi SATUSEHAT/BPJS memakai kredensial resmi yang tersimpan terenkripsi

---

## 8. Untuk pengembang

- Endpoint baru yang membuka data klinis per kunjungan/pasien **wajib** memakai
  `guardKunjungan(...)` atau `assertAksesKunjungan/assertAksesPasien`
  (`src/modules/kunjungan/kunjungan.helpers.js`).
- Daftar yang memuat data pribadi: lewati `maskPribadi(rows, req.user)` (`src/core/mask.js`);
  data pribadi **staf**: `maskPegawai` + `bolehLihatPiiPegawai`.
- Endpoint baru minimal `requirePermission(...)` — `requireAuth` saja hanya untuk referensi umum
  (wilayah, ICD, unit). Master CRUD yang tidak untuk semua staf: isi `lihat: [...]` di `createCrudRouter`.
- Laporan baru di `REPORTS`: daftarkan kategorinya di `laporan/laporan.akses.js` (bila tidak → `keuangan`).
- Fitur farmasi per depo: `assertDepo(req.user, depoId)` / `guardDepoResep()` (`src/modules/farmasi/akses-depo.js`).
- Izin baru untuk peran pelayanan: tambahkan juga ke peran ADMIN (aturan "izin peran ⊆ izin aktor").
- Endpoint yang memindahkan uang/stok: pertimbangkan `idempotent()`
  (`src/middlewares/idempotency.js`) dan kirim `Idempotency-Key` dari frontend.
- URL yang diisi admin lalu dipanggil server: `assertUrlAman` (`src/core/url-guard.js`).
- Tandai komentar perbaikan keamanan dengan `KEAMANAN:`.
