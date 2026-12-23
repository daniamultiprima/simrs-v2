/**
 * Uji resource master & siklus Encounter SATUSEHAT + klien HTTP (fetch tiruan).
 * TANPA jaringan & TANPA database: DB diarahkan ke port yang tidak terpakai agar
 * pencatatan integrasi_log gagal diam-diam (tidak menyentuh DB mana pun).
 *   node --test tests/satusehat-resource.test.js
 */
process.env.NODE_ENV = 'test';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '9'; // port "discard" — tidak ada MySQL di sini
process.env.DB_NAME = 'tidak_dipakai';

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const { buildEncounter, statusEncounter, diagnosisRefsFromSent, encounterPrereq, buildLocation, buildOrganizationUnit, buildNewbornPatient } = await import('../src/modules/satusehat/bundle.builder.js');
const { FHIR_UTC_RE } = await import('../src/modules/satusehat/fhir.util.js');
const client = await import('../src/modules/satusehat/satusehat.client.js');
const { getTester } = await import('../src/core/integrasi.js');
await import('../src/modules/siranap/module.js'); // mendaftarkan tester SIRANAP
const { pool } = await import('../src/db/pool.js');

after(async () => {
  await pool.end().catch(() => {});
});

const ORG = '10000004';
const ctx = { orgId: ORG };

function data(jenis = 'RJ', status = 'MENUNGGU', extra = {}) {
  return {
    kunjungan: { id: 7, no_registrasi: `${jenis}-0001`, jenis, status, waktu_daftar: '2026-11-04 08:00:00', waktu_mulai: null, waktu_selesai: null, ...extra },
    pasien: { id: 1, ihs: 'P001', nama: 'SITI' },
    dokter: { id: 2, ihs: 'N001', nama: 'dr. Ana' },
    location: { id: 'loc-poli', nama: 'Poli Anak' },
    locations: [],
    diagnosa: [{ id: 9, kode: 'J06.9', nama: 'ISPA', tipe: 'PRIMER' }],
  };
}

// =============================================================================
// SIKLUS ENCOUNTER
// =============================================================================
test('statusEncounter: pemetaan status kunjungan → Encounter.status', () => {
  assert.equal(statusEncounter('RJ', 'TERDAFTAR'), 'arrived');
  assert.equal(statusEncounter('RJ', 'MENUNGGU'), 'arrived');
  assert.equal(statusEncounter('IGD', 'TRIASE'), 'triaged');
  assert.equal(statusEncounter('RJ', 'TRIASE'), 'arrived');
  assert.equal(statusEncounter('RJ', 'DILAYANI'), 'in-progress');
  assert.equal(statusEncounter('RI', 'MENUNGGU'), 'in-progress', 'RI dimulai langsung in-progress (playbook RI)');
  assert.equal(statusEncounter('RJ', 'SELESAI'), 'finished');
  assert.equal(statusEncounter('IGD', 'BATAL'), 'cancelled');
});

test('Encounter RJ "arrived" (POST saat pendaftaran): satu statusHistory terbuka, tanpa diagnosis', () => {
  const { resource: e } = buildEncounter(data(), ctx);
  assert.equal(e.status, 'arrived');
  assert.deepEqual(e.statusHistory, [{ status: 'arrived', period: { start: '2026-11-04T01:00:00+00:00' } }]);
  assert.deepEqual(e.period, { start: '2026-11-04T01:00:00+00:00' });
  assert.equal(e.diagnosis, undefined);
  assert.equal(e.hospitalization, undefined);
  assert.equal(e.length, undefined);
  assert.deepEqual(e.identifier, [{ system: `http://sys-ids.kemkes.go.id/encounter/${ORG}`, value: 'RJ-0001' }]);
  assert.equal(e.id, undefined, 'id hanya ditambahkan pada PUT');
});

