# Arsitektur SIMRS v2

## Gambaran besar

```
 Browser ──▶ Next.js (frontend, :3000) ──rewrites /api, /files, /socket.io──▶ Express API (:4000) ──▶ MySQL 8
               │  halaman, UI, cetak dokumen                 │  validasi, izin, transaksi, audit
               └──────────── Socket.IO (realtime) ◀──────────┘
```

- **Frontend** — Next.js 16 (App Router, React 19, TypeScript) + Tailwind CSS 4.
  Data diambil di browser via TanStack Query; server Next hanya merender kerangka
  dan branding awal.
- **Backend** — Node.js + Express 5 (ESM), mysql2 (pool + prepared statement),
  Zod (validasi), bcrypt, JWT, Socket.IO.
- **Database** — MySQL 8, utf8mb4, InnoDB, foreign key, kolom bertipe tepat.
- **PHP dihapus total.** Semua cetakan (resume, hasil lab, kwitansi, surat, gelang,
  etiket), laporan, layar antrean TV, anjungan, dan dekripsi BPJS kini di Node/Next.

## Struktur folder

```
v2/
├── backend/
│   ├── database/
│   │   ├── migrations/        # 001_schema.sql (+ 0x0_*.sql per modul)
│   │   └── seeds/             # seed.js, form-templates.js
│   ├── scripts/               # migrate.js, etl-v1.js (migrasi data v1)
│   ├── tests/                 # node --test
│   └── src/
│       ├── server.js          # start HTTP + Socket.IO
│       ├── app.js             # middleware global
│       ├── routes.js          # PETA SEMUA ENDPOINT (mulai cari dari sini)
│       ├── config/            # env.js (validasi .env), permissions.js (daftar izin)
│       ├── core/              # errors, http (paginasi), crud (pabrik master), numbering, audit
│       ├── db/pool.js         # koneksi & transaksi
│       ├── middlewares/       # auth, validate, security (CSRF, rate limit), error-handler
│       ├── realtime/socket.js
│       ├── utils/
│       └── modules/<nama>/    # satu folder per domain: *.routes.js, *.service.js, *.schema.js
└── frontend/
    └── src/
        ├── app/
        │   ├── (app)/<menu>/  # halaman setelah login (URL = nama folder)
        │   ├── cetak/...      # dokumen cetak (tanpa sidebar)
        │   ├── kiosk/         # anjungan mandiri (publik)
        │   ├── display/       # layar antrean TV (publik)
        │   └── login/
        ├── components/
        │   ├── ui/            # komponen dasar (Button, Input, Modal, DataTable, Combobox, ...)
        │   ├── layout/        # Sidebar, Topbar, Command palette
        │   ├── forms/         # DynamicForm (formulir asesmen dinamis)
        │   ├── print/         # PrintDocument, kop surat, tanda tangan
        │   ├── providers/     # tema, branding, React Query
        │   └── shared/        # RefSelect, WilayahSelect
        ├── features/<modul>/  # komponen + hook API per modul
        ├── config/            # navigation.ts (menu), master-resources.ts
        ├── hooks/             # useAuth, useUrlState, useSocketEvent, useDebounce
        ├── lib/               # api.ts, format.ts, types.ts, branding.ts
        └── proxy.ts           # redirect ke /login bila belum ada sesi
```

**Mencari kode sebuah fitur:** lihat URL halaman → folder `app/(app)/<url>` →
komponen di `features/<modul>` → endpoint yang dipanggil → prefix di
`backend/src/routes.js` → `modules/<modul>`.

## Konvensi API

- Prefix `/api/v1`. Respons sukses: `{ success: true, data, meta? }`.
  Error: `{ success: false, error: { code, message, details? } }` — `details`
  berisi pesan per field untuk form.
- Daftar berpaginasi: `?page=1&limit=20&q=...&sort=nama&dir=asc` (limit maks 100).
- Request yang mengubah data wajib header `X-Requested-With: simrs` (anti-CSRF);
  `lib/api.ts` menambahkannya otomatis.

## Keamanan (ringkas)

| Ancaman | Penanganan |
|---|---|
| SQL injection (masalah besar v1) | Semua nilai via placeholder `?`; kolom sort/filter via whitelist; `multipleStatements: false` |
| Password bocor | bcrypt cost 12; MD5 v1 di-upgrade otomatis saat login |
| Pencurian token (XSS) | Token di cookie **httpOnly**; access 15 menit, refresh 7 hari berotasi & disimpan sebagai hash |
| CSRF | Cookie SameSite=Lax + header kustom wajib |
| Brute force | Rate limit login 10×/15 menit/IP + kunci akun 15 menit setelah 5× salah |
| Hak akses | Izin per peran dicek di **setiap endpoint** (frontend hanya menyembunyikan tombol) |
| Unggah file berbahaya | Batas ukuran, whitelist MIME + cek magic bytes, SVG dengan script ditolak, nama file acak |
| Kebocoran detail error | Pesan teknis tidak dikirim ke klien di produksi |
| Jejak perubahan | `audit_log` untuk login, create/update/delete, dengan sensor field sensitif |

## Kinerja

- v1 memakai `express-queue activeLimit: 1` → **semua request antre satu per satu**.
  v2 memproses request secara paralel dengan connection pool.
- Semua daftar dipaginasi di server; indeks dibuat untuk pola query utama
  (worklist per unit/status/tanggal, pencarian pasien, FEFO stok).
- Data referensi di-cache (pengaturan 60 detik, izin pengguna 30 detik, React Query di browser).
- Kompresi gzip, `dateStrings` agar tanggal tidak bergeser zona waktu.

## Tampilan dinamis per rumah sakit

Semua identitas visual berasal dari tabel `pengaturan`:

| Grup | Isi |
|---|---|
| `rumah_sakit` | nama, kode, kelas, alamat, kontak, direktur |
| `branding` | logo, warna utama & aksen, gaya sidebar, font, sudut, tema default, slogan, gambar login |
| `dokumen` | warna kop, baris kop (yayasan/grup RS, opsional), logo kanan, footer, font dokumen, ukuran kertas, kota TTD |
| `sistem` | panjang No. RM, layanan biaya admin, depo farmasi default, wajib NIK |

Warna diterapkan sebagai CSS variable (`--brand`, `--accent`); seluruh gradasi
dihitung otomatis dengan `color-mix()`. Mengganti RS penyewa = mengubah
pengaturan + logo, **tanpa build ulang**. Formulir klinis juga dapat disesuaikan
(lihat [FORM-DINAMIS.md](FORM-DINAMIS.md)).
