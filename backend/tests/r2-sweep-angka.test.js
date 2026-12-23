/**
 * Uji regresi SAPU BERSIH ANGKA (R2): `z.coerce.number()` mengubah null/"" menjadi 0, sehingga
 * isian form yang tidak valid (mis. "12,5" di input type=number → NaN → JSON null) diam-diam
 * tersimpan 0 — stok ter-nol-kan, tarif/diskon Rp 0, wajib 2FA nonaktif. Helper bersama
 * zx.num / zx.optNum / zx.numOr (core/crud.js) menolak atau mengosongkan nilai seperti itu.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/r2-sweep-angka.test.js
 * Uji endpoint dilewati bila DB tidak terjangkau / memakai port 3306 (DB kerja).
 * Semua uji endpoint di sini GAGAL VALIDASI (422) sehingga tidak menulis data apa pun.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { z } from 'zod';

process.env.NODE_ENV = 'test';
const { pool, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { zx, partialUpdate, bacaAngka } = await import('../src/core/crud.js');
const { fhirDate } = await import('../src/modules/satusehat/fhir.util.js');

const pesan = (r) => (r.success ? null : r.error.issues.map((i) => i.message));
const nilai = (s, v) => {
  const r = s.safeParse(v);
  assert.ok(r.success, `seharusnya lolos: ${JSON.stringify(v)} → ${JSON.stringify(pesan(r))}`);
  return r.data;
};
const ditolak = (s, v, harap) => {
  const r = s.safeParse(v);
  assert.equal(r.success, false, `seharusnya ditolak: ${JSON.stringify(v)} → ${JSON.stringify(r.data)}`);
  if (harap) assert.equal(r.error.issues[0].message, harap);
};

// ---- Unit: helper ---------------------------------------------------------------
test('bacaAngka: angka biasa, format Indonesia tak ambigu, dan bukan angka', () => {
  assert.equal(bacaAngka(12), 12);
  assert.equal(bacaAngka('12'), 12);
  assert.equal(bacaAngka(' 12.5 '), 12.5);
  assert.equal(bacaAngka('12,5'), 12.5);
  assert.equal(bacaAngka('1.250,5'), 1250.5);
  assert.equal(bacaAngka('1.250.000'), 1_250_000);
  // Satu titik = desimal (JSON/JS) — "0.125" mg TIDAK boleh menjadi 125.
  assert.equal(bacaAngka('0.125'), 0.125);
  assert.equal(bacaAngka('abc'), undefined);
  assert.equal(bacaAngka(Number.NaN), undefined);
  assert.equal(bacaAngka(Infinity), undefined);
  assert.equal(bacaAngka([3]), undefined);
  assert.equal(bacaAngka({}), undefined);
});

test('zx.num: null / "" / spasi / undefined ditolak "Wajib diisi"; teks bukan angka "Harus angka"', () => {
  const s = zx.num(z.number().min(0));
  for (const v of [null, '', '   ', undefined]) ditolak(s, v, 'Wajib diisi');
  ditolak(s, 'abc', 'Harus angka');
  ditolak(s, [1], 'Harus angka');
  ditolak(zx.num(z.number(), 'Jumlah wajib diisi'), null, 'Jumlah wajib diisi');
  assert.equal(nilai(s, 0), 0);
  assert.equal(nilai(s, '7'), 7);
  assert.equal(nilai(s, '12,5'), 12.5);
  assert.equal(nilai(s, '1.250,5'), 1250.5);
  assert.equal(nilai(s, '1.250.000'), 1_250_000);
  // Batasan skema tetap berlaku.
  ditolak(s, -1);
  ditolak(zx.num(z.number().int()), '12,5', 'Harus bilangan bulat');
  ditolak(zx.num(z.number().positive('Jumlah harus > 0')), 0, 'Jumlah harus > 0');
});

test('zx.num + .optional()/.default(): tidak dikirim boleh, dikirim kosong tetap ditolak', () => {
  const o = z.object({ a: zx.num(z.number()).optional(), b: zx.num(z.number().int()).default(7) });
  assert.deepEqual(nilai(o, {}), { b: 7 });
  ditolak(o, { a: null }, 'Wajib diisi');
  ditolak(o, { b: '' }, 'Wajib diisi');
  assert.deepEqual(nilai(o, { a: '3', b: 4 }), { a: 3, b: 4 });
});

test('zx.optNum: null / "" → null (BUKAN 0); tidak dikirim → tidak disentuh', () => {
  const s = zx.optNum(z.number().int().min(0).max(10_000));
  assert.equal(nilai(s, null), null);
  assert.equal(nilai(s, ''), null);
  assert.equal(nilai(s, '  '), null);
  assert.equal(nilai(s, undefined), undefined);
  assert.equal(nilai(s, 0), 0);
  assert.equal(nilai(zx.optNum(), '1.500.000'), 1_500_000);
  assert.equal(nilai(zx.optNum(), '12,5'), 12.5);
  ditolak(s, 'abc', 'Harus angka');
  ditolak(s, -1);
  const o = z.object({ x: zx.optNum() });
  assert.deepEqual(nilai(o, {}), {});
  assert.deepEqual(nilai(o, { x: '' }), { x: null });
  assert.deepEqual(nilai(o, { x: '12,5' }), { x: 12.5 });
});

test('zx.numOr: kosong / tidak dikirim → nilai bawaan; PATCH tidak menyentuh field yang tidak dikirim', () => {
  const o = z.object({ urutan: zx.numOr(0, z.number().int()), nama: z.string().optional() });
  assert.deepEqual(nilai(o, {}), { urutan: 0 });
  assert.deepEqual(nilai(o, { urutan: null }), { urutan: 0 });
  assert.deepEqual(nilai(o, { urutan: '' }), { urutan: 0 });
  assert.deepEqual(nilai(o, { urutan: '5' }), { urutan: 5 });
  ditolak(o, { urutan: 'x' }, 'Harus angka');
  assert.deepEqual(nilai(partialUpdate(o), { nama: 'A' }), { nama: 'A' });
});

test('zx.money: null / "" ditolak (bukan Rp 0); format rupiah tetap diterima; .default(0) hanya untuk field tidak dikirim', () => {
  const m = zx.money();
  ditolak(m, null, 'Wajib diisi');
  ditolak(m, '', 'Wajib diisi');
  ditolak(m, undefined, 'Wajib diisi');
  ditolak(m, 'abc', 'Nominal tidak valid');
  ditolak(m, -5, 'Tidak boleh negatif');
  assert.equal(nilai(m, '1.500'), 1500);
  assert.equal(nilai(m, 'Rp 1.250.000,50'), 1_250_000.5);
  assert.equal(nilai(m, 10.005), 10.01);
  const o = z.object({ harga: zx.money().default(0), opsional: zx.money().optional(), boleh_null: zx.money().nullable() });
  assert.deepEqual(nilai(o, { boleh_null: null }), { harga: 0, boleh_null: null });
  ditolak(o, { harga: null, boleh_null: null }, 'Wajib diisi');
  ditolak(o, { opsional: '', boleh_null: null }, 'Wajib diisi');
});

test('zx.dateLalu memakai tanggal hari ini zona RS; fhirDate(Date) memakai tanggal kalender lokal', () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const lokal = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  assert.equal(nilai(zx.dateLalu(), lokal), lokal);
  const besok = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  ditolak(zx.dateLalu(), `${besok.getFullYear()}-${p(besok.getMonth() + 1)}-${p(besok.getDate())}`, 'Tanggal tidak boleh melebihi hari ini');
  // 00:30 waktu lokal — toISOString() (UTC) akan memberi tanggal kemarin di WIB.
  assert.equal(fhirDate(new Date(2026, 0, 15, 0, 30)), '2026-01-15');
});

// ---- Endpoint (DB uji) -------------------------------------------------------------
let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

let server;
let base;
let cookie;
async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const api = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    body: await r.json().catch(() => null),
  }));
const galat = (r) => r.body?.error?.details ?? {};

after(async () => {
  if (server) await new Promise((r) => server.close(r));
  await pool.end().catch(() => {});
});

test('opname stok farmasi: qty_fisik null / "" → 422 (bukan stok batch di-nol-kan)', opts, async () => {
  await siapkan();
  for (const qty_fisik of [null, '']) {
    const r = await api('POST', '/farmasi/stok/penyesuaian', { depo_id: 1, barang_id: 1, no_batch: 'R2-UJI', qty_fisik, alasan: 'uji' });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(galat(r).qty_fisik, 'Jumlah fisik wajib diisi');
  }
});

test('diskon tagihan null / "" → 422 (bukan diskon Rp 0)', opts, async () => {
  await siapkan();
  for (const diskon of [null, '']) {
    const r = await api('PATCH', '/billing/tagihan/999999999/diskon', { diskon, alasan: 'uji' });
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(galat(r).diskon, 'Nominal wajib diisi');
  }
});

test('pengaturan keamanan: wajib_2fa_level / logout_idle_menit null → 422 (bukan 0 = nonaktif)', opts, async () => {
  await siapkan();
  // password_min tidak valid juga → dijamin tidak ada yang tersimpan walau terjadi regresi.
  const r = await api('PUT', '/pengaturan/keamanan', { wajib_2fa_level: null, logout_idle_menit: '', password_min: 1 });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(galat(r).wajib_2fa_level, 'Wajib diisi');
  assert.equal(galat(r).logout_idle_menit, 'Wajib diisi');
});

test('capaian indikator mutu: numerator/denominator null → 422', opts, async () => {
  await siapkan();
  const r = await api('PUT', '/mutu/capaian', { indikator_id: null, periode: '2026-01', numerator: null, denominator: '' });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(galat(r).numerator, 'Wajib diisi');
  assert.equal(galat(r).denominator, 'Wajib diisi');
});

test('master barang: harga_beli null → 422 (bukan Rp 0); parameter lab rujukan "" bukan 0', opts, async () => {
  await siapkan();
  // nama kosong → dijamin tidak tersimpan.
  const r = await api('POST', '/master/barang', { kode: 'R2-UJI', nama: '', harga_beli: null });
  assert.equal(r.status, 422, JSON.stringify(r.body));
  assert.equal(galat(r).harga_beli, 'Wajib diisi');
  const lab = await api('POST', '/master/lab-parameter', { kode: '', nama: '', rujukan_min: '', kritis_max: 'abc' });
  assert.equal(lab.status, 422, JSON.stringify(lab.body));
  assert.equal(galat(lab).rujukan_min, undefined, 'rujukan "" harus diterima sebagai null');
  assert.equal(galat(lab).kritis_max, 'Harus angka');
});

// ---- Galat duplikat → kolom (umpan balik form) --------------------------------------------
test('kolomDuplikat: nama indeks unik dipetakan ke kolom body', async () => {
  const { kolomDuplikat } = await import('../src/middlewares/error-handler.js');
  assert.deepEqual(kolomDuplikat("Duplicate entry 'IGD' for key 'unit.kode'", { kode: 'IGD', nama: 'x' }), { kode: 'Sudah dipakai data lain' });
  assert.deepEqual(kolomDuplikat("Duplicate entry '1' for key 'uk_pegawai_nip'", { nip: '1', nama: 'x' }), { nip: 'Sudah dipakai data lain' });
  // indeks gabungan tanpa kolom yang cocok → tetap pesan umum
  assert.equal(kolomDuplikat("Duplicate entry '1-2' for key 'x.uq_pemetaan'", { kunci: 'a', unit_id: 2 }), undefined);
  assert.equal(kolomDuplikat(undefined, { kode: 'a' }), undefined);
  assert.equal(kolomDuplikat("Duplicate entry 'a' for key 'kode'", [1]), undefined);
});

test('master unit kode duplikat → 409 dengan galat kolom "kode" (form bisa menandai isian)', opts, async () => {
  await siapkan();
  const ada = await queryOne('SELECT kode FROM unit WHERE deleted_at IS NULL LIMIT 1');
  const r = await api('POST', '/master/unit', { kode: ada.kode, nama: 'Uji duplikat R2', jenis: 'POLI' });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(galat(r).kode, 'Sudah dipakai data lain');
});
