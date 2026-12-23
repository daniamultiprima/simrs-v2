# Interoperabilitas Internal — HL7 v2 / ASTM & FHIR R4

## 1. Gateway HL7 v2 / ASTM

Penghubung SIMRS dengan **LIS/middleware alat lab** dan **broker Modality Worklist (MWL)/RIS** untuk
alat yang tidak memakai API JSON `POST /api/v1/lis/hasil` — backlog **P2-09**. Kode:
`backend/src/modules/hl7/` (`hl7.js` parser/pembangun murni, `mllp.js` transport, `astm.js` E1381/E1394,
`hl7.service.js`), migrasi `614_hl7_gateway.sql`, halaman **Penunjang → Gateway HL7 / ASTM**
(`/gateway-hl7`). Uji: `backend/tests/hl7-gateway.test.js` (termasuk server tiruan sungguhan).

### 1.1 Alur

```
Order LAB diterima ──(event penunjang.diterima)──▶ ORM^O01 ORC-1=NW ──MLLP──▶ LIS ──▶ ACK (MSA AA/AE/AR)
Order RAD diterima ─▶ ACSN dibuat (modul imaging SATUSEHAT, event imaging.acsn_siap)
                   ─▶ ORM^O01 NW (ACSN di OBR-18) ──MLLP──▶ broker MWL/RIS ──▶ modalitas (DICOM MWL C-FIND)
                      imaging_pantau.mwl_status = TERKIRIM / DITOLAK / GAGAL
Order dibatalkan ──(penunjang.batal)──▶ ORM^O01 ORC-1=CA (hanya bila NW pernah terkirim; NW antre → BATAL)
LIS/RIS ──MLLP──▶ ORU^R01 ──▶ hasil_lab (flag dihitung ulang server) / hasil_teks+kesan item (cocok ACSN)
Alat ASTM ──TCP E1381 (ENQ/STX…ETX cs/EOT)──▶ rekaman E1394 H/P/O/R/L ──▶ hasil_lab
Semua hasil berstatus DIPROSES → tetap WAJIB divalidasi petugas/dokter PK/radiolog.
```

- **Coba ulang**: gangguan jaringan/timeout → antre lagi (backoff 1, 2, 4 … 60 menit, maks 6×, worker tiap
  menit) lalu **GAGAL**. ACK `AE/AR` → **DITOLAK** (tidak diulang otomatis; perbaiki data lalu "Kirim ulang"
  di detail pesan). Kirim ulang membangun pesan dari data terkini dengan control id yang sama.
- **Idempoten**: satu order hanya punya satu NW aktif (tombol manual `POST /hl7/order/:id/kirim` boleh
  memaksa). Pesan masuk dengan pasangan pengirim (MSH-3^MSH-4) + control id (MSH-10) yang sama dibalas
  `AA "Duplikat"` tanpa diproses ulang; pesan yang dulu galat boleh dikirim ulang dengan control id sama.
- Pengiriman tidak pernah menggagalkan pelayanan (pendengar event menangkap semua galat).

### 1.2 Pemetaan pesan

**ORM^O01 keluar** (HL7 v2.3.1 bab 4; radiologi mengikuti IHE RAD-4 *Procedure Scheduled*):

| Segmen-field | Isi | Sumber SIMRS |
|---|---|---|
| MSH-3 / MSH-4 | aplikasi / fasilitas pengirim | konfigurasi `sending_app` / `sending_facility` |
| MSH-5 | aplikasi penerima | `lis_app` / `ris_app` |
| MSH-9 · MSH-10 · MSH-12 | `ORM^O01` · control id unik ≤ 20 · versi (bawaan 2.3.1) | `hl7_pesan.control_id` |
| PID-3 | `No.RM^^^<fasilitas>^MR` | `pasien.no_rm` |
| PID-5 · PID-7 · PID-8 | nama · tgl lahir `YYYYMMDD` · `M/F` | `pasien.nama`, `tanggal_lahir`, `jenis_kelamin` (L/P) |
| PV1-2 · PV1-3 · PV1-8 · PV1-19 | kelas `O/E/I` · unit · dokter pengirim · no. kunjungan | `kunjungan.jenis`, `unit`, `order_penunjang.dokter_pengirim_id`, `no_registrasi` |
| ORC-1 · ORC-2 · ORC-4 · ORC-5 | `NW`/`CA` · placer `no_order^SIMRS` · grup · `SC`/`CA` | `order_penunjang.no_order` |
| ORC-7 / OBR-27 | quantity/timing: waktu order & prioritas `S`(CITO)/`R` | `prioritas`, `waktu_order` |
| OBR-2 | placer order number = no. order | `no_order` |
| OBR-4 | lab: `LOINC^nama^LN^kode^nama^L` (bila ada LOINC) atau `kode^nama^L` | `layanan.kode/nama/loinc` |
| OBR-5 · OBR-6/7 · OBR-13 · OBR-16 | prioritas · waktu · info klinis · dokter | `diagnosa_klinis` (+ catatan) |
| **OBR-18 / OBR-19 / OBR-20** | **Accession Number** / Requested Procedure ID / SPS ID (radiologi) | `order_penunjang_item.acsn` (≤ 16 karakter, VR SH DICOM 0008,0050) |
| **OBR-24** | modalitas DICOM (`CR`, `DX`, `CT`, `MR`, `US`, …); lab: `LAB` | `layanan.dicom_modalitas` |

