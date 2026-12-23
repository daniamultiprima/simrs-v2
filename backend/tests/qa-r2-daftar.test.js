/**
 * Uji regresi QA RONDE 2 area PENDAFTARAN & RAWAT JALAN (bug yang ditemukan lewat UI).
 *
 *   DB_PORT=3307 DB_NAME=r2_daftar node --test tests/qa-r2-daftar.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIR2D".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

let server;
let base;
let cookie;
const T = Date.now().toString().slice(-7);
const pasienIds = [];
const kunjunganIds = [];
let siap = null;
let ref = null;
let urut = 0;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const poli = await query("SELECT id FROM unit WHERE jenis = 'POLI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 2");
  const dokter = await queryOne("SELECT id FROM nakes WHERE aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI') ORDER BY id LIMIT 1");
  const umum = await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND aktif = 1 ORDER BY id LIMIT 1");
  const bpjs = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND aktif = 1 ORDER BY id LIMIT 1");
  ref = { poliA: poli[0].id, poliB: poli[1].id, dokter: dokter.id, umum: umum.id, bpjs: bpjs?.id };
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

/** Pasien uji langsung via SQL (NIK 16 digit & No. BPJS 13 digit unik). */
async function pasienUji(suffix, extra = {}) {
  const n = String(++urut).padStart(2, '0');
  const nik = `320101${T}${n}`.padEnd(16, '7').slice(0, 16);
  const r = await query(
    'INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nik, no_bpjs) VALUES (?, ?, ?, ?, ?, ?)',
    [`9${T}${n}`, `UJIR2D ${suffix} ${T}`, 'L', extra.tanggal_lahir ?? '1981-03-04', nik, extra.no_bpjs ?? null],
  );
  pasienIds.push(r.insertId);
  return { id: r.insertId, nik };
}

async function daftarRJ(pasienId, unitId) {
  const r = await call('POST', '/kunjungan', { pasien_id: pasienId, jenis: 'RJ', unit_id: unitId, dokter_id: ref.dokter, penjamin_id: ref.umum, abaikan_kuota: true });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  kunjunganIds.push(r.json.data.id);
  return r.json.data;
}

after(async () => {
  if (dbOk && kunjunganIds.length) {
    await query("UPDATE antrean SET status = 'BATAL' WHERE kunjungan_id IN (?)", [kunjunganIds]);
    await query("UPDATE kunjungan SET status = 'BATAL', alasan_batal = 'UJIR2D' WHERE id IN (?)", [kunjunganIds]);
  }
  if (dbOk && pasienIds.length) await query('UPDATE pasien SET deleted_at = COALESCE(deleted_at, NOW()), nik = NULL, no_bpjs = NULL WHERE id IN (?)', [pasienIds]);
  server?.close();
  await pool.end();
});

