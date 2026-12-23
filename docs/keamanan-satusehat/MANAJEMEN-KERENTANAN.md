# Manajemen Kerentanan, SBOM & Pencegahan Kebocoran Secret — SIMRS v2

Ini prosedur teknis yang menjalankan *Kebijakan Keamanan Informasi* (DMP/SMKI/KB-01) Bab 10 & 11. Dokumen ini untuk SATUSEHAT Security Self-Assessment, template On-Premises:

- kontrol 10: secret tidak di kode
- kontrol 11: SBOM
- kontrol 12: client secret tidak di repositori
- kontrol 13: secure storage

## 1. SBOM (Software Bill of Materials)

- **Format:** CycloneDX 1.5 (JSON), dibuat dari lockfile (`package-lock.json`). Isinya sama dengan yang dipasang `npm ci` di server.
- **Lokasi:** `docs/keamanan-satusehat/sbom/backend.cdx.json` dan `frontend.cdx.json`.
- **Cara membuat ulang** (setiap rilis, atau setelah dependensi berubah):

  ```bash
  cd backend  && npm sbom --sbom-format cyclonedx --omit dev --package-lock-only > ../docs/keamanan-satusehat/sbom/backend.cdx.json
  cd frontend && npm sbom --sbom-format cyclonedx --omit dev --package-lock-only > ../docs/keamanan-satusehat/sbom/frontend.cdx.json
  ```

- **CI:** job `keamanan` membuat SBOM otomatis pada setiap push/PR dan menyimpannya sebagai artefak `sbom-cyclonedx` selama 90 hari (`.github/workflows/ci.yml`).
- **Isi per 23 Des 2026:** backend 231 komponen, frontend 316 komponen (dependensi produksi, termasuk dependensi opsional lintas platform).

## 2. Pemindaian kerentanan dependensi (SCA)

| Kapan | Alat | Ambang gagal |
|---|---|---|
| Setiap push / PR (CI job `keamanan`) | `npm audit --omit=dev --audit-level=high` (backend & frontend) | Ada kerentanan **HIGH/CRITICAL** pada dependensi produksi → build gagal |
| Setiap push / PR | `npm audit` lengkap (termasuk dev & tingkat rendah) | Informatif (dicatat di log CI) |
| Mingguan | Dependabot (`.github/dependabot.yml`): PR pembaruan npm backend/frontend/web + GitHub Actions | PR melewati CI lengkap (tes, audit, gitleaks) dan ditinjau sebelum digabung |
| Minimal bulanan & sebelum rilis | `npm audit` manual oleh PIC Keamanan → catat di menu **Asesmen Keamanan & Pentest → Temuan** bila ada | Tenggat sesuai tabel §4 |

**Riwayat perbaikan, 23 Des 2026.** Sebelum perbaikan ada 4 kerentanan HIGH di backend dan 4 di frontend. Setelah perbaikan hasilnya **0** untuk keduanya, termasuk dev (`npm audit`: *found 0 vulnerabilities*).

| Paket | Advisory | Tindakan |
|---|---|---|
| mysql2 ≤ 3.24.6 | GHSA-f763-mv98-7rv9 (SQL injection pada mode `NO_BACKSLASH_ESCAPES`) | Naik ke 3.27.0 |
| engine.io < 6.6.13 | GHSA-v775-f652-7rv6, GHSA-c8pq-854x-25q2 (DoS) | Naik ke 6.6.13 |
| socket.io-adapter 2.5.2–2.5.8 | (rantai ws) | Naik ke 2.5.9 |
| ws 8.0.0–8.22.2 (backend & frontend) | GHSA-37g9-w4hg-h9qr (DoS pong tak terbatas) | Naik ke 8.23.4 |
| engine.io-client (frontend) | (rantai ws) | Naik ke 6.6.9 |
| unzipper ≤ 0.12.4 (via exceljs) | GHSA-2756-j7rr-9464 (Zip Slip) | `overrides` → 0.12.5. Frontend juga memuat build browser ExcelJS (`frontend/src/lib/exceljs.ts`) sehingga unzipper tidak ikut terbundel |

Semua pembaruan bertipe patch/minor. Pembaruan itu diverifikasi dengan suite tes backend lengkap (1.243 tes lolos, 0 gagal), build produksi frontend, serta uji tulis-baca berkas xlsx.

**Regresi yang ditemukan saat penerapan (23 Des 2026) dan pelajarannya.** mysql2 3.25+ tidak lagi mengambil kunci publik RSA server lewat koneksi TCP tanpa enkripsi. Akibatnya, akun MySQL `caching_sha2_password` gagal login setiap kali cache autentikasi server kosong (setelah MySQL restart atau `FLUSH PRIVILEGES`). Di server demo, backend sempat restart berulang ±4 menit setelah MySQL di-restart.

Perbaikan permanen:

- Koneksi DB kini memakai kanal aman: **Unix socket** (`DB_SOCKET`) bila backend & MySQL satu mesin, atau **TLS** (`DB_SSL=true`, opsional `DB_SSL_CA` untuk verifikasi CA).
- Opsi dipakai seragam oleh pool, pekerja, migrasi, dan backup (`backend/src/db/opsi-koneksi.js`).
- `docker-compose.yml` memakai `DB_SSL=true`.
- Tes integrasi `tests/opsi-koneksi-db.test.js` mereproduksi kondisi cache kosong: TCP polos ditolak, TLS berhasil.

