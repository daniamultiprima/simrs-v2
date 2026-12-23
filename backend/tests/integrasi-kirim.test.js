/**
 * PENGIRIMAN INTEGRASI KELUAR — format & pemicu (tanpa jaringan luar).
 *
 * 1. Kesesuaian pembentuk payload (bpjs.payload.js) dengan validator katalog yang dipakai
 *    server tiruan scripts/mock-integrasi (validasi.js) — satu sumber aturan format.
 * 2. Pengalihan uji lokal (core/url-guard.js#alihkanUjiLokal) hanya DEV/QA; ditolak di produksi.
 * 3. Perbaikan hasil uji ujung-ke-ujung (Nov 2026):
 *    - estimasidilayani Antrean RS tidak sebelum waktu daftar (pendaftaran setelah jam mulai praktik)
 *    - kode MPDN = penyebab pemicu (O…/P…), bukan diagnosis primer
 *    - SATUSEHAT TINDAK_LANJUT: tanggal kontrol dari dialog pulang + tanpa ServiceRequest kontrol ganda
 * 4. E2E (butuh DB uji, dilewati otomatis bila DB tak terjangkau) dengan server tiruan sebagai proses anak:
 *    daftar RJ JKN → /antrean/add + TaskID 3 · draf SEP memakai HAK kelas peserta dari VClaim ·
 *    surat kontrol/SPRI tidak terbit ganda · data susulan SATUSEHAT diantrekan ulang.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji node --test tests/integrasi-kirim.test.js
 */
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.NODE_ENV = 'test';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');
const PL = await import('../src/modules/bpjs/bpjs.payload.js');
const V = await import('../scripts/mock-integrasi/validasi.js');
const { urlTiruanLokal, alihkanUjiLokal } = await import('../src/core/url-guard.js');
const { kodeMpdn } = await import('../src/modules/surveilans/surveilans.rules.js');
const { buildTindakLanjut } = await import('../src/modules/satusehat/bundle.builder.js');

const USER = { nama: 'Petugas Uji', username: 'uji' };

// =============================================================================
// 1. Payload BPJS ↔ validator katalog server tiruan
// =============================================================================
const SEP = {
  noKartu: '0001234567890', tglSep: '2026-11-04', ppkPelayanan: '0301R011', jnsPelayanan: '2',
  klsRawat: { klsRawatHak: '3', klsRawatNaik: '', pembiayaan: '', penanggungJawab: '' },
  noMR: '000123', rujukan: { asalRujukan: '1', tglRujukan: '2026-10-20', noRujukan: '0301U0011026P000123', ppkRujukan: '0301U001' },
  catatan: '', diagAwal: 'i10', poli: { tujuan: 'int', eksekutif: '0' }, cob: { cob: '0' }, katarak: { katarak: '0' },
  jaminan: { lakaLantas: '0', noLP: '', penjamin: { tglKejadian: '', keterangan: '', suplesi: { suplesi: '0', noSepSuplesi: '', lokasiLaka: { kdPropinsi: '', kdKabupaten: '', kdKecamatan: '' } } } },
  tujuanKunj: '0', flagProcedure: '', kdPenunjang: '', assesmentPel: '', skdp: { noSurat: '', kodeDPJP: '' }, dpjpLayan: '31574', noTelp: '0812-3456-7890',
};
const cekVclaim = (key, body) => [...V.cocokBentuk(body, V.SPEK_VCLAIM[key]), ...V.semuaString(body)];

