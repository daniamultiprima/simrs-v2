/**
 * ALAT UKUR PERFORMA (khusus pengembangan) — penghitung query per request.
 *
 * Dimuat sebagai preload TANPA mengubah kode aplikasi:
 *   PERF_LOG=perf.jsonl node --import ./scripts/perf/query-counter.mjs src/server.js
 *
 * Setiap request HTTP dicatat satu baris JSON ke PERF_LOG:
 *   { rid, method, url, status, ms, nq, dbms, top: [{ ms, sql }] }
 *   nq = jumlah query SQL, dbms = total waktu tunggu DB, top = 3 query terlama.
 * Dipakai untuk menemukan pola N+1 (nq besar) & query lambat. JANGAN dipakai di produksi.
 */
import fs from 'node:fs';
import http from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import mysql from 'mysql2/promise';

const als = new AsyncLocalStorage();
const out = process.env.PERF_LOG ? fs.createWriteStream(process.env.PERF_LOG, { flags: 'a' }) : null;

function wrap(proto, name) {
  const asli = proto[name];
  if (typeof asli !== 'function' || asli.__perf) return;
  const baru = function (...args) {
    const ctx = als.getStore();
    if (!ctx) return asli.apply(this, args);
    const t0 = performance.now();
    const p = asli.apply(this, args);
    const selesai = () => {
      const ms = performance.now() - t0;
      ctx.nq += 1;
      ctx.dbms += ms;
      const sql = typeof args[0] === 'string' ? args[0] : args[0]?.sql;
      ctx.q.push({ ms: Math.round(ms * 10) / 10, sql: String(sql ?? '').replace(/\s+/g, ' ').slice(0, 300) });
    };
    p?.then?.(selesai, selesai);
    return p;
  };
  baru.__perf = true;
  proto[name] = baru;
}
for (const C of [mysql.PromisePool, mysql.Connection, mysql.PoolConnection]) {
  if (!C) continue;
  wrap(C.prototype, 'query');
  wrap(C.prototype, 'execute');
}

const createServerAsli = http.createServer;
http.createServer = function (...args) {
  const iListener = args.findIndex((a) => typeof a === 'function');
  if (iListener >= 0) {
    const listener = args[iListener];
    args[iListener] = function (req, res) {
      const ctx = { nq: 0, dbms: 0, q: [], t0: performance.now() };
      res.on('finish', () => {
        if (!out) return;
        const top = ctx.q.sort((a, b) => b.ms - a.ms).slice(0, 3);
        out.write(
          `${JSON.stringify({ rid: req.headers['x-request-id'] ?? null, method: req.method, url: req.originalUrl ?? req.url, status: res.statusCode, ms: Math.round((performance.now() - ctx.t0) * 10) / 10, nq: ctx.nq, dbms: Math.round(ctx.dbms), top })}\n`,
        );
      });
      return als.run(ctx, () => listener.call(this, req, res));
    };
  }
  return createServerAsli.apply(this, args);
};
