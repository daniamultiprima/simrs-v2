/**
 * Uji DOKUMENTASI CEPAT (N2-28, migrasi 716):
 *  1. Sidik SOAP (JS) identik dengan rumus deteksi CPPT tersalin klaim/fraud.js (SHA2 MySQL).
 *  2. Placeholder aman: hanya daftar putih, tidak ada eval; data kosong → penanda "[belum ada: …]".
 *  3. Templat/teks cepat PRIBADI (pemilik saja) & UNIT (izin kelola_unit + unit kerja): 201/422/409/404/403,
 *     daftar untuk kunjungan & terapkan (placeholder terisi).
 *  4. Salin-maju CPPT: sumber pasien yang sama; isi identik tanpa konfirmasi → 422, dengan konfirmasi →
 *     salin_identik = 1; diedit → 0; PATCH menjadi identik wajib konfirmasi; sumber pasien lain → 422.
 *  5. Resep favorit pribadi & resep sebelumnya: 201/422 (obat nonaktif, racikan tidak konsisten)/409/404/403.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/dokumentasi-cepat.test.js
 * Dilewati bila DB tidak terjangkau, tabel 716 belum ada, tidak ada kunjungan aktif, atau DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { sidikSoap } = await import('../src/modules/dokumentasi-cepat/sidik.js');
const { isiPlaceholder, placeholderTakDikenal } = await import('../src/modules/dokumentasi-cepat/placeholder.js');

let dbOk = Number(env.DB_PORT) !== 3306;
let kj = null;
let kjLain = null;
let perawat = null;
let obat = [];
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM templat_cppt LIMIT 1');
    await queryOne('SELECT disalin_dari_id FROM cppt LIMIT 1');
    kj = await queryOne(
      `SELECT k.id, k.unit_id, k.pasien_id FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id
        WHERE k.status IN ('MENUNGGU','DILAYANI','TERDAFTAR') AND p.is_rahasia = 0 ORDER BY k.id DESC LIMIT 1`,
    );
    kjLain = kj
      ? await queryOne("SELECT k.id, k.unit_id, k.pasien_id FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.status IN ('MENUNGGU','DILAYANI','TERDAFTAR') AND p.is_rahasia = 0 AND k.pasien_id <> ? ORDER BY k.id DESC LIMIT 1", [kj.pasien_id])
      : null;
    perawat = await queryOne("SELECT id FROM nakes WHERE profesi = 'PERAWAT' AND deleted_at IS NULL ORDER BY id LIMIT 1");
    obat = await query("SELECT id FROM barang WHERE jenis = 'OBAT' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 2");
    if (!kj || !kjLain || !perawat || obat.length < 2) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 716 & kunjungan aktif tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], unit: [], barang: [], cppt: [], templat: [], favorit: [] };
const cookies = {};
const uid = {};
let server;
let base;
let siap = null;

async function buatPeran(kode, izin) {
  const r = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJDC_${kode}_${T}`, `Uji DC ${kode} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(r.insertId);
  return r.insertId;
}
async function buatPengguna(nama, peranId, unitIds = null) {
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, unit_ids) VALUES (?, ?, 'x', ?, ?)", [
    `ujdc.${nama}.${T}`.toLowerCase(), `Uji DC ${nama}`, peranId, unitIds ? JSON.stringify(unitIds) : null,
  ]);
  ids.pengguna.push(r.insertId);
  uid[nama] = r.insertId;
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}
async function call(siapa, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa], ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    ids.unitLain = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'POLI')", [`UJDC${T}`, `Poli Uji DC ${T}`])).insertId;
    ids.unit.push(ids.unitLain);
    const DOK = ['rme.lihat', 'rme.tulis', 'farmasi.resep'];
    await buatPengguna('dok', await buatPeran('DOK', DOK));
    await buatPengguna('lain', await buatPeran('LAIN', DOK));
    await buatPengguna('kepala', await buatPeran('KEP', ['rme.lihat', 'dokumentasi_cepat.kelola_unit']), [kj.unit_id]);
    await buatPengguna('baca', await buatPeran('BACA', ['rme.lihat']));
    ids.barangNonaktif = (await query("INSERT INTO barang (kode, nama, jenis, satuan, aktif) VALUES (?, ?, 'OBAT', 'tab', 0)", [`UJDC${T}`, `Obat Nonaktif Uji ${T}`])).insertId;
    ids.barang.push(ids.barangNonaktif);
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

test('Sidik SOAP JS = SHA2(CONCAT_WS(|, S, O, A, P)) MySQL (rumus deteksi CPPT tersalin)', opts, async () => {
  const kasus = [
    { subjective: 'Nyeri dada', objective: 'TD 120/80', assessment: 'Angina', plan: 'EKG' },
    { subjective: null, objective: 'Suhu 38,5 °C — “demam”', assessment: null, plan: 'Parasetamol' },
    { subjective: '', objective: null, assessment: 'x', plan: null },
    { subjective: null, objective: null, assessment: null, plan: null },
  ];
  for (const c of kasus) {
    const r = await queryOne("SELECT SHA2(CONCAT_WS('|', ?, ?, ?, ?), 256) AS s", [c.subjective, c.objective, c.assessment, c.plan]);
    assert.equal(sidikSoap(c), r.s, JSON.stringify(c));
  }
});

test('Placeholder: daftar putih, tanpa eval, kosong → penanda', () => {
  assert.deepEqual(placeholderTakDikenal('Halo {{nama_pasien}} {{ process.exit() }} {{rahasia}}'), ['rahasia']);
  const r = isiPlaceholder('Pasien {{nama_pasien}}, TD {{td}} mmHg. {{constructor}} <b>{{umur}}</b>', { nama_pasien: 'BUDI', td: null, umur: '30 tahun' });
  assert.equal(r.teks, 'Pasien BUDI, TD [belum ada: tekanan darah terakhir (mmhg)] mmHg. {{constructor}} <b>30 tahun</b>');
  assert.deepEqual(r.tidakTerisi, ['td']);
  assert.deepEqual(isiPlaceholder(null, {}), { teks: null, tidakTerisi: [] });
});

test('Templat & teks cepat PRIBADI: buat, validasi, unik, kepemilikan, terapkan', opts, async () => {
  await persiapan();
  const buruk = await call('dok', 'POST', '/dokumentasi-cepat/templat', { lingkup: 'PRIBADI', nama: 'X', subjective: 'Halo {{rahasia}}' });
  assert.equal(buruk.status, 422);
  assert.match(buruk.json.error.details.subjective, /rahasia/);
  assert.equal((await call('dok', 'POST', '/dokumentasi-cepat/templat', { lingkup: 'PRIBADI', nama: 'Kosong' })).status, 422);
  assert.equal((await call('dok', 'POST', '/dokumentasi-cepat/templat', { jenis: 'TEKS_CEPAT', lingkup: 'PRIBADI', nama: 'Tanpa kunci', isi: 'abc' })).status, 422);
  assert.equal((await call('baca', 'POST', '/dokumentasi-cepat/templat', { lingkup: 'PRIBADI', nama: 'X', subjective: 'y' })).status, 403);

  const t = await call('dok', 'POST', '/dokumentasi-cepat/templat', {
    lingkup: 'PRIBADI', nama: `Kontrol ${T}`, subjective: 'Pasien {{nama_pasien}} ({{umur}}) kontrol.', objective: 'TTV: {{ttv_terakhir}}', plan: 'Lanjut terapi', unit_id: ids.unitLain,
  });
  assert.equal(t.status, 201, JSON.stringify(t.json));
  ids.templat.push(t.json.data.id);
  assert.equal(t.json.data.unit_id, null, 'templat pribadi tidak terikat unit');
  const tc = await call('dok', 'POST', '/dokumentasi-cepat/templat', { jenis: 'TEKS_CEPAT', lingkup: 'PRIBADI', nama: 'Nyeri', singkatan: 'Nyeri', isi: 'Nyeri skala {{skala_nyeri}}/10', subjective: 'diabaikan' });
  assert.equal(tc.status, 201);
  ids.templat.push(tc.json.data.id);
  assert.equal(tc.json.data.singkatan, 'nyeri');
  assert.equal(tc.json.data.subjective, null, 'teks cepat tidak menyimpan S/O/A/P');
  const ganda = await call('dok', 'POST', '/dokumentasi-cepat/templat', { jenis: 'TEKS_CEPAT', lingkup: 'PRIBADI', nama: 'Nyeri 2', singkatan: 'nyeri', isi: 'x' });
  assert.equal(ganda.status, 409);
  // Pengguna lain boleh memakai kata kunci yang sama untuk teks cepat pribadinya.
  const lainTc = await call('lain', 'POST', '/dokumentasi-cepat/templat', { jenis: 'TEKS_CEPAT', lingkup: 'PRIBADI', nama: 'Nyeri', singkatan: 'nyeri', isi: 'x' });
  assert.equal(lainTc.status, 201);
  ids.templat.push(lainTc.json.data.id);

  // Kepemilikan: templat pribadi orang lain tidak terlihat (404) & tidak bisa diubah/dihapus/dipakai.
  assert.equal((await call('lain', 'GET', `/dokumentasi-cepat/templat/${t.json.data.id}`)).status, 404);
  assert.equal((await call('lain', 'PATCH', `/dokumentasi-cepat/templat/${t.json.data.id}`, { nama: 'Bajak' })).status, 404);
  assert.equal((await call('lain', 'DELETE', `/dokumentasi-cepat/templat/${t.json.data.id}`)).status, 404);
  assert.equal((await call('lain', 'POST', `/dokumentasi-cepat/templat/${t.json.data.id}/terapkan`, { kunjungan_id: kj.id })).status, 403);
  const daftarLain = await call('lain', 'GET', '/dokumentasi-cepat/templat');
  assert.ok(!daftarLain.json.data.some((x) => x.id === t.json.data.id));

  // PATCH: placeholder tak dikenal ditolak; kata kunci bentrok 409; ubah nama OK.
  assert.equal((await call('dok', 'PATCH', `/dokumentasi-cepat/templat/${t.json.data.id}`, { plan: '{{xx}}' })).status, 422);
  assert.equal((await call('dok', 'PATCH', `/dokumentasi-cepat/templat/${t.json.data.id}`, { subjective: null, objective: null, plan: null })).status, 422);
  const tc2 = await call('dok', 'POST', '/dokumentasi-cepat/templat', { jenis: 'TEKS_CEPAT', lingkup: 'PRIBADI', nama: 'Sesak', singkatan: 'sesak', isi: 'Sesak napas' });
  ids.templat.push(tc2.json.data.id);
  assert.equal((await call('dok', 'PATCH', `/dokumentasi-cepat/templat/${tc2.json.data.id}`, { singkatan: 'nyeri' })).status, 409);
  const ubah = await call('dok', 'PATCH', `/dokumentasi-cepat/templat/${t.json.data.id}`, { nama: `Kontrol rutin ${T}` });
  assert.equal(ubah.status, 200);
  assert.equal(ubah.json.data.nama, `Kontrol rutin ${T}`);

  // Daftar untuk kunjungan & terapkan.
  const untuk = await call('dok', 'GET', `/dokumentasi-cepat/kunjungan/${kj.id}/templat`);
  assert.equal(untuk.status, 200);
  assert.ok(untuk.json.data.some((x) => x.id === t.json.data.id));
  assert.ok(!untuk.json.data.some((x) => x.id === lainTc.json.data.id), 'templat pribadi orang lain tidak ikut');
  const ter = await call('dok', 'POST', `/dokumentasi-cepat/templat/${t.json.data.id}/terapkan`, { kunjungan_id: kj.id });
  assert.equal(ter.status, 200);
  const pasien = await queryOne('SELECT nama FROM pasien WHERE id = ?', [kj.pasien_id]);
  assert.ok(ter.json.data.hasil.subjective.startsWith(`Pasien ${pasien.nama} (`));
  assert.ok(!/\{\{/.test(ter.json.data.hasil.subjective + ter.json.data.hasil.objective));
  assert.equal((await queryOne('SELECT dipakai FROM templat_cppt WHERE id = ?', [t.json.data.id])).dipakai, 1);
  assert.equal((await call('dok', 'POST', `/dokumentasi-cepat/templat/${t.json.data.id}/terapkan`, {})).status, 422);
  assert.equal((await call('dok', 'POST', '/dokumentasi-cepat/templat/999999999/terapkan', { kunjungan_id: kj.id })).status, 404);

  // Nonaktif → tidak bisa dipakai; hapus → 404.
  await call('dok', 'PATCH', `/dokumentasi-cepat/templat/${tc2.json.data.id}`, { aktif: false });
  assert.equal((await call('dok', 'POST', `/dokumentasi-cepat/templat/${tc2.json.data.id}/terapkan`, { kunjungan_id: kj.id })).status, 403);
  assert.equal((await call('dok', 'DELETE', `/dokumentasi-cepat/templat/${tc2.json.data.id}`)).status, 200);
  assert.equal((await call('dok', 'GET', `/dokumentasi-cepat/templat/${tc2.json.data.id}`)).status, 404);
});

test('Templat UNIT: hanya pengelola unit (unit kerjanya), terlihat oleh PPA kunjungan unit tsb.', opts, async () => {
  await persiapan();
  assert.equal((await call('dok', 'POST', '/dokumentasi-cepat/templat', { lingkup: 'UNIT', unit_id: kj.unit_id, nama: 'X', subjective: 'y' })).status, 403);
  assert.equal((await call('kepala', 'POST', '/dokumentasi-cepat/templat', { lingkup: 'UNIT', nama: 'X', subjective: 'y' })).status, 422);
  assert.equal((await call('kepala', 'POST', '/dokumentasi-cepat/templat', { lingkup: 'UNIT', unit_id: ids.unitLain, nama: 'X', subjective: 'y' })).status, 403);
  // Pengelola unit tanpa rme.tulis tidak boleh membuat templat pribadi.
  assert.equal((await call('kepala', 'POST', '/dokumentasi-cepat/templat', { lingkup: 'PRIBADI', nama: 'X', subjective: 'y' })).status, 403);
  const u = await call('kepala', 'POST', '/dokumentasi-cepat/templat', { lingkup: 'UNIT', unit_id: kj.unit_id, nama: `Unit ${T}`, profesi: 'PERAWAT', assessment: 'Diagnosis: {{diagnosa}}' });
  assert.equal(u.status, 201, JSON.stringify(u.json));
  ids.templat.push(u.json.data.id);
  const kelola = await call('kepala', 'GET', '/dokumentasi-cepat/templat?lingkup=UNIT');
  assert.ok(kelola.json.data.find((x) => x.id === u.json.data.id)?.boleh_ubah);
  const lihat = await call('dok', 'GET', `/dokumentasi-cepat/templat/${u.json.data.id}`);
  assert.equal(lihat.status, 200);
  assert.equal(lihat.json.data.boleh_ubah, false);
  assert.equal((await call('dok', 'PATCH', `/dokumentasi-cepat/templat/${u.json.data.id}`, { nama: 'Bajak' })).status, 403);
  assert.equal((await call('dok', 'DELETE', `/dokumentasi-cepat/templat/${u.json.data.id}`)).status, 403);
  const untuk = await call('dok', 'GET', `/dokumentasi-cepat/kunjungan/${kj.id}/templat`);
  assert.ok(untuk.json.data.some((x) => x.id === u.json.data.id));
  const ter = await call('dok', 'POST', `/dokumentasi-cepat/templat/${u.json.data.id}/terapkan`, { kunjungan_id: kj.id });
  assert.equal(ter.status, 200);
  assert.ok(ter.json.data.hasil.assessment.startsWith('Diagnosis: '));
  // Kunjungan unit lain: templat unit ini tidak boleh dipakai pengguna yang bukan anggota unit tsb.
  if (kjLain.unit_id !== kj.unit_id) {
    assert.equal((await call('dok', 'POST', `/dokumentasi-cepat/templat/${u.json.data.id}/terapkan`, { kunjungan_id: kjLain.id })).status, 403);
  }
});

test('Salin-maju CPPT: penanda tersalin, isi identik wajib konfirmasi, konsisten dengan sidik fraud', opts, async () => {
  await persiapan();
  const isi = { subjective: `Keluhan uji ${T}`, objective: 'TD 120/80', assessment: 'Stabil', plan: 'Lanjut', penulis_id: perawat.id };
  const sumber = await call('dok', 'POST', `/rme/kunjungan/${kj.id}/cppt`, isi);
  assert.equal(sumber.status, 201, JSON.stringify(sumber.json));
  ids.cppt.push(sumber.json.data.id);

  const daftar = await call('dok', 'GET', `/dokumentasi-cepat/kunjungan/${kj.id}/cppt-sumber`);
  assert.equal(daftar.status, 200);
  const baris = daftar.json.data.find((c) => c.id === sumber.json.data.id);
  assert.ok(baris?.kunjungan_ini);
  const sql = await queryOne("SELECT SHA2(CONCAT_WS('|', subjective, objective, assessment, plan), 256) AS s FROM cppt WHERE id = ?", [sumber.json.data.id]);
  assert.equal(baris.sidik, sql.s, 'sidik sama dengan deteksi CPPT tersalin (fraud.js)');
  assert.equal((await call('baca', 'GET', `/dokumentasi-cepat/kunjungan/${kj.id}/cppt-sumber`)).status, 403);

  const identik = await call('dok', 'POST', `/rme/kunjungan/${kj.id}/cppt`, { ...isi, disalin_dari_id: sumber.json.data.id });
  assert.equal(identik.status, 422);
  assert.ok(identik.json.error.details.konfirmasi_salin);
  const konfirm = await call('dok', 'POST', `/rme/kunjungan/${kj.id}/cppt`, { ...isi, disalin_dari_id: sumber.json.data.id, konfirmasi_salin: true });
  assert.equal(konfirm.status, 201);
  ids.cppt.push(konfirm.json.data.id);
  assert.equal(konfirm.json.data.disalin_dari_id, sumber.json.data.id);
  assert.equal(konfirm.json.data.salin_identik, 1);
  assert.ok(konfirm.json.data.disalin_dari_waktu);

  const diedit = await call('dok', 'POST', `/rme/kunjungan/${kj.id}/cppt`, { ...isi, objective: 'TD 130/85', disalin_dari_id: sumber.json.data.id });
  assert.equal(diedit.status, 201);
  ids.cppt.push(diedit.json.data.id);
  assert.equal(diedit.json.data.salin_identik, 0);

  // PATCH kembali identik → wajib konfirmasi; dengan konfirmasi → salin_identik = 1.
  assert.equal((await call('dok', 'PATCH', `/rme/cppt/${diedit.json.data.id}`, { objective: 'TD 120/80' })).status, 422);
  const patch = await call('dok', 'PATCH', `/rme/cppt/${diedit.json.data.id}`, { objective: 'TD 120/80', konfirmasi_salin: true });
  assert.equal(patch.status, 200);
  assert.equal(patch.json.data.salin_identik, 1);
  const patch2 = await call('dok', 'PATCH', `/rme/cppt/${diedit.json.data.id}`, { plan: 'Lanjut + edukasi' });
  assert.equal(patch2.status, 200);
  assert.equal(patch2.json.data.salin_identik, 0);

  // Sumber dari pasien lain / tidak ada → 422; templat tidak ada → 422.
  const lainSrc = await call('dok', 'POST', `/rme/kunjungan/${kjLain.id}/cppt`, { subjective: `Lain ${T}`, penulis_id: perawat.id });
  assert.equal(lainSrc.status, 201);
  ids.cppt.push(lainSrc.json.data.id);
  const silang = await call('dok', 'POST', `/rme/kunjungan/${kj.id}/cppt`, { subjective: `Lain ${T}`, penulis_id: perawat.id, disalin_dari_id: lainSrc.json.data.id, konfirmasi_salin: true });
  assert.equal(silang.status, 422);
  assert.ok(silang.json.error.details.disalin_dari_id);
  assert.equal((await call('dok', 'POST', `/rme/kunjungan/${kj.id}/cppt`, { subjective: 'x', penulis_id: perawat.id, templat_id: 999999999 })).status, 422);
});

test('Resep favorit pribadi & resep sebelumnya (hanya mengisi formulir)', opts, async () => {
  await persiapan();
  const items = [
    { barang_id: obat[0].id, qty: 10, signa: '3x1', rute: 'Oral' },
    { barang_id: obat[0].id, qty: 5, signa: '2x1 bungkus', racikan_grup: 'R1', racikan_nama: 'Puyer', racikan_jumlah: 10 },
    { barang_id: obat[1].id, qty: 5, signa: '2x1 bungkus', racikan_grup: 'R1', racikan_nama: 'Puyer', racikan_jumlah: 10 },
  ];
  assert.equal((await call('baca', 'POST', '/dokumentasi-cepat/resep-favorit', { nama: 'X', items })).status, 403);
  assert.equal((await call('dok', 'POST', '/dokumentasi-cepat/resep-favorit', { nama: 'X', items: [] })).status, 422);
  const nonaktif = await call('dok', 'POST', '/dokumentasi-cepat/resep-favorit', { nama: 'X', items: [{ barang_id: ids.barangNonaktif, qty: 1, signa: '1x1' }] });
  assert.equal(nonaktif.status, 422);
  const racikSalah = await call('dok', 'POST', '/dokumentasi-cepat/resep-favorit', { nama: 'X', items: [items[1], { ...items[2], signa: '3x1' }] });
  assert.equal(racikSalah.status, 422);

  const f = await call('dok', 'POST', '/dokumentasi-cepat/resep-favorit', { nama: `ISPA ${T}`, catatan: 'Cek alergi', items });
  assert.equal(f.status, 201, JSON.stringify(f.json));
  ids.favorit.push(f.json.data.id);
  assert.equal(f.json.data.items.length, 3);
  assert.equal(f.json.data.items[0].barang_aktif, true);
  assert.equal((await call('dok', 'POST', '/dokumentasi-cepat/resep-favorit', { nama: `ISPA ${T}`, items })).status, 409);

  assert.equal((await call('lain', 'GET', `/dokumentasi-cepat/resep-favorit/${f.json.data.id}`)).status, 404);
  assert.equal((await call('lain', 'PATCH', `/dokumentasi-cepat/resep-favorit/${f.json.data.id}`, { nama: 'Bajak' })).status, 404);
  assert.equal((await call('lain', 'POST', `/dokumentasi-cepat/resep-favorit/${f.json.data.id}/pakai`)).status, 404);
  assert.ok(!(await call('lain', 'GET', '/dokumentasi-cepat/resep-favorit')).json.data.some((x) => x.id === f.json.data.id));

  const pakai = await call('dok', 'POST', `/dokumentasi-cepat/resep-favorit/${f.json.data.id}/pakai`);
  assert.equal(pakai.status, 200);
  assert.equal(pakai.json.data.items.length, 3);
  assert.equal((await queryOne('SELECT dipakai FROM resep_favorit WHERE id = ?', [f.json.data.id])).dipakai, 1);

  const ubah = await call('dok', 'PATCH', `/dokumentasi-cepat/resep-favorit/${f.json.data.id}`, { items: [items[0]] });
  assert.equal(ubah.status, 200);
  assert.equal(ubah.json.data.items.length, 1);
  // Obat dinonaktifkan setelah disimpan → tetap tampil tetapi ditandai.
  await query('UPDATE resep_favorit_item SET barang_id = ? WHERE favorit_id = ?', [ids.barangNonaktif, f.json.data.id]);
  const tanda = await call('dok', 'GET', `/dokumentasi-cepat/resep-favorit/${f.json.data.id}`);
  assert.equal(tanda.json.data.item_nonaktif, 1);

  const sebelum = await call('dok', 'GET', `/dokumentasi-cepat/kunjungan/${kj.id}/resep-sebelumnya`);
  assert.equal(sebelum.status, 200);
  assert.ok(Array.isArray(sebelum.json.data));
  for (const r of sebelum.json.data) assert.ok(Array.isArray(r.items));
  assert.equal((await call('baca', 'GET', `/dokumentasi-cepat/kunjungan/${kj.id}/resep-sebelumnya`)).status, 403);
  assert.equal((await call('dok', 'GET', '/dokumentasi-cepat/kunjungan/999999999/resep-sebelumnya')).status, 404);

  assert.equal((await call('dok', 'DELETE', `/dokumentasi-cepat/resep-favorit/${f.json.data.id}`)).status, 200);
  assert.equal((await call('dok', 'GET', `/dokumentasi-cepat/resep-favorit/${f.json.data.id}`)).status, 404);
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch (e) {
      console.error('[bersih]', e.message);
    }
  };
  if (dbOk && siap) {
    // CPPT salinan dihapus lebih dulu (FK disalin_dari_id).
    for (const id of [...ids.cppt].sort((a, b) => b - a)) await hapus('DELETE FROM cppt WHERE id = ?', [id]);
    if (ids.pengguna.length) {
      await hapus('DELETE FROM templat_cppt WHERE created_by IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM resep_favorit WHERE pemilik_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM akses_rm_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    if (ids.barang.length) await hapus('DELETE FROM barang WHERE id IN (?)', [ids.barang]);
    if (ids.unit.length) await hapus('DELETE FROM unit WHERE id IN (?)', [ids.unit]);
  }
  server?.close();
  await pool.end();
});
