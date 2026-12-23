# Pembayaran Online — QRIS & Payment Gateway (Midtrans, Xendit, Stripe)

Pasien dapat melunasi tagihan **dari layar kasir** (QRIS tampil di layar / QR tautan halaman
pembayaran) atau **dari portal pasien** (QRIS / diarahkan ke halaman pembayaran penyedia).
Pembayaran yang sudah dikonfirmasi penyedia dicatat lewat **jalur pembayaran kasir yang sama**
— kuitansi bernomor `KW…`, event `pembayaran.dibuat`, jurnal akuntansi otomatis, rekap kasir —
dengan metode **`GATEWAY` ("Pembayaran Online")**.

Semua kredensial diisi **Super Admin** di *Konsol Sistem → Integrasi & Kredensial* (tersimpan
terenkripsi AES-256-GCM, tidak pernah dikirim ke browser, tidak pernah dicatat di log/audit).
Tidak ada yang perlu diubah di `.env`.

| Integrasi | Isian | Metode |
|---|---|---|
| `PG_MIDTRANS` | Server Key, URL publik, acquirer QRIS, saluran Snap, masa berlaku | QRIS (Core API) · Halaman Snap (VA, e-wallet, kartu, QRIS lain) |
| `PG_XENDIT` | Secret API Key, Webhook Verification Token, URL publik, saluran, masa berlaku | QRIS (Payments API v3) · Payment Session (halaman bayar) |
| `PG_STRIPE` | Secret/restricted key, Signing secret webhook, URL publik, masa berlaku | Stripe Checkout (kartu; QRIS bila disetujui Stripe) |

**Mode integrasi**: *Development* = sandbox/mode uji, *Produksi* = live. URL API penyedia
**tertanam di kode** sesuai mode (tidak bisa diubah dari UI → tidak bisa dibelokkan ke host lain).
Xendit & Stripe menolak kunci yang tidak sesuai mode (mis. kunci live di mode Development).

## Alur

```
 Kasir / Portal pasien
   │  POST /payment-gateway/tagihan/:id   { provider, metode }      (portal: /portal/pembayaran-online/tagihan/:id)
   ▼
 SIMRS  ── kunci tagihan (FOR UPDATE) ── nominal = SISA tagihan (dihitung server, bukan dari klien)
   │      satu transaksi aktif per tagihan; buka ulang dialog = QR/tautan yang sama
   │      baris pembayaran_online dibuat (MENUNGGU, order_id SIMRS-<tagihan>-<waktu>-<acak>)
   ▼
 API penyedia (di luar transaksi DB) ── QRIS (qr_string / gambar QR) atau URL halaman pembayaran
   │
   │   pasien membayar di aplikasi m-banking / e-wallet / halaman penyedia
   ▼
 Penyedia ──► POST /api/v1/payment-gateway/webhook/<midtrans|xendit|stripe>
                 1. verifikasi tanda tangan / token (constant-time)  → salah = 401
                 2. cari transaksi (order_id buatan SIMRS / ref penyedia) → bukan milik SIMRS = 200 diabaikan
                 3. AMBIL ULANG status resmi dari API penyedia (defense in depth)
                 4. putuskan(): sudah tercatat → abaikan (idempoten)
                                nominal ≠ / mata uang ≠ IDR → PERLU_TINJAU
                                tagihan sudah lunas / sisa kurang → PERLU_TINJAU (refund manual)
                                sah → bayarDalamTransaksi(metode GATEWAY) → kuitansi + event + jurnal
                 5. socket "pembayaran-online:update" ke kasir:all → dialog kasir menutup & mencetak kuitansi
 Cadangan: layar kasir/portal mem-polling status (server membatasi cek ke penyedia ≥ 4 detik/transaksi);
           pekerja latar tiap 60 detik memeriksa transaksi yang lama tidak dicek & yang kedaluwarsa
           (cek penyedia dulu → bila masih menunggu dihentikan di penyedia → KEDALUWARSA).
```

