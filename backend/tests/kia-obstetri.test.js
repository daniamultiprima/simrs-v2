/**
 * Uji KIA OBSTETRI (migrasi 809, modul kia-obstetri):
 *   - unit: klasifikasi Robson (semua grup 1–10 + 2a/2b/4a/4b, data kurang, data tidak konsisten),
 *     rekap tabel Robson, decision-to-incision, durasi & urutan kala, payor Jampersal bawaan.
 *   - API: ringkasan persalinan (validasi, simpan, Robson dihitung server, hapus), laporan Robson +
 *     CSV, data gelang bayi (ibu, No. RM ibu, waktu & BB lahir), template consent obstetri/neonatus.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji DB_PASSWORD= node --test --test-concurrency=1 tests/kia-obstetri.test.js
 * Uji API dilewati bila DB tidak terjangkau, memakai port 3306 (DB kerja), atau migrasi 809 belum dijalankan.
 * Data uji berawalan "UJO"; tanggal persalinan uji di Maret 2003 agar laporan periode itu terisolasi.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { klasifikasiRobson, rekapRobson, rekapDdi, menitDdi, durasiKala, cekUrutanKala, KODE_GRUP } from '../src/modules/kia-obstetri/robson.js';
import { DEFAULT_LANJUT, gabungPengaturan } from '../src/modules/klaim/pengaturan-lanjut.js';

// =============================================================================
// UNIT — Robson
// =============================================================================
const dasar = { paritas: 0, riwayat_sc: 0, onset: 'SPONTAN', jumlah_janin: 1, presentasi: 'KEPALA', usia_gestasi_minggu: 39 };
const grup = (ubah) => klasifikasiRobson({ ...dasar, ...ubah }).grup;

test('Robson: grup 1–5 (tunggal, kepala, aterm)', () => {
  assert.equal(grup({}), '1');
  assert.equal(grup({ onset: 'INDUKSI' }), '2a');
  assert.equal(grup({ onset: 'SC_SEBELUM_PERSALINAN' }), '2b');
  assert.equal(grup({ paritas: 2 }), '3');
  assert.equal(grup({ paritas: 1, onset: 'INDUKSI' }), '4a');
  assert.equal(grup({ paritas: 3, onset: 'SC_SEBELUM_PERSALINAN' }), '4b');
  assert.equal(grup({ paritas: 1, riwayat_sc: 1 }), '5');
  assert.equal(grup({ paritas: 2, riwayat_sc: 2, onset: 'SC_SEBELUM_PERSALINAN' }), '5');
  assert.equal(grup({ paritas: 2, riwayat_sc: 1, onset: 'INDUKSI' }), '5');
  assert.equal(grup({ usia_gestasi_minggu: 37 }), '1', 'tepat 37 minggu = aterm');
  assert.equal(grup({ usia_gestasi_minggu: 42, paritas: 1 }), '3');
});

test('Robson: grup 6–10 (sungsang, ganda, lintang, preterm)', () => {
  assert.equal(grup({ presentasi: 'SUNGSANG' }), '6');
  assert.equal(grup({ presentasi: 'SUNGSANG', onset: 'SC_SEBELUM_PERSALINAN', usia_gestasi_minggu: 34 }), '6', 'sungsang mendahului preterm');
  assert.equal(grup({ presentasi: 'SUNGSANG', paritas: 1 }), '7');
  assert.equal(grup({ presentasi: 'SUNGSANG', paritas: 2, riwayat_sc: 1 }), '7');
  assert.equal(grup({ jumlah_janin: 2 }), '8');
  assert.equal(grup({ jumlah_janin: 3, presentasi: 'LINTANG', usia_gestasi_minggu: 30, paritas: 1, riwayat_sc: 1 }), '8', 'ganda mendahului semua');
  assert.equal(grup({ presentasi: 'LINTANG' }), '9');
  assert.equal(grup({ presentasi: 'LINTANG', usia_gestasi_minggu: 33, paritas: 1, riwayat_sc: 1 }), '9', 'lintang mendahului preterm');
  assert.equal(grup({ usia_gestasi_minggu: 36 }), '10');
  assert.equal(grup({ usia_gestasi_minggu: 30, paritas: 2, riwayat_sc: 1, onset: 'INDUKSI' }), '10', 'preterm kepala termasuk riwayat SC');
});

test('Robson: data kurang & tidak konsisten → tanpa grup', () => {
  const r = klasifikasiRobson({ ...dasar, presentasi: null, usia_gestasi_minggu: '' });
  assert.equal(r.grup, null);
  assert.deepEqual(r.kurang, ['presentasi', 'usia gestasi']);
  assert.match(klasifikasiRobson({ ...dasar, riwayat_sc: 1 }).galat, /Nulipara/);
  assert.match(klasifikasiRobson({ ...dasar, paritas: 1, riwayat_sc: 2 }).galat, /melebihi/);
  assert.ok(klasifikasiRobson({ ...dasar, onset: 'X' }).galat);
  assert.ok(klasifikasiRobson({ ...dasar, jumlah_janin: 0 }).galat);
  assert.equal(klasifikasiRobson({ ...dasar, paritas: '1', riwayat_sc: '0' }).grup, '3', 'angka berupa teks diterima');
  assert.equal(klasifikasiRobson({ ...dasar, onset: 'INDUKSI' }).utama, 2);
});

test('Robson: rekap tabel WHO (ukuran relatif, angka SC, kontribusi)', () => {
  const rows = [
    { robson_group: '1', sc: 0 }, { robson_group: '1', sc: 0 }, { robson_group: '1', sc: 1 }, { robson_group: '1', sc: 0 },
    { robson_group: '2a', sc: 1 }, { robson_group: '2b', sc: 1 },
    { robson_group: '5', sc: 1 }, { robson_group: '5', sc: 1 },
    { robson_group: '10', sc: 0 }, { robson_group: '3', sc: 0 },
    { robson_group: null, sc: 1 },
  ];
  const r = rekapRobson(rows);
  assert.equal(r.total, 10);
  assert.equal(r.total_sc, 5);
  assert.equal(r.angka_sc_pct, 50);
  assert.equal(r.tidak_terklasifikasi, 1);
  assert.equal(r.grup.length, 10);
  const g1 = r.grup[0];
  assert.deepEqual([g1.n, g1.sc, g1.ukuran_relatif_pct, g1.angka_sc_pct, g1.kontribusi_absolut_pct, g1.kontribusi_relatif_pct], [4, 1, 40, 25, 10, 20]);
  const g2 = r.grup[1];
  assert.deepEqual([g2.n, g2.sc, g2.angka_sc_pct], [2, 2, 100]);
  assert.deepEqual(g2.sub.map((s) => [s.grup, s.n, s.sc]), [['2a', 1, 1], ['2b', 1, 1]]);
  assert.equal(r.grup[4].kontribusi_relatif_pct, 40);
  assert.equal(r.grup[5].angka_sc_pct, null, 'grup kosong → angka SC null (bukan 0/0)');
  assert.equal(r.grup.reduce((s, g) => s + g.n, 0), r.total);
  assert.deepEqual(KODE_GRUP.length, 12);
});

test('Decision-to-incision: menit, median, kepatuhan kategori 1 ≤ 30 menit', () => {
  assert.equal(menitDdi('2026-01-01 10:00:00', '2026-01-01 10:25:30'), 25);
  assert.equal(menitDdi('2026-01-01 10:00', '2026-01-01 09:59'), null);
  assert.equal(menitDdi(null, '2026-01-01 10:00'), null);
  const r = rekapDdi([
    { sc_kategori: 1, sc_keputusan_at: '2026-01-01 10:00:00', sc_insisi_at: '2026-01-01 10:20:00' },
    { sc_kategori: 1, sc_keputusan_at: '2026-01-01 11:00:00', sc_insisi_at: '2026-01-01 11:30:00' },
    { sc_kategori: 1, sc_keputusan_at: '2026-01-01 12:00:00', sc_insisi_at: '2026-01-01 12:45:00' },
    { sc_kategori: 1, sc_keputusan_at: null, sc_insisi_at: '2026-01-01 12:45:00' },
    { sc_kategori: 4, sc_keputusan_at: '2026-01-01 07:00:00', sc_insisi_at: '2026-01-02 08:00:00' },
  ]);
  const k1 = r[0];
  assert.deepEqual([k1.n, k1.n_lengkap, k1.median_menit, k1.maks_menit, k1.target_menit, k1.patuh, k1.kepatuhan_pct], [4, 3, 30, 45, 30, 2, 66.7]);
  assert.equal(r[3].target_menit, null);
  assert.equal(r[3].kepatuhan_pct, null);
  assert.equal(r[1].n, 0);
});

test('Kala persalinan: durasi & urutan waktu', () => {
  const d = { mulai_kala1_at: '2026-01-01 01:00:00', pembukaan_lengkap_at: '2026-01-01 07:30:00', lahir_bayi_at: '2026-01-01 08:15:00', lahir_plasenta_at: '2026-01-01 08:25:00', akhir_kala4_at: '2026-01-01 10:25:00' };
  assert.deepEqual(durasiKala(d), { kala1_menit: 390, kala2_menit: 45, kala3_menit: 10, kala4_menit: 120 });
  assert.deepEqual(cekUrutanKala(d), {});
  const g = cekUrutanKala({ ...d, lahir_plasenta_at: '2026-01-01 08:00:00' });
  assert.ok(g.lahir_plasenta_at);
  assert.equal(Object.keys(g).length, 1, 'akhir kala IV tetap dibandingkan dengan waktu valid terakhir');
});

test('Payor E-Klaim: Jampersal bawaan tanpa payor_id/payor_cd (tidak dikarang)', () => {
  const j = DEFAULT_LANJUT.payor.find((p) => p.kode === 'JAMPERSAL');
  assert.ok(j);
  assert.equal(j.label, 'Jampersal (Jaminan Persalinan)');
  assert.equal(j.payor_id, '');
  assert.equal(j.payor_cd, '');
  assert.equal(j.nomor_klaim, true);
  assert.equal(j.bayi, false);
  assert.ok(gabungPengaturan({}).payor.some((p) => p.kode === 'JAMPERSAL'));
  assert.equal(DEFAULT_LANJUT.payor.find((p) => p.kode === 'JKN').payor_id, '3');
});

// =============================================================================
// API
// =============================================================================
process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kia_persalinan_ringkas'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 809 tidak tersedia' };

const T = `UJO${Date.now().toString().slice(-6)}`;
const ids = { unit: [], pasien: [], kunjungan: [] };
let server;
let base;
let cookie;

after(async () => {
  if (dbOk && server) {
    const del = async (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
    const ps = ids.pasien.length ? ids.pasien : [0];
    const kj = ids.kunjungan.length ? ids.kunjungan : [0];
    await del('DELETE FROM consent WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM kia_persalinan_ringkas WHERE kunjungan_id IN (?)', [kj]);
    await del('DELETE FROM kia_kelahiran WHERE kunjungan_id IN (?) OR bayi_pasien_id IN (?)', [kj, ps]);
    await del('DELETE FROM satusehat_antrian WHERE kunjungan_id IN (?)', [kj]);
    await del('DELETE FROM kunjungan WHERE id IN (?)', [kj]);
    await del('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ps]);
    await del('UPDATE pasien SET ibu_pasien_id = NULL WHERE id IN (?)', [ps]);
    await del('DELETE FROM pasien WHERE id IN (?)', [ps]);
    await del('DELETE FROM unit WHERE id IN (?)', [ids.unit.length ? ids.unit : [0]]);
  }
  server?.close();
  await pool.end();
});

const api = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => {
    const teks = await r.text();
    let json = null;
    try {
      json = JSON.parse(teks);
    } catch {
      /* CSV */
    }
    return { status: r.status, json, teks, tipe: r.headers.get('content-type') };
  });

