/**
 * Uji API KIA maternal (migrasi 805) sesuai alur RME → KIA & KB → ANC / Nifas:
 *   buat kehamilan (HPL Naegele, KSPR otomatis) → ANC K1–K4 lintas trimester (UK/trimester/K-ke dihitung
 *   server, penomoran ulang) → ringkasan (cakupan, 10T, TTD, risiko, kunjungan berikutnya) → koreksi HPL
 *   USG (UK dihitung ulang) → kohort JSON/CSV → tutup kehamilan (persalinan) → KF otomatis dari hari
 *   pascasalin → aturan hapus. Validasi: pasien laki-laki, satu kehamilan aktif, TD, dosis Td, jendela KF.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji DB_PASSWORD= node --test tests/kia-maternal-api.test.js
 * Dilewati bila DB tidak terjangkau, memakai port 3306 (DB kerja), atau migrasi 805 belum dijalankan.
 * Data uji berawalan "UJM" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate } = await import('../src/utils/date.js');
const { tambahHari, hplNaegele } = await import('../src/modules/kia-maternal/maternal.rules.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kia_nifas'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 805 tidak tersedia' };

const T = `UJM${Date.now().toString().slice(-6)}`;
const ids = { unit: [], pasien: [], kunjungan: [] };
let server;
let base;
let cookie;

after(async () => {
  if (dbOk && server) {
    const del = async (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
    const ps = ids.pasien.length ? ids.pasien : [0];
    const kj = ids.kunjungan.length ? ids.kunjungan : [0];
    await del('DELETE FROM kia_nifas WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM kia_anc WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM kia_kehamilan WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM notifikasi_antrian WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM satusehat_antrian WHERE kunjungan_id IN (?)', [kj]);
    await del('DELETE FROM kunjungan WHERE id IN (?)', [kj]);
    await del('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM pasien WHERE id IN (?)', [ps]);
    await del('DELETE FROM unit WHERE id IN (?)', [ids.unit.length ? ids.unit : [0]]);
  }
  server?.close();
  await pool.end();
});

const api = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    text: r.headers.get('content-type')?.includes('csv') ? await r.text() : null,
    json: r.headers.get('content-type')?.includes('json') ? await r.json() : null,
  }));

const HARI = formatDate();
const UK_HARI_INI = 266; // 38 minggu
const HPHT = tambahHari(HARI, -UK_HARI_INI);
const pada = (hariKehamilan) => tambahHari(HPHT, hariKehamilan);
const ctx = {};

async function kunjungan(pasienId, tanggal, jenis = 'RJ') {
  const r = await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai) VALUES (?, ?, ?, ?, ?, ?, 'DILAYANI', ?, ?)",
    [`${T}-${ids.kunjungan.length}`, pasienId, jenis, ctx.unit, ctx.dokter, ctx.umum, `${tanggal} 08:00:00`, `${tanggal} 08:05:00`],
  );
  ids.kunjungan.push(r.insertId);
  return r.insertId;
}

async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  const u = await query('INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, ?)', [T, `Poli KIA Uji ${T}`, 'POLI']);
  ids.unit.push(u.insertId);
  ctx.unit = u.insertId;
  ctx.dokter = (await queryOne("SELECT id FROM nakes WHERE profesi IN ('DOKTER','DOKTER_SPESIALIS') AND aktif = 1 ORDER BY id LIMIT 1")).id;
  ctx.bidan = (await queryOne("SELECT id FROM nakes WHERE profesi IN ('BIDAN','PERAWAT') AND aktif = 1 ORDER BY profesi = 'BIDAN' DESC, id LIMIT 1")).id;
  ctx.umum = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  const ibu = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, alamat, no_hp) VALUES (?, 'NY. SARI UJI MATERNAL', 'P', '1996-04-04', 'Jl. Uji ANC 1', '+6281234500001')", [`${T}1`]);
  const pria = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'TN. UJI MATERNAL', 'L', '1990-01-01')", [`${T}2`]);
  ids.pasien.push(ibu.insertId, pria.insertId);
  ctx.ibu = ibu.insertId;
  ctx.kK1 = await kunjungan(ctx.ibu, pada(70));
  ctx.kK2 = await kunjungan(ctx.ibu, pada(112));
  ctx.kK3 = await kunjungan(ctx.ibu, pada(161));
  ctx.kK4 = await kunjungan(ctx.ibu, pada(210));
  ctx.kNifas = await kunjungan(ctx.ibu, HARI);
  ctx.kPria = await kunjungan(pria.insertId, HARI);
}

const kehamilanBaru = () => ({
  gravida: 2, partus: 1, abortus: 0, hidup: 1, hpht: HPHT, hpl_dasar: 'HPHT', tb_cm: 144, bb_sebelum_hamil: 48, rhesus: 'POSITIF',
  riwayat_obstetri: [{ tahun: 2021, hasil: 'LAHIR_HIDUP', cara: 'SC', penolong: 'Dokter', bb_gram: 3000 }], kspr_item: ['RIW_SESAR'],
});
const anc = (o = {}) => ({
  kehamilan_id: ctx.hid, tanggal: pada(70), pemeriksa_id: ctx.dokter, bb_kg: 50, td_sistolik: 110, td_diastolik: 70, lila_cm: 23, status_td: 'T2', td_diberikan: 'T3',
  ttd_diberikan_jumlah: 30, hb: 10.5, golongan_darah: 'O', hiv: 'NONREAKTIF', sifilis: 'NONREAKTIF', hbsag: 'NONREAKTIF', usg: true, usg_hasil: 'Janin tunggal intrauterin',
  konseling: ['GIZI', 'TANDA_BAHAYA'], skrining_jiwa_instrumen: 'EPDS', skrining_jiwa_skor: 4, ...o,
});

test('Kehamilan: validasi, HPL Naegele, KSPR otomatis, satu aktif per pasien', opts, async () => {
  await siapkan();
  let r = await api('POST', `/kia-maternal/kunjungan/${ctx.kPria}/kehamilan`, kehamilanBaru());
  assert.equal(r.status, 422, JSON.stringify(r.json));
  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kK1}/kehamilan`, { ...kehamilanBaru(), partus: 1, abortus: 1, gravida: 2 });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.gravida);
  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kK1}/kehamilan`, { ...kehamilanBaru(), hpht: null });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.hpht);
  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kK1}/kehamilan`, { ...kehamilanBaru(), hpht: tambahHari(HARI, -330) });
  assert.equal(r.status, 422, 'UK > 45 minggu ditolak');

  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kK1}/kehamilan`, kehamilanBaru());
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const k = r.json.data.kehamilan;
  ctx.hid = k.id;
  assert.equal(k.hpl, hplNaegele(HPHT));
  assert.deepEqual(k.kspr_item, ['PENDEK', 'RIW_SESAR']); // TB 144 → PENDEK otomatis
  assert.equal(k.kspr_skor, 14);
  assert.equal(k.kspr_kategori, 'KRST');
  assert.equal(r.json.data.ringkasan.uk_kini.minggu, 38);
  assert.equal(r.json.data.ringkasan.trimester_kini, 3);

  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kK2}/kehamilan`, kehamilanBaru());
  assert.equal(r.status, 409);
});

test('ANC: UK/trimester/K-ke dihitung server, penomoran ulang, ringkasan & 10T', opts, async () => {
  await siapkan();
  let r = await api('POST', `/kia-maternal/kunjungan/${ctx.kK1}/anc`, anc());
  assert.equal(r.status, 201, JSON.stringify(r.json));
  let a = r.json.data.anc[0];
  assert.deepEqual([a.usia_kehamilan_minggu, a.usia_kehamilan_hari, a.trimester, a.kunjungan_ke, a.is_dokter], [10, 0, 1, 1, 1]);
  assert.ok(a.peringatan.some((p) => p.kode === 'KEK'));
  assert.ok(a.peringatan.some((p) => p.kode === 'ANEMIA'));
  assert.equal(r.json.data.kehamilan.golongan_darah, 'O'); // dilengkapi dari lab ANC
  ctx.anc1 = a.id;

  // Satu ANC per kunjungan per kehamilan.
  assert.equal((await api('POST', `/kia-maternal/kunjungan/${ctx.kK1}/anc`, anc())).status, 409);
  // Validasi.
  const salah = [
    [{ tanggal: pada(161), td_sistolik: 80, td_diastolik: 90 }, 'td_diastolik', ctx.kK3],
    [{ tanggal: pada(161), status_td: 'T2', td_diberikan: 'T4' }, 'td_diberikan', ctx.kK3],
    [{ tanggal: pada(100) }, 'tanggal', ctx.kK3], // sebelum tanggal kunjungan
    [{ tanggal: pada(161), lila_cm: 5 }, 'lila_cm', ctx.kK3],
    [{ tanggal: pada(161), skrining_jiwa_instrumen: 'SRQ20', skrining_jiwa_skor: 25 }, 'skrining_jiwa_skor', ctx.kK3],
  ];
  for (const [ubah, field, kid] of salah) {
    r = await api('POST', `/kia-maternal/kunjungan/${kid}/anc`, anc(ubah));
    assert.equal(r.status, 422, `${JSON.stringify(ubah)} → ${JSON.stringify(r.json)}`);
    assert.ok(r.json.error.details?.[field], `galat ${field}: ${JSON.stringify(r.json.error)}`);
  }

  // K3 dicatat sebelum K2 → penomoran ulang urut tanggal.
  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kK3}/anc`, anc({ tanggal: pada(161), pemeriksa_id: ctx.bidan, usg: false, usg_hasil: null, status_td: 'T3', td_diberikan: null, ttd_diberikan_jumlah: 30, tfu_cm: 22, djj: 142, presentasi: 'KEPALA', hb: 11.5 }));
  assert.equal(r.status, 201, JSON.stringify(r.json));
  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kK2}/anc`, anc({ tanggal: pada(112), pemeriksa_id: ctx.bidan, usg: false, usg_hasil: null, status_td: 'T3', td_diberikan: null, ttd_diberikan_jumlah: 30 }));
  assert.equal(r.status, 201, JSON.stringify(r.json));
  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kK4}/anc`, anc({ tanggal: pada(210), pemeriksa_id: ctx.bidan, usg: false, usg_hasil: null, status_td: 'T3', td_diberikan: null, ttd_diberikan_jumlah: 0, td_sistolik: 145, td_diastolik: 95, tfu_cm: 28, djj: 140, presentasi: 'KEPALA', tatalaksana: 'Pantau TD, cek protein urin', protein_urin: 'NEGATIF', gula_darah: 95 }));
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const d = r.json.data;
  assert.deepEqual(d.anc.map((x) => [x.tanggal, x.kunjungan_ke, x.trimester]), [[pada(70), 1, 1], [pada(112), 2, 2], [pada(161), 3, 2], [pada(210), 4, 3]]);
  assert.deepEqual(d.anc.map((x) => x.ttd_kumulatif), [30, 60, 90, 90]);
  const s = d.ringkasan;
  assert.deepEqual(s.cakupan.per_trimester, { 1: 1, 2: 2, 3: 1 });
  assert.equal(s.cakupan.memenuhi_k6, false);
  assert.deepEqual(s.cakupan.kurang_per_trimester, { 1: 0, 2: 0, 3: 2 });
  assert.deepEqual(s.cakupan.dokter, { total: 1, tm1: 1, tm3: 0 });
  assert.equal(s.ttd_kumulatif, 90);
  assert.equal(s.status_td, 'T3');
  assert.equal(s.kspr.kategori, 'KRST');
  assert.equal(s.kode_kunjungan[0].kode, 'K1M');
  assert.deepEqual(s.t10_kurang, []); // seluruh 10T tercatat lintas kunjungan
  assert.ok(s.saran_kspr.includes('KURANG_DARAH'));
  assert.equal(s.kunjungan_berikutnya.terlambat, true); // kunjungan terakhir UK 30 mg, 2 minggu lalu terlewati
  assert.ok(s.peringatan_terakhir.some((p) => p.kode === 'HIPERTENSI'));

  // GET per kunjungan.
  r = await api('GET', `/kia-maternal/kunjungan/${ctx.kK2}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.boleh, true);
  assert.equal(r.json.data.kehamilan.kehamilan.id, ctx.hid);
  assert.equal(r.json.data.anc_kunjungan.length, 1);
  assert.equal(r.json.data.riwayat.length, 1);
  r = await api('GET', `/kia-maternal/kunjungan/${ctx.kPria}`);
  assert.equal(r.json.data.boleh, false);
  assert.equal(r.json.data.kehamilan, null);

  // Ubah ANC (PUT) tetap memakai kehamilan yang sama.
  r = await api('PUT', `/kia-maternal/anc/${ctx.anc1}`, anc({ hb: 11.2 }));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  a = r.json.data.anc.find((x) => x.id === ctx.anc1);
  assert.equal(a.hb, 11.2);
});

test('Koreksi HPL (USG) menghitung ulang UK ANC; detail & riwayat pasien; kohort', opts, async () => {
  await siapkan();
  const hplUsg = tambahHari(hplNaegele(HPHT), 7);
  let r = await api('PUT', `/kia-maternal/kunjungan/${ctx.kK4}/kehamilan/${ctx.hid}`, { ...kehamilanBaru(), hpl_dasar: 'USG', hpl: hplUsg });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.kehamilan.hpl, hplUsg);
  assert.deepEqual(r.json.data.anc.map((x) => x.usia_kehamilan_minggu), [9, 15, 22, 29]);

  r = await api('GET', `/kia-maternal/kehamilan/${ctx.hid}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.pasien.id, ctx.ibu);
  assert.equal(r.json.data.anc.length, 4);
  r = await api('GET', `/kia-maternal/pasien/${ctx.ibu}/kehamilan`);
  assert.equal(r.json.data.length, 1);

  const per = `dari=${tambahHari(HARI, -30)}&sampai=${HARI}`;
  r = await api('GET', `/kia-maternal/kohort?${per}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const row = r.json.data.rows.find((x) => x.kehamilan_id === ctx.hid);
  assert.ok(row);
  assert.equal(row.gpa, 'G2P1A0 (1)');
  assert.equal(row.tm, '1/2/1');
  assert.equal(row.kspr_kategori, 'KRST');
  assert.equal(row.kek, 'Ya');
  assert.equal(row.ttd, 90);
  assert.ok(row.k1.startsWith(pada(70)));
  r = await api('GET', `/kia-maternal/kohort?${per}&format=csv`);
  assert.equal(r.status, 200);
  assert.ok(r.text.replace(new RegExp(`^${String.fromCharCode(0xfeff)}`), '').startsWith('No,No. RM,Nama ibu'), r.text.slice(0, 80)); // fetch().text() membuang BOM
  assert.ok(r.text.includes('NY. SARI UJI MATERNAL'));
  assert.equal((await api('GET', `/kia-maternal/kohort?dari=${HARI}&sampai=${tambahHari(HARI, -1)}`)).status, 422);
});

test('Tutup kehamilan (persalinan) → KF otomatis, aturan hapus', opts, async () => {
  await siapkan();
  const tglSalin = tambahHari(HARI, -4);
  // Persalinan sebelum ANC terakhir ditolak.
  let r = await api('PUT', `/kia-maternal/kunjungan/${ctx.kNifas}/kehamilan/${ctx.hid}`, { ...kehamilanBaru(), status: 'SELESAI', tanggal_selesai: pada(200), waktu_persalinan: `${pada(200)} 10:00:00` });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  r = await api('PUT', `/kia-maternal/kunjungan/${ctx.kNifas}/kehamilan/${ctx.hid}`, { ...kehamilanBaru(), status: 'SELESAI', tanggal_selesai: tglSalin, waktu_persalinan: `${tglSalin} 10:00:00` });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.ringkasan.kunjungan_berikutnya, null);
  assert.deepEqual(r.json.data.ringkasan.nifas.jadwal.map((j) => j.status), ['TERLEWAT', 'BERJALAN', 'AKAN_DATANG', 'AKAN_DATANG']);

  // ANC setelah kehamilan berakhir ditolak.
  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kNifas}/anc`, anc({ tanggal: HARI }));
  assert.equal(r.status, 422);

  // KF: < 6 jam ditolak; KF2 (hari ke-4) otomatis tertaut ke kehamilan yang selesai.
  const jam = (d) => `${HARI} ${String(d).padStart(2, '0')}:00:00`;
  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kNifas}/nifas`, { waktu: jam(0), waktu_persalinan: `${tambahHari(HARI, -1)} 22:00:00` });
  assert.equal(r.status, 422);
  assert.match(r.json.error.details.waktu, /6 jam/);
  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kNifas}/nifas`, {
    waktu: jam(0), td_sistolik: 120, td_diastolik: 80, nadi: 84, suhu: 38.4, tfu: '2 jari bawah pusat', involusi: 'BAIK', lokia: 'SANGUINOLENTA', perdarahan: true, perdarahan_ml: 50,
    laktasi: 'ASI_LANCAR', tanda_bahaya: ['DEMAM'], kb_konseling: true, kb_metode: 'AKDR', vit_a: true, epds_skor: 6,
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const n = r.json.data.nifas;
  assert.deepEqual([n.ke, n.hari_pascasalin, n.kehamilan_id], [2, 4, ctx.hid]);
  assert.ok(n.peringatan.some((p) => p.kode === 'DEMAM'));
  assert.deepEqual(r.json.data.kehamilan.ringkasan.nifas.jadwal.map((j) => j.status), ['TERLEWAT', 'SELESAI', 'AKAN_DATANG', 'AKAN_DATANG']);
  ctx.nifas = n.id;
  r = await api('PUT', `/kia-maternal/nifas/${ctx.nifas}`, { waktu: jam(0), suhu: 37 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.nifas.suhu, 37);
  assert.equal(r.json.data.nifas.ke, 2);
  r = await api('POST', `/kia-maternal/kunjungan/${ctx.kPria}/nifas`, { waktu: jam(0), waktu_persalinan: `${tglSalin} 10:00:00` });
  assert.equal(r.status, 422);

  // Hapus: kehamilan dengan ANC/nifas ditolak; ANC dihapus → nomor ulang.
  assert.equal((await api('DELETE', `/kia-maternal/kunjungan/${ctx.kNifas}/kehamilan/${ctx.hid}`)).status, 409);
  r = await api('DELETE', `/kia-maternal/anc/${ctx.anc1}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.data.anc.map((x) => x.kunjungan_ke), [1, 2, 3]);
  assert.equal(r.json.data.ringkasan.cakupan.k1_murni, false);
  assert.equal((await api('DELETE', `/kia-maternal/nifas/${ctx.nifas}`)).status, 200);
});

test('Pengingat: tidak mengantre selama template nonaktif; mengantre bila aktif', opts, async () => {
  await siapkan();
  const { jadwalkanPengingatKf } = await import('../src/modules/kia-maternal/pengingat.js');
  let h = await jadwalkanPengingatKf(ctx.hid);
  assert.equal(h.dikirim, false);
  assert.match(h.alasan, /tidak aktif/);
  const asal = await queryOne("SELECT aktif FROM notifikasi_template WHERE kode = 'KIA_KF_PENGINGAT_WA'");
  try {
    await query("UPDATE notifikasi_template SET aktif = 1 WHERE kode = 'KIA_KF_PENGINGAT_WA'");
    h = await jadwalkanPengingatKf(ctx.hid);
    // KF2 sedang berjalan (bukan "mendatang") → KF3 yang dijadwalkan; pasien uji belum memberi izin notifikasi.
    assert.ok(h.hasil?.length >= 1, JSON.stringify(h));
    assert.ok(h.hasil.every((x) => x.id || /izin|menyetujui|opt-out|Tujuan/i.test(x.alasan)), JSON.stringify(h.hasil));
  } finally {
    await query("UPDATE notifikasi_template SET aktif = ? WHERE kode = 'KIA_KF_PENGINGAT_WA'", [asal?.aktif ?? 0]);
  }
});
