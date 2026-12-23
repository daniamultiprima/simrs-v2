/**
 * Uji hasil audit bridging BPJS (fetch tiruan, tanpa jaringan & tanpa kredensial asli):
 *  - integrasi_log tidak menyimpan NIK / No. kartu / nama peserta (disamarkan)
 *  - fetch ke BPJS memakai redirect:'error' (anti SSRF lewat pengalihan)
 *  - No. telepon SEP/antrean hanya angka format lokal "08…"
 *  - kirim ganda dicegah (sekaliJalan) & TaskID diklaim atomik (tidak terkirim dua kali
 *    walau pekerja berkala & pengiriman setelah commit berjalan bersamaan)
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeSignature, encryptForTest } from '../src/modules/bpjs/bpjs.crypto.js';
import { callWithConfig, samarkanPii, sekaliJalan } from '../src/modules/bpjs/bpjs.client.js';
import { telpBpjs, sepInsertBody } from '../src/modules/bpjs/bpjs.payload.js';
import { kirimTask } from '../src/modules/bpjs/bpjs.antrean.js';
import { encryptSecret } from '../src/core/vault.js';
import { invalidateIntegrasi } from '../src/core/integrasi.js';
import { pool, query, queryOne } from '../src/db/pool.js';

const fetchAsli = globalThis.fetch;
after(async () => {
  globalThis.fetch = fetchAsli;
  await pool.end();
});

const CONS = '99999';
const SECRET = 'rahasiaUji';
const cfg = (over = {}) => ({ kode: 'BPJS_VCLAIM', baseUrl: 'https://bpjs.tiruan', consId: CONS, secret: SECRET, userKey: 'uk', mode: 'DEV', ...over });

test('samarkanPii: NIK/No. kartu di path & isian pribadi disamarkan, data lain utuh', () => {
  assert.equal(samarkanPii('/Peserta/nokartu/0001234567890/tglSEP/2026-11-05'), '/Peserta/nokartu/000*******890/tglSEP/2026-11-05');
  assert.equal(samarkanPii('/Peserta/nik/3171234567890001/tglSEP/2026-11-05'), '/Peserta/nik/3171********0001/tglSEP/2026-11-05');
  const o = samarkanPii({ peserta: { noKartu: '0001234567890', nama: 'BUDI SANTOSO', tglLahir: '1990-01-01', nik: '3171234567890001', hakKelas: { kode: '1' } }, noSep: '0301R0011126V000001' });
  assert.equal(o.peserta.nama, 'BU***SO');
  assert.ok(!JSON.stringify(o).includes('BUDI'));
  assert.ok(!JSON.stringify(o).includes('3171234567890001'));
  assert.ok(!JSON.stringify(o).includes('0001234567890'));
  assert.equal(o.noSep, '0301R0011126V000001'); // No. SEP bukan data pribadi
  assert.equal(o.peserta.hakKelas.kode, '1');
  // Body WS RS /pasienbaru
  const b = samarkanPii({ nomorkartu: '0001234567890', nik: '3171234567890001', nama: 'ANI', nohp: '081234567890', alamat: 'Jl. Mawar 1', kodeprop: '31' });
  assert.ok(!/3171234567890001|0001234567890|081234567890|Mawar/.test(JSON.stringify(b)));
  assert.equal(b.kodeprop, '31');
});

test('klien VClaim: fetch memakai redirect "error" & integrasi_log tanpa No. kartu / nama peserta', async () => {
  let opsi;
  globalThis.fetch = async (url, init) => {
    opsi = init;
    const ts = init.headers['X-timestamp'];
    assert.equal(init.headers['X-signature'], makeSignature(CONS, SECRET, ts));
    const data = { peserta: { noKartu: '0009876543210', nama: 'PESERTA RAHASIA', nik: '3171999988887777' } };
    return new Response(JSON.stringify({ metaData: { code: '200', message: 'OK' }, response: encryptForTest(data, CONS, SECRET, ts) }), { headers: { 'Content-Type': 'application/json' } });
  };
  const { response } = await callWithConfig(cfg(), { method: 'GET', path: '/Peserta/nokartu/0009876543210/tglSEP/2026-11-05' });
  assert.equal(response.peserta.nama, 'PESERTA RAHASIA'); // respons ke pemanggil tetap utuh
  assert.equal(opsi.redirect, 'error');
  const log = await queryOne("SELECT endpoint, request, response FROM integrasi_log WHERE kode = 'BPJS_VCLAIM' ORDER BY id DESC LIMIT 1");
  const teks = `${log.endpoint} ${log.request ?? ''} ${log.response ?? ''}`;
  assert.ok(!teks.includes('0009876543210'), 'No. kartu tidak boleh tersimpan utuh');
  assert.ok(!teks.includes('3171999988887777'), 'NIK tidak boleh tersimpan utuh');
  assert.ok(!teks.includes('PESERTA RAHASIA'), 'Nama peserta tidak boleh tersimpan');
});

test('No. telepon BPJS: E.164 +62 → 08…, hanya angka (tanpa "+")', () => {
  assert.equal(telpBpjs('+6281234567890'), '081234567890');
  assert.equal(telpBpjs('0812-3456-7890'), '081234567890');
  assert.equal(telpBpjs('+60123456789'), '60123456789');
  const t = sepInsertBody({ noKartu: '0001234567890', tglSep: '2026-11-05', jnsPelayanan: '2', noTelp: '+6281234567890', klsRawat: { klsRawatHak: '3' } }, { nama: 'Petugas' }).request.t_sep;
  assert.equal(t.noTelp, '081234567890');
});

test('sekaliJalan: proses kedua dengan kunci sama ditolak 409, kunci dilepas setelah selesai', async () => {
  let lepas;
  const p1 = sekaliJalan('uji:1', () => new Promise((r) => (lepas = r)));
  await assert.rejects(sekaliJalan('uji:1', async () => 'x'), (e) => e.status === 409);
  assert.equal(await sekaliJalan('uji:2', async () => 'lain'), 'lain');
  lepas('selesai');
  assert.equal(await p1, 'selesai');
  assert.equal(await sekaliJalan('uji:1', async () => 'lagi'), 'lagi');
});

test('TaskID: dua pengirim bersamaan → hanya SATU panggilan /antrean/updatewaktu', async () => {
  const lama = await queryOne("SELECT * FROM integrasi WHERE kode = 'BPJS_ANTREAN'");
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('BPJS_ANTREAN', 1, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = 1, mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [JSON.stringify({ base_url: 'https://antrean.tiruan', cons_id: CONS }), encryptSecret({ secret_key: SECRET, user_key: 'uk' })],
  );
  invalidateIntegrasi('BPJS_ANTREAN');
  const kode = `UJIF1${Date.now()}`.slice(0, 40);
  const a = await query("INSERT INTO antrean (tanggal, jenis, unit_id, nomor, kode, kode_booking) VALUES ('2000-01-01', 'ADMISI', NULL, 9999, 'T-999', ?)", [kode]);
  const kw = await query('INSERT INTO kunjungan_waktu (kunjungan_id, antrean_id, task_id, waktu) VALUES (NULL, ?, 1, NOW(3))', [a.insertId]);
  try {
    let panggil = 0;
    let body;
    globalThis.fetch = async (url, init) => {
      panggil++;
      body = JSON.parse(init.body);
      await new Promise((r) => setTimeout(r, 50));
      return new Response(JSON.stringify({ metadata: { code: 200, message: 'Ok' } }), { headers: { 'Content-Type': 'application/json' } });
    };
    const hasil = await Promise.all([kirimTask(kw.insertId), kirimTask(kw.insertId), kirimTask(kw.insertId)]);
    assert.equal(panggil, 1, 'TaskID hanya boleh dikirim sekali');
    assert.equal(hasil.filter(Boolean).length, 1);
    assert.equal(body.kodebooking, kode);
    assert.equal(body.taskid, 1);
    assert.equal(typeof body.waktu, 'number');
    const row = await queryOne('SELECT terkirim_bpjs FROM kunjungan_waktu WHERE id = ?', [kw.insertId]);
    assert.equal(row.terkirim_bpjs, 1);
    // Sudah terkirim → panggilan berikutnya tidak memanggil BPJS lagi.
    assert.equal(await kirimTask(kw.insertId), false);
    assert.equal(panggil, 1);
  } finally {
    await query('DELETE FROM kunjungan_waktu WHERE id = ?', [kw.insertId]);
    await query('DELETE FROM antrean WHERE id = ?', [a.insertId]);
    if (lama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [lama.aktif, lama.mode, JSON.stringify(lama.konfigurasi ?? {}), lama.rahasia, 'BPJS_ANTREAN']);
    else await query("DELETE FROM integrasi WHERE kode = 'BPJS_ANTREAN'");
    invalidateIntegrasi('BPJS_ANTREAN');
  }
});

test('E2E: SEP ganda ditolak sebelum memanggil BPJS; mapping & tgl meninggal tervalidasi', async () => {
  const jwt = (await import('jsonwebtoken')).default;
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  const lama = await queryOne("SELECT * FROM integrasi WHERE kode = 'BPJS_VCLAIM'");
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('BPJS_VCLAIM', 1, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = 1, mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [JSON.stringify({ base_url: 'https://vclaim.tiruan', cons_id: CONS, kode_ppk: '0301R011' }), encryptSecret({ secret_key: SECRET, user_key: 'uk' })],
  );
  invalidateIntegrasi('BPJS_VCLAIM');
  const t = Date.now().toString().slice(-7);
  const unit = await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND deleted_at IS NULL LIMIT 1");
  const pj = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' LIMIT 1");
  const pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'UJI SEP GANDA', 'L', '1990-01-01')", [`SG${t}`])).insertId;
  const kunjungan = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar, no_sep) VALUES (?, ?, 'RJ', ?, ?, 'MENUNGGU', NOW(), '0301R0011126V999999')", [`UJISG-${t}`, pasien, unit.id, pj.id])).insertId;
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  const cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  let keBpjs = 0;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith(base)) return fetchAsli(url, init);
    keBpjs++;
    return new Response(JSON.stringify({ metaData: { code: '201', message: 'tidak dipanggil' } }), { headers: { 'Content-Type': 'application/json' } });
  };
  const api = (method, path, body) =>
    fetchAsli(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
  try {
    const sep = {
      kunjungan_id: kunjungan, noKartu: '0001234567890', tglSep: '2026-11-05', jnsPelayanan: '2', klsRawat: { klsRawatHak: '3' }, noMR: `SG${t}`,
      rujukan: { asalRujukan: '1', tglRujukan: '2026-11-01', noRujukan: 'RJK1', ppkRujukan: '0301U001' }, diagAwal: 'A09', poli: { tujuan: 'INT' }, noTelp: '081234567890',
    };
    const r1 = await api('POST', '/bpjs/sep', sep);
    assert.equal(r1.status, 409, JSON.stringify(r1.json));
    assert.match(r1.json.error?.message ?? r1.json.message ?? '', /sudah memiliki SEP/);
    assert.equal(keBpjs, 0, 'BPJS tidak boleh dipanggil untuk kunjungan yang sudah ber-SEP');

    const r2 = await api('PATCH', `/bpjs/mapping/poli/${unit.id}`, {});
    assert.equal(r2.status, 400);
    const u = await queryOne('SELECT kode_bpjs FROM unit WHERE id = ?', [unit.id]);
    assert.notEqual(u.kode_bpjs, 'undefined');

    const r3 = await api('PUT', '/bpjs/sep/0301R0011126V999999/tgl-pulang', { statusPulang: '4', tglPulang: '2026-11-05', noSuratMeninggal: 'SK/1', tglMeninggal: '05-11-2026' });
    assert.equal(r3.status, 422);
    assert.equal(keBpjs, 0);
  } finally {
    server.close();
    await query('DELETE FROM kunjungan WHERE id = ?', [kunjungan]).catch(() => {});
    await query('DELETE FROM pasien WHERE id = ?', [pasien]).catch(() => {});
    if (lama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [lama.aktif, lama.mode, JSON.stringify(lama.konfigurasi ?? {}), lama.rahasia, 'BPJS_VCLAIM']);
    else await query("DELETE FROM integrasi WHERE kode = 'BPJS_VCLAIM'");
    invalidateIntegrasi('BPJS_VCLAIM');
  }
});
