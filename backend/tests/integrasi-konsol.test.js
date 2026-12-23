/**
 * Uji audit integrasi (konsol & salinan dokumen BPJS) — fetch tiruan, tanpa jaringan/kredensial asli:
 *  - Konsol → Integrasi SMTP: host berupa alamat metadata/terlarang atau berisi URL ditolak (anti SSRF),
 *    relay lokal RS tetap boleh, port divalidasi.
 *  - PUT /bpjs/sep/:noSep menggabungkan salinan lokal (respons insert untuk cetak SEP & tglPulangSep
 *    tidak hilang).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { encryptSecret } from '../src/core/vault.js';
import { invalidateIntegrasi } from '../src/core/integrasi.js';
import { encryptForTest } from '../src/modules/bpjs/bpjs.crypto.js';
import { pool, query, queryOne } from '../src/db/pool.js';
import { resolveHostAman } from '../src/modules/notifikasi/smtp.js';

const fetchAsli = globalThis.fetch;
let server;
after(async () => {
  globalThis.fetch = fetchAsli;
  server?.close();
  await pool.end();
});

async function siapkan() {
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  const cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server ??= createApp().listen(0);
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = (method, path, body) =>
    fetchAsli(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
      status: r.status,
      json: await r.json(),
    }));
  return { api, base };
}

test('Konsol SMTP: host metadata/URL ditolak, relay lokal boleh, port divalidasi', async () => {
  const { api } = await siapkan();
  const lama = await queryOne("SELECT * FROM integrasi WHERE kode = 'SMTP'");
  const kirim = (konfigurasi, mode = 'DEV') => api('PUT', '/sistem/integrasi/SMTP', { aktif: false, mode, konfigurasi, rahasia: {} });
  try {
    for (const host of ['169.254.169.254', '0.0.0.0', 'http://mail.rs.id', 'mail.rs.id/x', 'mail.rs.id:25']) {
      const r = await kirim({ host, port: 587 });
      assert.equal(r.status, 400, `${host} harus ditolak: ${JSON.stringify(r.json)}`);
    }
    const p = await kirim({ host: '10.0.0.5', port: 70000 });
    assert.equal(p.status, 400);
    const okLokal = await kirim({ host: '10.0.0.5', port: '587' }, 'PROD');
    assert.equal(okLokal.status, 200, JSON.stringify(okLokal.json));
    const row = await queryOne("SELECT konfigurasi FROM integrasi WHERE kode = 'SMTP'");
    assert.equal(row.konfigurasi.port, 587);
  } finally {
    if (lama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [lama.aktif, lama.mode, JSON.stringify(lama.konfigurasi ?? {}), lama.rahasia, 'SMTP']);
    else await query("DELETE FROM integrasi WHERE kode = 'SMTP'");
    invalidateIntegrasi('SMTP');
  }
});

test('SMTP runtime: nama host biasa (mengandung huruf "s") diterima, URL/spasi/metadata ditolak', async () => {
  assert.ok(await resolveHostAman('localhost'));
  assert.equal(await resolveHostAman('[::1]'), '::1');
  for (const h of ['169.254.169.254', 'smtp host', 'smtp/x', 'u@smtp']) await assert.rejects(resolveHostAman(h));
});

test('PUT /bpjs/sep/:noSep: salinan lokal digabung, respons insert & tglPulangSep tetap ada', async () => {
  const { api, base } = await siapkan();
  const CONS = '99999';
  const SECRET = 'rahasiaUji';
  const lama = await queryOne("SELECT * FROM integrasi WHERE kode = 'BPJS_VCLAIM'");
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('BPJS_VCLAIM', 1, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = 1, mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [JSON.stringify({ base_url: 'https://vclaim.tiruan', cons_id: CONS, kode_ppk: '0301R011' }), encryptSecret({ secret_key: SECRET, user_key: 'uk' })],
  );
  invalidateIntegrasi('BPJS_VCLAIM');
  const noSep = `0301R0011126V${Date.now().toString().slice(-6)}`;
  await query(
    `INSERT INTO bpjs_dokumen (jenis, nomor, payload, respons) VALUES ('SEP', ?, ?, ?)`,
    [noSep, JSON.stringify({ noKartu: '0001234567890', diagAwal: 'A09', catatan: 'lama' }), JSON.stringify({ sep: { noSep, peserta: { nama: 'PESERTA' } }, tglPulangSep: '2026-11-04' })],
  );
  let dipanggil;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith(base)) return fetchAsli(url, init);
    dipanggil = { url: String(url), method: init.method };
    const ts = init.headers['X-timestamp'];
    return new Response(JSON.stringify({ metaData: { code: '200', message: 'Sukses' }, response: encryptForTest(noSep, CONS, SECRET, ts) }), { headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const r = await api('PUT', `/bpjs/sep/${noSep}`, {
      klsRawat: { klsRawatHak: '3' },
      noMR: 'RM001',
      catatan: 'baru',
      diagAwal: 'a09',
      poli: { tujuan: 'int' },
      noTelp: '+6281234567890',
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(dipanggil.method, 'PUT');
    assert.match(dipanggil.url, /\/SEP\/2\.0\/update$/);
    const dok = await queryOne("SELECT status, payload, respons FROM bpjs_dokumen WHERE jenis = 'SEP' AND nomor = ?", [noSep]);
    assert.equal(dok.status, 'DIUBAH');
    assert.equal(dok.payload.catatan, 'baru');
    assert.equal(dok.payload.noKartu, '0001234567890', 'isian insert yang tidak ada di update tetap disimpan');
    assert.equal(dok.respons.sep.peserta.nama, 'PESERTA', 'respons insert (untuk cetak SEP) tidak boleh ditimpa');
    assert.equal(dok.respons.tglPulangSep, '2026-11-04');
  } finally {
    globalThis.fetch = fetchAsli;
    await query("DELETE FROM bpjs_dokumen WHERE jenis = 'SEP' AND nomor = ?", [noSep]);
    if (lama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [lama.aktif, lama.mode, JSON.stringify(lama.konfigurasi ?? {}), lama.rahasia, 'BPJS_VCLAIM']);
    else await query("DELETE FROM integrasi WHERE kode = 'BPJS_VCLAIM'");
    invalidateIntegrasi('BPJS_VCLAIM');
  }
});
