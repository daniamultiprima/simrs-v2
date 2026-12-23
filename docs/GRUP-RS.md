# Grup RS / Multi-RS — Arsitektur Federasi (N3-04)

Untuk grup rumah sakit (yayasan, BUMN, RS vertikal satu pengampu) yang ingin **konsolidasi KPI & laporan,
master bersama, SSO, dan rujukan internal** tanpa menggabungkan database.

> **Keputusan arsitektur:** SIMRS v2 **tidak** dijadikan multi-tenant (menambah `rs_id` ke ratusan tabel
> terlalu berisiko bagi integritas & kerahasiaan data). Setiap RS tetap **satu instalasi + satu database**.
> Satu instalasi berperan **HUB grup**, instalasi lain **ANGGOTA**, terhubung lewat **API mesin-ke-mesin (M2M)**
> bertanda tangan. Data pasien tidak pernah dikumpulkan di hub.

Kode: `backend/src/modules/grup-rs/` · migrasi `755`–`759` · UI `frontend/src/features/grup-rs/` ·
menu **Grup RS** (`/grup-rs`, `/grup-rs/master`, `/grup-rs/rujukan`, `/grup-rs/pengaturan`) · SSO `/login/grup` ·
uji `backend/tests/grup-rs.test.js` (dua app dalam satu proses).

```
            ┌──────────────── HUB (instalasi induk) ────────────────┐
            │ registri anggota · dashboard KPI grup · paket master   │
            │ relai rujukan (tanpa isi) · penerbit token SSO         │
            └────▲──────────────┬───────────────▲──────────────┬────┘
   kunci ANGGOTA │ (ga_…)       │ kunci HUB     │              │
   HMAC/permintaan              ▼ (gh_…)        │              ▼
            ┌──────────┐   ┌──────────┐                   ┌──────────┐
            │ RS A      │   │ RS A DB  │      …            │ RS B      │  (tidak ada jalur A ↔ B langsung)
            └──────────┘   └──────────┘                   └──────────┘
```

## 1. Peran instalasi & aktivasi

| Peran | Diatur di | Keterangan |
|---|---|---|
| `NONAKTIF` | bawaan | Instalasi berdiri sendiri. |
| `HUB` | Grup RS → Pengaturan → "Jadikan hub" | Kode RS hub, nama, **URL API publik** hub (`https://…/api/v1`), opsi *hub ikut layanan* (hub juga RS: ikut rujukan & perbandingan KPI) dan *izinkan jaringan privat* (VPN antar-RS). |
| `ANGGOTA` | Grup RS → Pengaturan → "Aktivasi sebagai anggota" | Tempel **paket aktivasi** dari hub. |

Alur registrasi:
1. Admin hub mendaftarkan anggota (kode, nama, URL API, URL web untuk SSO, minta agregat keuangan ya/tidak,
   catatan PKS). Hub membuat **dua kunci simetris 256-bit**: kunci **HUB** (`gh_…`, hub → anggota) dan kunci
   **ANGGOTA** (`ga_…`, anggota → hub), disimpan terenkripsi AES-256-GCM (`core/vault.js`, kunci dari `APP_KEY`).
2. Hub menampilkan **paket aktivasi** `SIMRSGRUP1.<base64url>` **sekali** (berisi kunci rahasia — serahkan lewat
   saluran aman).
3. Admin anggota menempel paket → anggota memanggil hub `POST /m2m/hub/aktivasi` (kunci anggota) → hub memanggil
   balik `GET /m2m/anggota/ping` (kunci hub) → kedua arah terbukti → status **AKTIF** di kedua sisi.
   Gagal → status `MENUNGGU` + galat; aktivasi dapat diulang dengan paket yang sama.

| Aksi (hub) | Efek |
|---|---|
| **Rotasi** (otomatis) | Kunci baru dipasang sebagai "baru" → dikirim ke anggota dengan tanda tangan kunci lama → berhasil: kunci baru berlaku, kunci anggota lama langsung ditolak; kunci hub lama masih diterima anggota **15 menit** (masa tenggang). Gagal: kunci lama tetap. |
| **Terbit ulang** | Untuk kunci bocor / instalasi ulang / setelah dicabut: kunci lama **langsung** tidak berlaku, status `MENUNGGU_AKTIVASI`, paket baru tampil sekali. Anggota yang masih `AKTIF` dengan kunci lama: *Putuskan dari hub* lalu aktivasi dengan paket baru. |
| **Cabut akses** (alasan wajib) | Anggota diberi tahu (best effort), lalu kunci dihapus di hub → semua M2M, SSO, sinkron master & rujukan ke/dari RS itu berhenti. Anggota yang diberi tahu ikut menghapus kuncinya (status `DICABUT`). |
| Anggota **Putus** | Inisiatif anggota; hub diberi tahu & mencabut. |