Satu pasangan ORC+OBR per pemeriksaan. Nilai di-escape (`\F\ \S\ \T\ \R\ \E\`), segmen diakhiri CR,
bingkai MLLP `0x0B … 0x1C 0x0D`.

**ORU^R01 masuk** (HL7 v2.3.1 bab 7): order dicari dari OBR-2 (placer) lalu OBR-3 (filler), juga tanpa
akhiran `-n`. Lab: OBX-3.1 = `lab_parameter.kode` (tidak peka huruf besar) atau LOINC bila OBX-3.3 = `LN`;
OBX-5 = nilai (100 karakter); OBX-11 `D/X/W` diabaikan. Pemetaan dipakai bersama dengan API LIS JSON
(`modules/lis/lis.mapping.js`). Radiologi: item dicocokkan lewat **OBR-18 (ACSN)** (atau satu-satunya item);
OBX `TX/FT/ST` → `hasil_teks`, OBX berkode/bernama `IMP`/`KESAN`/`IMPRESSION`/`CONCLUSION` → `kesan`;
repetisi `~` dan `\.br\` menjadi baris baru. Balasan: `AA` (diterima), `AE` (order/parameter tidak cocok,
order terkunci), `AR` (pesan rusak / tipe selain ORU^R01). ACK tak diminta tidak dibalas.

**ASTM E1394** (CLSI LIS2-A2): H-5 = pengirim, O-3 = Specimen ID (isi **no. order** di alat/barcode), R-3
`^^^kode` = `lab_parameter.kode`, R-4 nilai, R-5 satuan. Lapisan E1381 (LIS1-A): `ENQ`→`ACK`, bingkai
`STX FN teks ETB|ETX C1C2 CR LF` (checksum mod 256), bingkai rusak → `NAK`, bingkai ulang → `ACK`,
`EOT` menutup transmisi. Order *download* ke alat ASTM (host query) belum didukung — gunakan LIS/middleware.

### 1.3 Penyiapan (Konsol Sistem → Integrasi → "Gateway HL7 v2 / ASTM")

| Field | Keterangan |
|---|---|
| Host & port LIS / broker MWL-RIS | IP/nama host di LAN RS. Kosong = order jenis itu tidak dikirim. Port 1024–65535. |
| Nama aplikasi (MSH-3/4/5), versi HL7 | Sesuaikan dengan yang diharapkan LIS/broker (mis. dcm4chee-arc HL7 service, Mirth, Orthanc + plugin worklist lewat broker). |
| Pendengar hasil (bool), alamat bind, port MLLP, port ASTM | Pendengar dikelola supervisor (cek tiap menit; perubahan konfigurasi berlaku ≤ 1 menit tanpa restart). |
| IP sumber diizinkan | Daftar IP LIS/RIS/alat yang boleh mengirim hasil (sangat disarankan). |
| Ukuran pesan maksimum (KB) | Bawaan 1024 KB, maks 8 MB. |

**Layanan radiologi**: isi kode modalitas DICOM (`layanan.dicom_modalitas`) agar broker MWL menempatkan
order ke modalitas yang benar. **Uji koneksi** mengirim `NMD^N02` (tanpa data pasien) ke LIS & RIS.

### 1.4 Keamanan

- MLLP tidak memiliki autentikasi/enkripsi: jalankan hanya di **LAN/VLAN alat** atau lewat VPN/terowongan
  TLS (mis. stunnel), batasi dengan **daftar IP sumber** + firewall port pendengar.
- Host tujuan diperiksa saat dihubungi (anti SSRF): alamat link-local/metadata (169.254.x.x), `0.0.0.0`,
  multicast **selalu ditolak**; port < 1024 ditolak; alamat privat LAN diizinkan.
- Pendengar: ukuran pesan dibatasi, koneksi menganggur diputus (2 menit), maks 20 koneksi, galat per
  koneksi tidak menjatuhkan proses.
- `hl7_pesan.payload` **disamarkan** sebelum disimpan: PID-2/4/5/6/7/9/11/12/13/14/19/20/21, NK1, GT1, IN1,
  rekaman ASTM P (nama, tgl lahir, alamat, telepon, dokter). No. RM dipertahankan untuk penelusuran.
  `integrasi_log` hanya berisi no. order + status. Pesan lengkap tidak pernah disimpan.
- Izin: `hl7.lihat` (log; bawaan untuk peran LAB, RADIOLOGI, ADMIN — migrasi 614), `hl7.kelola` (kirim
  ulang/manual), `sistem.integrasi` (konfigurasi). Semua aksi tulis → `audit_log`.

### 1.5 Server tiruan & yang perlu diverifikasi dengan perangkat asli

`node scripts/mock-integrasi/server.js --mllp 2575` (port 0 = acak; baris `SIAP … mllp=<port>`)
menerima ORM^O01/NMD^N02 lewat MLLP, memvalidasinya (`validasi.js#cekPesanHl7`: MSH, PID-3 MR, PV1,
pasangan ORC/OBR, ORC-1, OBR-4, OBR-18 ≤ 16 karakter & OBR-24 modalitas untuk radiologi, terminator CR),
membalas ACK AA/AE, dan merekam ke `GET /__log?layanan=HL7_LIS|HL7_RIS`. Paksa penolakan:
`POST /__atur {"gagal":[{"pola":"^HL7_RIS","kali":1,"kode":"AE"}]}`.

