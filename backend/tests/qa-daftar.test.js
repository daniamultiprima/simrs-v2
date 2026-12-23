/**
 * Uji regresi QA frontend area PENDAFTARAN & RAWAT JALAN (bug yang ditemukan lewat UI).
 *
 *   DB_PORT=3307 DB_NAME=qa_daftar node --test tests/qa-daftar.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIQAD".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

let server;
let base;
let cookie;
const T = Date.now().toString().slice(-7);
const pasienIds = [];
let siap = null;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

after(async () => {
  if (dbOk && pasienIds.length) await query('UPDATE pasien SET deleted_at = NOW(), nik = NULL WHERE id IN (?)', [pasienIds]);
  server?.close();
  await pool.end();
});

// ---------------------------------------------------------------------------------
test('Pasien WNA: No. paspor/KITAS yang sama tidak boleh didaftarkan dua kali (dua No. RM)', opts, async () => {
  await ready();
  const body = { nama: `UJIQAD WNA ${T}`, jenis_kelamin: 'L', tanggal_lahir: '1985-02-01', kewarganegaraan_kode: 'AU', kewarganegaraan: 'Australia', jenis_identitas_lain: 'PASPOR', no_identitas_lain: `QA${T}` };
  const a = await call('POST', '/pasien', body);
  assert.equal(a.status, 201, JSON.stringify(a.json));
  pasienIds.push(a.json.data.id);
  const b = await call('POST', '/pasien', body);
  assert.equal(b.status, 409, JSON.stringify(b.json));
  assert.match(b.json.error.message, /paspor/i);
  // Mengubah pasien itu sendiri (nomor sama) tetap boleh.
  const c = await call('PATCH', `/pasien/${a.json.data.id}`, { ...body, nama: `UJIQAD WNA UBAH ${T}` });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  // Negara penerbit berbeda → nomor sama bukan orang yang sama.
  const d = await call('POST', '/pasien', { ...body, kewarganegaraan_kode: 'JP', kewarganegaraan: 'Jepang' });
  assert.equal(d.status, 201, JSON.stringify(d.json));
  pasienIds.push(d.json.data.id);
});

test('Ringkasan kunjungan mengikuti ?tanggal= (chip daftar kunjungan saat melihat tanggal lain)', opts, async () => {
  await ready();
  const pid = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1980-01-01')", [`Q${T}R`, `UJIQAD RINGKAS ${T}`])).insertId;
  pasienIds.push(pid);
  const unit = await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND deleted_at IS NULL ORDER BY id LIMIT 1");
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  const tgl = '2001-02-03';
  await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'SELESAI', ?)", [`UJIQAD-${T}`, pid, unit.id, pj.id, `${tgl} 09:00:00`]);
  try {
    const r = await call('GET', `/kunjungan/ringkasan-hari-ini?tanggal=${tgl}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.data.tanggal, tgl);
    assert.ok(r.json.data.per_jenis.RJ >= 1);
    const bad = await call('GET', '/kunjungan/ringkasan-hari-ini?tanggal=x');
    assert.equal(bad.status, 200);
    assert.notEqual(bad.json.data.tanggal, 'x');
  } finally {
    await query('DELETE FROM kunjungan WHERE no_registrasi = ?', [`UJIQAD-${T}`]);
  }
});

test('Kontrak MCU duplikat (perusahaan + paket + tanggal mulai sama) → pesan jelas, bukan "duplikat" generik', opts, async () => {
  await ready();
  const pj = await queryOne("SELECT id FROM penjamin WHERE deleted_at IS NULL ORDER BY id LIMIT 1");
  const pk = await queryOne("SELECT id FROM paket_layanan ORDER BY id LIMIT 1");
  if (!pk) return; // tanpa master paket: tidak ada yang diuji
  const body = { penjamin_id: pj.id, paket_id: pk.id, harga: 1000, berlaku_mulai: '2001-01-01' };
  const a = await call('POST', '/mcu/kontrak', body);
  assert.equal(a.status, 201, JSON.stringify(a.json));
  try {
    const b = await call('POST', '/mcu/kontrak', body);
    assert.equal(b.status, 409, JSON.stringify(b.json));
    assert.match(b.json.error.message, /perusahaan & paket/);
    // Mengubah kontrak itu sendiri tetap boleh.
    const c = await call('PATCH', `/mcu/kontrak/${a.json.data.id}`, { ...body, harga: 2000 });
    assert.equal(c.status, 200, JSON.stringify(c.json));
  } finally {
    await query('DELETE FROM mcu_kontrak WHERE id = ?', [a.json.data.id]);
  }
});
