/**
 * Uji IMUNISASI: builder FHIR Immunization (murni) + E2E pencatatan → antre lapor →
 * kirim ke SATUSEHAT TIRUAN (globalThis.fetch) → TERKIRIM; validasi dosis/kedaluwarsa/ganda.
 *   DB_PORT=3307 DB_NAME=simrs_uji_int node --test tests/imunisasi.test.js
 * Data uji berawalan "UJIIMN" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { buildImmunization, prasyaratImunisasi, cekPemberian, RUTE } from '../src/modules/imunisasi/immunization.builder.js';

process.env.NODE_ENV = 'test';

const DATA = {
  id: 7,
  kunjungan_id: 3,
  ihs_pasien: 'P0001',
  pasien_nama: 'BAYI UJI',
  kfa_kode: '93001234',
  vaksin_nama: 'Hepatitis B (HB0)',
  encounter_id: 'ENC-1',
  waktu: '2026-11-04 08:30:00',
  created_at: '2026-11-04 08:35:00',
  no_batch: 'B123',
  kedaluwarsa: '2027-06-30',
  rute: 'IM',
  dosis_ml: '0.50',
  dosis_ke: 1,
  program: 1,
  ihs_nakes: 'N1',
  nakes_nama: 'Bidan Uji',
  lokasi_suntik: 'Paha kanan',
};

test('Builder Immunization: struktur sesuai playbook SATUSEHAT', () => {
  const r = buildImmunization(DATA, { orgId: 'ORG1' });
  assert.equal(r.resourceType, 'Immunization');
  assert.equal(r.status, 'completed');
  assert.deepEqual(r.vaccineCode.coding[0], { system: 'http://sys-ids.kemkes.go.id/kfa', code: '93001234', display: 'Hepatitis B (HB0)' });
  assert.equal(r.patient.reference, 'Patient/P0001');
  assert.equal(r.encounter.reference, 'Encounter/ENC-1');
  assert.match(r.occurrenceDateTime, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+00:00$/);
  assert.equal(r.primarySource, true);
  assert.equal(r.lotNumber, 'B123');
  assert.equal(r.expirationDate, '2027-06-30');
  assert.deepEqual(r.route.coding[0], { system: 'http://www.whocc.no/atc', ...RUTE.IM });
  assert.deepEqual(r.doseQuantity, { value: 0.5, unit: 'mL', system: 'http://unitsofmeasure.org', code: 'mL' });
  assert.equal(r.performer[0].actor.reference, 'Practitioner/N1');
  assert.equal(r.performer[0].function.coding[0].code, 'AP');
  assert.equal(r.reasonCode[0].coding[0].code, 'IM-Program');
  assert.deepEqual(r.protocolApplied, [{ doseNumberPositiveInt: 1 }]);
  assert.equal(r.identifier[0].system, 'http://sys-ids.kemkes.go.id/immunization/ORG1');
  // vaksin oral tanpa dosis mL & tanpa nakes ber-IHS
  const o = buildImmunization({ ...DATA, rute: 'ORAL', dosis_ml: null, ihs_nakes: null, program: 0 });
  assert.equal(o.route.coding[0].code, 'O');
  assert.equal(o.doseQuantity, undefined);
  assert.equal(o.performer, undefined);
  assert.equal(o.reasonCode[0].coding[0].code, 'IM-NonProgram');
});

test('Prasyarat & validasi pemberian', () => {
  assert.deepEqual(prasyaratImunisasi(DATA), []);
  const k = prasyaratImunisasi({ ...DATA, ihs_pasien: null, kfa_kode: null, encounter_id: null });
  assert.equal(k.length, 3);
  // Tanpa kunjungan → tidak ada Encounter yang bisa dirujuk: pesan mengarahkan ke lapor manual.
  const tanpaKunjungan = prasyaratImunisasi({ ...DATA, kunjungan_id: null, encounter_id: null });
  assert.equal(tanpaKunjungan.length, 1);
  assert.match(tanpaKunjungan[0], /tidak terkait kunjungan.*dilaporkan manual/);
  assert.equal(cekPemberian({ dosisKe: 1, dosisMaks: 1, waktu: '2026-11-04 08:00', kedaluwarsa: '2026-12-01' }), null);
  assert.match(cekPemberian({ dosisKe: 2, dosisMaks: 1, waktu: '2026-11-04', kedaluwarsa: null }), /di luar seri/);
  assert.match(cekPemberian({ dosisKe: 1, dosisMaks: 1, waktu: '2026-11-04 08:00', kedaluwarsa: '2026-11-03' }), /kedaluwarsa/);
});

// ---- E2E ------------------------------------------------------------------------------
let dbOk = false;
let mods;
try {
  mods = { ...(await import('../src/db/pool.js')) };
  const { env } = await import('../src/config/env.js');
  if (Number(env.DB_PORT) !== 3306) {
    await mods.pingDatabase();
    await mods.query('SELECT 1 FROM imunisasi LIMIT 1');
    dbOk = true;
  }
} catch {
  dbOk = false;
}
const e2e = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 271 tidak tersedia' };
const fetchAsli = globalThis.fetch;
const ids = {};
const terkirim = [];
let server;
let base;
let cookie;
let backupSs = null;
let kfaLama = null;
let setupP = null;
const ready = () => (setupP ??= setup());

async function setup() {
  const { query, queryOne } = mods;
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://ss.uji.local')) return fetchAsli(url, init);
    const json = (status, b) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (u.includes('/accesstoken')) return json(200, { access_token: 'tok-imn', expires_in: '3599' });
    if (u.endsWith('/Immunization') && init.method === 'POST') {
      const body = JSON.parse(init.body);
      terkirim.push(body);
      if (body.lotNumber === 'UJI-TOLAK') return json(400, { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'invalid', diagnostics: 'vaccineCode tidak valid' }] });
      if (body.lotNumber === 'UJI-LAMBAT') await tunggu(150); // jendela balapan event vs tombol Kirim
      return json(201, { ...body, id: `IMM-${terkirim.length}` });
    }
    return json(404, { message: 'tidak dikenal' });
  };
  backupSs = await queryOne("SELECT * FROM integrasi WHERE kode = 'SATUSEHAT'");
  await query("DELETE FROM integrasi WHERE kode = 'SATUSEHAT'");
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  invalidateIntegrasi();

  const t = Date.now().toString().slice(-7);
  ids.vaksin = (await queryOne("SELECT id, kfa_kode FROM imunisasi_vaksin WHERE kode = 'HB0'"));
  kfaLama = ids.vaksin.kfa_kode;
  await query("UPDATE imunisasi_vaksin SET kfa_kode = '93009999' WHERE id = ?", [ids.vaksin.id]);
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Perinatologi Uji', 'RAWAT_INAP')", [`UJIIMN${t}`])).insertId;
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, ihs_number) VALUES (?, 'UJIIMN BAYI', 'P', CURDATE(), 'P-UJI-IMN')", [`IM${t}`])).insertId;
  ids.kunjungan = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RI', ?, ?, 'DILAYANI', NOW())", [`UJIIMN-${t}`, ids.pasien, ids.unit, ids.penjamin])).insertId;
  await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, kunjungan_id) VALUES ('kunjungan', ?, 'Encounter', 'ENC-UJI-IMN', ?)", [ids.kunjungan, ids.kunjungan]);
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

async function aktifkanSatusehat() {
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const { clearTokenCache } = await import('../src/modules/satusehat/satusehat.client.js');
  await mods.query("INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('SATUSEHAT', 1, 'DEV', ?, ?)", [
    JSON.stringify({ auth_url: 'https://ss.uji.local/oauth2/v1', base_url: 'https://ss.uji.local/fhir-r4/v1', organization_id: 'ORG-IMN', client_id: 'cid' }),
    encryptSecret({ client_secret: 'rahasia-uji' }),
  ]);
  invalidateIntegrasi('SATUSEHAT');
  clearTokenCache();
}

const api = (method, path, body) =>
  fetchAsli(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));

after(async () => {
  globalThis.fetch = fetchAsli;
  server?.close();
  if (dbOk && setupP) {
    const { query } = mods;
    await query('DELETE FROM imunisasi WHERE pasien_id = ?', [ids.pasien]);
    await query('DELETE FROM satusehat_resource WHERE kunjungan_id = ?', [ids.kunjungan]);
    await query('DELETE FROM akses_rm_log WHERE pasien_id = ?', [ids.pasien]).catch(() => {});
    await query('DELETE FROM kunjungan WHERE id = ?', [ids.kunjungan]);
    await query('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
    await query('DELETE FROM unit WHERE id = ?', [ids.unit]);
    await query('UPDATE imunisasi_vaksin SET kfa_kode = ? WHERE id = ?', [kfaLama, ids.vaksin.id]);
    await query("DELETE FROM integrasi WHERE kode = 'SATUSEHAT'");
    if (backupSs) await query('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', ['SATUSEHAT', backupSs.aktif, backupSs.mode, JSON.stringify(backupSs.konfigurasi), backupSs.rahasia]);
    (await import('../src/core/integrasi.js')).invalidateIntegrasi();
  }
  await mods?.pool?.end();
});

test('E2E: catat HB0 → antre (SATUSEHAT nonaktif) → kirim → TERKIRIM; validasi', e2e, async () => {
  await ready();
  const waktu = new Date(Date.now() - 60_000);
  const w = `${waktu.getFullYear()}-${String(waktu.getMonth() + 1).padStart(2, '0')}-${String(waktu.getDate()).padStart(2, '0')} ${String(waktu.getHours()).padStart(2, '0')}:${String(waktu.getMinutes()).padStart(2, '0')}`;
  const body = { pasien_id: ids.pasien, kunjungan_id: ids.kunjungan, vaksin_id: ids.vaksin.id, dosis_ke: 1, waktu: w, no_batch: 'UJI-B01', kedaluwarsa: '2030-01-01', lokasi_suntik: 'Paha kanan' };

  let r = await api('POST', '/imunisasi', { ...body, kedaluwarsa: '2020-01-01' });
  assert.equal(r.status, 400, 'vaksin kedaluwarsa ditolak');
  r = await api('POST', '/imunisasi', { ...body, dosis_ke: 3 });
  assert.equal(r.status, 400, 'HB0 hanya 1 dosis');

  r = await api('POST', '/imunisasi', body);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = r.json.data.id;
  assert.equal(r.json.data.status_lapor, 'ANTRE');
  assert.equal(r.json.data.rute, 'IM', 'rute diambil dari master vaksin');
  r = await api('POST', '/imunisasi', body);
  assert.equal(r.status, 409, 'dosis yang sama tidak dicatat dua kali');

  r = await api('POST', `/imunisasi/${id}/kirim`);
  assert.equal(r.status, 503, 'SATUSEHAT belum aktif');

  await aktifkanSatusehat();
  r = await api('POST', `/imunisasi/${id}/kirim`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status_lapor, 'TERKIRIM');
  assert.equal(r.json.data.ihs_immunization, 'IMM-1');
  const res = terkirim[0];
  assert.equal(res.patient.reference, 'Patient/P-UJI-IMN');
  assert.equal(res.encounter.reference, 'Encounter/ENC-UJI-IMN');
  assert.equal(res.vaccineCode.coding[0].code, '93009999');
  assert.equal(res.lotNumber, 'UJI-B01');

  // Tanpa kunjungan (tidak ada Encounter) → tetap ANTRE dengan pesan "Menunggu", bukan GAGAL.
  const opv = await mods.queryOne("SELECT id FROM imunisasi_vaksin WHERE kode = 'OPV'");
  r = await api('POST', '/imunisasi', { ...body, kunjungan_id: null, vaksin_id: opv.id });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id2 = r.json.data.id;
  let row;
  for (let i = 0; i < 40; i++) {
    row = await mods.queryOne('SELECT status_lapor, pesan, percobaan FROM imunisasi WHERE id = ?', [id2]);
    if (row.pesan) break;
    await tunggu(50);
  }
  assert.equal(row.status_lapor, 'ANTRE');
  assert.match(row.pesan, /Encounter/);
  assert.equal(row.percobaan, 0);
  r = await api('POST', `/imunisasi/${id2}/manual`, { catatan: 'Diinput di ASIK' });
  assert.equal(r.json.data.status_lapor, 'DILAPORKAN_MANUAL');

  // Batal setelah terkirim ditolak; riwayat & ekspor
  r = await api('POST', `/imunisasi/${id}/batal`, { alasan: 'salah input' });
  assert.equal(r.status, 409);
  r = await api('GET', `/imunisasi/pasien/${ids.pasien}`);
  assert.equal(r.json.data.length, 2);
  r = await api('GET', '/imunisasi/ekspor');
  assert.ok(r.json.data.some((x) => x.no_batch === 'UJI-B01' && x.kode_kfa === '93009999'));
});

test('E2E: kirim bersamaan (event + tombol + worker) → Immunization hanya terkirim sekali; 4xx tidak dijadwalkan ulang', e2e, async () => {
  await ready();
  const svc = await import('../src/modules/imunisasi/imunisasi.service.js');
  const waktu = new Date(Date.now() - 60_000);
  const w = `${waktu.getFullYear()}-${String(waktu.getMonth() + 1).padStart(2, '0')}-${String(waktu.getDate()).padStart(2, '0')} ${String(waktu.getHours()).padStart(2, '0')}:${String(waktu.getMinutes()).padStart(2, '0')}`;
  const v = await mods.queryOne("SELECT id FROM imunisasi_vaksin WHERE kode = 'TD'");
  await mods.query("UPDATE imunisasi_vaksin SET kfa_kode = '93009998' WHERE id = ?", [v.id]);
  try {
    // SATUSEHAT sudah aktif (tes sebelumnya) → pencatatan memicu kirim otomatis lewat event.
    let r = await api('POST', '/imunisasi', { pasien_id: ids.pasien, kunjungan_id: ids.kunjungan, vaksin_id: v.id, dosis_ke: 1, waktu: w, no_batch: 'UJI-LAMBAT', kedaluwarsa: '2030-01-01' });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const id = r.json.data.id;
    const hasil = await Promise.allSettled([svc.kirim(id), svc.kirim(id), svc.runWorkerOnce(), api('POST', `/imunisasi/${id}/kirim`)]);
    for (let i = 0; i < 40; i++) {
      const row = await mods.queryOne('SELECT status_lapor FROM imunisasi WHERE id = ?', [id]);
      if (row.status_lapor === 'TERKIRIM') break;
      await tunggu(50);
    }
    await tunggu(300); // beri waktu pemanggil yang mungkin masih berjalan
    assert.equal(terkirim.filter((b) => b.lotNumber === 'UJI-LAMBAT').length, 1, `Immunization terkirim ganda: ${JSON.stringify(hasil.map((h) => h.status))}`);

    // Data ditolak (400) → GAGAL tanpa jadwal coba ulang otomatis (tunggu perbaikan data).
    r = await api('POST', '/imunisasi', { pasien_id: ids.pasien, kunjungan_id: ids.kunjungan, vaksin_id: v.id, dosis_ke: 2, waktu: w, no_batch: 'UJI-TOLAK', kedaluwarsa: '2030-01-01' });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    let row;
    for (let i = 0; i < 40; i++) {
      row = await mods.queryOne('SELECT status_lapor, coba_lagi_at, pesan FROM imunisasi WHERE id = ?', [r.json.data.id]);
      if (row.status_lapor === 'GAGAL') break;
      await tunggu(50);
    }
    assert.equal(row.status_lapor, 'GAGAL');
    assert.equal(row.coba_lagi_at, null, '4xx tidak dicoba ulang otomatis');
    assert.match(row.pesan, /vaccineCode tidak valid/);
  } finally {
    await mods.query('UPDATE imunisasi_vaksin SET kfa_kode = NULL WHERE id = ?', [v.id]);
  }
});
