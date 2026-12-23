# Performa Backend & Database (SIMRS v2)

Dokumen ini mencatat **uji volume**, temuan, perbaikan, dan **hasil terukur sebelum/sesudah**
optimasi backend (Express 5 + mysql2 + MySQL 8), serta rekomendasi konfigurasi server produksi.

> Ringkas: masalah terbesar bukan "query kurang cepat" melainkan **indeks yang hilang** di jalur
> yang sangat sering dipakai (daftar/worklist kunjungan memindai seluruh tabel antrean untuk
> SETIAP baris → 46–180 detik per halaman) dan **kebuntuan pool koneksi** yang membuat seluruh
> server macet saat ±20 transaksi bersamaan. Keduanya sudah diperbaiki.

---

## 1. Metode

### 1.1 Data uji berskala rumah sakit

Generator: `backend/scripts/perf/gen-data.mjs` (deterministik, konsisten dengan skema & FK,
nomor dokumen mengikuti format aplikasi, `nomor_urut` disamakan, rantai hash `audit_log` valid).

| Tabel | Baris | Tabel | Baris |
|---|---:|---|---:|
| pasien | 200.000 | tagihan | 930.583 |
| kunjungan (3 tahun) | 954.414 | tagihan_item | 4.632.693 |
| antrean | 752.075 | pembayaran | 299.623 |
| tanda_vital | 1.248.153 | resep / resep_item | 558.002 / 1.336.746 |
| cppt | 1.248.153 | stok_mutasi (FEFO) | 1.354.703 |
| diagnosa | 1.205.227 | order_penunjang / item | 456.490 / 770.752 |
| tindakan | 2.285.651 | hasil_lab | 1.462.977 |
| triase (IGD) | 117.427 | jurnal / jurnal_detail | 613.968 / 1.674.458 |
| audit_log (rantai hash) | 3.060.192 | satusehat_antrian | 930.053 |
| wilayah | 91.599 | icd10 | ±12.000 |

Total ±25 juta baris, ±6 GB. Pemuatan cepat: indeks sekunder & FK tabel besar dilepas selama
insert multi-baris paralel lalu dibangun ulang (diverifikasi identik dengan skema asli) — 10,5 menit.
Invarian diperiksa setelah pemuatan: rantai audit **valid** (3.060.846 baris), jurnal **seimbang**,
stok & saldo kartu stok **tidak pernah negatif** dan stok = saldo mutasi terakhir, No. RM / NIK /
No. registrasi **unik**, total tagihan = Σ item, tidak ada FK yatim.

### 1.2 Alat ukur (`backend/scripts/perf/`)

| Berkas | Fungsi |
|---|---|
| `gen-data.mjs` | generator data volume (opsi `--skala`, `--hari`) |
| `query-counter.mjs` | preload `node --import` — mencatat jumlah query, waktu DB & 3 query terlama **per request** (deteksi N+1) tanpa mengubah kode aplikasi |
| `bench.mjs` + `endpoints.mjs` | latensi p50/p95 (N=30, 2 pemanasan) untuk 96 endpoint baca terpenting |
| `concurrency.mjs` | uji tulis bersamaan (20 klien) + pemeriksaan invarian di DB |
| `ab-query.mjs` | A/B query lama vs baru **bergantian pada kondisi mesin yang sama** |
| `ringkas-log.mjs`, `banding.mjs` | ringkasan log & tabel sebelum/sesudah |

### 1.3 Lingkungan & catatan kejujuran pengukuran

- Laptop dev Windows 11, 16 thread, 16 GB RAM; MySQL 8.4.3 uji (port 3307) dipakai bersama
  beberapa agen lain; **`innodb_buffer_pool_size` = 128 MB** (bawaan, tidak boleh diubah) —
  jauh lebih kecil dari data (6 GB), jadi angka di sini adalah **skenario terburuk** I/O.
- Pengukuran "sesudah" berlangsung saat laptop **berpindah ke baterai** (CPU di-throttle) dan
  Windows Defender memindai berkas data MySQL: endpoint yang kodenya TIDAK diubah ikut melambat
  ±2–5× (lihat baris "kontrol" di §3). Karena itu disertakan **uji A/B query** (§3.2) yang
  menjalankan query lama & baru bergantian pada kondisi yang sama — angka itu yang paling adil.

---

## 2. Temuan utama & perbaikan

