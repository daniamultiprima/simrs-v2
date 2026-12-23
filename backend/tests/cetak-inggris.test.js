/**
 * Uji CETAK BERBAHASA INGGRIS (N3-18): GET /api/v1/cetak-inggris/icd + registri dokumen cetak.
 *
 *  1. Tanpa login → 401; pengguna tanpa rme.lihat/surat.lihat → 403.
 *  2. Validasi: tanpa kode → 422; kode berformat salah → 422; > 100 kode → 422; parameter ganda → 422.
 *  3. Pengguna ber-surat.lihat: nama Inggris dari icd10.nama_en / icd9cm.nama_en; kode tanpa nama
 *     Inggris / tidak ada di master → null; huruf kecil & duplikat dinormalkan.
 *  4. Registri Format Dokumen memuat /cetak/resume-en/[id] & /cetak/surat-en/[id].
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/cetak-inggris.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306. Data uji berawalan unik & dibersihkan.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT nama_en FROM icd9cm LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

// Kode uji fiktif di blok yang tidak dipakai ICD-10 (U9x) & ICD-9-CM (99.9x) — dibersihkan di akhir.
const T = Date.now().toString(36).slice(-2).toUpperCase().replace(/[^0-9A-Z]/g, 'X');
const K10_EN = `U9${T[0]}.${T}`.slice(0, 8);
const K10_ID = `U9${T[0]}.${T}1`.slice(0, 9);
const K9 = `99.${String(Date.now() % 90 + 10)}`;
const ids = { peran: [], pengguna: [] };
let k9Lama = null;
const cookies = {};
let server;
let base;
let siap = null;

async function buatPengguna(nama, izin) {
  const p = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJEN_${nama}_${T}`.toUpperCase(), `Uji EN ${nama} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(p.insertId);
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`ujen.${nama}.${T}`.toLowerCase(), `Uji EN ${nama}`, p.insertId]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}

async function call(siapa, path) {
  const res = await fetch(base + path, { headers: { 'X-Requested-With': 'simrs', ...(siapa ? { Cookie: cookies[siapa] } : {}) } });
  return { status: res.status, json: await res.json().catch(() => null) };
}

function persiapan() {
  siap ??= (async () => {
    await query('INSERT INTO icd10 (kode, nama, nama_en) VALUES (?, ?, ?)', [K10_EN, `Penyakit uji ${T}`, `Test disease ${T}`]);
    await query('INSERT INTO icd10 (kode, nama, nama_en) VALUES (?, ?, NULL)', [K10_ID, `Penyakit uji tanpa EN ${T}`]);
    k9Lama = await queryOne('SELECT kode, nama, nama_en FROM icd9cm WHERE kode = ?', [K9]);
    if (k9Lama) await query('UPDATE icd9cm SET nama_en = ? WHERE kode = ?', [`Test procedure ${T}`, K9]);
    else await query('INSERT INTO icd9cm (kode, nama, nama_en) VALUES (?, ?, ?)', [K9, `Prosedur uji ${T}`, `Test procedure ${T}`]);
    await buatPengguna('surat', ['surat.lihat']);
    await buatPengguna('rme', ['rme.lihat']);
    await buatPengguna('lain', ['kasir.lihat']);
    const { createApp } = await import('../src/app.js');
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  if (dbOk) {
    await query('DELETE FROM icd10 WHERE kode IN (?, ?)', [K10_EN, K10_ID]).catch(() => {});
    if (k9Lama) await query('UPDATE icd9cm SET nama_en = ? WHERE kode = ?', [k9Lama.nama_en, K9]).catch(() => {});
    else await query('DELETE FROM icd9cm WHERE kode = ?', [K9]).catch(() => {});
    if (ids.pengguna.length) {
      await query('DELETE FROM sesi WHERE pengguna_id IN (?)', [ids.pengguna]).catch(() => {});
      await query('DELETE FROM audit_log WHERE pengguna_id IN (?)', [ids.pengguna]).catch(() => {});
      await query('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.peran.length) await query('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  }
  await pool.end();
});

test('GET /cetak-inggris/icd: otentikasi & izin', opts, async () => {
  await persiapan();
  assert.equal((await call(null, `/cetak-inggris/icd?icd10=${K10_EN}`)).status, 401);
  const r = await call('lain', `/cetak-inggris/icd?icd10=${K10_EN}`);
  assert.equal(r.status, 403, JSON.stringify(r.json));
});

test('GET /cetak-inggris/icd: validasi parameter', opts, async () => {
  await persiapan();
  const kosong = await call('surat', '/cetak-inggris/icd');
  assert.equal(kosong.status, 422, JSON.stringify(kosong.json));
  const salah10 = await call('surat', '/cetak-inggris/icd?icd10=XYZ123');
  assert.equal(salah10.status, 422);
  assert.match(JSON.stringify(salah10.json), /ICD-10 tidak valid/);
  const salah9 = await call('surat', `/cetak-inggris/icd?icd9=${encodeURIComponent("1'; DROP TABLE icd9cm;--")}`);
  assert.equal(salah9.status, 422);
  const banyak = Array.from({ length: 101 }, (_, i) => `${String.fromCharCode(65 + Math.floor(i / 100))}${String(i % 100).padStart(2, '0')}`).join(',');
  const lewat = await call('surat', `/cetak-inggris/icd?icd10=${banyak}`);
  assert.equal(lewat.status, 422);
  assert.match(JSON.stringify(lewat.json), /Maksimal 100/);
  const ganda = await call('surat', `/cetak-inggris/icd?icd10=${K10_EN}&icd10=${K10_ID}`);
  assert.equal(ganda.status, 422, 'parameter ganda (array) ditolak');
});

test('GET /cetak-inggris/icd: nama Inggris, null bila belum ada, normalisasi kode', opts, async () => {
  await persiapan();
  const q = `icd10=${K10_EN.toLowerCase()},${K10_EN},${K10_ID},Z99.9&icd9=${K9}`;
  const r = await call('surat', `/cetak-inggris/icd?${q}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = r.json.data;
  assert.deepEqual(Object.keys(d.icd10).sort(), [K10_EN, K10_ID, 'Z99.9'].sort(), 'duplikat & huruf kecil dinormalkan');
  assert.equal(d.icd10[K10_EN], `Test disease ${T}`);
  assert.equal(d.icd10[K10_ID], null, 'tanpa nama_en → null (cetak memakai nama Indonesia bertanda)');
  assert.equal(d.icd9[K9], `Test procedure ${T}`);
  // Pengguna ber-rme.lihat juga boleh (dokter mencetak resume).
  const r2 = await call('rme', `/cetak-inggris/icd?icd9=${K9}`);
  assert.equal(r2.status, 200);
  assert.deepEqual(r2.json.data.icd10, {});
});

test('registri Format Dokumen memuat resume-en & surat-en', async () => {
  const { DOKUMEN, dokumenDariRute } = await import('../src/config/dokumen/index.js');
  assert.equal(dokumenDariRute('/cetak/resume-en/12').kode, 'resume-en');
  assert.equal(dokumenDariRute('/cetak/surat-en/7').kode, 'surat-en');
  assert.deepEqual(DOKUMEN.get('resume-en').ttd, ['Attending Physician']);
  assert.deepEqual(DOKUMEN.get('surat-en').ttd, ['Examining Physician']);
});
