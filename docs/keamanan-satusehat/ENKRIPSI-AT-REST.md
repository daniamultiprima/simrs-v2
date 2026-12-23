# Enkripsi Data Saat Disimpan (Encryption at Rest) — SIMRS v2

Dokumen ini untuk SATUSEHAT Security Self-Assessment:

- template On-Premises kontrol 15
- template SaaS kontrol 16: "Data sensitif wajib dienkripsi saat disimpan … pada database atau media penyimpanan"

Langkah di bawah sudah diterapkan dan diverifikasi pada dua lingkungan.

**1. Instans uji MySQL 8.4.3 (Windows), 23 Des 2026**

- Keyring berstatus `Active`.
- 566 tabel terenkripsi.
- Status aplikasi **MEMENUHI**.

**2. Server demo DMP (`demo-simrs.dania.id`), 23 Des 2026**

Lingkungan: Ubuntu 22.04, MySQL 8.0.46, container VPS.

- Keyring `component_keyring_file` berstatus `Active`.
- **567/567 tabel** basis data SIMRS terenkripsi.
- Default skema terenkripsi.
- Redo & undo log terenkripsi.
- Tablespace sistem `mysql` (berisi akun) terenkripsi.
- Status aplikasi **MEMENUHI**.
- **Uji di disk:** sebuah nama pasien dicari sebagai teks polos di `pasien.ibd` dengan 0 kecocokan. Dump SQL lama (sebelum enkripsi) menghasilkan 2 kecocokan.
- MySQL di-restart dan tetap start normal.
- Prosedur reset demo memulihkan baseline ke tabel yang tetap terenkripsi (567/567).
- Unggahan, backup, dan baseline disimpan di **brankas berkas terenkripsi** (§4.2). Folder cipher tidak memuat isi maupun nama berkas asli.

## 1. Lapisan perlindungan

| Data | Perlindungan | Di mana |
|---|---|---|
| Basis data (rekam medis, data pribadi, transaksi) | InnoDB Transparent Data Encryption (AES-256) per tabel + redo/undo log (+ binlog bila aktif) + tablespace sistem `mysql` | MySQL + komponen keyring (§2–§3) |
| Kredensial integrasi (SATUSEHAT, BPJS, dll.), rahasia 2FA, rahasia klien FHIR | AES-256-GCM di tingkat aplikasi, kunci `APP_KEY` | `backend/src/core/vault.js` |
| Password pengguna | bcrypt cost 12 (+ salt). Hash MD5 warisan v1 dibungkus bcrypt, lalu di-upgrade ke bcrypt murni saat login | `backend/src/modules/auth/auth.service.js` |
| Berkas backup dari `npm run backup` | AES-256-GCM, kunci `BACKUP_KEY` (berbeda dari `APP_KEY`) | `docs/KEAMANAN.md` §5 |
| Snapshot mode downtime | AES-256-GCM | `backend/src/modules/downtime/snapshot.js` |
| Berkas unggahan (hasil penunjang, dokumen, foto) di `UPLOAD_DIR`, dump SQL operasional, baseline | **Tidak** dienkripsi aplikasi, jadi wajib enkripsi disk/berkas di tingkat server (§4) | *(konfigurasi server)* |
| Rahasia aplikasi (`APP_KEY`, JWT, `BACKUP_KEY`, password DB) | Tidak di `.env`; berkas root-only diberikan lewat `*_FILE` / systemd `LoadCredential` | `MANAJEMEN-KERENTANAN.md` §3 |

## 2. Mengaktifkan keyring MySQL (`component_keyring_file`) — MySQL 8.0.24+ dan 8.4

MySQL 8.0.24 ke atas dan 8.4 memakai **komponen** keyring. Plugin `keyring_file` sudah usang dan tidak dipakai.

1. **Manifest global.** Buat berkas `mysqld.my` di **folder yang sama dengan biner `mysqld`**:
   - Windows: `C:\...\mysql-8.4.x\bin\mysqld.my`
   - Linux paket: `/usr/sbin/mysqld.my`

   ```json
   { "components": "file://component_keyring_file" }
   ```
2. **Konfigurasi komponen.** Buat berkas `component_keyring_file.cnf` di **folder plugin**. Lihat lokasinya dengan `SELECT @@plugin_dir;` (Ubuntu: `/usr/lib/mysql/plugin/`).

   ```json
   { "path": "/var/lib/mysql-keyring/component_keyring_file", "read_only": false }
   ```

   Folder keyring harus milik user OS MySQL (`install -d -o mysql -g mysql -m 750 /var/lib/mysql-keyring`) dan berada **di luar** datadir. Berkas kunci dibuat otomatis oleh komponen.