// ---------------------------------------------------------------------------------
test('Daftar kunjungan: cari NIK (16 digit) & No. BPJS (13 digit) menemukan kunjungannya', opts, async () => {
  await ready();
  const bpjs = `09${T}0000`.slice(0, 13).padEnd(13, '1');
  const p = await pasienUji('N', { no_bpjs: bpjs });
  const k = await daftarRJ(p.id, ref.poliA);
  for (const q of [p.nik, bpjs]) {
    const r = await call('GET', `/kunjungan?q=${q}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(r.json.data.some((x) => x.id === k.id), `pencarian ${q} harus menemukan kunjungan`);
  }
});

test('Daftar kunjungan: cari No. RM LAMA pasien yang sudah digabung menemukan kunjungan pasien tujuan', opts, async () => {
  await ready();
  const tetap = await pasienUji('T');
  const lama = await pasienUji('L');
  const noRmLama = (await queryOne('SELECT no_rm FROM pasien WHERE id = ?', [lama.id])).no_rm;
  await query('UPDATE pasien SET deleted_at = NOW(), digabung_ke_id = ?, nik = NULL WHERE id = ?', [tetap.id, lama.id]);
  const k = await daftarRJ(tetap.id, ref.poliA);
  const r = await call('GET', `/kunjungan?q=${noRmLama}`);
  assert.equal(r.status, 200);
  assert.ok(r.json.data.some((x) => x.id === k.id), 'No. RM lama harus menemukan kunjungan pasien tujuan');
});

test('Ubah kunjungan RJ: pindah ke poli tempat pasien SUDAH terdaftar hari ini ditolak (409)', opts, async () => {
  await ready();
  const p = await pasienUji('P');
  await daftarRJ(p.id, ref.poliA);
  const kb = await daftarRJ(p.id, ref.poliB);
  const r = await call('PATCH', `/kunjungan/${kb.id}`, { unit_id: ref.poliA });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.match(r.json.error.message, /sudah terdaftar/i);
  const n = await queryOne("SELECT COUNT(*) AS n FROM kunjungan WHERE pasien_id = ? AND unit_id = ? AND status <> 'BATAL'", [p.id, ref.poliA]);
  assert.equal(Number(n.n), 1, 'tidak boleh ada dua kunjungan aktif di poli yang sama');
});

test('Ubah kunjungan RJ: pindah poli setelah pasien DILAYANI ditolak; ganti dokter/keluhan tetap boleh', opts, async () => {
  await ready();
  const p = await pasienUji('D');
  const k = await daftarRJ(p.id, ref.poliA);
  await query("UPDATE kunjungan SET status = 'DILAYANI' WHERE id = ?", [k.id]);
  const r = await call('PATCH', `/kunjungan/${k.id}`, { unit_id: ref.poliB });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.match(r.json.error.message, /dilayani/i);
  const ok = await call('PATCH', `/kunjungan/${k.id}`, { keluhan_utama: 'UJIR2D keluhan' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});

test('Daftar kunjungan BPJS: No. kartu bukan 13 digit ditolak (sama dengan Ubah penjamin)', opts, async () => {
  await ready();
  if (!ref.bpjs) return;
  const p = await pasienUji('B');
  const r = await call('POST', '/kunjungan', { pasien_id: p.id, jenis: 'RJ', unit_id: ref.poliA, dokter_id: ref.dokter, penjamin_id: ref.bpjs, no_kartu: '12345', abaikan_kuota: true });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  assert.ok(r.json.error.details?.no_kartu, 'galat harus menunjuk field no_kartu');
  const n = await queryOne('SELECT COUNT(*) AS n FROM kunjungan WHERE pasien_id = ?', [p.id]);
  assert.equal(Number(n.n), 0);
});

test('Portal: minta OTP dengan No. RM LAMA (sudah digabung) mengirim kode ke pasien tujuan', opts, async () => {
  await ready();
  const tetap = await pasienUji('O', { tanggal_lahir: '1979-05-06' });
  await query("UPDATE pasien SET no_hp = '081200001111' WHERE id = ?", [tetap.id]);
  const lama = await pasienUji('X', { tanggal_lahir: '1979-05-06' });
  const noRmLama = (await queryOne('SELECT no_rm FROM pasien WHERE id = ?', [lama.id])).no_rm;
  await query('UPDATE pasien SET deleted_at = NOW(), digabung_ke_id = ?, nik = NULL WHERE id = ?', [tetap.id, lama.id]);
  const r = await fetch(`${base}/portal/otp/minta`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'simrs' },
    body: JSON.stringify({ identitas: noRmLama, tanggal_lahir: '1979-05-06' }),
  });
  assert.equal(r.status, 200, await r.text());
  const otp = await queryOne('SELECT pasien_id FROM portal_otp WHERE pasien_id = ? ORDER BY id DESC LIMIT 1', [tetap.id]);
  assert.ok(otp, 'OTP harus dibuat untuk pasien tujuan penggabungan');
});

test('Surat rawat inap: "Sudah pulang" wajib tanggal keluar ≥ masuk; field kondisional tersembunyi tidak disimpan', opts, async () => {
  await ready();
  const p = await pasienUji('S');
  const dasar = { jenis: 'KET_RAWAT_INAP', pasien_id: p.id, dokter_id: ref.dokter, tanggal: new Date().toISOString().slice(0, 10) };
  const a = await call('POST', '/surat', { ...dasar, data: { status_rawat: 'Sudah pulang', ruang: 'Melati', tanggal_masuk: '2026-01-10' } });
  assert.equal(a.status, 422, JSON.stringify(a.json));
  assert.ok(a.json.error.details?.['data.tanggal_keluar']);
  const b = await call('POST', '/surat', { ...dasar, data: { status_rawat: 'Sudah pulang', ruang: 'Melati', tanggal_masuk: '2026-01-10', tanggal_keluar: '2026-01-05' } });
  assert.equal(b.status, 422, JSON.stringify(b.json));
  const c = await call('POST', '/surat', { ...dasar, data: { status_rawat: 'Masih dirawat', ruang: 'Melati', tanggal_masuk: '2026-01-10', tanggal_keluar: '2026-01-12' } });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const row = await queryOne('SELECT data FROM surat WHERE id = ?', [c.json.data.id]);
  const data = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
  assert.equal(data.tanggal_keluar, undefined, 'tanggal keluar (tersembunyi saat "Masih dirawat") tidak boleh tersimpan');
  await query('UPDATE surat SET deleted_at = NOW() WHERE id = ?', [c.json.data.id]);
});