Status transaksi: `MENUNGGU → DIBAYAR | KEDALUWARSA | DIBATALKAN | GAGAL | PERLU_TINJAU`.
Dana yang masuk setelah transaksi dibatalkan/kedaluwarsa **tetap dicatat** bila tagihan masih
punya sisa (uang sudah diterima); bila tidak, ditandai `PERLU_TINJAU`.

## Uji lokal dengan server tiruan (hanya DEV/QA)

URL provider tertanam di kode. Untuk menguji alur bayar + webhook tanpa akun sandbox, jalankan
`backend/scripts/mock-integrasi/server.js` dan backend dengan `INTEGRASI_IZINKAN_LOKAL=true INTEGRASI_TIRUAN_URL=http://127.0.0.1:4990`
(`core/url-guard.js#alihkanUjiLokal`: hanya loopback, hanya host Midtrans/Xendit/Stripe, diabaikan & server menolak start bila
`NODE_ENV=production`). `POST /__bayar {provider, order_id}` di server tiruan menandai lunas dan mengirim webhook bertanda tangan.

## Setup per penyedia

URL webhook selalu `https://<URL publik SIMRS>/api/v1/payment-gateway/webhook/<penyedia>` dan
ditampilkan (dengan tombol *Salin*) di kartu integrasi. URL publik harus bisa dijangkau dari
internet (produksi wajib `https://`, host publik). Untuk uji lokal pakai terowongan (ngrok,
Cloudflare Tunnel) — tanpa webhook pun status tetap terbarui lewat polling selama layar terbuka.

### Midtrans
1. Daftar di <https://dashboard.midtrans.com> (sandbox: <https://dashboard.sandbox.midtrans.com>).
2. *Settings → Access Keys* → salin **Server Key** (sandbox diawali `SB-Mid-server-`). Client Key tidak dipakai.
3. *Settings → Payment → Notification URL* → isi URL webhook `…/webhook/midtrans`.
4. Untuk QRIS di layar (Core API) minta Midtrans mengaktifkan **QRIS** pada akun; acquirer `gopay` (default) atau `airpay shopee`.
5. Untuk halaman pembayaran aktifkan **Snap**; batasi saluran lewat isian *Saluran Snap* (mis. `other_qris,bca_va,bni_va,bri_va,gopay,shopeepay`) atau kosongkan.
6. Uji sandbox: <https://docs.midtrans.com/docs/testing-payment-on-sandbox> (simulator QRIS/VA).

### Xendit
1. *Dashboard → Settings → API Keys* → buat **Secret Key** dengan izin *Money-in: Write* (mode uji `xnd_development_…`, live `xnd_production_…`).
2. *Settings → Webhooks* → salin **Webhook Verification Token**; daftarkan URL `…/webhook/xendit` untuk event **Payments** (`payment.capture`, `payment.failure`) dan **Payment Session** (`payment_session.completed`, `payment_session.expired`).
3. Aktifkan saluran QRIS / VA / e-wallet di *Activate payment methods*.
4. URL publik wajib `https://` agar halaman kembali (success/cancel return URL) dipakai.
5. Uji: mode uji menyediakan *Simulate payment* (`POST /v3/payment_requests/{id}/simulate`) atau tombol simulasi di dashboard.

### Stripe
1. *Developers → API keys* → **Secret key** (`sk_test_…`) atau **restricted key** (`rk_…`, izin tulis *Checkout Sessions*, baca *Balance*).
2. *Developers → Webhooks → Add endpoint* → URL `…/webhook/stripe`, event `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired` → salin **Signing secret** (`whsec_…`).
3. **URL publik wajib** (success/cancel URL Checkout). Masa berlaku minimal 30 menit (aturan Stripe).
4. Versi API dipatok `Stripe-Version: 2026-10-28.endive`. Metode yang tampil di Checkout mengikuti *Settings → Payment methods* di dashboard.
5. Uji: kartu uji `4242 4242 4242 4242` atau Stripe CLI `stripe trigger checkout.session.completed`.