test('VClaim: SEP insert/update/hapus/updtglplg, SPRI, kontrol, PRB, LPK lolos validator katalog', () => {
  assert.deepEqual(cekVclaim('POST /SEP/2.0/insert', PL.sepInsertBody(SEP, USER)), []);
  assert.deepEqual(cekVclaim('PUT /SEP/2.0/update', PL.sepUpdateBody('0301R0111126V000001', SEP, USER)), []);
  assert.deepEqual(cekVclaim('DELETE /SEP/2.0/delete', PL.sepDeleteBody('0301R0111126V000001', USER)), []);
  assert.deepEqual(cekVclaim('PUT /SEP/2.0/updtglplg', PL.sepTglPulangBody('X1', { statusPulang: '4', noSuratMeninggal: 'SK/1', tglMeninggal: '2026-11-04', tglPulang: '2026-11-04' }, USER)), []);
  assert.deepEqual(cekVclaim('POST /RencanaKontrol/InsertSPRI', PL.spriBody({ noKartu: '0001234567890', kodeDokter: '31574', poliKontrol: 'int', tglRencanaKontrol: '2026-11-04' }, USER)), []);
  const k = PL.rencanaKontrolReq({ noSEP: 'S1', kodeDokter: '31574', poliKontrol: 'int', tglRencanaKontrol: '2026-11-18' }, USER);
  assert.deepEqual(cekVclaim(`POST ${k.path}`, k.body), []);
  const prb = PL.prbBody({ noSep: 'S1', noKartu: '0001234567890', alamat: 'Jl. Uji', email: '', programPRB: '02', kodeDPJP: '31574', keterangan: '', saran: '', obat: [{ kdObat: '12345', signa1: 1, signa2: 1, jmlObat: 30 }] }, USER);
  assert.deepEqual(cekVclaim('POST /PRB/insert', prb), []);
  const lpk = PL.lpkBody({ noSep: 'S1', tglMasuk: '2026-11-01', tglKeluar: '2026-11-04', poli: { poli: 'int' }, diagnosa: [{ kode: 'i10', level: '1' }], procedure: [{ kode: '89.52' }], DPJP: '31574' }, USER);
  assert.deepEqual(cekVclaim('POST /LPK/insert', lpk), []);
});

test('Validator mendeteksi pelanggaran (angka bukan string, kunci asing, tanggal salah)', () => {
  const b = PL.sepInsertBody(SEP, USER);
  b.request.t_sep.jnsPelayanan = 2;
  b.request.t_sep.tglSep = '04-11-2026';
  b.request.t_sep.noLPx = '';
  const m = cekVclaim('POST /SEP/2.0/insert', b);
  assert.ok(m.some((x) => /tglSep/.test(x)));
  assert.ok(m.some((x) => /jnsPelayanan: harus string/.test(x)));
  assert.ok(m.some((x) => /noLPx: kunci tidak ada/.test(x)));
});

test('Antrean RS: add / updatewaktu / farmasi / jadwal lolos validator (angka bertipe number, waktu ms)', () => {
  const k = { tanggal: '2026-11-04', kode_poli: 'INT', nama_poli: 'Poli Dalam', kode_dokter: '31574', nama_dokter: 'dr. A', no_kartu: '0001234567890', nik: '3171011705800001', no_hp: '0812-1111-2222', no_rm: '000123', is_pasien_baru: 0, cara_masuk: 'RUJUKAN_FKTP', no_rujukan: 'R1', kode: 'B-003', nomor: 3, penjamin_jenis: 'BPJS' };
  const add = PL.antreanAddBody(k, { jam_mulai: '08:00:00', jam_selesai: '12:00:00', kuota: 30, kuota_jkn: 20 }, { jkn: 3, non: 1 }, '20261104INT3003');
  assert.deepEqual([...V.cocokBentuk(add, V.SPEK_ANTREAN['POST /antrean/add']), ...V.cekAngkaAntrean('/antrean/add', add)], []);
  const uw = PL.updateWaktuBody({ kodeBooking: 'KB', taskId: 5, waktu: new Date('2026-11-04T09:00:00Z'), jenisResep: 'Non racikan' });
  assert.deepEqual([...V.cocokBentuk(uw, V.SPEK_ANTREAN['POST /antrean/updatewaktu']), ...V.cekAngkaAntrean('/antrean/updatewaktu', uw)], []);
  const fa = PL.antreanFarmasiBody({ kodeBooking: 'KB', jenisResep: 'Racikan', nomorAntrean: '4' });
  assert.deepEqual([...V.cocokBentuk(fa, V.SPEK_ANTREAN['POST /antrean/farmasi/add']), ...V.cekAngkaAntrean('/antrean/farmasi/add', fa)], []);
  const jd = PL.jadwalDokterBody({ kodePoli: 'INT', kodeDokter: '31574', jadwal: [{ hari: 1, jam_mulai: '08:00:00', jam_selesai: '12:00:00' }] });
  assert.deepEqual(V.cocokBentuk(jd, V.SPEK_ANTREAN['POST /jadwaldokter/updatejadwaldokter']), []);
});