Perlu diuji dengan perangkat/broker sungguhan: pemetaan field broker MWL tertentu (sebagian broker
membaca ACSN dari ORC-2/IPC-1 HL7 v2.5.1 OMI^O23 — gunakan transformasi broker bila perlu), Study Instance
UID (ZDS-1, tidak dikirim; dibuat broker/modalitas), kode parameter alat (OBX-3/R-3) vs `lab_parameter.kode`,
pengodean karakter non-ASCII (UTF-8 vs ISO-8859-1 — SIMRS mengirim UTF-8), dan perilaku alat ASTM
saat bingkai > 240 karakter.

### 1.6 ADT keluar & viewer DICOMweb (paket B1)

- **ADT (N2-37)**: bila "Kirim ADT ke LIS/RIS" diaktifkan di Konsol Sistem → Integrasi → Gateway HL7, SIMRS
  mengirim `ADT^A01^ADT_A01` (admisi RI) / `A04` (registrasi RJ/IGD) saat `kunjungan.dibuat`, `ADT^A03^ADT_A03`
  saat pulang, `ADT^A08^ADT_A01` saat data pasien berubah (PV1-2 `N`), `ADT^A40^ADT_A39` saat gabung pasien
  (MRG-1 = No. RM duplikat). Segmen MSH/EVN/PID/PV1(/MRG); dibangun ulang dari data terkini, disimpan tersamar,
  coba ulang sama dengan ORM. Manual: `POST /hl7/adt/kunjungan/:id {event}`, `POST /hl7/adt/pasien/:id`.
- **DICOMweb (N2-39)**: Konsol Sistem → Integrasi → PACS: `dicomweb_url` (dcm4chee `…/aets/{AET}/rs`, Orthanc
  `…/dicom-web`), autentikasi none/basic/bearer (rahasia terenkripsi). SIMRS menjadi proxy berizin QIDO-RS/WADO-RS
  (`/penunjang/order/:id/dicom…`): studi dicari per ACSN item, setiap akses dicek izin + akses kunjungan, studi
  yang AccessionNumber-nya bukan milik item ditolak 403, gambar = JPEG `rendered`. Tombol **Lihat citra** di
  drawer order radiologi & panel penunjang RME.