### 2.1 Indeks yang hilang di jalur panas (migrasi `580`–`582`, idempoten)

| # | Indeks | Masalah sebelum | Dampak |
|---|---|---|---|
| 1 | `antrean (kunjungan_id, jenis)` | Subquery `antrean_kode` di SETIAP baris daftar kunjungan, detail kunjungan, `mulai/pulang/batal` (… `FOR UPDATE`!) memindai seluruh antrean (750 rb) | daftar kunjungan hari ini 46–180 dtk → ±30 ms; worklist RI aktif > 120 dtk (timeout) → ±0,1 dtk; transaksi pulang/batal tidak lagi mengunci seluruh tabel antrean |
| 2 | `kunjungan (status, jenis, waktu_daftar)` + query memakai `status IN (aktif…)` | `status NOT IN ('SELESAI','BATAL')` tidak bisa di-range → pindai semua kunjungan per jenis | worklist IGD/RI aktif, monitoring JKN |
| 3 | `pasien (deleted_at)` | `COUNT(*)` & OFFSET daftar pasien memindai baris lebar | total pasien 2,2× lebih cepat |
| 4 | kolom tersembunyi `pasien.no_rm_balik = REVERSE(no_rm)` + indeks | cari akhiran RM `LIKE '%3938'` = pindai tabel | ±750× (1,6 dtk → 2 ms) |
| 5 | `pasien (nama, deleted_at)` (menggantikan `(nama)`) | `nama LIKE '%x%'` memindai baris lebar | COUNT 4× lebih cepat (pindai indeks penutup ±10 MB) |
| 6 | `satusehat_antrian (updated_at)`, `(status, updated_at)` | konsol SATUSEHAT: filesort ±1 jt baris tiap buka halaman | halaman 1: ±270× |
| 7 | `jurnal_detail (jurnal_id, akun_id, debit, kredit, unit_id)`, `(akun_id, jurnal_id, debit, kredit)` (menggantikan 2 indeks awalannya) | agregat saldo membaca baris tabel | lihat 2.4 — indeks saja tidak cukup |
| 8 | `stok_mutasi (barang_id, unit_id, created_at, qty)` (menggantikan `(barang_id, unit_id, created_at)`) | kartu stok: SUM saldo awal membaca baris | dipakai rewrite 2.3 |
| 9 | `jurnal (tanggal)`, `jurnal (updated_at)` | daftar jurnal memindai ±600 rb jurnal; sidik jari cache | daftar jurnal 620 → 16 ms |

Indeks pengganti selalu berawalan sama dengan indeks lama sehingga FK & query lama tetap
terlayani; biaya tulis praktis tidak bertambah (jumlah indeks per tabel sama, kecuali
antrean/kunjungan/pasien/satusehat/jurnal +1).

Dicoba lalu **ditolak**: FULLTEXT `WITH PARSER ngram` untuk nama pasien. Hasil benar, tetapi
pencarian frasa bigram umum ("an" ada di 114 rb nama) justru 1,5 dtk — lebih lambat dari pindai
indeks penutup. Migrasi 581 melepas indeks itu bila sempat dibuat.

### 2.2 Kebuntuan pool koneksi (server macet total)

Uji konkurensi resep (20 klien) **membuat seluruh API macet permanen** (bahkan
`/pengaturan/publik`): 20 transaksi memegang 20 koneksi pool (`DB_POOL_SIZE=20`) lalu di dalam
transaksi memanggil `getSetting()`/query lain **tanpa `conn`** → menunggu koneksi ke-21 yang tak
pernah ada. Perbaikan:

- `db/pool.js`: jumlah transaksi bersamaan dibatasi `pool − cadangan` (cadangan
  `max(2, pool/5)`), sisanya antre FIFO di memori — selalu ada koneksi untuk query non-transaksi.
  Transaksi bersarang tidak memakai slot baru (AsyncLocalStorage).
- `getAllSettings()`: *stale-while-revalidate* + *single-flight* + generasi invalidasi → cache
  kedaluwarsa tidak lagi membuat puluhan transaksi serentak meminta koneksi tambahan.

### 2.3 Penulisan ulang query