const ctx = {};
async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  const u = await query('INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, ?)', [T, `VK Uji ${T}`, 'RAWAT_INAP']);
  ids.unit.push(u.insertId);
  const dokter = await queryOne("SELECT id FROM nakes WHERE profesi IN ('DOKTER','DOKTER_SPESIALIS') AND aktif = 1 ORDER BY id LIMIT 1");
  ctx.dokter = dokter.id;
  ctx.umum = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  const pasien = async (rm, nama, jk, tgl, extra = {}) => {
    const r = await query('INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, ibu_pasien_id, jam_lahir, alamat) VALUES (?, ?, ?, ?, ?, ?, ?)', [rm, nama, jk, tgl, extra.ibu ?? null, extra.jam ?? null, 'Jl. Uji Obstetri']);
    ids.pasien.push(r.insertId);
    return r.insertId;
  };
  const kunjungan = async (pid, suf) => {
    const r = await query(
      "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai) VALUES (?, ?, 'RI', ?, ?, ?, 'DILAYANI', NOW() - INTERVAL 1 DAY, NOW() - INTERVAL 1 DAY)",
      [`${T}-${suf}`, pid, u.insertId, ctx.dokter, ctx.umum],
    );
    ids.kunjungan.push(r.insertId);
    return r.insertId;
  };
  ctx.ibu = await pasien(`${T}I`, 'NY. SARI UJI OBSTETRI', 'P', '1995-05-05');
  ctx.kid = await kunjungan(ctx.ibu, 'I');
  ctx.ibu2 = await pasien(`${T}J`, 'NY. DEWI UJI OBSTETRI', 'P', '1990-01-01');
  ctx.kid2 = await kunjungan(ctx.ibu2, 'J');
  ctx.pria = await pasien(`${T}L`, 'TN. UJI OBSTETRI', 'L', '1990-01-01');
  ctx.kidPria = await kunjungan(ctx.pria, 'L');
  // Bayi lahir kemarin (umur < 1 th → gelang bayi & consent wajib wali); ringkasan persalinan uji tetap bertanggal 2003.
  const kemarin = new Date(Date.now() - 86_400_000);
  ctx.tglBayi = `${kemarin.getFullYear()}-${String(kemarin.getMonth() + 1).padStart(2, '0')}-${String(kemarin.getDate()).padStart(2, '0')}`;
  ctx.bayi = await pasien(`${T}B`, 'BY NY SARI UJI OBSTETRI', 'L', ctx.tglBayi, { ibu: ctx.ibu, jam: '08:15:00' });
  ctx.kidBayi = await kunjungan(ctx.bayi, 'B');
  await query(
    "INSERT INTO kia_kelahiran (kunjungan_id, ibu_pasien_id, urutan, jumlah_bayi, waktu_lahir, jenis_kelamin, berat_lahir_gram, usia_gestasi_minggu, cara_lahir, bayi_pasien_id) VALUES (?, ?, 1, 1, ?, 'L', 3150, 39, 'SC', ?)",
    [ctx.kid, ctx.ibu, `${ctx.tglBayi} 08:15:00`, ctx.bayi],
  );
}

