/**
 * Uji modul ODONTOGRAM.
 *  - Fungsi murni: validasi nomor gigi FDI & permukaan, normalisasi, DMF-T / def-t.
 *  - E2E dalam proses terhadap DATABASE UJI: snapshot per kunjungan (riwayat tidak ditimpa),
 *    salinan dasar dari kunjungan sebelumnya, validasi, tindakan + tagihan, final mengunci.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji_xxx node --test tests/odontogram.test.js
 * Bagian E2E dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIODO".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { hitungDmf, normalisasiGigi, permukaanGigi, validasiGigi, isGigiValid, saranKode } from '../src/modules/odontogram/odontogram.kode.js';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

// ---------------------------------------------------------------------------------
test('Nomor gigi FDI: tetap 11–48, sulung 51–85', () => {
  for (const g of [11, 18, 28, 38, 48, 51, 55, 65, 75, 85]) assert.equal(isGigiValid(g), true, String(g));
  for (const g of [10, 19, 49, 56, 86, 90, 0]) assert.equal(isGigiValid(g), false, String(g));
});

test('Permukaan: anterior I/V, posterior O/B, atas P, bawah L', () => {
  assert.deepEqual(permukaanGigi(11), ['M', 'D', 'I', 'V', 'P']);
  assert.deepEqual(permukaanGigi(36), ['M', 'D', 'O', 'B', 'L']);
  assert.deepEqual(permukaanGigi(54), ['M', 'D', 'O', 'B', 'P']);
  assert.deepEqual(permukaanGigi(83), ['M', 'D', 'I', 'V', 'L']);
});

test('Validasi gigi: kode & permukaan yang salah ditolak', () => {
  assert.equal(validasiGigi({ gigi: 36, permukaan: { O: 'car', M: 'amf' } }), null);
  assert.equal(validasiGigi({ gigi: 11, kondisi: 'rct', permukaan: { I: 'cof' } }), null);
  assert.match(validasiGigi({ gigi: 11, permukaan: { O: 'car' } }), /Oklusal/);
  assert.match(validasiGigi({ gigi: 36, permukaan: { P: 'car' } }), /Palatal/);
  assert.match(validasiGigi({ gigi: 36, kondisi: 'car' }), /per permukaan/);
  assert.match(validasiGigi({ gigi: 36, permukaan: { O: 'mis' } }), /bukan kode permukaan/);
  assert.match(validasiGigi({ gigi: 36, kondisi: 'zzz' }), /tidak dikenal/);
  assert.match(validasiGigi({ gigi: 36, kondisi: 'mis', permukaan: { O: 'car' } }), /tidak boleh/);
  assert.match(validasiGigi({ gigi: 99 }), /tidak sah/);
});

test('Normalisasi: gigi sehat dibuang, duplikat digabung (terakhir menang), urut', () => {
  const out = normalisasiGigi([{ gigi: 21, kondisi: 'sou' }, { gigi: 46, permukaan: { O: 'car' } }, { gigi: 11, kondisi: 'mis' }, { gigi: 46, permukaan: { O: 'amf', M: 'sou' } }]);
  assert.deepEqual(out, [
    { gigi: 11, kondisi: 'mis', permukaan: null, catatan: null },
    { gigi: 46, kondisi: null, permukaan: { O: 'amf' }, catatan: null },
  ]);
});

test('DMF-T & def-t: satu gigi dihitung sekali dengan prioritas D > F > M', () => {
  const dmf = hitungDmf([
    { gigi: 16, permukaan: { O: 'car' } }, // D
    { gigi: 26, permukaan: { O: 'amf', M: 'car' } }, // D (tumpatan + karies sekunder)
    { gigi: 36, permukaan: { O: 'cof' } }, // F
    { gigi: 46, kondisi: 'fmc' }, // F
    { gigi: 47, kondisi: 'rrx' }, // D (sisa akar tetap)
    { gigi: 18, kondisi: 'mis' }, // M
    { gigi: 17, permukaan: { O: 'fis' } }, // sealant tidak dihitung
    { gigi: 11, kondisi: 'rct' }, // PSA tanpa tumpatan tidak dihitung
    { gigi: 55, permukaan: { O: 'car' } }, // d
    { gigi: 65, kondisi: 'rrx' }, // e
    { gigi: 75, permukaan: { O: 'gif' } }, // f
    { gigi: 85, kondisi: 'mis' }, // sulung hilang tidak dihitung
  ]);
  assert.deepEqual(dmf, { d_tetap: 3, m_tetap: 1, f_tetap: 2, d_sulung: 1, e_sulung: 1, f_sulung: 1, dmft: 6, deft: 3 });
  assert.deepEqual(hitungDmf([]), { d_tetap: 0, m_tetap: 0, f_tetap: 0, d_sulung: 0, e_sulung: 0, f_sulung: 0, dmft: 0, deft: 0 });
});

test('Saran kode: sisa akar gigi sulung → ekstraksi gigi sulung (23.01)', () => {
  assert.equal(saranKode(46, 'rrx')[0].icd9, '23.09');
  assert.equal(saranKode(85, 'rrx')[0].icd9, '23.01');
  assert.equal(saranKode(46, 'car')[0].icd10, 'K02.1');
  assert.deepEqual(saranKode(46, 'zzz'), []);
});

// ---------------------------------------------------------------------------------
let server;
let base;
let cookie;
const ids = {};
const T = Date.now().toString().slice(-7);
let siap = null;

async function kunjunganBaru(waktu) {
  return (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, ?, 'DILAYANI', ?)",
    [`UJIODO-${T}-${Math.random().toString(36).slice(2, 7)}`, ids.pasien, ids.unit, ids.dokter, ids.penjamin, waktu],
  )).insertId;
}

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Poli Gigi Uji', 'POLI')", [`UJIODO${T}`])).insertId;
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'Drg Uji', 'DOKTER_GIGI')", [`UJIODO-D${T}`])).insertId;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN GIGI UJI', 'L', '1990-01-01')", [`G${T}`])).insertId;
  ids.layanan = (await query("INSERT INTO layanan (kode, nama, kategori) VALUES (?, 'Tumpatan Komposit Uji', 'TINDAKAN')", [`UJIODO-L${T}`])).insertId;
  await query("INSERT INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, jasa_pelayanan, berlaku_mulai) VALUES (?, NULL, 100000, 50000, '2020-01-01')", [ids.layanan]);
  ids.k1 = await kunjunganBaru('2026-10-01 09:00:00');
  ids.k2 = await kunjunganBaru('2026-11-01 09:00:00');
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

after(async () => {
  if (dbOk && ids.pasien) {
    const kids = [ids.k1, ids.k2].filter(Boolean);
    await query('DELETE t FROM odonto_tindakan t JOIN odonto_pemeriksaan o ON o.id = t.pemeriksaan_id WHERE o.pasien_id = ?', [ids.pasien]);
    await query('UPDATE odonto_pemeriksaan SET dasar_id = NULL WHERE pasien_id = ?', [ids.pasien]);
    await query('DELETE FROM odonto_pemeriksaan WHERE pasien_id = ?', [ids.pasien]);
    await query('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [kids]);
    await query('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [kids]);
    await query('DELETE FROM tindakan WHERE kunjungan_id IN (?)', [kids]);
    await query('DELETE FROM akses_rm_log WHERE pasien_id = ?', [ids.pasien]);
    await query('DELETE FROM kunjungan WHERE id IN (?)', [kids]);
    await query('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
    await query('DELETE FROM layanan WHERE id = ?', [ids.layanan]);
    await query('DELETE FROM nakes WHERE id = ?', [ids.dokter]);
    await query('DELETE FROM unit WHERE id = ?', [ids.unit]);
  }
  server?.close();
  await pool.end();
});

test('E2E: snapshot per kunjungan, dasar dari kunjungan lalu, riwayat tidak ditimpa', opts, async () => {
  await ready();
  const kosong = await call('GET', `/odontogram/kunjungan/${ids.k1}`);
  assert.equal(kosong.status, 200);
  assert.equal(kosong.json.data.pemeriksaan, null);
  assert.equal(kosong.json.data.dasar, null);

  // Permukaan tidak sah ditolak (422) dengan pesan per gigi.
  const salah = await call('PUT', `/odontogram/kunjungan/${ids.k1}`, { gigi: [{ gigi: 11, permukaan: { O: 'car' } }] });
  assert.equal(salah.status, 422, JSON.stringify(salah.json));
  assert.ok(salah.json.error.details['gigi.11']);

  const s1 = await call('PUT', `/odontogram/kunjungan/${ids.k1}`, {
    gigi: [{ gigi: 36, permukaan: { O: 'car' } }, { gigi: 18, kondisi: 'mis' }, { gigi: 21, kondisi: 'sou' }],
    oklusi: 'NORMAL_BITE',
    torus_palatinus: 'TIDAK_ADA',
    palatum: 'SEDANG',
  });
  assert.equal(s1.status, 200, JSON.stringify(s1.json));
  const p1 = s1.json.data;
  assert.equal(p1.gigi.length, 2, 'gigi sehat tidak disimpan');
  assert.equal(p1.d_tetap, 1);
  assert.equal(p1.m_tetap, 1);

  // Kunjungan kedua: belum ada snapshot → "dasar" berisi salinan kunjungan pertama.
  const k2 = await call('GET', `/odontogram/kunjungan/${ids.k2}`);
  assert.equal(k2.json.data.pemeriksaan, null);
  assert.equal(k2.json.data.dasar.id, p1.id);
  assert.equal(k2.json.data.dasar.gigi.length, 2);

  // Gigi 36 ditumpat pada kunjungan kedua.
  const s2 = await call('PUT', `/odontogram/kunjungan/${ids.k2}`, { gigi: [{ gigi: 36, permukaan: { O: 'cof' } }, { gigi: 18, kondisi: 'mis' }] });
  assert.equal(s2.status, 200, JSON.stringify(s2.json));
  const p2 = s2.json.data;
  assert.notEqual(p2.id, p1.id);
  assert.equal(p2.dasar_id, p1.id);
  assert.equal(p2.d_tetap, 0);
  assert.equal(p2.f_tetap, 1);

  // Snapshot kunjungan pertama tetap utuh.
  const lama = await call('GET', `/odontogram/pemeriksaan/${p1.id}`);
  assert.deepEqual(lama.json.data.gigi.find((g) => g.gigi === 36).permukaan, { O: 'car' });

  const riwayat = await call('GET', `/odontogram/pasien/${ids.pasien}/riwayat`);
  assert.equal(riwayat.json.data.length, 2);
  assert.equal(riwayat.json.data[0].id, p2.id, 'terbaru di atas');
});

test('E2E: tindakan gigi + tagihan, batal tindakan, final mengunci', opts, async () => {
  await ready();
  const p = (await call('GET', `/odontogram/kunjungan/${ids.k2}`)).json.data.pemeriksaan;
  const salah = await call('POST', `/odontogram/pemeriksaan/${p.id}/tindakan`, { gigi: 11, permukaan: 'O', tindakan: 'Tumpatan' });
  assert.equal(salah.status, 422, 'permukaan O tidak ada pada gigi 11');

  const t = await call('POST', `/odontogram/pemeriksaan/${p.id}/tindakan`, { gigi: 36, permukaan: 'o', icd10_kode: 'k02.1', icd9_kode: '23.2', tindakan: 'Tumpatan komposit', layanan_id: ids.layanan });
  assert.equal(t.status, 201, JSON.stringify(t.json));
  const tin = t.json.data.tindakan[0];
  assert.equal(tin.permukaan, 'O');
  assert.equal(tin.icd10_kode, 'K02.1');
  const item = await queryOne("SELECT ti.harga, ti.deskripsi FROM tagihan_item ti JOIN tagihan tg ON tg.id = ti.tagihan_id WHERE tg.kunjungan_id = ? AND ti.deleted_at IS NULL", [ids.k2]);
  assert.equal(Number(item.harga), 150000);
  assert.match(item.deskripsi, /gigi 36/);

  const b = await call('DELETE', `/odontogram/tindakan/${tin.id}`);
  assert.equal(b.status, 200, JSON.stringify(b.json));
  const sisa = await queryOne("SELECT COUNT(*) AS n FROM tagihan_item ti JOIN tagihan tg ON tg.id = ti.tagihan_id WHERE tg.kunjungan_id = ? AND ti.deleted_at IS NULL", [ids.k2]);
  assert.equal(Number(sisa.n), 0, 'item tagihan ikut dibatalkan');

  const f = await call('POST', `/odontogram/pemeriksaan/${p.id}/final`);
  assert.equal(f.status, 200);
  assert.equal(f.json.data.status, 'FINAL');
  const ubah = await call('PUT', `/odontogram/kunjungan/${ids.k2}`, { gigi: [] });
  assert.equal(ubah.status, 409);
  const tSetelahFinal = await call('POST', `/odontogram/pemeriksaan/${p.id}/tindakan`, { gigi: 36, tindakan: 'Kontrol' });
  assert.equal(tSetelahFinal.status, 409);

  const ref = await call('GET', '/odontogram/referensi');
  assert.ok(ref.json.data.kondisi.some((k) => k.kode === 'car' && k.lingkup === 'PERMUKAAN'));
});