| Endpoint | Sebelum | Sesudah |
|---|---|---|
| Kartu stok (`/farmasi/stok/kartu`) | window `SUM() OVER` atas SELURUH riwayat barang (puluhan ribu baris) baru difilter | hanya baris dalam rentang (LIMIT 1000) + saldo awal & total rentang via indeks penutup; saldo dihitung mundur dalam sen — identik |
| Cari pasien nama | baris tabel + COUNT terpisah | indeks penutup + *deferred join* (20 baris lengkap diambil terakhir) |
| `/pasien/options`, `/pasien-gabung/cari` | ikut menghitung COUNT yang dibuang | COUNT dilewati |
| Konsol SATUSEHAT | COUNT dengan 3 JOIN atas ±1 jt baris | tanpa kata kunci: COUNT langsung (FK wajib + CASCADE ⇒ jumlah sama) |
| RL 3.19 | 3 subquery terkorelasi per kunjungan | satu `JOIN LATERAL` per kunjungan |
| RL 3.5 | subquery 3 join wilayah per kunjungan (±300 rb) | peta kode wilayah → kab/kota di memori (1 jam) |
| `/lookup/wilayah/cari` | JOIN 4 level + `CONCAT_WS LIKE` atas 84 rb kelurahan per ketikan | indeks di memori (urutan dari MySQL); diverifikasi identik untuk 10 kata kunci; dikosongkan saat impor/sinkron wilayah |
| Penyambung rantai audit | 1 `UPDATE` per baris (500 round-trip per batch) | `UPDATE … CASE` per 100 baris |

### 2.4 Cache agregat jurnal (laporan keuangan)

Neraca saldo, laba rugi, posisi keuangan, buku besar & ringkasan akuntansi menjumlahkan seluruh
riwayat `jurnal_detail` (1,7 jt baris) — 2–8 dtk per laporan; indeks penutup saja tidak menolong
(A/B ≈ sama). `modules/akuntansi/cache-saldo.js` menyimpan hasil agregat dengan **sidik jari**
`MAX(jurnal.id) · MAX(jurnal.updated_at) · MAX(jurnal_detail.id) · MAX(akun.updated_at)` yang
dibaca dari DB di setiap permintaan (< 1 ms, lintas proses). Semua jalur tulis jurnal mengubah
salah satunya → cache otomatis tidak terpakai. Pengaman balapan: hasil tidak disimpan bila
perubahan jurnal terakhir < 5 dtk, dan entri kedaluwarsa 2 menit.

### 2.5 Yang sudah baik (tidak diubah)

- RME workspace (timeline, CPPT, TTV, diagnosa, resume), farmasi worklist/stok, kasir, detail
  order penunjang: query per `kunjungan_id` sudah berindeks & batch (`IN (?)`) — 2–8 ms, 1–8
  query per request, **tidak ditemukan pola N+1** di jalur baca yang diukur.
- Ekspor dataset sudah streaming (CSV/XLSX baris demi baris dengan backpressure).
- Cache pengguna/izin (30 dtk), status sesi (15 dtk), pengaturan (60 dtk) sudah ada.
- Worker SATUSEHAT/notifikasi/imunisasi sudah memakai indeks `(status, next_attempt_at)` dkk.

---

## 3. Hasil

### 3.1 Latensi HTTP (p50/p95, N=30, 1 klien, data volume di atas)

<!-- TABEL-HTTP -->

### 3.2 A/B query (lama vs baru bergantian, kondisi mesin sama, median 5 putaran)

<!-- TABEL-AB -->

### 3.3 Konkurensi jalur tulis (20 klien bersamaan)

<!-- TABEL-KONKURENSI -->

---

## 4. Rekomendasi server MySQL produksi

Untuk server DB khusus RAM 32 GB (sesuaikan proporsional):

