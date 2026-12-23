# Arsitektur Jaringan, Port & Pembatasan Akses — SIMRS v2

Dokumen teknis untuk SATUSEHAT Security Self-Assessment (template **Vendor On-Premises**):

- kontrol 4: pembatasan akses berbasis IP (allowlist)
- kontrol 5: least privilege komunikasi jaringan
- kontrol 6: pemisahan environment

Rujukan kode ada di setiap bagian. Semua perilaku yang ditulis di sini sudah diuji otomatis di `backend/tests/keamanan-satusehat.test.js`, kecuali bagian yang ditandai *(konfigurasi server)*.

---

## 1. Topologi

```
 Pengguna (LAN RS / VPN)                     Sistem eksternal (internet)
        │ HTTPS 443                           ▲ HTTPS 443 keluar (SATUSEHAT, BPJS, dst.)
        ▼                                     │
 ┌─────────────────────────┐                  │
 │ Reverse proxy TLS       │  ← WAJIB di produksi (nginx / Caddy / Cloudflare Tunnel)
 │ (menambah IP klien ke   │
 │  X-Forwarded-For)       │
 └───────────┬─────────────┘
             │ HTTP 3000 (jaringan internal / 127.0.0.1)
             ▼
 ┌─────────────────────────┐
 │ Frontend Next.js        │  meneruskan /api/v1, /files, /socket.io ke backend
 └───────────┬─────────────┘
             │ HTTP 4000 (jaringan internal)
             ▼
 ┌─────────────────────────┐        ┌──────────────────────┐
 │ Backend API (Node.js)   │──3306─▶│ MySQL 8.4 (InnoDB)   │
 │ REST + Socket.IO        │──6379─▶│ Redis (opsional,     │
 └─────────────────────────┘        │  multi-instans)      │
                                    └──────────────────────┘
```

## 2. Daftar port & protokol

| Komponen | Port / protokol | Arah & sumber yang diizinkan | Keterangan |
|---|---|---|---|
| Reverse proxy | 443/TCP HTTPS (80 hanya redirect ke 443) | Masuk dari LAN RS / VPN (atau internet bila RS memutuskan, dengan pembatasan IP admin aktif) | Satu-satunya port yang dibuka untuk pengguna |
| Frontend Next.js | 3000/TCP HTTP | Hanya dari reverse proxy | `docker-compose.yml` mem-publish port ini. Di produksi, bind ke `127.0.0.1` atau tutup dengan firewall |
| Backend API | 4000/TCP HTTP | Hanya dari frontend (dan Prometheus untuk `/metrics`) | Compose memakai `expose` saja (tidak di-publish) |
| MySQL | 3306/TCP | Hanya dari backend (dan host backup) | Compose tidak mem-publish (baris `ports` dikomentari) |
| Redis | 6379/TCP | Hanya dari backend | Opsional, hanya untuk mode multi-instans |
| Keluar: SATUSEHAT, BPJS (VClaim/Antrean/Apotek/E-Klaim), WhatsApp, email, payment gateway | 443/TCP HTTPS | Backend → internet | Hanya integrasi yang diaktifkan di Konsol Super Admin → Integrasi & Kredensial. URL tujuan diperiksa penjaga SSRF (`backend/src/core/url-guard.js`) |
| Keluar: SIEM (opsional) | 6514/TCP syslog TLS (bawaan), 514/TCP syslog, atau HTTPS webhook | Backend → server SIEM RS | `backend/src/modules/keamanan/siem.js` |
| Keluar: NTP | 123/UDP | Server → NTP | Jam server wajib sinkron (token 2FA, audit) *(konfigurasi server)* |

Tidak ada port lain yang dibuka aplikasi. Socket.IO (realtime) berjalan di atas koneksi HTTPS yang sama (`/socket.io/`).

### Endpoint masuk mesin-ke-mesin

Endpoint ini tidak memakai cookie sesi. Masing-masing diautentikasi per request (lihat `backend/src/middlewares/security.js`):