## 2. Protokol M2M (HMAC per permintaan)

Header: `X-Grup-Kunci` (ID kunci), `X-Grup-Waktu` (detik UNIX, toleransi ±300 dtk — **server wajib sinkron NTP**),
`X-Grup-Nonce` (32 heksa, sekali pakai per kunci, disimpan 10 menit di `grup_m2m_nonce`), `X-Grup-Tanda` =
HMAC-SHA256(rahasia, string-tanda):

```
SIMRS-GRUP-V1\n<METHOD>\n<path+query mulai /grup-rs/m2m/…>\n<waktu>\n<nonce>\n<sha256(body JSON kanonik)>
```

Body kanonik = JSON dengan kunci terurut (`core/audit.js canonicalJson`); GET = string kosong. Path ditandatangani
relatif terhadap `/grup-rs/m2m` sehingga reverse proxy yang menambah awalan tidak mematahkan tanda tangan.

| Endpoint (prefix `/api/v1/grup-rs/m2m`) | Dipanggil | Isi |
|---|---|---|
| `POST /hub/aktivasi` | anggota → hub | `{versi_aplikasi}` → hub ping balik |
| `GET /hub/direktori` | anggota → hub | daftar **kode & nama** RS tujuan rujukan (tanpa URL/kunci/data) |
| `POST /hub/master/laporan` | anggota → hub | ringkasan keputusan paket master |
| `POST /hub/rujukan`, `POST /hub/rujukan/status` | anggota → hub | relai rujukan / status |
| `POST /hub/putus` | anggota → hub | anggota memutuskan diri |
| `GET /anggota/ping` | hub → anggota | identitas minimum |
| `GET /anggota/kpi?periode=YYYY-MM&keuangan=0|1` | hub → anggota | KPI agregat (§3) |
| `POST /anggota/master/paket` | hub → anggota | paket master (§4) |
| `POST /anggota/rujukan/masuk`, `POST /anggota/rujukan/status` | hub → anggota | rujukan (§6) |
| `POST /anggota/rotasi`, `POST /anggota/cabut` | hub → anggota | rotasi kunci / pencabutan |

Kontrol: skema **zod strict** di setiap body/query (field asing → 422), batas laju **per kunci**
(`GRUP_RS_M2M_RATE_LIMIT`, bawaan 300/menit), klien keluar dengan timeout, tanpa mengikuti redirect, batas respons
5 MB, URL diperiksa `core/url-guard.js` (mode PROD: wajib `https://` & alamat publik kecuali *izinkan jaringan
privat*). **Setiap panggilan** masuk & keluar dicatat di `grup_m2m_log` (arah, mitra, kunci, path, status, kode
galat, durasi, request-id — **tanpa body**); penolakan tanda tangan juga ke log keamanan (`GRUP_M2M_DITOLAK`,
diteruskan ke SIEM bila aktif). Perubahan status → `audit_log` berantai.

**Isolasi antar-anggota:** hub mencari kunci per anggota (kunci A tidak berlaku untuk B), anggota hanya mengenal
satu hub, tidak ada endpoint yang memberi anggota akses ke KPI/master/rujukan anggota lain; relai status rujukan
hanya untuk pihak di rute itu (asal boleh BATAL, tujuan boleh DITERIMA/DITOLAK — selain itu 403).

## 3. Konsolidasi KPI & dashboard grup

Pekerja `grup-rs-kpi` (`core/pekerja.js`, ber-kunci lintas instans, tiap `GRUP_RS_KPI_MENIT` menit — bawaan 60)
menarik **bulan berjalan & bulan lalu** dari setiap anggota AKTIF (+ hub bila ikut layanan) ke
`grup_kpi_snapshot`. Tarik manual: tombol *Tarik sekarang* (`grup_rs.lihat`); tarik mundur hingga 12 bulan
(`grup_rs.kelola`, `POST /grup-rs/kpi/tarik {bulan_mundur}`).

Isi KPI (dihitung di RS sumber, **hanya agregat**): kunjungan RJ/IGD/RI & pasien baru; BOR/ALOS/TOI/BTO/NDR/GDR
(rumus RL SIRS lewat data mart `modules/bi`); pendapatan & penerimaan **hanya bila hub meminta DAN anggota
mengaktifkan "Bagikan agregat keuangan"**; klaim JKN per status (belum diajukan, diajukan, pending, dispute, tidak
layak, dibayar, % pending; nilai rupiah hanya bila keuangan); INM (capaian RS bulan itu vs target, PMK 30/2022);
kepatuhan 5 modul SATUSEHAT (SE 971/2026). Respons divalidasi skema di hub — field di luar skema dibuang.

