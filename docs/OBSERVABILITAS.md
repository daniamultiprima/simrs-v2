# Observabilitas — metrik, cek kesehatan, alert (SIMRS v2)

Ringkas: **`/health/ready`** untuk load balancer, **`/metrics`** (format Prometheus, terlindungi)
untuk sistem pemantauan RS, **alert bawaan** ke admin, dan panel **Konsol Super Admin → Kesehatan
Sistem**. Kode: `src/core/metrik.js`, `src/core/observabilitas.js`, `src/core/pekerja.js`,
`src/modules/observabilitas/`. Migrasi 720.

## 1. Cek kesehatan

| Endpoint | Isi | Kode |
|---|---|---|
| `GET /health` | proses hidup (lama, tetap) | 200 |
| `GET /health/live` | alias liveness | 200 |
| `GET /health/ready` | DB menjawab `SELECT 1` ≤ 3 dtk; status adapter realtime | 200 `siap` / 200 `terganggu` (Redis putus — API tetap melayani) / **503** `tidak_siap` (DB) |

Tanpa data sensitif, `Cache-Control: no-store`. Dipakai `HEALTHCHECK` Docker & health check LB.

## 2. Metrik Prometheus — `GET /metrics`

**Nonaktif (404) sampai dikonfigurasi** di `.env` backend:

```ini
METRICS_TOKEN=<acak ≥ 24 karakter>          # header Authorization: Bearer <token>
METRICS_IZIN_IP=10.0.0.20,10.1.0.0/16       # IP/CIDR pengakses (alamat TCP asli, BUKAN X-Forwarded-For)
```

Salah satu cukup. Scrape **langsung ke port backend** dari jaringan internal (jangan dibuka
lewat reverse proxy publik). Akses ditolak tercatat sebagai peristiwa keamanan `METRIK_DITOLAK`
(ikut diteruskan ke SIEM).

| Metrik | Jenis | Label | Arti |
|---|---|---|---|
| `simrs_http_requests_total` | counter | method, route, status | request per **pola rute** (`/api/v1/pasien/:id`, bukan URL → tanpa ID/NIK di label) |
| `simrs_http_request_duration_seconds` | histogram | method, route | latensi (bucket 5 ms – 30 dtk) |
| `simrs_db_up`, `simrs_db_ping_detik` | gauge | — | DB menjawab & latensi ping |
| `simrs_db_pool_koneksi` | gauge | keadaan=total/bebas/menunggu | pool mysql2 |
| `simrs_db_transaksi_aktif` / `_antre` | gauge | — | pembatas transaksi (PERFORMA.md §2.2) |
| `simrs_antrean_tertunda` | gauge | antrean | item belum terkirim: satusehat, bpjs_antrean, notifikasi, hl7_keluar, siem |
| `simrs_antrean_umur_tertua_detik` | gauge | antrean | umur item **jatuh tempo** tertua yang belum diproses (ukuran macet) |
| `simrs_antrean_gagal_24j` | gauge | antrean | gagal permanen 24 jam |
| `simrs_integrasi_aktif` | gauge | antrean | integrasi pemilik antrean aktif |
| `simrs_pekerja_terakhir_sukses_timestamp_seconds` | gauge | pekerja | putaran sukses terakhir (lintas instans) |
| `simrs_pekerja_gagal_beruntun`, `_durasi_detik`, `_interval_detik` | gauge | pekerja | kesehatan pekerja latar |
| `simrs_socketio_koneksi`, `simrs_socketio_adapter_terhubung` | gauge | adapter | realtime |
| `simrs_alert_aktif` | gauge | kode, tingkat | alert bawaan yang sedang aktif |
| `simrs_process_*`, `nodejs_eventloop_lag_seconds` | gauge | — | memori, uptime, jeda event loop p99 |

Antrean di-cache 30 dtk (aman di-scrape tiap 15–60 dtk). Seri HTTP dibatasi 5.000 per metrik.

Contoh `prometheus.yml`:

```yaml
scrape_configs:
  - job_name: simrs-api
    scrape_interval: 30s
    authorization: { type: Bearer, credentials_file: /etc/prometheus/simrs-token }
    static_configs: [{ targets: ["10.0.0.11:4000", "10.0.0.12:4000"] }]
```

Contoh aturan alert Prometheus:

```yaml
groups:
  - name: simrs
    rules:
      - alert: SimrsDatabaseMati
        expr: simrs_db_up == 0
        for: 2m
      - alert: SimrsAntreanSatusehatMacet
        expr: simrs_antrean_umur_tertua_detik{antrean="satusehat"} > 3600 and on() simrs_integrasi_aktif{antrean="satusehat"} == 1
        for: 10m
      - alert: SimrsPekerjaGagal
        expr: simrs_pekerja_gagal_beruntun >= 3
      - alert: SimrsGalat5xxTinggi
        expr: sum(rate(simrs_http_requests_total{status=~"5.."}[5m])) / sum(rate(simrs_http_requests_total[5m])) > 0.02
        for: 10m
      - alert: SimrsLatensiP95
        expr: histogram_quantile(0.95, sum by (le) (rate(simrs_http_request_duration_seconds_bucket[5m]))) > 2
        for: 10m
```

## 3. Alert bawaan (tanpa Prometheus)

Pekerja `observabilitas-alert` (tiap 5 menit, satu instans via kunci) menilai:

| Kode | Kondisi (ambang bawaan) | Tingkat |
|---|---|---|
| `ANTREAN:<antrean>` | item jatuh tempo tertua ≥ ambang menit (SATUSEHAT 60, BPJS 30, notifikasi 30, HL7 30, SIEM 30) — **hanya bila integrasinya aktif** | PERINGATAN; KRITIS bila ≥ 3× ambang |
| `ANTREAN_GAGAL:<antrean>` | ≥ 50 item gagal permanen dalam 24 jam | PERINGATAN |
| `PEKERJA_GAGAL:<nama>` | gagal ≥ 3× berturut-turut | KRITIS |
| `PEKERJA_MACET:<nama>` | tidak selesai > maks(3× jadwal, jadwal + 5 menit) | PERINGATAN |

Notifikasi ke pemegang izin `sistem.kelola`: **toast realtime** di halaman mana pun (room
`unit:SISTEM`) dan **email** (bila integrasi SMTP aktif & opsi email dicentang) — saat muncul,
naik tingkat, diulang tiap 6 jam selama aktif, dan saat pulih. Ambang diatur di *Konsol →
Kesehatan Sistem → Ambang alert* (grup pengaturan `observabilitas`, PUT `/pengaturan/observabilitas`).
Catatan: bila yang macet justru antrean notifikasi/SMTP, email alert ikut tertahan — toast &
panel tetap jalan.

## 4. Panel Konsol → Kesehatan Sistem

API `GET /api/v1/observabilitas/ringkasan` (izin `sistem.kelola`, segar 30 dtk): kesiapan, alert
aktif, antrean, pekerja latar (lintas instans), rute HTTP (instans yang melayani; galat 5xx,
rata-rata, p95), pool DB, proses. `GET /observabilitas/alert` (riwayat), `POST
/observabilitas/alert/evaluasi` (evaluasi sekarang, diaudit).