3. **Paket MySQL Ubuntu/Debian — wajib.** Unit `mysql.service` memakai `PermissionsStartOnly=true`, sehingga skrip pre-start (`mysql-systemd-start pre`) menjalankan `mysqld --verbose --help` sebagai **root**. Proses itu memuat komponen keyring dan membuat berkas kunci **kosong milik root**. Akibatnya mysqld (user `mysql`) gagal memuatnya, dan bila redo/undo diwajibkan terenkripsi, InnoDB menolak start (`Check keyring fail`). Gejala ini terjadi saat pemasangan di server demo.

   Pasang drop-in berikut:

   ```ini
   # /etc/systemd/system/mysql.service.d/keyring.conf
   [Service]
   ExecStartPre=+/bin/chown -R mysql:mysql /var/lib/mysql-keyring
   ExecStartPre=+/bin/chmod 750 /var/lib/mysql-keyring
   ```

   Lalu jalankan `systemctl daemon-reload`. Bila berkas kosong milik root sudah terlanjur dibuat: hapus berkas 0 byte itu, lalu `ALTER INSTANCE RELOAD KEYRING;` (tanpa restart).
4. **Periksa** (atau restart MySQL):

   ```sql
   SELECT * FROM performance_schema.keyring_component_status;   -- Component_status = Active
   ```
5. **Hak baca status untuk akun aplikasi** (opsional, untuk bukti):

   ```sql
   GRANT SELECT ON performance_schema.keyring_component_status TO 'simrs'@'localhost';
   ```

   Tanpa hak ini, aplikasi melaporkan status keyring "tidak diketahui". Setelah tabel terenkripsi, keyring tetap disimpulkan aktif, karena InnoDB menolak tabel atau log terenkripsi tanpa keyring.
6. **Docker (`mysql:8.4.3`).** Pasang kedua berkas lewat volume ke lokasi biner dan `@@plugin_dir` di dalam kontainer. Folder keyring dijadikan volume tersendiri.

Tanpa keyring, MySQL menolak `ENCRYPTION='Y'` dengan `ER 3185 Can't find master key from keyring`.

## 3. Mengenkripsi basis data SIMRS

```bash
cd backend
npm run backup -- --simpan                 # WAJIB: backup terenkripsi sebelum perubahan
node scripts/enkripsi-db.js                # status: keyring, tabel terenkripsi, default skema, redo/undo/binlog
node scripts/enkripsi-db.js --terapkan     # enkripsi semua tabel + default skema + redo/undo (+ binlog)
node scripts/enkripsi-db.js --json         # status JSON untuk bukti asesmen
```

Pada server yang memberikan rahasia lewat systemd `LoadCredential` (§1), jalankan skrip dengan kredensial yang sama seperti service. Contoh di server demo: `/opt/simrs/bin/jalankan-backend.sh scripts/enkripsi-db.js --terapkan`.

`--terapkan` menjalankan:

- `ALTER SCHEMA … DEFAULT ENCRYPTION='Y'`, sehingga tabel dari migrasi berikutnya otomatis terenkripsi.
- `ALTER TABLE … ENCRYPTION='Y'` per tabel.
- `SET PERSIST innodb_redo_log_encrypt=ON, innodb_undo_log_encrypt=ON`, ditambah `binlog_encryption=ON` bila binlog aktif. Ini memerlukan `SYSTEM_VARIABLES_ADMIN`; akun aplikasi biasa tidak punya, dan skrip mencetak perintah SQL untuk DBA.

Pengaturan server yang disarankan agar permanen. Ini dipakai di server demo dalam `/etc/mysql/mysql.conf.d/zz-simrs-enkripsi.cnf`:

```ini
[mysqld]
default_table_encryption = ON   # skema/tabel baru (mis. pemulihan baseline/backup) otomatis terenkripsi
innodb_redo_log_encrypt = ON
innodb_undo_log_encrypt = ON
```

Tablespace sistem `mysql` (akun & hak akses) dienkripsi oleh DBA dengan `ALTER TABLESPACE mysql ENCRYPTION='Y';`.

**Perhatian:**

- `ALTER TABLE … ENCRYPTION='Y'` membangun ulang tabel (salinan penuh). Jalankan pada jam pemeliharaan dengan aplikasi dihentikan.
- **Berkas keyring wajib dicadangkan terpisah** dari backup data, dengan pembatasan akses dan prosedur dua pemegang kunci (lihat DRP-06). Tanpa berkas keyring, datafile terenkripsi **tidak dapat dibaca kembali**, dan MySQL tidak bisa start bila tablespace `mysql` terenkripsi.
- Dump SQL (`mysqldump`) **tidak terenkripsi**. Simpan hanya di brankas terenkripsi (§4) atau gunakan `npm run backup` (AES-256-GCM).