Dashboard (`/grup-rs`): kartu total grup (indikator RI dihitung ulang dari komponen — bukan rerata persentase),
tabel perbandingan antar-RS, **umur data** & tanda *basi* (> 2× interval + 10 menit), galat sinkron, drill-down per
RS (riwayat 12 bulan, rincian INM/SATUSEHAT/klaim). Angka rupiah dibuang server untuk pembaca tanpa
`laporan.keuangan`.

## 4. Master bersama berversi

Hub menyusun paket dari master hub sendiri lalu **menerbitkan** (nomor versi per jenis). Distribusi ke semua anggota
AKTIF (coba ulang 1→60 menit, maks 10×; *Kirim ulang* manual, juga untuk anggota yang baru aktif).

| Jenis | Field yang disinkronkan (daftar putih) | Tidak pernah disentuh |
|---|---|---|
| `OBAT` | nama, generik, jenis (OBAT/ALKES/BMHP), bentuk, kekuatan, satuan, golongan, FORNAS/generik/kronis, **high alert, LASA, tall-man**, ATC, kelas alergi, **AWaRe**, DDD, kelas terapi, VEN, KFA, kode obat BPJS, aktif; opsional **status formularium & restriksi** | harga beli/jual, margin, stok minimum, lead time, GTIN kemasan |
| `LAYANAN` | nama, kategori, ICD-9-CM, baris RL, LOINC, KPTL, modalitas DICOM, aktif; opsional **tarif acuan per kelas** (berlaku + akan berlaku; kelas dicocokkan per kode) | unit layanan lokal, tarif kelas lain |
| `ICD10`, `ICD9CM` | nama tampilan, nama Inggris, aktif — **hanya kode yang sudah ada** (kode baru wajib lewat impor berkas resmi); nama yang diterapkan ditandai `nama_manual` agar tidak tertimpa impor resmi | — |
| `FORM_TEMPLATE` | nama, kategori, berlaku untuk, skema (divalidasi `rme/asesmen.validator.js`), aktif, urutan; skema berubah → versi lama diarsip ke `form_template_versi` & nomor versi naik | isian asesmen lama |

Di anggota (`/grup-rs/master`): paket masuk → **pratinjau perbedaan per item** (BARU / UBAH n field / SAMA /
GALAT) terhadap data lokal → **Terapkan** atau **Tolak (alasan)** per item. Penerapan satu transaksi (galat satu
item → tidak ada yang disimpan), memerlukan izin lokal jenisnya (`master.kelola` / `pengaturan.ubah`), dicatat di
`grup_master_sinkron_log` (sebelum/sesudah), pengaman versi (paket lama tidak menimpa item yang sudah memakai
versi lebih baru), ringkasan dilaporkan ke hub (antre bila hub tak terjangkau). **Data lokal tidak pernah
ditimpa tanpa keputusan pengguna.**

## 5. SSO grup (opsional, NONAKTIF bawaan)

1. Pengguna hub berizin `grup_rs.sso` menekan *Buka* → hub menerbitkan JWT HS256 **60 detik, sekali pakai**
   (`jti`), kunci = HKDF(rahasia kunci HUB milik anggota itu) → token untuk RS A tidak berlaku di RS B. Klaim:
   `iss` kode hub, `aud` kode anggota, `sub`/`usr`/`nama`, `peran` (kode peran hub), `mfa` (sesi hub lolos 2FA).
2. Browser dibuka ke `<url_web anggota>/login/grup#token=…` (fragmen: tidak masuk log server/Referer; dihapus dari
   bilah alamat seketika).
3. Anggota (`POST /grup-rs/sso/masuk`, publik, 20/menit/IP) memverifikasi tanda tangan/iss/aud/umur/jti, lalu
   **pemetaan peran** (Grup RS → Pengaturan → SSO grup): peran hub (opsional per username) → **peran lokal**;
   peran Super Admin/`*` tidak boleh; izin peran ⊆ izin pembuat pemetaan. Setiap pengguna hub mendapat **akun
   bayangan lokal** (`g.<hub>.<username>`, password acak tak diketahui) → jejak audit per orang.
4. **2FA dihormati:** akun lokal ber-2FA → tantangan TOTP lokal, kecuali anggota memilih *percaya 2FA hub* dan sesi
   hub lolos 2FA; pemetaan/kebijakan lokal wajib 2FA tanpa 2FA → ditolak (`WAJIB_2FA_HUB`).