const persalinanSc = () => ({
  mulai_kala1_at: '2003-03-10 01:00', pembukaan_lengkap_at: '', lahir_bayi_at: '2003-03-10 08:15', lahir_plasenta_at: '2003-03-10 08:20', akhir_kala4_at: '2003-03-10 10:20',
  paritas: 0, riwayat_sc: 0, onset: 'INDUKSI', induksi_metode: ['MISOPROSTOL', 'OKSITOSIN', 'OKSITOSIN'], jumlah_janin: 1, presentasi: 'KEPALA', usia_gestasi_minggu: 39,
  cara_persalinan: 'SC', indikasi_sc: 'Gawat janin', sc_kategori: 1, sc_keputusan_at: '2003-03-10 07:30', sc_insisi_at: '2003-03-10 08:05',
  perdarahan_ml: 600, robekan_perineum: null, catatan: 'Uji Robson',
});

test('Ringkasan persalinan: validasi yang dicerminkan form', opts, async () => {
  await siapkan();
  const kasus = [
    [{ sc_kategori: null }, 'sc_kategori'],
    [{ indikasi_sc: '' }, 'indikasi_sc'],
    [{ induksi_metode: [] }, 'induksi_metode'],
    [{ onset: 'SPONTAN' }, 'induksi_metode'],
    [{ sc_insisi_at: '2003-03-10 07:00' }, 'sc_insisi_at'],
    [{ lahir_plasenta_at: '2003-03-10 08:00' }, 'lahir_plasenta_at'],
    [{ riwayat_sc: 1 }, 'riwayat_sc'],
    [{ usia_gestasi_minggu: 50 }, 'usia_gestasi_minggu'],
    [{ robekan_perineum: 5 }, 'robekan_perineum'],
    [{ cara_persalinan: 'VAKUM' }, 'indikasi_sc'],
    [{ onset: 'SC_SEBELUM_PERSALINAN', induksi_metode: [], cara_persalinan: 'SPONTAN', indikasi_sc: null, sc_kategori: null, sc_keputusan_at: null, sc_insisi_at: null }, 'cara_persalinan'],
    [{ lahir_bayi_at: '2999-01-01 00:00' }, 'lahir_bayi_at'],
  ];
  for (const [ubah, field] of kasus) {
    const r = await api('PUT', `/kia-obstetri/kunjungan/${ctx.kid}/persalinan`, { ...persalinanSc(), ...ubah });
    assert.equal(r.status, 422, `${JSON.stringify(ubah)} → ${r.teks}`);
    assert.ok(r.json.error.details?.[field], `galat ${field}: ${JSON.stringify(r.json.error)}`);
  }
  const r = await api('PUT', `/kia-obstetri/kunjungan/${ctx.kidPria}/persalinan`, { ...persalinanSc() });
  assert.equal(r.status, 422, 'pasien laki-laki ditolak');
  assert.equal((await api('GET', `/kia-obstetri/kunjungan/${ctx.kid}/persalinan`)).json.data.data, null);
});