test('Encounter RJ "in-progress" (PUT saat mulai dilayani): arrived ditutup', () => {
  const { resource: e } = buildEncounter(data('RJ', 'DILAYANI', { waktu_mulai: '2026-11-04 08:20:00' }), ctx);
  assert.deepEqual(e.statusHistory, [
    { status: 'arrived', period: { start: '2026-11-04T01:00:00+00:00', end: '2026-11-04T01:20:00+00:00' } },
    { status: 'in-progress', period: { start: '2026-11-04T01:20:00+00:00' } },
  ]);
});

test('Encounter IGD: arrived → triaged → in-progress → finished, kelas EMER', () => {
  const d = data('IGD', 'SELESAI', { waktu_triase: '2026-11-04 08:05:00', waktu_mulai: '2026-11-04 08:10:00', waktu_selesai: '2026-11-04 10:00:00', cara_pulang: 'DIRAWAT' });
  const { resource: e } = buildEncounter(d, ctx, { status: 'finished', diagnosis: [{ reference: 'Condition/c-1', display: 'J06.9 ISPA' }] });
  assert.deepEqual(e.class, { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'EMER', display: 'emergency' });
  assert.deepEqual(e.statusHistory.map((s) => s.status), ['arrived', 'triaged', 'in-progress', 'finished']);
  assert.equal(e.statusHistory[1].period.end, '2026-11-04T01:10:00+00:00');
  assert.deepEqual(e.hospitalization.dischargeDisposition, { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/discharge-disposition', code: 'oth', display: 'Other' }], text: 'Dilanjutkan rawat inap' });
  assert.equal(e.length.value, 120);
  assert.deepEqual(e.diagnosis[0].condition, { reference: 'Condition/c-1', display: 'J06.9 ISPA' });
});

test('Encounter RI: kelas IMP, lokasi per segmen bed dengan ServiceClass Inpatient', () => {
  const d = data('RI', 'SELESAI', { waktu_mulai: '2026-11-01 10:00:00', waktu_selesai: '2026-11-04 09:00:00', cara_pulang: 'MENINGGAL' });
  d.locations = [
    { id: 'loc-k1', nama: 'Melati 101', masuk_at: '2026-11-01 10:00:00', keluar_at: '2026-11-02 12:00:00', kelas: { kode: 'KELAS3', nama: 'Kelas III', kode_bpjs: '3' } },
    { id: 'loc-k2', nama: 'Mawar VIP 01', masuk_at: '2026-11-02 12:00:00', keluar_at: null, kelas: { kode: 'VIP', nama: 'VIP' } },
  ];
  const { resource: e, warnings } = buildEncounter(d, ctx, { status: 'finished' });
  assert.deepEqual(warnings, []);
  assert.equal(e.class.code, 'IMP');
  assert.deepEqual(e.statusHistory.map((s) => s.status), ['in-progress', 'finished'], 'RI tanpa arrived');
  assert.equal(e.location.length, 2);
  assert.deepEqual(e.location[0].period, { start: '2026-11-01T03:00:00+00:00', end: '2026-11-02T05:00:00+00:00' });
  assert.deepEqual(e.location[1].period, { start: '2026-11-02T05:00:00+00:00', end: '2026-11-04T02:00:00+00:00' }, 'segmen terakhir ditutup saat pulang');
  assert.deepEqual(e.location[0].extension, [{
    url: 'https://fhir.kemkes.go.id/r4/StructureDefinition/ServiceClass',
    extension: [
      { url: 'value', valueCodeableConcept: { coding: [{ system: 'http://terminology.kemkes.go.id/CodeSystem/locationServiceClass-Inpatient', code: '3', display: 'Kelas 3' }] } },
      { url: 'upgradeClassIndicator', valueCodeableConcept: { coding: [{ system: 'http://terminology.kemkes.go.id/CodeSystem/locationUpgradeClass', code: 'kelas-tetap', display: 'Kelas Tetap Perawatan' }] } },
    ],
  }]);
  assert.equal(e.location[1].extension[0].extension[0].valueCodeableConcept.coding[0].code, 'vip');
  assert.equal(e.hospitalization.dischargeDisposition.coding[0].code, 'exp');
  for (const s of e.statusHistory) assert.match(s.period.start, FHIR_UTC_RE);
});

test('Encounter batal → cancelled dengan riwayat arrived', () => {
  const { resource: e } = buildEncounter(data('RJ', 'BATAL', { waktu_selesai: '2026-11-04 08:15:00' }), ctx);
  assert.equal(e.status, 'cancelled');
  assert.deepEqual(e.statusHistory, [
    { status: 'arrived', period: { start: '2026-11-04T01:00:00+00:00', end: '2026-11-04T01:15:00+00:00' } },
    { status: 'cancelled', period: { start: '2026-11-04T01:15:00+00:00', end: '2026-11-04T01:15:00+00:00' } },
  ]);
  assert.equal(e.period.end, '2026-11-04T01:15:00+00:00');
});

test('diagnosisRefsFromSent & prasyarat Encounter', () => {
  const d = data('RJ', 'SELESAI');
  d.diagnosa = [{ id: 3, kode: 'I10', nama: 'HT', tipe: 'SEKUNDER' }, { id: 4, kode: 'E11', nama: 'DM', tipe: 'PRIMER' }];
  const refs = diagnosisRefsFromSent(d, new Map([['diagnosa:3:Condition', 'c-3'], ['diagnosa:4:Condition', 'c-4']]));
  assert.deepEqual(refs, [{ reference: 'Condition/c-4', display: 'E11 DM' }, { reference: 'Condition/c-3', display: 'I10 HT' }]);
  const kurang = data();
  kurang.dokter.ihs = null;
  kurang.location = null;
  const m = encounterPrereq(kurang, ctx);
  assert.equal(m.length, 2);
  assert.ok(m[0].includes('DPJP'));
  assert.equal(encounterPrereq(data(), {}).length, 1, 'Organization ID kosong');
});

// =============================================================================
// ORGANIZATION / LOCATION / PATIENT BAYI
// =============================================================================
test('Organization sub-unit: type dept, partOf RS, identifier sys-ids organization', () => {
  assert.deepEqual(buildOrganizationUnit({ orgId: ORG, kode: 'U-POLIANAK', nama: 'Poli Anak' }), {
    resourceType: 'Organization',
    active: true,
    identifier: [{ use: 'official', system: `http://sys-ids.kemkes.go.id/organization/${ORG}`, value: 'U-POLIANAK' }],
    type: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/organization-type', code: 'dept', display: 'Hospital Department' }] }],
    name: 'Poli Anak',
    partOf: { reference: `Organization/${ORG}` },
  });
});

test('Location unit & kamar rawat inap (partOf, physicalType, position, LocationServiceClass)', () => {
  const unit = buildLocation({ orgId: ORG, kode: 'U-RIMEL', nama: 'Melati', physicalType: 'wa', managingOrganization: 'org-sub', position: { latitude: -6.2, longitude: 106.8 } });
  assert.deepEqual(unit, {
    resourceType: 'Location',
    identifier: [{ system: `http://sys-ids.kemkes.go.id/location/${ORG}`, value: 'U-RIMEL' }],
    status: 'active',
    name: 'Melati',
    description: 'Melati',
    mode: 'instance',
    physicalType: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/location-physical-type', code: 'wa', display: 'Ward' }] },
    position: { longitude: 106.8, latitude: -6.2, altitude: 0 },
    managingOrganization: { reference: 'Organization/org-sub' },
  });
  const kamar = buildLocation({ orgId: ORG, kode: 'K-MEL01', nama: 'Melati — 01', physicalType: 'ro', partOf: 'loc-unit', position: { latitude: -6.2, longitude: 106.8 }, rawatInap: true, kelas: { kode: 'KELAS1', nama: 'Kelas I', kode_bpjs: '1' } });
  assert.deepEqual(kamar.partOf, { reference: 'Location/loc-unit' });
  assert.equal(kamar.physicalType.coding[0].code, 'ro');
  assert.deepEqual(kamar.managingOrganization, { reference: `Organization/${ORG}` });
  assert.deepEqual(kamar.extension, [{
    url: 'https://fhir.kemkes.go.id/r4/StructureDefinition/LocationServiceClass',
    valueCodeableConcept: { coding: [{ system: 'http://terminology.kemkes.go.id/CodeSystem/locationServiceClass-Inpatient', code: '1', display: 'Kelas 1' }] },
  }]);
});

test('Patient bayi baru lahir: identifier NIK ibu, multipleBirthInteger, alamat ber-administrativeCode', () => {
  const p = buildNewbornPatient({
    nik_ibu: '3201010101900001', nama: 'BAYI NY. SITI', jenis_kelamin: 'L', tanggal_lahir: '2026-11-03', tempat_lahir: 'Bogor', nama_ibu: 'SITI', no_hp: '08120000000',
    alamat: 'Jl. Mawar 1', rt: '001', rw: '002', kelurahan_kode: '32.01.01.2001', kode_pos: '16110', kota: 'KAB. BOGOR', kelahiran_ke: 0,
  });
  assert.deepEqual(p.meta, { profile: ['https://fhir.kemkes.go.id/r4/StructureDefinition/Patient'] });
  assert.deepEqual(p.identifier, [{ use: 'official', system: 'https://fhir.kemkes.go.id/id/nik-ibu', value: '3201010101900001' }]);
  assert.equal(p.gender, 'male');
  assert.equal(p.birthDate, '2026-11-03');
  assert.equal(p.multipleBirthInteger, 0);
  assert.equal(p.active, true);
  assert.deepEqual(p.address[0].extension[0].extension.slice(0, 4).map((x) => x.valueCode), ['32', '3201', '320101', '3201012001']);
  assert.deepEqual(p.extension, [{ url: 'https://fhir.kemkes.go.id/r4/StructureDefinition/birthPlace', valueAddress: { city: 'Bogor', country: 'ID' } }]);
  assert.equal(p.contact[0].name.text, 'SITI');
});

// =============================================================================
// KLIEN HTTP (fetch tiruan)
// =============================================================================
function mockFetch(handler) {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    const { status = 200, body = {} } = await handler(String(url), init, calls.length);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  };
  return { calls, restore: () => (globalThis.fetch = orig) };
}
const cfg = (extra = {}) => ({
  kode: 'SATUSEHAT',
  aktif: true,
  mode: 'DEV',
  konfigurasi: { auth_url: 'https://auth.uji/oauth2/v1', base_url: 'https://fhir.uji/fhir-r4/v1', organization_id: ORG, client_id: 'cid' },
  rahasia: { client_secret: 'rahasia-uji-tidak-nyata' },
  ...extra,
});

test('OAuth2 client_credentials: form-urlencoded ke /accesstoken?grant_type=client_credentials, token di-cache', async () => {
  client.clearTokenCache();
  const m = mockFetch((url) => (url.includes('/accesstoken') ? { body: { access_token: 'tok-1', expires_in: '3599' } } : { body: { resourceType: 'Bundle', entry: [] } }));
  try {
    const c = cfg();
    await client.fhirRequest('GET', '/Patient?identifier=x', undefined, { cfg: c });
    await client.fhirRequest('GET', '/Practitioner?identifier=y', undefined, { cfg: c });
    const tok = m.calls.filter((x) => x.url.includes('accesstoken'));
    assert.equal(tok.length, 1, 'token hanya diminta sekali');
    assert.equal(tok[0].url, 'https://auth.uji/oauth2/v1/accesstoken?grant_type=client_credentials');
    assert.equal(tok[0].method, 'POST');
    assert.equal(tok[0].headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.equal(tok[0].body, 'client_id=cid&client_secret=rahasia-uji-tidak-nyata');
    const api = m.calls.filter((x) => !x.url.includes('accesstoken'));
    assert.equal(api[0].url, 'https://fhir.uji/fhir-r4/v1/Patient?identifier=x');
    assert.equal(api[0].headers.Authorization, 'Bearer tok-1');
    assert.equal(api[0].headers['Content-Type'], 'application/json');
  } finally {
    m.restore();
  }
});

test('Klien: 503 dicoba ulang lalu berhasil; 400 → SatusehatError tidak dapat diulang dengan pesan OperationOutcome', async () => {
  client.clearTokenCache();
  let n = 0;
  const m = mockFetch((url, init) => {
    if (url.includes('/accesstoken')) return { body: { access_token: 'tok-2', expires_in: '3599' } };
    if (init.method === 'POST' && url.endsWith('/Encounter')) return { status: 400, body: { resourceType: 'OperationOutcome', issue: [{ severity: 'error', code: 'invalid', details: { text: 'period.start wajib' }, expression: ['Encounter.period'] }] } };
    n++;
    return n === 1 ? { status: 503, body: { message: 'sibuk' } } : { body: { resourceType: 'Patient', id: 'P1' } };
  });
  try {
    const r = await client.fhirRequest('GET', '/Patient/P1', undefined, { cfg: cfg() });
    assert.equal(r.id, 'P1');
    assert.equal(n, 2);
    await assert.rejects(client.fhirRequest('POST', '/Encounter', { resourceType: 'Encounter' }, { cfg: cfg() }), (err) => {
      assert.ok(err instanceof client.SatusehatError);
      assert.equal(err.retryable, false);
      assert.equal(err.httpStatus, 400);
      assert.match(err.message, /period\.start wajib — Encounter\.period/);
      assert.ok(!err.message.includes('rahasia'), 'pesan galat tidak memuat rahasia');
      return true;
    });
  } finally {
    m.restore();
  }
});

test('Klien: kredensial belum lengkap → 503 INTEGRASI_NONAKTIF tanpa memanggil jaringan', async () => {
  client.clearTokenCache();
  const m = mockFetch(() => ({ body: {} }));
  try {
    await assert.rejects(client.fhirRequest('GET', '/Patient', undefined, { cfg: cfg({ rahasia: {} }) }), (e) => e.code === 'INTEGRASI_NONAKTIF');
    assert.equal(m.calls.length, 0);
  } finally {
    m.restore();
  }
});

test('outcomeMessage meringkas OperationOutcome & respons bundle', () => {
  assert.equal(client.outcomeMessage({ issue: [{ details: { text: 'A' }, diagnostics: 'B' }] }), 'A — B');
  assert.equal(client.outcomeMessage({ entry: [{ response: { outcome: { issue: [{ diagnostics: 'X' }] } } }] }), 'X');
  assert.equal(client.outcomeMessage({ error_description: 'invalid_client' }), 'invalid_client');
});

test('SIRANAP (RS Online v3): header X-rs-id, X-Timestamp, X-pass APA ADANYA (bukan MD5)', async () => {
  const m = mockFetch(() => ({ body: { tempat_tidur: [{ id_tt: '1', tt: 'VVIP' }] } }));
  try {
    const out = await getTester('SIRANAP')({ kode: 'SIRANAP', aktif: true, konfigurasi: { base_url: 'https://sirs.uji/fo/index.php', kode_rs: '3201011' }, rahasia: { password: 'pw-uji' } });
    assert.equal(out.ok, true);
    const h = m.calls[0].headers;
    assert.equal(m.calls[0].url, 'https://sirs.uji/fo/index.php/Referensi/tempat_tidur');
    assert.equal(h['X-rs-id'], '3201011');
    assert.equal(h['X-pass'], 'pw-uji');
    assert.match(h['X-Timestamp'], /^\d{10}$/);
  } finally {
    m.restore();
  }
});