5. Ubah peran/nonaktifkan/hapus pemetaan → sesi akun bayangan dicabut seketika. Login SSO tercatat di `audit_log`
   (`metode: SSO_GRUP`, hub, username hub).

## 6. Rujukan internal grup

Memakai rujukan yang sudah ada (`modules/rujukan`, Permenkes 16/2024). Di RS asal: rujukan KELUAR berstatus
`DIKIRIM` → *Kirim rujukan* ke RS grup → **ringkasan rujukan** dikirim lewat hub. Ringkasan = identitas minimum
untuk pendaftaran/SEP (nama, JK, tanggal lahir, NIK, No. BPJS) + isi klinis rujukan (alasan, kompetensi, diagnosis,
ringkasan klinis, penunjang, terapi, kondisi, transportasi, dokter perujuk). **Tidak dikirim:** alamat, telepon,
No. RM asal, RME lain. Hub hanya meneruskan & menyimpan **rute** (`uid, asal, tujuan, status`), bukan isi.

Di RS tujuan: *Terima* (pilih/cocokkan pasien lokal — kandidat berdasarkan NIK/No. BPJS/nama+tanggal lahir; pasien
rahasia hanya untuk `akses.rahasia`) → rujukan MASUK lokal berstatus DITERIMA dibuat; *Tolak* (alasan). Jawaban
kembali ke RS asal dan memperbarui rujukan aslinya (`DIKIRIM → DITERIMA/DITOLAK`). RS asal boleh *Batalkan* selama
belum dijawab. Pengiriman andal (outbox `grup_rujukan`, pekerja tiap menit, coba ulang 1→60 menit maks 10×, *Kirim
ulang* manual); balapan batal↔terima diselesaikan mengikuti keputusan RS tujuan. Akses detail pasien tertaut
memakai `assertAksesPasien` (pasien rahasia + log akses RM).

## 7. Izin

| Izin | Untuk | Bawaan (migrasi 759 / seeds/izin-peran/grup-rs.js) |
|---|---|---|
| `grup_rs.lihat` | dashboard grup | MANAJEMEN, ADMIN |
| `grup_rs.kelola` | peran hub/anggota, registrasi, kunci, cabut, pemetaan SSO, log M2M | **hanya Super Admin** (`*`) — setara kredensial integrasi |
| `grup_rs.master` | susun/terbit paket (hub), tinjau/terapkan (anggota; + izin lokal jenisnya) | ADMIN |
| `grup_rs.rujukan` | rujukan grup (+ `rujukan.lihat`/`rujukan.kelola`) | DOKTER, PENDAFTARAN, REKAM_MEDIS, ADMIN |
| `grup_rs.sso` | membuka RS anggota lewat SSO | MANAJEMEN |

## 8. Variabel lingkungan

| Variabel | Bawaan | Keterangan |
|---|---|---|
| `GRUP_RS_KPI_MENIT` | 60 | Interval tarik KPI (5–1440) |
| `GRUP_RS_M2M_RATE_LIMIT` | 300 | Permintaan M2M per menit per kunci |

## 9. Uji

```bash
# DB uji kedua (anggota) di MySQL 3307
DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji_grup npm run db:migrate && DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji_grup npm run db:seed
# Hub di thread utama (DB_NAME), anggota di worker_thread (GRUP_DB_ANGGOTA, bawaan <DB_NAME>_grup)
DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/grup-rs.test.js
```

## 10. Asumsi & batasan

- Belum ada standar nasional pertukaran data antar-RS satu grup; protokol M2M adalah desain sendiri (HMAC
  per permintaan, konsep serupa RFC 9421 / AWS SigV4) — wajib di atas HTTPS/VPN.
- Satu anggota hanya terhubung ke satu hub; tidak ada hub bertingkat.
- KPI per bulan kalender; BOR grup memakai Σ TT rerata anggota (aproksimasi bila jumlah TT berubah di tengah
  bulan). Keakuratan bergantung pada data mart BI tiap RS (dihitung otomatis tiap 15 menit/6 jam).
- Kode layanan/obat/ICD dicocokkan per **kode**: grup wajib menyepakati penomoran kode master yang sama.
- SSO memakai URL web anggota yang didaftarkan hub; frontend anggota harus dapat dijangkau peramban pengguna hub.
- Rujukan grup tidak menggantikan SATUSEHAT Rujukan/VClaim — keduanya tetap dikirim lewat modul masing-masing.