| Endpoint | Pemanggil | Autentikasi |
|---|---|---|
| `/api/v1/bpjs/ws-rs/*` | Server BPJS (Antrean Online) | Token `x-token` |
| `/api/v1/fhir/oauth/token`, `/api/v1/fhir/r4/*` | Klien API FHIR | OAuth2 *client credentials* + daftar IP per klien (`fhir_klien.ip_izin`) |
| `/api/v1/payment-gateway/webhook/*` | Penyedia pembayaran | Tanda tangan / token per request |
| `/api/v1/notifikasi/wa/webhook`, `/gateway-masuk` | WhatsApp Cloud API / gateway | `X-Hub-Signature-256` / token header |
| `/api/v1/lis/hasil` | Alat/LIS laboratorium | Tanda tangan HMAC per request |
| `/api/v1/tpa/webhook/*` | TPA / asuransi | HMAC per request |
| `/api/v1/perangkat/nurse-call/event` | Perangkat nurse call | Token (+ HMAC) |
| `/metrics` | Prometheus | Token ≥ 24 karakter dan/atau IP TCP asli (`METRICS_IZIN_IP`) |

Hasil sapuan 23 Des 2026: dari 2.732 rute API, semua yang tidak terdaftar sebagai publik menolak request tanpa sesi (401). Rinciannya ada di [PRA-PENTEST-INTERNAL.md](PRA-PENTEST-INTERNAL.md).

## 3. Pembatasan akses berbasis IP (allowlist)

Aplikasi menyediakan tiga lapis pembatasan:

1. **Akun ber-hak tinggi.** Menu: Konsol Super Admin → Keamanan → *Pembatasan IP Akun Admin*.
   - **Isi:** daftar alamat IPv4/IPv6 atau CIDR, maksimal 50 entri. Kosong berarti tidak dibatasi.
   - **Berlaku untuk:** peran dengan level ≥ ambang. Pilihan: Super Admin (100), Admin RS ke atas (80, bawaan), manajemen (60), atau **semua akun petugas** (level ≥ 1, sehingga seluruh akses aplikasi petugas hanya dari jaringan yang diizinkan). Portal pasien memakai autentikasi terpisah dan tidak terpengaruh.
   - **Saat login:** dari IP di luar daftar, login ditolak `403 IP_TIDAK_DIIZINKAN` dan sesi tidak dibuat.
   - **Sesi yang sudah aktif:** ditolak juga pada request berikutnya. Perubahan daftar langsung berlaku karena cache kebijakan dikosongkan saat disimpan.
   - **Pencatatan:** penolakan dicatat sebagai event keamanan `LOGIN_ADMIN_IP_DITOLAK` / `AKSES_ADMIN_IP_DITOLAK` (keparahan 4) dan diteruskan ke SIEM bila aktif.
   - **Pengaman salah konfigurasi:**
     - Daftar yang tidak memuat IP penyimpan ditolak, agar admin tidak mengunci dirinya sendiri.
     - Entri loopback (`127.0.0.0/8`, `::1`) ditolak.
     - Penyimpanan ditolak bila backend melihat penyimpan sebagai loopback, yang berarti reverse proxy belum meneruskan IP klien.
   - **Pemulihan darurat:** jalankan backend dengan `ADMIN_IP_IZIN_ABAIKAN=true` (perlu akses server), perbaiki daftarnya, lalu hapus variabel itu.
   - **Kode:** `backend/src/core/ip-izin.js`, `backend/src/middlewares/auth.js`, `backend/src/modules/auth/auth.service.js`.
2. **Klien API FHIR.** Setiap klien punya daftar IP sendiri (menu Klien API FHIR).
3. **Metrik Prometheus:** `METRICS_IZIN_IP`.

Di tingkat jaringan *(konfigurasi server)*, RS dapat menambahkan aturan firewall / security group agar port 443 hanya menerima LAN RS dan VPN.

### 3.1 Syarat wajib: reverse proxy yang meneruskan IP klien

Backend memakai `req.ip` dari Express dengan `trust proxy` = `TRUST_PROXY`. Nilai bawaannya `1`, yaitu entri paling kanan `X-Forwarded-For`.

