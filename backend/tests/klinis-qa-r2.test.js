/**
 * Uji regresi QA klinis putaran 2 (via frontend):
 *  1. Pulang rawat inap "Meninggal < / ≥ 48 jam" harus sesuai lama dirawat (dasar GDR/NDR RL 3) —
 *     dulu keadaan tertinggal nilai lama bila waktu pulang diubah setelah memilih cara pulang.
 *  2. WHO Surgical Safety Checklist: fase lengkap yang sudah dilewati (fase berikutnya lengkap /
 *     operasi sudah dimulai) tidak bisa disimpan ulang (petugas & jam konfirmasi tertimpa).
 *  3. Asesmen dibaca/diubah dengan skema VERSI SAAT DIISI (form_template_versi, migrasi 510) —
 *     dulu skema terkini dipakai sehingga isian lama hilang dari tampilan/cetak setelah template diubah.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji node --test tests/klinis-qa-r2.test.js
 *
 * Dilewati otomatis bila DB uji tidak terjangkau. Data uji berawalan "UJIR2" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

let dbOk = false;
let pool;
let query;
let queryOne;
let env;
try {
  ({ pool, query, queryOne } = await import('../src/db/pool.js'));
  ({ env } = await import('../src/config/env.js'));
  await query('SELECT 1 FROM jadwal_operasi LIMIT 1');
  dbOk = Number(env.DB_PORT) !== 3306; // jangan pernah menguji di database kerja
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

const RUN = `UJIR2${Date.now().toString(36).slice(-5).toUpperCase()}`;
const ids = { kunjungan: [], jadwal: [], template: [] };
let server;
let base;
let cookie;
let ready = null;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Ruang Uji QA R2', 'RAWAT_INAP')", [RUN])).insertId;
  ids.ok = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'OK Uji QA R2', 'OK')", [`${RUN}O`])).insertId;
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.dokter = (await queryOne("SELECT id FROM nakes WHERE profesi LIKE 'DOKTER%' AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI R2', 'L', '1970-01-01')", [`R2${Date.now().toString().slice(-9)}`])).insertId;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (ready ??= setup());

/** Kunjungan rawat inap yang mulai dirawat `jam` jam lalu (tanpa bed — cukup untuk aturan pulang). */
async function kunjunganRi(jam) {
  const id = (await query(
    `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, dokter_id, status, waktu_daftar, waktu_mulai)
     VALUES (?, ?, 'RI', ?, ?, ?, 'DILAYANI', NOW() - INTERVAL ? HOUR, NOW() - INTERVAL ? HOUR)`,
    [`${RUN}-${ids.kunjungan.length}`, ids.pasien, ids.unit, ids.penjamin, ids.dokter, jam, jam],
  )).insertId;
  ids.kunjungan.push(id);
  return id;
}

async function api(method, path, body) {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
}

