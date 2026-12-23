/**
 * Uji ujung-ke-ujung klien BPJS terhadap SERVER TIRUAN (node:http) yang
 * meniru perilaku BPJS: memeriksa signature header, mengenkripsi respons
 * (AES-256-CBC + LZString) memakai X-timestamp dari request, dan mengembalikan
 * metaData error.
 *
 *   npm test
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { makeSignature, encryptForTest } from '../src/modules/bpjs/bpjs.crypto.js';
import { callWithConfig } from '../src/modules/bpjs/bpjs.client.js';
import { pool } from '../src/db/pool.js';

const CONS = '99999';
const SECRET = 'rahasiaMock';
const USERKEY = 'userkey-mock';
// Server tiruan dijalankan dengan top-level await (hook `before` tingkat atas
// tidak andal di Node 22.0).
const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const ts = req.headers['x-timestamp'];
      const sigOk = req.headers['x-signature'] === makeSignature(CONS, SECRET, ts) && req.headers['x-cons-id'] === CONS && req.headers.user_key === USERKEY;
      res.setHeader('Content-Type', 'application/json');
      if (!sigOk) return res.end(JSON.stringify({ metaData: { code: '401', message: 'Signature tidak valid' }, response: null }));
      if (req.url.startsWith('/Peserta/nokartu/0000000000000')) return res.end(JSON.stringify({ metaData: { code: '201', message: 'Peserta Tidak Ditemukan' }, response: null }));
      if (req.url.startsWith('/Peserta/')) {
        const data = { peserta: { noKartu: '0001234567890', nama: 'PASIEN UJI', statusPeserta: { kode: '0', keterangan: 'AKTIF' } } };
        return res.end(JSON.stringify({ metaData: { code: '200', message: 'OK' }, response: encryptForTest(data, CONS, SECRET, ts) }));
      }
      if (req.url === '/SEP/2.0/insert' && req.method === 'POST') {
        const ok = req.headers['content-type'].toLowerCase() === 'application/x-www-form-urlencoded' && JSON.parse(body).request.t_sep.noKartu;
        return res.end(JSON.stringify({ metaData: { code: ok ? '200' : '201', message: ok ? 'Sukses' : 'Body salah' }, response: ok ? encryptForTest({ sep: { noSep: '0001R0011126V000001' } }, CONS, SECRET, ts) : null }));
      }
      if (req.url === '/rusak') return res.end('bukan json');
      res.statusCode = 404;
      res.end(JSON.stringify({ metaData: { code: '404', message: 'Tidak ada' } }));
    });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

after(async () => {
  server.close();
  await pool.end(); // logIntegrasi memakai DB; tutup agar proses test selesai
});

const cfg = (over = {}) => ({ kode: 'BPJS_VCLAIM', baseUrl: base, consId: CONS, secret: SECRET, userKey: USERKEY, mode: 'DEV', ...over });

test('GET peserta: signature valid & respons didekripsi', async () => {
  const r = await callWithConfig(cfg(), { method: 'GET', path: '/Peserta/nokartu/0001234567890/tglSEP/2026-11-04' });
  assert.equal(r.meta.code, '200');
  assert.equal(r.response.peserta.nama, 'PASIEN UJI');
});

test('POST SEP memakai Content-Type form & body JSON', async () => {
  const r = await callWithConfig(cfg(), { method: 'POST', path: '/SEP/2.0/insert', body: { request: { t_sep: { noKartu: '0001234567890' } } } });
  assert.equal(r.response.sep.noSep, '0001R0011126V000001');
});

test('metaData code 201 → AppError 422 dengan pesan BPJS', async () => {
  await assert.rejects(callWithConfig(cfg(), { method: 'GET', path: '/Peserta/nokartu/0000000000000/tglSEP/2026-11-04' }), (e) => e.status === 422 && /Peserta Tidak Ditemukan/.test(e.message));
});

test('secret salah → ditolak server (signature) → 422', async () => {
  await assert.rejects(callWithConfig(cfg({ secret: 'salah' }), { method: 'GET', path: '/Peserta/nokartu/0001234567890/tglSEP/2026-11-04' }), (e) => e.status === 422 && /Signature/.test(e.message));
});

test('respons bukan JSON → 502', async () => {
  await assert.rejects(callWithConfig(cfg(), { method: 'GET', path: '/rusak' }), (e) => e.status === 502);
});

test('server mati → 504', async () => {
  await assert.rejects(callWithConfig(cfg({ baseUrl: 'http://127.0.0.1:1' }), { method: 'GET', path: '/x' }), (e) => e.status === 504);
});

test('konfigurasi belum lengkap → 503 INTEGRASI_NONAKTIF', async () => {
  await assert.rejects(callWithConfig(cfg({ secret: '' }), { method: 'GET', path: '/x' }), (e) => e.status === 503 && e.code === 'INTEGRASI_NONAKTIF');
});
