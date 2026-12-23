# Panduan Bukti & Skor — SATUSEHAT Security Self-Assessment (SIMRS v2, PT Dania Multi Prima)

Berkas terisi: `SATUSEHAT-Security-Assessment-SIMRS-DMP.xlsx`. Ini salinan template; template asli tidak diubah.

**Sheet yang dikirim:**

- **Template Vendor On-Premises**: SIMRS dipasang di server rumah sakit. Ini model utama.
- **Template Vendor SaaS**: hanya bila DMP menjadi penyelenggara hosting instans RS.

Kedua sheet sudah diisi. Kirim salah satu yang sesuai model layanan.

**Cara pakai:**

1. Unggah berkas xlsx ke Google Drive, lalu *Buka dengan Google Spreadsheet*. Ini setara langkah "Make a copy" di Panduan Pengisian.
2. Unggah bukti (PDF/tangkapan layar) ke folder GDrive.
3. Ganti teks `[Ganti dengan tautan GDrive]` di kolom F dengan tautan bukti. Atur akses *Anyone with the link · Viewer*.
4. Naikkan skor di kolom E ke nilai **Target** hanya setelah tindakan di tabel benar-benar selesai **dan** buktinya sudah dilampirkan.

**Aturan template:**

- Skor 0–3.
- Kontrol *Mandatory* minimal 1. Nilai 0 memblokir integrasi.
- Sebelum integrasi wajib ada hasil pentest ≤ 1 tahun (OWASP Top 10 + jaringan) tanpa temuan Critical/High/Medium/Low yang belum diperbaiki.

**Ringkasan skor (kini → target):**

- On-Premises: **49/66 → 66/66**.
- SaaS: **45/72 → 72/72**.
- Kontrol bernilai 0 saat ini: tidak ada (On-Prem), tidak ada (SaaS).

Skor "kini" adalah penilaian jujur per 23 Des 2026 dan bisa dibuktikan dengan berkas yang sudah ada. Skor 1 pada kontrol tata kelola berarti dokumennya sudah lengkap tersusun tetapi **belum disahkan/ditandatangani**.

## Tindakan prioritas (urut)

1. **Pengesahan dokumen tata kelola** (Direktur). Isi `[Nama]`/`[tanggal]`/nomor, tanda tangani, lalu pindai: 01 Kebijakan KI, 02 Kebijakan PDP, 03 Ketentuan NDA (+ NDA bertanda tangan seluruh personel), 04 SK PIC Keamanan & PDP, 05 SOP Pemisahan Environment, 06 DRP/BCP. Kontrol On-Prem 1, 2, 3, 6, 18, 19, 22 naik ke 3.
2. **Pentest** pada instalasi setara produksi (OWASP Top 10 + jaringan). Tutup dan retest semua temuan (kontrol 8). Rujukan persiapan: `PRA-PENTEST-INTERNAL.md`.
3. **Server produksi RS:**
   - reverse proxy TLS yang meneruskan IP klien (ARSITEKTUR-JARINGAN §3.1)
   - `COOKIE_SECURE=true`
   - keyring MySQL + `node scripts/enkripsi-db.js --terapkan` (kontrol 15)
   - enkripsi disk folder unggahan & backup
   - secret via `*_FILE` (kontrol 13)
   - wajib 2FA admin aktif (kontrol 17)
   - daftar IP admin (kontrol 4)
   - sambungan SIEM (kontrol 20)
4. **Repositori kode v2 di Git + CI aktif** (job `keamanan`: gitleaks, npm audit, SBOM) dan Dependabot (kontrol 11).

## Template Vendor On-Premises