Setelah mengisi, tekan **Uji koneksi** (memanggil endpoint ringan penyedia dengan kunci tersimpan dan memeriksa kelengkapan isian).

## Hak akses & menu

| Aksi | Izin |
|---|---|
| Lihat opsi, status, daftar, gambar QR | `kasir.lihat` |
| Buat transaksi, cek paksa, batalkan | `kasir.bayar` |
| Atur kredensial | `sistem.integrasi` (Super Admin) |

Menu *Keuangan → Pembayaran Online* (`/kasir/pembayaran-online`): pemantauan, cek status,
batal, cetak kuitansi, dan daftar **perlu ditinjau**. Tombol **Bayar online / QRIS** ada di
drawer tagihan kasir. Akses tagihan mengikuti aturan akses kunjungan (sama dengan modul billing).
Di portal, pasien hanya melihat/membayar tagihan miliknya (FINAL/LUNAS).

Pembayaran yang dimulai pasien dari portal dicatat atas nama akun teknis
`sistem.pembayaran-online` (nonaktif, tanpa izin, tidak bisa login) karena kolom kasir wajib diisi.

## Akuntansi

Metode `GATEWAY` → pemetaan `KAS.GATEWAY` → akun **1-1121 Kas Transit Payment Gateway**
(migrasi 180 menambahkannya pada bagan akun yang sudah ada; bila pemetaan belum ada, jatuh ke
`KAS.QRIS`). Dana mengendap di saldo penyedia sampai settlement (Xendit QRIS T+1, Stripe QRIS
s.d. T+4, Midtrans sesuai kontrak); saat dana masuk rekening bank, catat **transfer kas-bank**
dari 1-1121 ke rekening bank (dikurangi biaya MDR sebagai beban administrasi bank).
Rekonsiliasi: cocokkan `order_id` / `referensi` kuitansi (`<PENYEDIA>:<ref>`) dengan laporan settlement.

## Keamanan

