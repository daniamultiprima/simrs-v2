/**
 * Uji KRIS & sarana TT (P1-07), jenis unit rawat (P2-02), manajemen bed (P2-03), MPP (P1-08),
 * dan kelahiran + registrasi otomatis bayi (P2-17).
 *   - Fungsi murni: skor 12 kriteria, cek data kriteria, skor sarana TT, kesesuaian bed, saran
 *     SIRANAP/Aplicares, nama bayi, saran skrining & status MPP.
 *   - E2E dalam proses (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI:
 *     penilaian KRIS & laporan, kapasitas kamar, permintaan bed → alokasi → admisi, reservasi
 *     ditolak untuk pasien lain, kebersihan → bed siap, rencana/order pulang, alur MPP A/B,
 *     kelahiran → pasien "BY NY ...", izin ditolak, otorisasi room realtime `bed:`.
 *
 *   DB_PORT=3307 DB_NAME=gap_d_test node --test tests/bed-kris-mpp.test.js
 * Bagian E2E dilewati bila DB tidak terjangkau, memakai port 3306 (DB kerja), atau migrasi 630–634 belum dijalankan.
 * Data uji berawalan "UJB" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { formatDate } from '../src/utils/date.js';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const kriteria = await import('../src/modules/kris/kriteria.js');
const bedSvc = await import('../src/modules/bed/bed.service.js');
const { saranIdTt } = await import('../src/modules/siranap/module.js');
const { saranKodeKelas } = await import('../src/modules/bpjs/aplicares.js');
const { namaBayi, pecahWaktu } = await import('../src/modules/kia/kelahiran.js');
const mppK = await import('../src/modules/mpp/mpp.konstanta.js');
const { JENIS_UNIT_RAWAT, isKrisDikecualikan } = await import('../src/modules/rawat-inap/jenis-unit.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'kia_kelahiran'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 630–634 tidak tersedia' };

// ---------------------------------------------------------------------------
// Fungsi murni
// ---------------------------------------------------------------------------
test('KRIS: 12 kriteria, skor penilaian, cek data kepadatan & pembagian ruang', () => {
  assert.equal(kriteria.KRITERIA_KRIS.length, 12);
  const semua = Object.fromEntries(kriteria.KODE_KRITERIA.map((k) => [k, { memenuhi: true }]));
  assert.deepEqual(kriteria.skorPenilaian(semua), { skor: 12, memenuhi: true, belum: [] });
  const kurang = { ...semua, K12: { memenuhi: false } };
  assert.deepEqual(kriteria.skorPenilaian(kurang), { skor: 11, memenuhi: false, belum: ['K12'] });
  assert.match(kriteria.cekDataKriteria({ jumlah_tt: 5, peruntukan_jk: 'L', peruntukan_usia: 'DEWASA' }).K08, /maksimal 4/);
  assert.match(kriteria.cekDataKriteria({ jumlah_tt: 2, kapasitas_maks: 6, peruntukan_jk: 'L', peruntukan_usia: 'DEWASA' }).K08, /Kapasitas/);
  assert.match(kriteria.cekDataKriteria({ jumlah_tt: 3, peruntukan_jk: 'CAMPUR', peruntukan_usia: 'DEWASA' }).K07, /jenis kelamin/);
  assert.deepEqual(kriteria.cekDataKriteria({ jumlah_tt: 4, peruntukan_jk: 'P', peruntukan_usia: 'DEWASA' }), {});
  assert.equal(kriteria.statusEfektif({ kris_status: 'MEMENUHI', unit_jenis: 'NICU' }, isKrisDikecualikan), 'DIKECUALIKAN');
  assert.equal(kriteria.statusEfektif({ kris_status: 'MEMENUHI', unit_jenis: 'RAWAT_INAP' }, isKrisDikecualikan), 'MEMENUHI');
});

test('Skor sarana TT: persen dari total TT vs target', () => {
  const s = kriteria.skorSaranaTt({ total: 50, kris: 25, jkn: 30, isolasi: 4 }, { target_kris_persen: 40, target_jkn_persen: 60, target_isolasi_persen: 10 });
  const by = Object.fromEntries(s.indikator.map((i) => [i.kode, i]));
  assert.equal(by.KRIS.persen, 50);
  assert.equal(by.KRIS.tercapai, true);
  assert.equal(by.JKN.persen, 60);
  assert.equal(by.JKN.tercapai, true);
  assert.equal(by.ISOLASI.persen, 8);
  assert.equal(by.ISOLASI.tercapai, false);
  assert.equal(s.tercapai, 2);
  assert.equal(kriteria.skorSaranaTt({ total: 0, kris: 0, jkn: 0, isolasi: 0 }, { target_kris_persen: 0, target_jkn_persen: 0, target_isolasi_persen: 0 }).tercapai, 0);
});

test('Jenis unit rawat khusus & pengecualian KRIS', () => {
  for (const j of ['HCU', 'ICCU', 'NICU', 'PICU', 'PERINATOLOGI', 'JIWA', 'VK']) {
    assert.ok(JENIS_UNIT_RAWAT.includes(j));
    assert.ok(isKrisDikecualikan(j));
  }
  assert.equal(isKrisDikecualikan('RAWAT_INAP'), false);
});

test('Kesesuaian bed: jenis kelamin, usia, isolasi', () => {
  const kamar = { peruntukan_jk: 'L', peruntukan_usia: 'DEWASA', is_isolasi: 0, jenis_isolasi: null };
  assert.deepEqual(bedSvc.cekKesesuaianBed(kamar, { jenis_kelamin: 'L', umur_tahun: 40, butuh_isolasi: false }), []);
  assert.match(bedSvc.cekKesesuaianBed(kamar, { jenis_kelamin: 'P', umur_tahun: 40, butuh_isolasi: false }).join(), /laki-laki/);
  assert.match(bedSvc.cekKesesuaianBed(kamar, { jenis_kelamin: 'L', umur_tahun: 10, butuh_isolasi: false }).join(), /dewasa/);
  assert.match(bedSvc.cekKesesuaianBed(kamar, { jenis_kelamin: 'L', umur_tahun: 40, butuh_isolasi: true }).join(), /isolasi/);
  const airborne = { peruntukan_jk: 'CAMPUR', peruntukan_usia: 'CAMPUR', is_isolasi: 1, jenis_isolasi: 'AIRBORNE' };
  assert.match(bedSvc.cekKesesuaianBed(airborne, { jenis_kelamin: 'P', umur_tahun: 30, butuh_isolasi: false }).join(), /airborne/);
  assert.deepEqual(bedSvc.cekKesesuaianBed(airborne, { jenis_kelamin: 'P', umur_tahun: 30, butuh_isolasi: true, jenis_isolasi: 'AIRBORNE' }), []);
  assert.equal(bedSvc.median([5, 1, 3]), 3);
  assert.equal(bedSvc.median([4, 2]), 3);
  assert.equal(bedSvc.median([]), null);
  assert.equal(bedSvc.selisihMenit('2026-11-01 08:00:00', '2026-11-01 09:30:00'), 90);
});

test('Saran tipe TT SIRANAP & kode kelas Aplicares dari jenis unit/kelas', () => {
  const ref = [
    { value: '1', label: '1 — VVIP' }, { value: '2', label: '2 — VIP' }, { value: '3', label: '3 — Kelas I' }, { value: '4', label: '4 — Kelas II' },
    { value: '5', label: '5 — Kelas III' }, { value: '6', label: '6 — ICU Tanpa Ventilator' }, { value: '9', label: '9 — NICU' }, { value: '11', label: '11 — Perinatologi' },
  ];
  assert.equal(saranIdTt({ unit_jenis: 'NICU', kelas_kode: 'ICU' }, ref), '9');
  assert.equal(saranIdTt({ unit_jenis: 'ICU', kelas_kode: 'ICU' }, ref), '6');
  assert.equal(saranIdTt({ unit_jenis: 'PERINATOLOGI', kelas_kode: 'KELAS3' }, ref), '11');
  assert.equal(saranIdTt({ unit_jenis: 'RAWAT_INAP', kelas_kode: 'KELAS2' }, ref), '4');
  assert.equal(saranIdTt({ unit_jenis: 'RAWAT_INAP', kelas_kode: 'KELAS1' }, ref), '3');
  assert.equal(saranIdTt({ unit_jenis: 'RAWAT_INAP', kelas_kode: 'KRIS' }, ref), '5');
  assert.equal(saranIdTt({ unit_jenis: 'RAWAT_INAP', kelas_kode: 'VIP' }, ref), '2');
  assert.equal(saranIdTt({ unit_jenis: 'JIWA', kelas_kode: 'LAIN' }, ref), null);
  assert.equal(saranKodeKelas({ kode: 'ICU' }, 'NICU'), 'NIC');
  assert.equal(saranKodeKelas({ kode: 'KELAS3', kode_bpjs: '3' }, 'HCU'), 'HCU');
  assert.equal(saranKodeKelas({ kode: 'KRIS' }), 'KL3');
  assert.equal(saranKodeKelas({ kode: 'VIP' }, 'RAWAT_INAP'), 'VIP');
});

test('MPI bayi: nama "BY NY <IBU>", kembar diberi urutan, waktu lahir dipecah', () => {
  assert.equal(namaBayi('SITI AMINAH'), 'BY NY SITI AMINAH');
  assert.equal(namaBayi('Ny. Siti Aminah'), 'BY NY SITI AMINAH');
  assert.equal(namaBayi('SITI AMINAH', 2, 2), 'BY NY SITI AMINAH (2)');
  assert.ok(namaBayi('A'.repeat(200), 1, 3).length <= 150);
  assert.ok(namaBayi('A'.repeat(200), 1, 3).endsWith('(1)'));
  assert.deepEqual(pecahWaktu('2026-11-05 07:45:00'), { tanggal: '2026-11-05', jam: '07:45:00' });
});

test('MPP: saran skrining dari data & transisi status', () => {
  assert.deepEqual(mppK.saranSkrining({ umur_tahun: 70, readmisi_30: 1, los_hari: 9, estimasi_los: 5 }), ['USIA', 'READMISI', 'LOS_MEMANJANG']);
  assert.deepEqual(mppK.saranSkrining({ umur_tahun: 40, readmisi_30: 0, los_hari: 2 }), []);
  assert.equal(mppK.statusSetelah('skrining', { perlu_mpp: false }), 'TIDAK_PERLU');
  assert.equal(mppK.statusSetelah('skrining', { perlu_mpp: true }), 'ASESMEN');
  assert.equal(mppK.statusSetelah('asesmen', { perlu_mpp: true }), 'PERENCANAAN');
  assert.equal(mppK.statusSetelah('rencana', { perlu_mpp: true }), 'MONITORING');
  assert.equal(mppK.statusSetelah('rencana', { status: 'TERMINASI' }), 'TERMINASI');
});

// ---------------------------------------------------------------------------
// E2E
// ---------------------------------------------------------------------------
const T = `UJB${Date.now().toString().slice(-6)}`;
const ids = { unit: [], kamar: [], bed: [], pasien: [], kunjungan: [], peran: [], pengguna: [] };
let server;
let base;
const cookies = {};

after(async () => {
  if (dbOk) {
    const del = async (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
    const kj = ids.kunjungan.length ? ids.kunjungan : [0];
    const ps = ids.pasien.length ? ids.pasien : [0];
    // kunjungan & pasien turunan (bayi, kunjungan RI dari admisi) ikut dikumpulkan
    const kjAll = (await query('SELECT id FROM kunjungan WHERE pasien_id IN (?) OR id IN (?)', [ps, kj]).catch(() => [])).map((r) => r.id);
    const kjX = kjAll.length ? kjAll : [0];
    await del('DELETE FROM kia_neonatal WHERE kunjungan_id IN (?) OR pasien_id IN (?)', [kjX, ps]);
    await del('DELETE FROM kia_kelahiran WHERE kunjungan_id IN (?)', [kjX]);
    await del('DELETE c FROM mpp_catatan c JOIN mpp_kasus k ON k.id = c.kasus_id WHERE k.kunjungan_id IN (?)', [kjX]);
    await del('DELETE FROM mpp_kasus WHERE kunjungan_id IN (?)', [kjX]);
    await del('DELETE FROM ri_rencana_pulang WHERE kunjungan_id IN (?)', [kjX]);
    await del('DELETE FROM bed_permintaan WHERE pasien_id IN (?)', [ps]);
    const bd = ids.bed.length ? ids.bed : [0];
    await del('DELETE FROM bed_kebersihan WHERE tempat_tidur_id IN (?)', [bd]);
    await del('UPDATE tempat_tidur SET kunjungan_id = NULL WHERE id IN (?)', [bd]);
    await del('DELETE FROM kunjungan_bed WHERE kunjungan_id IN (?)', [kjX]);
    const tg = (await query('SELECT id FROM tagihan WHERE kunjungan_id IN (?)', [kjX]).catch(() => [])).map((r) => r.id);
    if (tg.length) {
      await del('DELETE FROM tagihan_item WHERE tagihan_id IN (?)', [tg]);
      await del('DELETE FROM tagihan WHERE id IN (?)', [tg]);
    }
    await del('DELETE FROM satusehat_antrian WHERE kunjungan_id IN (?)', [kjX]);
    await del('UPDATE kunjungan SET kunjungan_asal_id = NULL WHERE id IN (?)', [kjX]);
    await del('DELETE FROM kunjungan WHERE id IN (?)', [kjX]);
    await del('DELETE FROM pasien_kontak WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ps]);
    await del('UPDATE pasien SET ibu_pasien_id = NULL WHERE id IN (?)', [ps]);
    await del('DELETE FROM pasien WHERE id IN (?)', [ps]);
    await del('DELETE FROM kamar_kris_penilaian WHERE kamar_id IN (?)', [ids.kamar.length ? ids.kamar : [0]]);
    await del('DELETE FROM tempat_tidur WHERE kamar_id IN (?)', [ids.kamar.length ? ids.kamar : [0]]);
    await del('DELETE FROM kamar WHERE id IN (?)', [ids.kamar.length ? ids.kamar : [0]]);
    await del('DELETE FROM unit WHERE id IN (?)', [ids.unit.length ? ids.unit : [0]]);
    if (ids.pengguna.length) await del('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    if (ids.peran.length) await del('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  }
  server?.close();
  await pool.end();
});

const tok = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
const api = (method, path, body, siapa = 'admin') =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

const ctx = {};
async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  cookies.admin = tok(await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'"));
  const peran = await query("INSERT INTO peran (kode, nama, level, izin) VALUES (?, 'Uji kasir', 40, ?)", [`UJ_KSR_${T}`, JSON.stringify(['dashboard.lihat', 'kasir.lihat'])]);
  ids.peran.push(peran.insertId);
  const pg = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'Uji Kasir', 'x', ?)", [`uj.ksr.${T}`.toLowerCase(), peran.insertId]);
  ids.pengguna.push(pg.insertId);
  cookies.kasir = tok(await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [pg.insertId]));
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  const kelas3 = await queryOne("SELECT id FROM kelas WHERE kode = 'KELAS3'");
  const unit = async (kode, jenis) => {
    const r = await query('INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, ?)', [`${kode}${T}`.slice(0, 20), `Ruang Uji ${kode} ${T}`, jenis]);
    ids.unit.push(r.insertId);
    return r.insertId;
  };
  const kamar = async (unitId, kode, beds, extra = {}) => {
    const r = await query('INSERT INTO kamar (unit_id, kelas_id, kode, nama, tarif_harian, is_isolasi, jenis_isolasi) VALUES (?, ?, ?, ?, 250000, ?, ?)', [
      unitId, kelas3.id, `${kode}${T}`.slice(0, 20), `Kamar ${kode}`, extra.isolasi ? 1 : 0, extra.isolasi ? 'KONTAK' : null,
    ]);
    ids.kamar.push(r.insertId);
    const bedIds = [];
    for (let i = 1; i <= beds; i++) {
      const b = await query('INSERT INTO tempat_tidur (kamar_id, kode) VALUES (?, ?)', [r.insertId, `TT-${i}`]);
      ids.bed.push(b.insertId);
      bedIds.push(b.insertId);
    }
    return { id: r.insertId, beds: bedIds };
  };
  ctx.unitRi = await unit('UJBRI', 'RAWAT_INAP');
  ctx.unitNicu = await unit('UJBNI', 'NICU');
  ctx.kamarA = await kamar(ctx.unitRi, 'A', 2);
  ctx.kamarB = await kamar(ctx.unitRi, 'B', 1, { isolasi: true });
  ctx.kamarC = await kamar(ctx.unitNicu, 'C', 1);
  const pasien = async (nama, jk, lahir) => {
    const r = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nik, alamat) VALUES (?, ?, ?, ?, NULL, 'Jl. Uji No. 1')", [`${T}${ids.pasien.length}`.slice(-12), nama, jk, lahir]);
    ids.pasien.push(r.insertId);
    return r.insertId;
  };
  ctx.p1 = await pasien('BUDI UJI BED', 'L', '1980-01-01');
  ctx.p2 = await pasien('SITI UJI AMINAH', 'P', '1995-05-05');
  ctx.dokter = (await queryOne("SELECT id FROM nakes WHERE profesi IN ('DOKTER','DOKTER_SPESIALIS') AND aktif = 1 ORDER BY id LIMIT 1")).id;
  ctx.umum = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
}

test('E2E KRIS: atribut kamar, kapasitas, penilaian 12 kriteria, pengecualian NICU, laporan skor', opts, async () => {
  await siapkan();
  let r = await api('GET', `/kris/kamar?unit_id=${ctx.unitNicu}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data[0].kris_status_efektif, 'DIKECUALIKAN');

  r = await api('PATCH', `/kris/kamar/${ctx.kamarA.id}`, { kris_peruntukan: true, kapasitas_maks: 6 });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.kapasitas_maks);
  r = await api('PATCH', `/kris/kamar/${ctx.kamarA.id}`, { kris_peruntukan: true, peruntukan_jk: 'L', peruntukan_usia: 'DEWASA' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.kapasitas_maks, 4);
  assert.equal(r.json.data.kris_status_efektif, 'BELUM_DINILAI');

  const hasil = Object.fromEntries(kriteria.KODE_KRITERIA.map((k) => [k, { memenuhi: true }]));
  const { K12: _k12, ...kurang } = hasil;
  r = await api('POST', `/kris/kamar/${ctx.kamarA.id}/penilaian`, { tanggal: '2026-11-01', penilai: 'Tim KRIS Uji', hasil: kurang });
  assert.equal(r.status, 422);
  r = await api('POST', `/kris/kamar/${ctx.kamarA.id}/penilaian`, { tanggal: '2026-11-01', penilai: 'Tim KRIS Uji', hasil });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.skor, 12);
  r = await api('GET', `/kris/kamar/${ctx.kamarA.id}`);
  assert.equal(r.json.data.kris_status, 'MEMENUHI');
  assert.equal(r.json.data.penilaian.length, 1);
  r = await api('GET', `/kris/penilaian/${r.json.data.penilaian[0].id}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.kriteria.length, 12);

  // Kamar di unit NICU dikecualikan → tidak bisa dinilai.
  r = await api('POST', `/kris/kamar/${ctx.kamarC.id}/penilaian`, { tanggal: '2026-11-01', penilai: 'Tim', hasil });
  assert.equal(r.status, 409);

  // Kapasitas maksimal kamar dijaga saat menambah TT lewat master.
  for (const kode of ['TT-3', 'TT-4']) {
    r = await api('POST', '/master/tempat-tidur', { kamar_id: ctx.kamarA.id, kode });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    ids.bed.push(r.json.data.id);
  }
  r = await api('POST', '/master/tempat-tidur', { kamar_id: ctx.kamarA.id, kode: 'TT-5' });
  assert.equal(r.status, 422);
  assert.match(r.json.error.details.kamar_id, /kapasitas maksimal 4/);

  r = await api('PUT', `/kris/kamar/${ctx.kamarB.id}/alokasi-jkn`, { alokasi_jkn: false });
  assert.equal(r.json.data.diubah, 1);

  r = await api('GET', `/kris/laporan?unit_id=${ctx.unitRi}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.tt.total, 5);
  assert.equal(r.json.data.tt.kris, 4);
  assert.equal(r.json.data.tt.isolasi, 1);
  assert.equal(r.json.data.tt.jkn, 4);
  assert.equal(r.json.data.per_kriteria.find((k) => k.kode === 'K12').memenuhi, 1);
});

test('E2E bed: permintaan → alokasi (cek kesesuaian) → reservasi dijaga → admisi menyelesaikan permintaan', opts, async () => {
  await siapkan();
  let r = await api('POST', '/bed/permintaan', { pasien_id: ctx.p1, prioritas: 'CITO', unit_tujuan_id: ctx.unitRi, indikasi: 'Pneumonia berat' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const pb1 = r.json.data;
  assert.equal(pb1.status, 'MENUNGGU');
  assert.match(pb1.no_permintaan, /^PB-\d{8}-\d{4}$/);
  r = await api('POST', '/bed/permintaan', { pasien_id: ctx.p1, prioritas: 'SEGERA', indikasi: 'Ganda' });
  assert.equal(r.status, 409);
  r = await api('POST', '/bed/permintaan', { pasien_id: ctx.p1, prioritas: 'ELEKTIF', indikasi: 'Tanpa tanggal' });
  assert.equal(r.status, 422);

  r = await api('POST', '/bed/permintaan', { pasien_id: ctx.p2, prioritas: 'SEGERA', indikasi: 'Observasi' });
  const pb2 = r.json.data;
  // Kamar A khusus laki-laki dewasa → pasien perempuan ditolak (kecuali diabaikan dengan sengaja).
  r = await api('POST', `/bed/permintaan/${pb2.id}/alokasi`, { tempat_tidur_id: ctx.kamarA.beds[0] });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'BED_TIDAK_SESUAI');
  // Pilihan bed untuk alokasi: kesesuaian dihitung per bed, tanpa identitas pasien.
  r = await api('GET', `/bed/tempat-tidur?unit_id=${ctx.unitRi}&status=KOSONG&permintaan_id=${pb2.id}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const bedA = r.json.data.find((b) => b.id === ctx.kamarA.beds[0]);
  assert.ok(bedA.masalah.some((m) => /laki-laki/.test(m)), JSON.stringify(bedA));
  assert.ok(r.json.data.every((b) => b.status === 'KOSONG' && !('pasien_nama' in b)));

  r = await api('POST', `/bed/permintaan/${pb1.id}/alokasi`, { tempat_tidur_id: ctx.kamarA.beds[0] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'DIALOKASIKAN');
  assert.equal((await queryOne('SELECT status FROM tempat_tidur WHERE id = ?', [ctx.kamarA.beds[0]])).status, 'DIPESAN');

  r = await api('GET', '/bed/okupansi');
  const u = r.json.data.units.find((x) => x.unit_id === ctx.unitRi);
  assert.equal(u.dipesan, 1);

  // Bed pesanan P1 tidak boleh dipakai pasien lain.
  r = await api('POST', '/rawat-inap/admit', { pasien_id: ctx.p2, tempat_tidur_id: ctx.kamarA.beds[0], dokter_id: ctx.dokter, penjamin_id: ctx.umum, keluhan_utama: 'Uji' });
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /dipesan untuk pasien lain/);

  r = await api('POST', '/rawat-inap/admit', { pasien_id: ctx.p1, tempat_tidur_id: ctx.kamarA.beds[0], dokter_id: ctx.dokter, penjamin_id: ctx.umum, keluhan_utama: 'Pneumonia berat', permintaan_bed_id: pb1.id });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ctx.kidP1 = r.json.data.id;
  ids.kunjungan.push(ctx.kidP1);
  r = await api('GET', `/bed/permintaan/${pb1.id}`);
  assert.equal(r.json.data.status, 'SELESAI');
  assert.equal(r.json.data.kunjungan_ri_id, ctx.kidP1);

  r = await api('POST', `/bed/permintaan/${pb2.id}/batal`, { alasan: 'Dirujuk ke RS lain' });
  assert.equal(r.json.data.status, 'BATAL');
});

test('E2E rencana pulang & MPP Formulir A/B', opts, async () => {
  await siapkan();
  const besok = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  let r = await api('PUT', `/bed/rencana-pulang/${ctx.kidP1}`, { estimasi_pulang: besok });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('POST', `/bed/rencana-pulang/${ctx.kidP1}/order`, {});
  assert.equal(r.status, 200);
  r = await api('GET', `/bed/rencana-pulang?unit_id=${ctx.unitRi}&filter=ORDER`);
  assert.ok(r.json.data.some((x) => x.kunjungan_id === ctx.kidP1));
  r = await api('POST', `/bed/rencana-pulang/${ctx.kidP1}/batal-order`);
  assert.equal(r.json.data.order_pulang_at, null);

  r = await api('GET', `/mpp/kunjungan/${ctx.kidP1}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.kasus, null);
  r = await api('PUT', `/mpp/kunjungan/${ctx.kidP1}/asesmen`, { asesmen: { FINANSIAL: 'Umum' }, masalah: [] });
  assert.equal(r.status, 409);
  r = await api('PUT', `/mpp/kunjungan/${ctx.kidP1}/skrining`, { kriteria: ['KRONIS_TERMINAL', 'BUKAN_KODE'] });
  assert.equal(r.status, 422);
  r = await api('PUT', `/mpp/kunjungan/${ctx.kidP1}/skrining`, { kriteria: ['KRONIS_TERMINAL'], catatan: 'PPOK eksaserbasi' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'ASESMEN');
  r = await api('PUT', `/mpp/kunjungan/${ctx.kidP1}/rencana`, { rencana: 'x' });
  assert.equal(r.status, 409);
  r = await api('PUT', `/mpp/kunjungan/${ctx.kidP1}/asesmen`, { asesmen: { FINANSIAL: 'Pasien umum, keluarga mampu', DUKUNGAN_KELUARGA: 'Istri merawat' }, masalah: ['EDUKASI_KURANG'] });
  assert.equal(r.json.data.status, 'PERENCANAAN');
  r = await api('PUT', `/mpp/kunjungan/${ctx.kidP1}/rencana`, { rencana: 'Koordinasi DPJP & farmasi; edukasi inhaler', estimasi_los_hari: 4, rencana_pulang: ['EDUKASI_OBAT', 'KONTROL'] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'MONITORING');
  const rp = await queryOne('SELECT estimasi_pulang, estimasi_sumber FROM ri_rencana_pulang WHERE kunjungan_id = ?', [ctx.kidP1]);
  assert.equal(rp.estimasi_sumber, 'MPP');
  assert.equal(String(rp.estimasi_pulang).slice(0, 10), String(r.json.data.estimasi_pulang).slice(0, 10));
  r = await api('POST', `/mpp/kunjungan/${ctx.kidP1}/catatan`, { jenis: 'KOORDINASI', isi: 'Koordinasi dengan DPJP terkait rencana pulang' });
  assert.equal(r.status, 201);
  r = await api('GET', '/mpp/worklist?status=MONITORING');
  assert.ok(r.json.data.some((x) => x.kunjungan_id === ctx.kidP1));
  r = await api('POST', `/mpp/kunjungan/${ctx.kidP1}/terminasi`, { alasan: 'TUJUAN_TERCAPAI', kepuasan: 'PUAS' });
  assert.equal(r.json.data.status, 'TERMINASI');
  r = await api('POST', `/mpp/kunjungan/${ctx.kidP1}/catatan`, { jenis: 'MONITORING', isi: 'setelah terminasi' });
  assert.equal(r.status, 409);
});

test('E2E kebersihan: bed kotor → dibersihkan → siap; sinkron dari status bed board', opts, async () => {
  await siapkan();
  const bed = ctx.kamarA.beds[1];
  let r = await api('POST', '/bed/kebersihan', { tempat_tidur_id: bed, jenis: 'RUTIN' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  r = await api('GET', `/bed/kebersihan?unit_id=${ctx.unitRi}`);
  const tugas = r.json.data.find((t) => t.tempat_tidur_id === bed);
  assert.equal(tugas.status, 'MENUNGGU');
  r = await api('POST', `/bed/kebersihan/${tugas.id}/mulai`);
  assert.equal(r.status, 200);
  r = await api('POST', `/bed/kebersihan/${tugas.id}/mulai`);
  assert.equal(r.status, 409);
  r = await api('GET', '/rawat-inap/bed-board');
  const b = r.json.data.units.flatMap((u) => u.kamar).flatMap((k) => k.beds).find((x) => x.id === bed);
  assert.equal(b.kebersihan, 'PROSES');
  r = await api('POST', `/bed/kebersihan/${tugas.id}/selesai`, { catatan: 'Disinfeksi selesai' });
  assert.equal(r.status, 200);
  assert.equal((await queryOne('SELECT status FROM tempat_tidur WHERE id = ?', [bed])).status, 'KOSONG');

  // Bed ditandai DIBERSIHKAN langsung di bed board → tugas dibuat otomatis.
  r = await api('PATCH', `/rawat-inap/bed/${ctx.kamarB.beds[0]}/status`, { status: 'DIBERSIHKAN' });
  assert.equal(r.status, 200);
  r = await api('GET', `/bed/kebersihan?unit_id=${ctx.unitRi}`);
  const iso = r.json.data.find((t) => t.tempat_tidur_id === ctx.kamarB.beds[0]);
  assert.equal(iso.jenis, 'ISOLASI');
  // Diubah kembali ke KOSONG di bed board → tugas ditutup.
  await api('PATCH', `/rawat-inap/bed/${ctx.kamarB.beds[0]}/status`, { status: 'KOSONG' });
  await bedSvc.sinkronKebersihan();
  assert.equal((await queryOne('SELECT status FROM bed_kebersihan WHERE id = ?', [iso.id])).status, 'SELESAI');

  // Tanggal LOKAL server (bukan UTC): pukul 00:00–07:00 WIB toISOString() masih "kemarin" → tes gagal.
  const hari = formatDate();
  r = await api('GET', `/bed/metrik?dari=${hari}&sampai=${hari}`);
  assert.ok(r.json.data.kebersihan.jumlah >= 1);
  assert.ok(r.json.data.permintaan.jumlah >= 1);
});

test('E2E kelahiran: bayi didaftarkan "BY NY ...", jam lahir, tautan ibu, kunjungan rawat gabung, RL 3.7', opts, async () => {
  await siapkan();
  const k = await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai) VALUES (?, ?, 'RI', ?, ?, ?, 'DILAYANI', NOW() - INTERVAL 1 DAY, NOW() - INTERVAL 1 DAY)",
    [`${T}-IBU`, ctx.p2, ctx.unitRi, ctx.dokter, ctx.umum],
  );
  ids.kunjungan.push(k.insertId);
  const lahir = new Date(Date.now() - 2 * 3_600_000);
  const p = (n) => String(n).padStart(2, '0');
  const waktu = `${lahir.getFullYear()}-${p(lahir.getMonth() + 1)}-${p(lahir.getDate())} ${p(lahir.getHours())}:${p(lahir.getMinutes())}:00`;
  let r = await api('POST', `/kia/kunjungan/${k.insertId}/kelahiran`, { waktu_lahir: waktu, jenis_kelamin: 'L', jumlah_bayi: 2 });
  assert.equal(r.status, 422); // lahir hidup tanpa berat & gestasi
  r = await api('POST', `/kia/kunjungan/${k.insertId}/kelahiran`, {
    waktu_lahir: waktu, jenis_kelamin: 'L', jumlah_bayi: 2, berat_lahir_gram: 2900, panjang_badan_cm: 48, usia_gestasi_minggu: 38, cara_lahir: 'SC', apgar_1: 8, apgar_5: 9, imd: true,
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const l1 = r.json.data;
  assert.equal(l1.urutan, 1);
  assert.equal(l1.bayi_nama, 'BY NY SITI UJI AMINAH (1)');
  const bayi = await queryOne('SELECT * FROM pasien WHERE id = ?', [l1.bayi_pasien_id]);
  ids.pasien.push(bayi.id);
  assert.equal(String(bayi.jam_lahir).slice(0, 5), waktu.slice(11, 16));
  assert.equal(Number(bayi.ibu_pasien_id), ctx.p2);
  assert.equal(Number(bayi.kelahiran_ke), 1);
  assert.equal((await queryOne("SELECT hubungan FROM pasien_kontak WHERE pasien_id = ? AND hubungan = 'IBU'", [bayi.id])).hubungan, 'IBU');
  const kb = await queryOne('SELECT * FROM kunjungan WHERE id = ?', [l1.bayi_kunjungan_id]);
  assert.equal(kb.cara_masuk, 'LAHIR_DI_RS');
  assert.equal(Number(kb.kunjungan_asal_id), k.insertId);
  const neo = await queryOne('SELECT * FROM kia_neonatal WHERE id = ?', [l1.kia_neonatal_id]);
  assert.equal(Number(neo.kunjungan_id), kb.id);
  assert.deepEqual(typeof neo.kegiatan === 'string' ? JSON.parse(neo.kegiatan) : neo.kegiatan, ['imd']);

  // Bayi kedua lahir mati → tanpa registrasi pasien, RL 3.7 di kunjungan ibu.
  r = await api('POST', `/kia/kunjungan/${k.insertId}/kelahiran`, { waktu_lahir: waktu, jenis_kelamin: 'P', status_lahir: 'MATI_INTRAPARTUM', usia_gestasi_minggu: 38 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const l2 = r.json.data;
  assert.equal(l2.urutan, 2);
  assert.equal(l2.bayi_pasien_id, null);
  assert.equal(Number((await queryOne('SELECT kunjungan_id FROM kia_neonatal WHERE id = ?', [l2.kia_neonatal_id])).kunjungan_id), k.insertId);

  r = await api('DELETE', `/kia/kelahiran/${l1.id}`);
  assert.equal(r.status, 409);
  r = await api('DELETE', `/kia/kelahiran/${l2.id}`);
  assert.equal(r.status, 200);

  // Kunjungan pasien laki-laki tidak bisa mencatat kelahiran.
  r = await api('POST', `/kia/kunjungan/${ctx.kidP1}/kelahiran`, { waktu_lahir: waktu, jenis_kelamin: 'L', berat_lahir_gram: 3000, usia_gestasi_minggu: 39 });
  assert.equal(r.status, 422);
});

test('E2E izin: pengguna tanpa izin bed/KRIS/MPP ditolak', opts, async () => {
  await siapkan();
  assert.equal((await api('GET', '/bed/okupansi', null, 'kasir')).status, 403);
  assert.equal((await api('GET', '/bed/tempat-tidur', null, 'kasir')).status, 403);
  assert.equal((await api('POST', '/bed/permintaan', { pasien_id: ctx.p1, indikasi: 'x' }, 'kasir')).status, 403);
  assert.equal((await api('GET', '/kris/laporan', null, 'kasir')).status, 403);
  assert.equal((await api('POST', `/kris/kamar/${ctx.kamarA.id}/penilaian`, { tanggal: '2026-11-01', penilai: 'x', hasil: {} }, 'kasir')).status, 403);
  assert.equal((await api('GET', '/mpp/worklist', null, 'kasir')).status, 403);
  assert.equal((await api('POST', `/kia/kunjungan/${ctx.kidP1}/kelahiran`, {}, 'kasir')).status, 403);
});

test('Realtime: room bed:papan hanya untuk staf ber-izin bed/rawat inap', async () => {
  const { bolehJoin } = await import('../src/realtime/socket.js');
  assert.equal(await bolehJoin(null, 'bed:papan'), false);
  assert.equal(await bolehJoin({ izin: ['kasir.lihat'] }, 'bed:papan'), false);
  assert.equal(await bolehJoin({ izin: ['bed.lihat'] }, 'bed:papan'), true);
  assert.equal(await bolehJoin({ izin: ['rawat_inap.lihat'] }, 'bed:papan'), true);
});
