/**
 * ALAT UKUR PERFORMA — latensi endpoint baca (p50/p95) terhadap API yang sedang berjalan.
 *
 *   node scripts/perf/bench.mjs --api=http://localhost:4951 --n=30 --out=hasil.json [--filter=pasien]
 *
 * Daftar endpoint dibaca dari --endpoints=<file.json> (array { label, path }) — lihat endpoints.mjs.
 * Setiap request diberi X-Request-Id "b-<label>-<i>" agar bisa dicocokkan dengan log
 * query-counter.mjs (jumlah query per request).
 */
import fs from 'node:fs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')).map(([k, ...v]) => [k, v.join('=') || true]));
const API = arg.api ?? 'http://localhost:4951';
const N = Number(arg.n ?? 30);
const WARM = Number(arg.warm ?? 2);
const USER = arg.user ?? 'admin';
const PASS = arg.pass ?? 'Admin12345';
const TIMEOUT = Number(arg.timeout ?? 120_000);

let cookie = '';
let loginAt = 0;
async function login() {
  const r = await fetch(`${API}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'simrs' },
    body: JSON.stringify({ username: USER, password: PASS }),
  });
  if (!r.ok) throw new Error(`login gagal ${r.status} ${await r.text()}`);
  cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  loginAt = Date.now();
}
async function ensureLogin() {
  if (!cookie || Date.now() - loginAt > 8 * 60_000) await login();
  return cookie;
}

const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};

/** Setelah timeout klien, hentikan query yang masih berjalan di server agar tidak mengganggu pengukuran berikutnya. */
async function hentikanQueryLama() {
  if (!process.env.DB_NAME) return;
  const mysql = (await import('mysql2/promise')).default;
  const c = await mysql.createConnection({ host: process.env.DB_HOST ?? '127.0.0.1', port: Number(process.env.DB_PORT ?? 3306), user: process.env.DB_USER ?? 'root', password: process.env.DB_PASSWORD ?? '' });
  try {
    const [rows] = await c.query("SELECT ID FROM information_schema.PROCESSLIST WHERE DB = ? AND COMMAND = 'Query' AND TIME >= ?", [process.env.DB_NAME, Math.floor(TIMEOUT / 1000) - 5]);
    for (const r of rows) await c.query(`KILL QUERY ${Number(r.ID)}`).catch(() => {});
  } finally {
    await c.end();
  }
}

async function one(path, rid) {
  const t0 = performance.now();
  let r;
  let buf;
  try {
    r = await fetch(`${API}/api/v1${path}`, { headers: { cookie, 'x-request-id': rid, 'accept-encoding': 'gzip' }, signal: AbortSignal.timeout(TIMEOUT) });
    buf = await r.arrayBuffer();
  } catch {
    await hentikanQueryLama();
    // Batas waktu klien: dicatat sebagai TIMEOUT (latensi = batas waktu, nilai sebenarnya lebih besar).
    return { ms: performance.now() - t0, status: 'TIMEOUT', bytes: 0, wire: 0 };
  }
  return { ms: performance.now() - t0, status: r.status, bytes: buf.byteLength, wire: Number(r.headers.get('content-length') ?? 0) };
}

async function main() {
  const endpoints = (await import(new URL(arg.endpoints ?? './endpoints.mjs', import.meta.url))).default;
  let list = arg.filter ? endpoints.filter((e) => e.label.includes(arg.filter)) : endpoints;
  if (arg.from) list = list.slice(Math.max(0, list.findIndex((e) => e.label === arg.from)));
  if (arg.labels) {
    const pilih = String(arg.labels).split(',');
    list = list.filter((e) => pilih.some((x) => e.label.startsWith(x)));
  }
  const out = [];
  for (const e of list) {
    await ensureLogin();
    const rid = `b-${e.label.replace(/[^A-Za-z0-9._-]/g, '_')}`.slice(0, 50);
    let st = 0;
    // Pemanasan; endpoint yang sangat lambat (> 3 dtk) dibatasi 2 sampel agar total waktu uji wajar.
    let warmMs = 0;
    for (let i = 0; i < WARM; i++) {
      const w = await one(e.path, `${rid}-w${i}x`);
      warmMs = w.status === 'TIMEOUT' ? Math.max(w.ms, TIMEOUT) : w.ms;
      if (warmMs > 3000) break;
    }
    // > 30 dtk (atau timeout): cukup satu sampel (pemanasan itu sendiri) — angka sudah menunjukkan masalahnya.
    const n = warmMs > 30_000 ? 0 : warmMs > 3000 ? 2 : N;
    if (n === 0) {
      out.push({ label: e.label, path: e.path, status: 'LAMBAT', p50: +warmMs.toFixed(1), p95: +warmMs.toFixed(1), mean: +warmMs.toFixed(1), n: 1, bytes: 0 });
      console.log(`SLOW ${warmMs.toFixed(0).padStart(8)} (1 sampel)  ${e.label}`);
      continue;
    }
    const batasMs = Number(arg.budget ?? 60_000);
    const t0 = performance.now();
    const ms = [];
    let bytes = 0;
    for (let i = 0; i < n && (i < 3 || performance.now() - t0 < batasMs); i++) {
      const r = await one(e.path, `${rid}-${String(i).padStart(3, '0')}x`);
      ms.push(r.ms);
      st = r.status;
      bytes = r.bytes;
    }
    const row = { label: e.label, path: e.path, status: st, p50: +pct(ms, 50).toFixed(1), p95: +pct(ms, 95).toFixed(1), mean: +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(1), n: ms.length, bytes };
    out.push(row);
    console.log(`${row.status} ${String(row.p50).padStart(8)} ${String(row.p95).padStart(8)} n=${row.n}  ${row.label}`);
  }
  if (arg.out) fs.writeFileSync(arg.out, JSON.stringify(out, null, 2));
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
