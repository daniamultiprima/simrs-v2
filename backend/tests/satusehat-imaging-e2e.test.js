/**
 * Uji ALUR paket B1 terhadap DATABASE UJI + server tiruan di dalam proses (FHIR SATUSEHAT, KFA,
 * DICOMweb, broker MLLP):
 *   N1-04 order radiologi → ACSN ≤ 16 → diterima → ORM^O01 (OBR-18 = ACSN) ke broker MWL + POST
 *         ServiceRequest ber-ACSN SEBELUM pemeriksaan → cek ImagingStudy (belum → ada) → batal → PUT revoked
 *   N1-05 /satusehat/kepatuhan & /kekurangan (validasi, izin)
 *   N2-09 data terkode baru (PENILAIAN_RISIKO) via API + pratinjau fase KLINIS_LANJUT
 *   N2-13 /satusehat/pasien-tanpa-nik (tindak lanjut, validasi, izin)
 *   N2-14 KFA alkes (product_type=alkes) & mapping barang-alkes
 *   N2-37 ADT keluar (A03 otomatis saat pulang, A08 manual, validasi)
 *   N2-39 proxy DICOMweb (studi/seri/instance/rendered, studi bukan milik ACSN → 403)
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/satusehat-imaging-e2e.test.js
 * Dilewati bila DB tidak terjangkau / DB_PORT=3306 / migrasi 680–684 belum dijalankan.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const H = await import('../src/modules/hl7/hl7.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT sr_berikut_at FROM imaging_pantau LIMIT 1');
    await queryOne('SELECT konteks FROM hl7_pesan LIMIT 1');
    await queryOne('SELECT 1 FROM satusehat_pasien_identitas LIMIT 1');
    await queryOne('SELECT kualitatif FROM kunjungan_terkode LIMIT 1');
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 680–684 tidak tersedia' };

const RUN = `B1${Date.now().toString(36).slice(-6).toUpperCase()}`;
const ORG = '10000004';
const ids = { pasien: [], kunjungan: [], order: [], peran: [], pengguna: [], nakes: [], layanan: [], barang: [] };
const cookies = {};
const mock = { sr: [], srPut: [], kfa: [], mllp: [], isSiap: false, studyUid: '1.2.826.0.1.3680043.8.498.1', srSeq: 0 };
let server;
let base;
let fhirSrv;
let fhirUrl;
let mllpSrv;
let cfgLama = {};
let P;
let IMG;
let siapP = null;

const token = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi ?? 0, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
const api = (siapa, method, p, body) =>
  fetch(`${base}${p}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => {
    const ct = r.headers.get('content-type') ?? '';
    return { status: r.status, ct, json: ct.includes('json') ? await r.json() : null, buf: ct.includes('json') ? null : Buffer.from(await r.arrayBuffer()) };
  });

async function tunggu(fn, label, ms = 8000) {
  const batas = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > batas) throw new Error(`Menunggu terlalu lama: ${label}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

// ---- Server tiruan FHIR SATUSEHAT + KFA + DICOMweb ------------------------------------------
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9]);
function studiJson(acsn) {
  return [{ '0020000D': { vr: 'UI', Value: [mock.studyUid] }, '00080050': { vr: 'SH', Value: [acsn] }, '00080020': { vr: 'DA', Value: ['20261117'] }, '00080061': { vr: 'CS', Value: ['CR'] }, '00201208': { vr: 'IS', Value: [1] } }];
}
function handlerTiruan(req, res) {
  const u = new URL(req.url, 'http://x');
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const json = (st, o) => {
      res.writeHead(st, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(o));
    };
    const p = u.pathname;
    if (p === '/oauth2/v1/accesstoken') return json(200, { access_token: 'tok', expires_in: 3599 });
    if (p === '/kfa-v2/products/all') {
      mock.kfa.push(Object.fromEntries(u.searchParams));
      return json(200, { items: { data: [{ kfa_code: '83000001', name: 'Kasa steril 10x10', farmalkes_type: { group: 'alkes' } }, { kfa_code: '/', name: 'Tanpa kode' }] } });
    }
    if (p === '/fhir-r4/v1/ServiceRequest' && req.method === 'GET') return json(200, { resourceType: 'Bundle', type: 'searchset', total: 0, entry: [] });
    if (p === '/fhir-r4/v1/ServiceRequest' && req.method === 'POST') {
      const r = JSON.parse(body);
      mock.sr.push(r);
      return json(201, { ...r, id: `sr-${RUN}-${++mock.srSeq}` });
    }
    const put = p.match(/^\/fhir-r4\/v1\/ServiceRequest\/([^/]+)$/);
    if (put && req.method === 'PUT') {
      mock.srPut.push({ id: put[1], body: JSON.parse(body) });
      return json(200, JSON.parse(body));
    }
    if (p === '/fhir-r4/v1/ImagingStudy') {
      const acsn = String(u.searchParams.get('identifier') ?? '').split('|')[1];
      const sys = String(u.searchParams.get('identifier') ?? '').split('|')[0];
      if (!mock.isSiap || sys !== `http://sys-ids.kemkes.go.id/acsn/${ORG}`) return json(200, { resourceType: 'Bundle', type: 'searchset', total: 0 });
      return json(200, { resourceType: 'Bundle', total: 1, entry: [{ resource: { resourceType: 'ImagingStudy', id: `img-${acsn}`, numberOfSeries: 1, numberOfInstances: 1, modality: [{ code: 'CR' }] } }] });
    }
    // DICOMweb
    if (p === '/dicom/studies') {
      const acsn = u.searchParams.get('AccessionNumber');
      const uid = u.searchParams.get('StudyInstanceUID');
      if (!acsn?.startsWith('R') || (uid && uid !== mock.studyUid)) {
        res.writeHead(204);
        return res.end();
      }
      res.writeHead(200, { 'Content-Type': 'application/dicom+json' });
      return res.end(JSON.stringify(studiJson(acsn)));
    }
    if (p === `/dicom/studies/${mock.studyUid}/series`) return json(200, [{ '0020000E': { Value: [`${mock.studyUid}.1`] }, '00080060': { Value: ['CR'] }, '00200011': { Value: [1] } }]);
    if (p === `/dicom/studies/${mock.studyUid}/series/${mock.studyUid}.1/instances`) return json(200, [{ '00080018': { Value: [`${mock.studyUid}.1.1`] }, '00200013': { Value: [1] } }]);
    if (p === `/dicom/studies/${mock.studyUid}/series/${mock.studyUid}.1/instances/${mock.studyUid}.1.1/rendered`) {
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      return res.end(JPEG);
    }
    return json(404, { resourceType: 'OperationOutcome', issue: [{ diagnostics: `tiruan: ${req.method} ${p}` }] });
  });
}

async function setIntegrasi(kode, konfigurasi, rahasia) {
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  cfgLama[kode] = await queryOne('SELECT * FROM integrasi WHERE kode = ?', [kode]);
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, 1, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = 1, mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [kode, JSON.stringify(konfigurasi), rahasia ? encryptSecret(rahasia) : null],
  );
  invalidateIntegrasi(kode);
}

async function setup() {
  P = await import('../src/modules/penunjang/penunjang.service.js');
  IMG = await import('../src/modules/satusehat/imaging.service.js');
  const { buatServerMllp } = await import('../src/modules/hl7/mllp.js');
  const { createApp } = await import('../src/app.js');
  const { clearTokenCache } = await import('../src/modules/satusehat/satusehat.client.js');

  fhirSrv = http.createServer(handlerTiruan);
  await new Promise((r) => fhirSrv.listen(0, '127.0.0.1', r));
  fhirUrl = `http://127.0.0.1:${fhirSrv.address().port}`;
  mllpSrv = buatServerMllp({
    onPesan: (teks) => {
      mock.mllp.push(teks);
      return H.bangunAck(H.segmen(H.parseHl7(teks), 'MSH'), 'AA', 'OK');
    },
  });
  await new Promise((r) => mllpSrv.listen(0, '127.0.0.1', r));

  clearTokenCache();
  await setIntegrasi('SATUSEHAT', { auth_url: `${fhirUrl}/oauth2/v1`, base_url: `${fhirUrl}/fhir-r4/v1`, organization_id: ORG, client_id: `cid-${RUN}` }, { client_secret: 'rahasia' });
  await setIntegrasi('HL7_GATEWAY', { ris_host: '127.0.0.1', ris_port: mllpSrv.address().port, ris_app: 'MWL', sending_app: 'SIMRS', sending_facility: 'RSUJI', timeout_ms: 5000, adt_ris: true });
  await setIntegrasi('PACS', { dicomweb_url: `${fhirUrl}/dicom`, dicomweb_auth: 'none' });

  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  ids.admin = admin.id;
  cookies.admin = token(admin);
  const peran = await query("INSERT INTO peran (kode, nama, level, izin) VALUES (?, 'Uji B1 tanpa izin', 40, ?)", [RUN, JSON.stringify(['dashboard.lihat'])]);
  ids.peran.push(peran.insertId);
  const staf = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'Staf Uji B1', 'x', ?)", [RUN.toLowerCase(), peran.insertId]);
  ids.pengguna.push(staf.insertId);
  cookies.staf = token({ id: staf.insertId, token_versi: 0 });

  ids.unitRad = (await queryOne("SELECT id FROM unit WHERE jenis = 'RADIOLOGI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.unitLab = (await queryOne("SELECT id FROM unit WHERE jenis = 'LAB' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.poli = (await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  const rad = await queryOne("SELECT id, loinc, dicom_modalitas FROM layanan WHERE kategori = 'RADIOLOGI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
  ids.layanan.push({ id: rad.id, loinc: rad.loinc, dicom: rad.dicom_modalitas });
  ids.layananRad = rad.id;
  await query("UPDATE layanan SET loinc = '24648-8', dicom_modalitas = 'CR' WHERE id = ?", [rad.id]);
  ids.layananLab = (await queryOne("SELECT id FROM layanan WHERE kategori = 'LAB' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  const nk = await query("INSERT INTO nakes (kode, nama, profesi, ihs_id) VALUES (?, 'dr. Uji B1', 'DOKTER', 'N10000001')", [RUN]);
  ids.nakes.push(nk.insertId);
  const penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  const pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, ihs_number) VALUES (?, 'BUDI UJI B1', 'L', '1975-03-02', 'P02478375538')", [RUN.slice(-8)])).insertId;
  ids.pasien.push(pasien);
  const wna = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, kewarganegaraan, jenis_identitas_lain) VALUES (?, 'JOHN UJI B1', 'L', '1980-01-01', 'Malaysia', 'PASPOR')", [`W${RUN.slice(-7)}`])).insertId;
  ids.pasien.push(wna);
  ids.wna = wna;
  const kid = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, dokter_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, ?, 'DILAYANI', NOW())", [`${RUN}-1`, pasien, ids.poli, penjamin, nk.insertId])).insertId;
  ids.kunjungan.push(kid);
  ids.kunjunganWna = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'MENUNGGU', NOW())", [`${RUN}-2`, wna, ids.poli, penjamin])).insertId;
  ids.kunjungan.push(ids.kunjunganWna);
  // Encounter dianggap sudah terkirim saat pendaftaran (fase ENCOUNTER diuji di satusehat-siklus-e2e).
  await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, status_terkirim, kunjungan_id) VALUES ('kunjungan', ?, 'Encounter', ?, 'in-progress', ?)", [kid, `enc-${RUN}`, kid]);

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (siapP ??= setup());

async function orderRad({ terima = true } = {}) {
  const user = { id: ids.admin, nakesId: null };
  const o = await P.createOrder({ kunjungan_id: ids.kunjungan[0], jenis: 'RADIOLOGI', unit_tujuan_id: ids.unitRad, dokter_pengirim_id: ids.nakes[0], items: [ids.layananRad], prioritas: 'CITO', diagnosa_klinis: 'Suspek pneumonia' }, user);
  ids.order.push(o.id);
  if (terima) await P.terimaOrder(o.id, user);
  return o;
}

after(async () => {
  try {
    if (dbOk && siapP) {
      const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
      const kids = ids.kunjungan.length ? ids.kunjungan : [0];
      const ord = ids.order.length ? ids.order : [0];
      await query('DELETE FROM hl7_pesan WHERE order_id IN (?) OR kunjungan_id IN (?) OR pasien_id IN (?)', [ord, kids, ids.pasien.length ? ids.pasien : [0]]);
      await query('DELETE FROM satusehat_resource WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM satusehat_antrian WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM kunjungan_terkode WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM order_penunjang WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM tindakan WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?) OR pasien_id IN (?)', [kids, ids.pasien.length ? ids.pasien : [0]]).catch(() => null);
      await query('DELETE FROM kunjungan WHERE id IN (?)', [kids]);
      await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien.length ? ids.pasien : [0]]);
      if (ids.nakes.length) await query('DELETE FROM nakes WHERE id IN (?)', [ids.nakes]);
      if (ids.pengguna.length) await query('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
      if (ids.peran.length) await query('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
      for (const l of ids.layanan) await query('UPDATE layanan SET loinc = ?, dicom_modalitas = ? WHERE id = ?', [l.loinc ?? null, l.dicom ?? null, l.id]);
      for (const b of ids.barang) await query('UPDATE barang SET kfa_kode = ? WHERE id = ?', [b.kfa ?? null, b.id]);
      for (const [kode, lama] of Object.entries(cfgLama)) {
        if (lama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [lama.aktif, lama.mode, JSON.stringify(lama.konfigurasi), lama.rahasia, kode]);
        else await query('DELETE FROM integrasi WHERE kode = ?', [kode]);
        invalidateIntegrasi(kode);
      }
    }
  } finally {
    server?.close();
    fhirSrv?.close();
    mllpSrv?.close();
    await pool.end();
  }
});

// =============================================================================
test('N1-04: ACSN saat order → diterima → ORM ke MWL (OBR-18) + ServiceRequest ber-ACSN sebelum pemeriksaan', opts, async () => {
  await siap();
  const o = await orderRad({ terima: false });
  const item = await queryOne('SELECT id, acsn FROM order_penunjang_item WHERE order_id = ?', [o.id]);
  assert.match(item.acsn, /^R\d{13}$/);
  assert.ok(item.acsn.length <= 16);
  const detail = await P.getOrder(o.id);
  assert.equal(detail.items[0].accession, item.acsn, 'accession = ACSN (bukan nomor sementara)');
  const pantau0 = await queryOne('SELECT * FROM imaging_pantau WHERE order_item_id = ?', [item.id]);
  assert.equal(pantau0.sr_status, 'PENDING');
  assert.equal(pantau0.modalitas, 'CR');

  await P.terimaOrder(o.id, { id: ids.admin, nakesId: null });
  const p = await tunggu(() => queryOne("SELECT * FROM imaging_pantau WHERE order_item_id = ? AND sr_status = 'TERKIRIM' AND mwl_status = 'TERKIRIM'", [item.id]), 'SR & MWL terkirim');
  assert.match(p.sr_id, new RegExp(`^sr-${RUN}`));
  const sr = mock.sr.find((r) => r.identifier.some((i) => i.value === item.acsn));
  assert.ok(sr, 'ServiceRequest diterima server tiruan');
  assert.equal(sr.identifier[1].system, `http://sys-ids.kemkes.go.id/acsn/${ORG}`);
  assert.equal(sr.encounter.reference, `Encounter/enc-${RUN}`);
  assert.equal(sr.requester.reference, 'Practitioner/N10000001');
  assert.equal(sr.priority, 'stat');
  const orm = mock.mllp.find((t) => t.includes('ORM^O01') && t.includes(item.acsn));
  assert.ok(orm, 'ORM^O01 sampai di broker');
  const obr = H.segmen(H.parseHl7(orm), 'OBR');
  assert.equal(H.nilai(obr, 18), item.acsn);
  assert.equal(H.nilai(obr, 24), 'CR');
  assert.ok(await queryOne("SELECT 1 FROM satusehat_resource WHERE entitas = 'order_item' AND entitas_id = ? AND resource_type = 'ServiceRequest'", [item.id]));
  ids.pantauId = p.id;
  ids.itemRad = item.id;
  ids.orderRad = o.id;
});

test('N1-04: pantau ImagingStudy (belum datang → jadwal ulang; datang → DITERIMA); API order & izin', opts, async () => {
  await siap();
  assert.equal(await IMG.cekImagingStudy(ids.pantauId), 'MENUNGGU');
  const p1 = await queryOne('SELECT jumlah_cek, cek_berikut_at FROM imaging_pantau WHERE id = ?', [ids.pantauId]);
  assert.equal(p1.jumlah_cek, 1);
  assert.ok(p1.cek_berikut_at);
  mock.isSiap = true;
  const r = await api('admin', 'POST', `/satusehat/imaging/${ids.pantauId}/cek`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.is_status, 'DITERIMA');
  assert.equal(r.json.data.imagingstudy_id, `img-${(await queryOne('SELECT acsn FROM imaging_pantau WHERE id = ?', [ids.pantauId])).acsn}`);
  assert.equal(r.json.data.is_ringkas.modalitas[0], 'CR');
  assert.equal((await api('admin', 'POST', `/satusehat/imaging/${ids.pantauId}/cek`)).status, 409, 'sudah DITERIMA');
  assert.equal((await api('admin', 'POST', `/satusehat/imaging/${ids.pantauId}/kirim`)).status, 409, 'SR sudah terkirim');
  assert.equal((await api('admin', 'POST', '/satusehat/imaging/999999999/kirim')).status, 404);
  const ord = await api('admin', 'GET', `/satusehat/imaging/order/${ids.orderRad}`);
  assert.equal(ord.status, 200);
  assert.equal(ord.json.data[0].sr_status, 'TERKIRIM');
  assert.equal((await api('staf', 'GET', `/satusehat/imaging/order/${ids.orderRad}`)).status, 403);
  assert.equal((await api('staf', 'GET', '/satusehat/imaging')).status, 403);
  const daftar = await api('admin', 'GET', `/satusehat/imaging?q=${(await queryOne('SELECT acsn FROM imaging_pantau WHERE id = ?', [ids.pantauId])).acsn}`);
  assert.equal(daftar.json.data.length, 1);
  assert.equal((await api('admin', 'GET', '/satusehat/imaging?sr_status=SALAH')).status, 400);
});

test('N1-04: order radiologi dibatalkan setelah ServiceRequest terkirim → PUT status revoked + pemantauan berhenti', opts, async () => {
  await siap();
  const o = await orderRad();
  const item = await queryOne('SELECT id, acsn FROM order_penunjang_item WHERE order_id = ?', [o.id]);
  const p = await tunggu(() => queryOne("SELECT * FROM imaging_pantau WHERE order_item_id = ? AND sr_status = 'TERKIRIM'", [item.id]), 'SR terkirim');
  await P.batalOrder(o.id, 'Uji batal B1');
  const dicabut = await tunggu(() => queryOne('SELECT * FROM imaging_pantau WHERE id = ? AND sr_dicabut = 1', [p.id]), 'SR dicabut');
  assert.equal(dicabut.is_status, 'BATAL');
  const put = mock.srPut.find((x) => x.id === p.sr_id);
  assert.equal(put.body.status, 'revoked');
  assert.equal(put.body.id, p.sr_id);
  assert.equal((await api('admin', 'POST', `/satusehat/imaging/${p.id}/kirim`)).status, 409);
});

test('N2-39: proxy DICOMweb — studi per ACSN, seri, instance, JPEG rendered; studi asing ditolak; validasi', opts, async () => {
  await siap();
  const s = await api('admin', 'GET', `/penunjang/order/${ids.orderRad}/dicom`);
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.equal(s.json.data[0].studi[0].study_uid, mock.studyUid);
  const it = ids.itemRad;
  const se = await api('admin', 'GET', `/penunjang/order/${ids.orderRad}/dicom/${it}/series?study=${mock.studyUid}`);
  assert.equal(se.status, 200);
  const seriesUid = se.json.data[0].series_uid;
  const ins = await api('admin', 'GET', `/penunjang/order/${ids.orderRad}/dicom/${it}/instances?study=${mock.studyUid}&series=${seriesUid}`);
  assert.equal(ins.json.data[0].instance_uid, `${mock.studyUid}.1.1`);
  const img = await api('admin', 'GET', `/penunjang/order/${ids.orderRad}/dicom/${it}/rendered?study=${mock.studyUid}&series=${seriesUid}&instance=${mock.studyUid}.1.1`);
  assert.equal(img.status, 200);
  assert.equal(img.ct, 'image/jpeg');
  assert.deepEqual(img.buf, JPEG);
  assert.equal((await api('admin', 'GET', `/penunjang/order/${ids.orderRad}/dicom/${it}/series?study=1.2.3.999`)).status, 403, 'studi bukan milik ACSN item');
  assert.equal((await api('admin', 'GET', `/penunjang/order/${ids.orderRad}/dicom/${it}/series?study=../etc`)).status, 400);
  assert.equal((await api('admin', 'GET', `/penunjang/order/${ids.orderRad}/dicom/${it}/rendered?study=${mock.studyUid}&series=${seriesUid}&instance=x`)).status, 400);
  assert.equal((await api('staf', 'GET', `/penunjang/order/${ids.orderRad}/dicom`)).status, 403);
  const lab = await P.createOrder({ kunjungan_id: ids.kunjungan[0], jenis: 'LAB', unit_tujuan_id: ids.unitLab, items: [ids.layananLab], diagnosa_klinis: 'uji' }, { id: ids.admin });
  ids.order.push(lab.id);
  assert.equal((await api('admin', 'GET', `/penunjang/order/${lab.id}/dicom`)).status, 400);
  assert.equal((await api('admin', 'GET', '/penunjang/order/999999999/dicom')).status, 404);
});

test('N2-37: ADT keluar — A03 otomatis saat pulang, A08 manual, validasi event', opts, async () => {
  await siap();
  const kid = ids.kunjungan[0];
  const salah = await api('admin', 'POST', `/hl7/adt/kunjungan/${kid}`, { event: 'A03' });
  assert.equal(salah.status, 400, 'A03 sebelum pulang ditolak');
  assert.equal((await api('admin', 'POST', `/hl7/adt/kunjungan/${kid}`, { event: 'A01' })).status, 400, 'A01 hanya RI');
  assert.equal((await api('admin', 'POST', `/hl7/adt/kunjungan/${kid}`, { event: 'A99' })).status, 422);
  assert.equal((await api('staf', 'POST', `/hl7/adt/pasien/${ids.pasien[0]}`)).status, 403);
  assert.equal((await api('admin', 'POST', '/hl7/adt/pasien/999999999')).status, 404);
  const a08 = await api('admin', 'POST', `/hl7/adt/pasien/${ids.pasien[0]}`);
  assert.equal(a08.status, 200, JSON.stringify(a08.json));
  assert.equal(a08.json.data[0].status, 'TERKIRIM');
  const m08 = mock.mllp.find((t) => t.includes('ADT^A08') && t.includes(RUN.slice(-8)));
  assert.equal(H.nilai(H.segmen(H.parseHl7(m08), 'PV1'), 2), 'N');

  const { emitEvent } = await import('../src/core/events.js');
  await query("UPDATE kunjungan SET status = 'SELESAI', waktu_selesai = NOW() WHERE id = ?", [kid]);
  emitEvent('kunjungan.selesai', { kunjunganId: kid, jenis: 'RJ' });
  const row = await tunggu(() => queryOne("SELECT * FROM hl7_pesan WHERE kunjungan_id = ? AND tipe = 'ADT^A03' AND status NOT IN ('PENDING','PROSES')", [kid]), 'ADT A03 terkirim');
  assert.equal(row.status, 'TERKIRIM', row.error ?? '');
  assert.ok(!row.payload.includes('BUDI'), 'payload log tersamar');
  const msg = H.parseHl7(mock.mllp.find((t) => t.includes('ADT^A03') && t.includes(`${RUN}-1`)));
  assert.equal(H.nilai(H.segmen(msg, 'PV1'), 19), `${RUN}-1`);
  assert.ok(H.nilai(H.segmen(msg, 'PV1'), 45), 'PV1-45 waktu pulang');
  const daftar = await api('admin', 'GET', '/hl7/pesan?jenis_pesan=ADT');
  assert.ok(daftar.json.data.every((r) => r.tipe.startsWith('ADT')));
});

test('N1-05: dashboard kepatuhan 5 modul + daftar kekurangan; validasi & izin', opts, async () => {
  await siap();
  const hari = (await queryOne('SELECT DATE_FORMAT(NOW(), "%Y-%m-%d") AS d')).d;
  const r = await api('admin', 'GET', `/satusehat/kepatuhan?dari=${hari}&sampai=${hari}&unit_id=${ids.poli}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const enc = r.json.data.ringkasan.find((x) => x.modul === 'ENCOUNTER');
  assert.ok(enc.wajib >= 1);
  assert.ok(enc.terpenuhi >= 1, 'kunjungan uji ber-Encounter terhitung terpenuhi');
  assert.ok(Array.isArray(r.json.data.alarm));
  const k = await api('admin', 'GET', `/satusehat/kepatuhan/kekurangan?dari=${hari}&sampai=${hari}&q=${RUN}-1&modul=CONDITION`);
  assert.equal(k.status, 200);
  const baris = k.json.data.find((x) => x.no_registrasi === `${RUN}-1`);
  assert.ok(baris.kekurangan.some((x) => x.modul === 'CONDITION' && x.alasan.some((a) => /Belum ada diagnosis/.test(a))));
  assert.equal((await api('admin', 'GET', '/satusehat/kepatuhan?jenis=XX')).status, 422);
  assert.equal((await api('admin', 'GET', '/satusehat/kepatuhan?dari=2026-11-10&sampai=2026-11-01')).status, 400);
  assert.equal((await api('staf', 'GET', '/satusehat/kepatuhan')).status, 403);
});

test('N2-13: pasien tanpa NIK (WNA) — daftar per kategori, tindak lanjut, validasi, IHS tertahan', opts, async () => {
  await siap();
  const l = await api('admin', 'GET', `/satusehat/pasien-tanpa-nik?kategori=WNA&q=JOHN UJI B1`);
  assert.equal(l.status, 200);
  const row = l.json.data.find((x) => x.pasien_id === ids.wna);
  assert.equal(row.kategori, 'WNA');
  assert.equal(row.otomatis, false);
  assert.equal((await api('admin', 'PUT', `/satusehat/pasien-tanpa-nik/${ids.wna}`, { status: 'SALAH' })).status, 422);
  assert.equal((await api('admin', 'PUT', `/satusehat/pasien-tanpa-nik/${ids.wna}`, { status: 'DIAJUKAN', catatan: 'paspor A1234567' })).status, 400, 'nomor paspor tidak boleh di catatan');
  assert.equal((await api('admin', 'PUT', '/satusehat/pasien-tanpa-nik/999999999', { status: 'DIAJUKAN' })).status, 404);
  assert.equal((await api('staf', 'PUT', `/satusehat/pasien-tanpa-nik/${ids.wna}`, { status: 'DIAJUKAN' })).status, 403);
  const ok = await api('admin', 'PUT', `/satusehat/pasien-tanpa-nik/${ids.wna}`, { status: 'DIAJUKAN', catatan: 'Tiket helpdesk SS-778' });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.data.status, 'DIAJUKAN');
  // Pratinjau: prasyarat Encounter memakai alasan WNA (data ditahan, tidak dikirim).
  const pr = await api('admin', 'GET', `/satusehat/kunjungan/${ids.kunjunganWna}/pratinjau`);
  assert.equal(pr.status, 200);
  assert.ok(pr.json.data.ENCOUNTER.missing.some((m) => /WNA tanpa NIK/.test(m)));
});

test('N2-09: penilaian risiko terkode (validasi) → pratinjau fase KLINIS_LANJUT memuat RiskAssessment', opts, async () => {
  await siap();
  const kid = ids.kunjunganWna; // kunjungan masih aktif
  const risiko = await queryOne("SELECT id FROM terminologi WHERE subset = 'RISIKO' AND kode = '443749004'");
  const luaran = await queryOne("SELECT id FROM terminologi WHERE subset = 'RISIKO_LUARAN' AND kode = '429098002'");
  const keluhan = await queryOne("SELECT id FROM terminologi WHERE subset = 'KELUHAN' ORDER BY id LIMIT 1");
  assert.equal((await api('admin', 'POST', `/satusehat/klinis/kunjungan/${kid}`, { jenis: 'PENILAIAN_RISIKO', terminologi_id: risiko.id })).status, 422, 'tingkat risiko wajib');
  assert.equal((await api('admin', 'POST', `/satusehat/klinis/kunjungan/${kid}`, { jenis: 'PENILAIAN_RISIKO', terminologi_id: keluhan.id, kualitatif: 'high' })).status, 400, 'subset salah');
  assert.equal((await api('admin', 'POST', `/satusehat/klinis/kunjungan/${kid}`, { jenis: 'TUJUAN_PERAWATAN', terminologi_id: risiko.id, kualitatif: 'high' })).status, 422, 'kualitatif hanya penilaian risiko');
  assert.equal((await api('admin', 'POST', `/satusehat/klinis/kunjungan/${kid}`, { jenis: 'PENILAIAN_RISIKO', terminologi_id: risiko.id, luaran_terminologi_id: keluhan.id, kualitatif: 'high' })).status, 400, 'luaran bukan subset RISIKO_LUARAN');
  const ok = await api('admin', 'POST', `/satusehat/klinis/kunjungan/${kid}`, { jenis: 'PENILAIAN_RISIKO', terminologi_id: risiko.id, luaran_terminologi_id: luaran.id, kualitatif: 'high', teks: 'Padua 5' });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  const list = await api('admin', 'GET', `/satusehat/klinis/kunjungan/${kid}`);
  const t = list.json.data.find((x) => x.jenis === 'PENILAIAN_RISIKO');
  assert.equal(t.kualitatif, 'high');
  assert.equal(t.luaran_kode, '429098002');
  // Pratinjau: pasien WNA → fase ditahan dengan alasan identitas (tidak dikirim).
  const pr = await api('admin', 'GET', `/satusehat/kunjungan/${kid}/pratinjau`);
  assert.ok(pr.json.data.KLINIS_LANJUT.missing.some((m) => /WNA/.test(m)));
  // Kunjungan pasien ber-IHS dengan Encounter → bundle memuat RiskAssessment.
  await query(
    `INSERT INTO kunjungan_terkode (kunjungan_id, jenis, sistem, kode, display, luaran_kode, luaran_display, kualitatif, waktu, nakes_id)
     VALUES (?, 'PENILAIAN_RISIKO', 'SNOMED', '443749004', 'Assessment of risk of venous thromboembolism', '429098002', 'Thromboembolism of vein', 'moderate', NOW(), ?)`,
    [ids.kunjungan[0], ids.nakes[0]],
  );
  const pr2 = await api('admin', 'GET', `/satusehat/kunjungan/${ids.kunjungan[0]}/pratinjau`);
  const ra = pr2.json.data.KLINIS_LANJUT.bundle.entry.find((e) => e.resource.resourceType === 'RiskAssessment').resource;
  assert.equal(ra.prediction[0].qualitativeRisk.coding[0].code, 'moderate');
  assert.equal(ra.encounter.reference, `Encounter/enc-${RUN}`);
});

test('N2-14: pencarian KFA alkes (product_type=alkes) & mapping barang-alkes hanya untuk ALKES/BMHP', opts, async () => {
  await siap();
  const r = await api('admin', 'GET', '/satusehat/kfa?q=kasa&jenis=alkes');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.data.map((x) => x.value), ['83000001'], 'kode "/" dibuang');
  assert.equal(mock.kfa.at(-1).product_type, 'alkes');
  await api('admin', 'GET', '/satusehat/kfa?q=paracetamol');
  assert.equal(mock.kfa.at(-1).product_type, 'farmasi');
  assert.equal((await api('admin', 'GET', '/satusehat/kfa?q=kasa&jenis=obatku')).status, 400);
  const obat = await queryOne("SELECT id, kfa_kode FROM barang WHERE jenis = 'OBAT' AND aktif = 1 AND deleted_at IS NULL LIMIT 1");
  assert.equal((await api('admin', 'PUT', `/satusehat/mapping/barang-alkes/${obat.id}`, { kode: '83000001' })).status, 404, 'obat tidak boleh dipetakan lewat barang-alkes');
  const alkes = await queryOne("SELECT id, kfa_kode FROM barang WHERE jenis IN ('ALKES','BMHP') AND aktif = 1 AND deleted_at IS NULL LIMIT 1");
  if (alkes) {
    ids.barang.push({ id: alkes.id, kfa: alkes.kfa_kode });
    const put = await api('admin', 'PUT', `/satusehat/mapping/barang-alkes/${alkes.id}`, { kode: '83000001' });
    assert.equal(put.status, 200);
    const daftar = await api('admin', 'GET', '/satusehat/mapping/barang-alkes?q=' + encodeURIComponent((await queryOne('SELECT kode FROM barang WHERE id = ?', [alkes.id])).kode));
    assert.equal(daftar.json.data[0].kode_map, '83000001');
  }
});
