/**
 * Uji regresi QA1 (pendaftaran, pasien, antrean & layar, portal, verifikasi) — bug yang ditemukan lewat UI.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/qa1-pendaftaran.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIQA1".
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
const bookingIds = [];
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
  const poli = await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
  const dokter = await queryOne("SELECT id FROM nakes WHERE aktif = 1 AND deleted_at IS NULL AND profesi IN ('DOKTER','DOKTER_SPESIALIS','DOKTER_GIGI') ORDER BY id LIMIT 1");
  const umum = await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND aktif = 1 ORDER BY id LIMIT 1");
  const bpjs = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND aktif = 1 ORDER BY id LIMIT 1");
  const jadwal = await queryOne('SELECT id, unit_id, nakes_id FROM jadwal_dokter WHERE aktif = 1 ORDER BY id LIMIT 1');
  ref = { poli: poli.id, dokter: dokter.id, umum: umum.id, bpjs: bpjs?.id, jadwal };
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

async function pasienUji(suffix, extra = {}) {
  const n = String(++urut).padStart(2, '0');
  const nik = `320101${T}${n}`.padEnd(16, '7').slice(0, 16);
  const r = await query(
    'INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nik, no_bpjs) VALUES (?, ?, ?, ?, ?, ?)',
    [`8${T}${n}`, `UJIQA1 ${suffix} ${T}`, 'P', extra.tanggal_lahir ?? '1985-07-09', nik, extra.no_bpjs ?? null],
  );
  pasienIds.push(r.insertId);
  return { id: r.insertId, no_rm: `8${T}${n}` };
}

after(async () => {
  if (dbOk && bookingIds.length) await query('DELETE FROM portal_booking WHERE id IN (?)', [bookingIds]);
  if (dbOk && pasienIds.length) await query('UPDATE pasien SET deleted_at = COALESCE(deleted_at, NOW()), nik = NULL, no_bpjs = NULL WHERE id IN (?)', [pasienIds]);
  server?.close();
  await pool.end();
});

test('Daftar kunjungan BPJS tanpa No. kartu (pasien juga tanpa No. BPJS) ditolak — sama dengan Ubah penjamin', opts, async () => {
  await ready();
  if (!ref.bpjs) return;
  const p = await pasienUji('TANPAKARTU');
  const r = await call('POST', '/kunjungan', { pasien_id: p.id, jenis: 'RJ', unit_id: ref.poli, dokter_id: ref.dokter, penjamin_id: ref.bpjs, abaikan_kuota: true });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  assert.match(r.json.error.details?.no_kartu ?? '', /wajib/i);
  const n = await queryOne('SELECT COUNT(*) AS n FROM kunjungan WHERE pasien_id = ?', [p.id]);
  assert.equal(Number(n.n), 0, 'kunjungan JKN tanpa kartu tidak boleh terbentuk');
});

test('Gabung pasien — label pencarian manual memakai tanggal lahir DD/MM/YYYY', opts, async () => {
  await ready();
  const p = await pasienUji('CARI');
  const r = await call('GET', `/pasien-gabung/cari?q=${p.no_rm}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const opt = r.json.data.find((x) => x.value === p.id);
  assert.ok(opt, 'pasien uji harus ditemukan');
  assert.doesNotMatch(opt.label, /\d{4}-\d{2}-\d{2}/, 'label tidak boleh memuat tanggal ISO');
  assert.match(opt.label, /09\/07\/1985/);
});

test('Layar farmasi publik — satu nomor antrean tampil sekali per kelompok walau memuat >1 resep', opts, async () => {
  await ready();
  const { dataFarmasi } = await import('../src/modules/display/display.service.js');
  const d = await dataFarmasi([]);
  for (const kel of ['diproses', 'siap', 'selesai']) {
    const kunci = d[kel].map((x) => `${x.depo_id}|${x.kode}`);
    assert.equal(new Set(kunci).size, kunci.length, `nomor ganda di kelompok ${kel}: ${kunci.join(',')}`);
  }
});

test('Check-in booking portal di luar hari-H — pesan tanggal DD/MM/YYYY (dibaca pasien di anjungan)', opts, async () => {
  await ready();
  if (!ref.jadwal) return;
  const p = await pasienUji('BOOKING');
  const besok = new Date(Date.now() + 86_400_000 + 7 * 3_600_000).toISOString().slice(0, 10); // WIB
  const kode = `WB${besok.slice(2).replaceAll('-', '')}Q${T.slice(-4)}`.slice(0, 13);
  const r = await query(
    'INSERT INTO portal_booking (kode_booking, pasien_id, jadwal_id, unit_id, nakes_id, penjamin_id, tanggal, nomor_urut, keluhan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [kode, p.id, ref.jadwal.id, ref.jadwal.unit_id, ref.jadwal.nakes_id, ref.umum, besok, 99, 'UJIQA1'],
  );
  bookingIds.push(r.insertId);
  const res = await fetch(`${base}/antrean/publik/checkin`, { method: 'POST', headers: { 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: JSON.stringify({ kode }) });
  const j = await res.json();
  assert.equal(res.status, 409, JSON.stringify(j));
  const [y, m, dd] = besok.split('-');
  assert.match(j.error.message, new RegExp(`${dd}/${m}/${y}`));
  assert.doesNotMatch(j.error.message, /\d{4}-\d{2}-\d{2}/);
});