test('Aplicares & Apotek Online lolos validator (string angka / tanggal-jam)', () => {
  assert.deepEqual(V.cocokBentuk(PL.aplicaresBedBody({ kode_kelas: 'KL1', kode_ruang: 'MAW-K1', nama_ruang: 'Mawar Kelas 1', kapasitas: 10, tersedia: 3 }), V.SPEK_APLICARES), []);
  const r = PL.apotekResepBody({ tglSjp: '2026-11-04 10:00:00', noSep: 'S1', poliBpjs: 'int', jenisObat: '2', noResep: '000123', user: USER, tglResep: '2026-11-04 09:00:00', tglPelayanan: '2026-11-04 10:00:00', kodeDokter: '31574' });
  assert.deepEqual(V.cocokBentuk(r, V.SPEK_APOTEK['POST /sjpresep/v3/insert']), []);
  const o = PL.apotekObatBody({ noSjp: 'SJP1', noResep: '00123', kodeObat: '12345678', namaObat: 'Amlodipine', signa1: 1, signa2: 1, jumlah: 23, hari: 23 });
  assert.deepEqual(V.cocokBentuk(o, V.SPEK_APOTEK['POST /obatnonracikan/v3/insert']), []);
});

test('Header BPJS: validator memeriksa HMAC X-signature, timestamp & user_key', async () => {
  const { makeSignature } = await import('../src/modules/bpjs/bpjs.crypto.js');
  const ts = String(Math.floor(Date.now() / 1000));
  const kred = { consId: '90001', secret: 's3cret', userKey: 'uk' };
  const h = { 'x-cons-id': '90001', 'x-timestamp': ts, 'x-signature': makeSignature('90001', 's3cret', ts), user_key: 'uk', 'content-type': 'Application/x-www-form-urlencoded' };
  assert.deepEqual(V.cekHeaderBpjs(h, kred, { userKey: 'wajib', contentType: 'form', method: 'POST' }), []);
  assert.ok(V.cekHeaderBpjs({ ...h, 'x-signature': 'salah' }, kred, { method: 'POST' }).some((m) => /X-signature/.test(m)));
  assert.ok(V.cekHeaderBpjs({ ...h, 'content-type': 'application/json' }, kred, { method: 'POST' }).some((m) => /Content-Type/.test(m)));
});

