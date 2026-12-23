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
- SaaS: **47/72 → 72/72**.
- Kontrol bernilai 0 saat ini: tidak ada (On-Prem), tidak ada (SaaS).

Skor "kini" adalah penilaian jujur per 23 Des 2026 dan bisa dibuktikan dengan berkas yang sudah ada. Skor 1 pada kontrol tata kelola berarti dokumennya sudah lengkap tersusun (termasuk nama & tanggal) tetapi **belum ditandatangani**. Skor 2 pada kontrol teknis yang sudah diterapkan di server demo berarti masih ada kekurangan minor yang dicatat di kolom tindakan (mis. kunci enkripsi masih satu disk dengan data).

## Tindakan prioritas (urut)

1. **Tanda tangan dokumen tata kelola** (Direktur Gusfahmi Alghazali, S.Kom.). Nama, jabatan, nomor, dan tanggal (23 Desember 2026) sudah terisi. Tanda tangani lalu pindai: 01 Kebijakan KI, 02 Kebijakan PDP, 03 Ketentuan NDA, 03a NDA Jefri Fauzul Mirzan (2 meterai), 04 SK PIC Keamanan & PDP, 05 SOP Pemisahan Environment, 06 DRP/BCP. Kontrol On-Prem 1, 2, 3, 18, 19, 22 naik ke 3; kontrol 6 naik ke 3 setelah environment staging terpisah juga tersedia.
2. **Tutup temuan pentest internal** (`LAPORAN-PENTEST-DEMO.md` / T6):
   - P-01: Cloudflare → SSL/TLS → Edge Certificates → *Minimum TLS Version = TLS 1.2*
   - P-04: keputusan akun Super Admin demo
   - P-05: SSH berbasis kunci, tanpa login root dengan password

   Lalu **pentest independen/kompeten** pada instalasi setara produksi dan retest hingga tidak ada temuan terbuka (kontrol 8).
3. **Server produksi RS** (sudah diterapkan & diverifikasi di server demo DMP sebagai acuan):
   - reverse proxy TLS yang meneruskan IP klien (ARSITEKTUR-JARINGAN §3.1)
   - `COOKIE_SECURE=true`, `HOST=127.0.0.1`
   - keyring MySQL + `node scripts/enkripsi-db.js --terapkan` (kontrol 15)
   - enkripsi disk/brankas untuk folder unggahan & backup
   - secret via `*_FILE` / systemd `LoadCredential` (kontrol 13)
   - wajib 2FA admin aktif (kontrol 17)
   - daftar IP admin (kontrol 4)
   - sambungan SIEM (kontrol 20)
4. **CI & Dependabot** di repositori GitHub `daniamultiprima/simrs-v2` (job `keamanan`: gitleaks, npm audit, SBOM): lampirkan tangkapan run CI & PR Dependabot (kontrol 11).

## Template Vendor On-Premises

