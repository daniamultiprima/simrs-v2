/**
 * Uji profil IHE pada API FHIR internal (paket G3, N3-18): PDQm (ITI-78), PIXm $ihe-pix (ITI-83),
 * MHD (ITI-66 List folder, ITI-67 DocumentReference profil Minimal + hash SHA-1, ITI-68 Binary).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/fhir-ihe-g3.test.js
 * Dilewati bila DB tidak terjangkau / migrasi 615 belum ada / DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const auth = await import('../src/modules/fhir/fhir.auth.js');
const res = await import('../src/modules/fhir/fhir.resources.js');
const { query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM fhir_api_klien LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 615 tidak tersedia' };

const RUN = `G3F${Date.now().toString(36).slice(-6).toUpperCase()}`;
const MULAI = new Date(Date.now() - 2000).toISOString().slice(0, 19).replace('T', ' ');
const ids = { klien: [], pasien: [], kunjungan: [], lampiran: [], file: [] };
let server;
let base;
let adminCookie;
let ready;

// ---- Fungsi murni ----------------------------------------------------------------
test('PIXm Parameters, List folder MHD & DocumentReference MHD Minimal (fungsi murni)', () => {
  const p = res.pixParameters({ identifiers: [{ system: 'urn:simrs:no-rm', value: '00001' }], patientId: 'abc' });
  assert.equal(p.resourceType, 'Parameters');
  assert.deepEqual(p.parameter.map((x) => x.name), ['targetIdentifier', 'targetId']);
  assert.equal(p.parameter[1].valueReference.reference, 'Patient/abc');
  const l = res.listFolderResource({ kunjungan_id: 7, pasien_id: 3, no_registrasi: 'RJ-1', waktu_daftar: '2026-10-01 08:00:00' }, [{ sumber: 'LAMPIRAN', id: 9 }]);
  assert.equal(l.code.coding[0].code, 'folder');
  assert.equal(l.meta.profile[0], res.MHD.profilFolder);
  assert.match(l.identifier[0].value, /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(l.entry[0].item.reference, `DocumentReference/${auth.idOpak('DocumentReference', 9)}`);
  const d = res.documentReferenceResource({ sumber: 'LAMPIRAN', id: 9, pasien_id: 3, kunjungan_id: 7, mime: 'application/pdf', ukuran: 10, nama_asli: 'a.pdf', created_at: '2026-10-01 08:00:00', is_rahasia: 1, hash_sha1: 'abc=' }, { base: 'http://x/r4' });
  assert.equal(d.meta.profile[0], res.MHD.profilDocRef);
  assert.match(d.masterIdentifier.value, /^urn:uuid:/);
  assert.equal(d.securityLabel[0].coding[0].code, 'R');
  assert.equal(d.content[0].attachment.hash, 'abc=');
  assert.equal(d.content[0].format.code, 'urn:ihe:iti:xds:2017:mimeTypeSufficient');
  assert.ok(d.identifier.some((i) => i.system === 'urn:simrs:dokumen'), 'identifier lokal lama tetap ada');
  assert.equal(auth.uuidOpak('List', 7), auth.uuidOpak('List', 7), 'UUID stabil');
  assert.notEqual(auth.uuidOpak('List', 7), auth.uuidOpak('List', 8));
  assert.equal(auth.normalScope('system/List.rs'), 'system/List.read');
  assert.equal(auth.normalScope('simrs/pdq-demografi.read'), 'simrs/pdq-demografi.read');
});

// ---- E2E -----------------------------------------------------------------------------
async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  adminCookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  const unit = await queryOne("SELECT id FROM unit WHERE aktif = 1 AND deleted_at IS NULL AND jenis = 'POLI' ORDER BY id LIMIT 1");
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  const nik = `3172${String(Date.now()).slice(-12)}`;
  const p1 = await query(
    "INSERT INTO pasien (no_rm, nik, ihs_number, no_bpjs, nama, jenis_kelamin, tanggal_lahir, no_hp, email, nama_ibu) VALUES (?, ?, ?, ?, ?, 'P', '1985-03-21', '081377770001', ?, 'SITI AMINAH')",
    [RUN.slice(-10), nik, `P${String(Date.now()).slice(-11)}`, `000${String(Date.now()).slice(-10)}`, `MAWAR ${RUN} SARI`, `${RUN.toLowerCase()}@contoh.id`],
  );
  ids.pasien.push(p1.insertId);
  const k1 = await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar, waktu_selesai, cara_pulang) VALUES (?, ?, 'RJ', ?, ?, 'SELESAI', '2026-10-05 08:00:00', '2026-10-05 09:00:00', 'ATAS_PERSETUJUAN')",
    [`${RUN}-1`, p1.insertId, unit.id, pj.id],
  );
  ids.kunjungan.push(k1.insertId);
  const { storeFile } = await import('../src/core/files.js');
  const isi = Buffer.from(`%PDF-1.4\n% ${RUN}\n%%EOF\n`);
  const l = await storeFile({ file: { buffer: isi, mimetype: 'application/pdf', size: isi.length, originalname: 'ekg.pdf' }, entitas: 'kunjungan', entitasId: k1.insertId, keterangan: 'EKG' });
  ids.lampiran.push(l.id);
  ids.file.push((await queryOne('SELECT path FROM lampiran WHERE id = ?', [l.id])).path);
  ids.sha1 = crypto.createHash('sha1').update(isi).digest('base64');
  ids.nik = nik;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (ready ??= setup());

after(async () => {
  server?.close();
  if (!dbOk) return;
  const any = (a) => (a.length ? a : [0]);
  try {
    await query('DELETE FROM fhir_akses_log WHERE klien_id IN (?)', [any(ids.klien)]);
    await query('DELETE FROM fhir_api_klien WHERE id IN (?)', [any(ids.klien)]);
    await query('DELETE FROM lampiran WHERE id IN (?)', [any(ids.lampiran)]);
    await query('DELETE FROM kunjungan WHERE id IN (?)', [any(ids.kunjungan)]);
    await query('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [any(ids.pasien)]).catch(() => {});
    await query('DELETE FROM pasien WHERE id IN (?)', [any(ids.pasien)]);
    await query("DELETE FROM audit_log WHERE entitas = 'fhir_api_klien' AND created_at >= ? AND entitas_id IN (?)", [MULAI, any(ids.klien).map(String)]).catch(() => {});
    for (const f of ids.file) await fs.rm(path.resolve(env.UPLOAD_DIR, 'private', f), { force: true });
  } finally {
    const { pool } = await import('../src/db/pool.js');
    await pool.end().catch(() => {});
  }
});

const api = (method, p, body) =>
  fetch(`${base}${p}`, { method, headers: { Cookie: adminCookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
const fhir = (p, t) => fetch(`${base}/fhir/r4${p}`, { headers: { Authorization: `Bearer ${t}` } }).then(async (r) => ({ status: r.status, json: await r.json() }));
async function klienToken(scopes) {
  const k = await api('POST', '/fhir/klien', { nama: `${RUN} ${scopes.length}`, scopes });
  assert.equal(k.status, 201, JSON.stringify(k.json));
  ids.klien.push(k.json.data.id);
  const t = await fetch(`${base}/fhir/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${Buffer.from(`${k.json.data.client_id}:${k.json.data.client_secret}`).toString('base64')}` },
    body: 'grant_type=client_credentials',
  }).then((r) => r.json());
  assert.ok(t.access_token);
  return t.access_token;
}
const enc = encodeURIComponent;

test('PDQm: kriteria minimum 400, tanpa scope demografi 403, nama+tgl lahir / telecom / nama ibu cocok', opts, async () => {
  await siap();
  const biasa = await klienToken(['system/Patient.read']);
  const pdq = await klienToken(['system/Patient.read', 'simrs/pdq-demografi.read', 'simrs/identitas-lengkap.read']);
  const pdqTanpaLengkap = await klienToken(['system/Patient.read', 'simrs/pdq-demografi.read']);
  assert.equal((await fhir(`/Patient?family=${RUN}`, pdq)).status, 400, 'nama saja ditolak');
  assert.equal((await fhir(`/Patient?family=${RUN}&birthdate=1985-03-21`, biasa)).status, 403, 'tanpa scope pdq');
  const r = await fhir(`/Patient?name=${RUN.toLowerCase()}&birthdate=1985-03-21`, pdq);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.total, 1);
  assert.equal((await fhir(`/Patient?given=mawar&family=sari&birthdate=1985-03-21&gender=female`, pdq)).json.total >= 1, true);
  assert.equal((await fhir(`/Patient?name=${RUN}&birthdate=1985-03-21&gender=male`, pdq)).json.total, 0, 'gender tidak cocok');
  assert.equal((await fhir(`/Patient?name:exact=${enc(`MAWAR ${RUN} SARI`)}&birthdate=1985-03-21`, pdq)).json.total, 1, ':exact');
  assert.equal((await fhir(`/Patient?name:exact=MAWAR&birthdate=1985-03-21`, pdq)).json.total, 0, ':exact tidak cocok sebagian');
  assert.equal((await fhir(`/Patient?telecom=${enc('phone|+6281377770001')}`, pdq)).json.total, 1, 'telecom +62 dinormalkan');
  assert.equal((await fhir(`/Patient?telecom=${enc('phone|081377770001')}`, pdqTanpaLengkap)).status, 403, 'telecom butuh identitas lengkap');
  assert.equal((await fhir(`/Patient?mothersMaidenName=siti&birthdate=1985-03-21&name=${RUN}`, pdq)).json.total, 1);
  assert.equal((await fhir('/Patient?birthdate=bukan-tanggal&name=x', pdq)).status, 400);
  assert.equal((await fhir('/Patient?gender=x&identifier=1', pdq)).status, 400);
  assert.equal((await fhir('/Patient?address=Jl', pdq)).status, 400, 'parameter tak didukung ditolak');
  // Log akses tanpa nilai pribadi.
  const log = await queryOne("SELECT parameter FROM fhir_akses_log WHERE klien_id = ? AND aksi = 'SEARCH' ORDER BY id DESC LIMIT 1", [ids.klien.at(-2)]);
  assert.ok(!String(log?.parameter ?? '').includes('MAWAR') && !String(log?.parameter ?? '').includes('0813'), 'nilai pencarian tidak tercatat');
});

test('PIXm $ihe-pix: rujukan silang No. RM ↔ IHS ↔ NIK, kode galat 400/403/404 sesuai ITI-83', opts, async () => {
  await siap();
  const t = await klienToken(['system/Patient.read']);
  const lengkap = await klienToken(['system/Patient.read', 'simrs/identitas-lengkap.read']);
  const p = await queryOne('SELECT no_rm, ihs_number, nik FROM pasien WHERE id = ?', [ids.pasien[0]]);
  const r = await fhir(`/Patient/$ihe-pix?sourceIdentifier=${enc(`urn:simrs:no-rm|${p.no_rm}`)}`, t);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.resourceType, 'Parameters');
  const target = r.json.parameter.filter((x) => x.name === 'targetIdentifier').map((x) => x.valueIdentifier.system);
  assert.ok(target.includes('https://fhir.kemkes.go.id/id/ihs-number'));
  assert.ok(!target.includes('urn:simrs:no-rm'), 'domain sumber tidak diulang');
  assert.ok(!target.includes('https://fhir.kemkes.go.id/id/nik'), 'NIK hanya dengan identitas lengkap');
  assert.equal(r.json.parameter.find((x) => x.name === 'targetId').valueReference.reference, `Patient/${auth.idOpak('Patient', ids.pasien[0])}`);
  const viaIhs = await fhir(`/Patient/$ihe-pix?sourceIdentifier=${enc(`https://fhir.kemkes.go.id/id/ihs-number|${p.ihs_number}`)}&targetSystem=${enc('https://fhir.kemkes.go.id/id/nik')}`, lengkap);
  assert.equal(viaIhs.status, 200);
  assert.deepEqual(viaIhs.json.parameter.filter((x) => x.name === 'targetIdentifier').map((x) => x.valueIdentifier.value), [p.nik]);
  assert.equal((await fhir(`/Patient/$ihe-pix?sourceIdentifier=${enc('urn:asing|1')}`, t)).json.issue[0].code, 'code-invalid');
  assert.equal((await fhir(`/Patient/$ihe-pix?sourceIdentifier=${enc('urn:asing|1')}`, t)).status, 400);
  assert.equal((await fhir(`/Patient/$ihe-pix?sourceIdentifier=${enc('urn:simrs:no-rm|ZZ999999')}`, t)).status, 404);
  assert.equal((await fhir(`/Patient/$ihe-pix?sourceIdentifier=${enc(`urn:simrs:no-rm|${p.no_rm}`)}&targetSystem=urn:asing`, t)).status, 403);
  assert.equal((await fhir(`/Patient/$ihe-pix?sourceIdentifier=${enc(`urn:simrs:no-rm|${p.no_rm}`)}&targetSystem=${enc('https://fhir.kemkes.go.id/id/nik')}`, t)).status, 403, 'target NIK butuh identitas lengkap');
  assert.equal((await fhir('/Patient/$ihe-pix', t)).status, 400);
  const log = await queryOne("SELECT parameter FROM fhir_akses_log WHERE klien_id = ? AND aksi = 'OPERASI' ORDER BY id DESC LIMIT 1", [ids.klien.at(-2)]);
  assert.match(log.parameter, /^\$ihe-pix sourceIdentifier=.*\|\*\*\*/);
});