Proxy rewrite Next.js **tidak menambahkan** IP klien ke `X-Forwarded-For`. Header dari klien diteruskan apa adanya, dan baru diisi alamat soket bila header itu kosong. Ini diuji 23 Des 2026 dengan build produksi Next.js proyek ini (`next start` + server gema):

| Request ke Next.js | `X-Forwarded-For` yang diterima backend |
|---|---|
| tanpa header | *(tidak ada)* → `req.ip` = alamat host Next.js (`::1`) |
| `X-Forwarded-For: 10.99.0.1` (dipalsukan klien) | `10.99.0.1` (diteruskan apa adanya) |

Akibatnya, bila port Next.js diekspos langsung ke pengguna tanpa reverse proxy, IP klien **tidak dapat dipercaya**. Ini berlaku untuk log, rate limit per IP, dan pembatasan IP admin. Karena itu di produksi wajib ada reverse proxy yang **menambahkan** atau **menimpa** `X-Forwarded-For` dengan IP klien yang sebenarnya:

**nginx (satu proxy di depan Next.js):**

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;   # TIMPA: buang header palsu dari klien
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;           # Socket.IO
    proxy_set_header Connection "upgrade";
}
```

`TRUST_PROXY=1` (bawaan).

**Caddy:** `reverse_proxy 127.0.0.1:3000`. Caddy menambahkan IP klien di ujung kanan `X-Forwarded-For`. `TRUST_PROXY=1`.

**Cloudflare Tunnel (`cloudflared` → Next.js):** Cloudflare menambahkan IP klien di ujung kanan. `TRUST_PROXY=1`. Konfigurasi ini dipakai server demo.

**Cloudflare (proxy) → nginx → Next.js:** di nginx aktifkan modul `real_ip`, misalnya:

```nginx
set_real_ip_from <rentang IP Cloudflare>;
real_ip_header CF-Connecting-IP;
proxy_set_header X-Forwarded-For $remote_addr;
```

`TRUST_PROXY=1`.

Opsi `TRUST_PROXY` lain:

- Angka 2 dan seterusnya, bila ada dua proxy yang sama-sama menambahkan entri.
- Daftar IP/CIDR proxy tepercaya, misalnya `loopback, 10.0.0.0/8`.
- `TRUST_PROXY=true` **ditolak** saat start, karena membuat IP klien bisa dipalsukan.

**Verifikasi sebelum mengaktifkan pembatasan IP:**

1. Login dari dua perangkat yang IP-nya berbeda.
2. Buka Keamanan & Audit → *Riwayat login*. Kolom IP harus menunjukkan alamat kedua perangkat, bukan `127.0.0.1` / `::1` / IP proxy.
3. Kirim satu percobaan login gagal dengan header palsu: `curl -X POST https://<host>/api/v1/auth/login -H "Content-Type: application/json" -H "X-Requested-With: simrs" -H "X-Forwarded-For: 1.2.3.4" -d '{"username":"uji-ip","password":"salah"}'`. Di *Riwayat login* (filter gagal), baris tersebut **tidak boleh** ber-IP `1.2.3.4`; IP yang tercatat harus IP perangkat pengirim.

## 4. Least privilege komunikasi jaringan