- **Rahasia**: hanya di brankas integrasi; tidak ada di `.env`, kode, log, audit, atau respons API (UI hanya "Terisi ••••1234").
- **Nominal** selalu dari server (sisa tagihan terkunci); isian nominal dari klien diabaikan.
- **Webhook** (publik, tanpa cookie → dikecualikan dari header CSRF seperti WS RS BPJS & LIS):
  - Midtrans `signature_key = SHA512(order_id + status_code + gross_amount + ServerKey)` dibandingkan constant-time.
  - Xendit header `x-callback-token` dibandingkan constant-time (hash SHA-256 kedua sisi).
  - Stripe `Stripe-Signature`: HMAC-SHA256 atas **body mentah** (`t.` + body), hanya skema `v1`, toleransi 5 menit (anti replay), constant-time. Body mentah disimpan `express.json({ verify })` khusus path webhook.
  - Isi webhook **tidak dipercaya**: status & nominal selalu diambil ulang dari API penyedia memakai kredensial server.
  - Idempoten: `pembayaran_online.pembayaran_id` UNIQUE, kunci baris tagihan → transaksi; webhook ganda/bersamaan tidak mencatat dobel (diuji E2E).
  - Batas laju 300 notifikasi/menit/IP; body maks 256 KB; webhook terakhir disimpan **tanpa** field tanda tangan/token.
  - Opsional: batasi IP sumber di reverse proxy (Midtrans: <https://docs.midtrans.com/docs/ip-address>, Stripe: <https://docs.stripe.com/ips>).
- **Pembuatan transaksi** dibatasi 10/menit per pengguna/pasien + `Idempotency-Key` (kasir) + satu transaksi aktif per tagihan.
- **Host respons** (gambar QR, halaman bayar) diperiksa terhadap daftar host resmi penyedia; respons provider yang lain ditolak.
- **CSP frontend tidak diubah**: QRIS dirender sendiri dari `qr_string` (library `qrcode` yang sudah ada), gambar QR Midtrans diproksikan server, halaman pembayaran dibuka sebagai navigasi biasa (bukan Snap.js/Stripe.js/iframe).
- Halaman kembali `/portal/pembayaran-selesai` tidak membaca parameter URL — status hanya dari server.
- Socket `kasir:all` hanya membawa `{ id, tagihan_id, status }` (tanpa data pasien).
- Pembayaran `GATEWAY` yang dibatalkan kasir (koreksi) → transaksi online menjadi `PERLU_TINJAU` (refund dilakukan manual di dashboard penyedia).

## Batasan

- **Stripe & Indonesia**: per Nov 2026 Indonesia berstatus **Preview** di <https://stripe.com/global>
  (pendaftaran lewat tim sales, bukan sign-up biasa); QRIS di Stripe juga **Preview** dan
  *approval required* (lokasi bisnis ID/US). IDR didukung sebagai mata uang (2 desimal di Stripe,
  harga harus bulat .00). Bila akun RS tidak memenuhi syarat, gunakan Midtrans/Xendit.
- QRIS maksimal **Rp10.000.000 per transaksi** (ketentuan QRIS, juga batas Xendit/Stripe) — di atas itu gunakan halaman pembayaran (VA/kartu) atau kasir.
- Midtrans Core API QRIS mengembalikan **URL gambar QR** (respons dokumentasi tidak menjamin `qr_string`); SIMRS memakai `qr_string` bila ada, selain itu gambar diproksikan.
- Snap Midtrans: transaksi baru ada di Midtrans setelah pasien memilih saluran; status sebelum itu "menunggu".
- Refund & pembayaran sebagian online tidak diotomasi — transaksi selalu sebesar sisa tagihan; refund dilakukan di dashboard penyedia lalu koreksi kuitansi di kasir.
- Header idempotensi Xendit tidak dipakai (tidak terdokumentasi pada referensi yang diperiksa); duplikasi dicegah oleh `order_id` unik & satu transaksi aktif per tagihan.
- Tidak ada panggilan nyata ke sandbox saat pengembangan (belum ada kredensial) — adapter diuji dengan `fetch` tiruan; lakukan uji sandbox sebelum go-live.

## Pengujian

```bash
cd backend
node --test tests/payment-gateway.test.js        # unit: tanda tangan 3 penyedia, adapter (fetch tiruan), idempotensi, nominal
# E2E (database UJI saja — bukan database kerja):
DB_PORT=3307 DB_NAME=simrs_pg_uji PG_E2E=1 node --test tests/payment-gateway-e2e.test.js
```

## Referensi (diperiksa November 2026)

Midtrans
- Otorisasi: <https://docs.midtrans.com/docs/api-authorization-headers>
- QRIS Core API: <https://docs.midtrans.com/reference/qris>
- Snap backend: <https://docs.midtrans.com/reference/backend-integration> · parameter: <https://docs.midtrans.com/reference/request-body-json-parameter> · <https://docs.midtrans.com/docs/snap-advanced-feature>
- Notifikasi & signature: <https://docs.midtrans.com/docs/https-notification-webhooks>
- Status: <https://docs.midtrans.com/reference/get-transaction-status> · Expire: <https://docs.midtrans.com/reference/expire-transaction>
- Custom expiry: <https://docs.midtrans.com/reference/custom-expiry-object> · Idempotency: <https://docs.midtrans.com/reference/api-headers>
- Produksi: <https://docs.midtrans.com/docs/switching-to-production-mode> · IP: <https://docs.midtrans.com/docs/ip-address>

Xendit
- Create payment request (v3, `api-version: 2024-11-11`): <https://docs.xendit.co/apidocs/create-payment-request>
- Get / cancel: <https://docs.xendit.co/apidocs/get-payment-request> · <https://docs.xendit.co/apidocs/cancel-payment-request>
- Payment webhook: <https://docs.xendit.co/apidocs/payment-webhook-notification>
- Payment Session: <https://docs.xendit.co/apidocs/create-session> · <https://docs.xendit.co/apidocs/get-session> · <https://docs.xendit.co/apidocs/cancel-session> · webhook <https://docs.xendit.co/apidocs/webhook-notification-sent-defined-webhook-url-updates-payment-session>
- Migrasi Invoice → Payment Session: <https://docs.xendit.co/docs/migrate-to-payment-session>
- Webhook & token: <https://docs.xendit.co/docs/handling-webhooks> · <https://docs.xendit.co/apidocs/webhook-behavior>
- QRIS: <https://docs.xendit.co/docs/qris> · simulasi: <https://docs.xendit.co/apidocs/simulate-payment-test-mode>

Stripe
- Checkout Session: <https://docs.stripe.com/api/checkout/sessions/create> · expire <https://docs.stripe.com/api/checkout/sessions/expire>
- Webhook & verifikasi manual: <https://docs.stripe.com/webhooks> · jenis event <https://docs.stripe.com/api/events/types>
- Versi API: <https://docs.stripe.com/api/versioning>
- Mata uang (IDR): <https://docs.stripe.com/currencies>
- QRIS (preview): <https://docs.stripe.com/payments/qris> · <https://docs.stripe.com/payments/qris/accept-a-payment>
- Ketersediaan negara: <https://stripe.com/global> · IP: <https://docs.stripe.com/ips>

## Bank host-to-host standar SNAP BI (VA & QRIS) — paket F1 (N3-11)

Integrasi `PG_SNAP_BI` (Konsol Sistem → Integrasi) memakai kerangka yang sama (metode baru `VA`; QRIS MPM dinamis).
Base URL, prefix path, & path query QRIS **dapat dikonfigurasi** (tiap bank menerapkan SNAP dengan prefix berbeda);
bawaan = path standar SNAP (`/v1.0/access-token/b2b`, `/v1.0/transfer-va/create-va|status|delete-va`,
`/v1.0/qr/qr-mpm-generate|query|cancel`). Keamanan keluar: token B2B `SHA256withRSA(privat RS, clientId|X-TIMESTAMP)`,
setiap layanan `HMAC_SHA512(client_secret, METHOD:path:token:sha256(minify(body)):X-TIMESTAMP)`, `X-EXTERNAL-ID` unik.

Notifikasi bank → SIMRS: daftarkan `https://<URL publik>/api/v1/payment-gateway/webhook/snap` di bank (bank menambahkan
`/v1.0/access-token/b2b`, `/v1.0/transfer-va/payment`, `/v1.0/qr/qr-mpm-notify`). Token B2B diterbitkan SIMRS setelah
tanda tangan RSA bank diverifikasi dengan kunci publik bank; tiap notifikasi diverifikasi HMAC (`callback_client_secret`),
X-TIMESTAMP ±5 menit, `X-EXTERNAL-ID` ganda per hari → 409. Isi notifikasi hanya pemicu: status & nominal diambil ulang
dari API status bank lalu `terapkanStatus()` (idempoten). Uji: `scripts/mock-integrasi/f1-tiruan.js` (bank tiruan),
`tests/snap-edc-f1.test.js`.

## EDC / ECR kasir (N3-11)

Menu Keuangan → Terminal EDC (`edc.kelola`). Dialog bayar kasir (debit/kredit/QRIS) menampilkan **Kirim ke EDC**:
nominal dikirim ke terminal / jembatan ECR (kontrak JSON `HTTP_JSON` atau `TCP_JSON`, lihat
`backend/src/modules/payment-gateway/edc.adapter.js`), kode approval diterima otomatis lalu pembayaran dicatat lewat
`bayarDalamTransaksi` (referensi `EDC:<approval>/<rrn>`). Terminal harus di jaringan lokal RS. Batas waktu/putus setelah
terkirim → TIDAK PASTI: kasir cek struk lalu konfirmasi kode approval atau batalkan. Input approval manual tetap tersedia.
Protokol ECR bank bersifat proprieter → diperlukan jembatan ECR sesuai kontrak di atas (asumsi).