test('FHIR validator: UTC, referensi urn:uuid harus ada, tanpa null/string kosong', () => {
  const enc = { resourceType: 'Encounter', id: 'e1', identifier: [{ system: 'http://sys-ids.kemkes.go.id/encounter/100', value: 'RJ-1' }], status: 'finished', class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB' }, subject: { reference: 'Patient/P1' }, participant: [{ individual: { reference: 'Practitioner/N1' } }], period: { start: '2026-11-04T01:00:00+00:00', end: '2026-11-04T02:00:00+00:00' }, location: [{ location: { reference: 'Location/L1' } }], statusHistory: [{ status: 'finished', period: { start: '2026-11-04T01:00:00+00:00' } }], serviceProvider: { reference: 'Organization/100' } };
  assert.deepEqual(V.cekFhir('PUT', '/Encounter/e1', enc, '100'), []);
  const buruk = V.cekFhir('POST', '', { resourceType: 'Bundle', type: 'transaction', entry: [{ fullUrl: 'urn:uuid:00000000-0000-4000-8000-000000000001', request: { method: 'POST', url: 'Condition' }, resource: { resourceType: 'Condition', subject: { reference: 'Patient/P1' }, encounter: { reference: 'urn:uuid:00000000-0000-4000-8000-000000000009' }, code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10', code: 'I10' }] }, clinicalStatus: { text: '' }, category: [{ text: 'x' }], recordedDate: '2026-11-04T08:00:00+07:00', note: null } }] }, '100');
  assert.ok(buruk.some((m) => /tidak ada di fullUrl/.test(m)));
  assert.ok(buruk.some((m) => /UTC/.test(m)));
  assert.ok(buruk.some((m) => /null/.test(m)));
  assert.ok(buruk.some((m) => /string kosong/.test(m)));
});

// =============================================================================
// 2. Pengalihan uji lokal — hanya DEV/QA
// =============================================================================
test('url-guard: alihkanUjiLokal hanya aktif dengan flag, non-produksi, loopback, host provider terdaftar', () => {
  const dev = { INTEGRASI_IZINKAN_LOKAL: 'true', INTEGRASI_TIRUAN_URL: 'http://127.0.0.1:4990', NODE_ENV: 'development' };
  assert.equal(urlTiruanLokal(dev), 'http://127.0.0.1:4990');
  assert.equal(alihkanUjiLokal('https://api.sandbox.midtrans.com/v2/charge?x=1', dev), 'http://127.0.0.1:4990/__host/api.sandbox.midtrans.com/v2/charge?x=1');
  assert.equal(alihkanUjiLokal('https://api.stripe.com/v1/balance', dev), 'http://127.0.0.1:4990/__host/api.stripe.com/v1/balance');
  // host di luar daftar tidak dialihkan
  assert.equal(alihkanUjiLokal('https://evil.example.com/x', dev), 'https://evil.example.com/x');
  // tanpa flag / produksi / bukan loopback / ada path → tidak aktif
  assert.equal(alihkanUjiLokal('https://api.xendit.co/sessions', { ...dev, INTEGRASI_IZINKAN_LOKAL: 'false' }), 'https://api.xendit.co/sessions');
  assert.equal(alihkanUjiLokal('https://api.xendit.co/sessions', { ...dev, NODE_ENV: 'production' }), 'https://api.xendit.co/sessions');
  assert.equal(urlTiruanLokal({ ...dev, INTEGRASI_TIRUAN_URL: 'http://10.0.0.5:4990' }), null);
  assert.equal(urlTiruanLokal({ ...dev, INTEGRASI_TIRUAN_URL: 'http://127.0.0.1:4990/x' }), null);
  assert.equal(urlTiruanLokal({ ...dev, INTEGRASI_TIRUAN_URL: 'http://user:pw@127.0.0.1:4990' }), null);
});

test('config/env: INTEGRASI_IZINKAN_LOKAL=true ditolak saat NODE_ENV=production (proses berhenti)', () => {
  const rahasia = 'x'.repeat(40);
  const r = spawnSync(process.execPath, ['-e', "import('./src/config/env.js').then(() => console.log('MULAI'))"], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: 'production', INTEGRASI_IZINKAN_LOKAL: 'true', APP_KEY: rahasia, JWT_ACCESS_SECRET: rahasia, JWT_REFRESH_SECRET: rahasia },
    encoding: 'utf8',
  });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /INTEGRASI_IZINKAN_LOKAL/);
  assert.doesNotMatch(r.stdout, /MULAI/);
});

// =============================================================================
// 3. Perbaikan format/isi
// =============================================================================
test('Antrean add: estimasidilayani tidak sebelum waktu daftar bila mendaftar setelah jam mulai praktik', () => {
  const k = { tanggal: '2026-11-04', kode_poli: 'INT', kode_dokter: '1', nomor: 1, kode: 'A-001', penjamin_jenis: 'UMUM' };
  const j = { jam_mulai: '08:00:00', jam_selesai: '23:00:00', kuota: 10, kuota_jkn: 5 };
  const sekarang = new Date('2026-11-04T19:00:30').getTime();
  const b = PL.antreanAddBody(k, j, { jkn: 0, non: 1 }, 'KB', 10, sekarang);
  assert.equal(b.estimasidilayani, new Date('2026-11-04T19:01:00').getTime(), 'dibulatkan ke menit berikutnya');
  // hari lain (booking ke depan) → rumus jam mulai + antrean
  const besok = PL.antreanAddBody({ ...k, tanggal: '2026-11-05', nomor: 3 }, j, { jkn: 0, non: 1 }, 'KB', 10, sekarang);
  assert.equal(besok.estimasidilayani, new Date('2026-11-05T08:00:00').getTime() + 20 * 60_000);
});

test('MPDN: kode dilaporkan = penyebab pemicu (O… ibu, P… neonatal), bukan sekadar diagnosis primer', () => {
  assert.equal(kodeMpdn('IBU', ['A15.0', 'O72.1']), 'O72.1');
  assert.equal(kodeMpdn('IBU', ['Z34.0']), 'Z34.0');
  assert.equal(kodeMpdn('NEONATAL', ['J18.9', 'P07.3']), 'P07.3');
  assert.equal(kodeMpdn('NEONATAL', ['J18.9']), 'J18.9');
  assert.equal(kodeMpdn('IBU', []), null);
});

const dataTl = (extra = {}) => ({
  kunjungan: { id: 7, no_registrasi: 'RJ-20261104-0007', jenis: 'RJ', status: 'SELESAI', waktu_daftar: '2026-11-04 08:00:00', waktu_mulai: '2026-11-04 08:10:00', waktu_selesai: '2026-11-04 09:00:00', cara_pulang: 'KONTROL', keadaan_pulang: 'MEMBAIK', catatan: 'Kontrol ulang: 2026-11-11' },
  pasien: { id: 5, ihs: 'P1', nama: 'BUDI' },
  dokter: { id: 2, ihs: 'N1', nama: 'dr. A' },
  diagnosa: [{ id: 20, kode: 'I10', nama: 'Hipertensi', tipe: 'PRIMER' }],
  tindakLanjut: { rawatInap: null, spri: [], kontrol: [], rujukan: [] },
  ...extra,
});
const ctxTl = (extra = {}) => ({ orgId: '100', encounterId: 'enc-1', sent: new Set(['diagnosa:20:Condition']), sentIds: new Map([['diagnosa:20:Condition', 'cond-20']]), ...extra });

test('SATUSEHAT TINDAK_LANJUT: tanggal kontrol dari dialog pulang (pasien non-BPJS tanpa resume)', () => {
  const { bundle } = buildTindakLanjut(dataTl(), ctxTl());
  const sr = bundle.entry.map((e) => e.resource);
  assert.equal(sr.length, 1);
  assert.equal(sr[0].code.coding[0].code, '185389009');
  assert.equal(sr[0].occurrenceDateTime, '2026-11-10T17:00:00+00:00');
  assert.deepEqual(V.cekFhir('POST', '', bundle, '100'), []);
});

test('SATUSEHAT TINDAK_LANJUT: surat kontrol BPJS yang terbit SETELAH SR kontrol terkirim tidak dikirim lagi (tanpa ganda)', () => {
  const kontrol = [{ id: 3, nomor: '0301R0011125K000001', tanggal: '2026-11-11', poli: 'INT', created_at: '2026-11-04 09:05:00' }];
  // belum ada yang terkirim → surat kontrol dipakai (bukan tanggal catatan)
  const awal = buildTindakLanjut(dataTl({ tindakLanjut: { rawatInap: null, spri: [], kontrol, rujukan: [] } }), ctxTl());
  assert.equal(awal.bundle.entry.length, 1);
  assert.equal(awal.bundle.entry[0].resource.identifier[0].value, '0301R0011125K000001');
  // SR kontrol dari dialog pulang sudah terkirim → tidak ada SR kedua
  const sent = new Set(['diagnosa:20:Condition', 'kunjungan_kontrol:7:ServiceRequest']);
  const susulan = buildTindakLanjut(dataTl({ tindakLanjut: { rawatInap: null, spri: [], kontrol, rujukan: [] } }), ctxTl({ sent }));
  assert.equal(susulan.bundle, null);
});

// =============================================================================
// 4. E2E: aplikasi nyata + server tiruan (proses anak) + DB uji
// =============================================================================
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
let mock = null;
let base = null;
let server = null;
let cookie = null;
const KODES = ['BPJS_VCLAIM', 'BPJS_ANTREAN', 'SATUSEHAT'];
let backup = [];
const pulih = [];

before(async () => {
  if (!dbOk) return;
  mock = spawn(process.execPath, ['scripts/mock-integrasi/server.js', '--port', '0', '--smtp', '0'], { cwd: ROOT, env: { ...process.env, MOCK_LOG: '' } });
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('server tiruan tidak siap')), 15_000);
    mock.stdout.on('data', (c) => {
      buf += c;
      const m = /SIAP http=(\d+)/.exec(buf);
      if (m) {
        clearTimeout(t);
        resolve(Number(m[1]));
      }
    });
  });
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  try {
    if (dbOk) {
      for (const r of backup) {
        await query('REPLACE INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [r.kode, r.aktif, r.mode, JSON.stringify(r.konfigurasi ?? {}), r.rahasia]);
      }
      for (const k of KODES) if (!backup.some((b) => b.kode === k)) await query('DELETE FROM integrasi WHERE kode = ?', [k]);
      for (const fn of pulih.reverse()) await fn().catch(() => {});
      (await import('../src/core/integrasi.js')).invalidateIntegrasi();
    }
  } finally {
    server?.close();
    mock?.kill();
    await pool.end().catch(() => {});
  }
});