Pelajaran prosedural: setiap pembaruan dependensi basis data wajib diuji dengan **restart MySQL** di staging, tidak cukup suite tes saja.

## 3. Pencegahan secret di kode / repositori

1. **Aturan:**
   - Secret (password DB, `APP_KEY`, `JWT_*`, `BACKUP_KEY`, kredensial integrasi) tidak boleh ada di kode atau repositori.
   - `.env` dikecualikan lewat `.gitignore`.
   - `.env.example` hanya berisi placeholder.
2. **Pemindai rahasia:** gitleaks 8.30.1 dengan konfigurasi `.gitleaks.toml`.
   - Aturan bawaan gitleaks berlaku penuh.
   - Pengecualian sempit dan beralasan: vektor uji RFC/dummy di `backend/tests`, server tiruan, nama field snake_case, dan satu kalimat panduan.
   - Berjalan di CI pada setiap push/PR. Biner resmi diunduh dan checksum SHA-256-nya diverifikasi; ada temuan berarti build gagal.
   - Lokal: `gitleaks dir . -c .gitleaks.toml --redact`.
   - **Hasil 23 Des 2026:** `backend/src`, `frontend/src`, `docs`, dan skrip **tidak ada kebocoran**. Satu-satunya temuan di folder kerja adalah `backend/.env` lokal pengembang, yang memang berisi secret dan tidak masuk repositori karena di-`.gitignore`.
3. **Secure storage:**
   - **Kredensial integrasi** (SATUSEHAT client secret, BPJS cons secret/user key, dst.):
     - Disimpan terenkripsi AES-256-GCM di basis data (`integrasi.rahasia`, `backend/src/core/vault.js`), diisi lewat Konsol Super Admin → Integrasi & Kredensial.
     - Nilainya tidak pernah dikembalikan ke browser; yang dikirim hanya status "terisi" dan pratinjau tersamar.
     - Tidak dicatat di log: log SATUSEHAT diminimalkan dan URL disamarkan.
   - **Secret aplikasi:**
     - Environment variable, atau **berkas secret** lewat `<NAMA>_FILE` (Docker/Kubernetes secrets, systemd `LoadCredential`) sehingga nilainya tidak tertulis di `.env`, unit file, atau `docker inspect` (`backend/src/config/load-env.js`).
     - Berkas yang tidak terbaca, atau nilai ganda yang bertentangan, menghentikan start.
   - **Rahasia klien API FHIR:** disimpan sebagai hash (`fhir_api_klien.secret_hash`); nilai polos hanya dikembalikan sekali dalam respons saat klien dibuat.

### 3.1 Penerapan di server demo DMP (23 Des 2026)

- **Lima rahasia aplikasi** (`APP_KEY`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `BACKUP_KEY`, `DB_PASSWORD`) dipindahkan dari `.env` ke berkas terpisah di folder rahasia milik root (folder `0700`, berkas `0600`).
- **Penyaluran ke service:** drop-in `simrs-backend.service.d/kredensial.conf` memakai `LoadCredential=<NAMA>:<berkas>` dan `Environment=<NAMA>_FILE=/run/credentials/simrs-backend.service/<NAMA>`.
  - Systemd menyalin berkas ke ruang kredensial service (hanya terbaca proses service).
  - Aplikasi membaca lewat `<NAMA>_FILE`.
  - Nilai rahasia tidak muncul di `.env`, unit file, atau daftar environment `systemctl show`.
- **Skrip pemeliharaan** (migrasi, enkripsi DB, reset demo) dijalankan lewat pembungkus `systemd-run` yang memberi kredensial yang sama, sehingga tidak perlu menyalin rahasia ke shell.
- **Folder rilis lama:** berkas `.env` di dalamnya dibatasi root `0600`.
- **Bukti:** tangkapan drop-in `kredensial.conf` (berisi path, bukan nilai) dan `grep -c` nama rahasia di `.env` = 0.

**Keterbatasan & langkah ke skor 3:** berkas rahasia tersimpan polos (root-only) di disk. Untuk enkripsi saat tersimpan, gunakan salah satu:

- secret manager/Vault
- systemd ≥ 250 `systemd-creds encrypt` + `LoadCredentialEncrypted` (server demo memakai systemd 249)
- Docker/Kubernetes secrets di atas volume terenkripsi

## 4. Penanganan temuan (pentest, audit dependensi, laporan)

Catat setiap temuan di menu **Asesmen Keamanan & Pentest → Temuan**:

- tingkat
- komponen
- penanggung jawab
- tenggat (otomatis dari tingkat)
- bukti perbaikan
- verifikasi penutupan

| Tingkat | Tenggat perbaikan (KB-01 §10.4, `TENGGAT_HARI`) |
|---|---|
| Kritis | 7 hari kalender |
| Tinggi | 30 hari kalender |
| Sedang | 90 hari kalender |
| Rendah | 180 hari kalender |

**Syarat SATUSEHAT:** sebelum integrasi, laporan pentest (maks. 1 tahun) **tidak boleh** memuat temuan Critical/High/Medium/Low yang belum diperbaiki. Karena itu, semua temuan pentest harus ditutup dan diverifikasi ulang (retest) sebelum laporan diserahkan.
