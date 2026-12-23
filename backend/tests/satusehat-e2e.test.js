/**
 * Uji ujung-ke-ujung pengiriman SATUSEHAT memakai SERVER TIRUAN (node:http):
 * token OAuth2 → bundle INTI → ID resource tersimpan → kirim ulang tidak duplikat
 * → kegagalan sementara (503) dicoba ulang → penolakan data (400) jadi GAGAL.
 *
 * Membutuhkan database uji (dilewati otomatis jika DB tidak terjangkau).
 * Data uji diberi awalan "TESTSS-" dan dibersihkan di akhir.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { encryptSecret } = await import('../src/core/vault.js');
const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
const { clearTokenCache } = await import('../src/modules/satusehat/satusehat.client.js');
const svc = await import('../src/modules/satusehat/satusehat.service.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}

// ---- Server tiruan SATUSEHAT -------------------------------------------------
const calls = { token: 0, bundle: 0, search: 0 };
let mode = 'ok'; // 'ok' | 'flaky' (503 sekali) | 'reject'
let flakyLeft = 0;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.url.startsWith('/oauth2/v1/accesstoken')) {
      calls.token++;
      if (!body.includes('client_secret=rahasia-uji')) return send(401, { error: 'invalid_client' });
      return send(200, { access_token: `tok-${calls.token}`, expires_in: 3599 });
    }
    if (req.headers.authorization?.startsWith('Bearer tok-') !== true) return send(401, { message: 'no token' });
    if (req.method === 'GET' && req.url.startsWith('/fhir-r4/v1/Encounter?')) {
      calls.search++;
      return send(200, { resourceType: 'Bundle', type: 'searchset', total: 0, entry: [] });
    }
    if (req.method === 'POST' && req.url === '/fhir-r4/v1') {
      calls.bundle++;
      if (mode === 'flaky' && flakyLeft-- > 0) return send(503, { message: 'server sibuk' });
      if (mode === 'reject') return send(400, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'invalid', details: { text: 'Encounter.period.start tidak valid' } }] });
      const b = JSON.parse(body);
      return send(200, {
        resourceType: 'Bundle',
        type: 'transaction-response',
        entry: b.entry.map((e, i) => ({ response: { status: '201 Created', location: `${e.resource.resourceType}/srv-${calls.bundle}-${i}/_history/1` } })),
      });
    }
    send(404, { message: 'not found' });
  });
});

let backup = null;
const ids = {};

// Catatan: hook `before` level-atas tidak selalu ditunggu di Node 22.0 → setup
// dipanggil eksplisit & ditunggu oleh setiap test.
let setupPromise = null;
const ready = () => (setupPromise ??= setup());
async function setup() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  backup = await queryOne('SELECT * FROM integrasi WHERE kode = ?', ['SATUSEHAT']);
  const konfigurasi = { auth_url: `http://127.0.0.1:${port}/oauth2/v1`, base_url: `http://127.0.0.1:${port}/fhir-r4/v1`, organization_id: 'ORG-UJI', client_id: 'cid-uji' };
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('SATUSEHAT', 1, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = 1, konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [JSON.stringify(konfigurasi), encryptSecret({ client_secret: 'rahasia-uji' })],
  );
  invalidateIntegrasi();
  clearTokenCache();

  // Data uji minimal: pasien ber-IHS, dokter ber-IHS, unit terpetakan, kunjungan selesai + diagnosis + TTV.
  const unit = await queryOne("SELECT id FROM unit WHERE kode = 'PUMUM'");
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  const nk = await query("INSERT INTO nakes (kode, nama, profesi, ihs_id) VALUES (?, 'Dokter Uji SS', 'DOKTER', 'N-UJI-1')", [`TESTSS-${Date.now()}`]);
  ids.nakes = nk.insertId;
  const ps = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, ihs_number) VALUES (?, 'PASIEN UJI SS', 'P', '1990-01-01', 'P-UJI-1')", [`SS${String(Date.now()).slice(-8)}`]);
  ids.pasien = ps.insertId;
  const prev = await queryOne('SELECT id FROM satusehat_location WHERE unit_id = ?', [unit.id]);
  ids.locationCreated = !prev;
  if (!prev) await query("INSERT INTO satusehat_location (unit_id, location_id, nama) VALUES (?, 'LOC-UJI', 'Poli Umum')", [unit.id]);
  const k = await query(
    `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai, waktu_selesai)
     VALUES (?, ?, 'RJ', ?, ?, ?, 'SELESAI', '2026-11-04 08:00:00', '2026-11-04 08:20:00', '2026-11-04 08:50:00')`,
    [`TESTSS-${Date.now()}`, ids.pasien, unit.id, ids.nakes, pj.id],
  );
  ids.kunjungan = k.insertId;
  await query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe) VALUES (?, 'I10', 'PRIMER')", [ids.kunjungan]);
  await query("INSERT INTO tanda_vital (kunjungan_id, waktu, sistolik, diastolik, nadi) VALUES (?, '2026-11-04 08:25:00', 140, 90, 80)", [ids.kunjungan]);
}

async function cleanup() {
  if (dbOk && ids.kunjungan) {
    await query('DELETE FROM satusehat_resource WHERE kunjungan_id = ?', [ids.kunjungan]);
    await query('DELETE FROM satusehat_antrian WHERE kunjungan_id = ?', [ids.kunjungan]);
    await query('DELETE FROM tanda_vital WHERE kunjungan_id = ?', [ids.kunjungan]);
    await query('DELETE FROM diagnosa WHERE kunjungan_id = ?', [ids.kunjungan]);
    await query('DELETE FROM kunjungan WHERE id = ?', [ids.kunjungan]);
    await query('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
    await query('DELETE FROM nakes WHERE id = ?', [ids.nakes]);
    if (ids.locationCreated) await query("DELETE FROM satusehat_location WHERE location_id = 'LOC-UJI'");
    if (backup) {
      await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [backup.aktif, backup.mode, JSON.stringify(backup.konfigurasi), backup.rahasia, 'SATUSEHAT']);
    } else {
      await query("DELETE FROM integrasi WHERE kode = 'SATUSEHAT'");
    }
    invalidateIntegrasi();
  }
  server.close();
  await pool.end();
}

test('INTI terkirim, ID resource tersimpan, fase tanpa data DILEWATI', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  mode = 'flaky';
  flakyLeft = 1; // 503 sekali → klien mencoba ulang otomatis
  await svc.enqueue(ids.kunjungan);
  const hasil = await svc.kirimSekarang(ids.kunjungan, null);
  assert.equal(hasil.INTI, 'TERKIRIM');
  assert.equal(hasil.LAB, 'DILEWATI');
  assert.equal(hasil.OBAT, 'DILEWATI');
  assert.equal(calls.bundle, 2, 'satu 503 + satu berhasil');
  assert.equal(calls.search, 1, 'cek Encounter berdasarkan identifier sebelum membuat');
  const res = await query('SELECT resource_type FROM satusehat_resource WHERE kunjungan_id = ? ORDER BY id', [ids.kunjungan]);
  const types = res.map((r) => r.resource_type);
  assert.ok(types.includes('Encounter'));
  assert.ok(types.includes('Condition'));
  assert.equal(types.filter((t) => t === 'Observation').length, 3, 'sistolik, diastolik, nadi');
  const row = await queryOne("SELECT status, attempts, last_bundle FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'INTI'", [ids.kunjungan]);
  assert.equal(row.status, 'TERKIRIM');
  const bundle = JSON.parse(row.last_bundle);
  assert.equal(bundle.entry[0].resource.identifier[0].system, 'http://sys-ids.kemkes.go.id/encounter/ORG-UJI');
});

test('Kirim ulang tidak menduplikasi resource (idempoten)', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  mode = 'ok';
  const before = calls.bundle;
  const hasil = await svc.kirimSekarang(ids.kunjungan, null);
  assert.equal(hasil.INTI, 'TERKIRIM');
  assert.equal(calls.bundle, before, 'tidak ada bundle baru karena semua sudah terkirim');
});

test('Data baru ditambahkan setelah terkirim → hanya data baru yang dikirim', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await query("INSERT INTO tanda_vital (kunjungan_id, waktu, suhu) VALUES (?, '2026-11-04 08:40:00', 37.5)", [ids.kunjungan]);
  const before = calls.bundle;
  await svc.kirimSekarang(ids.kunjungan, null);
  assert.equal(calls.bundle, before + 1);
  const row = await queryOne("SELECT last_bundle FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'INTI'", [ids.kunjungan]);
  const b = JSON.parse(row.last_bundle);
  assert.equal(b.entry.length, 1);
  assert.equal(b.entry[0].resource.code.coding[0].code, '8310-5');
  assert.match(b.entry[0].resource.encounter.reference, /^Encounter\/srv-/);
});

test('Penolakan data (400) → GAGAL dengan pesan OperationOutcome', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  mode = 'reject';
  await query("INSERT INTO tanda_vital (kunjungan_id, waktu, spo2) VALUES (?, '2026-11-04 08:45:00', 97)", [ids.kunjungan]);
  const hasil = await svc.kirimSekarang(ids.kunjungan, null);
  assert.equal(hasil.INTI, 'GAGAL');
  const row = await queryOne("SELECT last_error FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'INTI'", [ids.kunjungan]);
  assert.match(row.last_error, /Encounter\.period\.start tidak valid/);
});

test('bersihkan data uji', async () => {
  if (dbOk) await ready().catch(() => {});
  await cleanup();
});
