/**
 * METRIK FORMAT PROMETHEUS (N2-33) — tanpa dependensi tambahan.
 *
 * Format eksposisi teks Prometheus 0.0.4 (https://prometheus.io/docs/instrumenting/exposition_formats/):
 *   # HELP nama keterangan
 *   # TYPE nama counter|gauge|histogram
 *   nama{label="nilai"} 123
 *
 * Isi bawaan:
 *  - simrs_http_requests_total{method,route,status}            jumlah request per RUTE (pola, bukan URL)
 *  - simrs_http_request_duration_seconds{method,route}         histogram latensi
 *  - simrs_db_pool_*                                           koneksi pool & antrean transaksi (db/pool.js)
 *  - simrs_process_* / nodejs_eventloop_lag_seconds            memori, uptime, jeda event loop
 *  - kolektor tambahan didaftarkan lewat daftarkanKolektor() (antrean integrasi, pekerja latar,
 *    Socket.IO — lihat core/observabilitas.js).
 *
 * Label `route` diambil dari pola rute Express (mis. /api/v1/pasien/:id) yang dicatat SAAT rute
 * cocok — bukan URL mentah — sehingga ID pasien/nomor RM tidak pernah menjadi label (tanpa data
 * pribadi & kardinalitas terbatas). Request yang tidak cocok rute mana pun → route="tidak_cocok".
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { statistikPool } from '../db/pool.js';

const BUCKET_DETIK = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];
const MAKS_SERI = 5_000; // pengaman kardinalitas per metrik

/** Escape nilai label sesuai spesifikasi (\\, ", baris baru). */
export function escLabel(v) {
  return String(v ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

/** {a:1,b:'x'} → '{a="1",b="x"}' (urutan kunci dipertahankan). */
export function teksLabel(labels) {
  const e = Object.entries(labels ?? {});
  if (!e.length) return '';
  return `{${e.map(([k, v]) => `${k}="${escLabel(v)}"`).join(',')}}`;
}

/** Format angka Prometheus (NaN/Inf ditulis sesuai spesifikasi). */
export function angka(v) {
  if (v === Infinity) return '+Inf';
  if (v === -Infinity) return '-Inf';
  if (typeof v !== 'number' || Number.isNaN(v)) return 'NaN';
  return String(v);
}

// ---- Counter & histogram HTTP ---------------------------------------------------------------
const httpTotal = new Map(); // kunci label → { labels, n }
const httpDurasi = new Map(); // kunci label → { labels, bucket[], sum, count }
let seriDibuang = 0;

function kunciLabel(labels) {
  return teksLabel(labels);
}

/** Catat satu request (dipakai middleware & tes). */
export function catatRequest({ method, route, status, detik }) {
  const lt = { method, route, status: String(status) };
  const kt = kunciLabel(lt);
  let c = httpTotal.get(kt);
  if (!c) {
    if (httpTotal.size >= MAKS_SERI) {
      seriDibuang += 1;
      return;
    }
    c = { labels: lt, n: 0 };
    httpTotal.set(kt, c);
  }
  c.n += 1;

  const ld = { method, route };
  const kd = kunciLabel(ld);
  let h = httpDurasi.get(kd);
  if (!h) {
    if (httpDurasi.size >= MAKS_SERI) {
      seriDibuang += 1;
      return;
    }
    h = { labels: ld, bucket: BUCKET_DETIK.map(() => 0), sum: 0, count: 0 };
    httpDurasi.set(kd, h);
  }
  for (let i = 0; i < BUCKET_DETIK.length; i++) if (detik <= BUCKET_DETIK[i]) h.bucket[i] += 1;
  h.sum += detik;
  h.count += 1;
}

/** Kosongkan metrik HTTP (hanya untuk tes). */
export function resetMetrikHttp() {
  httpTotal.clear();
  httpDurasi.clear();
  seriDibuang = 0;
}

/** Pola rute → string label aman. */
function polaRute(path) {
  if (typeof path === 'string') return path;
  if (Array.isArray(path)) return path.filter((p) => typeof p === 'string').join('|') || 'pola';
  return 'pola';
}

/**
 * Middleware: ukur latensi & status per pola rute. Pasang PALING AWAL (sebelum router).
 * Pola rute ditangkap lewat setter `req.route` — router Express mengisinya tepat saat rute cocok,
 * ketika `req.baseUrl` masih berisi prefiks lengkap (setelah galat dilempar, baseUrl sudah
 * dipulihkan ke induk sehingga tidak bisa dibaca belakangan).
 */
export function middlewareMetrik(req, res, next) {
  const mulai = process.hrtime.bigint();
  let rute = null;
  let nilaiRoute;
  Object.defineProperty(req, 'route', {
    configurable: true,
    enumerable: true,
    get: () => nilaiRoute,
    set: (v) => {
      nilaiRoute = v;
      if (v?.path != null) rute = `${req.baseUrl ?? ''}${polaRute(v.path)}`;
    },
  });
  res.on('finish', () => {
    const detik = Number(process.hrtime.bigint() - mulai) / 1e9;
    let label = rute;
    if (!label) {
      const p = String(req.originalUrl ?? '').split('?')[0];
      label = p.startsWith('/files/public/') ? '/files/public' : p === '/health' ? '/health' : 'tidak_cocok';
    }
    catatRequest({ method: req.method, route: label.slice(0, 200), status: res.statusCode, detik });
  });
  next();
}

// ---- Kolektor ----------------------------------------------------------------------------
/**
 * @typedef {{ nama: string, tipe: 'gauge'|'counter', bantuan: string, sampel: Array<{ labels?: Record<string, any>, nilai: number }> }} Keluarga
 */
/** @type {Array<() => Promise<Keluarga[]>|Keluarga[]>} */
const kolektor = [];

/** Daftarkan fungsi yang mengembalikan keluarga metrik saat di-scrape. Galat kolektor tidak menggagalkan scrape. */
export function daftarkanKolektor(fn) {
  kolektor.push(fn);
}

const lag = monitorEventLoopDelay({ resolution: 20 });
lag.enable();

function kolektorProses() {
  const m = process.memoryUsage();
  const pool = statistikPool();
  /** @type {Keluarga[]} */
  const out = [
    { nama: 'simrs_process_resident_memory_bytes', tipe: 'gauge', bantuan: 'Memori resident proses (byte)', sampel: [{ nilai: m.rss }] },
    { nama: 'simrs_process_heap_used_bytes', tipe: 'gauge', bantuan: 'Heap V8 terpakai (byte)', sampel: [{ nilai: m.heapUsed }] },
    { nama: 'simrs_process_uptime_seconds', tipe: 'gauge', bantuan: 'Lama proses berjalan (detik)', sampel: [{ nilai: Math.round(process.uptime()) }] },
    { nama: 'nodejs_eventloop_lag_seconds', tipe: 'gauge', bantuan: 'Jeda event loop p99 sejak scrape sebelumnya (detik)', sampel: [{ nilai: lag.percentile(99) / 1e9 }] },
    { nama: 'simrs_db_pool_batas', tipe: 'gauge', bantuan: 'Ukuran maksimum pool koneksi (DB_POOL_SIZE)', sampel: [{ nilai: pool.batas }] },
    {
      nama: 'simrs_db_pool_koneksi',
      tipe: 'gauge',
      bantuan: 'Koneksi pool per keadaan (total dibuka, bebas, permintaan menunggu koneksi)',
      sampel: [
        { labels: { keadaan: 'total' }, nilai: pool.total ?? NaN },
        { labels: { keadaan: 'bebas' }, nilai: pool.bebas ?? NaN },
        { labels: { keadaan: 'menunggu' }, nilai: pool.antre ?? NaN },
      ],
    },
    { nama: 'simrs_db_transaksi_aktif', tipe: 'gauge', bantuan: 'Transaksi DB yang sedang berjalan', sampel: [{ nilai: pool.transaksi_aktif }] },
    { nama: 'simrs_db_transaksi_antre', tipe: 'gauge', bantuan: 'Transaksi DB yang antre slot (pembatas kehabisan koneksi)', sampel: [{ nilai: pool.transaksi_antre }] },
    { nama: 'simrs_metrik_seri_dibuang_total', tipe: 'counter', bantuan: 'Seri metrik HTTP yang dibuang karena batas kardinalitas', sampel: [{ nilai: seriDibuang }] },
  ];
  lag.reset();
  return out;
}

/** Render keluarga metrik → teks. */
export function renderKeluarga(k) {
  const baris = [`# HELP ${k.nama} ${k.bantuan.replace(/\n/g, ' ')}`, `# TYPE ${k.nama} ${k.tipe}`];
  for (const s of k.sampel) baris.push(`${k.nama}${teksLabel(s.labels)} ${angka(s.nilai)}`);
  return baris.join('\n');
}

function renderHttp() {
  const out = [];
  out.push('# HELP simrs_http_requests_total Jumlah request HTTP per metode, pola rute, dan kode status');
  out.push('# TYPE simrs_http_requests_total counter');
  for (const c of httpTotal.values()) out.push(`simrs_http_requests_total${teksLabel(c.labels)} ${c.n}`);
  out.push('# HELP simrs_http_request_duration_seconds Latensi request HTTP per metode & pola rute (detik)');
  out.push('# TYPE simrs_http_request_duration_seconds histogram');
  for (const h of httpDurasi.values()) {
    BUCKET_DETIK.forEach((b, i) => out.push(`simrs_http_request_duration_seconds_bucket${teksLabel({ ...h.labels, le: b })} ${h.bucket[i]}`));
    out.push(`simrs_http_request_duration_seconds_bucket${teksLabel({ ...h.labels, le: '+Inf' })} ${h.count}`);
    out.push(`simrs_http_request_duration_seconds_sum${teksLabel(h.labels)} ${h.sum}`);
    out.push(`simrs_http_request_duration_seconds_count${teksLabel(h.labels)} ${h.count}`);
  }
  return out.join('\n');
}

/** Seluruh metrik dalam format teks Prometheus. */
export async function renderMetrik() {
  const bagian = [renderHttp(), ...kolektorProses().map(renderKeluarga)];
  const gagal = [];
  for (const fn of kolektor) {
    try {
      for (const k of await fn()) bagian.push(renderKeluarga(k));
    } catch (err) {
      gagal.push(String(err?.message ?? err).slice(0, 100));
    }
  }
  bagian.push(
    renderKeluarga({ nama: 'simrs_metrik_kolektor_gagal', tipe: 'gauge', bantuan: 'Jumlah kolektor metrik yang gagal pada scrape ini', sampel: [{ nilai: gagal.length }] }),
  );
  return `${bagian.join('\n')}\n`;
}

/** Ringkasan HTTP (untuk panel Konsol): per rute, urut jumlah galat 5xx lalu p95 kasar. */
export function ringkasanHttp(batas = 15) {
  const perRute = new Map();
  for (const c of httpTotal.values()) {
    const k = `${c.labels.method} ${c.labels.route}`;
    const r = perRute.get(k) ?? { method: c.labels.method, route: c.labels.route, total: 0, galat_5xx: 0, galat_4xx: 0 };
    r.total += c.n;
    const s = Number(c.labels.status);
    if (s >= 500) r.galat_5xx += c.n;
    else if (s >= 400) r.galat_4xx += c.n;
    perRute.set(k, r);
  }
  for (const h of httpDurasi.values()) {
    const r = perRute.get(`${h.labels.method} ${h.labels.route}`);
    if (!r) continue;
    r.rata_ms = h.count ? Math.round((h.sum / h.count) * 1000) : null;
    // p95 dari histogram = batas atas bucket pertama yang memuat ≥95% observasi.
    const target = h.count * 0.95;
    const i = h.bucket.findIndex((n) => n >= target);
    r.p95_ms_maks = i >= 0 ? Math.round(BUCKET_DETIK[i] * 1000) : null;
  }
  const semua = [...perRute.values()];
  return {
    total: semua.reduce((a, r) => a + r.total, 0),
    galat_5xx: semua.reduce((a, r) => a + r.galat_5xx, 0),
    rute: semua.sort((a, b) => b.galat_5xx - a.galat_5xx || (b.rata_ms ?? 0) - (a.rata_ms ?? 0)).slice(0, batas),
  };
}
