/**
 * Uji SIRANAP / RS Online v3 terhadap DB uji + server RS Online TIRUAN (globalThis.fetch):
 *  - sinkron paralel (event bed, jadwal 4 jam, tombol manual) tidak membuat baris ganda
 *  - ganti id_tt/ruang di pemetaan → id_t_tt lama dikosongkan (tidak menimpa baris lain)
 *  - kamar terhapus (soft delete) tidak ikut dihitung
 *  - fetch menolak redirect (anti SSRF; X-pass tidak ikut ke host lain)
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/siranap.test.js
 * Data uji berawalan "UJISRN" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

let dbOk = false;
let mods;
try {
  mods = { ...(await import('../src/db/pool.js')) };
  const { env } = await import('../src/config/env.js');
  if (Number(env.DB_PORT) !== 3306) {
    await mods.pingDatabase();
    await mods.query('SELECT 1 FROM siranap_mapping LIMIT 1');
    dbOk = true;
  }
} catch {
  dbOk = false;
}
const e2e = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };
const fetchAsli = globalThis.fetch;
const panggilan = []; // { method, path, body, redirect }
let barisServer = []; // baris Fasyankes di RS Online tiruan
const ids = {};
let backup = null;
let server;
let base;
let cookie;
let setupP = null;
const ready = () => (setupP ??= setup());
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

async function setup() {
  const { query, queryOne } = mods;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://sirs.uji.local')) return fetchAsli(url, init);
    const path = u.replace('https://sirs.uji.local/fo/index.php', '');
    const body = init.body ? JSON.parse(init.body) : null;
    panggilan.push({ method: init.method, path, body, redirect: init.redirect, pass: init.headers?.['X-pass'] });
    const json = (b) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (path === '/Fasyankes' && init.method === 'GET') {
      await tunggu(40); // jendela balapan
      return json({ fasyankes: barisServer });
    }
    if (path === '/Fasyankes' && init.method === 'POST') {
      const id = `TTT-${barisServer.length + 1}`;
      barisServer.push({ ...body, id_t_tt: id });
      return json({ fasyankes: [{ status: '200', message: 'Data berhasil disimpan', id_t_tt: id }] });
    }
    if (path === '/Fasyankes' && init.method === 'PUT') return json({ fasyankes: [{ status: '200', message: 'Data berhasil diupdate' }] });
    return json({ fasyankes: [{ status: '200', message: 'Lengkapi parameter' }] });
  };

  backup = await queryOne("SELECT * FROM integrasi WHERE kode = 'SIRANAP'");
  const { encryptSecret } = await import('../src/core/vault.js');
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('SIRANAP', 1, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = 1, konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [JSON.stringify({ base_url: 'https://sirs.uji.local/fo/index.php', kode_rs: '3171000' }), encryptSecret({ password: 'pass-uji' })],
  );
  (await import('../src/core/integrasi.js')).invalidateIntegrasi('SIRANAP');

  const t = Date.now().toString().slice(-7);
  ids.kelas = (await queryOne("SELECT id FROM kelas ORDER BY id LIMIT 1")).id;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'UJISRN Bangsal', 'RAWAT_INAP')", [`UJISRN${t}`])).insertId;
  ids.kamar = (await query("INSERT INTO kamar (unit_id, kelas_id, kode, nama) VALUES (?, ?, ?, 'UJISRN K1')", [ids.unit, ids.kelas, `SRNA${t}`])).insertId;
  ids.kamarHapus = (await query("INSERT INTO kamar (unit_id, kelas_id, kode, nama, deleted_at) VALUES (?, ?, ?, 'UJISRN K2', NOW())", [ids.unit, ids.kelas, `SRNB${t}`])).insertId;
  await query("INSERT INTO tempat_tidur (kamar_id, kode, status) VALUES (?, 'B1', 'TERISI'), (?, 'B2', 'KOSONG'), (?, 'B1', 'KOSONG')", [ids.kamar, ids.kamar, ids.kamarHapus]);
  ids.mapping = (await query("INSERT INTO siranap_mapping (unit_id, kelas_id, id_tt, ruang) VALUES (?, ?, '1', 'UJISRN Bangsal')", [ids.unit, ids.kelas])).insertId;

  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

const api = (method, path, body) =>
  fetchAsli(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));

after(async () => {
  globalThis.fetch = fetchAsli;
  server?.close();
  if (dbOk && setupP) {
    const { query } = mods;
    await query('DELETE FROM siranap_mapping WHERE unit_id = ?', [ids.unit]);
    await query('DELETE FROM tempat_tidur WHERE kamar_id IN (?, ?)', [ids.kamar, ids.kamarHapus]);
    await query('DELETE FROM kamar WHERE id IN (?, ?)', [ids.kamar, ids.kamarHapus]);
    await query('DELETE FROM unit WHERE id = ?', [ids.unit]);
    await query("DELETE FROM integrasi WHERE kode = 'SIRANAP'");
    if (backup) await query('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', ['SIRANAP', backup.aktif, backup.mode, JSON.stringify(backup.konfigurasi), backup.rahasia]);
    (await import('../src/core/integrasi.js')).invalidateIntegrasi();
  }
  await mods?.pool?.end();
});

test('Sinkron paralel → satu baris di RS Online (POST sekali, lalu PUT); kamar terhapus tidak dihitung', e2e, async () => {
  await ready();
  const { sinkron } = await import('../src/modules/siranap/module.js');
  const hasil = await Promise.all([sinkron([ids.unit]), sinkron([ids.unit]), sinkron([ids.unit])]);
  for (const h of hasil) assert.deepEqual(h.galat, []);
  const posts = panggilan.filter((p) => p.method === 'POST');
  assert.equal(posts.length, 1, `POST ganda: ${posts.length}`);
  assert.ok(panggilan.filter((p) => p.method === 'PUT').length >= 1);
  assert.equal(posts[0].body.jumlah_ruang, '1', 'kamar soft-delete tidak dihitung');
  assert.equal(posts[0].body.jumlah, '2');
  assert.equal(posts[0].body.terpakai, '1');
  assert.ok(panggilan.every((p) => p.redirect === 'error'), 'redirect ditolak');
  assert.ok(panggilan.every((p) => p.pass === 'pass-uji'), 'X-pass apa adanya');
  const m = await mods.queryOne('SELECT id_t_tt, last_status FROM siranap_mapping WHERE id = ?', [ids.mapping]);
  assert.equal(m.id_t_tt, 'TTT-1');
  assert.equal(m.last_status, 'OK');
});

test('Ganti id_tt di pemetaan → id_t_tt lama dikosongkan; simpan tanpa perubahan mempertahankan id_t_tt', e2e, async () => {
  await ready();
  let r = await api('PUT', '/siranap/mapping', { unit_id: ids.unit, kelas_id: ids.kelas, id_tt: '1', ruang: 'UJISRN Bangsal', aktif: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.id_t_tt, 'TTT-1', 'tanpa perubahan → tetap');
  r = await api('PUT', '/siranap/mapping', { unit_id: ids.unit, kelas_id: ids.kelas, id_tt: '2', ruang: 'UJISRN Bangsal', aktif: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.id_t_tt, null, 'id_tt berubah → baris RS Online lama tidak dipakai lagi');
  panggilan.length = 0;
  const { sinkron } = await import('../src/modules/siranap/module.js');
  const h = await sinkron([ids.unit]);
  assert.deepEqual(h.galat, []);
  const post = panggilan.find((p) => p.method === 'POST');
  assert.ok(post, 'baris baru dibuat untuk id_tt baru');
  assert.equal(post.body.id_tt, '2');
  assert.equal(post.body.id_t_tt, undefined);
});
