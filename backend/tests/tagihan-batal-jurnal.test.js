/**
 * BUG: kunjungan batal dengan tagihan yang pernah FINAL (sudah dijurnal) dulu hanya mengubah status tagihan ke BATAL
 * → jurnal pendapatan & kartu piutang tetap aktif. Kini billing/tagihan-batal.js membalik jurnal & menolkan piutang.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/tagihan-batal-jurnal.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');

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
const T = Date.now().toString().slice(-6);
const ids = {};
let siap = null;
let n = 0;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const u = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'Poli Uji TBJ', 'POLI', 'B')", [`UJITBJ${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'UJI TBJ DOKTER', 'DOKTER')", [`UJITBJ${T}`])).insertId;
}
const ready = () => (siap ??= setup());
const call = (method, path, body) =>
  fetch(`${base}${path}`, {
    method,
    headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json() }));
const tunggu = async (fn, pesan) => {
  for (let i = 0; i < 80; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(pesan);
};

/** Kunjungan TERDAFTAR + biaya administrasi → FINAL (dijurnal). */
async function kunjunganFinal(nominal = 25000) {
  n += 1;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1990-01-01')", [`B${T}${n}`, `UJITBJ PASIEN ${n}`])).insertId;
  const kid = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status) VALUES (?, ?, 'RJ', ?, ?, 1, 'TERDAFTAR')",
    [`UJITBJ-${T}-${n}`, pasienId, ids.unit, ids.dokter],
  )).insertId;
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'UJI TBJ administrasi', qty: 1, harga: nominal, refTipe: 'kunjungan_admin', refId: kid }));
  assert.equal((await call('POST', `/billing/tagihan/${tid}/final`, {})).status, 200);
  const j = await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'TAGIHAN_FINAL' AND ref_id = ? AND status = 'POSTED'", [tid]), 'jurnal tagihan');
  const p = await queryOne("SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = 'PASIEN'", [tid]);
  assert.equal(Number(p.nominal), nominal);
  return { kid, tid, jurnalId: j.id };
}

async function assertDibatalkanBersih({ tid, jurnalId }) {
  assert.equal((await queryOne('SELECT status FROM tagihan WHERE id = ?', [tid])).status, 'BATAL');
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [jurnalId])).status, 'DIBATALKAN');
  const rev = await queryOne("SELECT id FROM jurnal WHERE sumber = 'PEMBALIK' AND ref_tipe = 'jurnal' AND ref_id = ? AND status = 'POSTED'", [jurnalId]);
  assert.ok(rev, 'ada jurnal pembalik');
  // Jurnal asal + pembalik: saldo bersih tiap akun 0.
  const net = await query(
    'SELECT akun_id, SUM(debit) - SUM(kredit) AS s FROM jurnal_detail WHERE jurnal_id IN (?, ?) GROUP BY akun_id HAVING ABS(s) > 0.001',
    [jurnalId, rev.id],
  );
  assert.deepEqual(net, []);
  const piutang = await query('SELECT nominal, status FROM piutang WHERE tagihan_id = ?', [tid]);
  assert.ok(piutang.length > 0);
  for (const p of piutang) {
    assert.equal(Number(p.nominal), 0);
    assert.equal(p.status, 'BATAL');
  }
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS n FROM tagihan_item WHERE tagihan_id = ? AND deleted_at IS NULL', [tid])).n), 0);
}

after(async () => {
  if (dbOk && ids.unit) {
    await query('UPDATE unit SET aktif = 0 WHERE id = ?', [ids.unit]).catch(() => {});
    await query('UPDATE nakes SET aktif = 0 WHERE id = ?', [ids.dokter]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Kunjungan batal dengan tagihan FINAL → jurnal pendapatan dibalik & piutang dinolkan', opts, async () => {
  await ready();
  const k = await kunjunganFinal(25000);
  const r = await call('POST', `/kunjungan/${k.kid}/batal`, { alasan: 'pasien tidak jadi berobat' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await assertDibatalkanBersih(k);
});

test('Tagihan sempat FINAL lalu dibuka kembali (TERBUKA, jurnal masih aktif) → kunjungan batal tetap membalik jurnal', opts, async () => {
  await ready();
  const k = await kunjunganFinal(30000);
  assert.equal((await call('POST', `/billing/tagihan/${k.tid}/buka`, { alasan: 'koreksi' })).status, 200);
  assert.equal((await queryOne('SELECT status FROM tagihan WHERE id = ?', [k.tid])).status, 'TERBUKA');
  const r = await call('POST', `/kunjungan/${k.kid}/batal`, { alasan: 'salah daftar poli' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  await assertDibatalkanBersih(k);
});

test('Tagihan sudah dibayar → kunjungan tidak bisa dibatalkan (pembayaran harus dibatalkan dulu)', opts, async () => {
  await ready();
  const k = await kunjunganFinal(20000);
  const bayar = await call('POST', `/billing/tagihan/${k.tid}/bayar`, { metode: 'TUNAI', jumlah: 20000 });
  assert.equal(bayar.status, 200, JSON.stringify(bayar.json));
  const r = await call('POST', `/kunjungan/${k.kid}/batal`, { alasan: 'coba batal' });
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /pembayaran/);
  assert.equal((await queryOne('SELECT status FROM kunjungan WHERE id = ?', [k.kid])).status, 'TERDAFTAR');
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [k.jurnalId])).status, 'POSTED');
  // Batalkan pembayaran → kunjungan bisa dibatalkan & jurnal dibalik.
  assert.equal((await call('POST', `/billing/pembayaran/${bayar.json.data.pembayaran_id}/batal`, { alasan: 'uang dikembalikan' })).status, 200);
  await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'PEMBAYARAN' AND ref_tipe = 'pembayaran' AND ref_id = ? AND status = 'DIBATALKAN'", [bayar.json.data.pembayaran_id]), 'jurnal pembayaran dibalik');
  assert.equal(Number((await queryOne("SELECT terbayar FROM piutang WHERE tagihan_id = ? AND porsi = 'PASIEN'", [k.tid])).terbayar), 0, 'terbayar piutang kembali 0');
  const r2 = await call('POST', `/kunjungan/${k.kid}/batal`, { alasan: 'pasien pulang' });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  await assertDibatalkanBersih(k);
});
