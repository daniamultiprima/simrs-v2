/**
 * Uji AKSES FARMASI KLINIS LINTAS RUANG (migrasi 665) & SUMBER CETAK FORMULARIUM.
 *
 *  1. Apoteker yang akunnya dibatasi ke unit farmasi:
 *     - TANPA izin farmasi_klinis.semua_ruang → worklist PTO tidak memuat pasien ruang rawat, detail
 *       kunjungan RI & UDD ruang rawat ditolak (BUKAN_UNIT).
 *     - DENGAN izin → worklist PTO memuat pasien RI, detail kunjungan RI & UDD ruang rawat dibuka,
 *       tetapi kunjungan non-RI & unit non-rawat (poli) TETAP ditolak; akses tercatat di akses_rm_log.
 *  2. GET /dokumen/formularium?jenis=OBAT: bila formularium RS sudah ditetapkan → hanya obat
 *     FORMULARIUM/RESTRIKSI (sumber FORMULARIUM_RS); ?semua=1 → seluruh obat master (sumber MASTER).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/farmasi-klinis-lintas-ruang.test.js
 * Dilewati bila DB tidak terjangkau, tidak ada kunjungan RI aktif (jalankan db:demo), atau DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
let ri = null;
let nonRi = null;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM pto_catatan LIMIT 1');
    await queryOne('SELECT 1 FROM formularium_rs LIMIT 1');
    ri = await queryOne(
      `SELECT k.id, k.unit_id FROM kunjungan k JOIN unit u ON u.id = k.unit_id JOIN pasien p ON p.id = k.pasien_id
        WHERE k.jenis = 'RI' AND k.status IN ('MENUNGGU','DILAYANI','TRIASE') AND u.jenis IN ('RAWAT_INAP','ICU') AND p.is_rahasia = 0
        ORDER BY k.id DESC LIMIT 1`,
    );
    nonRi = await queryOne("SELECT k.id, k.unit_id FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.jenis IN ('RJ','IGD') AND p.is_rahasia = 0 ORDER BY k.id DESC LIMIT 1");
    if (!ri || !nonRi) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan kunjungan RI aktif tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], unit: [], formularium: [] };
const cookies = {};
let server;
let base;
let siap = null;

async function buatPeran(kode, izin) {
  const r = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJLR_${kode}_${T}`, `Uji LR ${kode} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(r.insertId);
  return r.insertId;
}
async function buatPengguna(nama, peranId, unitIds) {
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, unit_ids) VALUES (?, ?, 'x', ?, ?)", [
    `ujlr.${nama}.${T}`.toLowerCase(), `Uji ${nama}`, peranId, unitIds ? JSON.stringify(unitIds) : null,
  ]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  return r.insertId;
}
async function call(siapa, method, path) {
  const res = await fetch(base + path, { method, headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa] } });
  return { status: res.status, json: await res.json().catch(() => null) };
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.sa = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
    ids.depo = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'FARMASI')", [`UJLRD${T}`, `Depo Uji LR ${T}`])).insertId;
    ids.unit.push(ids.depo);
    ids.poli = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'POLI')", [`UJLRP${T}`, `Poli Uji LR ${T}`])).insertId;
    ids.unit.push(ids.poli);
    const DASAR = ['pto.lihat', 'pto.tulis', 'udd.lihat', 'udd.siapkan'];
    await buatPengguna('biasa', await buatPeran('APT', DASAR), [ids.depo]);
    await buatPengguna('klinis', await buatPeran('APTK', [...DASAR, 'farmasi_klinis.semua_ruang']), [ids.depo]);
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

test('Tanpa izin lintas ruang: apoteker ber-unit farmasi tidak bisa membuka PTO/UDD ruang rawat', opts, async () => {
  await persiapan();
  const daftar = await call('biasa', 'GET', '/farmasi-klinis/pto/pasien');
  assert.equal(daftar.status, 200, JSON.stringify(daftar.json));
  assert.ok(!daftar.json.data.some((r) => r.kunjungan_id === ri.id), 'pasien RI tidak tampil di worklist');
  assert.equal((await call('biasa', 'GET', `/farmasi-klinis/pto/kunjungan/${ri.id}`)).status, 403);
  assert.equal((await call('biasa', 'GET', `/farmasi-klinis/udd?unit_id=${ri.unit_id}`)).status, 403);
});

test('Dengan izin farmasi_klinis.semua_ruang: semua ruang rawat terbuka, unit/kunjungan non-rawat tetap ditolak', opts, async () => {
  await persiapan();
  const daftar = await call('klinis', 'GET', '/farmasi-klinis/pto/pasien');
  assert.equal(daftar.status, 200, JSON.stringify(daftar.json));
  assert.ok(daftar.json.data.some((r) => r.kunjungan_id === ri.id), 'pasien RI tampil di worklist');
  const ruang = await call('klinis', 'GET', `/farmasi-klinis/pto/pasien?unit_id=${ri.unit_id}`);
  assert.equal(ruang.status, 200, JSON.stringify(ruang.json));
  const detail = await call('klinis', 'GET', `/farmasi-klinis/pto/kunjungan/${ri.id}`);
  assert.equal(detail.status, 200, JSON.stringify(detail.json));
  assert.equal(detail.json.data.kunjungan.id, ri.id);
  const udd = await call('klinis', 'GET', `/farmasi-klinis/udd?unit_id=${ri.unit_id}`);
  assert.equal(udd.status, 200, JSON.stringify(udd.json));
  // Pengecualian HANYA ruang rawat: poli & kunjungan RJ/IGD (di luar unitnya) tetap ditolak.
  assert.equal((await call('klinis', 'GET', `/farmasi-klinis/udd?unit_id=${ids.poli}`)).status, 403);
  assert.equal((await call('klinis', 'GET', `/farmasi-klinis/pto/pasien?unit_id=${ids.poli}`)).status, 403);
  assert.equal((await call('klinis', 'GET', `/farmasi-klinis/pto/kunjungan/${nonRi.id}`)).status, 403);
  // Akses lintas ruang tercatat di log akses rekam medis.
  const log = await queryOne(
    "SELECT sumber FROM akses_rm_log WHERE pengguna_id = ? AND kunjungan_id = ? AND sumber LIKE 'Farmasi klinis lintas ruang%' ORDER BY id DESC LIMIT 1",
    [ids.pengguna[1], ri.id],
  );
  assert.ok(log, 'akses tercatat dengan sumber lintas ruang');
});

test('Cetak formularium OBAT: hanya obat yang ditetapkan KFT bila formularium RS ada; ?semua=1 = master', opts, async () => {
  await persiapan();
  const obat = await query("SELECT id FROM barang WHERE jenis = 'OBAT' AND aktif = 1 AND deleted_at IS NULL AND id NOT IN (SELECT barang_id FROM formularium_rs) ORDER BY id LIMIT 2");
  assert.equal(obat.length, 2, 'butuh 2 obat aktif tanpa penetapan formularium');
  for (const [b, status] of [[obat[0].id, 'RESTRIKSI'], [obat[1].id, 'NON_FORMULARIUM']]) {
    ids.formularium.push((await query('INSERT INTO formularium_rs (barang_id, status, restriksi_indikasi) VALUES (?, ?, ?)', [b, status, status === 'RESTRIKSI' ? 'Uji indikasi' : null])).insertId);
  }
  const r = await call('sa', 'GET', '/dokumen/formularium?jenis=OBAT');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.sumber, 'FORMULARIUM_RS');
  assert.ok(r.json.data.items.length >= 1);
  assert.ok(r.json.data.items.every((i) => ['FORMULARIUM', 'RESTRIKSI'].includes(i.status_formularium)), 'hanya obat formularium/restriksi');
  const total = await queryOne(
    "SELECT COUNT(*) AS n FROM barang b JOIN formularium_rs f ON f.barang_id = b.id WHERE b.jenis = 'OBAT' AND b.aktif = 1 AND b.deleted_at IS NULL AND f.status IN ('FORMULARIUM','RESTRIKSI')",
  );
  assert.equal(r.json.data.total, Number(total.n));
  const restriksi = r.json.data.items.find((i) => i.status_formularium === 'RESTRIKSI' && i.restriksi_indikasi === 'Uji indikasi');
  assert.ok(restriksi, 'obat restriksi tampil dengan indikasinya');
  const semua = await call('sa', 'GET', '/dokumen/formularium?jenis=OBAT&semua=1');
  assert.equal(semua.json.data.sumber, 'MASTER');
  assert.ok(semua.json.data.total > r.json.data.total, 'daftar master lebih banyak dari formularium');
  const alkes = await call('sa', 'GET', '/dokumen/formularium?jenis=ALKES');
  assert.equal(alkes.json.data.sumber, 'MASTER');
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch {
      /* data uji yang masih dirujuk dibiarkan */
    }
  };
  if (dbOk && siap) {
    if (ids.formularium.length) await hapus('DELETE FROM formularium_rs WHERE id IN (?)', [ids.formularium]);
    if (ids.pengguna.length) {
      await hapus('DELETE FROM akses_rm_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM audit_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    if (ids.unit.length) await hapus('DELETE FROM unit WHERE id IN (?)', [ids.unit]);
  }
  server?.close();
  await pool.end();
});
