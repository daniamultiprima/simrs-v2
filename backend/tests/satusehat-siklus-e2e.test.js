/**
 * Uji ujung-ke-ujung SIKLUS ENCOUNTER & master SATUSEHAT memakai SERVER TIRUAN:
 *   pendaftaran → IHS pasien otomatis dari NIK → POST Encounter "arrived"
 *   → mulai dilayani → PUT "in-progress" (sekali saja, idempoten)
 *   → pulang → bundle Condition/Observation ke Encounter/{id} → PUT "finished" + diagnosis
 *   → batal → PUT "cancelled" · bayi baru lahir (NIK ibu) · Organization + Location.
 *
 * Membutuhkan database uji (dilewati otomatis jika DB tidak terjangkau).
 *   DB_PORT=3307 DB_NAME=simrs_uji_ss node --test tests/satusehat-siklus-e2e.test.js
 * Data uji berawalan "TESTSS2-" dan dibersihkan di akhir.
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

const NIK = `32${String(Date.now()).padStart(14, "0").slice(-14)}`;
const NIK_IBU = `33${String(Date.now()).padStart(14, "0").slice(-14)}`;
const log = []; // { method, url, body }
let encSeq = 0;
let hookPostEncounter = null; // dipanggil sebelum membalas POST Encounter (simulasi balapan)
let bayiTerdaftar = []; // entry hasil cari Patient nik-ibu
let locSeq = 0;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const send = (code, obj) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    const url = decodeURIComponent(req.url);
    if (url.startsWith('/oauth2/v1/accesstoken')) return send(200, { access_token: 'tok-siklus', expires_in: '3599' });
    if (req.headers.authorization !== 'Bearer tok-siklus') return send(401, { message: 'no token' });
    const parsed = body ? JSON.parse(body) : null;
    log.push({ method: req.method, url, body: parsed });
    const p = url.replace('/fhir-r4/v1', '');
    if (req.method === 'GET' && p.startsWith(`/Patient?identifier=https://fhir.kemkes.go.id/id/nik|${NIK}`)) {
      return send(200, { resourceType: 'Bundle', type: 'searchset', total: 1, entry: [{ resource: { resourceType: 'Patient', id: 'P-NIK-1' } }] });
    }
    if (req.method === 'GET' && p.startsWith('/Patient?identifier=https://fhir.kemkes.go.id/id/nik-ibu|')) return send(200, { resourceType: 'Bundle', type: 'searchset', total: bayiTerdaftar.length, entry: bayiTerdaftar });
    if (req.method === 'POST' && p === '/Patient') return send(201, { create_patient: 'success', data: { patient_id: 'P-BAYI-1' } });
    if (req.method === 'GET' && p.startsWith('/Encounter?')) return send(200, { resourceType: 'Bundle', type: 'searchset', total: 0, entry: [] });
    if (req.method === 'POST' && p === '/Encounter') {
      const balas = () => send(201, { ...parsed, id: `ENC-${++encSeq}` });
      return hookPostEncounter ? void hookPostEncounter().then(balas) : balas();
    }
    if (req.method === 'PUT' && /^\/Encounter\/ENC-\d+$/.test(p)) return send(200, parsed);
    if (req.method === 'POST' && p === '/Organization') return send(201, { ...parsed, id: 'ORG-SUB-1' });
    if (req.method === 'POST' && p === '/Location') return send(201, { ...parsed, id: `LOC-${++locSeq}` });
    if (req.method === 'POST' && p === '') {
      return send(200, {
        resourceType: 'Bundle',
        type: 'transaction-response',
        entry: parsed.entry.map((e, i) => ({ response: { status: '201 Created', location: `${e.resource.resourceType}/srv-${i}-${Date.now()}/_history/1` } })),
      });
    }
    send(404, { message: `tidak dikenal: ${req.method} ${p}` });
  });
});

let backup = null;
const ids = {};
let setupPromise = null;
const ready = () => (setupPromise ??= setup());
const W = ['99', '99.99', '99.99.99', '99.99.99.9999'];

async function setup() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  backup = await queryOne('SELECT * FROM integrasi WHERE kode = ?', ['SATUSEHAT']);
  const konfigurasi = { auth_url: `http://127.0.0.1:${port}/oauth2/v1`, base_url: `http://127.0.0.1:${port}/fhir-r4/v1`, organization_id: 'ORG-UJI', client_id: 'cid-uji', latitude: '-6.2', longitude: '106.8' };
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('SATUSEHAT', 1, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = 1, konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [JSON.stringify(konfigurasi), encryptSecret({ client_secret: 'rahasia-uji' })],
  );
  invalidateIntegrasi();
  clearTokenCache();

  const t = Date.now();
  const u = await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Poli Uji Siklus', 'POLI')", [`TS2${String(t).slice(-8)}`]);
  ids.unit = u.insertId;
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.nakes = (await query("INSERT INTO nakes (kode, nama, profesi, ihs_id) VALUES (?, 'Dokter Siklus', 'DOKTER', 'N-SIKLUS')", [`TS2-${t}`])).insertId;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nik, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'PASIEN SIKLUS', 'L', '1985-05-05')", [`S2${String(t).slice(-8)}`, NIK])).insertId;
  for (const [i, kode] of W.entries()) await query('INSERT IGNORE INTO wilayah (kode, nama, level, induk_kode) VALUES (?, ?, ?, ?)', [kode, `WILAYAH UJI ${i + 1}`, i + 1, i ? W[i - 1] : null]);
  ids.bayi = (await query(
    "INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, alamat, kelurahan_kode, nama_ibu) VALUES (?, 'BAYI NY. UJI', 'P', CURDATE(), 'Jl. Uji 1', ?, 'IBU UJI')",
    [`B2${String(t).slice(-8)}`, W[3]],
  )).insertId;
  await query("INSERT INTO pasien_kontak (pasien_id, nama, hubungan, nik) VALUES (?, 'IBU UJI', 'IBU', ?)", [ids.bayi, NIK_IBU]);
}

async function kunjunganBaru(status = 'MENUNGGU') {
  const r = await query(
    `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar)
     VALUES (?, ?, 'RJ', ?, ?, ?, ?, '2026-11-04 08:00:00')`,
    [`TESTSS2-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, ids.pasien, ids.unit, ids.nakes, ids.penjamin, status],
  );
  return r.insertId;
}
const sinkronEncounter = async (kid) => {
  await svc.enqueueEncounter(kid);
  return svc.prosesKunjungan(kid);
};
const encRow = (kid) => queryOne("SELECT resource_id, status_terkirim FROM satusehat_resource WHERE kunjungan_id = ? AND resource_type = 'Encounter'", [kid]);

test('Master: unit → Organization sub-unit + Location (position, managingOrganization)', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  const out = await svc.ensureLocation({ unitId: ids.unit });
  assert.equal(out.organization_id, 'ORG-SUB-1');
  const org = log.find((x) => x.method === 'POST' && x.url.endsWith('/Organization')).body;
  assert.equal(org.partOf.reference, 'Organization/ORG-UJI');
  assert.equal(org.type[0].coding[0].code, 'dept');
  const loc = log.find((x) => x.method === 'POST' && x.url.endsWith('/Location')).body;
  assert.equal(loc.managingOrganization.reference, 'Organization/ORG-SUB-1');
  assert.deepEqual(loc.position, { longitude: 106.8, latitude: -6.2, altitude: 0 });
  assert.equal(loc.physicalType.coding[0].code, 'ro');
  assert.equal(loc.identifier[0].system, 'http://sys-ids.kemkes.go.id/location/ORG-UJI');
  const row = await queryOne('SELECT location_id, organization_id FROM satusehat_location WHERE unit_id = ?', [ids.unit]);
  assert.deepEqual({ ...row }, { location_id: out.location_id, organization_id: 'ORG-SUB-1' });
});

test('Pendaftaran → IHS pasien otomatis dari NIK → POST Encounter "arrived"', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  ids.k1 = await kunjunganBaru();
  const hasil = await sinkronEncounter(ids.k1);
  assert.equal(hasil.ENCOUNTER, 'TERKIRIM');
  assert.equal((await queryOne('SELECT ihs_number FROM pasien WHERE id = ?', [ids.pasien])).ihs_number, 'P-NIK-1');
  const post = log.filter((x) => x.method === 'POST' && x.url.endsWith('/Encounter'));
  assert.equal(post.length, 1);
  assert.equal(post[0].body.status, 'arrived');
  assert.equal(post[0].body.subject.reference, 'Patient/P-NIK-1');
  assert.equal(post[0].body.statusHistory.length, 1);
  assert.equal(post[0].body.period.start, '2026-11-04T01:00:00+00:00');
  assert.deepEqual({ ...(await encRow(ids.k1)) }, { resource_id: 'ENC-1', status_terkirim: 'arrived' });
});

test('Mulai dilayani → PUT Encounter "in-progress"; status sama tidak dikirim ulang', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  await query("UPDATE kunjungan SET status = 'DILAYANI', waktu_mulai = '2026-11-04 08:20:00' WHERE id = ?", [ids.k1]);
  await sinkronEncounter(ids.k1);
  const puts = log.filter((x) => x.method === 'PUT');
  assert.equal(puts.length, 1);
  assert.ok(puts[0].url.endsWith('/Encounter/ENC-1'));
  assert.equal(puts[0].body.id, 'ENC-1');
  assert.equal(puts[0].body.status, 'in-progress');
  assert.deepEqual(puts[0].body.statusHistory.map((s) => s.status), ['arrived', 'in-progress']);
  await sinkronEncounter(ids.k1);
  assert.equal(log.filter((x) => x.method === 'PUT').length, 1, 'idempoten: tidak ada PUT kedua');
});

test('Pulang → bundle Condition/Observation ke Encounter/ENC-1, lalu PUT "finished" + diagnosis', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  await query("UPDATE kunjungan SET status = 'SELESAI', waktu_selesai = '2026-11-04 08:50:00', cara_pulang = 'ATAS_PERSETUJUAN' WHERE id = ?", [ids.k1]);
  await query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe) VALUES (?, 'I10', 'PRIMER')", [ids.k1]);
  await query("INSERT INTO tanda_vital (kunjungan_id, waktu, sistolik, diastolik) VALUES (?, '2026-11-04 08:25:00', 140, 90)", [ids.k1]);
  await svc.enqueue(ids.k1);
  const hasil = await svc.prosesKunjungan(ids.k1);
  assert.equal(hasil.INTI, 'TERKIRIM');
  const bundle = log.filter((x) => x.method === 'POST' && /\/fhir-r4\/v1$/.test(x.url)).at(-1).body;
  assert.deepEqual(bundle.entry.map((e) => e.resource.resourceType).sort(), ['Condition', 'Observation', 'Observation']);
  for (const e of bundle.entry) assert.equal(e.resource.encounter.reference, 'Encounter/ENC-1');
  const fin = log.filter((x) => x.method === 'PUT').at(-1).body;
  assert.equal(fin.status, 'finished');
  assert.deepEqual(fin.statusHistory.map((s) => s.status), ['arrived', 'in-progress', 'finished']);
  assert.match(fin.diagnosis[0].condition.reference, /^Condition\/srv-/);
  assert.equal(fin.diagnosis[0].use.coding[0].code, 'DD');
  assert.equal(fin.hospitalization.dischargeDisposition.coding[0].code, 'home');
  assert.equal(log.filter((x) => x.method === 'POST' && x.url.endsWith('/Encounter')).length, 1, 'tidak ada Encounter ganda');
  assert.equal((await encRow(ids.k1)).status_terkirim, 'finished');
  // Kirim ulang tanpa data baru → tidak ada bundle & PUT baru.
  const before = log.length;
  await svc.kirimSekarang(ids.k1, null);
  assert.equal(log.filter((x, i) => i >= before && x.method !== 'GET').length, 0);
});

test('Batal setelah Encounter terkirim → PUT "cancelled"', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  ids.k2 = await kunjunganBaru();
  await sinkronEncounter(ids.k2);
  const { resource_id: encId } = await encRow(ids.k2);
  await query("UPDATE kunjungan SET status = 'BATAL', waktu_selesai = '2026-11-04 08:10:00' WHERE id = ?", [ids.k2]);
  await sinkronEncounter(ids.k2);
  const put = log.filter((x) => x.method === 'PUT').at(-1);
  assert.ok(put.url.endsWith(`/Encounter/${encId}`));
  assert.equal(put.body.status, 'cancelled');
  assert.equal((await encRow(ids.k2)).status_terkirim, 'cancelled');
});

test('Prasyarat kurang saat pendaftaran → DILEWATI (tanpa error), bukan GAGAL', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  await query('UPDATE nakes SET ihs_id = NULL WHERE id = ?', [ids.nakes]);
  ids.k3 = await kunjunganBaru();
  const hasil = await sinkronEncounter(ids.k3);
  assert.equal(hasil.ENCOUNTER, 'DILEWATI');
  const row = await queryOne("SELECT prasyarat FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'ENCOUNTER'", [ids.k3]);
  assert.ok(row.prasyarat.some((m) => m.includes('DPJP')));
  await query("UPDATE nakes SET ihs_id = 'N-SIKLUS' WHERE id = ?", [ids.nakes]);
});

test('Bayi baru lahir: cari via NIK ibu → belum ada → daftarkan (POST Patient nik-ibu)', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  const cari = await svc.syncPasienIhs(ids.bayi, null);
  assert.equal(cari.ihs_number, null);
  assert.equal(cari.bisa_daftar_bayi, true);
  const get = log.filter((x) => x.url.includes('nik-ibu')).at(-1);
  assert.ok(get.url.includes(`nik-ibu|${NIK_IBU}`) && get.url.includes('birthdate='));
  const out = await svc.daftarBayi(ids.bayi, { kelahiranKe: 0 }, null);
  assert.equal(out.ihs_number, 'P-BAYI-1');
  const body = log.filter((x) => x.method === 'POST' && x.url.endsWith('/Patient')).at(-1).body;
  assert.deepEqual(body.identifier, [{ use: 'official', system: 'https://fhir.kemkes.go.id/id/nik-ibu', value: NIK_IBU }]);
  assert.equal(body.gender, 'female');
  assert.equal(body.multipleBirthInteger, 0);
  assert.equal(body.address[0].extension[0].extension.find((e) => e.url === 'village').valueCode, '9999999999');
  await assert.rejects(svc.daftarBayi(ids.bayi, {}, null), /sudah memiliki IHS/);
});

test('Status kunjungan berubah saat POST Encounter berjalan → diantrekan ulang, lalu PUT in-progress', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  ids.k4 = await kunjunganBaru();
  hookPostEncounter = async () => {
    // Petugas menekan "mulai dilayani" tepat saat POST berjalan; enqueueEncounter tidak
    // menyentuh baris PROSES, jadi perubahan ini dulu hilang (Encounter macet di "arrived").
    await query("UPDATE kunjungan SET status = 'DILAYANI', waktu_mulai = '2026-11-04 08:15:00' WHERE id = ?", [ids.k4]);
    await svc.enqueueEncounter(ids.k4);
  };
  try {
    const h1 = await sinkronEncounter(ids.k4);
    assert.equal(h1.ENCOUNTER, 'PENDING', 'perubahan status saat proses tidak boleh hilang');
  } finally {
    hookPostEncounter = null;
  }
  await svc.prosesKunjungan(ids.k4);
  const { resource_id: encId, status_terkirim: st } = await encRow(ids.k4);
  assert.equal(st, 'in-progress');
  const put = log.filter((x) => x.method === 'PUT').at(-1);
  assert.ok(put.url.endsWith(`/Encounter/${encId}`));
  assert.equal(put.body.status, 'in-progress');
  assert.equal(log.filter((x) => x.method === 'POST' && x.url.endsWith('/Encounter') && x.body.identifier[0].value === put.body.identifier[0].value).length, 1, 'tidak ada Encounter ganda');
});

test('Kirim ulang baris yang sedang PROSES → 409 jelas (bukan 404)', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  const row = await queryOne("SELECT id FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'ENCOUNTER'", [ids.k4]);
  await query("UPDATE satusehat_antrian SET status = 'PROSES' WHERE id = ?", [row.id]);
  await assert.rejects(svc.resetAntrian({ id: row.id }), (e) => e.status === 409);
  await assert.rejects(svc.resetAntrian({ id: 999999999 }), (e) => e.status === 404);
  await query("UPDATE satusehat_antrian SET status = 'TERKIRIM' WHERE id = ?", [row.id]);
});

test('Daftar bayi: bayi sudah ada di SATUSEHAT (mis. timeout sebelumnya) → IHS dipakai, tanpa POST Patient ganda', { skip: !dbOk && 'DB uji tidak tersedia' }, async () => {
  await ready();
  await query('UPDATE pasien SET ihs_number = NULL WHERE id = ?', [ids.bayi]);
  bayiTerdaftar = [{ resource: { resourceType: 'Patient', id: 'P-BAYI-1', gender: 'female', multipleBirthInteger: 0 } }];
  try {
    const sebelum = log.filter((x) => x.method === 'POST' && x.url.endsWith('/Patient')).length;
    const out = await svc.daftarBayi(ids.bayi, { kelahiranKe: 0 }, null);
    assert.equal(out.ihs_number, 'P-BAYI-1');
    assert.equal(log.filter((x) => x.method === 'POST' && x.url.endsWith('/Patient')).length, sebelum, 'tidak POST Patient lagi');
  } finally {
    bayiTerdaftar = [];
  }
});

test('bersihkan data uji', async () => {
  try {
    if (dbOk) {
      await ready().catch(() => {});
      for (const k of [ids.k1, ids.k2, ids.k3, ids.k4].filter(Boolean)) {
        await query('DELETE FROM satusehat_resource WHERE kunjungan_id = ?', [k]);
        await query('DELETE FROM satusehat_antrian WHERE kunjungan_id = ?', [k]);
        await query('DELETE FROM tanda_vital WHERE kunjungan_id = ?', [k]);
        await query('DELETE FROM diagnosa WHERE kunjungan_id = ?', [k]);
        await query('DELETE FROM kunjungan WHERE id = ?', [k]);
      }
      await query('DELETE FROM satusehat_location WHERE unit_id = ?', [ids.unit]);
      await query('DELETE FROM pasien_kontak WHERE pasien_id = ?', [ids.bayi]);
      await query('DELETE FROM pasien WHERE id IN (?, ?)', [ids.pasien, ids.bayi]);
      // Wilayah uji hanya dihapus bila tidak dirujuk data lain (mis. sisa uji yang terhenti).
      for (const kode of [...W].reverse()) await query('DELETE FROM wilayah WHERE kode = ?', [kode]).catch(() => null);
      await query('DELETE FROM nakes WHERE id = ?', [ids.nakes]);
      await query('DELETE FROM unit WHERE id = ?', [ids.unit]);
      if (backup) {
        await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [backup.aktif, backup.mode, JSON.stringify(backup.konfigurasi), backup.rahasia, 'SATUSEHAT']);
      } else {
        await query("DELETE FROM integrasi WHERE kode = 'SATUSEHAT'");
      }
      invalidateIntegrasi();
    }
  } finally {
    server.close();
    await pool.end();
  }
});
