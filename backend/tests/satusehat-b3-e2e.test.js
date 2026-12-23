/**
 * Uji ALUR paket B3 terhadap DATABASE UJI + server FHIR SATUSEHAT tiruan (di dalam proses):
 *   N1-10 Rujukan: nonaktif → 503; RJ pra-permintaan → kriteria → kandidat → Bundle referral-request →
 *         Nomor Rujukan Nasional; RI Task tugas → persetujuan → ServiceRequest; rujuk balik; rujukan
 *         masuk (Task) tolak/tunda/terima → daftar kunjungan → Encounter.basedOn; cari nomor; validasi/izin.
 *   N2-15 Kefarmasian: prasyarat BB/TB → DocumentReference → Nomor Resep Nasional.
 *   N2-16a TTE: consent → Composition+Consent+Provenance+Task → signed; resume (target terkirim).
 *   N2-16b Klaim: Coverage → Account → PATCH Encounter.account → ChargeItem (KPTL/KFA) → Invoice;
 *         item dihapus → entered-in-error; eligibilitas (SEP ganda ditolak 409; SEP balikan dicatat);
 *         ClaimResponse; MSI & mapping KPTL.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/satusehat-b3-e2e.test.js
 * Dilewati bila DB tidak terjangkau / DB_PORT=3306 / migrasi 690–694 belum dijalankan.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM rujukan_satusehat_masuk LIMIT 1');
    await queryOne('SELECT 1 FROM satusehat_resep_dokumen LIMIT 1');
    await queryOne('SELECT 1 FROM satusehat_tte LIMIT 1');
    await queryOne('SELECT kptl_kode FROM layanan LIMIT 1');
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 690–694 tidak tersedia' };

const RUN = `B3${Date.now().toString(36).slice(-6).toUpperCase()}`;
const ORG = '10000004';
const ORG_BPJS = '100099999';
const ids = { pasien: [], kunjungan: [], peran: [], pengguna: [], nakes: [], rujukan: [], resep: [], consent: [], tte: [], lampiran: [], layanan: [], barang: [], lokasi: [], faskes: [] };
const cookies = {};
const mock = { store: new Map(), seq: 0, req: [], patch: [], bundle: [] };
let server;
let base;
let fhirSrv;
let fhirUrl;
let cfgLama = {};
let siapP = null;

const token = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi ?? 0, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
const api = (siapa, method, p, body) =>
  fetch(`${base}${p}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

// ---- Server FHIR SATUSEHAT tiruan ---------------------------------------------------------------
const KEMKES = 'http://terminology.kemkes.go.id';
const kodeTask = (t) => t?.code?.coding?.[0]?.code;
const id = (type) => `${type.toLowerCase()}-${RUN}-${++mock.seq}`;
const bundle = (list) => ({ resourceType: 'Bundle', type: 'searchset', total: list.length, entry: list.map((resource) => ({ resource })) });
const kriteriaTask = (praId) => ({
  resourceType: 'Task', id: `kriteria-${RUN}`, status: 'completed', basedOn: [{ reference: `Task/${praId}` }], lastModified: '2026-11-17T03:00:00+00:00',
  contained: [
    { resourceType: 'Questionnaire', id: 'qk', url: 'https://fhir.kemkes.go.id/Questionnaire/kriteria', item: [{ linkId: '1', text: 'Sudah stabil?', type: 'boolean', required: true }] },
    { resourceType: 'Questionnaire', id: 'qa', item: [{ linkId: 'w', text: 'Wilayah', type: 'choice', required: true, answerOption: [{ valueCoding: { system: 'http://x', code: '3471', display: 'Yogyakarta' } }] }] },
  ],
  output: [
    { type: { coding: [{ system: KEMKES, code: 'referral-criteria' }] }, valueReference: { reference: '#qk' } },
    { type: { coding: [{ system: KEMKES, code: 'area' }] }, valueReference: { reference: '#qa' } },
  ],
});
const rekomendasiTask = (cariId) => ({
  resourceType: 'Task', id: `rek-${cariId}`, status: 'completed', basedOn: [{ reference: `Task/${cariId}` }], lastModified: '2026-11-17T03:01:00+00:00',
  output: ['ORG-A', 'ORG-B'].map((o, i) => ({
    type: { coding: [{ system: KEMKES, code: 'candidate-referral-facility' }] },
    valueReference: { reference: `Organization/${o}-${RUN}`, display: `RS Tujuan ${o}` },
    extension: [{ url: 'providerAttribute', extension: [{ url: 'distance', valueQuantity: { value: 3 + i, code: 'km', unit: 'km' } }, { url: 'strata', valueCode: 'utama' }, { url: 'bpjs-code', valueCode: `0401R00${i}` }] }],
  })),
});

function handlerTiruan(req, res) {
  const u = new URL(req.url, 'http://x');
  let raw = '';
  req.on('data', (d) => (raw += d));
  req.on('end', () => {
    const json = (st, o) => {
      res.writeHead(st, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    let body = null;
    try {
      body = raw && /json/.test(req.headers['content-type'] ?? '') ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }
    const p = u.pathname;
    mock.req.push({ method: req.method, path: p, query: Object.fromEntries(u.searchParams), body });
    if (p === '/oauth2/v1/accesstoken') return json(200, { access_token: 'tok', expires_in: 3599 });
    if (p === '/masterdata/v1/mastersaranaindex/mastersarana') {
      return json(200, { status_code: 200, message: 'Success', page: 1, total_page: 1, data: [{ kode_satusehat: `MSI-${RUN}`, kode_sarana: '1230458', nama: 'Puskesmas Uji B3', telp: '0274_', alamat: 'Jl. Uji', provinsi: { nama: 'DIY' }, kabkota: { nama: 'Kota Yogyakarta' }, jenis_sarana: { kode: '102', nama: 'Puskesmas' }, subjenis: { nama: 'Puskesmas Rawat Inap' }, kelas_sarana: { nama: null } }, { kode_satusehat: null, nama: 'tanpa kode' }] });
    }
    const f = p.replace(/^\/fhir-r4\/v1/, '');
    if (f === '' && req.method === 'POST') {
      mock.bundle.push(body);
      const entry = body.entry.map((e) => {
        const type = e.request.url.split('/')[0];
        const rid = e.request.method === 'PUT' ? e.request.url.split('/')[1] : id(type);
        mock.store.set(`${type}/${rid}`, { ...e.resource, id: rid });
        return { response: { status: e.request.method === 'PUT' ? '200 OK' : '201 Created', location: `${type}/${rid}/_history/1` } };
      });
      return json(200, { resourceType: 'Bundle', type: 'transaction-response', entry });
    }
    const m = f.match(/^\/([A-Za-z]+)(?:\/([^/]+))?$/);
    if (!m) return json(404, { resourceType: 'OperationOutcome', issue: [{ diagnostics: `tiruan: ${req.method} ${p}` }] });
    const [, type, rid] = m;
    if (req.method === 'POST' && !rid) {
      let nid = id(type);
      if (type === 'Task' && kodeTask(body) === 'referral-pre-request') nid = `pra-${RUN}`;
      if (type === 'Task' && kodeTask(body) === 'request-referral-candidate') nid = `cari-${RUN}-${mock.seq}`;
      mock.store.set(`${type}/${nid}`, { ...body, id: nid });
      return json(201, { ...body, id: nid });
    }
    if (req.method === 'PUT' && rid) {
      mock.store.set(`${type}/${rid}`, { ...body, id: rid });
      return json(200, { ...body, id: rid });
    }
    if (req.method === 'PATCH' && rid) {
      mock.patch.push({ type, id: rid, ops: body });
      const cur = mock.store.get(`${type}/${rid}`) ?? { resourceType: type, id: rid };
      for (const op of body) if (op.op === 'replace') cur[op.path.slice(1)] = op.value;
      mock.store.set(`${type}/${rid}`, cur);
      return json(200, cur);
    }
    if (req.method === 'GET' && rid) {
      const cur = mock.store.get(`${type}/${rid}`);
      if (type === 'Task' && cur && kodeTask(cur) === 'referral-approval-request') {
        const terima = String(cur.owner?.reference ?? '').includes('ORG-A');
        return json(200, { ...cur, status: terima ? 'accepted' : 'rejected', output: [{ type: { coding: [{ system: KEMKES, code: 'response-referral-task' }] }, valueCoding: { system: 'http://hl7.org/fhir/task-status', code: terima ? 'accepted' : 'rejected' } }], note: terima ? undefined : [{ text: 'ICU penuh' }] });
      }
      if (type === 'Task' && cur && kodeTask(cur) === 'electronic-sign-doc') {
        return json(200, { ...cur, status: 'completed', output: [{ type: { coding: [{ system: KEMKES, code: 'signed' }] }, valueReference: { reference: cur.input[0].valueReference.reference } }] });
      }
      if (type === 'ServiceRequest' && cur) {
        const rb = (cur.category ?? []).some((c) => c.coding?.[0]?.code === 'SR000007');
        return json(200, { ...cur, identifier: [...(cur.identifier ?? []), { system: rb ? 'http://sys-ids.kemkes.go.id/srb-number' : 'http://sys-ids.kemkes.go.id/referral-number-satusehat', value: `${rb ? 'SRB' : 'RJN'}-${rid}` }] });
      }
      if (type === 'DocumentReference' && cur) return json(200, { ...cur, identifier: [...cur.identifier, { system: 'http://sys-ids.kemkes.go.id/prescription-national', value: `NRN-${rid}` }] });
      if (type === 'Encounter') return json(200, cur ?? { resourceType: 'Encounter', id: rid, status: 'in-progress' });
      if (type === 'CarePlan') return json(200, cur ?? { resourceType: 'CarePlan', id: rid, title: 'Rencana rujukan masuk', category: [{ coding: [{ code: '736353004' }] }] });
      if (type === 'Organization') return json(200, { resourceType: 'Organization', id: rid, name: 'RS Uji' });
      return cur ? json(200, cur) : json(404, { resourceType: 'OperationOutcome', issue: [{ diagnostics: 'tidak ada' }] });
    }
    if (req.method === 'GET') {
      const q = Object.fromEntries(u.searchParams);
      if (type === 'Task' && q['based-on']) {
        const ref = q['based-on'].replace('Task/', '');
        if (ref.startsWith('pra-')) return json(200, bundle([kriteriaTask(ref)]));
        if (ref.startsWith('cari-')) return json(200, bundle([rekomendasiTask(ref)]));
      }
      if (type === 'Task' && q.owner === `Organization/${ORG}`) {
        return json(200, bundle([{ resourceType: 'Task', id: `masuk-${RUN}`, status: 'requested', code: { coding: [{ system: KEMKES, code: 'referral-approval-request' }] }, requester: { reference: `Organization/PERUJUK-${RUN}`, display: 'RSUD Perujuk' }, owner: { reference: `Organization/${ORG}` }, for: { reference: `Patient/IHS-C-${RUN}` }, basedOn: [{ reference: `CarePlan/cp-masuk-${RUN}` }], reasonReference: [{ reference: 'Condition/x', display: 'A09 Diare' }] }]));
      }
      if (type === 'ServiceRequest' && q.identifier) {
        const nomor = q.identifier.split('|')[1];
        if (nomor !== `RJN-MASUK-${RUN}`) return json(200, bundle([]));
        return json(200, bundle([{ resourceType: 'ServiceRequest', id: `sr-masuk-rj-${RUN}`, identifier: [{ system: 'http://sys-ids.kemkes.go.id/referral-number-satusehat', value: nomor }], code: { coding: [{ system: 'http://snomed.info/sct', code: '737492002' }] }, subject: { reference: `Patient/IHS-C-${RUN}` }, requester: { reference: 'Organization/PKM-1', display: 'Puskesmas Asal' }, performer: [{ reference: `Organization/${ORG}` }] }]));
      }
      if (type === 'ServiceRequest' && q.subject) {
        return json(200, bundle([{ resourceType: 'ServiceRequest', id: `sr-masuk-ri-${RUN}`, authoredOn: '2026-11-17T04:00:00+00:00', basedOn: [{ reference: `CarePlan/cp-masuk-${RUN}` }], identifier: [{ system: 'http://sys-ids.kemkes.go.id/referral-number-satusehat', value: `RJN-RI-${RUN}` }], subject: { reference: q.subject } }]));
      }
      if (type === 'Coverage') return json(200, bundle([{ resourceType: 'Coverage', id: `cov-${RUN}`, status: 'active', subscriberId: '0001234567890', class: [{ type: { coding: [{ code: 'class' }] }, value: '2', name: 'Kelas 2' }] }]));
      if (type === 'CoverageEligibilityResponse') return json(200, bundle([{ resourceType: 'CoverageEligibilityResponse', id: `cer-${RUN}`, outcome: 'complete', disposition: 'SEP terbit', identifier: [{ system: 'http://sys-ids.kemkes.go.id/jkn-claim-number', value: `0301R0011126V${RUN.slice(-6)}` }] }]));
      if (type === 'ClaimResponse') return json(200, bundle([{ resourceType: 'ClaimResponse', id: `cr-${RUN}`, status: 'active', outcome: 'complete', created: '2099-01-01', item: [{ itemSequence: 1, adjudication: [{ category: { coding: [{ code: 'copay' }] }, amount: { value: 25000 } }] }] }]));
      return json(200, bundle([]));
    }
    return json(404, { resourceType: 'OperationOutcome', issue: [{ diagnostics: `tiruan: ${req.method} ${p}` }] });
  });
}

async function setIntegrasi(kode, aktif, konfigurasi, rahasia) {
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  if (!(kode in cfgLama)) cfgLama[kode] = await queryOne('SELECT * FROM integrasi WHERE kode = ?', [kode]);
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [kode, aktif ? 1 : 0, JSON.stringify(konfigurasi), rahasia ? encryptSecret(rahasia) : null],
  );
  invalidateIntegrasi(kode);
}
const LANJUT = { fase_rujukan: true, fase_kefarmasian: true, fase_tte: true, fase_klaim: true, org_bpjs: ORG_BPJS, homepage_url: 'https://rs-uji.id', kontak_emergensi_url: 'https://wa.me/62811', konfirmasi_resep_url: 'https://wa.me/62812' };

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { clearTokenCache } = await import('../src/modules/satusehat/satusehat.client.js');
  fhirSrv = http.createServer(handlerTiruan);
  await new Promise((r) => fhirSrv.listen(0, '127.0.0.1', r));
  fhirUrl = `http://127.0.0.1:${fhirSrv.address().port}`;
  clearTokenCache();
  await setIntegrasi('SATUSEHAT', true, { auth_url: `${fhirUrl}/oauth2/v1`, base_url: `${fhirUrl}/fhir-r4/v1`, organization_id: ORG, client_id: `cid-${RUN}` }, { client_secret: 'rahasia' });
  await setIntegrasi('SATUSEHAT_LANJUT', false, LANJUT, null);

  const peran = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 90, ?)', [RUN, 'Uji B3 penuh', JSON.stringify(['*'])]);
  const peranStaf = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`${RUN}S`, 'Uji B3 tanpa izin', JSON.stringify(['dashboard.lihat'])]);
  ids.peran.push(peran.insertId, peranStaf.insertId);
  const nk = await query("INSERT INTO nakes (kode, nama, profesi, ihs_id) VALUES (?, 'dr. Uji B3', 'DOKTER', 'N10000001')", [RUN]);
  ids.nakes.push(nk.insertId);
  ids.dokter = nk.insertId;
  const petugas = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id, nakes_id) VALUES (?, ?, ?, ?, ?)', [`${RUN.toLowerCase()}p`, 'Petugas Uji B3', 'x', peran.insertId, nk.insertId]);
  const staf = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [`${RUN.toLowerCase()}s`, 'Staf Uji B3', 'x', peranStaf.insertId]);
  ids.pengguna.push(petugas.insertId, staf.insertId);
  ids.petugas = petugas.insertId;
  cookies.p = token({ id: petugas.insertId });
  cookies.s = token({ id: staf.insertId });

  ids.poli = (await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.igd = (await queryOne("SELECT id FROM unit WHERE jenis = 'IGD' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.depo = (await queryOne("SELECT id FROM unit WHERE jenis = 'FARMASI' AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.umum = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.bpjs = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND aktif = 1 ORDER BY id LIMIT 1")).id;
  const lok = await queryOne('SELECT id FROM satusehat_location WHERE unit_id = ?', [ids.poli]);
  if (!lok) ids.lokasi.push((await query('INSERT INTO satusehat_location (unit_id, location_id, nama) VALUES (?, ?, ?)', [ids.poli, `loc-${RUN}`, 'Poli uji'])).insertId);

  const pasien = async (nama, ihs) => {
    const r = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, ihs_number) VALUES (?, ?, 'L', '1975-03-02', ?)", [`${RUN.slice(-5)}${ids.pasien.length}`, nama, ihs]);
    ids.pasien.push(r.insertId);
    return r.insertId;
  };
  ids.pA = await pasien('BUDI UJI B3', `IHS-A-${RUN}`);
  ids.pB = await pasien('SITI UJI B3', `IHS-B-${RUN}`);
  ids.pC = await pasien('JOKO UJI B3', `IHS-C-${RUN}`);
  const kunjungan = async (pasienId, penjamin, extra = {}) => {
    const r = await query(
      `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, dokter_id, status, waktu_daftar, waktu_selesai, no_kartu, no_sep)
       VALUES (?, ?, 'RJ', ?, ?, ?, ?, '2026-11-17 08:00:00', ?, ?, ?)`,
      [`${RUN}-${ids.kunjungan.length}`, pasienId, ids.poli, penjamin, ids.dokter, extra.status ?? 'DILAYANI', extra.status === 'SELESAI' ? '2026-11-17 11:00:00' : null, extra.no_kartu ?? null, extra.no_sep ?? null],
    );
    ids.kunjungan.push(r.insertId);
    await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, status_terkirim, kunjungan_id) VALUES ('kunjungan', ?, 'Encounter', ?, 'in-progress', ?)", [r.insertId, `enc-${RUN}-${r.insertId}`, r.insertId]);
    return r.insertId;
  };
  ids.k1 = await kunjungan(ids.pA, ids.umum);
  ids.k2 = await kunjungan(ids.pB, ids.bpjs, { status: 'SELESAI', no_kartu: '0001234567890' });
  ids.k3 = await kunjungan(ids.pB, ids.bpjs, { no_kartu: '0001234567890', no_sep: `SEPLAMA${RUN.slice(-4)}` });
  ids.k4 = await kunjungan(ids.pB, ids.bpjs, { no_kartu: '0001234567890' });
  // Diagnosis + Condition terkirim (fase INTI).
  const d1 = await query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe) VALUES (?, 'A09', 'PRIMER')", [ids.k1]);
  await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, kunjungan_id) VALUES ('diagnosa', ?, 'Condition', ?, ?)", [d1.insertId, `cond-${RUN}`, ids.k1]);

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (siapP ??= setup());

after(async () => {
  try {
    if (dbOk && siapP) {
      await new Promise((r) => setTimeout(r, 300)); // pendengar event kunjungan.dibuat selesai
      const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
      // Konfigurasi integrasi dipulihkan PALING AWAL agar tidak tertinggal aktif ke server tiruan bila pembersihan gagal.
      for (const [kode, lama] of Object.entries(cfgLama)) {
        if (lama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [lama.aktif, lama.mode, JSON.stringify(lama.konfigurasi), lama.rahasia, kode]);
        else await query('DELETE FROM integrasi WHERE kode = ?', [kode]);
        invalidateIntegrasi(kode);
      }
      const kids = ids.kunjungan.length ? ids.kunjungan : [0];
      const pids = ids.pasien.length ? ids.pasien : [0];
      await query('DELETE FROM rujukan_satusehat_masuk WHERE pasien_ihs LIKE ? OR pasien_id IN (?)', [`%${RUN}`, pids]);
      await query('DELETE FROM rujukan WHERE pasien_id IN (?)', [pids]);
      await query('DELETE FROM faskes_satusehat WHERE org_id LIKE ?', [`%${RUN}`]);
      await query('DELETE FROM satusehat_tte WHERE pasien_id IN (?)', [pids]);
      if (ids.tte.length) await query('DELETE FROM tte_dokumen WHERE id IN (?)', [ids.tte]);
      if (ids.lampiran.length) await query('DELETE FROM lampiran WHERE id IN (?)', [ids.lampiran]);
      await query('DELETE FROM consent WHERE pasien_id IN (?)', [pids]);
      await query('DELETE FROM satusehat_resep_dokumen WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE ri FROM resep_item ri JOIN resep r ON r.id = ri.resep_id WHERE r.kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM resep WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM satusehat_chargeitem WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM satusehat_klaim WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM satusehat_resource WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM satusehat_antrian WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM tindakan WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM diagnosa WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM antrean WHERE kunjungan_id IN (?)', [kids]).catch(() => null);
      await query('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?) OR pasien_id IN (?)', [kids, pids]).catch(() => null);
      // kunjungan_penjamin_riwayat append-only (trigger): kunjungan uji yang SEP-nya dicatat lewat kunjungan.ubah
      // tidak dapat dihapus → dibatalkan & ditandai awalan uji (pasiennya ikut dipertahankan).
      const tetap = (await query('SELECT DISTINCT kunjungan_id FROM kunjungan_penjamin_riwayat WHERE kunjungan_id IN (?)', [kids])).map((r) => r.kunjungan_id);
      if (tetap.length) await query("UPDATE kunjungan SET status = 'BATAL', alasan_batal = ?, dokter_id = NULL WHERE id IN (?)", [`Data uji ${RUN}`, tetap]);
      const hapusK = kids.filter((k) => !tetap.includes(k));
      if (hapusK.length) await query('DELETE FROM kunjungan WHERE id IN (?)', [hapusK]);
      const pasienTetap = tetap.length ? (await query('SELECT DISTINCT pasien_id FROM kunjungan WHERE id IN (?)', [tetap])).map((r) => r.pasien_id) : [];
      const hapusP = pids.filter((p) => !pasienTetap.includes(p));
      if (hapusP.length) await query('DELETE FROM pasien WHERE id IN (?)', [hapusP]);
      if (ids.lokasi.length) await query('DELETE FROM satusehat_location WHERE id IN (?)', [ids.lokasi]);
      for (const l of ids.layanan) await query('UPDATE layanan SET kptl_kode = ? WHERE id = ?', [l.lama ?? null, l.id]);
      for (const b of ids.barang) await query('UPDATE barang SET kfa_kode = ? WHERE id = ?', [b.lama ?? null, b.id]);
      if (ids.pengguna.length) await query('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
      if (ids.nakes.length) await query('DELETE FROM nakes WHERE id IN (?)', [ids.nakes]);
      if (ids.peran.length) await query('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    }
  } finally {
    server?.close();
    fhirSrv?.close();
    await pool.end();
  }
});

async function buatRujukan(extra = {}) {
  const r = await api('p', 'POST', '/rujukan', { arah: 'KELUAR', pasien_id: ids.pA, kunjungan_id: ids.k1, faskes_nama: 'RS Tujuan', faskes_tipe: 'FKRTL', diagnosa_kode: 'A09', ringkasan_klinis: 'Diare berat', dokter_id: ids.dokter, ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.rujukan.push(r.json.data.id);
  return r.json.data.id;
}

// =============================================================================
test('Fase nonaktif → 503 INTEGRASI_NONAKTIF; status fase menandai SANDBOX', opts, async () => {
  await siap();
  const st = await api('p', 'GET', '/satusehat-interop/status');
  assert.equal(st.status, 200);
  assert.equal(st.json.data.fase.rujukan.sandbox, true);
  assert.equal(st.json.data.fase.klaim.aktif, false);
  const rid = await buatRujukan();
  const r = await api('p', 'POST', `/rujukan/satusehat/${rid}/mulai`, { tipe_perawatan: 'RAWAT_JALAN' });
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'INTEGRASI_NONAKTIF');
  await setIntegrasi('SATUSEHAT_LANJUT', true, LANJUT, null);
  const st2 = await api('p', 'GET', '/satusehat-interop/status');
  assert.equal(st2.json.data.fase.rujukan.aktif, true);
});

test('N1-10 rujukan RJ: pra permintaan → kriteria → kandidat → Bundle referral-request → Nomor Rujukan Nasional', opts, async () => {
  await siap();
  const rid = await buatRujukan();
  // Validasi & izin.
  assert.equal((await api('s', 'POST', `/rujukan/satusehat/${rid}/mulai`, { tipe_perawatan: 'RAWAT_JALAN' })).status, 403);
  assert.equal((await api('p', 'POST', `/rujukan/satusehat/${rid}/mulai`, { tipe_perawatan: 'X' })).status, 422);
  assert.equal((await api('p', 'POST', '/rujukan/satusehat/99999999/mulai', { tipe_perawatan: 'RAWAT_JALAN' })).status, 404);
  assert.equal((await api('p', 'POST', `/rujukan/satusehat/${rid}/kirim`, { org_ids: ['X'] })).status, 409);

  const m = await api('p', 'POST', `/rujukan/satusehat/${rid}/mulai`, { tipe_perawatan: 'RAWAT_JALAN', kelompok_layanan: 'TK000575', transportasi: '71783008' });
  assert.equal(m.status, 200, JSON.stringify(m.json));
  assert.equal(m.json.data.satusehat.status, 'KRITERIA');
  assert.equal(m.json.data.satusehat.kriteria.kriteria.id, 'qk');
  const pra = mock.req.find((x) => x.method === 'POST' && x.path.endsWith('/Task') && x.body.code.coding[0].code === 'referral-pre-request');
  assert.equal(pra.body.input[0].valueCoding.code, 'A09');
  assert.equal(pra.body.encounter.reference, `Encounter/enc-${RUN}-${ids.k1}`);

  // Jawaban wajib tidak diisi → 400.
  assert.equal((await api('p', 'POST', `/rujukan/satusehat/${rid}/kandidat`, { jawaban: { kriteria: {}, area: {} } })).status, 400);
  const k = await api('p', 'POST', `/rujukan/satusehat/${rid}/kandidat`, { jawaban: { kriteria: { 1: true }, area: { w: 'http://x|3471' } } });
  assert.equal(k.status, 200, JSON.stringify(k.json));
  assert.equal(k.json.data.satusehat.status, 'KANDIDAT');
  assert.deepEqual(k.json.data.kandidat.map((x) => x.org_id), [`ORG-A-${RUN}`, `ORG-B-${RUN}`]);
  assert.equal(Number(k.json.data.kandidat[0].jarak), 3);
  const cari = mock.req.filter((x) => x.method === 'POST' && x.path.endsWith('/Task') && x.body.code.coding[0].code === 'request-referral-candidate').at(-1);
  assert.equal(cari.body.contained.length, 2);
  assert.ok(cari.body.input.some((i) => i.type.coding[0].code === 'TK000562' && i.valueCoding.code === 'TK000575'));
  assert.ok(await queryOne('SELECT id FROM faskes_satusehat WHERE org_id = ? AND sumber = ?', [`ORG-A-${RUN}`, 'REKOMENDASI']));

  assert.equal((await api('p', 'POST', `/rujukan/satusehat/${rid}/kirim`, { org_ids: [`ORG-A-${RUN}`, `ORG-B-${RUN}`] })).status, 400, 'RJ hanya satu tujuan');
  const kirim = await api('p', 'POST', `/rujukan/satusehat/${rid}/kirim`, { org_ids: [`ORG-A-${RUN}`] });
  assert.equal(kirim.status, 200, JSON.stringify(kirim.json));
  const ss = kirim.json.data.satusehat;
  assert.equal(ss.status, 'TERKIRIM');
  assert.match(ss.nomor_rujukan, /^RJN-servicerequest-/);
  const b = mock.bundle.at(-1);
  assert.equal(b.meta.tag[0].code, 'referral-request');
  assert.deepEqual(b.entry.map((e) => e.resource.resourceType), ['CarePlan', 'ServiceRequest']);
  assert.equal(b.entry[1].resource.performer[0].reference, `Organization/ORG-A-${RUN}`);
  assert.equal(b.entry[1].resource.locationCode[1].coding[0].code, '71783008');
  const rj = await queryOne('SELECT satusehat_id, faskes_nama FROM rujukan WHERE id = ?', [rid]);
  assert.equal(rj.satusehat_id, ss.service_request_id);
  assert.equal(rj.faskes_nama, 'RS Tujuan ORG-A');
  // ServiceRequest tercatat → fase TINDAK_LANJUT tidak mengirim ServiceRequest ganda.
  assert.ok(await queryOne("SELECT id FROM satusehat_resource WHERE entitas = 'rujukan' AND entitas_id = ? AND resource_type = 'ServiceRequest'", [rid]));
  assert.equal((await api('p', 'POST', `/rujukan/satusehat/${rid}/mulai`, { tipe_perawatan: 'RAWAT_JALAN' })).status, 409);
});

test('N1-10 rujukan RI: Task tugas ke 2 kandidat → 1 menerima, 1 menolak → ServiceRequest ke yang menerima', opts, async () => {
  await siap();
  const rid = await buatRujukan();
  await api('p', 'POST', `/rujukan/satusehat/${rid}/mulai`, { tipe_perawatan: 'RAWAT_INAP' });
  await api('p', 'POST', `/rujukan/satusehat/${rid}/kandidat`, { jawaban: { kriteria: { 1: true }, area: { w: 'http://x|3471' } } });
  const kirim = await api('p', 'POST', `/rujukan/satusehat/${rid}/kirim`, { org_ids: [`ORG-A-${RUN}`, `ORG-B-${RUN}`] });
  assert.equal(kirim.status, 200, JSON.stringify(kirim.json));
  assert.equal(kirim.json.data.satusehat.status, 'MENUNGGU_PERSETUJUAN');
  const b = mock.bundle.at(-1);
  assert.equal(b.meta.tag[0].code, 'referral-approval');
  assert.deepEqual(b.entry.map((e) => `${e.request.method} ${e.resource.resourceType}`), ['POST CarePlan', 'POST Task', 'POST Task', 'PUT Task']);
  assert.equal((await api('p', 'POST', `/rujukan/satusehat/${rid}/final`, { org_id: `ORG-A-${RUN}` })).status, 409, 'belum ada persetujuan');
  const cek = await api('p', 'POST', `/rujukan/satusehat/${rid}/persetujuan`);
  assert.equal(cek.json.data.satusehat.status, 'DISETUJUI');
  const kd = Object.fromEntries(cek.json.data.kandidat.map((x) => [x.org_id, x]));
  assert.equal(kd[`ORG-A-${RUN}`].status, 'DITERIMA');
  assert.equal(kd[`ORG-B-${RUN}`].status, 'DITOLAK');
  assert.equal(kd[`ORG-B-${RUN}`].catatan, 'ICU penuh');
  assert.equal((await api('p', 'POST', `/rujukan/satusehat/${rid}/final`, { org_id: `ORG-B-${RUN}` })).status, 400, 'yang menolak tidak bisa dipilih');
  const fin = await api('p', 'POST', `/rujukan/satusehat/${rid}/final`, { org_id: `ORG-A-${RUN}` });
  assert.equal(fin.status, 200, JSON.stringify(fin.json));
  assert.equal(fin.json.data.satusehat.status, 'TERKIRIM');
  const sr = mock.req.filter((x) => x.method === 'POST' && x.path.endsWith('/ServiceRequest')).at(-1).body;
  assert.equal(sr.code.coding[0].code, '737481003');
  assert.match(sr.basedOn[0].reference, /^CarePlan\//);
});

test('N1-10 rujuk balik → Nomor Rujuk Balik; master faskes dari Master Sarana Index', opts, async () => {
  await siap();
  assert.equal((await api('p', 'GET', '/satusehat-interop/faskes/msi')).status, 400);
  const msi = await api('p', 'GET', '/satusehat-interop/faskes/msi?nama=uji&jenis=102');
  assert.equal(msi.status, 200);
  assert.equal(msi.json.data.data.length, 1, 'baris tanpa kode_satusehat dibuang');
  const req = mock.req.filter((x) => x.path.endsWith('/mastersarana')).at(-1);
  assert.equal(req.query.jenis_sarana, '102');
  const simpan = await api('p', 'POST', '/satusehat-interop/faskes', { ...msi.json.data.data[0], sumber: 'MSI' });
  assert.equal(simpan.status, 200, JSON.stringify(simpan.json));
  assert.equal((await api('p', 'POST', '/satusehat-interop/faskes', { org_id: 'x y', nama: 'a' })).status, 422);
  const rid = await buatRujukan({ jenis: 'RUJUK_BALIK', faskes_tipe: 'FKTP', faskes_nama: 'Puskesmas Uji B3' });
  const rb = await api('p', 'POST', `/rujukan/satusehat/${rid}/rujuk-balik`, { org_id: `MSI-${RUN}` });
  assert.equal(rb.status, 200, JSON.stringify(rb.json));
  assert.match(rb.json.data.satusehat.nomor_rujukan, /^SRB-/);
  const sr = mock.req.filter((x) => x.method === 'POST' && x.path.endsWith('/ServiceRequest')).at(-1).body;
  assert.ok(sr.category.some((c) => c.coding[0].code === 'SR000007'));
  assert.equal(sr.locationCode[0].coding[0].code, 'PC');
});

test('N1-10 rujukan masuk: tarik Task → tolak tanpa alasan 400 → tunda (catatan) → terima (accepted) → daftar IGD → Encounter.basedOn', opts, async () => {
  await siap();
  assert.equal((await api('s', 'POST', '/rujukan/satusehat/masuk/tarik')).status, 403);
  const t = await api('p', 'POST', '/rujukan/satusehat/masuk/tarik');
  assert.equal(t.status, 200);
  const m = await queryOne('SELECT * FROM rujukan_satusehat_masuk WHERE task_id = ?', [`masuk-${RUN}`]);
  assert.equal(m.pasien_id, ids.pC, 'pasien dicocokkan dari IHS');
  assert.equal((await api('p', 'POST', `/rujukan/satusehat/masuk/${m.id}/keputusan`, { keputusan: 'TOLAK' })).status, 400);
  assert.equal((await api('p', 'POST', `/rujukan/satusehat/masuk/${m.id}/keputusan`, { keputusan: 'TUNDA', alasan: 'Bed penuh' })).status, 400, 'stabilisasi wajib');
  const tunda = await api('p', 'POST', `/rujukan/satusehat/masuk/${m.id}/keputusan`, { keputusan: 'TUNDA', alasan: 'Bed ICU penuh', stabilisasi: 'Pertahankan cairan, pantau TTV tiap jam' });
  assert.equal(tunda.status, 200, JSON.stringify(tunda.json));
  assert.equal(tunda.json.data.status, 'DITUNDA');
  const rjm = await queryOne('SELECT * FROM rujukan WHERE id = ?', [tunda.json.data.rujukan_id]);
  assert.equal(rjm.status, 'DITUNDA');
  assert.equal(rjm.arah, 'MASUK');
  assert.match(rjm.stabilisasi, /cairan/);
  assert.equal(mock.patch.at(-1).ops[0].path, '/note');
  const terima = await api('p', 'POST', `/rujukan/satusehat/masuk/${m.id}/keputusan`, { keputusan: 'TERIMA' });
  assert.equal(terima.status, 200);
  assert.equal(mock.patch.at(-1).ops[0].value[0].valueCoding.code, 'accepted');
  assert.equal((await queryOne('SELECT status FROM rujukan WHERE id = ?', [rjm.id])).status, 'DITERIMA');
  assert.equal((await api('p', 'POST', `/rujukan/satusehat/masuk/${m.id}/daftar`, { jenis: 'RJ', unit_id: ids.poli, penjamin_id: ids.umum })).status, 422, 'RJ wajib dokter');
  const d = await api('p', 'POST', `/rujukan/satusehat/masuk/${m.id}/daftar`, { jenis: 'IGD', unit_id: ids.igd, penjamin_id: ids.umum, keluhan_utama: 'Diare' });
  assert.equal(d.status, 200, JSON.stringify(d.json));
  ids.kunjungan.push(d.json.data.kunjungan_id);
  const k = await queryOne('SELECT cara_masuk, perujuk FROM kunjungan WHERE id = ?', [d.json.data.kunjungan_id]);
  assert.equal(k.perujuk, 'RSUD Perujuk');
  // Encounter kunjungan baru (fase ENCOUNTER) + worker: cari ServiceRequest & PATCH Encounter.basedOn.
  await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, kunjungan_id) VALUES ('kunjungan', ?, 'Encounter', ?, ?) ON DUPLICATE KEY UPDATE resource_id = VALUES(resource_id)", [d.json.data.kunjungan_id, `enc-baru-${RUN}`, d.json.data.kunjungan_id]);
  const { workerRujukan } = await import('../src/modules/rujukan/satusehat-rujukan.service.js');
  await workerRujukan();
  const m2 = await queryOne('SELECT * FROM rujukan_satusehat_masuk WHERE id = ?', [m.id]);
  assert.equal(m2.service_request_id, `sr-masuk-ri-${RUN}`);
  assert.equal(m2.nomor_rujukan, `RJN-RI-${RUN}`);
  assert.ok(m2.encounter_ok_at);
  const p = mock.patch.find((x) => x.type === 'Encounter' && x.id === `enc-baru-${RUN}`);
  assert.deepEqual(p.ops[0], { op: 'replace', path: '/basedOn', value: [{ reference: `ServiceRequest/sr-masuk-ri-${RUN}` }] });
  // Cari dengan Nomor Rujukan Nasional (rujukan RJ).
  assert.equal((await api('p', 'POST', '/rujukan/satusehat/masuk/cari', { nomor: 'TIDAK-ADA-1' })).status, 404);
  const cari = await api('p', 'POST', '/rujukan/satusehat/masuk/cari', { nomor: `RJN-MASUK-${RUN}` });
  assert.equal(cari.status, 200, JSON.stringify(cari.json));
  assert.equal(cari.json.data.sumber, 'SERVICE_REQUEST');
  assert.equal(cari.json.data.tipe_perawatan, 'RAWAT_JALAN');
});

test('N2-15 kefarmasian: prasyarat TB → tertunda; lengkap → DocumentReference + Nomor Resep Nasional', opts, async () => {
  await siap();
  const r = await query("INSERT INTO resep (no_resep, kunjungan_id, pasien_id, dokter_id, depo_id, jenis, status, waktu_resep) VALUES (?, ?, ?, ?, ?, 'RAWAT_JALAN', 'DISERAHKAN', '2026-11-17 09:00:00')", [`RSP-${RUN}`, ids.k1, ids.pA, ids.dokter, ids.depo]);
  const barang = (await queryOne("SELECT id FROM barang WHERE jenis = 'OBAT' AND aktif = 1 ORDER BY id LIMIT 1")).id;
  const it = await query("INSERT INTO resep_item (resep_id, barang_id, qty, signa) VALUES (?, ?, 10, '3x1')", [r.insertId, barang]);
  await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, kunjungan_id) VALUES ('resep_item', ?, 'MedicationRequest', ?, ?)", [it.insertId, `mr-${RUN}`, ids.k1]);
  await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, kunjungan_id) VALUES ('tanda_vital:29463-7', ?, 'Observation', ?, ?)", [990000 + ids.k1, `bb-${RUN}`, ids.k1]);
  assert.equal((await api('s', 'POST', `/satusehat-interop/kefarmasian/resep/${r.insertId}/kirim`)).status, 403);
  const k1 = await api('p', 'POST', `/satusehat-interop/kefarmasian/resep/${r.insertId}/kirim`);
  assert.equal(k1.status, 200, JSON.stringify(k1.json));
  assert.equal(k1.json.data.status, 'PENDING');
  assert.ok(k1.json.data.prasyarat.some((x) => x.includes('8302-2')));
  await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, kunjungan_id) VALUES ('tanda_vital:8302-2', ?, 'Observation', ?, ?)", [990000 + ids.k1, `tb-${RUN}`, ids.k1]);
  const k2 = await api('p', 'POST', `/satusehat-interop/kefarmasian/resep/${r.insertId}/kirim`);
  assert.equal(k2.json.data.status, 'TERKIRIM', JSON.stringify(k2.json));
  assert.match(k2.json.data.nomor_resep_nasional, /^NRN-documentreference-/);
  const doc = mock.req.filter((x) => x.method === 'POST' && x.path.endsWith('/DocumentReference')).at(-1).body;
  assert.equal(doc.type.coding[0].code, '57833-6');
  assert.deepEqual(doc.context.related, [{ reference: `MedicationRequest/mr-${RUN}` }]);
  assert.deepEqual(doc.identifier.map((i) => i.value), [`RSP-${RUN}`, 'Biaya-Sendiri']);
  assert.equal(doc.content.length, 3);
  const det = await api('p', 'GET', `/satusehat-interop/kefarmasian/resep/${r.insertId}`);
  assert.equal(det.status, 200);
  assert.equal(det.json.data.pratinjau.missing.length, 0);
  ids.resepDoc = k2.json.data.document_reference_id;
});

test('N2-16a TTE: consent → Composition + Consent + Provenance + Task → signed; resume memakai Composition terkirim', opts, async () => {
  await siap();
  const tpl = (await queryOne("SELECT id FROM consent_template WHERE kode = 'GENERAL'")).id;
  const c = await query(
    "INSERT INTO consent (token, template_id, jenis, kunjungan_id, pasien_id, judul, data, isi_snapshot, status, penanda_tangan_hubungan, dokter_id, ditandatangani_at) VALUES (?, ?, 'GENERAL', ?, ?, 'Persetujuan Umum', '{}', 'Saya menyetujui <pelayanan>', 'DITANDATANGANI', 'Diri sendiri', ?, '2026-11-17 08:05:00')",
    [crypto.randomBytes(16).toString('hex'), tpl, ids.k1, ids.pA, ids.dokter],
  );
  const det = await api('p', 'GET', `/tte/satusehat/consent/${c.insertId}`);
  assert.equal(det.status, 200, JSON.stringify(det.json));
  assert.equal(det.json.data.jenis_bawaan, 'GENERAL_CONSENT');
  assert.equal((await api('p', 'POST', `/tte/satusehat/consent/${c.insertId}/kirim`, { jenis: 'RESUME' })).status, 400, 'jenis tidak sesuai consent');
  assert.equal((await api('s', 'POST', `/tte/satusehat/consent/${c.insertId}/kirim`, {})).status, 403);
  const k = await api('p', 'POST', `/tte/satusehat/consent/${c.insertId}/kirim`, {});
  assert.equal(k.status, 200, JSON.stringify(k.json));
  const ss = k.json.data.satusehat;
  assert.equal(ss.status, 'MENUNGGU_TTD');
  assert.ok(ss.composition_id && ss.consent_id && ss.provenance_id && ss.task_id);
  const prov = mock.store.get(`Provenance/${ss.provenance_id}`);
  assert.deepEqual(prov.target.map((t) => t.reference.split('/')[0]), ['Composition', 'Consent']);
  assert.deepEqual(prov.agent.map((a) => a.type.coding[0].code), ['attester', 'author']);
  const task = mock.store.get(`Task/${ss.task_id}`);
  assert.equal(task.code.coding[0].code, 'electronic-sign-doc');
  assert.equal(task.input[0].valueReference.reference, `Provenance/${ss.provenance_id}`);
  assert.equal((await api('p', 'POST', `/tte/satusehat/consent/${c.insertId}/kirim`, {})).status, 409, 'sedang menunggu tanda tangan');
  const cek = await api('p', 'POST', `/tte/satusehat/consent/${c.insertId}/cek`);
  assert.equal(cek.json.data.status, 'DITANDATANGANI');
  assert.equal(cek.json.data.hasil_kode, 'signed');

  // Resume medis bertanda tangan PSrE → target Composition resume yang sudah terkirim (fase RESUME).
  const lamp = await query("INSERT INTO lampiran (entitas, entitas_id, nama_asli, path, mime, ukuran) VALUES ('tte_dokumen', 0, 'resume.pdf', ?, 'application/pdf', 10)", [`uji/${RUN}.pdf`]);
  ids.lampiran.push(lamp.insertId);
  const d = await query("INSERT INTO tte_dokumen (jenis, judul, pasien_id, kunjungan_id, lampiran_asli_id, hash_asli, penandatangan_id, status, provider, ditandatangani_at) VALUES ('RESUME_MEDIS', 'Resume medis', ?, ?, ?, ?, ?, 'DITANDATANGANI', 'BSRE', '2026-11-17 12:00:00')", [ids.pA, ids.k1, lamp.insertId, 'a'.repeat(64), ids.petugas]);
  ids.tte.push(d.insertId);
  const tanpa = await api('p', 'POST', `/tte/satusehat/tte/${d.insertId}/kirim`, {});
  assert.equal(tanpa.status, 400, 'resume belum terkirim');
  await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, kunjungan_id) VALUES ('asesmen', ?, 'Composition', ?, ?)", [880000 + ids.k1, `comp-resume-${RUN}`, ids.k1]);
  const k2 = await api('p', 'POST', `/tte/satusehat/tte/${d.insertId}/kirim`, {});
  assert.equal(k2.status, 200, JSON.stringify(k2.json));
  assert.equal(k2.json.data.satusehat.target_id, `comp-resume-${RUN}`);
  assert.equal(mock.store.get(`Provenance/${k2.json.data.satusehat.provenance_id}`).agent[0].who.reference, 'Practitioner/N10000001');
  const list = await api('p', 'GET', '/tte/satusehat/dokumen?status=DITANDATANGANI');
  assert.ok(list.json.data.some((x) => x.sumber === 'CONSENT' && x.sumber_id === c.insertId));
});

test('N2-16b klaim BPJS: Coverage → Account → PATCH Encounter.account → ChargeItem → Invoice; item dihapus → entered-in-error', opts, async () => {
  await siap();
  const lay = await queryOne("SELECT id, kptl_kode FROM layanan WHERE kategori = 'TINDAKAN' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
  ids.layanan.push({ id: lay.id, lama: lay.kptl_kode });
  assert.equal((await api('p', 'PUT', `/satusehat-interop/mapping-kptl/${lay.id}`, { kode: 'ab cd' })).status, 422);
  assert.equal((await api('p', 'PUT', `/satusehat-interop/mapping-kptl/${lay.id}`, { kode: '10913' })).status, 200);
  const brg = await queryOne("SELECT id, kfa_kode FROM barang WHERE jenis = 'OBAT' AND aktif = 1 ORDER BY id LIMIT 1");
  ids.barang.push({ id: brg.id, lama: brg.kfa_kode });
  await query("UPDATE barang SET kfa_kode = '93000001' WHERE id = ?", [brg.id]);
  const tg = await query("INSERT INTO tagihan (no_tagihan, kunjungan_id, penjamin_id, status, total, difinalkan_at) VALUES (?, ?, ?, 'FINAL', 75000, '2026-11-17 11:30:00')", [`INV-${RUN}`, ids.k2, ids.bpjs]);
  const td = await query("INSERT INTO tindakan (kunjungan_id, layanan_id, unit_id, waktu, qty, tarif, pelaksana_id) VALUES (?, ?, ?, '2026-11-17 09:00:00', 1, 50000, ?)", [ids.k2, lay.id, ids.poli, ids.dokter]);
  const rs = await query("INSERT INTO resep (no_resep, kunjungan_id, pasien_id, depo_id, jenis, status, waktu_resep) VALUES (?, ?, ?, ?, 'RAWAT_JALAN', 'DISERAHKAN', '2026-11-17 09:30:00')", [`RSPK-${RUN}`, ids.k2, ids.pB, ids.depo]);
  const ri = await query("INSERT INTO resep_item (resep_id, barang_id, qty, signa, harga) VALUES (?, ?, 5, '3x1', 2000)", [rs.insertId, brg.id]);
  const items = {};
  for (const [k, v] of Object.entries({ tind: ['TINDAKAN', 'tindakan', td.insertId, 'Tindakan uji', 1, 50000], obat: ['OBAT', 'resep_item', ri.insertId, 'Obat uji', 5, 2000], admin: ['ADMINISTRASI', 'kunjungan_admin', ids.k2, 'Administrasi', 1, 15000] })) {
    items[k] = (await query('INSERT INTO tagihan_item (tagihan_id, sumber, ref_tipe, ref_id, deskripsi, qty, harga, waktu) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [tg.insertId, v[0], v[1], v[2], v[3], v[4], v[5], '2026-11-17 10:00:00'])).insertId;
  }
  const a = await api('p', 'POST', '/satusehat-interop/klaim/antrekan', { kunjungan_id: ids.k2 });
  assert.equal(a.status, 200);
  assert.equal((await api('p', 'POST', '/satusehat-interop/klaim/antrekan', { kunjungan_id: ids.k1 })).status, 400, 'bukan BPJS');
  const kirim = await api('p', 'POST', `/satusehat-interop/klaim/${ids.k2}/kirim`);
  assert.equal(kirim.status, 200, JSON.stringify(kirim.json));
  assert.equal(kirim.json.data.status, 'SELESAI', JSON.stringify(kirim.json.data.klaim));
  const kl = kirim.json.data.klaim;
  assert.equal(kl.coverage_id, `cov-${RUN}`);
  assert.ok(kl.account_id && kl.invoice_id);
  assert.equal(Number(kl.invoice_total), 60000);
  assert.ok(kl.catatan.some((c) => c.includes('belum berkode')));
  const acc = mock.store.get(`Account/${kl.account_id}`);
  assert.equal(acc.coverage[0].coverage.reference, `Coverage/cov-${RUN}`);
  const pe = mock.patch.find((x) => x.type === 'Encounter' && x.id === `enc-${RUN}-${ids.k2}`);
  assert.deepEqual(pe.ops[0].value, [{ reference: `Account/${kl.account_id}` }]);
  const ci = mock.req.filter((x) => x.method === 'POST' && x.path.endsWith('/ChargeItem')).map((x) => x.body);
  assert.deepEqual(ci.map((x) => x.code.coding[0].code).sort(), ['10913', '93000001']);
  const inv = mock.req.filter((x) => x.method === 'POST' && x.path.endsWith('/Invoice')).at(-1).body;
  assert.equal(inv.lineItem.length, 2);
  assert.equal(inv.totalNet.value, 60000);
  // Item obat dihapus kasir → ChargeItem entered-in-error + Invoice diperbarui (PUT).
  await query('UPDATE tagihan_item SET deleted_at = NOW() WHERE id = ?', [items.obat]);
  const ulang = await api('p', 'POST', `/satusehat-interop/klaim/${ids.k2}/kirim`);
  assert.equal(ulang.json.data.status, 'SELESAI');
  const put = mock.req.filter((x) => x.method === 'PUT' && x.path.includes('/ChargeItem/')).at(-1).body;
  assert.equal(put.status, 'entered-in-error');
  const putInv = mock.req.filter((x) => x.method === 'PUT' && x.path.includes('/Invoice/')).at(-1).body;
  assert.equal(putInv.totalNet.value, 50000);
  const cr = await api('p', 'POST', `/satusehat-interop/klaim/${ids.k2}/claim-response`);
  assert.equal(cr.json.data.excess, 25000);
  assert.equal((await api('s', 'GET', `/satusehat-interop/klaim/${ids.k2}`)).status, 403);
});

test('N2-16b eligibilitas: SEP VClaim sudah ada → 409; tanpa SEP → CoverageEligibilityRequest Q0006 → SEP dicatat ke kunjungan', opts, async () => {
  await siap();
  const body = { jenis_pelayanan: 'RJ', tanggal_sep: '2026-11-17', diagnosa_awal: 'J18.9', poli: { kode: 'INT', nama: 'Penyakit Dalam' } };
  assert.equal((await api('p', 'POST', `/satusehat-interop/klaim/${ids.k3}/eligibilitas`, body)).status, 409);
  assert.equal((await api('p', 'POST', `/satusehat-interop/klaim/${ids.k4}/eligibilitas`, { ...body, diagnosa_awal: 'xx' })).status, 422);
  // Tagihan sudah FINAL: SEP balikan tersimpan di data klaim, pencatatan ke kunjungan ditolak aturan jaminan (pesan jelas).
  const final = await api('p', 'POST', `/satusehat-interop/klaim/${ids.k2}/eligibilitas`, body);
  assert.equal(final.status, 200, JSON.stringify(final.json));
  assert.equal(final.json.data.dicatat_ke_kunjungan, false);
  assert.match(final.json.data.pesan, /difinalkan/);
  assert.equal((await queryOne('SELECT no_sep FROM satusehat_klaim WHERE kunjungan_id = ?', [ids.k2])).no_sep, final.json.data.no_sep);
  const e = await api('p', 'POST', `/satusehat-interop/klaim/${ids.k4}/eligibilitas`, body);
  assert.equal(e.status, 200, JSON.stringify(e.json));
  assert.equal(e.json.data.no_sep, `0301R0011126V${RUN.slice(-6)}`);
  assert.equal(e.json.data.dicatat_ke_kunjungan, true);
  const k = await queryOne('SELECT no_sep FROM kunjungan WHERE id = ?', [ids.k4]);
  assert.equal(k.no_sep, e.json.data.no_sep);
  const cer = mock.req.filter((x) => x.method === 'POST' && x.path.endsWith('/CoverageEligibilityRequest')).at(-1).body;
  assert.equal(cer.contained[0].questionnaire, 'https://fhir.kemkes.go.id/Questionnaire/Q0006');
  assert.equal(cer.enterer.reference, 'Practitioner/N10000001');
  assert.equal((await api('p', 'POST', `/satusehat-interop/klaim/${ids.k4}/eligibilitas`, body)).status, 409, 'SEP sudah tercatat');
});
