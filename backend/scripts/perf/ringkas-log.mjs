/**
 * Ringkas log query-counter.mjs per endpoint (label dari X-Request-Id "b-<label>-<i>x").
 *   node scripts/perf/ringkas-log.mjs perf.jsonl [--min-ms=50]
 * Menampilkan: jumlah query/request (deteksi N+1), rata-rata waktu DB, dan query terlama.
 */
import fs from 'node:fs';

const [file, ...rest] = process.argv.slice(2);
const minMs = Number((rest.find((a) => a.startsWith('--min-ms=')) ?? '--min-ms=0').split('=')[1]);
const per = new Map();
for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  const r = JSON.parse(line);
  const m = /^b-(.+)-(w\d|\d{3})x$/.exec(r.rid ?? '');
  if (!m) continue;
  const k = m[1];
  const e = per.get(k) ?? { n: 0, ms: 0, nq: 0, dbms: 0, top: new Map() };
  e.n += 1;
  e.ms += r.ms;
  e.nq += r.nq;
  e.dbms += r.dbms;
  for (const t of r.top) {
    const s = e.top.get(t.sql) ?? { ms: 0, n: 0 };
    s.ms += t.ms;
    s.n += 1;
    e.top.set(t.sql, s);
  }
  per.set(k, e);
}
for (const [k, e] of [...per].sort((a, b) => b[1].ms / b[1].n - a[1].ms / a[1].n)) {
  const avg = e.ms / e.n;
  if (avg < minMs) continue;
  const [sql, s] = [...e.top].sort((a, b) => b[1].ms - a[1].ms)[0] ?? ['', { ms: 0, n: 1 }];
  console.log(`${k.padEnd(28)} avg ${avg.toFixed(1).padStart(9)} ms  q/req ${(e.nq / e.n).toFixed(1).padStart(5)}  db ${(e.dbms / e.n).toFixed(0).padStart(7)} ms | ${(s.ms / s.n).toFixed(0)} ms: ${sql.slice(0, 150)}`);
}
