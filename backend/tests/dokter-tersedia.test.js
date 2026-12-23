/**
 * Uji GET /kunjungan/dokter-tersedia (pemilih dokter wizard pendaftaran — kunjungan.dokter.js).
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/dokter-tersedia.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIDT" dan dihapus kembali.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { formatDate, hariIso } = await import('../src/utils/date.js');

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
let siap = null;
const T = Date.now().toString().slice(-7);
let nakesId = null;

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
const get = (path) =>
  fetch(`${base}${path}`, { headers: { Cookie: cookie, 'X-Requested-With': 'simrs' } }).then(async (r) => ({ status: r.status, json: await r.json() }));

after(async () => {
  if (dbOk && nakesId) {
    await query('DELETE FROM dokter_kehadiran WHERE nakes_id = ?', [nakesId]);
    await query('DELETE FROM jadwal_dokter WHERE nakes_id = ?', [nakesId]);
    await query('DELETE FROM nakes WHERE id = ?', [nakesId]);
  }
  server?.close();
  await pool.end();
});

const STATUS = ['PRAKTIK', 'BELUM_MULAI', 'TANPA_JADWAL', 'SELESAI', 'CUTI', 'TIDAK_PRAKTIK', 'DINAS_LUAR'];

test('RJ & IGD: bentuk data, tidak tertangkap rute /:id', opts, async () => {
  await ready();
  for (const jenis of ['RJ', 'IGD']) {
    const r = await get(`/kunjungan/dokter-tersedia?jenis=${jenis}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.data.jenis, jenis);
    assert.ok(Array.isArray(r.json.data.dokter));
    for (const d of r.json.data.dokter) {
      assert.ok(STATUS.includes(d.status), d.status);
      assert.equal(typeof d.tersedia, 'boolean');
      if (jenis === 'IGD') assert.equal(d.kuota, null);
    }
  }
  const salah = await get('/kunjungan/dokter-tersedia?jenis=RI');
  assert.equal(salah.status, 422); // galat validasi query (konvensi aplikasi: 422 VALIDATION_ERROR)
});

test('RJ: sesi yang sudah lewat = SELESAI (di luar jadwal), kehadiran CUTI = CUTI', opts, async () => {
  await ready();
  const unit = await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
  if (!unit) return;
  const r = await query("INSERT INTO nakes (kode, nama, profesi, aktif) VALUES (?, 'Ujidt Dokter', 'DOKTER', 1)", [`UJIDT${T}`]);
  nakesId = r.insertId;
  // 00:00–00:01 hari ini → selesai (kecuali uji dijalankan tepat pukul 00:00).
  await query("INSERT INTO jadwal_dokter (nakes_id, unit_id, hari, jam_mulai, jam_selesai, kuota, aktif) VALUES (?, ?, ?, '00:00:00', '00:01:00', 5, 1)", [nakesId, unit.id, hariIso()]);
  const cari = async () => (await get('/kunjungan/dokter-tersedia?jenis=RJ')).json.data.dokter.find((d) => d.nakes_id === nakesId && d.unit_id === unit.id);
  const a = await cari();
  assert.ok(a, 'dokter berjadwal hari ini harus muncul');
  if (new Date().getHours() !== 0 || new Date().getMinutes() >= 1) {
    assert.equal(a.status, 'SELESAI');
    assert.equal(a.tersedia, false);
  }
  assert.equal(a.kuota, 5);
  await query("INSERT INTO dokter_kehadiran (nakes_id, unit_id, tanggal, status, keterangan) VALUES (?, 0, ?, 'CUTI', 'uji')", [nakesId, formatDate()]);
  const b = await cari();
  assert.equal(b.status, 'CUTI');
  assert.equal(b.tersedia, false);
});
