/**
 * Uji API kelahiran (P2-17) sesuai alur layar RME → KIA & KB → Kelahiran (frontend features/kia/kelahiran-card.tsx):
 *   catat tanpa mendaftarkan bayi → GET daftar → "Daftarkan bayi" (pasien BY NY + kunjungan rawat gabung)
 *   → daftarkan ulang ditolak 409 → koreksi (PUT) tersinkron ke pasien bayi → hapus ditolak 409,
 *   lahir mati tidak bisa didaftarkan, batas validasi yang dicerminkan form (APGAR, PB, LK, BB, gestasi).
 * Melengkapi E2E di bed-kris-mpp.test.js (yang mendaftarkan bayi langsung saat POST).
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji DB_PASSWORD= node --test tests/kia-kelahiran.test.js
 * Dilewati bila DB tidak terjangkau, memakai port 3306 (DB kerja), atau migrasi 633 belum dijalankan.
 * Data uji berawalan "UJL" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kia_kelahiran'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 633 tidak tersedia' };

const T = `UJL${Date.now().toString().slice(-6)}`;
const ids = { unit: [], pasien: [], kunjungan: [] };
let server;
let base;
let cookie;

after(async () => {
  if (dbOk && server) {
    const del = async (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
    const ps0 = ids.pasien.length ? ids.pasien : [0];
    // Pasien bayi (ibu_pasien_id → ibu uji) & kunjungan turunan ikut dibersihkan.
    const bayi = (await query('SELECT id FROM pasien WHERE ibu_pasien_id IN (?)', [ps0]).catch(() => [])).map((r) => r.id);
    const ps = [...ps0, ...bayi];
    const kjAll = (await query('SELECT id FROM kunjungan WHERE pasien_id IN (?) OR id IN (?)', [ps, ids.kunjungan.length ? ids.kunjungan : [0]]).catch(() => [])).map((r) => r.id);
    const kj = kjAll.length ? kjAll : [0];
    await del('DELETE FROM kia_neonatal WHERE kunjungan_id IN (?) OR pasien_id IN (?)', [kj, ps]);
    await del('DELETE FROM kia_kelahiran WHERE kunjungan_id IN (?)', [kj]);
    const tg = (await query('SELECT id FROM tagihan WHERE kunjungan_id IN (?)', [kj]).catch(() => [])).map((r) => r.id);
    if (tg.length) {
      await del('DELETE FROM tagihan_item WHERE tagihan_id IN (?)', [tg]);
      await del('DELETE FROM tagihan WHERE id IN (?)', [tg]);
    }
    await del('DELETE FROM satusehat_antrian WHERE kunjungan_id IN (?)', [kj]);
    await del('UPDATE kunjungan SET kunjungan_asal_id = NULL WHERE id IN (?)', [kj]);
    await del('DELETE FROM kunjungan WHERE id IN (?)', [kj]);
    await del('DELETE FROM pasien_kontak WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ps]);
    await del('UPDATE pasien SET ibu_pasien_id = NULL WHERE id IN (?)', [ps]);
    await del('DELETE FROM pasien WHERE id IN (?)', [ps]);
    await del('DELETE FROM unit WHERE id IN (?)', [ids.unit.length ? ids.unit : [0]]);
  }
  server?.close();
  await pool.end();
});

const api = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

const ctx = {};
async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  const u = await query('INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, ?)', [T, `Ruang Nifas Uji ${T}`, 'RAWAT_INAP']);
  ids.unit.push(u.insertId);
  const ibu = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nik, alamat) VALUES (?, 'NY. RINA UJI LAHIR', 'P', '1994-03-03', NULL, 'Jl. Uji No. 2')", [T.slice(-12)]);
  ids.pasien.push(ibu.insertId);
  ctx.ibu = ibu.insertId;
  const dokter = await queryOne("SELECT id FROM nakes WHERE profesi IN ('DOKTER','DOKTER_SPESIALIS') AND aktif = 1 ORDER BY id LIMIT 1");
  ctx.dokter = dokter.id;
  ctx.umum = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  const k = await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai) VALUES (?, ?, 'RI', ?, ?, ?, 'DILAYANI', NOW() - INTERVAL 1 DAY, NOW() - INTERVAL 1 DAY)",
    [`${T}-RI`, ctx.ibu, u.insertId, ctx.dokter, ctx.umum],
  );
  ids.kunjungan.push(k.insertId);
  ctx.kid = k.insertId;
  const p = (n) => String(n).padStart(2, '0');
  const fmt = (d) => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:00`;
  ctx.waktu = fmt(new Date(Date.now() - 3 * 3_600_000));
  ctx.waktuKoreksi = fmt(new Date(Date.now() - 4 * 3_600_000 - 17 * 60_000));
}

const dasar = () => ({
  waktu_lahir: ctx.waktu, jenis_kelamin: 'P', status_lahir: 'HIDUP', berat_lahir_gram: 3100, panjang_badan_cm: 49.5, lingkar_kepala_cm: 33.5,
  usia_gestasi_minggu: 39, cara_lahir: 'VAKUM', penolong_id: ctx.dokter, apgar_1: 7, apgar_5: 9, apgar_10: 10, imd: true, catatan: 'Uji layar kelahiran',
});

test('Kelahiran: validasi batas yang dicerminkan form RME', opts, async () => {
  await siapkan();
  const kasus = [
    [{ apgar_1: 11 }, 'apgar_1'],
    [{ panjang_badan_cm: 71 }, 'panjang_badan_cm'],
    [{ lingkar_kepala_cm: 19 }, 'lingkar_kepala_cm'],
    [{ berat_lahir_gram: 150 }, 'berat_lahir_gram'],
    [{ usia_gestasi_minggu: 46 }, 'usia_gestasi_minggu'],
    [{ berat_lahir_gram: null }, 'berat_lahir_gram'], // wajib untuk lahir hidup
    [{ cara_lahir: 'LAIN' }, 'cara_lahir'],
    [{ urutan: 3, jumlah_bayi: 2 }, 'urutan'],
  ];
  for (const [ubah, field] of kasus) {
    const r = await api('POST', `/kia/kunjungan/${ctx.kid}/kelahiran`, { ...dasar(), daftarkan_bayi: false, ...ubah });
    assert.equal(r.status, 422, `${JSON.stringify(ubah)} → ${JSON.stringify(r.json)}`);
    assert.ok(r.json.error.details?.[field], `galat ${field}: ${JSON.stringify(r.json.error)}`);
  }
  assert.equal((await api('GET', `/kia/kunjungan/${ctx.kid}/kelahiran`)).json.data.kelahiran.length, 0);
});

test('Kelahiran: catat tanpa daftar → daftarkan bayi → tolak ganda → koreksi → tidak bisa dihapus', opts, async () => {
  await siapkan();
  let r = await api('POST', `/kia/kunjungan/${ctx.kid}/kelahiran`, { ...dasar(), jumlah_bayi: 2, daftarkan_bayi: false });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const l1 = r.json.data;
  assert.equal(l1.urutan, 1);
  assert.equal(l1.jumlah_bayi, 2);
  assert.equal(l1.bayi_pasien_id, null);
  assert.equal(Number(l1.panjang_badan_cm), 49.5);
  assert.ok(l1.penolong_nama);

  // Bayi kedua (kembar) lahir mati: tercatat, tidak bisa didaftarkan.
  r = await api('POST', `/kia/kunjungan/${ctx.kid}/kelahiran`, { waktu_lahir: ctx.waktu, jenis_kelamin: 'L', status_lahir: 'MATI_INTRAPARTUM', cara_lahir: 'VAKUM' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const l2 = r.json.data;
  assert.equal(l2.urutan, 2);
  r = await api('POST', `/kia/kelahiran/${l2.id}/daftarkan-bayi`, { kunjungan_bayi: true });
  assert.equal(r.status, 409);

  // Urutan yang sudah dipakai ditolak (form menandai "Bayi ke-1 sudah dicatat").
  r = await api('POST', `/kia/kunjungan/${ctx.kid}/kelahiran`, { ...dasar(), urutan: 1, jumlah_bayi: 2, daftarkan_bayi: false });
  assert.equal(r.status, 409);

  // GET daftar: bentuk respons yang dipakai layar.
  r = await api('GET', `/kia/kunjungan/${ctx.kid}/kelahiran`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.data.kelahiran.map((x) => x.urutan), [1, 2]);
  assert.equal(r.json.data.cara_lahir.VAKUM, 'Ekstraksi vakum');
  assert.equal(r.json.data.status_lahir.HIDUP, 'Lahir hidup');

  // Daftarkan bayi ke-1 → pasien "BY NY ... (1)" + kunjungan rawat gabung LAHIR_DI_RS.
  r = await api('POST', `/kia/kelahiran/${l1.id}/daftarkan-bayi`, { kunjungan_bayi: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = r.json.data;
  assert.equal(d.bayi_nama, 'BY NY RINA UJI LAHIR (1)');
  assert.ok(d.bayi_no_rm);
  assert.ok(d.bayi_kunjungan_id);
  assert.ok(d.bayi_no_registrasi);
  const bayi = await queryOne('SELECT * FROM pasien WHERE id = ?', [d.bayi_pasien_id]);
  assert.equal(Number(bayi.ibu_pasien_id), ctx.ibu);
  assert.equal(bayi.jenis_kelamin, 'P');
  const kb = await queryOne('SELECT * FROM kunjungan WHERE id = ?', [d.bayi_kunjungan_id]);
  assert.equal(kb.cara_masuk, 'LAHIR_DI_RS');
  assert.equal(Number(kb.kunjungan_asal_id), ctx.kid);
  // RL 3.7 pindah ke kunjungan bayi.
  assert.equal(Number((await queryOne('SELECT kunjungan_id FROM kia_neonatal WHERE id = ?', [d.kia_neonatal_id])).kunjungan_id), kb.id);

  // Daftarkan ulang ditolak.
  r = await api('POST', `/kia/kelahiran/${l1.id}/daftarkan-bayi`, { kunjungan_bayi: true });
  assert.equal(r.status, 409);

  // Koreksi: jam lahir & jenis kelamin tersinkron ke pasien bayi; status lahir mati ditolak.
  const waktuBaru = ctx.waktuKoreksi;
  r = await api('PUT', `/kia/kelahiran/${l1.id}`, { ...dasar(), waktu_lahir: waktuBaru, jenis_kelamin: 'L', apgar_10: null });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.apgar_10, null);
  const bayi2 = await queryOne('SELECT jenis_kelamin, jam_lahir FROM pasien WHERE id = ?', [d.bayi_pasien_id]);
  assert.equal(bayi2.jenis_kelamin, 'L');
  assert.equal(String(bayi2.jam_lahir).slice(0, 5), waktuBaru.slice(11, 16));
  r = await api('PUT', `/kia/kelahiran/${l1.id}`, { ...dasar(), status_lahir: 'MATI_ANTEPARTUM' });
  assert.equal(r.status, 409);

  // Hapus: terdaftar ditolak; lahir mati boleh.
  assert.equal((await api('DELETE', `/kia/kelahiran/${l1.id}`)).status, 409);
  assert.equal((await api('DELETE', `/kia/kelahiran/${l2.id}`)).status, 200);
  r = await api('GET', `/kia/kunjungan/${ctx.kid}/kelahiran`);
  assert.deepEqual(r.json.data.kelahiran.map((x) => x.id), [l1.id]);
});