after(async () => {
  try {
    if (dbOk && ids.unit) {
      const del = (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
      if (ids.jadwal.length) await del('DELETE FROM jadwal_operasi WHERE id IN (?)', [ids.jadwal]);
      if (ids.template.length) {
        await del('DELETE FROM asesmen WHERE template_id IN (?)', [ids.template]);
        await del('DELETE FROM form_template_versi WHERE template_id IN (?)', [ids.template]);
        await del('DELETE FROM form_template WHERE id IN (?)', [ids.template]);
      }
      if (ids.kunjungan.length) {
        // Pulang "Meninggal" otomatis membuat registrasi jenazah (modul jenazah).
        await del('DELETE jl FROM jenazah_layanan jl JOIN jenazah j ON j.id = jl.jenazah_id WHERE j.kunjungan_id IN (?)', [ids.kunjungan]);
        await del('DELETE FROM jenazah WHERE kunjungan_id IN (?)', [ids.kunjungan]);
        await del('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [ids.kunjungan]);
        await del('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [ids.kunjungan]);
        await del('DELETE FROM kunjungan_waktu WHERE kunjungan_id IN (?)', [ids.kunjungan]);
        await del('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
      }
      await del('DELETE FROM akses_rm_log WHERE pasien_id = ?', [ids.pasien]);
      await del('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
      await del('DELETE FROM unit WHERE id IN (?)', [[ids.unit, ids.ok]]);
    }
  } finally {
    server?.close();
    await pool?.end();
  }
});

test('Pulang rawat inap meninggal: keadaan < / ≥ 48 jam harus sesuai lama dirawat', opts, async () => {
  await siap();
  const kid = await kunjunganRi(20);
  const salah = await api('POST', `/kunjungan/${kid}/pulang`, { cara_pulang: 'MENINGGAL', keadaan_pulang: 'MENINGGAL_LEBIH_48' });
  assert.equal(salah.status, 422, JSON.stringify(salah.json));
  assert.match(salah.json.error.details.keadaan_pulang, /< 48 jam/);
  assert.equal((await queryOne('SELECT status FROM kunjungan WHERE id = ?', [kid])).status, 'DILAYANI');
  const benar = await api('POST', `/kunjungan/${kid}/pulang`, { cara_pulang: 'MENINGGAL', keadaan_pulang: 'MENINGGAL_KURANG_48' });
  assert.equal(benar.status, 200, JSON.stringify(benar.json));

  const lama = await kunjunganRi(60);
  const salah2 = await api('POST', `/kunjungan/${lama}/pulang`, { cara_pulang: 'MENINGGAL', keadaan_pulang: 'MENINGGAL_KURANG_48' });
  assert.equal(salah2.status, 422, JSON.stringify(salah2.json));
  assert.match(salah2.json.error.details.keadaan_pulang, /≥ 48 jam/);
});

test('Checklist WHO: fase lengkap yang sudah dilewati tidak bisa disimpan ulang', opts, async () => {
  await siap();
  const kid = await kunjunganRi(5);
  const tgl = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
  const j = await api('POST', '/kamar-operasi/jadwal', { kunjungan_id: kid, tanggal_operasi: tgl, ruang_ok: ids.ok, jenis_tindakan: `Uji ${RUN}`, dokter_operator_id: ids.dokter, prioritas: 'CITO', paksa: true });
  assert.equal(j.status, 201, JSON.stringify(j.json));
  const jid = j.json.data.id;
  ids.jadwal.push(jid);
  const def = (await api('GET', '/kamar-operasi/checklist-definisi')).json.data;
  const semua = (fase) => ({ items: Object.fromEntries(def[fase].items.map((i) => [i.key, true])) });
  const put = (fase, body) => api('PUT', `/kamar-operasi/jadwal/${jid}/checklist/${fase}`, body);

  assert.equal((await put('sign_in', semua('sign_in'))).status, 200);
  // Sign In boleh dikoreksi selama Time Out belum dikonfirmasi.
  assert.equal((await put('sign_in', { ...semua('sign_in'), catatan: 'koreksi' })).status, 200);
  assert.equal((await put('time_out', semua('time_out'))).status, 200);
  const ulangSignIn = await put('sign_in', semua('sign_in'));
  assert.equal(ulangSignIn.status, 409, JSON.stringify(ulangSignIn.json));
  const kosongkan = await put('sign_in', { items: {}, selesai: false });
  assert.equal(kosongkan.status, 409, 'Sign In tidak bisa dikosongkan setelah Time Out');

  for (const s of ['PERSIAPAN', 'BERLANGSUNG']) assert.equal((await api('POST', `/kamar-operasi/jadwal/${jid}/status`, { status: s })).status, 200);
  const ulangTimeOut = await put('time_out', semua('time_out'));
  assert.equal(ulangTimeOut.status, 409, 'Time Out terkunci setelah operasi dimulai');
  assert.equal((await put('sign_out', semua('sign_out'))).status, 200, 'Sign Out tetap bisa diisi saat operasi berlangsung');
});

const adaArsipVersi = dbOk && (await query('SELECT 1 FROM form_template_versi LIMIT 1').then(() => true, () => false));

test('Asesmen memakai skema versi saat diisi setelah template diubah', { skip: !adaArsipVersi && 'migrasi 510 belum dijalankan' }, async () => {
  await siap();
  const kid = await kunjunganRi(2);
  const skema1 = { sections: [{ id: 'a', title: 'Bagian A', fields: [{ key: 'keluhan_lama', type: 'text', label: 'Keluhan (v1)' }, { key: 'skor', type: 'radio', label: 'Skor', options: ['Rendah', 'Tinggi'] }] }] };
  const t = await api('POST', '/master/form-template', { kode: `${RUN}T`, nama: `Uji versi ${RUN}`, kategori: 'LAINNYA', berlaku_untuk: ['RI'], skema: skema1, versi: 7 });
  assert.equal(t.status, 201, JSON.stringify(t.json));
  ids.template.push(t.json.data.id);
  assert.equal(t.json.data.versi, 1, 'versi awal ditentukan server');
  const a = await api('POST', `/rme/kunjungan/${kid}/asesmen`, { template_id: t.json.data.id, data: { keluhan_lama: 'Nyeri dada', skor: 'Tinggi' } });
  assert.equal(a.status, 201, JSON.stringify(a.json));

  // Simpan ulang tanpa perubahan skema (urutan kunci berbeda) → versi tetap.
  const sama = await api('PATCH', `/master/form-template/${t.json.data.id}`, { nama: 'Uji versi (ganti nama)', skema: JSON.parse(JSON.stringify(skema1)), versi: 99 });
  assert.equal(sama.status, 200, JSON.stringify(sama.json));
  assert.equal(sama.json.data.versi, 1);

  // Template diubah: field lama dihapus, pilihan diganti → versi 2.
  const skema2 = { sections: [{ id: 'a', title: 'Bagian A', fields: [{ key: 'keluhan_baru', type: 'text', label: 'Keluhan utama' }, { key: 'skor', type: 'radio', label: 'Skor', options: ['1', '2'] }] }] };
  const ubah = await api('PATCH', `/master/form-template/${t.json.data.id}`, { skema: skema2, versi: 1 });
  assert.equal(ubah.status, 200, JSON.stringify(ubah.json));
  assert.equal(ubah.json.data.versi, 2);

  const d = await api('GET', `/rme/asesmen/${a.json.data.id}`);
  assert.equal(d.status, 200);
  const keys = d.json.data.skema.sections.flatMap((x) => x.fields.map((f) => f.key));
  assert.ok(keys.includes('keluhan_lama'), 'skema versi 1 dipakai untuk asesmen versi 1');
  assert.equal(d.json.data.versi_template_sekarang, 2);
  // Ubah isian asesmen lama (≤ 24 jam) memakai skema versi 1 → pilihan "Tinggi" tetap valid.
  const ed = await api('PATCH', `/rme/asesmen/${a.json.data.id}`, { data: { keluhan_lama: 'Nyeri dada kiri', skor: 'Tinggi' } });
  assert.equal(ed.status, 200, JSON.stringify(ed.json));
  assert.equal(ed.json.data.data.keluhan_lama, 'Nyeri dada kiri');
});
