/**
 * Uji hasil audit integrasi SATUSEHAT (fetch tiruan, TANPA jaringan & TANPA database):
 *  - POST tidak diulang langsung setelah gangguan jaringan/5xx ambigu (cegah resource ganda)
 *  - token tidak diminta ganda saat beberapa panggilan bersamaan
 *  - redirect ditolak (anti SSRF)
 *  - integrasi_log tidak memuat NIK / nama pasien (endpoint & body diringkas)
 *  - FHIR JSON tanpa nilai null (waktu kosong tidak dikirim sebagai null)
 *  - format DATETIME antrean mengikuti DB_TIMEZONE (bukan TZ proses Node)
 *   node --test tests/satusehat-klien-audit.test.js
 */
process.env.NODE_ENV = 'test';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '9'; // port "discard" — integrasi_log gagal diam-diam
process.env.DB_NAME = 'tidak_dipakai';

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const client = await import('../src/modules/satusehat/satusehat.client.js');
const { buildObat, buildTindakLanjut } = await import('../src/modules/satusehat/bundle.builder.js');
const { fmt } = await import('../src/modules/satusehat/satusehat.service.js');
const { env } = await import('../src/config/env.js');
const { pool } = await import('../src/db/pool.js');

after(async () => {
  await pool.end().catch(() => {});
});

const cfg = () => ({
  aktif: true,
  mode: 'DEV',
  konfigurasi: { auth_url: 'https://ss.uji/oauth2/v1', base_url: 'https://ss.uji/fhir-r4/v1', client_id: 'cid', organization_id: 'ORG' },
  rahasia: { client_secret: 'rahasia-uji' },
});

