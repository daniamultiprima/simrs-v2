# Kontainer & CI/CD — SIMRS v2

Berkas: `backend/Dockerfile`, `frontend/Dockerfile`, `docker-compose.yml`,
`.env.compose.example`, `.github/workflows/ci.yml`.

## 1. Image

| Image | Dockerfile / target | Isi | User |
|---|---|---|---|
| `simrs-backend` | `backend/Dockerfile` → `runtime` | Node 24, dependensi produksi (`npm ci --omit=dev`, termasuk optional Redis adapter), `src/`, `database/`, `scripts/`; tanpa `tests/` & `.env`. `AUTO_MIGRATE=false`. HEALTHCHECK `/health/ready`. | `node` (1000) |
| `simrs-backup` | `backend/Dockerfile` → `backup` | Klien resmi MySQL 8.4 (`mysqldump`, `mysql`, `mysqlbinlog`) + Node yang sama — untuk backup penuh, `--binlog`, restore & PITR. | 1000 |
| `simrs-frontend` | `frontend/Dockerfile` | `next build` → `next start`. **`BACKEND_URL` adalah build-arg** (rewrites `/api`, `/files`, `/socket.io` dibekukan saat build). | `node` (1000) |

## 2. docker compose

```bash
cd v2
cp .env.compose.example .env      # isi semua rahasia (APP_KEY, JWT_*, BACKUP_KEY, password DB)
docker compose build
docker compose up -d mysql
docker compose run --rm backend node scripts/migrate.js        # migrasi — sadar, setelah backup
docker compose run --rm backend node database/seeds/seed.js    # sekali, instalasi baru
docker compose up -d                                           # backend + frontend (:3000)
```

- MySQL 8.4.3: utf8mb4, zona `DB_TIMEZONE`, **binlog aktif** (`ROW`, `sync_binlog=1`) untuk PITR &
  replikasi (HA-DR.md), port **tidak** dibuka ke host. Backend juga tidak dibuka ke host — browser
  hanya bicara ke frontend; Prometheus scrape `http://backend:4000/metrics` dari jaringan compose.
- Volume: `mysql-data`, `uploads`, `backups` (salin `backups` ke luar host — aturan 3-2-1).
- Backup: `docker compose --profile alat run --rm backup` (penuh) dan
  `docker compose --profile alat run --rm backup node scripts/backup.js --binlog` (inkremental,
  jadwalkan tiap 15 menit dari cron host). Restore/PITR:
  `docker compose --profile alat run --rm backup node scripts/restore.js --pitr --file=/app/backups/db-….sql.gz.enc --target=simrs_pitr --sampai="…"`.
- Redis (opsional, multi-instans): `SOCKET_ADAPTER=redis`, `REDIS_URL=redis://:pw@redis:6379/0` di
  `.env` lalu `docker compose --profile multi up -d`. Replika backend > 1 butuh reverse proxy
  ber-sticky-session (HA-DR.md §2).
- HTTPS: pasang reverse proxy TLS (nginx/Caddy/Traefik) di depan frontend, lalu
  `COOKIE_SECURE=true`, `ENABLE_HSTS=true` (build ulang frontend), `PUBLIC_URL=https://…`.
- Pembaruan versi: `docker compose build` → backup → `docker compose run --rm backend node
  scripts/migrate.js` → `docker compose up -d`.

## 3. CI (GitHub Actions)

`.github/workflows/ci.yml` — ditulis dengan **v2/ sebagai akar repositori**. Bila repositori
induk berada satu folder di atas, pindahkan ke `<akar>/.github/workflows/` dan beri awalan `v2/`
pada `working-directory` & `cache-dependency-path`.

| Job | Langkah |
|---|---|
| backend | MySQL 8.4.3 service (port **3307** — tes integrasi sengaja dilewati di 3306), `npm ci`, `node --check` seluruh JS, `db:migrate`, `db:seed`, `db:demo`, migrasi ulang (idempoten), `npm test` (seluruh `tests/*.test.js`, konkurensi 1) |
| frontend | `npm ci`, `eslint src` (galat menggagalkan), `tsc --noEmit`, uji logika draf otomatis, `next build` |
| docker | build ketiga image + `docker compose config` (setelah backend & frontend lolos) |

Catatan: `tests/r2-sweep-akses-halaman.test.js` mewajibkan setiap menu terdaftar di
`frontend/src/config/akses-halaman.json` — menu baru gagal sampai berkas itu diperbarui
koordinator (disengaja).