## 2. FHIR R4 internal (baca-saja, M2M)

Lapisan HL7 **FHIR R4 4.0.1** baca-saja untuk sistem lain di lingkungan RS (TTE, bridging klaim,
data warehouse, aplikasi mitra) — backlog **P2-19**, dasar SEB 2431/2026 (API M2M berbasis FHIR antar
RME–TTE–SATUSEHAT–E-Klaim). Kode: `backend/src/modules/fhir/` (migrasi `615_fhir_api_klien.sql`),
UI: **Sistem → Klien API FHIR** (`/sistem/fhir-api`). Uji: `backend/tests/fhir-api.test.js`.

### 2.1 Endpoint

| Metode & path (prefix `/api/v1/fhir`) | Keterangan |
|---|---|
| `POST /oauth/token` | OAuth2 **client_credentials** (RFC 6749 §4.4). `Content-Type: application/x-www-form-urlencoded`, `grant_type=client_credentials`, kredensial lewat **HTTP Basic** (`client_id:client_secret`, RFC 6749 §2.3.1) atau field form `client_id`/`client_secret`; `scope` opsional untuk mempersempit. Respons `{access_token, token_type:"Bearer", expires_in:900, scope}`; galat `invalid_client` (401), `invalid_scope`, `unsupported_grant_type`, `invalid_request` (400). |
| `GET /r4/metadata` | CapabilityStatement (publik) — daftar resource, parameter pencarian, URL token. |
| `GET /r4/Patient/{id}` · `GET /r4/Patient?identifier=` · `?_id=` | Sistem identifier: `urn:simrs:no-rm` (No. RM, juga bila tanpa sistem), `https://fhir.kemkes.go.id/id/nik`, `https://fhir.kemkes.go.id/id/ihs-number`, `urn:simrs:no-bpjs` (butuh `simrs/identitas-lengkap.read`). |
| `GET /r4/Encounter/{id}` · `?patient=` · `?identifier=urn:simrs:no-registrasi\|…` · `?date=ge2026-10-01&date=le2026-10-31` | Status mengikuti pemetaan SATUSEHAT (`arrived/triaged/in-progress/finished/cancelled`), `class` v3-ActCode AMB/EMER/IMP, `dischargeDisposition` HL7. |
| `GET /r4/Composition/{id}` · `?patient=` · `?encounter=` | Resume medis (asesmen `RESUME_MEDIS`): type LOINC 88645-7 / 34105-7 / 97663-9, section LOINC (narasi di-escape XHTML) — sama dengan kiriman SATUSEHAT. |
| `GET /r4/DocumentReference/{id}` · `?patient=` · `?encounter=` | Dokumen TTE (`tte_dokumen`; `docStatus` final bila sudah ditandatangani) + lampiran pasien/kunjungan. `content.attachment.url` → `Binary`. |
| `GET /r4/Binary/{id}` | Isi berkas (PDF/gambar) dengan Content-Type aslinya. Butuh scope `system/DocumentReference.read`. |

Paging: `_count` (0–100, bawaan 20) & `_offset`; Bundle `searchset` berisi `total` dan tautan `self/next/previous`.
Parameter pencarian yang tidak dikenal **ditolak 400** (bukan diabaikan). Galat selalu `OperationOutcome`
(`401` + `WWW-Authenticate: Bearer`, `403 insufficient_scope`, `404`, `400`, `429 throttled`).
Base URL di `fullUrl`/tautan memakai env `FHIR_BASE_URL` bila diisi (disarankan di belakang reverse proxy).

### 2.2 Otentikasi & scope

- Bearer token (JWT 15 menit) dari `/oauth/token`, **atau** header `X-API-Key: <client_id>.<client_secret>`.
- Scope SMART App Launch v2 "system": `system/Patient.read`, `system/Encounter.read`, `system/Composition.read`,
  `system/DocumentReference.read` (`.rs`/`.r` diterima & dinormalkan ke `.read`), `system/*.read` (wildcard, eksplisit).
- Scope khusus SIMRS: `simrs/identitas-lengkap.read` (NIK, No. BPJS, telepon, email, alamat) dan
  `simrs/pasien-rahasia.read` (pasien bertanda rahasia/VIP — tanpa scope ini pasien tersebut **404** dan tidak muncul di pencarian).
