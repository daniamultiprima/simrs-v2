# Enkripsi Data Saat Disimpan (Encryption at Rest) — SIMRS v2

Dokumen ini untuk SATUSEHAT Security Self-Assessment, template On-Premises kontrol 15 ("Data sensitif wajib dienkripsi saat disimpan … dan dilakukan backup").

Setiap langkah di bawah sudah diuji pada **MySQL 8.4.3 (Windows)** tanggal 23 Des 2026 di instans uji terpisah. Hasil uji:

- Komponen keyring berstatus `Active`.
- Seluruh **566 tabel** basis data SIMRS terenkripsi (`ENCRYPTION='Y'`).
- Default enkripsi skema aktif.
- Redo & undo log terenkripsi.
- Status aplikasi: **MEMENUHI**.
- Pencarian teks polos di berkas `.ibd`: tabel terenkripsi 0 kecocokan, tabel tidak terenkripsi 1 kecocokan.

## 1. Lapisan perlindungan

| Data | Perlindungan | Di mana |
|---|---|---|
| Basis data (rekam medis, data pribadi, transaksi) | InnoDB Transparent Data Encryption (AES-256) per tabel + redo/undo log (+ binlog bila aktif) | MySQL + komponen keyring, langkah §2 |
| Kredensial integrasi (SATUSEHAT, BPJS, dll.), rahasia 2FA, rahasia klien FHIR | AES-256-GCM di tingkat aplikasi, kunci `APP_KEY` | `backend/src/core/vault.js` |
| Password pengguna | bcrypt cost 12 (+ salt). Hash MD5 warisan v1 dibungkus bcrypt, lalu di-upgrade ke bcrypt murni saat login | `backend/src/modules/auth/auth.service.js` |
| Berkas backup | AES-256-GCM, kunci `BACKUP_KEY` (berbeda dari `APP_KEY`) | `npm run backup`, `docs/KEAMANAN.md` §5 |
| Snapshot mode downtime | AES-256-GCM | `backend/src/modules/downtime/snapshot.js` |
| Berkas unggahan (hasil penunjang, dokumen, foto) di `UPLOAD_DIR` | **Tidak** dienkripsi aplikasi → wajib enkripsi disk OS (§4) | *(konfigurasi server)* |

## 2. Mengaktifkan keyring MySQL 8.4 (`component_keyring_file`)

MySQL 8.4 memakai **komponen** keyring, bukan plugin.

1. **Manifest global.** Buat berkas `mysqld.my` di **folder yang sama dengan biner `mysqld`**:
   - Windows: `C:\...\mysql-8.4.x\bin\mysqld.my`
   - Linux paket: biasanya `/usr/sbin/mysqld.my`

   ```json
   { "components": "file://component_keyring_file" }
   ```
2. **Konfigurasi komponen.** Buat berkas `component_keyring_file.cnf` di **folder plugin**. Lihat lokasinya dengan `SELECT @@plugin_dir;`.

   ```json
   { "path": "/var/lib/mysql-keyring/component_keyring_file", "read_only": false }
   ```

   Folder keyring harus milik user OS MySQL dan **di luar** datadir. Berkas kunci dibuat otomatis saat pertama kali dipakai.
3. **Restart MySQL**, lalu periksa:

   ```sql
   SELECT * FROM performance_schema.keyring_component_status;   -- Component_status = Active
   ```
4. **Docker (`mysql:8.4.3`).** Pasang kedua berkas lewat volume ke lokasi biner dan `@@plugin_dir` di dalam kontainer. Periksa dulu dengan:

   ```
   docker compose exec mysql mysql -uroot -p -e "SELECT @@plugin_dir"
   ```

   Folder keyring juga dijadikan volume tersendiri.

Tanpa keyring, MySQL menolak `ENCRYPTION='Y'` dengan `ER 3185 Can't find master key from keyring`.

## 3. Mengenkripsi basis data SIMRS

```bash
cd backend
npm run backup -- --simpan                 # WAJIB: backup terenkripsi sebelum perubahan
node scripts/enkripsi-db.js                # status: keyring, tabel terenkripsi, default skema, redo/undo/binlog
node scripts/enkripsi-db.js --terapkan     # enkripsi semua tabel + default skema + redo/undo (+ binlog)
node scripts/enkripsi-db.js --json         # status JSON untuk bukti asesmen
```

`--terapkan` menjalankan:

- `ALTER SCHEMA … DEFAULT ENCRYPTION='Y'`, sehingga tabel dari migrasi berikutnya otomatis terenkripsi.
- `ALTER TABLE … ENCRYPTION='Y'` per tabel.
- `SET PERSIST innodb_redo_log_encrypt=ON, innodb_undo_log_encrypt=ON`, ditambah `binlog_encryption=ON` bila binlog aktif.

Akun yang tidak punya hak `SYSTEM_VARIABLES_ADMIN` dapat memakai akun DBA lewat `ENKRIPSI_DB_USER` / `ENKRIPSI_DB_PASSWORD`. Bisa juga dengan menjalankan perintah SQL yang dicetak skrip.

**Perhatian:**

- `ALTER TABLE … ENCRYPTION='Y'` membangun ulang tabel (salinan penuh). Jalankan pada jam pemeliharaan.
- **Berkas keyring wajib dicadangkan terpisah** dari backup data, dengan pembatasan akses dan prosedur dua pemegang kunci (lihat DRP-06). Tanpa berkas keyring, datafile terenkripsi **tidak dapat dibaca kembali**.

**Bukti di aplikasi:** menu Asesmen Keamanan & Pentest → cek otomatis. Kontrol `SS-ENK` (Enkripsi at rest basis data) menampilkan status dan jumlah tabel terenkripsi, misalnya "566/566 tabel terenkripsi; default skema, redo & undo log terenkripsi".

## 4. Enkripsi disk server (berkas unggahan, backup, log)

Folder `UPLOAD_DIR` (lampiran rekam medis) dan folder backup berada di filesystem server. Lindungi dengan enkripsi disk penuh *(konfigurasi server)*:

- **Linux:** LUKS / dm-crypt pada volume data (`cryptsetup luksFormat`), atau volume cloud terenkripsi.
- **Windows Server:** BitLocker pada drive data (`manage-bde -on D:`).
- **Salinan backup di luar lokasi:** tetap berupa berkas terenkripsi AES-256-GCM (`BACKUP_KEY`). Media/bucket tidak boleh publik.

## 5. Kunci & rotasi

| Kunci | Lokasi | Catatan |
|---|---|---|
| Keyring InnoDB | Berkas keyring (§2) | Rotasi master key: `ALTER INSTANCE ROTATE INNODB MASTER KEY;` (tanpa membangun ulang tabel) |
| `APP_KEY` | Env / berkas rahasia (`APP_KEY_FILE`) | Jangan diganti setelah kredensial tersimpan (kredensial & 2FA tidak dapat didekripsi) |
| `BACKUP_KEY` | Env / berkas rahasia (`BACKUP_KEY_FILE`) | Simpan salinan di brankas terpisah |

Semua rahasia dapat diberikan sebagai berkas (Docker/Kubernetes secrets, systemd `LoadCredential`) lewat `<NAMA>_FILE`. Lihat `backend/.env.example` dan `backend/src/config/load-env.js`.