function mockFetch(handler) {
  const asli = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const r = await handler(String(url), init);
    if (r instanceof Error) throw r;
    return new Response(r.body === undefined ? '' : JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  return { calls, restore: () => (globalThis.fetch = asli) };
}

test('POST: gangguan jaringan / 502 tidak diulang langsung (cegah resource ganda); GET tetap diulang', async () => {
  client.clearTokenCache();
  let n = 0;
  const m = mockFetch((url) => {
    if (url.includes('/accesstoken')) return { body: { access_token: 'tok', expires_in: 3599 } };
    n++;
    return new TypeError('fetch failed');
  });
  try {
    await assert.rejects(client.fhirRequest('POST', '/Encounter', { resourceType: 'Encounter' }, { cfg: cfg() }), (e) => e.retryable === true && e.httpStatus === 0);
    assert.equal(n, 1, 'POST hanya dikirim sekali');
    n = 0;
    await assert.rejects(client.fhirRequest('GET', '/Patient/P1', undefined, { cfg: cfg() }));
    assert.equal(n, 3, 'GET (idempoten) dicoba ulang');
  } finally {
    m.restore();
  }

  client.clearTokenCache();
  n = 0;
  const m2 = mockFetch((url) => {
    if (url.includes('/accesstoken')) return { body: { access_token: 'tok', expires_in: 3599 } };
    n++;
    return { status: 502, body: { message: 'gateway' } };
  });
  try {
    await assert.rejects(client.fhirRequest('POST', '', { resourceType: 'Bundle', entry: [] }, { cfg: cfg() }), (e) => e.retryable === true && e.httpStatus === 502);
    assert.equal(n, 1, 'POST 502 diserahkan ke worker, bukan diulang langsung');
  } finally {
    m2.restore();
  }
});

test('POST: 429 / 401 tetap diulang (pasti belum diproses); token diperbarui setelah 401', async () => {
  client.clearTokenCache();
  let tok = 0;
  let n = 0;
  const m = mockFetch((url, init) => {
    if (url.includes('/accesstoken')) return { body: { access_token: `tok-${++tok}`, expires_in: 3599 } };
    n++;
    if (n === 1) return { status: 401, body: { message: 'expired' } };
    assert.equal(init.headers.Authorization, 'Bearer tok-2');
    return { status: 201, body: { resourceType: 'Encounter', id: 'E1' } };
  });
  try {
    const r = await client.fhirRequest('POST', '/Encounter', { resourceType: 'Encounter' }, { cfg: cfg() });
    assert.equal(r.id, 'E1');
    assert.equal(n, 2);
  } finally {
    m.restore();
  }
});

test('Token: panggilan bersamaan hanya meminta satu token; redirect ditolak', async () => {
  client.clearTokenCache();
  const m = mockFetch(async (url, init) => {
    assert.equal(init.redirect, 'error', 'redirect harus ditolak (anti SSRF)');
    if (url.includes('/accesstoken')) {
      await new Promise((r) => setTimeout(r, 30));
      return { body: { access_token: 'tok', expires_in: 3599 } };
    }
    return { body: { resourceType: 'Patient', id: 'P1' } };
  });
  try {
    await Promise.all([1, 2, 3, 4].map(() => client.fhirRequest('GET', '/Patient/P1', undefined, { cfg: cfg() })));
    assert.equal(m.calls.filter((c) => c.url.includes('/accesstoken')).length, 1);
  } finally {
    m.restore();
  }
});

test('Log integrasi: NIK di URL disamarkan, body FHIR diringkas tanpa nama/NIK', () => {
  const nik = '3201234567890123';
  const path = `/Patient?identifier=${encodeURIComponent(`https://fhir.kemkes.go.id/id/nik|${nik}`)}`;
  assert.ok(!client.samarkanUrl(path).includes(nik));
  assert.match(client.samarkanUrl(path), /3201••••••••0123/);

  const pasien = { resourceType: 'Patient', id: 'P1', name: [{ text: 'SITI AMINAH' }], identifier: [{ value: nik }] };
  const r1 = JSON.stringify(client.ringkasLog(pasien));
  assert.ok(!r1.includes('SITI') && !r1.includes(nik));
  const bundle = { resourceType: 'Bundle', type: 'searchset', total: 1, entry: [{ resource: pasien }] };
  const r2 = JSON.stringify(client.ringkasLog(bundle));
  assert.ok(!r2.includes('SITI') && !r2.includes(nik));
  assert.match(r2, /"id":"P1"/);
  const req = { resourceType: 'Bundle', type: 'transaction', entry: [{ resource: { resourceType: 'Condition', subject: { reference: 'Patient/P1', display: 'SITI AMINAH' }, code: { coding: [{ code: 'B20' }] } } }] };
  const r3 = JSON.stringify(client.ringkasLog(req));
  assert.ok(!r3.includes('SITI') && !r3.includes('B20'));
  // OperationOutcome tetap utuh (dibutuhkan untuk menelusuri penolakan)
  const oo = { resourceType: 'OperationOutcome', issue: [{ severity: 'error', diagnostics: 'period.start wajib' }] };
  assert.deepEqual(client.ringkasLog(oo), oo);
});

test('Bundle FHIR tanpa nilai null (waktu kosong tidak dikirim)', () => {
  const data = {
    kunjungan: { id: 1, no_registrasi: 'RJ-1', jenis: 'RJ', status: 'SELESAI', waktu_daftar: '2026-11-04 08:00:00', waktu_selesai: '2026-11-04 10:00:00', cara_pulang: 'DIRUJUK' },
    pasien: { id: 1, ihs: 'P1', nama: 'X' },
    dokter: { id: 2, ihs: 'N1', nama: 'dr. A' },
    reseps: [{
      id: 5, no_resep: 'R-1', jenis: 'RAWAT_JALAN', waktu_resep: null, waktu_siap: null, waktu_serah: null,
      dokter: { ihs: 'N1', nama: 'dr. A' }, apoteker: { ihs: null, nama: null }, depo_location: null,
      items: [{ id: 9, resep_id: 5, qty: 10, qty_diberikan: 10, signa: '3x1', rute: null, racikan_grup: null, barang_nama: 'Parasetamol', kfa: '93000001', satuan: 'Tablet', bentuk: 'Tablet' }],
    }],
    tindakLanjut: { rujukan: [{ id: 3, no_rujukan: 'RJK-1', faskes_nama: 'RS B', faskes_tipe: 'FKRTL', tanggal_rujukan: null }] },
  };
  const ctx = { orgId: 'ORG', encounterId: 'ENC-1', sent: new Set(), sentIds: new Map() };
  for (const b of [buildObat(data, ctx).bundle, buildTindakLanjut(data, ctx).bundle]) {
    assert.ok(b);
    assert.ok(!JSON.stringify(b).includes('null'), `tidak boleh ada null: ${JSON.stringify(b).match(/.{40}null.{10}/)?.[0]}`);
  }
});

test('fmt() memformat waktu antrean dalam DB_TIMEZONE (sama dengan NOW() sesi MySQL)', () => {
  const d = new Date(Date.UTC(2026, 0, 1, 0, 0, 0));
  const m = String(env.DB_TIMEZONE).match(/^([+-])(\d{2}):(\d{2})$/);
  const off = (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
  const x = new Date(d.getTime() + off * 60_000).toISOString().replace('T', ' ').slice(0, 19);
  assert.equal(fmt(d), x);
});
