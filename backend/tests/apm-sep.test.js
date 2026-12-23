/**
 * Uji APM / ANJUNGAN SEP MANDIRI (N2-29, migrasi 717) terhadap DB uji + server tiruan
 * (scripts/mock-integrasi/server.js, validator format VClaim independen).
 *
 *  1. Fungsi murni: samarNama, samarKartu, rujukanBerlaku (90 hari), kodeDiagnosa.
 *  2. Perangkat: 401 tanpa/token salah, kelola perangkat (201/403/422), ganti token (token lama 401),
 *     fitur nonaktif 403.
 *  3. BPJS nonaktif → status aktif=false & cek 503 INTEGRASI_NONAKTIF.
 *  4. Dengan server tiruan: KARTU → pilihan rujukan; RUJUKAN → biometrik BELUM → terbitkan 409 → validasi →
 *     terbitkan 201 (kunjungan RJ + antrean APM + SEP + log biometrik; payload SEP lolos validator tiruan);
 *     sesi ganda 409; rujukan terpakai 422; sudah terdaftar 409; SURAT KONTROL (dokter sesuai surat, skdp);
 *     SEP ditolak BPJS → kunjungan & antrean dibatalkan; sesi kedaluwarsa 410; pembatas per kartu 429;
 *     log petugas (No. kartu disamarkan).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/apm-sep.test.js
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const S = await import('../src/modules/apm-sep/apm.service.js');
const { formatDate, hariIso } = await import('../src/utils/date.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM apm_perangkat LIMIT 1');
    await queryOne('SELECT 1 FROM sep_biometrik LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 717 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const NOKA = '0001234567890'; // nomor kartu yang dipakai server tiruan untuk rujukan/surat kontrol
const NO_RUJUKAN = '0101R0011001P000001';
const NO_KONTROL = '0301R0011125K000777';
const ids = { peran: [], pengguna: [], perangkat: [], kunjungan: [] };
const cookies = {};
let mock;
let mockBase;
let server;
let base;
let token;
let cadangan = null;
let cadanganPengaturan = null;

test('fungsi murni: penyamaran & masa berlaku rujukan', () => {
  assert.equal(S.samarNama('TIGOR HASUDUNGAN SITOMPUL'), 'TI*** HA*** SI***');
  assert.equal(S.samarNama('AB C'), 'A* C*');
  assert.equal(S.samarKartu('0001234567890'), '0001*****7890');
  assert.equal(S.rujukanBerlaku('2026-01-01', '2026-03-31'), true); // hari ke-89
  assert.equal(S.rujukanBerlaku('2026-01-01', '2026-04-01'), true); // hari ke-90
  assert.equal(S.rujukanBerlaku('2026-01-01', '2026-04-02'), false);
  assert.equal(S.rujukanBerlaku('2026-05-01', '2026-04-02'), false); // tanggal rujukan di masa depan
  assert.equal(S.rujukanBerlaku('', '2026-04-02'), false);
  assert.equal(S.kodeDiagnosa('I10 - Essential (primary) hypertension'), 'I10');
  assert.equal(S.kodeDiagnosa('e11.9'), 'E11.9');
});

async function sesiJwt(nama, izin) {
  const p = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJAPM_${nama}_${T}`, `Uji APM ${nama}`, JSON.stringify(izin)]);
  ids.peran.push(p.insertId);
  const u = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`ujapm.${nama}.${T}`.toLowerCase(), `Uji ${nama}`, p.insertId]);
  ids.pengguna.push(u.insertId);
  const r = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [u.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(r.id), ver: r.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}

async function staf(siapa, method, p, body) {
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa], ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}
async function kiosk(method, p, body, tok = token) {
  const res = await fetch(base + p, { method, headers: { 'X-Requested-With': 'simrs', ...(tok ? { 'X-APM-Token': tok } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const atur = (b) => fetch(`${mockBase}/__atur`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });

before(async () => {
  if (!dbOk) return;
  mock = spawn(process.execPath, ['scripts/mock-integrasi/server.js', '--port', '0', '--smtp', '0', '--mllp', '0'], { cwd: ROOT, env: { ...process.env, MOCK_LOG: '' } });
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
  mockBase = `http://127.0.0.1:${port}`;
  cadangan = await queryOne("SELECT kode, aktif, mode, konfigurasi, rahasia FROM integrasi WHERE kode = 'BPJS_VCLAIM'");
  cadanganPengaturan = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'sep_biometrik'");
  // Mulai dalam keadaan BPJS NONAKTIF (jalur 503).
  await query("DELETE FROM integrasi WHERE kode = 'BPJS_VCLAIM'");
  (await import('../src/core/integrasi.js')).invalidateIntegrasi();

  await sesiJwt('admin', ['apm.lihat', 'apm.kelola']);
  await sesiJwt('lihat', ['apm.lihat']);

  // Poli tiruan INT + dokter (kode DPJP 12345 = dokter surat kontrol tiruan) + jadwal hari ini.
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, kode_bpjs) VALUES (?, ?, 'POLI', 'INT')", [`UJAPM${T}`, `Poli Dalam Uji APM ${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi, kode_bpjs) VALUES (?, ?, 'DOKTER_SPESIALIS', '12345')", [`UJAPMD${T}`, `Dokter Uji APM ${T}`])).insertId;
  ids.dokter2 = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, ?, 'DOKTER_SPESIALIS')", [`UJAPMN${T}`, `Dokter Tanpa Kode ${T}`])).insertId;
  for (const n of [ids.dokter, ids.dokter2]) await query("INSERT INTO jadwal_dokter (nakes_id, unit_id, hari, jam_mulai, jam_selesai, kuota) VALUES (?, ?, ?, '00:00', '23:59', 30)", [n, ids.unit, hariIso()]);
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, no_bpjs, no_hp) VALUES (?, ?, 'L', '1980-05-17', ?, '081234567890')", [`AP${T}`, `PASIEN UJI APM ${T}`, NOKA])).insertId;

  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});

test('perangkat: autentikasi token, kelola perangkat, ganti token', opts, async () => {
  assert.equal((await kiosk('GET', '/apm/publik/status', undefined, null)).status, 401);
  assert.equal((await kiosk('GET', '/apm/publik/status', undefined, `apm_${'x'.repeat(43)}`)).status, 401);

  assert.equal((await staf('lihat', 'POST', '/apm/perangkat', { kode: `K${T}`, nama: 'Anjungan Lobi' })).status, 403);
  assert.equal((await staf('admin', 'POST', '/apm/perangkat', { kode: 'a b', nama: '' })).status, 422);
  const c = await staf('admin', 'POST', '/apm/perangkat', { kode: `K${T}`, nama: 'Anjungan Lobi', lokasi: 'Lobi utama' });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  ids.perangkat.push(c.json.data.id);
  assert.match(c.json.data.token, /^apm_/);
  assert.equal((await staf('admin', 'POST', '/apm/perangkat', { kode: `K${T}`, nama: 'Ganda' })).status, 422);

  // Ganti token → token lama tidak berlaku.
  const g = await staf('admin', 'POST', `/apm/perangkat/${c.json.data.id}/token`);
  assert.equal(g.status, 200);
  assert.equal((await kiosk('GET', '/apm/publik/status', undefined, c.json.data.token)).status, 401);
  token = g.json.data.token;
  const st = await kiosk('GET', '/apm/publik/status');
  assert.equal(st.status, 200);
  assert.equal(st.json.data.perangkat.nama, 'Anjungan Lobi');
  assert.equal(st.json.data.sep_mandiri.aktif, false); // BPJS belum aktif
  const l = await staf('lihat', 'GET', '/apm/perangkat');
  assert.equal(l.status, 200);
  assert.ok(l.json.data.every((p) => !('token_hash' in p)));
  assert.equal((await staf('admin', 'PATCH', `/apm/perangkat/999999999`, { nama: 'x' })).status, 404);
});

test('BPJS nonaktif → 503 INTEGRASI_NONAKTIF; validasi 422', opts, async () => {
  const r = await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'RUJUKAN', nomor: NO_RUJUKAN });
  assert.equal(r.status, 503, JSON.stringify(r.json));
  assert.equal(r.json.error.code, 'INTEGRASI_NONAKTIF');
  assert.equal((await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'KARTU', nomor: '123' })).status, 422);
  assert.equal((await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'RUJUKAN', nomor: 'pendek' })).status, 422);
  assert.equal((await kiosk('POST', '/apm/publik/sep/biometrik', { sesi: 'ses_salah' })).status, 422);
});

test('alur SEP mandiri dengan server tiruan', opts, async () => {
  const { encryptSecret } = await import('../src/core/vault.js');
  await query("REPLACE INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('BPJS_VCLAIM', 1, 'DEV', ?, ?)", [
    JSON.stringify({ base_url: `${mockBase}/vclaim-rest`, kode_ppk: '0301R001', cons_id: '90001' }),
    encryptSecret({ secret_key: 'tiruan-rahasia-bpjs', user_key: 'tiruan-uk-vclaim' }),
  ]);
  (await import('../src/core/integrasi.js')).invalidateIntegrasi();
  await query("DELETE FROM pengaturan WHERE kunci = 'sep_biometrik'"); // aturan bawaan (PERINGATAN, RJ tidak wajib)
  assert.equal((await kiosk('GET', '/apm/publik/status')).json.data.sep_mandiri.aktif, true);

  // KARTU → beberapa rujukan aktif → pilihan.
  const kartu = await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'KARTU', nomor: '0009999999999' });
  assert.equal(kartu.status, 200, JSON.stringify(kartu.json));
  assert.ok(kartu.json.data.pilihan_rujukan.length >= 2);
  assert.ok(!kartu.json.data.sesi);

  // RUJUKAN → sesi, data minimal, biometrik belum.
  const c = await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'RUJUKAN', nomor: NO_RUJUKAN });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  const d = c.json.data;
  assert.match(d.sesi, /^ses_/);
  assert.equal(d.peserta.no_kartu, '0001*****7890');
  assert.ok(!JSON.stringify(d).includes(`AP${T}`), 'No. RM tidak boleh dikirim ke anjungan');
  assert.ok(!JSON.stringify(d).includes(NOKA), 'No. kartu utuh tidak boleh dikirim');
  assert.equal(d.biometrik.valid, false);
  assert.ok(d.dokter.some((x) => x.nakes_id === ids.dokter && x.unit_id === ids.unit));
  assert.ok(!d.dokter.some((x) => x.nakes_id === ids.dokter2), 'dokter tanpa kode DPJP BPJS tidak ditawarkan');

  const tb0 = await kiosk('POST', '/apm/publik/sep/terbitkan', { sesi: d.sesi, unit_id: ids.unit, nakes_id: ids.dokter });
  assert.equal(tb0.status, 409);
  assert.equal(tb0.json.error.code, 'BIOMETRIK_BELUM');

  await atur({ biometrik: { [NOKA]: '1' } });
  const bio = await kiosk('POST', '/apm/publik/sep/biometrik', { sesi: d.sesi });
  assert.equal(bio.status, 200);
  assert.equal(bio.json.data.valid, true);
  assert.equal((await kiosk('POST', '/apm/publik/sep/terbitkan', { sesi: d.sesi, unit_id: ids.unit, nakes_id: ids.dokter2 })).status, 422);

  const log0 = (await (await fetch(`${mockBase}/__log?layanan=BPJS_VCLAIM`)).json()).length;
  const tb = await kiosk('POST', '/apm/publik/sep/terbitkan', { sesi: d.sesi, unit_id: ids.unit, nakes_id: ids.dokter });
  assert.equal(tb.status, 201, JSON.stringify(tb.json));
  const h = tb.json.data;
  assert.ok(h.sep.noSep);
  assert.ok(h.antrean.kode);
  const k = await queryOne('SELECT id, no_sep, no_kartu, penjamin_id, cara_masuk, no_rujukan, status FROM kunjungan WHERE no_registrasi = ?', [h.no_registrasi]);
  ids.kunjungan.push(k.id);
  assert.equal(k.no_sep, h.sep.noSep);
  assert.equal(k.cara_masuk, 'RUJUKAN_FKTP');
  assert.equal(k.no_rujukan, NO_RUJUKAN);
  const a = await queryOne("SELECT sumber, status FROM antrean WHERE kunjungan_id = ? AND jenis = 'POLI'", [k.id]);
  assert.equal(a.sumber, 'APM');
  const bl = await queryOne('SELECT keputusan, status_biometrik, no_sep FROM sep_biometrik WHERE kunjungan_id = ? ORDER BY id DESC LIMIT 1', [k.id]);
  assert.equal(bl.no_sep, h.sep.noSep);
  assert.ok(await queryOne("SELECT id FROM bpjs_dokumen WHERE jenis = 'SEP' AND nomor = ? AND kunjungan_id = ?", [h.sep.noSep, k.id]));
  // Payload SEP lolos validator format server tiruan.
  const rek = (await (await fetch(`${mockBase}/__log?layanan=BPJS_VCLAIM`)).json()).slice(log0);
  const ins = rek.find((r) => r.path === '/SEP/2.0/insert' || String(r.path ?? '').endsWith('/SEP/2.0/insert'));
  assert.ok(ins, 'permintaan SEP insert tercatat di server tiruan');
  assert.deepEqual(ins.masalah ?? [], []);
  assert.equal(ins.body?.request?.t_sep?.rujukan?.noRujukan, NO_RUJUKAN);
  assert.equal(ins.body?.request?.t_sep?.rujukan?.ppkRujukan, '0101R001');

  // Sesi yang sama tidak bisa dipakai lagi.
  assert.equal((await kiosk('POST', '/apm/publik/sep/terbitkan', { sesi: d.sesi, unit_id: ids.unit, nakes_id: ids.dokter })).status, 409);
  // Sudah terdaftar di poli yang sama hari ini.
  const dup = await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'RUJUKAN', nomor: NO_RUJUKAN });
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error.code, 'APM_SUDAH_TERDAFTAR');
  // Rujukan sudah dipakai SEP lain.
  await atur({ jumlahSep: { [NO_RUJUKAN]: 1 } });
  const pakai = await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'RUJUKAN', nomor: NO_RUJUKAN });
  assert.equal(pakai.status, 422);
  assert.equal(pakai.json.error.code, 'APM_RUJUKAN_TERPAKAI');

  // SURAT KONTROL (kunjungan sebelumnya dibatalkan agar tidak bentrok "sudah terdaftar").
  await query("UPDATE kunjungan SET status = 'BATAL' WHERE id = ?", [k.id]);
  const ck = await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'KONTROL', nomor: NO_KONTROL });
  assert.equal(ck.status, 200, JSON.stringify(ck.json));
  assert.equal(ck.json.data.referensi.jenis, 'KONTROL');
  assert.equal(ck.json.data.dokter[0].nakes_id, ids.dokter);
  assert.equal(ck.json.data.dokter[0].sesuai_surat, true);
  const log1 = (await (await fetch(`${mockBase}/__log?layanan=BPJS_VCLAIM`)).json()).length;
  const tk = await kiosk('POST', '/apm/publik/sep/terbitkan', { sesi: ck.json.data.sesi, unit_id: ids.unit, nakes_id: ids.dokter });
  assert.equal(tk.status, 201, JSON.stringify(tk.json));
  const k2 = await queryOne('SELECT id, cara_masuk FROM kunjungan WHERE no_registrasi = ?', [tk.json.data.no_registrasi]);
  ids.kunjungan.push(k2.id);
  assert.equal(k2.cara_masuk, 'KONTROL');
  const rek2 = (await (await fetch(`${mockBase}/__log?layanan=BPJS_VCLAIM`)).json()).slice(log1);
  const ins2 = rek2.find((r) => String(r.path ?? '').endsWith('/SEP/2.0/insert'));
  assert.deepEqual(ins2.masalah ?? [], []);
  assert.equal(ins2.body.request.t_sep.skdp.noSurat, NO_KONTROL);
  assert.equal(ins2.body.request.t_sep.rujukan.noRujukan, NO_RUJUKAN);

  // SEP ditolak BPJS → kunjungan & antrean dibatalkan, sesi GAGAL.
  await query("UPDATE kunjungan SET status = 'BATAL' WHERE id = ?", [k2.id]);
  await atur({ gagal: [{ pola: 'VCLAIM /SEP/2.0/insert', status: 200, kali: 1, body: { metaData: { code: '201', message: 'Rujukan tidak valid (tiruan)' } } }] });
  const cg = await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'KONTROL', nomor: NO_KONTROL });
  assert.equal(cg.status, 200, JSON.stringify(cg.json));
  const sebelum = await queryOne('SELECT MAX(id) AS id FROM kunjungan');
  const tg = await kiosk('POST', '/apm/publik/sep/terbitkan', { sesi: cg.json.data.sesi, unit_id: ids.unit, nakes_id: ids.dokter });
  assert.equal(tg.status, 422, JSON.stringify(tg.json));
  assert.match(tg.json.error.message, /loket/);
  const kg = await queryOne('SELECT id, status FROM kunjungan WHERE pasien_id = ? AND id > ? ORDER BY id DESC LIMIT 1', [ids.pasien, sebelum.id]);
  ids.kunjungan.push(kg.id);
  assert.equal(kg.status, 'BATAL');
  assert.equal((await queryOne("SELECT status FROM antrean WHERE kunjungan_id = ? AND jenis = 'POLI'", [kg.id])).status, 'BATAL');
  assert.equal((await queryOne('SELECT status FROM apm_sesi_sep WHERE id = (SELECT MAX(id) FROM apm_sesi_sep WHERE perangkat_id = ?)', [ids.perangkat[0]])).status, 'GAGAL');

  // Sesi kedaluwarsa → 410.
  const ce = await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'KONTROL', nomor: NO_KONTROL });
  assert.equal(ce.status, 200);
  await query('UPDATE apm_sesi_sep SET kedaluwarsa_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE perangkat_id = ? AND status <> \'SELESAI\' AND status <> \'GAGAL\'', [ids.perangkat[0]]);
  assert.equal((await kiosk('POST', '/apm/publik/sep/biometrik', { sesi: ce.json.data.sesi })).status, 410);

  // Pembatas per No. kartu → 429.
  for (let i = 0; i < S.BATAS_PER_KARTU; i++) {
    await query("INSERT INTO apm_sesi_sep (token_hash, perangkat_id, jenis_referensi, nomor_referensi, no_kartu, kedaluwarsa_at) VALUES (?, ?, 'KARTU', ?, ?, NOW())", [S.hashToken(`x${i}${T}`), ids.perangkat[0], NOKA, NOKA]);
  }
  assert.equal((await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'KONTROL', nomor: NO_KONTROL })).status, 429);

  // Log petugas: No. kartu disamarkan; tanpa izin 403.
  const lg = await staf('lihat', 'GET', `/apm/sesi?dari=${formatDate()}&sampai=${formatDate()}`);
  assert.equal(lg.status, 200);
  assert.ok(lg.json.data.rows.some((r) => r.no_sep === h.sep.noSep));
  assert.ok(lg.json.data.rows.every((r) => !r.no_kartu || r.no_kartu.includes('*')));
  assert.ok(lg.json.data.ringkas.selesai >= 2);

  // Fitur SEP dinonaktifkan di perangkat → 403.
  assert.equal((await staf('admin', 'PATCH', `/apm/perangkat/${ids.perangkat[0]}`, { fitur_sep: false })).status, 200);
  assert.equal((await kiosk('POST', '/apm/publik/sep/cek', { jenis: 'KONTROL', nomor: NO_KONTROL })).status, 403);
  // Perangkat dinonaktifkan → 401.
  assert.equal((await staf('admin', 'PATCH', `/apm/perangkat/${ids.perangkat[0]}`, { aktif: false })).status, 200);
  assert.equal((await kiosk('GET', '/apm/publik/status')).status, 401);
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch (e) {
      console.error('[bersih]', e.message);
    }
  };
  if (server) await new Promise((r) => server.close(r));
  if (dbOk && mock) {
    if (ids.perangkat.length) await hapus('DELETE FROM apm_sesi_sep WHERE perangkat_id IN (?)', [ids.perangkat]);
    if (ids.pasien) {
      const kunj = (await query('SELECT id FROM kunjungan WHERE pasien_id = ?', [ids.pasien])).map((r) => r.id);
      if (kunj.length) {
        await hapus('DELETE FROM bpjs_dokumen WHERE kunjungan_id IN (?)', [kunj]);
        await hapus('DELETE FROM kunjungan_waktu WHERE kunjungan_id IN (?)', [kunj]);
        const tg = (await query('SELECT id FROM tagihan WHERE kunjungan_id IN (?)', [kunj])).map((r) => r.id);
        if (tg.length) {
          await hapus('DELETE FROM tagihan_item WHERE tagihan_id IN (?)', [tg]);
          await hapus('DELETE FROM tagihan WHERE id IN (?)', [tg]);
        }
        await hapus('UPDATE kunjungan SET antrean_id = NULL WHERE id IN (?)', [kunj]);
        await hapus('DELETE FROM antrean WHERE kunjungan_id IN (?)', [kunj]);
        await hapus('DELETE FROM kunjungan WHERE id IN (?)', [kunj]);
      }
      await hapus('DELETE FROM antrean WHERE pasien_id = ?', [ids.pasien]);
      await hapus('DELETE FROM akses_rm_log WHERE pasien_id = ?', [ids.pasien]);
      // sep_biometrik = bukti kepatuhan append-only (trigger DB menolak DELETE). Pasien uji yang sudah punya catatan
      // biometrik dihapus LUNAK (seperti di aplikasi) agar tidak meninggalkan referensi yatim — yang membuat
      // tests/gabung-pasien.test.js gagal. Pasien tanpa catatan biometrik dihapus permanen.
      const adaBio = await queryOne('SELECT 1 AS ada FROM sep_biometrik WHERE pasien_id = ? LIMIT 1', [ids.pasien]);
      if (adaBio) await hapus('UPDATE pasien SET deleted_at = NOW() WHERE id = ?', [ids.pasien]);
      else await hapus('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
    }
    if (ids.perangkat.length) await hapus('DELETE FROM apm_perangkat WHERE id IN (?)', [ids.perangkat]);
    for (const n of [ids.dokter, ids.dokter2]) {
      if (!n) continue;
      await hapus('DELETE FROM jadwal_dokter WHERE nakes_id = ?', [n]);
      await hapus('DELETE FROM nakes WHERE id = ?', [n]);
    }
    if (ids.unit) await hapus('DELETE FROM unit WHERE id = ?', [ids.unit]);
    // Integrasi & pengaturan dikembalikan.
    await hapus("DELETE FROM integrasi WHERE kode = 'BPJS_VCLAIM'");
    if (cadangan) await hapus('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [cadangan.kode, cadangan.aktif, cadangan.mode, JSON.stringify(cadangan.konfigurasi ?? {}), cadangan.rahasia]);
    await hapus("DELETE FROM pengaturan WHERE kunci = 'sep_biometrik'");
    if (cadanganPengaturan) await hapus("INSERT INTO pengaturan (kunci, nilai, is_publik) VALUES ('sep_biometrik', ?, 0)", [JSON.stringify(cadanganPengaturan.nilai)]);
    (await import('../src/core/integrasi.js')).invalidateIntegrasi();
    // sep_biometrik (bukti kepatuhan) & audit_log bersifat append-only — dibiarkan (pasiennya dihapus lunak di atas).
    if (ids.pengguna.length) await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  }
  mock?.kill();
  await pool.end();
});