test('MHD: DocumentReference (patient.identifier, status, date, hash SHA-1) & List folder (ITI-66) + scope', opts, async () => {
  await siap();
  const t = await klienToken(['system/DocumentReference.read', 'system/List.read']);
  const tDoc = await klienToken(['system/DocumentReference.read']);
  const p = await queryOne('SELECT no_rm FROM pasien WHERE id = ?', [ids.pasien[0]]);
  const pid = auth.idOpak('Patient', ids.pasien[0]);
  const d = await fhir(`/DocumentReference?patient.identifier=${enc(`urn:simrs:no-rm|${p.no_rm}`)}&status=current`, t);
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.equal(d.json.total, 1);
  const dr = d.json.entry[0].resource;
  assert.equal(dr.content[0].attachment.hash, ids.sha1, 'hash SHA-1 Base64 sesuai isi berkas');
  assert.equal(dr.securityLabel[0].coding[0].code, 'N');
  assert.equal(dr.meta.profile[0], res.MHD.profilDocRef);
  assert.equal((await fhir(`/DocumentReference?patient=${pid}&status=superseded`, t)).json.total, 0);
  assert.equal((await fhir(`/DocumentReference?patient=${pid}&date=ge2026-01-01`, t)).json.total, 1);
  assert.equal((await fhir(`/DocumentReference?patient=${pid}&date=ge2099-01-01`, t)).json.total, 0);
  assert.equal((await fhir(`/DocumentReference?patient=${pid}&type=${enc('http://loinc.org|18842-5')}`, t)).json.total, 0, 'lampiran tanpa kode jenis');
  assert.equal((await fhir(`/DocumentReference?patient=${pid}&status=salah`, t)).status, 400);
  assert.equal((await fhir(`/DocumentReference?patient=${pid}&patient.identifier=x`, t)).status, 400);
  const baca = await fhir(`/DocumentReference/${dr.id}`, t);
  assert.equal(baca.json.masterIdentifier.value, dr.masterIdentifier.value);
  const l = await fhir(`/List?patient=${pid}&code=folder&status=current`, t);
  assert.equal(l.status, 200, JSON.stringify(l.json));
  assert.equal(l.json.total, 1);
  const folder = l.json.entry[0].resource;
  assert.equal(folder.entry[0].item.reference, `DocumentReference/${dr.id}`);
  assert.equal((await fhir(`/List/${folder.id}`, t)).status, 200);
  assert.equal((await fhir(`/List?patient=${pid}&code=submissionset`, t)).json.total, 0);
  assert.equal((await fhir(`/List?patient=${pid}&code=asing`, t)).status, 400);
  assert.equal((await fhir('/List?code=folder', t)).status, 400, 'wajib patient');
  assert.equal((await fhir(`/List?patient=${pid}`, tDoc)).status, 403, 'butuh system/List.read');
  assert.equal((await fhir(`/List/${auth.idOpak('List', 999_999_999)}`, t)).status, 404);
  const meta = await fetch(`${base}/fhir/r4/metadata`).then((r) => r.json());
  assert.ok(meta.rest[0].resource.some((r) => r.type === 'List'));
  assert.ok(meta.rest[0].resource.find((r) => r.type === 'Patient').operation.some((o) => o.name === 'ihe-pix'));
});
