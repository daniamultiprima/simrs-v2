/**
 * Uji regresi audit klinis (kamar operasi, gizi, hemodialisa) — E2E dalam proses terhadap DB UJI.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji_xxx node --test tests/klinis-audit-b.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIKAB".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { CHECKLIST } = await import('../src/modules/kamar-operasi/module.js');
const { formatDate } = await import('../src/utils/date.js');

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
const ids = { pasien: [], kunjungan: [], mesin: [] };
const T = Date.now().toString().slice(-7);
let siap = null;

async function pasienBaru(nama) {
  const id = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1980-05-05')", [`K${T}${ids.pasien.length}`, nama])).insertId;
  ids.pasien.push(id);
  return id;
}
async function kunjunganRi(pasienId) {
  const id = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RI', ?, ?, ?, 'DILAYANI', NOW() - INTERVAL 1 DAY)",
    [`UJIKAB-${T}-${ids.kunjungan.length}`, pasienId, ids.unitRi, ids.dokter, ids.penjamin],
  )).insertId;
  ids.kunjungan.push(id);
  return id;
}

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  ids.admin = admin.id;
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.unitRi = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Ruang Uji KAB', 'RAWAT_INAP')", [`UJIKAB${T}`])).insertId;
  ids.unitOk = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'OK Uji KAB', 'OK')", [`UJIKABOK${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'dr. Uji KAB', 'DOKTER_SPESIALIS')", [`UJIKAB-D${T}`])).insertId;
  ids.unitHd = (await queryOne("SELECT id FROM unit WHERE jenis = 'HD' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1"))?.id;
  ids.diet = (await queryOne("SELECT kode FROM referensi WHERE kategori = 'DIET' AND aktif = 1 ORDER BY id LIMIT 1"))?.kode;
  ids.lain = (await queryOne("SELECT id FROM pengguna WHERE username <> 'admin' ORDER BY id LIMIT 1"))?.id;
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

after(async () => {
  if (dbOk && ids.unitRi) {
    const kids = ids.kunjungan.length ? ids.kunjungan : [0];
    const hdKunj = (await query('SELECT kunjungan_id FROM hd_sesi WHERE mesin_id IN (?)', [ids.mesin.length ? ids.mesin : [0]])).map((r) => r.kunjungan_id);
    const semua = [...kids, ...hdKunj];
    await query('DELETE FROM hd_observasi WHERE sesi_id IN (SELECT id FROM hd_sesi WHERE kunjungan_id IN (?))', [semua]);
    await query('DELETE FROM hd_sesi WHERE kunjungan_id IN (?)', [semua]);
    await query('DELETE FROM hd_mesin WHERE id IN (?)', [ids.mesin.length ? ids.mesin : [0]]);
    await query('DELETE FROM gizi_distribusi WHERE kunjungan_id IN (?)', [semua]);
    await query('DELETE FROM diet_order WHERE kunjungan_id IN (?)', [semua]);
    await query('DELETE FROM gizi_asesmen WHERE kunjungan_id IN (?)', [semua]);
    await query('DELETE l FROM laporan_operasi l JOIN jadwal_operasi j ON j.id = l.jadwal_id WHERE j.kunjungan_id IN (?)', [semua]);
    await query('DELETE FROM jadwal_operasi WHERE kunjungan_id IN (?)', [semua]);
    await query('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [semua]);
    await query('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [semua]);
    await query('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?) OR pasien_id IN (?)', [semua, ids.pasien.length ? ids.pasien : [0]]);
    await query('DELETE FROM kunjungan WHERE id IN (?)', [semua]);
    await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien.length ? ids.pasien : [0]]);
    await query('DELETE FROM nakes WHERE id = ?', [ids.dokter]);
    await query('DELETE FROM unit WHERE id IN (?)', [[ids.unitRi, ids.unitOk]]);
  }
  server?.close();
  await pool.end();
});

// ---------------------------------------------------------------------------------
test('Kamar operasi: checklist rusak → 422, SC emergensi wajib CITO, laporan terkunci setelah SELESAI', opts, async () => {
  await ready();
  const kid = await kunjunganRi(await pasienBaru('PASIEN OK UJI KAB'));
  const j = await call('POST', '/kamar-operasi/jadwal', { kunjungan_id: kid, tanggal_operasi: formatDate(), ruang_ok: ids.unitOk, jenis_tindakan: 'Appendektomi uji', dokter_operator_id: ids.dokter });
  assert.equal(j.status, 201, JSON.stringify(j.json));
  const id = j.json.data.id;

  // Body checklist tidak valid dulu memicu ZodError tak tertangani (500).
  const rusak = await call('PUT', `/kamar-operasi/jadwal/${id}/checklist/sign_in`, { items: 'bukan-objek' });
  assert.equal(rusak.status, 422, JSON.stringify(rusak.json));

  const sc = await call('PATCH', `/kamar-operasi/jadwal/${id}`, { is_sc_emergensi: true });
  assert.equal(sc.status, 400, 'SC emergensi pada jadwal elektif ditolak');

  const semua = (fase) => Object.fromEntries(CHECKLIST[fase].items.map((i) => [i.key, true]));
  for (const fase of ['sign_in', 'time_out']) {
    const r = await call('PUT', `/kamar-operasi/jadwal/${id}/checklist/${fase}`, { items: semua(fase) });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  }
  assert.equal((await call('POST', `/kamar-operasi/jadwal/${id}/status`, { status: 'PERSIAPAN' })).status, 200);
  const masaDepan = await call('POST', `/kamar-operasi/jadwal/${id}/status`, { status: 'BERLANGSUNG', waktu: `${formatDate(new Date(Date.now() + 2 * 86_400_000))} 10:00` });
  assert.equal(masaDepan.status, 422, 'waktu mulai di masa depan ditolak');
  assert.equal((await call('POST', `/kamar-operasi/jadwal/${id}/status`, { status: 'BERLANGSUNG' })).status, 200);
  assert.equal((await call('PUT', `/kamar-operasi/jadwal/${id}/checklist/sign_out`, { items: semua('sign_out') })).status, 200);
  assert.equal((await call('PUT', `/kamar-operasi/jadwal/${id}/laporan`, { diagnosa_pasca: 'Appendisitis akut' })).status, 200);
  const selesai = await call('POST', `/kamar-operasi/jadwal/${id}/status`, { status: 'SELESAI' });
  assert.equal(selesai.status, 200, JSON.stringify(selesai.json));

  const ubah = await call('PUT', `/kamar-operasi/jadwal/${id}/laporan`, { diagnosa_pasca: 'Diubah diam-diam' });
  assert.equal(ubah.status, 409, 'laporan operasi selesai terkunci');
  assert.equal((await call('POST', `/kamar-operasi/jadwal/${id}/koreksi`, { alasan: 'Salah diagnosis pasca' })).status, 200);
  const sesudahKoreksi = await call('PUT', `/kamar-operasi/jadwal/${id}/laporan`, { diagnosa_pasca: 'Appendisitis perforasi' });
  assert.equal(sesudahKoreksi.status, 200, JSON.stringify(sesudahKoreksi.json));
  assert.equal(sesudahKoreksi.json.data.laporan.diagnosa_pasca, 'Appendisitis perforasi');
});

test('Gizi: ganti order membuang porsi tertunda diet lama (tidak dobel), 409 bertanda DIET_AKTIF', opts, async () => {
  await ready();
  if (!ids.diet) return;
  const kid = await kunjunganRi(await pasienBaru('PASIEN GIZI UJI KAB'));
  const o1 = await call('POST', '/gizi/order', { kunjungan_id: kid, jenis_diet: ids.diet, waktu_makan: ['SIANG', 'MALAM'] });
  assert.equal(o1.status, 201, JSON.stringify(o1.json));
  const dobel = await call('POST', '/gizi/order', { kunjungan_id: kid, jenis_diet: ids.diet, waktu_makan: ['SIANG'] });
  assert.equal(dobel.status, 409);
  assert.equal(dobel.json.error.code, 'DIET_AKTIF');

  const gen = (waktu) => call('POST', '/gizi/distribusi/generate', { tanggal: formatDate(), waktu_makan: waktu, unit_id: ids.unitRi });
  assert.equal((await gen('SIANG')).json.data.dibuat, 1);

  const o2 = await call('POST', '/gizi/order', { kunjungan_id: kid, jenis_diet: ids.diet, bentuk_makanan: 'LUNAK', waktu_makan: ['SIANG'], ganti: true });
  assert.equal(o2.status, 201, JSON.stringify(o2.json));
  assert.equal((await gen('SIANG')).json.data.dibuat, 1);
  const porsi = await query("SELECT diet_order_id FROM gizi_distribusi WHERE kunjungan_id = ? AND tanggal = CURDATE() AND waktu_makan = 'SIANG'", [kid]);
  assert.equal(porsi.length, 1, 'hanya satu porsi siang (diet baru)');
  assert.equal(porsi[0].diet_order_id, o2.json.data.id);

  // Hentikan order → porsi yang belum diantar ikut hilang dari daftar dapur.
  assert.equal((await call('POST', `/gizi/order/${o2.json.data.id}/selesai`)).status, 200);
  assert.equal((await query("SELECT COUNT(*) AS n FROM gizi_distribusi WHERE kunjungan_id = ? AND status = 'DISIAPKAN'", [kid]))[0].n, 0);
});

test('Gizi: asesmen hanya boleh dihapus penulisnya', opts, async () => {
  await ready();
  if (!ids.lain) return;
  const kid = await kunjunganRi(await pasienBaru('PASIEN ADIME UJI KAB'));
  const milikLain = (await query('INSERT INTO gizi_asesmen (kunjungan_id, waktu, asesmen, created_by) VALUES (?, NOW(), ?, ?)', [kid, 'Asesmen orang lain', ids.lain])).insertId;
  const r = await call('DELETE', `/gizi/asesmen/${milikLain}`, { alasan: 'coba hapus' });
  assert.equal(r.status, 403, JSON.stringify(r.json));
  const sendiri = await call('POST', `/gizi/kunjungan/${kid}/asesmen`, { asesmen: 'Asesmen sendiri' });
  assert.equal(sendiri.status, 201, JSON.stringify(sendiri.json));
  assert.equal((await call('DELETE', `/gizi/asesmen/${sendiri.json.data.id}`, { alasan: 'salah pasien' })).status, 200);
});

test('Hemodialisa: mesin tidak bisa diganti saat berlangsung & tidak bisa dipakai dua sesi sekaligus', opts, async () => {
  await ready();
  if (!ids.unitHd) return;
  for (const n of [1, 2]) ids.mesin.push((await query("INSERT INTO hd_mesin (unit_id, kode, nama) VALUES (?, ?, 'Mesin uji')", [ids.unitHd, `UK${T}${n}`])).insertId);
  const [m1, m2] = ids.mesin;
  const p1 = await pasienBaru('PASIEN HD UJI KAB 1');
  const p2 = await pasienBaru('PASIEN HD UJI KAB 2');
  const s1 = await call('POST', '/hemodialisa/sesi', { pasien_id: p1, tanggal: formatDate(), shift: 'PAGI', mesin_id: m1 });
  assert.equal(s1.status, 201, JSON.stringify(s1.json));
  const s2 = await call('POST', '/hemodialisa/sesi', { pasien_id: p2, tanggal: formatDate(), shift: 'SIANG', mesin_id: m1 });
  assert.equal(s2.status, 201, JSON.stringify(s2.json));
  const pre = { bb_pre: 60, td_pre: '140/90' };
  assert.equal((await call('PATCH', `/hemodialisa/sesi/${s1.json.data.id}`, pre)).status, 200);
  assert.equal((await call('POST', `/hemodialisa/sesi/${s1.json.data.id}/mulai`)).status, 200);

  const ganti = await call('PATCH', `/hemodialisa/sesi/${s1.json.data.id}`, { mesin_id: m2 });
  assert.equal(ganti.status, 409, 'ganti mesin saat berlangsung ditolak');
  assert.equal((await call('PATCH', `/hemodialisa/sesi/${s1.json.data.id}`, { mesin_id: m1, catatan: 'mesin sama boleh' })).status, 200);

  assert.equal((await call('PATCH', `/hemodialisa/sesi/${s2.json.data.id}`, pre)).status, 200);
  const bentrok = await call('POST', `/hemodialisa/sesi/${s2.json.data.id}/mulai`);
  assert.equal(bentrok.status, 409, 'mesin masih dipakai sesi shift pagi');
});