- Scope efektif = scope token ∩ izin klien **saat ini** (pencabutan scope oleh admin langsung berlaku).
- **ID resource opak** (32 heksa, AES satu blok atas ID internal + tag tipe): tidak membocorkan nomor urut, ID yang
  diubah/tipe salah → 404. ID stabil selama `APP_KEY` tidak berubah (mengganti `APP_KEY` juga mengubah semua ID FHIR).

### 2.3 Contoh

```bash
curl -s -u "$CLIENT_ID:$CLIENT_SECRET" -d grant_type=client_credentials -d "scope=system/Patient.read system/Encounter.read" \
  https://simrs.rs-anda.id/api/v1/fhir/oauth/token
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://simrs.rs-anda.id/api/v1/fhir/r4/Patient?identifier=https://fhir.kemkes.go.id/id/nik|3171xxxxxxxxxxxx"
curl -s -H "Authorization: Bearer $TOKEN" "https://simrs.rs-anda.id/api/v1/fhir/r4/Encounter?patient=Patient/<id>&date=ge2026-10-01"
```

### 2.4 Keamanan & audit

Lihat [KEAMANAN.md §2.4a](KEAMANAN.md). Ringkas: secret disimpan sebagai HMAC, rotasi/cabut menggugurkan token,
batas laju per klien (`FHIR_RATE_LIMIT`, bawaan 120/menit) & token per IP (`FHIR_TOKEN_RATE_LIMIT`, bawaan 30/menit),
daftar IP/CIDR & masa berlaku per klien, setiap akses → `fhir_akses_log` (termasuk ID pasien yang datanya keluar),
penerbitan token & perubahan klien → `audit_log`.

### 2.5 Batasan

- Baca-saja: tidak ada create/update/delete, `_include`, `_revinclude`, `_history`; pencarian alamat (PDQm `address*`) belum didukung.
- Diagnosis, observasi, obat belum diekspos (cukup lewat Composition/DocumentReference); referensi DPJP/unit/RS
  berupa `display` (tanpa resource Practitioner/Location/Organization).

## Federasi grup RS

Pertukaran antar-instalasi SIMRS v2 dalam satu grup (KPI agregat, master bersama, SSO, rujukan grup) memakai protokol M2M bertanda tangan HMAC — lihat [GRUP-RS.md](GRUP-RS.md).

### 2.6 Profil IHE (paket G3, N3-18)

| Profil / transaksi | Endpoint | Catatan |
|---|---|---|
| **PDQm** ITI-78 | `GET /r4/Patient?family=\|given=\|name=[:exact]&birthdate=…[&gender=]`, `?telecom=phone\|…`, `?mothersMaidenName=…`, `?active=` | Pencarian demografi butuh scope `simrs/pdq-demografi.read` + kriteria minimum (nama + tanggal lahir, atau telecom persis) → 400 bila kurang (anti enumerasi). `telecom` butuh `simrs/identitas-lengkap.read`. Nilai pencarian tidak dicatat di log (disamarkan `***`). |
| **PIXm** ITI-83 | `GET /r4/Patient/$ihe-pix?sourceIdentifier=<system>\|<nilai>[&targetSystem=…]` | `Parameters` berisi `targetIdentifier` (No. RM, IHS; NIK/No. BPJS hanya dengan scope identitas lengkap) + `targetId`. 400 `code-invalid` (sistem sumber tak dikenal), 404 (pasien tak ditemukan), 403 (targetSystem tak dikenal / butuh scope). Log aksi `OPERASI`. |
| **MHD** ITI-67/68 | `GET /r4/DocumentReference?patient=\|patient.identifier=…&status=current[&date=&type=&encounter=]`, `GET /r4/Binary/{id}` | Profil `IHE.MHD.Minimal.DocumentReference`: `masterIdentifier` & `identifier` entryUUID (`urn:uuid`, stabil, HMAC APP_KEY), `securityLabel` (N/R), `attachment.hash` = SHA-1 Base64 dihitung dari berkas (cache; maks 50 MB dibaca per permintaan), `language`, `format` mimeTypeSufficient. |
| **MHD** ITI-66 | `GET /r4/List?patient=\|patient.identifier=…&code=folder&status=current`, `GET /r4/List/{id}` | Satu **Folder** (`IHE.MHD.Minimal.Folder`) per kunjungan yang punya dokumen; scope baru `system/List.read`. SubmissionSet tidak disimpan SIMRS (`code=submissionset` → kosong). |