const rekam = async (dari = 0) => (await fetch(`${base}/__log?dari=${dari}`)).json();
const nomor = async () => (await (await fetch(`${base}/__nomor`)).json()).nomor;
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, p, body) {
  const r = await fetch(`http://127.0.0.1:${server.address().port}/api/v1${p}`, {
    method,
    headers: { Cookie: cookie, 'X-Requested-With': 'simrs', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}

test('E2E: daftar RJ JKN → /antrean/add & TaskID 3 terkirim; draf SEP memakai hak kelas peserta; surat kontrol & SPRI tidak ganda', async (t) => {
  if (!dbOk) return t.skip('DB uji tidak terjangkau');
  const unit = await queryOne("SELECT id, kode_bpjs FROM unit WHERE jenis = 'POLI' AND aktif = 1 AND deleted_at IS NULL AND kode_bpjs IS NOT NULL ORDER BY id LIMIT 1");
  const dokter = await queryOne("SELECT id, kode_bpjs FROM nakes WHERE profesi IN ('DOKTER','DOKTER_SPESIALIS') AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
  const pj = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND aktif = 1 AND deleted_at IS NULL LIMIT 1");
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  if (!unit || !dokter || !pj || !admin) return t.skip('data master (poli ber-kode BPJS, dokter, penjamin BPJS, super admin) tidak ada');
  if (!dokter.kode_bpjs) {
    await query('UPDATE nakes SET kode_bpjs = ? WHERE id = ?', ['77001', dokter.id]);
    pulih.push(() => query('UPDATE nakes SET kode_bpjs = NULL WHERE id = ?', [dokter.id]));
  }

  // Integrasi → server tiruan (cadangan dipulihkan di after()).
  backup = await query('SELECT kode, aktif, mode, konfigurasi, rahasia FROM integrasi WHERE kode IN (?)', [KODES]);
  const { encryptSecret } = await import('../src/core/vault.js');
  const simpan = (kode, aktif, konfigurasi, rahasia) =>
    query('REPLACE INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [kode, aktif, 'DEV', JSON.stringify(konfigurasi), encryptSecret(rahasia)]);
  await simpan('BPJS_VCLAIM', 1, { base_url: `${base}/vclaim-rest`, kode_ppk: '0301R001', cons_id: '90001' }, { secret_key: 'tiruan-rahasia-bpjs', user_key: 'tiruan-uk-vclaim' });
  await simpan('BPJS_ANTREAN', 1, { base_url: `${base}/antreanrs` }, { user_key: 'tiruan-uk-antrean' });
  await simpan('SATUSEHAT', 0, {}, {});
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  invalidateIntegrasi();

  const jwt = (await import('jsonwebtoken')).default;
  const { env } = await import('../src/config/env.js');
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));

  const s = String(Date.now()).slice(-6);
  const NIK = `317101170580${s.slice(-4)}`;
  const NOKA = `000${String(Date.now()).slice(-10)}`;
  const p = await api('POST', '/pasien', { nik: NIK, no_bpjs: NOKA, nama: `TESTKIRIM ${s}`.replace(/\d/g, 'X'), jenis_kelamin: 'L', tanggal_lahir: '1980-05-17', no_hp: '081234567890', alamat: 'Jl. Uji', penjamin_id: pj.id });
  assert.equal(p.status, 201, JSON.stringify(p.error));
  pulih.push(() => query('UPDATE pasien SET deleted_at = NOW() WHERE id = ?', [p.data.id]));

  // Regresi kelaparan antrean: > 200 baris task tertunda TANPA kode booking (mis. poli belum dipetakan BPJS)
  // dulu menempati LIMIT 200 terdepan prosesAntreanTask → TaskID kunjungan baru tidak pernah terambil.
  const penyumbat = await query(
    `INSERT INTO kunjungan_waktu (kunjungan_id, antrean_id, task_id, waktu)
     SELECT NULL, NULL, 1, NOW(3) FROM (SELECT 1 FROM information_schema.COLUMNS LIMIT 250) x`,
  );
  const idPenyumbat = penyumbat.insertId;
  pulih.push(() => query('DELETE FROM kunjungan_waktu WHERE kunjungan_id IS NULL AND id BETWEEN ? AND ?', [idPenyumbat, idPenyumbat + 249]));

  const n0 = await nomor();
  const k = await api('POST', '/kunjungan', { pasien_id: p.data.id, jenis: 'RJ', unit_id: unit.id, dokter_id: dokter.id, penjamin_id: pj.id, cara_masuk: 'RUJUKAN_FKTP', no_rujukan: '0101R0011001P000001', no_kartu: NOKA, abaikan_kuota: true });
  assert.equal(k.status, 201, JSON.stringify(k.error));
  const kid = k.data.id;
  pulih.push(() => query("UPDATE kunjungan SET status = 'BATAL' WHERE id = ?", [kid]));
  pulih.push(() => query("UPDATE bpjs_dokumen SET status = 'DIHAPUS' WHERE kunjungan_id = ?", [kid]));
  let log = [];
  for (let i = 0; i < 20 && !log.some((r) => r.path === '/antrean/updatewaktu'); i++) {
    await tunggu(250);
    log = await rekam(n0);
  }
  const add = log.find((r) => r.path === '/antrean/add');
  assert.ok(add, 'antrean/add terkirim saat pendaftaran');
  assert.deepEqual(add.masalah, []);
  const t3 = log.find((r) => r.path === '/antrean/updatewaktu');
  assert.equal(t3?.body.taskid, 3);
  assert.equal(t3.body.kodebooking, add.body.kodebooking);
  assert.deepEqual(t3.masalah, []);
  assert.ok(add.body.estimasidilayani >= Date.now() - 120_000 || add.body.tanggalperiksa > new Date().toISOString().slice(0, 10), 'estimasi tidak di masa lalu');

  // Draf SEP: hak kelas dari VClaim (peserta kelas 2), bukan default "3".
  await fetch(`${base}/__atur`, { method: 'POST', body: JSON.stringify({ hakKelas: '2' }) });
  const draft = await api('GET', `/bpjs/sep/draft/${kid}`);
  assert.equal(draft.status, 200);
  assert.equal(draft.data.klsRawat.klsRawatHak, '2');
  const { _info, ...d } = draft.data;
  void _info;
  d.rujukan = { ...d.rujukan, tglRujukan: d.rujukan.tglRujukan || '2026-10-30', ppkRujukan: d.rujukan.ppkRujukan || '0101R001' };
  d.diagAwal ||= 'I10';
  const n1 = await nomor();
  const sep = await api('POST', '/bpjs/sep', { ...d, kunjungan_id: kid });
  assert.equal(sep.status, 201, JSON.stringify(sep.error));
  const ins = (await rekam(n1)).find((r) => r.path === '/SEP/2.0/insert');
  assert.deepEqual(ins.masalah, [], 'SEP insert sesuai katalog & header BPJS sah');
  assert.equal((await queryOne('SELECT no_sep FROM kunjungan WHERE id = ?', [kid])).no_sep, sep.data.noSep);

  // Surat kontrol & SPRI: kirim kedua (klik ganda / kirim ulang) ditolak, BPJS hanya dipanggil sekali.
  const tgl = new Date(Date.now() + 8 * 86_400_000).toISOString().slice(0, 10);
  const n2 = await nomor();
  const kontrol = { kunjungan_id: kid, tglRencanaKontrol: tgl };
  assert.equal((await api('POST', '/bpjs/surat-kontrol', kontrol)).status, 201);
  assert.equal((await api('POST', '/bpjs/surat-kontrol', kontrol)).status, 409);
  const spri = { kunjungan_id: kid, noKartu: NOKA, kodeDokter: dokter.kode_bpjs || '77001', poliKontrol: unit.kode_bpjs, tglRencanaKontrol: tgl };
  assert.equal((await api('POST', '/bpjs/spri', spri)).status, 201);
  assert.equal((await api('POST', '/bpjs/spri', spri)).status, 409);
  const log2 = await rekam(n2);
  assert.equal(log2.filter((r) => r.path === '/RencanaKontrol/insert').length, 1);
  assert.equal(log2.filter((r) => r.path === '/RencanaKontrol/InsertSPRI').length, 1);
  for (const r of log2) assert.deepEqual(r.masalah, [], `${r.path}`);
});

test('E2E: SATUSEHAT — data susulan setelah pulang diantrekan ulang (hanya kunjungan SELESAI)', async (t) => {
  if (!dbOk) return t.skip('DB uji tidak terjangkau');
  const svc = await import('../src/modules/satusehat/satusehat.service.js');
  const k = await queryOne("SELECT id, status FROM kunjungan WHERE status = 'SELESAI' ORDER BY id DESC LIMIT 1");
  if (!k) return t.skip('tidak ada kunjungan SELESAI');
  const ada = await query("SELECT resource, status FROM satusehat_antrian WHERE kunjungan_id = ? AND resource IN ('OBAT','LAB')", [k.id]);
  await query("INSERT INTO satusehat_antrian (kunjungan_id, resource, status) VALUES (?, 'OBAT', 'DILEWATI'), (?, 'LAB', 'TERKIRIM') ON DUPLICATE KEY UPDATE status = VALUES(status)", [k.id, k.id]);
  pulih.push(async () => {
    await query("DELETE FROM satusehat_antrian WHERE kunjungan_id = ? AND resource IN ('OBAT','LAB')", [k.id]);
    for (const r of ada) await query('INSERT INTO satusehat_antrian (kunjungan_id, resource, status) VALUES (?, ?, ?)', [k.id, r.resource, r.status]);
  });
  assert.equal(await svc.antrekanSusulan(k.id, ['OBAT']), true);
  assert.equal((await queryOne("SELECT status FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'OBAT'", [k.id])).status, 'PENDING');
  assert.equal((await queryOne("SELECT status FROM satusehat_antrian WHERE kunjungan_id = ? AND resource = 'LAB'", [k.id])).status, 'TERKIRIM', 'fase lain tidak tersentuh');
  const aktif = await queryOne("SELECT id FROM kunjungan WHERE status IN ('TERDAFTAR','MENUNGGU','DILAYANI') ORDER BY id DESC LIMIT 1");
  if (aktif) assert.equal(await svc.antrekanSusulan(aktif.id, ['OBAT']), false, 'kunjungan belum pulang tidak diantrekan');
});
