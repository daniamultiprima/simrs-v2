/**
 * Gabungkan hasil bench.mjs (sebelum vs sesudah) menjadi tabel Markdown.
 *   node scripts/perf/banding.mjs --sebelum=a.json,b.txt --sesudah=c.json,d.json
 * Berkas .txt = keluaran konsol bench.mjs (dipakai bila .json tidak tersimpan). Berkas berikutnya
 * menimpa label yang sama (mis. pengukuran ulang yang ditargetkan).
 */
import fs from 'node:fs';

const arg = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
function baca(daftar) {
  const m = new Map();
  for (const f of String(daftar).split(',').filter(Boolean)) {
    if (f.endsWith('.json')) for (const r of JSON.parse(fs.readFileSync(f, 'utf8'))) m.set(r.label, r);
    else
      for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
        let x = /^(\d+|SLOW)\s+([\d.]+)\s+(?:([\d.]+)\s+n=(\d+)|\(1 sampel\))\s+(\S+)/.exec(l.trim());
        if (x) m.set(x[5], { label: x[5], status: x[1], p50: +x[2], p95: +(x[3] ?? x[2]), n: +(x[4] ?? 1) });
      }
  }
  return m;
}
const a = baca(arg.sebelum);
const b = baca(arg.sesudah);
const f = (v) => (v >= 10_000 ? `${(v / 1000).toFixed(1)} s` : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${v.toFixed(1)} ms`);
console.log('| Endpoint | p50 sebelum | p95 sebelum | p50 sesudah | p95 sesudah | Perubahan p50 |');
console.log('|---|---:|---:|---:|---:|---:|');
for (const [label, x] of a) {
  const y = b.get(label);
  if (!y) continue;
  const lambat = x.status === 'SLOW' || x.status === 'LAMBAT';
  const r = x.p50 / y.p50;
  const ubah = r >= 1.15 ? `**${r >= 10 ? Math.round(r) : r.toFixed(1)}× lebih cepat**` : r <= 0.87 ? `${(1 / r).toFixed(1)}× lebih lambat` : '≈ sama';
  console.log(`| \`${label}\` | ${lambat ? '≥ ' : ''}${f(x.p50)}${x.n < 30 ? ` (n=${x.n})` : ''} | ${lambat ? '—' : f(x.p95)} | ${f(y.p50)} | ${f(y.p95)} | ${ubah} |`);
}