- **Port:** hanya port pada tabel bagian 2. MySQL dan Redis tidak di-publish (lihat `docker-compose.yml`).
- **Koneksi keluar:** hanya ke integrasi yang diaktifkan. Setiap URL diperiksa penjaga SSRF, yang menolak alamat privat/loopback/metadata cloud kecuali diizinkan eksplisit untuk pengujian. Di produksi, pengecualian itu dilarang (`INTEGRASI_IZINKAN_LOKAL=true` ditolak saat `NODE_ENV=production`).
- **CORS:** hanya origin di `CORS_ORIGINS`. Origin lain tidak mendapat header `Access-Control-Allow-Origin` (sudah diuji).
- **Header HTTP backend:** CSP `default-src 'none'`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: no-referrer`, CORP `same-site`, tanpa `X-Powered-By`, dan HSTS bila `COOKIE_SECURE=true`.
- **Akun database:** pakai akun dengan hak minimum (lihat `docs/KEAMANAN.md` §6 "User database berhak minimal"), bukan `root`.

## 5. Pemisahan environment (production / staging / development)

| Aspek | Production | Staging / UAT | Development |
|---|---|---|---|
| `NODE_ENV` | `production` | `production` | `development` |
| Basis data | DB produksi RS | DB terpisah (nama/host berbeda) | DB lokal pengembang |
| Data | Data nyata | Data sintetis / demo / hasil anonimisasi | Data demo (`npm run db:demo`) |
| Kunci (`APP_KEY`, `JWT_*`, `BACKUP_KEY`) | Unik produksi | Unik staging | Unik lokal |
| Mode integrasi | `PROD` (endpoint produksi) | `DEV` (sandbox SATUSEHAT/BPJS) | `DEV` / server tiruan |

Mekanisme di aplikasi:

- Seeder demo **menolak** berjalan bila `NODE_ENV=production`, dan menolak DB yang berisi data non-demo (`backend/database/seeds/demo.js`).
- Integrasi memiliki mode `DEV`/`PROD` per sistem eksternal.
- Pengalihan ke server tiruan dilarang di produksi.
- Prosedur organisasi diatur dalam *SOP Pemisahan Environment & Penggunaan Data* (`05-SOP-Pemisahan-Environment-dan-Penggunaan-Data.pdf`).

## 6. Penerapan acuan: server demo DMP (`demo-simrs.dania.id`)

Konfigurasi ini diterapkan dan diverifikasi pada 23 Des 2026. Server ini menjadi acuan instalasi RS dan bukti kontrol SaaS bila DMP menghosting.

| Lapisan | Konfigurasi |
|---|---|
| Masuk dari internet | **Cloudflare Tunnel**: `cloudflared` membuka koneksi keluar ke Cloudflare, sehingga tidak ada port HTTP/HTTPS yang dibuka di server. TLS diterminasi di edge Cloudflare (HSTS 1 tahun). Satu-satunya port yang diteruskan NAT ke server adalah SSH (port publik non-standar) |
| Frontend Next.js | `next start -H 127.0.0.1 -p 3210`, hanya dapat dijangkau `cloudflared` di mesin yang sama |
| Backend API | `HOST=127.0.0.1`, port 4210, ditambah aturan iptables `! -i lo --dport 4210 -j DROP` |
| MySQL | `bind_address=127.0.0.1`. Backend tersambung lewat **Unix socket** (`DB_SOCKET`), tanpa TCP |
| Layanan lain | Simulator integrasi demo, exim (surel lokal) hanya `127.0.0.1`. coturn (video telekonsultasi) pada IP privat container dengan autentikasi rahasia bersama dan larangan relay ke rentang privat |
| SSH | fail2ban (jail `sshd`: 5 gagal / 10 menit → blokir 1 jam). Server melihat IP publik asli. Rencana: autentikasi kunci saja (LAPORAN-PENTEST-DEMO P-05) |
| IP klien | `TRUST_PROXY=1` (satu proxy: Next.js). `X-Forwarded-For` palsu dari klien **tidak** tercatat; IP yang tercatat adalah IP asli dari Cloudflare (diuji, §3.1 langkah 3) |
| Rahasia aplikasi | Diberikan systemd `LoadCredential` dari berkas root-only, bukan `.env` (MANAJEMEN-KERENTANAN §3.1) |
| Data tersimpan | DB terenkripsi; unggahan, backup & baseline di brankas gocryptfs (ENKRIPSI-AT-REST §4.2) |

**Bukti yang dilampirkan:**

- keluaran `ss -ltn`: semua layanan di `127.0.0.1` kecuali SSH
- `iptables -S`
- hasil pindai port publik: hanya port SSH yang sampai ke server

Rinciannya ada di `LAPORAN-PENTEST-DEMO.md` §5.
