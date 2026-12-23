# Ketersediaan Tinggi & Pemulihan Bencana (HA/DR) — SIMRS v2

Dokumen ini untuk tim IT RS: target RPO/RTO, menjalankan **beberapa instans API**, replikasi MySQL
**primary–replica**, **PITR** (pemulihan ke titik waktu) dari binlog, dan **prosedur failover**.
Terkait: [KEAMANAN.md §5](KEAMANAN.md) (backup harian), [OBSERVABILITAS.md](OBSERVABILITAS.md)
(alert), [KONTAINER-CI.md](KONTAINER-CI.md) (Docker).

> Dasar: Permenkes 24/2022 (RME wajib menjamin **ketersediaan**, kerahasiaan, integritas),
> ISO/IEC 27001:2022 A.8.13 (backup), A.8.14 (redundansi fasilitas pemrosesan), A.5.30 (kesiapan
> TIK untuk kelangsungan bisnis). Angka RPO/RTO di bawah adalah **rekomendasi teknis** — tetapkan
> resmi dalam rencana kelangsungan layanan RS bersama direksi.

---

## 1. Target RPO / RTO

**RPO** = data maksimal yang boleh hilang; **RTO** = lama maksimal layanan mati.

| Tingkat | Susunan | RPO | RTO | Cocok untuk |
|---|---|---|---|---|
| T1 | 1 server + `npm run backup` harian (bawaan) | ≤ 24 jam | 4–8 jam (siapkan server + restore) | Klinik/RS kecil, masa transisi |
| T2 | T1 + **backup binlog tiap 15 menit** (§4) disalin ke lokasi lain | ≤ 15 menit | 2–4 jam (restore + PITR) | Minimum yang disarankan untuk RS |
| T3 | T2 + **replika MySQL** di server/ruang lain (§3) + ≥ 2 instans API | detik (selisih replika) | 15–30 menit (failover manual §5) | RS dengan RME penuh 24 jam, IGD/RI |

Selama layanan mati gunakan **mode downtime** (snapshot sensus terenkripsi, menu Downtime) dan
formulir kertas; setelah pulih, entri susulan ditandai otomatis.

**Uji minimal**: restore + PITR ke DB uji **sebulan sekali**, simulasi failover **setiap 6 bulan**
(catat waktu aktual sebagai RTO terukur).

---

## 2. Beberapa instans API (aman multi-instans)

Semua bawaan aman untuk **satu instans** (perilaku sebelumnya tidak berubah). Untuk ≥ 2 instans:

| Komponen | Yang sudah ditangani aplikasi | Yang perlu disiapkan |
|---|---|---|
| **Pekerja latar** (SATUSEHAT, antrean BPJS, notifikasi, HL7 kirim ulang, pembayaran online, imunisasi, surveilans, klaim elektronik, BI, SIRANAP, PDP, downtime snapshot, wilayah, SIEM, alert) | Setiap putaran dibungkus `jadwalkanPekerja()` (`src/core/pekerja.js`): kunci MySQL `GET_LOCK('<db>:pk:<nama>', 0)` → hanya satu instans yang menjalankan putaran; kunci lepas otomatis bila instans mati. Koneksi kunci dari pool terpisah (`PEKERJA_KONEKSI_KUNCI`, bawaan 4). Status lintas instans di tabel `pekerja_latar`. | — |
| **Realtime Socket.IO** | Adapter Redis opsional (`src/realtime/adapter.js`): `SOCKET_ADAPTER=redis`, `REDIS_URL=redis://…` (atau `rediss://` TLS), `REDIS_PREFIKS`. Pemutusan sesi (logout/cabut sesi) berlaku lintas instans; cek sesi berkala per instans. Redis gagal tersambung saat start → server menolak start (bukan diam-diam terbelah). Redis putus saat berjalan → `/health/ready` = `terganggu` (tetap 200; API tetap melayani). | Redis 6+ (satu node cukup; data tidak persisten). |
| **Load balancer** | `/health/ready` (cek DB) untuk health check. | **Sticky session** untuk `/socket.io/` (transport polling = beberapa request per sesi), mis. nginx `ip_hash` pada upstream socket, atau batasi klien ke websocket. |
| **Berkas** | — | `UPLOAD_DIR` (unggahan, snapshot downtime) wajib **penyimpanan bersama** (NFS/SMB/volume bersama) agar semua instans melihat berkas yang sama. |
| **Gateway HL7 (MLLP/ASTM masuk)** | Pendengar berjalan di setiap instans (pesan masuk diterima instans mana pun). | Satu host = satu instans pendengar (port bentrok); arahkan LIS ke VIP/LB TCP. |
| Batas laju (rate limit) | Per instans (memori). | Batas efektif × jumlah instans — sesuaikan bila perlu. |
| Cache pengaturan/izin/wilayah | Berumur pendek / divalidasi sidik jari DB (lihat PERFORMA.md §5). | — |