test('Ringkasan persalinan: simpan → Robson & DDI dihitung, saran dari kelahiran, ubah, hapus', opts, async () => {
  await siapkan();
  let r = await api('GET', `/kia-obstetri/kunjungan/${ctx.kid}/persalinan`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.data.saran, { lahir_bayi_at: `${ctx.tglBayi} 08:15:00`, jumlah_janin: 1, usia_gestasi_minggu: 39, cara_persalinan: 'SC' });
  assert.equal(r.json.data.kunjungan.jenis_kelamin, 'P');

  r = await api('PUT', `/kia-obstetri/kunjungan/${ctx.kid}/persalinan`, persalinanSc());
  assert.equal(r.status, 200, r.teks);
  const d = r.json.data;
  assert.equal(d.robson_group, '2a');
  assert.deepEqual(d.induksi_metode, ['MISOPROSTOL', 'OKSITOSIN']);
  assert.equal(d.ddi_menit, 35);
  assert.equal(d.pembukaan_lengkap_at, null);
  assert.deepEqual(d.durasi, { kala1_menit: null, kala2_menit: null, kala3_menit: 5, kala4_menit: 120 });
  assert.deepEqual(d.robson_kurang, []);

  // Data Robson belum lengkap tetap boleh disimpan (grup NULL), SC fields boleh tanpa cara persalinan.
  r = await api('PUT', `/kia-obstetri/kunjungan/${ctx.kid2}/persalinan`, { paritas: 2, riwayat_sc: 1, onset: 'SPONTAN', lahir_bayi_at: '2003-03-12 09:00', cara_persalinan: null, sc_keputusan_at: '2003-03-12 08:00' });
  assert.equal(r.status, 200, r.teks);
  assert.equal(r.json.data.robson_group, null);
  assert.deepEqual(r.json.data.robson_kurang, ['jumlah janin', 'presentasi', 'usia gestasi']);
  r = await api('PUT', `/kia-obstetri/kunjungan/${ctx.kid2}/persalinan`, { paritas: 2, riwayat_sc: 1, onset: 'SPONTAN', jumlah_janin: 1, presentasi: 'KEPALA', usia_gestasi_minggu: 38, lahir_bayi_at: '2003-03-12 09:00', cara_persalinan: 'SPONTAN', robekan_perineum: 2, perdarahan_ml: 250 });
  assert.equal(r.status, 200, r.teks);
  assert.equal(r.json.data.robson_group, '5');
  assert.equal(r.json.data.sc_keputusan_at, null, 'upsert mengosongkan kolom yang tidak dikirim');

  // Laporan periode Maret 2003 (terisolasi): 2 persalinan, 1 SC (grup 2a), DDI kategori 1 = 35 menit → tidak sesuai.
  r = await api('GET', '/kia-obstetri/robson?dari=2003-03-01&sampai=2003-03-31');
  assert.equal(r.status, 200, r.teks);
  const L = r.json.data;
  assert.equal(L.jumlah_catatan, 2);
  assert.equal(L.robson.total, 2);
  assert.equal(L.robson.total_sc, 1);
  assert.equal(L.robson.grup[1].sub[0].sc, 1);
  assert.equal(L.robson.grup[1].angka_sc_pct, 100);
  assert.equal(L.robson.grup[4].n, 1);
  assert.equal(L.robson.grup[4].angka_sc_pct, 0);
  assert.deepEqual([L.ddi[0].n, L.ddi[0].patuh, L.ddi[0].kepatuhan_pct], [1, 0, 0]);
  assert.deepEqual(L.ddi_tidak_sesuai.map((x) => [x.no_registrasi, x.menit]), [[`${T}-I`, 35]]);
  r = await api('GET', '/kia-obstetri/robson?dari=2003-03-31&sampai=2003-03-01');
  assert.equal(r.status, 422);

  r = await api('GET', '/kia-obstetri/robson?dari=2003-03-01&sampai=2003-03-31&format=csv');
  assert.equal(r.status, 200);
  assert.match(r.tipe, /text\/csv/);
  assert.match(r.teks, /Grup,Keterangan,Jumlah persalinan/);
  assert.match(r.teks, /\r\n2a,Induksi,1,1,50,100,50,100\r\n/);
  assert.match(r.teks, new RegExp(`${T}-I,1,35`));

  r = await api('DELETE', `/kia-obstetri/kunjungan/${ctx.kid2}/persalinan`);
  assert.equal(r.status, 200);
  assert.equal((await api('DELETE', `/kia-obstetri/kunjungan/${ctx.kid2}/persalinan`)).status, 404);
  assert.equal((await api('GET', '/kia-obstetri/robson?dari=2003-03-01&sampai=2003-03-31')).json.data.robson.total, 1);
});

