/**
 * Uji API JADWAL IMUNISASI (migrasi 807): status jadwal pasien, riwayat luar RS, daftar kerja jatuh
 * tempo (filter unit), KIPI terstruktur, kartu imunisasi, pengingat (izin notifikasi), portal wali.
 *   DB_PORT=3307 DB_NAME=simrs_uji DB_PASSWORD= node --test tests/imunisasi-jadwal-api.test.js
 * Tidak mengubah tabel `integrasi`. Pemberian di RS disisipkan langsung lewat SQL (tanpa event kirim
 * SATUSEHAT). Data uji berawalan "UJIJDW" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate } = await import('../src/utils/date.js');
const { keHari, dariHari, tambahBulan } = await import('../src/modules/imunisasi/jadwal.engine.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'imunisasi_jadwal'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 807 tidak tersedia' };

const T = `UJIJDW${Date.now().toString().slice(-6)}`;
const HARI_INI = formatDate();
const ids = { pasien: [], unit: null, kunjungan: [], imunisasi: [], portalSesi: [], akses: [] };
let server;
let portalServer;
let base;
let portalBase;
let cookie;
let pengaturanLama;

after(async () => {
  if (dbOk && server) {
    const del = (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
    const ps = ids.pasien.length ? ids.pasien : [0];
    await del('DELETE FROM notifikasi_antrian WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM imunisasi_pengingat WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM imunisasi_kipi WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM imunisasi_riwayat_luar WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM imunisasi WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM portal_sesi WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM portal_akses_keluarga WHERE pasien_id IN (?) OR wali_pasien_id IN (?)', [ps, ps]);
    await del('DELETE FROM pasien_notifikasi WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM kunjungan WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM pasien WHERE id IN (?)', [ps]);
    if (ids.unit) await del('DELETE FROM unit WHERE id = ?', [ids.unit]);
    if (pengaturanLama) {
      await del(
        'UPDATE imunisasi_jadwal_pengaturan SET je_endemis = ?, sertakan_bias = ?, sertakan_idai = ?, pengingat_aktif = ?, pengingat_hari_sebelum = ?, pengingat_terlambat = ?, usia_maks_bulan = ?, pengingat_terakhir = ? WHERE id = 1',
        [pengaturanLama.je_endemis, pengaturanLama.sertakan_bias, pengaturanLama.sertakan_idai, pengaturanLama.pengingat_aktif, pengaturanLama.pengingat_hari_sebelum, pengaturanLama.pengingat_terlambat, pengaturanLama.usia_maks_bulan, pengaturanLama.pengingat_terakhir],
      );
    }
  }
  server?.close();
  portalServer?.close();
  await pool.end();
});

const panggil = (b, method, path, body, ck = cookie) =>
  fetch(`${b}${path}`, { method, headers: { Cookie: ck, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));
const api = (method, path, body) => panggil(base, method, path, body);

const ctx = {};
async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  // Router portal imunisasi dipasang di aplikasi mini (pemasangan module.js oleh koordinator).
  const express = (await import('express')).default;
  const cookieParser = (await import('cookie-parser')).default;
  const { errorHandler } = await import('../src/middlewares/error-handler.js');
  const portalRouter = (await import('../src/modules/imunisasi/portal.routes.js')).default;
  const app = express();
  app.use(cookieParser());
  app.use('/api/v1/portal/imunisasi', portalRouter);
  app.use(errorHandler);
  portalServer = app.listen(0);
  await new Promise((r) => portalServer.once('listening', r));
  portalBase = `http://127.0.0.1:${portalServer.address().port}/api/v1/portal/imunisasi`;

  pengaturanLama = await queryOne('SELECT * FROM imunisasi_jadwal_pengaturan WHERE id = 1');
  await query('UPDATE imunisasi_jadwal_pengaturan SET je_endemis = 0, sertakan_bias = 1, sertakan_idai = 0, pengingat_aktif = 1, pengingat_hari_sebelum = 3, pengingat_terlambat = 1, usia_maks_bulan = 60 WHERE id = 1');

  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Poli Anak Uji Jadwal', 'POLI')", [T])).insertId;
  const penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  // Bayi 75 hari: HB0 saat lahir (RS), BCG & bOPV 1 usia 1 bulan (riwayat luar via API) → usia 2 bulan TERLAMBAT? belum (jendela 30 hari)
  ctx.lahir = dariHari(keHari(HARI_INI) - 75);
  const pasien = async (nama, lahir, jk, hp) => {
    const id = (await query('INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, no_hp) VALUES (?, ?, ?, ?, ?)', [`${T.slice(-8)}${ids.pasien.length}`, nama, jk, lahir, hp])).insertId;
    ids.pasien.push(id);
    return id;
  };
  ctx.bayi = await pasien(`${T} BAYI`, ctx.lahir, 'P', '+6281200000001');
  ctx.balitaLain = await pasien(`${T} BALITA LAIN`, dariHari(keHari(HARI_INI) - 400), 'L', null); // tidak berkunjung ke unit uji
  ctx.wali = await pasien(`${T} IBU`, '1995-03-02', 'P', '+6281200000002');
  const kj = async (pasienId, unitId) => {
    const id = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'SELESAI', NOW())", [`${T}-${ids.kunjungan.length}`, pasienId, unitId, penjamin])).insertId;
    ids.kunjungan.push(id);
    return id;
  };
  ctx.kunjungan = await kj(ctx.bayi, ids.unit);
  const unitLain = (await queryOne('SELECT id FROM unit WHERE id <> ? ORDER BY id LIMIT 1', [ids.unit])).id;
  await kj(ctx.balitaLain, unitLain);
  ctx.vaksin = Object.fromEntries((await query("SELECT id, kode FROM imunisasi_vaksin WHERE kode IN ('HB0','BCG','OPV','DPTHB','PCV')")).map((v) => [v.kode, v.id]));
  // HB0 diberikan di RS saat lahir (disisipkan langsung → tidak memicu kirim SATUSEHAT)
  ctx.hb0 = (await query("INSERT INTO imunisasi (pasien_id, kunjungan_id, vaksin_id, dosis_ke, waktu, no_batch, rute, status_lapor) VALUES (?, ?, ?, 1, ?, 'UJIJDW-HB0', 'IM', 'DILAPORKAN_MANUAL')", [ctx.bayi, ctx.kunjungan, ctx.vaksin.HB0, `${ctx.lahir} 08:00:00`])).insertId;
}

test('Definisi jadwal & pengaturan: seed KMK 1098/2024, IDAI opsional, ubah slot', opts, async () => {
  await siapkan();
  let r = await api('GET', '/imunisasi/jadwal/definisi');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const def = r.json.data;
  const dpt1 = def.find((d) => d.kode === 'DPTHB-1');
  assert.equal(Number(dpt1.usia_rek_bulan), 2);
  assert.equal(dpt1.kategori, 'WAJIB_NASIONAL');
  assert.match(dpt1.sumber_regulasi, /1098\/2024/);
  assert.equal(def.find((d) => d.kode === 'INF-1').kategori, 'IDAI_OPSIONAL');
  r = await api('GET', '/imunisasi/jadwal/pengaturan');
  assert.equal(r.json.data.je_endemis, false);
  r = await api('PATCH', `/imunisasi/jadwal/definisi/${dpt1.id}`, { usia_min_hari: 50, usia_maks_hari: 10 });
  assert.equal(r.status, 422, 'batas maks < min ditolak');
  r = await api('PATCH', `/imunisasi/jadwal/definisi/${dpt1.id}`, { catatan: dpt1.catatan ?? 'uji' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
});

test('Status jadwal + riwayat luar RS (buku KIA) → slot SELESAI; duplikat & tanggal sebelum lahir ditolak', opts, async () => {
  await siapkan();
  let r = await api('GET', `/imunisasi/jadwal/pasien/${ctx.bayi}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const it = (data, kode) => data.items.find((x) => x.kode === kode);
  assert.equal(it(r.json.data, 'HB0-1').status, 'SELESAI');
  assert.equal(it(r.json.data, 'HB0-1').pemberian.sumber, 'RS');
  assert.equal(it(r.json.data, 'BCG-1').status, 'TERLAMBAT', 'usia 75 hari, BCG rekomendasi 1 bln + jendela 30 hari');
  assert.equal(it(r.json.data, 'DPTHB-1').status, 'JATUH_TEMPO');
  assert.ok(it(r.json.data, 'HPV-1'), 'anak perempuan → HPV BIAS tampil');

  const tglBcg = tambahBulan(ctx.lahir, 1);
  r = await api('POST', '/imunisasi/riwayat-luar', { pasien_id: ctx.bayi, vaksin_id: ctx.vaksin.BCG, dosis_ke: 1, tanggal: tglBcg, tempat: 'Posyandu Uji', sumber: 'BUKU_KIA' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ctx.luarBcg = r.json.data.id;
  r = await api('POST', '/imunisasi/riwayat-luar', { pasien_id: ctx.bayi, vaksin_id: ctx.vaksin.BCG, dosis_ke: 1, tanggal: tglBcg });
  assert.equal(r.status, 409, 'duplikat riwayat luar');
  r = await api('POST', '/imunisasi/riwayat-luar', { pasien_id: ctx.bayi, vaksin_id: ctx.vaksin.HB0, dosis_ke: 1, tanggal: ctx.lahir });
  assert.equal(r.status, 409, 'sudah tercatat sebagai pemberian di RS');
  r = await api('POST', '/imunisasi/riwayat-luar', { pasien_id: ctx.bayi, vaksin_id: ctx.vaksin.OPV, dosis_ke: 1, tanggal: dariHari(keHari(ctx.lahir) - 1) });
  assert.equal(r.status, 400, 'sebelum tanggal lahir');
  // bOPV 1 diberikan terlalu... (usia 0 sah) ; DPT 1 di usia 20 hari → tidak sah (minimal 42 hari)
  r = await api('POST', '/imunisasi/riwayat-luar', { pasien_id: ctx.bayi, vaksin_id: ctx.vaksin.OPV, dosis_ke: 1, tanggal: tglBcg });
  assert.equal(r.status, 201);
  r = await api('POST', '/imunisasi/riwayat-luar', { pasien_id: ctx.bayi, vaksin_id: ctx.vaksin.DPTHB, dosis_ke: 1, tanggal: dariHari(keHari(ctx.lahir) + 20) });
  assert.equal(r.status, 201);
  ctx.luarDptDini = r.json.data.id;

  r = await api('GET', `/imunisasi/jadwal/pasien/${ctx.bayi}`);
  const d = r.json.data;
  assert.equal(it(d, 'BCG-1').status, 'SELESAI');
  assert.equal(it(d, 'BCG-1').pemberian.sumber, 'LUAR');
  assert.equal(it(d, 'OPV-1').status, 'SELESAI');
  assert.equal(d.dosis_tidak_sah.length, 1);
  assert.equal(d.dosis_tidak_sah[0].sumber, 'LUAR');
  assert.equal(it(d, 'DPTHB-1').perlu_ulang, true);
  assert.equal(d.riwayat_luar.length, 3);
  assert.equal(d.idl.status, 'DALAM_PROSES');

  // Hapus riwayat luar yang tidak sah (alasan wajib)
  r = await api('DELETE', `/imunisasi/riwayat-luar/${ctx.luarDptDini}`, { alasan: 'x' });
  assert.equal(r.status, 422);
  r = await api('DELETE', `/imunisasi/riwayat-luar/${ctx.luarDptDini}`, { alasan: 'Salah input buku KIA' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('GET', `/imunisasi/jadwal/pasien/${ctx.bayi}?idai=1`);
  assert.equal(r.json.data.dosis_tidak_sah.length, 0);
  assert.ok(it(r.json.data, 'INF-1'), 'override ?idai=1 menampilkan rekomendasi IDAI');
});

test('Daftar kerja jatuh tempo: hanya anak, filter unit & status', opts, async () => {
  await siapkan();
  let r = await api('GET', `/imunisasi/jadwal/worklist?unit_id=${ids.unit}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const rows = r.json.data.rows;
  const bayi = rows.find((x) => x.pasien_id === ctx.bayi);
  assert.ok(bayi, 'bayi uji ada di daftar unitnya');
  assert.ok(bayi.dosis.some((x) => x.kode === 'DPTHB-1' && x.status === 'JATUH_TEMPO'));
  assert.ok(!rows.some((x) => x.pasien_id === ctx.balitaLain), 'balita yang tidak berkunjung ke unit ini tidak ikut');
  assert.ok(!rows.some((x) => x.pasien_id === ctx.wali), 'dewasa tidak ikut');
  r = await api('GET', `/imunisasi/jadwal/worklist?unit_id=${ids.unit}&status=TERLAMBAT`);
  assert.ok(!r.json.data.rows.some((x) => x.pasien_id === ctx.bayi), 'bayi uji tidak punya dosis terlambat');
  r = await api('GET', `/imunisasi/jadwal/worklist?q=${encodeURIComponent(`${T} BALITA`)}`);
  assert.ok(r.json.data.rows.some((x) => x.pasien_id === ctx.balitaLain), 'tanpa filter unit: balita yang pernah berkunjung (terlambat semua) ikut');
  r = await api('GET', '/imunisasi/jadwal/worklist?dari=2026-02-01&sampai=2026-01-01');
  assert.equal(r.status, 400);
});

test('KIPI terstruktur: validasi klasifikasi, simpan, ringkasan ke kolom lama, lengkapi pelaporan', opts, async () => {
  await siapkan();
  const onset = `${ctx.lahir} 10:00`;
  let r = await api('POST', `/imunisasi/${ctx.hb0}/kipi`, { onset, gejala: ['DEMAM'], klasifikasi: 'NON_SERIUS', kriteria_serius: ['RAWAT_INAP'] });
  assert.equal(r.status, 400, 'kriteria serius tanpa klasifikasi SERIUS');
  r = await api('POST', `/imunisasi/${ctx.hb0}/kipi`, { onset: `${ctx.lahir} 07:00`, gejala: ['DEMAM'], klasifikasi: 'NON_SERIUS' });
  assert.equal(r.status, 400, 'onset sebelum imunisasi');
  r = await api('POST', `/imunisasi/${ctx.hb0}/kipi`, { onset, gejala: ['LAINNYA'], klasifikasi: 'NON_SERIUS' });
  assert.equal(r.status, 422, 'gejala lainnya wajib dijelaskan');
  r = await api('POST', `/imunisasi/${ctx.hb0}/kipi`, { onset, gejala: ['DEMAM', 'BENGKAK_LOKAL'], suhu: '38,5', klasifikasi: 'NON_SERIUS', tindakan: 'Kompres, parasetamol', outcome: 'MEMBAIK' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const kipi = r.json.data;
  assert.deepEqual(kipi.gejala, ['DEMAM', 'BENGKAK_LOKAL']);
  assert.equal(Number(kipi.suhu), 38.5);
  assert.equal(kipi.vaksin_kode, 'HB0');
  const imn = await queryOne('SELECT kipi FROM imunisasi WHERE id = ?', [ctx.hb0]);
  assert.equal(imn.kipi, 'KIPI non-serius: Demam, Bengkak di tempat suntikan');

  r = await api('PATCH', `/imunisasi/kipi/${kipi.id}`, { dilaporkan_at: `${HARI_INI} 00:01` });
  assert.equal(r.status, 400, 'tanggal lapor tanpa tujuan');
  r = await api('PATCH', `/imunisasi/kipi/${kipi.id}`, { dilaporkan_ke: 'KEAMANAN_VAKSIN', dilaporkan_at: `${HARI_INI} 00:01`, no_laporan: 'KV-UJI-1', outcome: 'SEMBUH' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.outcome, 'SEMBUH');
  r = await api('PATCH', `/imunisasi/kipi/${kipi.id}`, { outcome: 'MENINGGAL' });
  assert.equal(r.status, 400, 'meninggal tanpa kriteria serius');
  r = await api('GET', `/imunisasi/${ctx.hb0}/kipi`);
  assert.equal(r.json.data.length, 1);
  r = await api('GET', `/imunisasi/kipi?dari=${ctx.lahir}&sampai=${HARI_INI}`);
  assert.ok(r.json.data.some((k) => k.id === kipi.id));
  r = await api('GET', '/imunisasi/kipi/referensi');
  assert.ok(r.json.data.gejala.ANAFILAKSIS);
  r = await api('GET', `/imunisasi/jadwal/pasien/${ctx.bayi}`);
  assert.equal(r.json.data.kipi.length, 1);
});

test('Kartu imunisasi: dosis RS + luar RS terurut, status IDL', opts, async () => {
  await siapkan();
  const r = await api('GET', `/imunisasi/kartu/${ctx.bayi}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const k = r.json.data;
  assert.deepEqual(k.dosis.map((x) => x.vaksin_kode), ['HB0', 'BCG', 'OPV']);
  assert.equal(k.dosis[0].no_batch, 'UJIJDW-HB0');
  assert.equal(k.dosis[1].tempat, 'Posyandu Uji');
  assert.ok(k.dosis.every((x) => x.sah));
  assert.equal(k.idl.status, 'DALAM_PROSES');
  assert.ok(k.berikutnya.length > 0);
});

test('Pengingat: tanpa izin notifikasi → TIDAK_TERKIRIM; dengan izin WA → DIANTRIKAN sekali (idempoten)', opts, async () => {
  await siapkan();
  // Jatuh tempo DPT 1 dst. = hari ini (usia 2 bulan sudah lewat) → buat skenario H-3: bayi baru lahir 2 bulan - 3 hari
  const lahir = dariHari(keHari(tambahBulan(HARI_INI, -2)) + 3);
  const id = (await query('INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, no_hp) VALUES (?, ?, ?, ?, ?)', [`${T.slice(-8)}R`, `${T} BAYI PENGINGAT`, 'L', lahir, '+6281200000003'])).insertId;
  ids.pasien.push(id);
  await query("INSERT INTO imunisasi_riwayat_luar (pasien_id, vaksin_id, dosis_ke, tanggal, sumber) VALUES (?, ?, 1, ?, 'BUKU_KIA'), (?, ?, 1, ?, 'BUKU_KIA'), (?, ?, 1, ?, 'BUKU_KIA')", [
    id, ctx.vaksin.HB0, lahir, id, ctx.vaksin.BCG, tambahBulan(lahir, 1), id, ctx.vaksin.OPV, tambahBulan(lahir, 1),
  ]);
  let r = await api('POST', '/imunisasi/jadwal/pengingat/jalankan', { pasien_id: id });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.diantrikan, 0);
  assert.ok(r.json.data.tidak_terkirim >= 1);
  let jejak = await query('SELECT * FROM imunisasi_pengingat WHERE pasien_id = ?', [id]);
  const jt = jejak.find((x) => x.jenis === 'JATUH_TEMPO');
  assert.ok(jt, JSON.stringify(jejak));
  assert.equal(jt.status, 'TIDAK_TERKIRIM');
  assert.match(jt.keterangan, /belum menyetujui notifikasi/);
  assert.match(jt.vaksin, /DPT-HB-Hib 1/);

  await query('INSERT INTO pasien_notifikasi (pasien_id, izin_wa, izin_email) VALUES (?, 1, 0)', [id]);
  r = await api('POST', '/imunisasi/jadwal/pengingat/jalankan', { pasien_id: id });
  assert.equal(r.json.data.diantrikan, 1, JSON.stringify(r.json));
  jejak = await query("SELECT * FROM imunisasi_pengingat WHERE pasien_id = ? AND jenis = 'JATUH_TEMPO'", [id]);
  assert.equal(jejak[0].status, 'DIANTRIKAN');
  const antri = await query("SELECT * FROM notifikasi_antrian WHERE pasien_id = ? AND ref_tipe = 'imunisasi_pengingat'", [id]);
  assert.equal(antri.length, 1);
  assert.equal(antri[0].template_kode, 'IMUNISASI_JATUH_TEMPO_WA');
  assert.match(antri[0].isi, /DPT-HB-Hib 1/);
  assert.match(antri[0].isi, /jatuh tempo pada \d{2}-\d{2}-\d{4}/);
  r = await api('POST', '/imunisasi/jadwal/pengingat/jalankan', { pasien_id: id });
  assert.equal(r.json.data.diantrikan, 0, 'tidak diantrikan ulang');
  assert.equal((await query("SELECT id FROM notifikasi_antrian WHERE pasien_id = ? AND ref_tipe = 'imunisasi_pengingat'", [id])).length, 1);

  // Klaim harian atomik: sekali per hari
  const svc = await import('../src/modules/imunisasi/jadwal.service.js');
  await query('UPDATE imunisasi_jadwal_pengaturan SET pengingat_terakhir = NULL WHERE id = 1');
  assert.equal(await svc.klaimPengingatHarian(HARI_INI), true);
  assert.equal(await svc.klaimPengingatHarian(HARI_INI), false);
});

test('Portal: wali dengan akses keluarga (hak RIWAYAT) melihat jadwal & kartu anak; tanpa hak → 403', opts, async () => {
  await siapkan();
  const akses = (hak) => query("INSERT INTO portal_akses_keluarga (pasien_id, wali_pasien_id, hak, hubungan, status, dibuat_oleh, diterima_at) VALUES (?, ?, ?, 'ORANG_TUA', 'AKTIF', 'PETUGAS', NOW())", [ctx.bayi, ctx.wali, JSON.stringify(hak)]).then((r) => r.insertId);
  const sesi = async (aksesId) => {
    const token = crypto.randomBytes(32).toString('hex');
    await query('INSERT INTO portal_sesi (pasien_id, konteks_akses_id, token_hash, idle_sampai, maks_sampai) VALUES (?, ?, ?, NOW() + INTERVAL 30 MINUTE, NOW() + INTERVAL 1 HOUR)', [ctx.wali, aksesId, crypto.createHash('sha256').update(token).digest('hex')]);
    return `portal_session=${token}`;
  };
  let ck = await sesi(await akses(['RIWAYAT']));
  let r = await panggil(portalBase, 'GET', '/', null, ck);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.pasien.nama, `${T} BAYI`);
  assert.ok(r.json.data.items.find((x) => x.kode === 'HB0-1').tanggal_diberikan);
  assert.equal(r.json.data.items[0].jadwal_id, undefined, 'tanpa ID internal');
  r = await panggil(portalBase, 'GET', '/kartu', null, ck);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.dosis.length, 3);
  const log = await queryOne("SELECT COUNT(*) AS n FROM audit_log WHERE aksi = 'PORTAL_WALI' AND entitas = 'portal' AND entitas_id = ?", [String(ctx.bayi)]);
  assert.ok(log.n >= 1, 'akses wali tercatat di audit');

  ck = await sesi(await akses(['TAGIHAN']));
  r = await panggil(portalBase, 'GET', '/', null, ck);
  assert.equal(r.status, 403);
  r = await panggil(portalBase, 'GET', '/', null, 'portal_session=salah');
  assert.equal(r.status, 401);
});