Contoh nginx (potongan):

```nginx
upstream simrs_api   { server 10.0.0.11:4000; server 10.0.0.12:4000; }
upstream simrs_socket { ip_hash; server 10.0.0.11:4000; server 10.0.0.12:4000; }
location /socket.io/ { proxy_pass http://simrs_socket; proxy_http_version 1.1;
                       proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade"; }
location /api/       { proxy_pass http://simrs_api; }
```

---

## 3. Replikasi MySQL primary → replica (asinkron)

### 3.1 Konfigurasi `my.cnf`

```ini
# PRIMARY
[mysqld]
server_id                      = 1
log_bin                        = binlog
binlog_format                  = ROW
sync_binlog                    = 1
innodb_flush_log_at_trx_commit = 1
binlog_expire_logs_seconds     = 604800      # 7 hari (≥ 2× interval backup penuh)
log_bin_trust_function_creators = 1          # migrasi membuat trigger/prosedur
# Opsional (disarankan untuk failover lebih mudah) — UJI migrasi di staging dulu:
# gtid_mode = ON
# enforce_gtid_consistency = ON

# REPLICA
[mysqld]
server_id                 = 2
log_bin                   = binlog            # agar replika bisa langsung jadi primary
binlog_format             = ROW
relay_log                 = relay
read_only                 = ON
super_read_only           = ON
replica_preserve_commit_order = ON
log_bin_trust_function_creators = 1
```

### 3.2 User replikasi (di primary)

```sql
CREATE USER 'repl'@'10.0.0.%' IDENTIFIED BY '<password-acak>' REQUIRE SSL;
GRANT REPLICATION SLAVE ON *.* TO 'repl'@'10.0.0.%';
```

### 3.3 Mengisi replika

**Opsi A — CLONE plugin (disarankan, MySQL ≥ 8.0.17, versi sama persis):**

```sql
-- di primary DAN replika
INSTALL PLUGIN clone SONAME 'mysql_clone.so';          -- Windows: mysql_clone.dll
-- di primary
CREATE USER 'clone'@'10.0.0.%' IDENTIFIED BY '<pw>'; GRANT BACKUP_ADMIN ON *.* TO 'clone'@'10.0.0.%';
-- di replika
SET GLOBAL clone_valid_donor_list = '10.0.0.11:3306';
CLONE INSTANCE FROM 'clone'@'10.0.0.11':3306 IDENTIFIED BY '<pw>';   -- replika restart otomatis
SELECT BINLOG_FILE, BINLOG_POSITION FROM performance_schema.clone_status;  -- koordinat awal
```

**Opsi B — dari backup SIMRS ber-koordinat** (`BACKUP_BINLOG=true`, §4): pulihkan dengan nama DB
yang SAMA di replika (`DB_HOST=<replika> npm run restore -- --file=… --target=simrs_v2 --force`),
ambil `binlog_file`/`binlog_pos` dari `BACKUP_DIR/status.json` (riwayat backup tsb), dan batasi
replikasi ke database aplikasi (`replicate_do_db = simrs_v2` di my.cnf replika) karena dump hanya
memuat DB aplikasi.

### 3.4 Mulai replikasi (di replika)