**Bukti di aplikasi:** menu Asesmen Keamanan & Pentest → cek otomatis. Kontrol `SS-ENK` (Enkripsi at rest basis data) menampilkan status dan jumlah tabel terenkripsi, misalnya "567/567 tabel terenkripsi; default skema, redo & undo log terenkripsi (component_keyring_file)".

## 4. Enkripsi berkas di server (unggahan, backup, baseline)

### 4.1 Enkripsi disk penuh (disarankan bila tersedia)

- **Linux (server fisik/VM penuh):** LUKS / dm-crypt pada volume data (`cryptsetup luksFormat`), atau volume cloud terenkripsi.
- **Windows Server:** BitLocker pada drive data (`manage-bde -on D:`).
- **Salinan backup di luar lokasi:** tetap berupa berkas terenkripsi AES-256-GCM (`BACKUP_KEY`). Media/bucket tidak boleh publik.

### 4.2 Brankas berkas terenkripsi (gocryptfs) — bila disk penuh tidak bisa dienkripsi

VPS berbasis container (OpenVZ/Virtuozzo, LXC) tidak menyediakan device-mapper, sehingga LUKS tidak dapat dipakai. Penggantinya adalah **gocryptfs**: setiap berkas dienkripsi AES-256-GCM, nama berkas juga dienkripsi, dan berjalan di atas FUSE.

Penerapan di server demo:

| Bagian | Nilai |
|---|---|
| Paket | `gocryptfs`, `fuse` (Ubuntu 22.04: gocryptfs 1.8 memerlukan `/bin/fusermount` dari paket `fuse`) |
| Folder cipher | `/opt/simrs/.brankas` (berisi data terenkripsi; aman bila tersalin keluar) |
| Titik pasang | `/opt/simrs/data`, berisi `uploads/` (`UPLOAD_DIR`), `backups/` (dump harian), `baseline/` (data awal demo) |
| Kunci | `/opt/simrs/rahasia/brankas.pass` (root 0600). Salinan `gocryptfs.conf` ada di folder rahasia yang sama |
| Unit | `simrs-brankas.service` (`gocryptfs -allow_other -passfile …`). `simrs-backend` dan `simrs-simulator` memakai `Requires=`/`After=` unit ini |
| Gagal-aman | `backup-db.sh` dan `reset-demo.sh` menolak jalan bila `/opt/simrs/data` tidak ter-mount, sehingga dump tidak pernah tertulis polos. Saat brankas terlepas, folder di bawahnya kosong |

Verifikasi yang dilakukan:

- Isi dan nama berkas asli tidak ditemukan di folder cipher.
- User aplikasi dapat membaca dan menulis unggahan.
- Saat semua service dan brankas dihentikan lalu backend di-start, brankas terpasang otomatis.
- Backup saat brankas terlepas ditolak (exit 1).
- Salinan polos lama dipindahkan ke brankas, diverifikasi byte demi byte, lalu dihapus.

## 5. Kunci & rotasi

| Kunci | Lokasi | Catatan |
|---|---|---|
| Keyring InnoDB | Berkas keyring (§2). Cadangan di folder rahasia root-only | Rotasi master key: `ALTER INSTANCE ROTATE INNODB MASTER KEY;` (tanpa membangun ulang tabel). Cadangkan ulang berkas keyring setelah rotasi |
| Kunci brankas gocryptfs | `brankas.pass` + `gocryptfs.conf` | Ganti password: `gocryptfs -passwd` (master key tetap) |
| `APP_KEY` | Berkas rahasia (`APP_KEY_FILE` / LoadCredential) | Jangan diganti setelah kredensial tersimpan (kredensial & 2FA tidak dapat didekripsi) |
| `BACKUP_KEY` | Berkas rahasia (`BACKUP_KEY_FILE`) | Simpan salinan di brankas terpisah |

Semua rahasia dapat diberikan sebagai berkas (Docker/Kubernetes secrets, systemd `LoadCredential`) lewat `<NAMA>_FILE`. Lihat `backend/.env.example` dan `backend/src/config/load-env.js`.

**Keterbatasan yang diketahui.** Di server demo, berkas kunci (keyring, kunci brankas) berada di disk yang sama dengan data, dilindungi izin root-only.

- **Yang dilindungi:** pembacaan datafile, backup, atau unggahan yang tersalin keluar tanpa kunci (mis. salinan berkas, snapshot sebagian), serta akses oleh akun non-root.
- **Yang tidak dilindungi:** penyerang yang memperoleh seluruh disk beserta folder kunci, atau akses root.

Untuk perlindungan penuh di produksi, simpan kunci di luar disk data:

- **MySQL Enterprise:** komponen keyring berbasis KMS/HSM (OCI Vault, AWS KMS, KMIP).
- **MySQL Community:** berkas keyring di volume terpisah, atau enkripsi disk penuh (§4.1) dengan passphrase yang dimasukkan saat boot.
