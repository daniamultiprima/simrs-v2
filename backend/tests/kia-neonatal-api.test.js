/**
 * Uji API bayi baru lahir /kia-neonatal (migrasi 806) sesuai alur RME bayi → KIA & KB → BblPanel:
 *   kelahiran di kunjungan ibu (pasien bayi + rawat gabung) → ringkasan awal (jatuh tempo/terlambat)
 *   → esensial (validasi, HB0 dari tabel imunisasi) → sampel darah kering SHK+G6PD+CAH (validasi lab/spesimen)
 *   → PJB ulang lalu lulus → tolak skrining < 24 jam → KN1 (tanda bahaya wajib tindakan) → Ballard
 *   → ringkasan (bukti SHK BPJS) → worklist unit → ekspor CSV → hapus → kunjungan asing ditolak.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji DB_PASSWORD= node --test tests/kia-neonatal-api.test.js
 * Dilewati bila DB tidak terjangkau, memakai port 3306 (DB kerja), atau migrasi 806 belum dijalankan.
 * Data uji berawalan "UJN" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDateTime } = await import('../src/utils/date.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kia_skrining_bbl'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 806 tidak tersedia' };

const T = `UJN${Date.now().toString().slice(-6)}`;
const ids = { unit: [], pasien: [], kunjungan: [] };
let server;
let base;
let cookie;

after(async () => {
  if (dbOk && server) {
    const del = async (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
    const ps0 = ids.pasien.length ? ids.pasien : [0];
    const bayi = (await query('SELECT id FROM pasien WHERE ibu_pasien_id IN (?)', [ps0]).catch(() => [])).map((r) => r.id);
    const ps = [...ps0, ...bayi];
    const kjAll = (await query('SELECT id FROM kunjungan WHERE pasien_id IN (?) OR id IN (?)', [ps, ids.kunjungan.length ? ids.kunjungan : [0]]).catch(() => [])).map((r) => r.id);
    const kj = kjAll.length ? kjAll : [0];
    for (const t of ['kia_skrining_bbl', 'kia_kunjungan_neonatal', 'kia_ballard', 'kia_bbl_esensial']) await del(`DELETE FROM ${t} WHERE pasien_id IN (?)`, [ps]);
    await del('DELETE FROM imunisasi WHERE pasien_id IN (?)', [ps]);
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
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => {
    const text = await r.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: r.status, json, text, type: r.headers.get('content-type') };
  });

const jamLalu = (h) => formatDateTime(new Date(Date.now() - h * 3_600_000)).slice(0, 16) + ':00';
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
  ctx.unit = u.insertId;
  const ibu = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nik, alamat) VALUES (?, 'NY. SARI UJI NEONATAL', 'P', '1995-04-04', NULL, 'Jl. Uji Neonatal 3')", [T.slice(-12)]);
  ids.pasien.push(ibu.insertId);
  ctx.ibu = ibu.insertId;
  const lain = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'TN UJI LAIN', 'L', '1980-01-01')", [`${T.slice(-10)}X`]);
  ids.pasien.push(lain.insertId);
  const dokter = await queryOne("SELECT id FROM nakes WHERE profesi IN ('DOKTER','DOKTER_SPESIALIS') AND aktif = 1 ORDER BY id LIMIT 1");
  ctx.dokter = dokter.id;
  const bpjs = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND deleted_at IS NULL ORDER BY id LIMIT 1");
  const umum = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ctx.penjamin = bpjs?.id ?? umum;
  ctx.bpjs = Boolean(bpjs);
  const k = await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai) VALUES (?, ?, 'RI', ?, ?, ?, 'DILAYANI', NOW() - INTERVAL 3 DAY, NOW() - INTERVAL 3 DAY)",
    [`${T}-RI`, ctx.ibu, u.insertId, ctx.dokter, ctx.penjamin],
  );
  ids.kunjungan.push(k.insertId);
  ctx.kidIbu = k.insertId;
  const kl = await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai) VALUES (?, ?, 'RJ', ?, ?, ?, 'DILAYANI', NOW(), NOW())",
    [`${T}-RJ`, lain.insertId, u.insertId, ctx.dokter, umum],
  );
  ids.kunjungan.push(kl.insertId);
  ctx.kidLain = kl.insertId;
  ctx.lahir = jamLalu(30); // umur ±30 jam
  const r = await api('POST', `/kia/kunjungan/${ctx.kidIbu}/kelahiran`, {
    waktu_lahir: ctx.lahir, jenis_kelamin: 'L', status_lahir: 'HIDUP', berat_lahir_gram: 2300, usia_gestasi_minggu: 36, cara_lahir: 'SPONTAN', apgar_1: 8, apgar_5: 9, imd: true, daftarkan_bayi: true, kunjungan_bayi: true,
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ctx.bayi = r.json.data.bayi_pasien_id;
  ctx.kid = r.json.data.bayi_kunjungan_id;
  assert.ok(ctx.bayi && ctx.kid);
}

test('BBL: ringkasan awal bayi umur 30 jam', opts, async () => {
  await siapkan();
  const r = await api('GET', `/kia-neonatal/bayi/${ctx.bayi}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = r.json.data;
  assert.equal(d.lahir.lahir_di_rs, true);
  assert.equal(d.lahir.berat_lahir_gram, 2300);
  assert.ok(d.ringkasan.umur_jam >= 29 && d.ringkasan.umur_jam <= 30);
  const st = (k) => [...d.ringkasan.esensial, ...d.ringkasan.skrining, ...d.ringkasan.kn].find((x) => x.kode === k)?.status;
  assert.equal(st('VIT_K'), 'TERLAMBAT');
  assert.equal(st('SHK'), 'JATUH_TEMPO');
  assert.equal(st('KN1'), 'JATUH_TEMPO');
  assert.equal(st('SHK_ULANG'), 'BELUM_WAKTUNYA'); // BBLR + prematur
  assert.equal(d.ringkasan.klaim.bukti_shk, false);
  assert.equal(d.kunjungan_aktif[0].id, ctx.kid);
  const def = await api('GET', '/kia-neonatal/definisi');
  assert.equal(def.status, 200);
  assert.equal(def.json.data.ballard.length, 12);
});

test('BBL: esensial — validasi, HB0 dari tabel imunisasi, kunjungan asing ditolak', opts, async () => {
  await siapkan();
  let r = await api('PUT', `/kia-neonatal/bayi/${ctx.bayi}/esensial`, { kunjungan_id: ctx.kid, vitk_status: 'YA', mata_status: 'TIDAK' });
  assert.equal(r.status, 422);
  for (const f of ['vitk_waktu', 'vitk_dosis_mg', 'vitk_rute', 'mata_alasan_tidak']) assert.ok(r.json.error.details[f], f);
  r = await api('PUT', `/kia-neonatal/bayi/${ctx.bayi}/esensial`, { kunjungan_id: ctx.kidLain, imd_status: 'YA', imd_mulai: ctx.lahir });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.kunjungan_id);
  // Waktu sebelum lahir ditolak
  r = await api('PUT', `/kia-neonatal/bayi/${ctx.bayi}/esensial`, { kunjungan_id: ctx.kid, vitk_status: 'YA', vitk_waktu: jamLalu(40), vitk_dosis_mg: 1, vitk_rute: 'IM' });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.vitk_waktu);

  const vaksin = await queryOne("SELECT id FROM imunisasi_vaksin WHERE kode = 'HB0'");
  const im = await query("INSERT INTO imunisasi (pasien_id, kunjungan_id, vaksin_id, dosis_ke, waktu, no_batch, rute, status_lapor) VALUES (?, ?, ?, 1, ?, 'UJI-B1', 'IM', 'TIDAK_DILAPORKAN')", [ctx.bayi, ctx.kid, vaksin.id, jamLalu(28)]);
  // Lewat kunjungan IBU (rawat gabung) juga boleh
  r = await api('PUT', `/kia-neonatal/bayi/${ctx.bayi}/esensial`, {
    kunjungan_id: ctx.kidIbu,
    imd_status: 'YA', imd_mulai: ctx.lahir, imd_durasi_menit: 60,
    vitk_status: 'YA', vitk_waktu: jamLalu(29), vitk_dosis_mg: '1', vitk_rute: 'IM', vitk_petugas_id: ctx.dokter,
    mata_status: 'YA', mata_waktu: jamLalu(29), mata_obat: 'Kloramfenikol 1%',
    hb0_status: 'YA', hb0_imunisasi_id: im.insertId, hb0_waktu: jamLalu(20),
    berat_lahir_gram: 2500, // diabaikan: bayi lahir di RS → mengikuti catatan kelahiran
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = r.json.data;
  assert.equal(d.esensial.vitk_status, 'YA');
  assert.equal(d.esensial.hb0_waktu, null); // tidak diduplikasi — dari tabel imunisasi
  assert.equal(d.esensial.berat_lahir_gram, null);
  assert.equal(d.lahir.berat_lahir_gram, 2300);
  assert.equal(Number(d.hb0.id), im.insertId);
  const st = (k) => d.ringkasan.esensial.find((x) => x.kode === k).status;
  for (const k of ['IMD', 'VIT_K', 'SALEP_MATA', 'HB0']) assert.equal(st(k), 'SELESAI', k);
});

test('BBL: skrining darah kering (SHK+G6PD+CAH), PJB ulang→lulus, tolak < 24 jam', opts, async () => {
  await siapkan();
  let r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/skrining`, { kunjungan_id: ctx.kid, jenis: ['SHK', 'G6PD', 'CAH'], status: 'DIKIRIM', waktu_pengambilan: jamLalu(3), waktu_kirim: jamLalu(1) });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.lab_tujuan && r.json.error.details.no_spesimen);
  r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/skrining`, { kunjungan_id: ctx.kid, jenis: ['SHK', 'PJB'], status: 'SAMPEL_DIAMBIL', waktu_pengambilan: jamLalu(3) });
  assert.equal(r.status, 422); // campuran hanya untuk DBS
  r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/skrining`, { kunjungan_id: ctx.kid, jenis: 'SHK', status: 'SAMPEL_DIAMBIL', waktu_pengambilan: jamLalu(20) });
  assert.equal(r.status, 422); // umur ±10 jam
  assert.match(r.json.error.details.waktu_pengambilan, /24 jam/);

  r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/skrining`, { kunjungan_id: ctx.kid, jenis: ['SHK', 'G6PD', 'CAH'], status: 'DIKIRIM', waktu_pengambilan: jamLalu(3), waktu_kirim: jamLalu(1), lab_tujuan: 'Lab Jejaring SHK Uji', no_spesimen: `${T}-KS1` });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.deepEqual(r.json.data.map((x) => x.jenis), ['SHK', 'G6PD', 'CAH']);
  assert.ok(r.json.data.every((x) => x.umur_jam >= 26 && x.umur_jam <= 27));
  ctx.shk = r.json.data[0].id;
  ctx.cah = r.json.data[2].id;

  r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/skrining`, { kunjungan_id: ctx.kid, jenis: 'PJB', status: 'HASIL_ADA', waktu_pengambilan: jamLalu(3), spo2_tangan: 93, spo2_kaki: 94 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data[0].hasil, 'PERLU_ULANG');
  assert.equal(r.json.data[0].pjb.hasil, 'ULANG');
  assert.equal(r.json.data[0].percobaan_ke, 1);
  r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/skrining`, { kunjungan_id: ctx.kid, jenis: 'PJB', status: 'HASIL_ADA', waktu_pengambilan: jamLalu(2), spo2_tangan: 98, spo2_kaki: 97, hasil: 'TIDAK_NORMAL' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data[0].hasil, 'NORMAL'); // algoritma menang atas isian
  assert.equal(r.json.data[0].percobaan_ke, 2);
  assert.equal(Number(r.json.data[0].spo2_selisih), 1);

  // Hasil CAH tidak normal → ringkasan TINDAK_LANJUT sampai tindak lanjut diisi
  r = await api('PUT', `/kia-neonatal/skrining/${ctx.cah}`, { kunjungan_id: ctx.kid, status: 'HASIL_ADA', waktu_pengambilan: jamLalu(3), waktu_kirim: jamLalu(1), waktu_hasil: jamLalu(0), lab_tujuan: 'Lab Jejaring SHK Uji', no_spesimen: `${T}-KS1`, hasil: 'TIDAK_NORMAL', nilai: 45 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.satuan, 'nmol/L');
  r = await api('GET', `/kia-neonatal/bayi/${ctx.bayi}/ringkasan`);
  const st = (k) => r.json.data.ringkasan.skrining.find((x) => x.kode === k).status;
  assert.equal(st('CAH'), 'TINDAK_LANJUT');
  assert.equal(st('PJB'), 'SELESAI');
  assert.equal(st('SHK'), 'MENUNGGU_HASIL');
  assert.equal(st('IKTERUS'), 'JATUH_TEMPO');
  assert.equal(r.json.data.ringkasan.klaim.bukti_shk_lengkap, true);
  assert.equal(r.json.data.ringkasan.klaim.skrining_id, ctx.shk);
});

test('BBL: kunjungan neonatal KN1, Ballard', opts, async () => {
  await siapkan();
  let r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/kn`, { kunjungan_id: ctx.kid, waktu: jamLalu(27), suhu_c: 36.8, napas: 45 });
  assert.equal(r.status, 422); // umur ±3 jam
  r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/kn`, { kunjungan_id: ctx.kid, waktu: jamLalu(1), suhu_c: 36.9, napas: 64, nadi: 140, bb_gram: 2250 });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.tindakan);
  r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/kn`, { kunjungan_id: ctx.kid, waktu: jamLalu(1), suhu_c: 36.9, napas: 64, nadi: 140, bb_gram: 2250, tindakan: 'TATALAKSANA', kie: ['asi_eksklusif'], tali_pusat: 'KERING_BERSIH', asi_eksklusif: 'YA' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.kn_ke, 1);
  assert.ok(r.json.data.tanda_bahaya.includes('napas_cepat'));
  assert.deepEqual(r.json.data.kie, ['asi_eksklusif']);
  const knId = r.json.data.id;
  r = await api('PUT', `/kia-neonatal/kn/${knId}`, { kunjungan_id: ctx.kid, waktu: jamLalu(1), suhu_c: 36.9, napas: 48, nadi: 140, bb_gram: 2260 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.data.tanda_bahaya, []);

  const nilai = { postur: 3, jendela_persegi: 3, rekoil_lengan: 3, sudut_popliteal: 3, tanda_selempang: 3, tumit_telinga: 3, kulit: 3, lanugo: 3, permukaan_plantar: 3, payudara: 3, mata_telinga: 2, genital: 3 };
  r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/ballard`, { kunjungan_id: ctx.kid, waktu: jamLalu(1), nilai: { ...nilai, kulit: 7 } });
  assert.equal(r.status, 422);
  r = await api('POST', `/kia-neonatal/bayi/${ctx.bayi}/ballard`, { kunjungan_id: ctx.kid, waktu: jamLalu(1), nilai });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.skor_total, 35);
  assert.equal(Number(r.json.data.usia_gestasi_minggu), 38);
  assert.equal(r.json.data.nilai.mata_telinga, 2);

  r = await api('GET', `/kia-neonatal/bayi/${ctx.bayi}`);
  assert.equal(r.json.data.ringkasan.kn.find((x) => x.ke === 1).status, 'SELESAI');
  assert.equal(r.json.data.ballard.length, 1);
});

test('BBL: worklist unit, ekspor CSV, hapus', opts, async () => {
  await siapkan();
  let r = await api('GET', `/kia-neonatal/worklist?unit_id=${ctx.unit}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const row = r.json.data.rows.find((x) => x.pasien_id === ctx.bayi);
  assert.ok(row, 'bayi muncul di worklist');
  assert.ok(row.item.some((x) => x.kode === 'IKTERUS' && x.status === 'JATUH_TEMPO'));
  assert.ok(row.item.some((x) => x.kode === 'CAH' && x.status === 'TINDAK_LANJUT'));
  assert.ok(!row.item.some((x) => x.kode === 'PJB'));
  assert.equal(row.kunjungan_id, ctx.kid);
  r = await api('GET', '/kia-neonatal/worklist?cakupan=semua&status=MENUNGGU_HASIL');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const semua = r.json.data.rows.find((x) => x.pasien_id === ctx.bayi);
  assert.ok(semua && semua.item.every((x) => x.status === 'MENUNGGU_HASIL') && semua.item.some((x) => x.kode === 'SHK'));
  r = await api('GET', '/kia-neonatal/worklist?cakupan=lain');
  assert.equal(r.status, 422);

  r = await api('GET', `/kia-neonatal/ekspor?jenis=SHK,PJB&dari=${jamLalu(48).slice(0, 10)}`);
  assert.equal(r.status, 200);
  assert.match(r.type, /text\/csv/);
  assert.match(r.text, new RegExp(`${T}-KS1`));
  assert.match(r.text, /PJB kritis/);
  assert.doesNotMatch(r.text, /Defisiensi G6PD/);
  r = await api('GET', `/kia-neonatal/ekspor?format=json&dari=${jamLalu(48).slice(0, 10)}&jenis=CAH`);
  assert.equal(r.status, 200);
  assert.ok(r.json.data.rows.some((x) => x.id === ctx.cah));

  r = await api('DELETE', `/kia-neonatal/skrining/${ctx.cah}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(await queryOne('SELECT id FROM kia_skrining_bbl WHERE id = ?', [ctx.cah]), null);
  assert.equal((await api('DELETE', `/kia-neonatal/skrining/${ctx.cah}`)).status, 404);
  assert.equal((await api('GET', '/kia-neonatal/bayi/999999999')).status, 404);
});