```sql
CHANGE REPLICATION SOURCE TO
  SOURCE_HOST='10.0.0.11', SOURCE_PORT=3306, SOURCE_USER='repl', SOURCE_PASSWORD='<pw>',
  SOURCE_SSL=1,
  SOURCE_LOG_FILE='binlog.000123', SOURCE_LOG_POS=157;      -- dari §3.3
  -- GTID: ganti 2 baris terakhir dengan SOURCE_AUTO_POSITION=1
START REPLICA;
SHOW REPLICA STATUS\G      -- Replica_IO_Running/SQL_Running = Yes, Seconds_Behind_Source kecil
```

### 3.5 Pemantauan replika

`scripts/ha/cek-replikasi.js` (kode keluar 0 sehat · 1 berhenti/galat · 2 tertinggal · 3 bukan
replika/tak terjangkau) — jadwalkan tiap 5 menit dan kirim notifikasi bila ≠ 0:

```bash
REPLIKA_HOST=10.0.0.12 REPLIKA_USER=monitor REPLIKA_PASSWORD=… node scripts/ha/cek-replikasi.js --maks-lag=300
# user monitor: GRANT REPLICATION CLIENT ON *.* TO 'monitor'@'10.0.0.%';
```

Ketersediaan primary sendiri dipantau lewat `/health/ready` dan metrik `simrs_db_up`
(lihat OBSERVABILITAS.md). Replika hanya-baca boleh dipakai untuk laporan berat/BI dengan user
terpisah — aplikasi saat ini selalu menulis & membaca ke `DB_HOST` (primary).

---

## 4. Backup inkremental binlog & PITR

1. Aktifkan `log_bin` (bawaan MySQL 8) dan isi `BACKUP_BINLOG=true` → backup penuh harian
   (`npm run backup`) menyertakan koordinat binlog yang konsisten (`mysqldump --source-data=2`,
   tercatat di kepala dump & `status.json`).
2. Jadwalkan **tiap 15 menit**: `npm run backup -- --binlog`
   - `FLUSH BINARY LOGS` → setiap berkas binlog yang sudah ditutup disalin
     (`mysqlbinlog --read-from-remote-server --raw`) → gzip → **AES-256-GCM** (format & kunci sama
     dengan backup penuh, `BACKUP_KEY`) → `BACKUP_DIR/binlog/<nama>.gz.enc` (ditulis atomik).
   - Celah rantai (binlog terhapus server sebelum disalin) dideteksi & dilaporkan.
   - Masa simpan `BACKUP_BINLOG_HARI` (bawaan 35 hari, ≥ masa simpan backup penuh harian).
   - Ringkasan tampil di *Keamanan → Backup* (`status.json` → `binlog`).
3. Hak user backup tambahan: `GRANT RELOAD, REPLICATION CLIENT, REPLICATION SLAVE ON *.* TO 'simrs_backup'@'localhost';`
4. `MYSQLBINLOG_PATH` bila `mysqlbinlog` tidak di PATH.

Windows Task Scheduler (tiap 15 menit):

```
schtasks /Create /SC MINUTE /MO 15 /TN "SIMRS Backup Binlog" /RU SYSTEM ^
  /TR "cmd /c cd /d C:\simrs\v2\backend && npm run backup -- --binlog >> backups\binlog.log 2>&1"
```

Linux: `*/15 * * * * cd /opt/simrs/v2/backend && npm run backup -- --binlog >> backups/binlog.log 2>&1`

### PITR — pulihkan ke titik waktu

Contoh: pukul 10:15 seseorang menghapus data secara keliru / ransomware terdeteksi.

```bash
npm run backup -- --binlog          # (bila server sumber masih hidup) amankan binlog terakhir
npm run restore -- --pitr --file=backups/db-20261117-020000.sql.gz.enc \
                   --target=simrs_pitr --sampai="2026-11-17 10:14:59"
```

- Rantai binlog diperiksa **sebelum** target disentuh (berkas awal sesuai koordinat dump, tanpa celah).
- `--sampai` = jam RS (zona `DB_TIMEZONE`), sama dengan jam yang tampil di aplikasi/audit; tanpa
  `--sampai` semua binlog yang tersedia diputar.