| No | Kontrol | Skor kini | Target | Bukti yang dilampirkan | Tindakan sebelum dikirim |
|---|---|---|---|---|---|
| 1 | Memiliki Kebijakan keamanan informasi terdokumentasi dan tersedia, mencakup pengelolaan insiden, pengaturan S… | **1** | 3 | 01-Kebijakan-Keamanan-Informasi.pdf — tangkapan sampul, lembar pengesahan bertanda tangan Direktur, daftar isi | Isi [Nama]/[tanggal], Direktur menandatangani lembar pengesahan |
| 2 | Memiliki Kebijakan perlindungan data pribadi/privasi terdokumentasi. | **1** | 3 | 02-Kebijakan-Pelindungan-Data-Pribadi.pdf — tangkapan sampul, lembar pengesahan bertanda tangan, daftar isi | Isi [Nama]/[tanggal], disahkan Direktur |
| 3 | Memiliki Non-Disclosure Agreement (NDA) dengan karyawan yang terlibat dalam pengembangan aplikasi RME. | **1** | 3 | 03-Ketentuan-Kerahasiaan-NDA.pdf (ketentuan wajib NDA + templat) + contoh NDA bertanda tangan karyawan pengembang (data pribadi disamarkan sebagian) + register penandatangan | Ketentuan disahkan; seluruh personel pengembang/implementasi menandatangani NDA |
| 4 | Aplikasi mendukung pembatasan akses berbasis IP (allowlist) | **3** | 3 | ARSITEKTUR-JARINGAN (§3) + tangkapan Konsol Super Admin → Keamanan → Pembatasan IP Akun Admin (daftar IP/CIDR & cakupan level) + tangkapan penolakan login dari IP luar daftar (403 / event AKSES_ADMIN_IP_DITOLAK) | Pada instalasi RS: isi daftar IP setelah reverse proxy terverifikasi (ARSITEKTUR-JARINGAN §3.1) |
| 5 | Aplikasi dirancang dengan prinsip least privilege untuk kebutuhan komunikasi jaringan. | **3** | 3 | ARSITEKTUR-JARINGAN (§1 topologi, §2 port/protokol/koneksi, §4 least privilege) | - |
| 6 | Environment production, staging, dan development dipisahkan. | **2** | 3 | 05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf + ARSITEKTUR-JARINGAN §5 + tangkapan nama server/DB & mode integrasi PROD vs DEV per environment | SOP disahkan; sediakan environment staging terpisah dan lampirkan tangkapannya |
| 7 | Aplikasi menyediakan logging aktivitas akses sistem yang relevan dan dapat ditinjau | **3** | 3 | Tangkapan Keamanan & Audit → Riwayat login dan Log akses RM, serta Jejak Audit (perubahan data) — data pribadi tersamar | - |
| 8 | Memiliki hasil pentest yang dilakukan maksimal 1 tahun atau sebelum go live oleh pihak independen/internal ya… | **1** | 3 | Saat ini: PRA-PENTEST-INTERNAL (persiapan, bukan pengganti). Wajib: ringkasan laporan pentest ≤ 1 tahun (nama aplikasi, tanggal, ruang lingkup OWASP Top 10 + jaringan, pelaksana, hasil retest tanpa temuan terbuka) | Lakukan pentest independen/internal kompeten pada instalasi setara produksi; tutup & retest semua temuan |
| 9 | Password atau kredensial wajib disimpan menggunakan hashing yang kuat (bcrypt, Argon2, atau scrypt) dengan sa… | **3** | 3 | Potongan kode backend/src/modules/auth/auth.service.js (bcrypt cost 12; MD5 warisan dibungkus bcrypt) + tangkapan Asesmen Keamanan & Pentest → cek otomatis "Hash kata sandi (bcrypt)" = Memenuhi | - |
| 10 | Kredensial, password, API key, dan secret tidak diperbolehkan disimpan dalam source code atau repository, dan… | **3** | 3 | MANAJEMEN-KERENTANAN §3 + hasil gitleaks ("no leaks found") + .gitignore (.env) + .env.example berisi placeholder | - |
| 11 | Memiliki dan memelihara daftar library atau dependency pihak ketiga yang digunakan (Software Bill of Material… | **2** | 3 | sbom/backend.cdx.json & sbom/frontend.cdx.json (CycloneDX 1.5) + hasil npm audit (0 kerentanan) + .github/dependabot.yml + job CI "keamanan" | Aktifkan CI & Dependabot di repositori kode (v2) lalu lampirkan tangkapan run CI & PR Dependabot |
| 12 | Client secret tidak diperbolehkan disimpan dalam source code, konfigurasi statis, atau repository publik | **3** | 3 | Hasil gitleaks + tangkapan Konsol Super Admin → Integrasi & Kredensial (rahasia hanya "terisi" + pratinjau tersamar) + MANAJEMEN-KERENTANAN §3 | - |
| 13 | Seluruh secret (client secret, API key, credential) wajib dikelola menggunakan mekanisme secure storage seper… | **2** | 3 | MANAJEMEN-KERENTANAN §3 (kredensial integrasi terenkripsi AES-256-GCM di basis data; secret aplikasi via berkas *_FILE: Docker/Kubernetes secrets / systemd LoadCredential) | Di server produksi pakai *_FILE (bukan .env polos) dan lampirkan tangkapan konfigurasinya |
| 14 | Logging transaksi API wajib dilakukan dengan minimal mencatat timestamp, endpoint, identitas client (client I… | **3** | 3 | Tangkapan Monitor Integrasi (waktu, endpoint, klien API, status HTTP) + log akses Klien API FHIR (client_id) — tanpa data sensitif | - |
| 15 | Data sensitif (termasuk data kesehatan) wajib dienkripsi saat disimpan (encryption at rest) pada database ata… | **2** | 3 | ENKRIPSI-AT-REST + keluaran node scripts/enkripsi-db.js --json + tangkapan cek otomatis "Enkripsi at rest basis data" = Memenuhi + bukti backup terenkripsi (BACKUP_KEY) | Aktifkan keyring MySQL + enkripsi-db.js --terapkan di server produksi; enkripsi disk folder unggahan & backup |
| 16 | Audit trail wajib tersedia untuk mencatat aktivitas penting, termasuk login, perubahan data, dan akses terhad… | **3** | 3 | Tangkapan Jejak Audit + Keamanan & Audit → Integritas audit (rantai hash utuh) + Log akses RM | - |
| 17 | Multi-Factor Authentication (MFA) wajib diterapkan untuk seluruh akun dengan hak akses administratif atau pri… | **3** | 3 | Tangkapan Konsol Super Admin → Keamanan → Verifikasi 2 Langkah (wajib level ≥ 80) + layar login meminta kode authenticator + cek otomatis "2FA akun admin" = Memenuhi | Pastikan setelan wajib 2FA aktif & semua admin sudah mendaftar 2FA |
| 18 | Data produksi tidak diperbolehkan digunakan pada environment development atau testing. | **2** | 3 | 05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf + generator data demo sintetis (npm run db:demo) + penolakan seeder demo saat NODE_ENV=production | SOP disahkan |
| 19 | Memiliki penanggung jawab pelindungan data pribadi. | **1** | 3 | 04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf (PIC PDP + uraian tugas) bertanda tangan + tangkapan kontak DPO di menu Pelindungan Data Pribadi | Isi nama PIC, SK ditandatangani Direktur |
| 20 | Aplikasi menghasilkan log yang dapat diintegrasikan ke sistem logging terpusat | **3** | 3 | Tangkapan Konsol Super Admin → Integrasi & Kredensial → SIEM (syslog TLS / webhook) + contoh event di SIEM + docs/KEAMANAN.md §2.4b | Pada instalasi RS: sambungkan ke SIEM/log terpusat RS |
| 21 | Melakukan pencatatan dan monitoring akses terhadap data sensitif untuk mendeteksi anomali atau akses tidak sa… | **3** | 3 | Tangkapan Keamanan & Audit → Anomali akses (deteksi aktif, ambang, temuan & hasil tinjauan) + Konsol Super Admin → Keamanan → Monitoring Akses Data Sensitif + notifikasi petugas keamanan | - |
| 22 | Memiliki PIC keamanan informasi dengan peran dan tanggung jawab yang jelas (termasuk penanganan insiden siber… | **1** | 3 | 04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf (PIC Keamanan Informasi, TOR, kontak & eskalasi insiden) bertanda tangan | Isi nama PIC & kontak, SK ditandatangani Direktur |

## Template Vendor SaaS (bila DMP menghosting)

Kontrol yang sama dengan On-Premises memakai bukti yang sama. Kontrol khusus infrastruktur hosting (5, 7, 8, 16, 18, 21, 23) dinilai **konservatif**, karena konfigurasi server hosting (firewall, log jaringan, enkripsi disk, MFA panel) belum diverifikasi dalam asesmen ini.

| No | Kontrol | Skor kini | Target | Bukti yang dilampirkan | Tindakan sebelum dikirim |
|---|---|---|---|---|---|
| 1 | Memiliki Kebijakan keamanan informasi terdokumentasi dan tersedia, mencakup pengelolaan insiden, pengaturan S… | **1** | 3 | 01-Kebijakan-Keamanan-Informasi.pdf — tangkapan sampul, lembar pengesahan bertanda tangan Direktur, daftar isi | Isi [Nama]/[tanggal], Direktur menandatangani lembar pengesahan |
| 2 | Memiliki Kebijakan perlindungan data pribadi/privasi terdokumentasi. | **1** | 3 | 02-Kebijakan-Pelindungan-Data-Pribadi.pdf — tangkapan sampul, lembar pengesahan bertanda tangan, daftar isi | Isi [Nama]/[tanggal], disahkan Direktur |
| 3 | Memiliki Non-Disclosure Agreement (NDA) dengan karyawan yang terlibat dalam pengembangan aplikasi RME. | **1** | 3 | 03-Ketentuan-Kerahasiaan-NDA.pdf (ketentuan wajib NDA + templat) + contoh NDA bertanda tangan karyawan pengembang (data pribadi disamarkan sebagian) + register penandatangan | Ketentuan disahkan; seluruh personel pengembang/implementasi menandatangani NDA |
| 4 | Menerapkan pembatasan akses berbasis IP (allowlist) | **2** | 3 | Fitur pembatasan IP (ARSITEKTUR-JARINGAN §3) + tangkapan daftar IP per instans RS | Terapkan daftar IP pada setiap instans RS yang dihosting |
| 5 | Kontrol lalu lintas jaringan (firewall/security group/ACL) diterapkan berdasarkan least privilege. | **1** | 3 | Tangkapan aturan firewall / security group server hosting (hanya 443 masuk; DB & backend tidak terbuka) | Dokumentasikan & tangkap konfigurasi firewall server hosting (belum diverifikasi) |
| 6 | Environment produksi, staging, dan development dipisahkan. | **2** | 3 | 05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf + ARSITEKTUR-JARINGAN §5 + tangkapan nama server/DB & mode integrasi PROD vs DEV per environment | SOP disahkan; sediakan environment staging terpisah dan lampirkan tangkapannya |
| 7 | Aktivitas lalu lintas jaringan atau akses sistem yang relevan dicatat dan dapat ditinjau. | **2** | 3 | Log akses aplikasi (Riwayat login, Log akses RM, Jejak Audit) + log lalu lintas reverse proxy / Cloudflare | Aktifkan & lampirkan log lalu lintas jaringan server hosting |
| 8 | Backup data produksi disimpan aman, tidak dapat diakses secara publik, dan dilindungi pembatasan akses yang m… | **2** | 3 | Backup terenkripsi AES-256-GCM (BACKUP_KEY), lokasi penyimpanan tidak publik + pembatasan akses + DRP-06 | Lampirkan tangkapan lokasi backup (privat) & daftar akses |
| 9 | Memiliki hasil pentest yang dilakukan maksimal 1 tahun atau sebelum go live oleh pihak independen/internal ya… | **1** | 3 | Saat ini: PRA-PENTEST-INTERNAL (persiapan, bukan pengganti). Wajib: ringkasan laporan pentest ≤ 1 tahun (nama aplikasi, tanggal, ruang lingkup OWASP Top 10 + jaringan, pelaksana, hasil retest tanpa temuan terbuka) | Lakukan pentest independen/internal kompeten pada instalasi setara produksi; tutup & retest semua temuan |
| 10 | Password atau kredensial wajib disimpan menggunakan hashing yang kuat (bcrypt, Argon2, atau scrypt) dengan sa… | **3** | 3 | Potongan kode backend/src/modules/auth/auth.service.js (bcrypt cost 12; MD5 warisan dibungkus bcrypt) + tangkapan Asesmen Keamanan & Pentest → cek otomatis "Hash kata sandi (bcrypt)" = Memenuhi | - |
| 11 | Kredensial, password, API key, dan secret tidak diperbolehkan disimpan dalam source code atau repository, dan… | **3** | 3 | MANAJEMEN-KERENTANAN §3 + hasil gitleaks ("no leaks found") + .gitignore (.env) + .env.example berisi placeholder | - |
| 12 | Memiliki dan memelihara daftar library atau dependency pihak ketiga yang digunakan (Software Bill of Material… | **2** | 3 | sbom/backend.cdx.json & sbom/frontend.cdx.json (CycloneDX 1.5) + hasil npm audit (0 kerentanan) + .github/dependabot.yml + job CI "keamanan" | Aktifkan CI & Dependabot di repositori kode (v2) lalu lampirkan tangkapan run CI & PR Dependabot |
| 13 | Client secret tidak diperbolehkan disimpan dalam source code, konfigurasi statis, atau repository publik | **3** | 3 | Hasil gitleaks + tangkapan Konsol Super Admin → Integrasi & Kredensial (rahasia hanya "terisi" + pratinjau tersamar) + MANAJEMEN-KERENTANAN §3 | - |
| 14 | Seluruh secret (client secret, API key, credential) wajib dikelola menggunakan mekanisme secure storage seper… | **2** | 3 | MANAJEMEN-KERENTANAN §3 (kredensial integrasi terenkripsi AES-256-GCM di basis data; secret aplikasi via berkas *_FILE: Docker/Kubernetes secrets / systemd LoadCredential) | Di server produksi pakai *_FILE (bukan .env polos) dan lampirkan tangkapan konfigurasinya |
| 15 | Logging transaksi API wajib dilakukan dengan minimal mencatat timestamp, endpoint, identitas client (client I… | **3** | 3 | Tangkapan Monitor Integrasi (waktu, endpoint, klien API, status HTTP) + log akses Klien API FHIR (client_id) — tanpa data sensitif | - |
| 16 | Data sensitif (termasuk data kesehatan) wajib dienkripsi saat disimpan (encryption at rest) pada database ata… | **1** | 3 | ENKRIPSI-AT-REST (alat & prosedur siap) + backup terenkripsi | Aktifkan keyring + enkripsi-db.js --terapkan dan enkripsi disk di server hosting |
| 17 | Audit trail wajib tersedia untuk mencatat aktivitas penting, termasuk login, perubahan data, dan akses terhad… | **3** | 3 | Tangkapan Jejak Audit + Keamanan & Audit → Integritas audit (rantai hash utuh) + Log akses RM | - |
| 18 | Multi-Factor Authentication (MFA) wajib diterapkan untuk seluruh akun dengan hak akses administratif atau pri… | **2** | 3 | MFA aplikasi (wajib 2FA admin) + MFA panel hosting/cloud console | Aktifkan & tangkap MFA di panel hosting/cloud console dan repositori |
| 19 | Data produksi tidak diperbolehkan digunakan pada environment development atau testing. | **2** | 3 | 05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf + generator data demo sintetis (npm run db:demo) + penolakan seeder demo saat NODE_ENV=production | SOP disahkan |
| 20 | Memiliki penanggung jawab pelindungan data pribadi. | **1** | 3 | 04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf (PIC PDP + uraian tugas) bertanda tangan + tangkapan kontak DPO di menu Pelindungan Data Pribadi | Isi nama PIC, SK ditandatangani Direktur |
| 21 | Logging terpusat atau terkelola wajib diterapkan dengan retensi log minimal 90 hari. | **2** | 3 | Log aplikasi disimpan di basis data tanpa penghapusan otomatis (≥ 90 hari) + penerusan SIEM (syslog TLS/webhook) | Sambungkan ke log terpusat & lampirkan bukti retensi ≥ 90 hari |
| 22 | Melakukan pencatatan dan monitoring akses terhadap data sensitif untuk mendeteksi anomali atau akses tidak sa… | **3** | 3 | Tangkapan Keamanan & Audit → Anomali akses (deteksi aktif, ambang, temuan & hasil tinjauan) + Konsol Super Admin → Keamanan → Monitoring Akses Data Sensitif + notifikasi petugas keamanan | - |
| 23 | Uji Disaster Recovery (DR) wajib dilakukan secara berkala (minimal 1 kali dalam 12 bulan) apabila vendor meng… | **1** | 3 | 06-Rencana-Pemulihan-Bencana-DRP-BCP-dan-Uji-DR.pdf (prosedur + templat laporan uji DR) | Laksanakan uji DR & lampirkan laporan uji (≤ 12 bulan) |
| 24 | Memiliki PIC keamanan informasi dengan peran dan tanggung jawab yang jelas (termasuk penanganan insiden siber… | **1** | 3 | 04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf (PIC Keamanan Informasi, TOR, kontak & eskalasi insiden) bertanda tangan | Isi nama PIC & kontak, SK ditandatangani Direktur |

## Lokasi berkas bukti

Semua berkas ada di folder `docs/keamanan-satusehat/`:

- **Dokumen tata kelola (PDF, sumber HTML di `sumber/`):**
  - `01-Kebijakan-Keamanan-Informasi.pdf`
  - `02-Kebijakan-Pelindungan-Data-Pribadi.pdf`
  - `03-Ketentuan-Kerahasiaan-NDA.pdf`
  - `04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf`
  - `05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf`
  - `06-Rencana-Pemulihan-Bencana-DRP-BCP-dan-Uji-DR.pdf`
- **Dokumen teknis:**
  - `ARSITEKTUR-JARINGAN.md`
  - `ENKRIPSI-AT-REST.md`
  - `MANAJEMEN-KERENTANAN.md`
  - `PRA-PENTEST-INTERNAL.md`
- **SBOM:** `sbom/backend.cdx.json`, `sbom/frontend.cdx.json`

**Saat mengambil tangkapan layar:** pakai data demo/sintetis atau pastikan data pribadi tersamar (NIK/HP/alamat otomatis tersamar bagi akun tanpa izin `akses.lihat_lengkap`). Jangan menampilkan secret.