```ini
[mysqld]
innodb_buffer_pool_size        = 20G      # 60–70% RAM; idealnya ≥ ukuran data+indeks panas
innodb_buffer_pool_instances   = 8
innodb_redo_log_capacity       = 4G       # MySQL ≥ 8.0.30 (dulu innodb_log_file_size)
innodb_flush_log_at_trx_commit = 1        # WAJIB 1 untuk data klinis/keuangan (durabilitas)
sync_binlog                    = 1        # bila binlog/replikasi dipakai
innodb_flush_method            = O_DIRECT # Linux
innodb_io_capacity             = 2000     # SSD/NVMe (HDD: 200)
innodb_io_capacity_max         = 4000
innodb_adaptive_hash_index     = ON
max_connections                = 300      # ≥ (DB_POOL_SIZE × jumlah proses API) + cadangan
table_open_cache               = 4000
tmp_table_size                 = 64M
max_heap_table_size            = 64M
sort_buffer_size               = 2M       # per sesi — jangan terlalu besar
join_buffer_size               = 1M
innodb_ft_enable_stopword      = OFF      # bila kelak memakai FULLTEXT ngram untuk nama
slow_query_log                 = ON
long_query_time                = 0.5
log_queries_not_using_indexes  = OFF      # nyalakan sesaat saat audit indeks
performance_schema             = ON
transaction_isolation          = REPEATABLE-READ   # bawaan; jalur kritis sudah memakai FOR UPDATE
character_set_server           = utf8mb4
collation_server               = utf8mb4_unicode_ci
default_time_zone              = '+07:00'
```

Catatan:
- Buffer pool adalah faktor terbesar: dengan 128 MB, query agregat (laporan, RL tahunan) yang
  menyentuh ratusan ribu baris pasien acak menjadi terikat I/O. Pantau
  `Innodb_buffer_pool_reads / Innodb_buffer_pool_read_requests` (< 1%).
- Kecualikan direktori data MySQL dari antivirus real-time (Windows Defender terbukti
  memperlambat 2–5× saat pengukuran ini).
- `ANALYZE TABLE` setelah impor/ETL besar agar statistik optimizer akurat.

## 5. Tips produksi aplikasi

- **`DB_POOL_SIZE`**: 20–30 per proses API. Transaksi bersamaan otomatis dibatasi
  `pool − max(2, pool/5)`; jangan menaikkan pool melebihi `max_connections / jumlah proses`.
- **Jalankan beberapa proses** (PM2 cluster / beberapa container) di belakang reverse proxy; cache
  dalam proses (pengaturan 60 dtk, pengguna 30 dtk, wilayah 1 jam) aman multi-proses karena
  berumur pendek / divalidasi sidik jari DB. Socket.IO multi-proses: `SOCKET_ADAPTER=redis` +
  sticky session; pekerja latar sudah ber-kunci lintas instans (lihat [HA-DR.md](HA-DR.md) §2).
- `AUTO_MIGRATE=false` di produksi; migrasi 580–582 menambah indeks pada tabel besar
  (±3 menit untuk 25 jt baris) — jalankan di luar jam sibuk setelah backup.
- `NODE_ENV=production` (rate limit, log). Kompresi gzip sudah aktif (ambang 1 KB); ETag lemah
  bawaan Express 5 memberi 304 untuk GET berulang.
- Laporan berat (RL tahunan, neraca) sebaiknya dibuka di luar jam puncak pelayanan atau
  diekspor sekali lalu dibagikan; angka keuangan berulang dilayani cache sidik jari (§2.4).
- Pantau dengan `scripts/perf/query-counter.mjs` di staging: request dengan `nq` besar = N+1,
  `top[0].ms` besar = kandidat indeks.
- Arsipkan `audit_log` & `akses_rm_log` per tahun (partisi RANGE) bila > 50 jt baris; rantai
  hash diverifikasi per `seq`, bukan per id.

## 6. Cara mengulang pengukuran

```bash
cd backend
DB_PORT=3307 DB_NAME=perf_be node scripts/migrate.js
DB_PORT=3307 DB_NAME=perf_be node database/seeds/seed.js
DB_PORT=3307 DB_NAME=perf_be node database/seeds/demo.js
DB_PORT=3307 DB_NAME=perf_be PERF_DDL=/tmp/ddl.json node scripts/perf/gen-data.mjs   # ±10 menit
AUTO_MIGRATE=false DB_PORT=3307 DB_NAME=perf_be PORT=4951 PERF_LOG=perf.jsonl \
  node --import ./scripts/perf/query-counter.mjs src/server.js
DB_PORT=3307 DB_NAME=perf_be node scripts/perf/bench.mjs --api=http://localhost:4951 --out=hasil.json
DB_PORT=3307 DB_NAME=perf_be node scripts/perf/concurrency.mjs --api=http://localhost:4951 --c=20 --n=200
DB_PORT=3307 DB_NAME=perf_be node scripts/perf/ab-query.mjs
node scripts/perf/ringkas-log.mjs perf.jsonl --min-ms=50
```