- Diputar dengan `--skip-gtids`, `--rewrite-db=<db sumber>-><target>`, `--database=<target>` (hanya
  event DB aplikasi). Menolak menimpa `DB_NAME` tanpa `--force`.
- Periksa `simrs_pitr`, lalu alihkan aplikasi (ubah `DB_NAME`) atau salin tabel yang dibutuhkan.
- **Teruji** (MySQL 8.4.3): insert → update → DELETE keliru; PITR `--sampai` sebelum DELETE
  mengembalikan semua baris termasuk UPDATE & teks UTF-8; tanpa `--sampai` hasil = sumber; rantai
  bercelah ditolak tanpa menyentuh target; `BACKUP_KEY` salah ditolak.

---

## 5. Prosedur failover (primary mati)

Pemicu: alert `simrs_db_up = 0` / `/health/ready` 503 di semua instans > 5 menit dan primary tidak
bisa dipulihkan cepat (hardware/OS rusak).

1. **Putuskan** (penanggung jawab TI + manajemen jaga): failover atau tunggu perbaikan (catat jam).
   Umumkan mode downtime ke unit pelayanan.
2. **Isolasi primary lama** — matikan layanan MySQL / cabut jaringannya. *Jangan* sampai primary
   lama hidup lagi dan menerima tulisan (split-brain).
3. **Promosikan replika**:
   ```bash
   REPLIKA_HOST=10.0.0.12 REPLIKA_USER=root REPLIKA_PASSWORD=… \
     node scripts/ha/promosikan-replika.js --konfirmasi=PROMOSIKAN --tunggu=120
   ```
   Skrip menghentikan penerimaan, menunggu SEMUA relay log yang sudah diterima diterapkan, lalu
   `STOP REPLICA; RESET REPLICA ALL`, mematikan `super_read_only`/`read_only`, dan mencetak
   koordinat binlog baru. Ubah juga `read_only=OFF`/`super_read_only=OFF` di my.cnf server ini.
4. **Alihkan aplikasi**: `DB_HOST=<replika>` di semua instans API → mulai ulang → cek
   `GET /health/ready` = 200, login, buka satu RME, cek *Konsol → Kesehatan Sistem* (pekerja
   latar berjalan, antrean bergerak).
5. **Rekonsiliasi**: transaksi yang belum sempat tereplikasi saat primary mati (lihat
   `Seconds_Behind_Source` terakhir) bisa hilang — bandingkan dengan formulir downtime & input
   susulan. Bila disk primary lama masih bisa dibaca, binlog terakhirnya bisa dianalisis/diputar
   manual (`mysqlbinlog --start-position=<Exec_Source_Log_Pos terakhir replika>`).
6. **Bangun ulang redundansi**: primary lama yang sudah diperbaiki dijadikan **replika baru**
   (isi ulang via CLONE §3.3 — jangan menyambung ulang data lamanya). Buat backup penuh baru.
7. Catat insiden (waktu mati, waktu pulih = RTO aktual, data hilang = RPO aktual) dan evaluasi.

Prosedur ini diuji: replikasi file/posisi berjalan, primary dimatikan, promosi menunggu relay log,
replika menerima tulisan setelah promosi.

---

## 6. Daftar periksa

- [ ] Target RPO/RTO disetujui manajemen; tingkat (T1–T3) dipilih.
- [ ] `log_bin` aktif, `sync_binlog=1`, `innodb_flush_log_at_trx_commit=1`.
- [ ] `BACKUP_BINLOG=true` + jadwal `--binlog` tiap 15 menit + salinan ke lokasi lain.
- [ ] Replika di server/ruang berbeda, `super_read_only=ON`, `cek-replikasi.js` terjadwal.
- [ ] ≥ 2 instans API: Redis adapter, sticky session `/socket.io`, `UPLOAD_DIR` bersama.
- [ ] Uji PITR bulanan & simulasi failover 6-bulanan tercatat.