test('Gelang bayi: identitas ibu, No. RM ibu, waktu & BB lahir', opts, async () => {
  await siapkan();
  let r = await api('GET', `/kia-obstetri/gelang-bayi/${ctx.kidBayi}`);
  assert.equal(r.status, 200, r.teks);
  const g = r.json.data;
  assert.equal(g.bayi.nama, 'BY NY SARI UJI OBSTETRI');
  assert.equal(g.bayi.no_rm, `${T}B`);
  assert.equal(g.bayi.waktu_lahir, `${ctx.tglBayi} 08:15:00`);
  assert.equal(g.bayi.jam_lahir_tercatat, true);
  assert.deepEqual(g.ibu, { pasien_id: ctx.ibu, no_rm: `${T}I`, nama: 'NY. SARI UJI OBSTETRI' });
  assert.equal(g.kelahiran.berat_lahir_gram, 3150);
  // Pasien tanpa tautan ibu → ibu null (gelang memakai nama ibu kandung bila ada).
  r = await api('GET', `/kia-obstetri/gelang-bayi/${ctx.kid2}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.ibu, null);
  assert.equal(r.json.data.kelahiran, null);
  assert.equal((await api('GET', '/kia-obstetri/gelang-bayi/999999999')).status, 404);
});

test('Consent obstetri & neonatus: template aktif, judul, render placeholder, isian wajib, wali untuk bayi', opts, async () => {
  await siapkan();
  let r = await api('GET', '/consent/template');
  assert.equal(r.status, 200);
  const kode = r.json.data.map((t) => t.kode);
  for (const k of ['OBS_SC', 'OBS_INDUKSI', 'OBS_ALAT', 'OBS_KURETASE', 'KB_PASCASALIN', 'NEO_RESUSITASI_RUJUKAN', 'NEO_FOTOTERAPI']) assert.ok(kode.includes(k), `template ${k}`);
  const tpl = Object.fromEntries(r.json.data.map((t) => [t.kode, t]));
  for (const t of Object.values(tpl).filter((x) => /^(OBS_|KB_|NEO_)/.test(x.kode))) {
    assert.equal(t.jenis, 'INFORMED');
    const fields = typeof t.fields === 'string' ? JSON.parse(t.fields) : t.fields;
    // Permenkes 290/2008: unsur penjelasan wajib ada & wajib diisi.
    for (const k of ['diagnosis', 'tindakan', 'tata_cara', 'tujuan', 'risiko', 'prognosis', 'alternatif', 'biaya']) assert.ok(fields.find((f) => f.key === k && f.wajib), `${t.kode}: ${k} wajib`);
    // Setiap placeholder di naskah punya isian atau konteks bawaan.
    const konteks = ['nama_pasien', 'no_rm', 'umur', 'nama_dokter', 'nama_rs', 'keputusan'];
    for (const [, k] of t.isi.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/g)) assert.ok(konteks.includes(k) || fields.some((f) => f.key === k), `${t.kode}: placeholder ${k}`);
  }

  r = await api('POST', '/consent', { template_id: tpl.OBS_SC.id, pasien_id: ctx.ibu, kunjungan_id: ctx.kid, dokter_id: ctx.dokter, data: { tindakan: 'SC darurat', indikasi: 'Gawat janin', diagnosis: 'G1P0A0 39 minggu, gawat janin' } });
  assert.equal(r.status, 201, r.teks);
  const c = r.json.data;
  assert.equal(c.judul, 'Persetujuan Tindakan Obstetri: Sectio Caesarea (Operasi Sesar) — SC darurat');
  assert.match(c.isi_snapshot, /NY\. SARI UJI OBSTETRI \(No\. RM UJO\d+I\)/);
  assert.match(c.isi_snapshot, /indikasi Gawat janin dan kategori urgensi \.{16}/);
  // Tanda tangan ditolak sebelum menyimpan berkas apa pun bila isian wajib belum lengkap.
  r = await api('POST', `/consent/${c.id}/tandatangan`, { keputusan: 'SETUJU', penanda_tangan_nama: 'Sari', penanda_tangan_hubungan: 'Diri sendiri', saksi1_nama: 'Bidan', ttd_pasien: 'data:image/png;base64,AAAA', ttd_dokter: 'data:image/png;base64,AAAA', ttd_saksi1: 'data:image/png;base64,AAAA' });
  assert.equal(r.status, 400);
  assert.match(r.json.error.message, /Kategori urgensi/);

  r = await api('POST', '/consent', { template_id: tpl.NEO_FOTOTERAPI.id, pasien_id: ctx.bayi, kunjungan_id: ctx.kidBayi, dokter_id: ctx.dokter, data: { tindakan: 'Fototerapi konvensional', indikasi: 'Bilirubin di atas ambang' } });
  assert.equal(r.status, 201, r.teks);
  assert.match(r.json.data.isi_snapshot, /selaku orang tua\/wali dari BY NY SARI UJI OBSTETRI/);
  assert.equal(r.json.data.kecakapan.belum_dewasa, true, 'bayi → wajib wali (kecakapan.js)');
});
