/**
 * Uji lapisan FHIR R4 internal baca-saja (modules/fhir, backlog P2-19).
 *
 *  1. Fungsi murni: normalisasi & penyempitan scope, wildcard, ID opak (bolak-balik, tamper),
 *     IP/CIDR, hash secret, pembersih FHIR JSON.
 *  2. E2E (createApp().listen(0)) terhadap DATABASE UJI: token client_credentials (Basic & form,
 *     klien salah, grant salah, scope dipersempit/berlebih), API key, 401/403/404, scope per
 *     resource, pasien rahasia tersembunyi, identitas lengkap per scope, pencarian Patient
 *     (No. RM, NIK), Encounter per pasien + tanggal, Composition & DocumentReference + Binary,
 *     rotasi & cabut klien, batas laju 429, jejak akses & audit, izin admin, secret sekali tampil.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/fhir-api.test.js
 *
 * Bagian E2E dilewati bila DB tidak terjangkau, migrasi 615 belum ada, atau DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

process.env.NODE_ENV = 'test';
process.env.FHIR_RATE_LIMIT = '30';
const auth = await import('../src/modules/fhir/fhir.auth.js');
const res = await import('../src/modules/fhir/fhir.resources.js');
const { query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM fhir_api_klien LIMIT 1');
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 615 tidak tersedia' };

// ---- Pemeriksa bentuk FHIR minimal (konsumen) -----------------------------------
const RE_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\+00:00|Z)$/;
function cekFhir(v, jalur = '$', masalah = []) {
  if (v === null) masalah.push(`${jalur}: null`);
  else if (typeof v === 'string') {
    if (v === '') masalah.push(`${jalur}: string kosong`);
    if (/^\d{4}-\d{2}-\d{2}T/.test(v) && !RE_DT.test(v)) masalah.push(`${jalur}: dateTime bukan UTC (${v})`);
  } else if (Array.isArray(v)) {
    if (!v.length) masalah.push(`${jalur}: array kosong`);
    v.forEach((x, i) => cekFhir(x, `${jalur}[${i}]`, masalah));
  } else if (typeof v === 'object') {
    if (!Object.keys(v).length) masalah.push(`${jalur}: objek kosong`);
    for (const [k, x] of Object.entries(v)) cekFhir(x, `${jalur}.${k}`, masalah);
  }
  return masalah;
}
function cekResource(r, tipe) {
  assert.equal(r.resourceType, tipe);
  assert.match(r.id, /^[A-Za-z0-9\-.]{1,64}$/);
  assert.deepEqual(cekFhir(r), [], `${tipe} melanggar aturan FHIR JSON`);
}

// =============================================================================
// FUNGSI MURNI
// =============================================================================
test('Scope: normalisasi SMART v2 (.rs/.r → .read), wildcard, scope tak dikenal', () => {
  assert.equal(auth.normalScope('system/Patient.rs'), 'system/Patient.read');
  assert.equal(auth.normalScope('system/Encounter.read'), 'system/Encounter.read');
  assert.equal(auth.normalScope('system/Observation.read'), null);
  assert.equal(auth.normalScope('user/Patient.read'), null);
  assert.equal(auth.normalScope('system/Patient.write'), null);
  assert.ok(auth.punyaScope(['system/*.read'], 'system/Composition.read'));
  assert.ok(!auth.punyaScope(['system/*.read'], 'simrs/pasien-rahasia.read'), 'wildcard tidak mencakup scope khusus SIMRS');
  assert.ok(!auth.punyaScope(['system/Patient.read'], 'system/Encounter.read'));
});

test('Scope token: dipersempit dari izin klien; permintaan berlebih/tak dikenal ditolak', () => {
  const izin = ['system/Patient.read', 'system/Encounter.read'];
  assert.deepEqual(auth.sempitkanScope(izin, '').scopes, izin);
  assert.deepEqual(auth.sempitkanScope(izin, 'system/Patient.rs').scopes, ['system/Patient.read']);
  assert.match(auth.sempitkanScope(izin, 'system/Composition.read').error, /melebihi/);
  assert.match(auth.sempitkanScope(izin, 'system/Patient.write').error, /tidak dikenal/);
  assert.deepEqual(auth.sempitkanScope(['system/*.read'], 'system/Encounter.read').scopes, ['system/Encounter.read']);
});

test('ID opak: bolak-balik, tipe dicek, nilai diubah ditolak, tidak berurutan', () => {
  const a = auth.idOpak('Patient', 42);
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.equal(auth.idInternal('Patient', a), 42);
  assert.equal(auth.idInternal('Encounter', a), null, 'ID Patient tidak boleh dibaca sebagai Encounter');
  assert.deepEqual(auth.idInternal(['DocumentReference', 'DocTte'], auth.idOpak('DocTte', 7)), { tipe: 'DocTte', id: 7 });
  const ubah = (a[0] === '0' ? '1' : '0') + a.slice(1);
  assert.equal(auth.idInternal('Patient', ubah), null);
  assert.equal(auth.idInternal('Patient', 'abc'), null);
  assert.notEqual(auth.idOpak('Patient', 43).slice(0, 8), a.slice(0, 8));
});

test('IP allowlist: IP persis, CIDR IPv4, IPv4-mapped IPv6, kosong = semua', () => {
  assert.ok(auth.ipDiizinkan('10.1.2.3', []));
  assert.ok(auth.ipDiizinkan('10.1.2.3', ['10.1.0.0/16']));
  assert.ok(auth.ipDiizinkan('::ffff:10.1.2.3', ['10.1.2.3']));
  assert.ok(!auth.ipDiizinkan('10.2.0.1', ['10.1.0.0/16', '192.168.1.1']));
  assert.ok(auth.ipValid('10.0.0.0/8') && auth.ipValid('::1') && !auth.ipValid('10.0.0.0/40') && !auth.ipValid('host.lokal'));
});

test('Secret: hash HMAC 64 heksa, cocok konstan-waktu, salah ditolak', () => {
  const s = auth.buatSecret();
  assert.ok(s.length >= 43);
  const h = auth.hashSecret(s);
  assert.match(h, /^[0-9a-f]{64}$/);
  assert.ok(auth.cocokSecret(s, h));
  assert.ok(!auth.cocokSecret(`${s}x`, h));
  assert.ok(!auth.cocokSecret(undefined, h));
  assert.match(auth.buatClientId(), auth.CLIENT_ID_RE);
});

test('Patient: NIK/telepon/alamat hanya dengan identitas lengkap; tanpa null/kosong', () => {
  const p = { id: 5, no_rm: '000123', nik: '3171012345670001', no_bpjs: '0001234567890', ihs_number: 'P100', nama: 'Siti Aminah', jenis_kelamin: 'P', tanggal_lahir: '1990-04-02', is_meninggal: 0, no_hp: '0812', email: null, alamat: 'Jl. Melati 1', kode_pos: null, updated_at: '2026-11-06 08:00:00' };
  const ringkas = res.patientResource(p);
  cekResource(ringkas, 'Patient');
  assert.ok(!JSON.stringify(ringkas).includes('3171012345670001'));
  assert.equal(ringkas.telecom, undefined);
  assert.equal(ringkas.gender, 'female');
  assert.equal(ringkas.meta.lastUpdated, '2026-11-06T01:00:00+00:00');
  const lengkap = res.patientResource(p, { lengkap: true });
  assert.ok(lengkap.identifier.some((i) => i.system === 'https://fhir.kemkes.go.id/id/nik' && i.value === p.nik));
  assert.equal(lengkap.address[0].text, 'Jl. Melati 1');
  cekResource(lengkap, 'Patient');
});

// =============================================================================
// E2E
// =============================================================================
const RUN = `UJF${Date.now().toString(36).slice(-6).toUpperCase()}`;
const ids = { pasien: [], kunjungan: [], asesmen: [], lampiran: [], tte: [], klien: [], pengguna: [], file: [] };
let server;
let base;
let adminCookie;
let userCookie;
let ready = null;
const MULAI = new Date(Date.now() - 2000);

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  adminCookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  const peran = await queryOne("SELECT id FROM peran WHERE kode = 'PENDAFTARAN'");
  const u = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [RUN.toLowerCase(), 'Uji FHIR', await bcrypt.hash('x', 4), peran.id]);
  ids.pengguna.push(u.insertId);
  const uRow = await queryOne('SELECT token_versi FROM pengguna WHERE id = ?', [u.insertId]);
  userCookie = `simrs_at=${jwt.sign({ sub: String(u.insertId), ver: uRow.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;

  const unit = await queryOne("SELECT id FROM unit WHERE aktif = 1 AND deleted_at IS NULL AND jenis = 'POLI' ORDER BY id LIMIT 1");
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  const nik = `3171${String(Date.now()).slice(-12)}`;
  const p1 = await query("INSERT INTO pasien (no_rm, nik, nama, jenis_kelamin, tanggal_lahir, no_hp, alamat) VALUES (?, ?, 'Dewi Lestari Uji', 'P', '1988-02-14', '081200001111', 'Jl. Kenanga 5')", [RUN.slice(-10), nik]);
  const p2 = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, is_rahasia) VALUES (?, 'Pejabat Rahasia Uji', 'L', '1970-01-01', 1)", [`R${RUN.slice(-9)}`]);
  ids.pasien.push(p1.insertId, p2.insertId);
  const k1 = await query(
    `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar, waktu_selesai, cara_pulang, keluhan_utama)
     VALUES (?, ?, 'RJ', ?, ?, 'SELESAI', '2026-10-01 08:00:00', '2026-10-01 09:30:00', 'ATAS_PERSETUJUAN', 'Demam 3 hari')`,
    [`${RUN}-1`, p1.insertId, unit.id, pj.id],
  );
  const k2 = await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', '2026-11-02 10:00:00')", [`${RUN}-2`, p1.insertId, unit.id, pj.id]);
  const k3 = await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', '2026-11-02 11:00:00')", [`${RUN}-3`, p2.insertId, unit.id, pj.id]);
  ids.kunjungan.push(k1.insertId, k2.insertId, k3.insertId);
  const ft = await queryOne("SELECT id, versi FROM form_template WHERE kode = 'RESUME_MEDIS' ORDER BY id LIMIT 1");
  if (ft) {
    const a = await query('INSERT INTO asesmen (kunjungan_id, template_id, template_versi, waktu, data) VALUES (?, ?, ?, ?, ?)', [
      k1.insertId, ft.id, ft.versi ?? 1, '2026-10-01 09:20:00', JSON.stringify({ indikasi_rawat: 'Demam <script>alert(1)</script>', kondisi_pulang: 'Membaik' }),
    ]);
    ids.asesmen.push(a.insertId);
  }
  const { storeFile } = await import('../src/core/files.js');
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
  const l = await storeFile({ file: { buffer: pdf, mimetype: 'application/pdf', size: pdf.length, originalname: 'hasil-uji.pdf' }, entitas: 'kunjungan', entitasId: k1.insertId, keterangan: 'Hasil EKG' });
  ids.lampiran.push(l.id);
  ids.file.push((await queryOne('SELECT path FROM lampiran WHERE id = ?', [l.id])).path);
  const t = await query(
    `INSERT INTO tte_dokumen (jenis, judul, pasien_id, kunjungan_id, lampiran_asli_id, lampiran_ttd_id, hash_asli, status, ditandatangani_at)
     VALUES ('RESUME_MEDIS', 'Resume Medis Uji', ?, ?, ?, ?, ?, 'DITANDATANGANI', '2026-10-01 10:00:00')`,
    [p1.insertId, k1.insertId, l.id, l.id, 'a'.repeat(64)],
  );
  ids.tte.push(t.insertId);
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
    await query('DELETE FROM fhir_akses_log WHERE klien_id IN (?) OR (klien_id IS NULL AND created_at >= ?)', [any(ids.klien), MULAI]);
    await query('DELETE FROM fhir_api_klien WHERE id IN (?)', [any(ids.klien)]);
    await query('DELETE FROM tte_dokumen WHERE id IN (?)', [any(ids.tte)]);
    await query('DELETE FROM lampiran WHERE id IN (?)', [any(ids.lampiran)]);
    await query('DELETE FROM asesmen WHERE id IN (?)', [any(ids.asesmen)]);
    await query('DELETE FROM kunjungan WHERE id IN (?)', [any(ids.kunjungan)]);
    await query('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [any(ids.pasien)]).catch(() => {});
    await query('DELETE FROM pasien WHERE id IN (?)', [any(ids.pasien)]);
    await query('DELETE FROM pengguna WHERE id IN (?)', [any(ids.pengguna)]).catch(() => {});
    for (const f of ids.file) await fs.rm(path.resolve(env.UPLOAD_DIR, 'private', f), { force: true });
  } finally {
    const { pool } = await import('../src/db/pool.js');
    await pool.end().catch(() => {});
  }
});

const api = (method, p, { cookie = adminCookie, body } = {}) =>
  fetch(`${base}${p}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
const fhir = (p, headers = {}) => fetch(`${base}/fhir/r4${p}`, { headers }).then(async (r) => ({ status: r.status, headers: r.headers, json: r.headers.get('content-type')?.includes('json') ? await r.json() : null, buf: null }));
const tokenReq = (form, headers = {}) =>
  fetch(`${base}/fhir/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(form).toString() }).then(async (r) => ({ status: r.status, headers: r.headers, json: await r.json() }));
const basic = (id, secret) => `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64')}`;

async function buatKlien(body) {
  const r = await api('POST', '/fhir/klien', { body: { ...body, nama: `${RUN} ${body.nama ?? 'klien'}` } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.klien.push(r.json.data.id);
  return r.json.data;
}
async function token(k, scope) {
  const r = await tokenReq({ grant_type: 'client_credentials', ...(scope ? { scope } : {}) }, { Authorization: basic(k.client_id, k.client_secret) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return r.json.access_token;
}
const bearer = (t) => ({ Authorization: `Bearer ${t}` });

const ctx = {};

test('Admin: buat klien → secret sekali tampil; daftar tanpa secret/hash; pengguna tanpa izin ditolak', opts, async () => {
  await siap();
  const k = await buatKlien({ nama: 'lengkap', scopes: ['system/*.read', 'simrs/identitas-lengkap.read'] });
  assert.match(k.client_id, /^fhc_[0-9a-f]{24}$/);
  assert.ok(k.client_secret?.length >= 43);
  ctx.full = k;
  ctx.terbatas = await buatKlien({ nama: 'patient-saja', scopes: ['system/Patient.rs'] });
  assert.deepEqual(ctx.terbatas.scopes, ['system/Patient.read'], 'scope SMART v2 .rs dinormalisasi');
  const daftar = await api('GET', `/fhir/klien?q=${RUN}`);
  assert.equal(daftar.status, 200);
  assert.ok(daftar.json.data.some((x) => x.id === ctx.terbatas.id), 'klien baru muncul di pencarian daftar');
  const teks = JSON.stringify(daftar.json);
  assert.ok(!teks.includes(k.client_secret) && !teks.includes('secret_hash'), 'secret/hash tidak boleh keluar di daftar');
  assert.equal((await api('GET', '/fhir/klien', { cookie: userCookie })).status, 403);
  assert.equal((await api('POST', '/fhir/klien', { cookie: userCookie, body: { nama: 'x', scopes: ['system/Patient.read'] } })).status, 403);
  const salah = await api('POST', '/fhir/klien', { body: { nama: 'x', scopes: ['system/Patient.write'] } });
  assert.equal(salah.status, 422);
  const ipSalah = await api('POST', '/fhir/klien', { body: { nama: 'x', scopes: ['system/Patient.read'], ip_izin: ['bukan-ip'] } });
  assert.equal(ipSalah.status, 422);
  const row = await queryOne('SELECT secret_hash FROM fhir_api_klien WHERE id = ?', [k.id]);
  assert.notEqual(row.secret_hash, k.client_secret);
  assert.equal(row.secret_hash, auth.hashSecret(k.client_secret));
});

test('Token: Basic & form OK, klien/secret salah 401, grant salah 400, scope dipersempit & berlebih', opts, async () => {
  await siap();
  const k = ctx.full;
  const ok1 = await tokenReq({ grant_type: 'client_credentials', scope: 'system/Patient.read' }, { Authorization: basic(k.client_id, k.client_secret) });
  assert.equal(ok1.status, 200);
  assert.equal(ok1.json.token_type, 'Bearer');
  assert.equal(ok1.json.expires_in, 900);
  assert.equal(ok1.json.scope, 'system/Patient.read');
  assert.equal(ok1.headers.get('cache-control'), 'no-store');
  const ok2 = await tokenReq({ grant_type: 'client_credentials', client_id: k.client_id, client_secret: k.client_secret });
  assert.equal(ok2.status, 200);
  assert.match(ok2.json.scope, /system\/\*\.read/);
  const salah = await tokenReq({ grant_type: 'client_credentials' }, { Authorization: basic(k.client_id, 'salah') });
  assert.equal(salah.status, 401);
  assert.equal(salah.json.error, 'invalid_client');
  assert.ok(salah.headers.get('www-authenticate'));
  assert.equal((await tokenReq({ grant_type: 'password' }, { Authorization: basic(k.client_id, k.client_secret) })).json.error, 'unsupported_grant_type');
  const lebih = await tokenReq({ grant_type: 'client_credentials', scope: 'system/Encounter.read' }, { Authorization: basic(ctx.terbatas.client_id, ctx.terbatas.client_secret) });
  assert.equal(lebih.status, 400);
  assert.equal(lebih.json.error, 'invalid_scope');
  const jsonBody = await fetch(`${base}/fhir/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(jsonBody.status, 400);
  ctx.tokenFull = ok2.json.access_token;
  const audit = await queryOne("SELECT data FROM audit_log WHERE aksi = 'TOKEN' AND entitas = 'fhir_api_klien' AND entitas_id = ? ORDER BY id DESC LIMIT 1", [String(k.id)]);
  assert.ok(audit, 'penerbitan token tercatat di audit_log');
  assert.ok(!JSON.stringify(audit.data).includes(ok2.json.access_token), 'token tidak boleh tercatat');
});

test('Metadata publik; tanpa otentikasi 401 + WWW-Authenticate; token palsu 401', opts, async () => {
  await siap();
  const m = await fhir('/metadata');
  assert.equal(m.status, 200);
  assert.equal(m.json.resourceType, 'CapabilityStatement');
  assert.equal(m.json.fhirVersion, '4.0.1');
  assert.match(m.headers.get('content-type'), /application\/fhir\+json/);
  const t = await fhir(`/Patient/${auth.idOpak('Patient', ids.pasien[0])}`);
  assert.equal(t.status, 401);
  assert.match(t.headers.get('www-authenticate'), /^Bearer/);
  assert.equal(t.json.resourceType, 'OperationOutcome');
  const palsu = jwt.sign({ scope: 'system/*.read', cid: ctx.full.id }, env.JWT_ACCESS_SECRET, { subject: ctx.full.client_id, audience: 'simrs-fhir-r4', issuer: 'simrs-v2' });
  assert.equal((await fhir('/Patient?identifier=x', bearer(palsu))).status, 401, 'token bertanda kunci JWT sesi ditolak');
});

test('Patient: baca, cari No. RM & NIK, identitas lengkap per scope, rahasia tersembunyi, 404', opts, async () => {
  await siap();
  const pid = auth.idOpak('Patient', ids.pasien[0]);
  const r = await fhir(`/Patient/${pid}`, bearer(ctx.tokenFull));
  assert.equal(r.status, 200);
  cekResource(r.json, 'Patient');
  assert.ok(r.json.identifier.some((i) => i.system === 'https://fhir.kemkes.go.id/id/nik'), 'scope identitas-lengkap → NIK tampil');
  const noRm = RUN.slice(-10);
  const cari = await fhir(`/Patient?identifier=${encodeURIComponent(`urn:simrs:no-rm|${noRm}`)}`, bearer(ctx.tokenFull));
  assert.equal(cari.status, 200);
  assert.equal(cari.json.type, 'searchset');
  assert.equal(cari.json.total, 1);
  assert.equal(cari.json.entry[0].resource.id, pid);
  const nik = (await queryOne('SELECT nik FROM pasien WHERE id = ?', [ids.pasien[0]])).nik;
  // API key (klien terbatas: tanpa identitas lengkap) → cari dengan NIK boleh, NIK tidak ikut keluar.
  const key = { 'X-API-Key': `${ctx.terbatas.client_id}.${ctx.terbatas.client_secret}` };
  const viaKey = await fhir(`/Patient?identifier=${encodeURIComponent(`https://fhir.kemkes.go.id/id/nik|${nik}`)}`, key);
  assert.equal(viaKey.status, 200);
  assert.equal(viaKey.json.total, 1);
  assert.ok(!JSON.stringify(viaKey.json.entry).includes(nik), 'NIK tidak ikut di resource tanpa scope identitas lengkap');
  assert.equal((await fhir('/Patient?identifier=x', { 'X-API-Key': `${ctx.terbatas.client_id}.salah` })).status, 401);
  // Pasien rahasia: tidak terlihat tanpa scope khusus.
  const rahasia = auth.idOpak('Patient', ids.pasien[1]);
  assert.equal((await fhir(`/Patient/${rahasia}`, bearer(ctx.tokenFull))).status, 404);
  const cariR = await fhir(`/Patient?identifier=${encodeURIComponent(`urn:simrs:no-rm|R${RUN.slice(-9)}`)}`, bearer(ctx.tokenFull));
  assert.equal(cariR.json.total, 0);
  assert.equal((await fhir(`/Patient/${auth.idOpak('Encounter', ids.kunjungan[0])}`, bearer(ctx.tokenFull))).status, 404);
  assert.equal((await fhir('/Patient', bearer(ctx.tokenFull))).status, 400, 'pencarian tanpa parameter ditolak');
  assert.equal((await fhir('/Patient?name=dewi', bearer(ctx.tokenFull))).status, 400, 'parameter tak dikenal ditolak');
  const log = await queryOne("SELECT pasien_ids, parameter FROM fhir_akses_log WHERE klien_id = ? AND aksi = 'SEARCH' AND resource = 'Patient' ORDER BY id DESC LIMIT 1", [ctx.terbatas.id]);
  assert.ok(JSON.stringify(log.pasien_ids).includes(String(ids.pasien[0])), 'jejak akses mencatat pasien yang datanya keluar');
  assert.ok(!String(log.parameter).includes(nik), 'NIK tidak tercatat di log parameter');
});

test('Scope per resource: klien Patient saja → Encounter 403 insufficient_scope', opts, async () => {
  await siap();
  const t = await token(ctx.terbatas);
  const r = await fhir(`/Encounter?patient=${auth.idOpak('Patient', ids.pasien[0])}`, bearer(t));
  assert.equal(r.status, 403);
  assert.match(r.headers.get('www-authenticate'), /insufficient_scope/);
  // Token dengan scope dipersempit juga dibatasi walau klien punya wildcard.
  const sempit = await token(ctx.full, 'system/Patient.read');
  assert.equal((await fhir(`/Encounter?patient=${auth.idOpak('Patient', ids.pasien[0])}`, bearer(sempit))).status, 403);
});

test('Encounter: cari per pasien + tanggal, paging, baca; Composition & DocumentReference + Binary', opts, async () => {
  await siap();
  const pid = auth.idOpak('Patient', ids.pasien[0]);
  const semua = await fhir(`/Encounter?patient=Patient/${pid}&_count=1`, bearer(ctx.tokenFull));
  assert.equal(semua.status, 200);
  assert.equal(semua.json.total, 2);
  assert.equal(semua.json.entry.length, 1);
  assert.ok(semua.json.link.some((l) => l.relation === 'next' && /_offset=1/.test(l.url)));
  const okt = await fhir(`/Encounter?patient=${pid}&date=ge2026-10-01&date=le2026-10-31`, bearer(ctx.tokenFull));
  assert.equal(okt.json.total, 1);
  const enc = okt.json.entry[0].resource;
  cekResource(enc, 'Encounter');
  assert.equal(enc.status, 'finished');
  assert.equal(enc.subject.reference, `Patient/${pid}`);
  assert.equal(enc.period.start, '2026-10-01T01:00:00+00:00');
  assert.equal(enc.hospitalization.dischargeDisposition.coding[0].code, 'home');
  const baca = await fhir(`/Encounter/${enc.id}`, bearer(ctx.tokenFull));
  assert.equal(baca.status, 200);
  assert.equal((await fhir(`/Encounter/${auth.idOpak('Encounter', ids.kunjungan[2])}`, bearer(ctx.tokenFull))).status, 404, 'kunjungan pasien rahasia tersembunyi');
  assert.equal((await fhir(`/Encounter?patient=${pid}&date=kemarin`, bearer(ctx.tokenFull))).status, 400);

  if (ids.asesmen.length) {
    const c = await fhir(`/Composition?encounter=Encounter/${enc.id}`, bearer(ctx.tokenFull));
    assert.equal(c.json.total, 1);
    const comp = c.json.entry[0].resource;
    cekResource(comp, 'Composition');
    assert.equal(comp.type.coding[0].code, '88645-7');
    assert.ok(comp.section.some((s) => s.text.div.includes('&lt;script&gt;')), 'narasi di-escape');
    assert.equal((await fhir(`/Composition/${comp.id}`, bearer(ctx.tokenFull))).status, 200);
  }

  const d = await fhir(`/DocumentReference?patient=${pid}`, bearer(ctx.tokenFull));
  assert.equal(d.status, 200);
  assert.equal(d.json.total, 2, 'dokumen TTE + lampiran kunjungan');
  for (const e of d.json.entry) cekResource(e.resource, 'DocumentReference');
  const tte = d.json.entry.find((e) => e.resource.docStatus === 'final').resource;
  assert.equal(tte.type.coding[0].code, '18842-5');
  assert.equal(tte.context.encounter[0].reference, `Encounter/${enc.id}`);
  const url = tte.content[0].attachment.url;
  assert.match(url, /\/Binary\/[0-9a-f]{32}$/);
  const bin = await fetch(url.replace(/^https?:\/\/[^/]+\/api\/v1/, base), { headers: bearer(ctx.tokenFull) });
  assert.equal(bin.status, 200);
  assert.equal(bin.headers.get('content-type'), 'application/pdf');
  assert.match(await bin.text(), /^%PDF/);
  assert.equal((await fetch(url.replace(/^https?:\/\/[^/]+\/api\/v1/, base))).status, 401);
  assert.equal((await fhir(`/DocumentReference/${tte.id}`, bearer(ctx.tokenFull))).status, 200);
  assert.equal((await fhir('/DocumentReference', bearer(ctx.tokenFull))).status, 400);
  assert.equal((await fhir('/Observation', bearer(ctx.tokenFull))).status, 404);
  const binLog = await queryOne("SELECT COUNT(*) AS n FROM fhir_akses_log WHERE klien_id = ? AND aksi = 'BINARY'", [ctx.full.id]);
  assert.equal(Number(binLog.n), 1);
});

test('Rotasi secret menggugurkan token lama; cabut menonaktifkan klien', opts, async () => {
  await siap();
  const k = await buatKlien({ nama: 'rotasi', scopes: ['system/Patient.read'] });
  const t = await token(k);
  const pid = auth.idOpak('Patient', ids.pasien[0]);
  assert.equal((await fhir(`/Patient/${pid}`, bearer(t))).status, 200);
  await new Promise((r) => setTimeout(r, 1100)); // token_berlaku_sejak beresolusi detik
  const rot = await api('POST', `/fhir/klien/${k.id}/rotasi`);
  assert.equal(rot.status, 200);
  assert.ok(rot.json.data.client_secret && rot.json.data.client_secret !== k.client_secret);
  assert.equal((await fhir(`/Patient/${pid}`, bearer(t))).status, 401, 'token sebelum rotasi ditolak');
  assert.equal((await tokenReq({ grant_type: 'client_credentials' }, { Authorization: basic(k.client_id, k.client_secret) })).status, 401, 'secret lama ditolak');
  const t2 = await token({ ...k, client_secret: rot.json.data.client_secret });
  assert.equal((await fhir(`/Patient/${pid}`, bearer(t2))).status, 200);
  assert.equal((await api('POST', `/fhir/klien/${k.id}/cabut`, { body: { alasan: '' } })).status, 422);
  assert.equal((await api('POST', `/fhir/klien/${k.id}/cabut`, { body: { alasan: 'Kontrak vendor berakhir' } })).status, 200);
  assert.equal((await fhir(`/Patient/${pid}`, bearer(t2))).status, 401, 'klien dicabut');
  assert.equal((await api('PATCH', `/fhir/klien/${k.id}`, { body: { nama: 'x' } })).status, 409);
  // Ubah IP allowlist klien lain → IP uji (127.0.0.1) tidak diizinkan.
  const k2 = await buatKlien({ nama: 'ip', scopes: ['system/Patient.read'], ip_izin: ['10.99.0.0/16'] });
  assert.equal((await tokenReq({ grant_type: 'client_credentials' }, { Authorization: basic(k2.client_id, k2.client_secret) })).status, 401);
  const ubah = await api('PATCH', `/fhir/klien/${k2.id}`, { body: { ip_izin: [] } });
  assert.equal(ubah.status, 200);
  assert.equal((await tokenReq({ grant_type: 'client_credentials' }, { Authorization: basic(k2.client_id, k2.client_secret) })).status, 200);
});

test('Batas laju per klien → 429 OperationOutcome; log akses admin', opts, async () => {
  await siap();
  const k = await buatKlien({ nama: 'laju', scopes: ['system/Patient.read'] });
  const key = { 'X-API-Key': `${k.client_id}.${k.client_secret}` };
  let kena = null;
  for (let i = 0; i < 32 && !kena; i++) {
    const r = await fhir(`/Patient/${auth.idOpak('Patient', 999_999_999)}`, key);
    if (r.status === 429) kena = r;
  }
  assert.ok(kena, 'batas laju tidak aktif');
  assert.equal(kena.json.resourceType, 'OperationOutcome');
  assert.equal(kena.json.issue[0].code, 'throttled');
  const log = await api('GET', `/fhir/akses-log?klien_id=${k.id}&aksi=DITOLAK`);
  assert.equal(log.status, 200);
  assert.ok(log.json.data.some((r) => r.status_http === 429));
  assert.equal((await api('GET', '/fhir/akses-log', { cookie: userCookie })).status, 403);
});