| No | Kontrol | Skor kini | Target | Bukti yang dilampirkan | Tindakan sebelum dikirim |
|---|---|---|---|---|---|
| 1 | Memiliki Kebijakan keamanan informasi terdokumentasi dan tersedia, mencakup pengelolaan insiden, pengaturan S… | **1** | 3 | 01-Kebijakan-Keamanan-Informasi.pdf — tangkapan sampul, lembar pengesahan bertanda tangan Direktur, daftar isi | Nama & tanggal sudah terisi: Direktur menandatangani lembar pengesahan, lalu pindai |
| 2 | Memiliki Kebijakan perlindungan data pribadi/privasi terdokumentasi. | **1** | 3 | 02-Kebijakan-Pelindungan-Data-Pribadi.pdf — tangkapan sampul, lembar pengesahan bertanda tangan, daftar isi | Nama & tanggal sudah terisi: Direktur menandatangani lembar pengesahan, lalu pindai |
| 3 | Memiliki Non-Disclosure Agreement (NDA) dengan karyawan yang terlibat dalam pengembangan aplikasi RME. | **1** | 3 | 03-Ketentuan-Kerahasiaan-NDA.pdf (ketentuan wajib NDA + templat) + 03a-NDA-Jefri-Fauzul-Mirzan.pdf bertanda tangan (NIK/alamat disamarkan sebagian) + register penandatangan | Ketentuan disahkan; NDA Jefri Fauzul Mirzan (03a, 2 meterai) ditandatangani & dicatat di register; personel baru menandatangani NDA sebelum diberi akses |
| 4 | Aplikasi mendukung pembatasan akses berbasis IP (allowlist) | **3** | 3 | ARSITEKTUR-JARINGAN (§3) + tangkapan Konsol Super Admin → Keamanan → Pembatasan IP Akun Admin (daftar IP/CIDR & cakupan level) + tangkapan penolakan login dari IP luar daftar (403 / event AKSES_ADMIN_IP_DITOLAK) | Pada instalasi RS: isi daftar IP setelah reverse proxy terverifikasi (ARSITEKTUR-JARINGAN §3.1) |
| 5 | Aplikasi dirancang dengan prinsip least privilege untuk kebutuhan komunikasi jaringan. | **3** | 3 | ARSITEKTUR-JARINGAN (§1 topologi, §2 port/protokol/koneksi, §4 least privilege) | - |
| 6 | Environment production, staging, dan development dipisahkan. | **2** | 3 | 05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf + ARSITEKTUR-JARINGAN §5 + tangkapan nama server/DB & mode integrasi PROD vs DEV per environment | SOP disahkan; sediakan environment staging terpisah dan lampirkan tangkapannya |
| 7 | Aplikasi menyediakan logging aktivitas akses sistem yang relevan dan dapat ditinjau | **3** | 3 | Tangkapan Keamanan & Audit → Riwayat login dan Log akses RM, serta Jejak Audit (perubahan data) — data pribadi tersamar | - |
| 8 | Memiliki hasil pentest yang dilakukan maksimal 1 tahun atau sebelum go live oleh pihak independen/internal ya… | **1** | 3 | Saat ini: PRA-PENTEST-INTERNAL (T4) + LAPORAN-PENTEST-DEMO (T6, pentest internal 23 Des 2026 pada demo-simrs.dania.id: OWASP Top 10 + jaringan; P-02/P-03 diperbaiki & diretest; P-01, P-04, P-05 masih terbuka). Wajib: ringkasan laporan pentest ≤ 1 tahun (nama aplikasi, tanggal, ruang lingkup OWASP Top 10 + jaringan, pelaksana, hasil retest tanpa temuan terbuka) | Tutup P-01 (TLS minimum 1.2 di Cloudflare), P-04 (akun Super Admin demo), P-05 (SSH berbasis kunci); lalu pentest independen/kompeten pada instalasi setara produksi dan retest hingga tidak ada temuan terbuka |
| 9 | Password atau kredensial wajib disimpan menggunakan hashing yang kuat (bcrypt, Argon2, atau scrypt) dengan sa… | **3** | 3 | Potongan kode backend/src/modules/auth/auth.service.js (bcrypt cost 12; MD5 warisan dibungkus bcrypt) + tangkapan Asesmen Keamanan & Pentest → cek otomatis "Hash kata sandi (bcrypt)" = Memenuhi | - |
| 10 | Kredensial, password, API key, dan secret tidak diperbolehkan disimpan dalam source code atau repository, dan… | **3** | 3 | MANAJEMEN-KERENTANAN §3 + hasil gitleaks ("no leaks found") + .gitignore (.env) + .env.example berisi placeholder | - |
| 11 | Memiliki dan memelihara daftar library atau dependency pihak ketiga yang digunakan (Software Bill of Material… | **2** | 3 | sbom/backend.cdx.json & sbom/frontend.cdx.json (CycloneDX 1.5) + hasil npm audit (0 kerentanan) + .github/dependabot.yml + job CI "keamanan" | Repositori GitHub privat daniamultiprima/simrs-v2 sudah ada: pastikan GitHub Actions & Dependabot aktif, lalu lampirkan tangkapan run CI hijau & PR Dependabot |
| 12 | Client secret tidak diperbolehkan disimpan dalam source code, konfigurasi statis, atau repository publik | **3** | 3 | Hasil gitleaks + tangkapan Konsol Super Admin → Integrasi & Kredensial (rahasia hanya "terisi" + pratinjau tersamar) + MANAJEMEN-KERENTANAN §3 | - |
| 13 | Seluruh secret (client secret, API key, credential) wajib dikelola menggunakan mekanisme secure storage seper… | **2** | 3 | MANAJEMEN-KERENTANAN §3 (kredensial integrasi terenkripsi AES-256-GCM di basis data; secret aplikasi via berkas *_FILE) + penerapan di server demo DMP: tangkapan drop-in systemd LoadCredential & .env tanpa rahasia (MANAJEMEN-KERENTANAN §3.1) | Naik ke 3: rahasia terenkripsi saat tersimpan (secret manager/Vault, atau systemd ≥ 250 LoadCredentialEncrypted) dan diterapkan di server RS |
| 14 | Logging transaksi API wajib dilakukan dengan minimal mencatat timestamp, endpoint, identitas client (client I… | **3** | 3 | Tangkapan Monitor Integrasi (waktu, endpoint, klien API, status HTTP) + log akses Klien API FHIR (client_id) — tanpa data sensitif | - |
| 15 | Data sensitif (termasuk data kesehatan) wajib dienkripsi saat disimpan (encryption at rest) pada database ata… | **2** | 3 | ENKRIPSI-AT-REST (penerapan server demo: 567/567 tabel, redo/undo & tablespace mysql terenkripsi; unggahan & backup di brankas gocryptfs) + keluaran enkripsi-db.js --json + cek otomatis "Enkripsi at rest basis data" = Memenuhi + backup terenkripsi (BACKUP_KEY) | Naik ke 3: kunci enkripsi di luar disk data (KMS/HSM, atau enkripsi disk penuh dengan passphrase saat boot) dan diterapkan di server RS (ENKRIPSI-AT-REST §5) |
| 16 | Audit trail wajib tersedia untuk mencatat aktivitas penting, termasuk login, perubahan data, dan akses terhad… | **3** | 3 | Tangkapan Jejak Audit + Keamanan & Audit → Integritas audit (rantai hash utuh) + Log akses RM | - |
| 17 | Multi-Factor Authentication (MFA) wajib diterapkan untuk seluruh akun dengan hak akses administratif atau pri… | **3** | 3 | Tangkapan Konsol Super Admin → Keamanan → Verifikasi 2 Langkah (wajib level ≥ 80) + layar login meminta kode authenticator + cek otomatis "2FA akun admin" = Memenuhi | Pastikan setelan wajib 2FA aktif & semua admin sudah mendaftar 2FA |
| 18 | Data produksi tidak diperbolehkan digunakan pada environment development atau testing. | **2** | 3 | 05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf + generator data demo sintetis (npm run db:demo) + penolakan seeder demo saat NODE_ENV=production | SOP disahkan |
| 19 | Memiliki penanggung jawab pelindungan data pribadi. | **1** | 3 | 04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf (PIC PDP + uraian tugas) bertanda tangan + tangkapan kontak DPO di menu Pelindungan Data Pribadi | SK (nama PIC, wakil & kontak sudah terisi) ditandatangani Direktur, lalu pindai |
| 20 | Aplikasi menghasilkan log yang dapat diintegrasikan ke sistem logging terpusat | **3** | 3 | Tangkapan Konsol Super Admin → Integrasi & Kredensial → SIEM (syslog TLS / webhook) + contoh event di SIEM + docs/KEAMANAN.md §2.4b | Pada instalasi RS: sambungkan ke SIEM/log terpusat RS |
| 21 | Melakukan pencatatan dan monitoring akses terhadap data sensitif untuk mendeteksi anomali atau akses tidak sa… | **3** | 3 | Tangkapan Keamanan & Audit → Anomali akses (deteksi aktif, ambang, temuan & hasil tinjauan) + Konsol Super Admin → Keamanan → Monitoring Akses Data Sensitif + notifikasi petugas keamanan | - |
| 22 | Memiliki PIC keamanan informasi dengan peran dan tanggung jawab yang jelas (termasuk penanganan insiden siber… | **1** | 3 | 04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf (PIC Keamanan Informasi, TOR, kontak & eskalasi insiden) bertanda tangan | SK (nama PIC, wakil & kontak sudah terisi) ditandatangani Direktur, lalu pindai |

## Template Vendor SaaS (bila DMP menghosting)

Kontrol yang sama dengan On-Premises memakai bukti yang sama. Kontrol khusus infrastruktur hosting (5, 7, 8, 16, 18, 21, 23) dinilai **konservatif**. Firewall/port, enkripsi DB & berkas, serta penyimpanan backup sudah diterapkan dan diverifikasi di server demo DMP (23 Des 2026). Log lalu lintas jaringan, MFA panel hosting, log terpusat ≥ 90 hari, dan uji DR belum.

| No | Kontrol | Skor kini | Target | Bukti yang dilampirkan | Tindakan sebelum dikirim |
|---|---|---|---|---|---|
| 1 | Memiliki Kebijakan keamanan informasi terdokumentasi dan tersedia, mencakup pengelolaan insiden, pengaturan S… | **1** | 3 | 01-Kebijakan-Keamanan-Informasi.pdf — tangkapan sampul, lembar pengesahan bertanda tangan Direktur, daftar isi | Nama & tanggal sudah terisi: Direktur menandatangani lembar pengesahan, lalu pindai |
| 2 | Memiliki Kebijakan perlindungan data pribadi/privasi terdokumentasi. | **1** | 3 | 02-Kebijakan-Pelindungan-Data-Pribadi.pdf — tangkapan sampul, lembar pengesahan bertanda tangan, daftar isi | Nama & tanggal sudah terisi: Direktur menandatangani lembar pengesahan, lalu pindai |
| 3 | Memiliki Non-Disclosure Agreement (NDA) dengan karyawan yang terlibat dalam pengembangan aplikasi RME. | **1** | 3 | 03-Ketentuan-Kerahasiaan-NDA.pdf (ketentuan wajib NDA + templat) + 03a-NDA-Jefri-Fauzul-Mirzan.pdf bertanda tangan (NIK/alamat disamarkan sebagian) + register penandatangan | Ketentuan disahkan; NDA Jefri Fauzul Mirzan (03a, 2 meterai) ditandatangani & dicatat di register; personel baru menandatangani NDA sebelum diberi akses |
| 4 | Menerapkan pembatasan akses berbasis IP (allowlist) | **2** | 3 | Fitur pembatasan IP (ARSITEKTUR-JARINGAN §3) + tangkapan daftar IP per instans RS | Terapkan daftar IP pada setiap instans RS yang dihosting |
| 5 | Kontrol lalu lintas jaringan (firewall/security group/ACL) diterapkan berdasarkan least privilege. | **2** | 3 | ARSITEKTUR-JARINGAN §6 + LAPORAN-PENTEST-DEMO §5: hanya SSH diteruskan ke server, aplikasi lewat Cloudflare Tunnel, semua layanan mendengar di 127.0.0.1, aturan iptables + fail2ban (tangkapan ss -ltn, iptables -S, hasil pindai port publik) | Naik ke 3: SSH hanya kunci (tanpa login root dengan password, P-05) & TLS minimum 1.2 (P-01) |
| 6 | Environment produksi, staging, dan development dipisahkan. | **2** | 3 | 05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf + ARSITEKTUR-JARINGAN §5 + tangkapan nama server/DB & mode integrasi PROD vs DEV per environment | SOP disahkan; sediakan environment staging terpisah dan lampirkan tangkapannya |
| 7 | Aktivitas lalu lintas jaringan atau akses sistem yang relevan dicatat dan dapat ditinjau. | **2** | 3 | Log akses aplikasi (Riwayat login, Log akses RM, Jejak Audit) + log lalu lintas reverse proxy / Cloudflare | Aktifkan & lampirkan log lalu lintas jaringan server hosting |
| 8 | Backup data produksi disimpan aman, tidak dapat diakses secara publik, dan dilindungi pembatasan akses yang m… | **2** | 3 | Backup terenkripsi AES-256-GCM (BACKUP_KEY); dump harian server hosting disimpan di brankas terenkripsi gocryptfs (root/simrs saja, tidak publik, ditolak bila brankas tidak terpasang) + DRP-06 | Naik ke 3: salinan backup terenkripsi di lokasi kedua + pemantauan keberhasilan backup & log akses backup |
| 9 | Memiliki hasil pentest yang dilakukan maksimal 1 tahun atau sebelum go live oleh pihak independen/internal ya… | **1** | 3 | Saat ini: PRA-PENTEST-INTERNAL (T4) + LAPORAN-PENTEST-DEMO (T6, pentest internal 23 Des 2026 pada demo-simrs.dania.id: OWASP Top 10 + jaringan; P-02/P-03 diperbaiki & diretest; P-01, P-04, P-05 masih terbuka). Wajib: ringkasan laporan pentest ≤ 1 tahun (nama aplikasi, tanggal, ruang lingkup OWASP Top 10 + jaringan, pelaksana, hasil retest tanpa temuan terbuka) | Tutup P-01 (TLS minimum 1.2 di Cloudflare), P-04 (akun Super Admin demo), P-05 (SSH berbasis kunci); lalu pentest independen/kompeten pada instalasi setara produksi dan retest hingga tidak ada temuan terbuka |
| 10 | Password atau kredensial wajib disimpan menggunakan hashing yang kuat (bcrypt, Argon2, atau scrypt) dengan sa… | **3** | 3 | Potongan kode backend/src/modules/auth/auth.service.js (bcrypt cost 12; MD5 warisan dibungkus bcrypt) + tangkapan Asesmen Keamanan & Pentest → cek otomatis "Hash kata sandi (bcrypt)" = Memenuhi | - |
| 11 | Kredensial, password, API key, dan secret tidak diperbolehkan disimpan dalam source code atau repository, dan… | **3** | 3 | MANAJEMEN-KERENTANAN §3 + hasil gitleaks ("no leaks found") + .gitignore (.env) + .env.example berisi placeholder | - |
| 12 | Memiliki dan memelihara daftar library atau dependency pihak ketiga yang digunakan (Software Bill of Material… | **2** | 3 | sbom/backend.cdx.json & sbom/frontend.cdx.json (CycloneDX 1.5) + hasil npm audit (0 kerentanan) + .github/dependabot.yml + job CI "keamanan" | Repositori GitHub privat daniamultiprima/simrs-v2 sudah ada: pastikan GitHub Actions & Dependabot aktif, lalu lampirkan tangkapan run CI hijau & PR Dependabot |
| 13 | Client secret tidak diperbolehkan disimpan dalam source code, konfigurasi statis, atau repository publik | **3** | 3 | Hasil gitleaks + tangkapan Konsol Super Admin → Integrasi & Kredensial (rahasia hanya "terisi" + pratinjau tersamar) + MANAJEMEN-KERENTANAN §3 | - |
| 14 | Seluruh secret (client secret, API key, credential) wajib dikelola menggunakan mekanisme secure storage seper… | **2** | 3 | MANAJEMEN-KERENTANAN §3 (kredensial integrasi terenkripsi AES-256-GCM di basis data; secret aplikasi via berkas *_FILE) + penerapan di server demo DMP: tangkapan drop-in systemd LoadCredential & .env tanpa rahasia (MANAJEMEN-KERENTANAN §3.1) | Naik ke 3: rahasia terenkripsi saat tersimpan (secret manager/Vault, atau systemd ≥ 250 LoadCredentialEncrypted) dan diterapkan di server RS |
| 15 | Logging transaksi API wajib dilakukan dengan minimal mencatat timestamp, endpoint, identitas client (client I… | **3** | 3 | Tangkapan Monitor Integrasi (waktu, endpoint, klien API, status HTTP) + log akses Klien API FHIR (client_id) — tanpa data sensitif | - |
| 16 | Data sensitif (termasuk data kesehatan) wajib dienkripsi saat disimpan (encryption at rest) pada database ata… | **2** | 3 | ENKRIPSI-AT-REST: diterapkan di server hosting DMP (567/567 tabel + redo/undo + tablespace mysql terenkripsi; unggahan & backup di brankas gocryptfs) + keluaran enkripsi-db.js --json | Naik ke 3: kunci enkripsi di luar disk data (KMS/HSM, atau enkripsi disk penuh dengan passphrase saat boot) |
| 17 | Audit trail wajib tersedia untuk mencatat aktivitas penting, termasuk login, perubahan data, dan akses terhad… | **3** | 3 | Tangkapan Jejak Audit + Keamanan & Audit → Integritas audit (rantai hash utuh) + Log akses RM | - |
| 18 | Multi-Factor Authentication (MFA) wajib diterapkan untuk seluruh akun dengan hak akses administratif atau pri… | **2** | 3 | MFA aplikasi (wajib 2FA admin) + MFA panel hosting/cloud console | Aktifkan & tangkap MFA di panel hosting/cloud console dan repositori |
| 19 | Data produksi tidak diperbolehkan digunakan pada environment development atau testing. | **2** | 3 | 05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf + generator data demo sintetis (npm run db:demo) + penolakan seeder demo saat NODE_ENV=production | SOP disahkan |
| 20 | Memiliki penanggung jawab pelindungan data pribadi. | **1** | 3 | 04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf (PIC PDP + uraian tugas) bertanda tangan + tangkapan kontak DPO di menu Pelindungan Data Pribadi | SK (nama PIC, wakil & kontak sudah terisi) ditandatangani Direktur, lalu pindai |
| 21 | Logging terpusat atau terkelola wajib diterapkan dengan retensi log minimal 90 hari. | **2** | 3 | Log aplikasi disimpan di basis data tanpa penghapusan otomatis (≥ 90 hari) + penerusan SIEM (syslog TLS/webhook) | Sambungkan ke log terpusat & lampirkan bukti retensi ≥ 90 hari |
| 22 | Melakukan pencatatan dan monitoring akses terhadap data sensitif untuk mendeteksi anomali atau akses tidak sa… | **3** | 3 | Tangkapan Keamanan & Audit → Anomali akses (deteksi aktif, ambang, temuan & hasil tinjauan) + Konsol Super Admin → Keamanan → Monitoring Akses Data Sensitif + notifikasi petugas keamanan | - |
| 23 | Uji Disaster Recovery (DR) wajib dilakukan secara berkala (minimal 1 kali dalam 12 bulan) apabila vendor meng… | **1** | 3 | 06-Rencana-Pemulihan-Bencana-DRP-BCP-dan-Uji-DR.pdf (prosedur + templat laporan uji DR) | Laksanakan uji DR & lampirkan laporan uji (≤ 12 bulan) |
| 24 | Memiliki PIC keamanan informasi dengan peran dan tanggung jawab yang jelas (termasuk penanganan insiden siber… | **1** | 3 | 04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf (PIC Keamanan Informasi, TOR, kontak & eskalasi insiden) bertanda tangan | SK (nama PIC, wakil & kontak sudah terisi) ditandatangani Direktur, lalu pindai |

## Lokasi berkas bukti

Semua berkas ada di folder `docs/keamanan-satusehat/`:

- **Dokumen tata kelola (PDF, sumber HTML di `sumber/`):**
  - `01-Kebijakan-Keamanan-Informasi.pdf`
  - `02-Kebijakan-Pelindungan-Data-Pribadi.pdf`
  - `03-Ketentuan-Kerahasiaan-NDA.pdf`
  - `04-SK-Penunjukan-PIC-Keamanan-dan-PDP.pdf`
  - `05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf`
  - `06-Rencana-Pemulihan-Bencana-DRP-BCP-dan-Uji-DR.pdf`
  - `03a-NDA-Jefri-Fauzul-Mirzan.pdf`
- **Dokumen teknis:**
  - `ARSITEKTUR-JARINGAN.md`
  - `ENKRIPSI-AT-REST.md`
  - `MANAJEMEN-KERENTANAN.md`
  - `PRA-PENTEST-INTERNAL.md`
  - `LAPORAN-PENTEST-DEMO.md`
- **PDF dokumen teknis:** `T1`–`T6` (render dari markdown di atas)
- **SBOM:** `sbom/backend.cdx.json`, `sbom/frontend.cdx.json`

**Saat mengambil tangkapan layar:** pakai data demo/sintetis atau pastikan data pribadi tersamar (NIK/HP/alamat otomatis tersamar bagi akun tanpa izin `akses.lihat_lengkap`). Jangan menampilkan secret.
