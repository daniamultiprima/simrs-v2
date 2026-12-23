/**
 * Uji DASHBOARD DIREKSI (BI) — data mart harian (migrasi 664) + API /bi.
 *  - Fungsi murni: tanggal, indikator dari agregat = indikatorRuang RL.
 *  - E2E (createApp + cookie JWT) terhadap DB uji:
 *      · izin: tanpa bi.lihat → 403; bi.lihat tanpa laporan.keuangan → rupiah disembunyikan & drill rupiah 403;
 *        hitung ulang tanpa bi.kelola → 403; validasi periode/rentang.
 *      · job hitung ulang IDEMPOTEN (dijalankan dua kali → baris & jumlah identik).
 *      · BOR/ALOS/TOI/BTO/NDR/GDR ruang uji sesuai rumus, dan total RS = RL 3.1/3.2 SIRS 6.3 periode yang sama.
 *      · drill-down pendapatan/klaim (margin) & umur piutang.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/bi-dashboard.test.js
 * Dilewati bila DB tidak terjangkau / port 3306 / migrasi 664 belum jalan. Data uji berawalan "TBI".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const svc = await import('../src/modules/bi/bi.service.js');
const { indikatorRuang, buildRL } = await import('../src/modules/pelaporan/rl.service.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bi_agregat_harian'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 664 tidak tersedia' };

// ---------------------------------------------------------------------------
// Fungsi murni
// ---------------------------------------------------------------------------
test('tanggal: tambahHari, selisihHari, daftarHari (lintas bulan & kabisat)', () => {
  assert.equal(svc.tambahHari('2024-02-28', 1), '2024-02-29');
  assert.equal(svc.tambahHari('2025-03-01', -1), '2025-02-28');
  assert.equal(svc.selisihHari('2025-01-01', '2025-12-31'), 364);
  assert.deepEqual(svc.daftarHari('2025-01-30', '2025-02-02'), ['2025-01-30', '2025-01-31', '2025-02-01', '2025-02-02']);
});

test('indikatorDariAgregat = indikatorRuang RL bila TT tetap (BOR = HP / ΣTT harian)', () => {
  const a = svc.indikatorDariAgregat({ HP: 10, TThari: 62, hari: 31, D: 2, LD: 6, mati: 1, mati48: 0 });
  assert.deepEqual(a, indikatorRuang({ A: 2, t: 31, HP: 10, D: 2, LD: 6, mati: 1, mati48: 0 }));
  assert.equal(a.bor, 16.13);
  assert.equal(a.alos, 3);
  assert.equal(a.toi, 26);
  assert.equal(a.bto, 1);
  assert.equal(a.gdr, 500);
  assert.equal(a.ndr, 0);
  // Tanpa pasien keluar: ALOS/TOI/NDR/GDR tidak terdefinisi (null), bukan 0/Infinity.
  const b = svc.indikatorDariAgregat({ HP: 0, TThari: 0, hari: 0, D: 0, LD: 0, mati: 0, mati48: 0 });
  assert.equal(b.alos, null);
  assert.equal(b.bor, null);
});

// ---------------------------------------------------------------------------
// E2E
// ---------------------------------------------------------------------------
const T = `TBI${Date.now().toString().slice(-6)}`;
const DARI = '2025-03-01';
const SAMPAI = '2025-03-31';
const ids = { pasien: [], kunjungan: [], unit: null, kamar: null, tt: [], tagihan: [], piutang: [], peran: [], pengguna: [], klaim: [] };
let server;
let base;
const cookies = {};

after(async () => {
  if (dbOk) {
    try {
      const ks = ids.kunjungan.length ? ids.kunjungan : [0];
      if (ids.klaim.length) await query('DELETE FROM klaim WHERE id IN (?)', [ids.klaim]);
      if (ids.piutang.length) await query('DELETE FROM piutang WHERE id IN (?)', [ids.piutang]);
      if (ids.tagihan.length) {
        await query('DELETE FROM pembayaran WHERE tagihan_id IN (?)', [ids.tagihan]);
        await query('DELETE FROM tagihan_item WHERE tagihan_id IN (?)', [ids.tagihan]);
        await query('DELETE FROM tagihan WHERE id IN (?)', [ids.tagihan]);
      }
      await query('DELETE FROM kunjungan_bed WHERE kunjungan_id IN (?)', [ks]);
      if (ids.tt.length) await query('DELETE FROM tempat_tidur WHERE id IN (?)', [ids.tt]);
      if (ids.kamar) await query('DELETE FROM kamar WHERE id = ?', [ids.kamar]);
      await query('DELETE FROM kunjungan WHERE id IN (?)', [ks]);
      if (ids.pasien.length) await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
      if (ids.unit) await query('DELETE FROM unit WHERE id = ?', [ids.unit]);
      // Data mart periode uji dihitung ulang tanpa data uji (tetap konsisten untuk pengguna DB uji lain).
      await svc.hitungUlang({ dari: DARI, sampai: '2025-04-05', sumber: 'MANUAL' });
      await query("DELETE FROM bi_hitung_log WHERE dari = ? AND sumber = 'MANUAL'", [DARI]);
      if (ids.pengguna.length) await query('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
      if (ids.peran.length) await query('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    } catch (err) {
      console.error('[bersih bi]', err.message);
    }
  }
  server?.close();
  await pool.end();
});

const tokenUntuk = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi ?? 0, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;

async function akun(label, izin) {
  const p = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`${T}${label}`, `Uji BI ${label}`, JSON.stringify(izin)]);
  ids.peran.push(p.insertId);
  const u = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`${T}${label}`.toLowerCase(), `Uji BI ${label}`, p.insertId]);
  ids.pengguna.push(u.insertId);
  cookies[label] = tokenUntuk({ id: u.insertId, token_versi: 0 });
}

async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  cookies.admin = tokenUntuk(await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'"));
  await akun('dash', ['dashboard.lihat']);
  await akun('direksi', ['dashboard.lihat', 'bi.lihat']);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

const api = (siapa, method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

/** Ruang rawat uji (2 TT) + 3 pasien RI Maret 2025: A hidup 5 hari, B meninggal < 48 jam hari yang sama, C masih dirawat s.d. April. */
async function dataUji() {
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  const kelas = await queryOne('SELECT id FROM kelas ORDER BY id LIMIT 1');
  const admin = await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'RAWAT_INAP')", [T, `${T} Ruang Uji`])).insertId;
  ids.kamar = (await query('INSERT INTO kamar (unit_id, kelas_id, kode, nama) VALUES (?, ?, ?, ?)', [ids.unit, kelas.id, T, `${T} Kamar`])).insertId;
  for (const k of ['A', 'B']) ids.tt.push((await query('INSERT INTO tempat_tidur (kamar_id, kode) VALUES (?, ?)', [ids.kamar, `${T}${k}`])).insertId);

  const kunj = async (label, { masuk, keluar, mati = false, tt }) => {
    const p = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1970-01-01')", [`${T}${label}`.slice(-12), `${T} PASIEN ${label}`])).insertId;
    ids.pasien.push(p);
    const k = (
      await query(
        `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar, waktu_mulai, waktu_selesai, cara_pulang, keadaan_pulang)
         VALUES (?, ?, 'RI', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [`${T}-${label}`, p, ids.unit, pj.id, keluar ? 'SELESAI' : 'DILAYANI', masuk, masuk, keluar, mati ? 'MENINGGAL' : keluar ? 'PULANG' : null, mati ? 'MENINGGAL_KURANG_48' : null],
      )
    ).insertId;
    ids.kunjungan.push(k);
    await query('INSERT INTO kunjungan_bed (kunjungan_id, tempat_tidur_id, kelas_id, tarif_harian, masuk_at, keluar_at) VALUES (?, ?, ?, 0, ?, ?)', [k, tt, kelas.id, masuk, keluar ?? '2025-04-02 09:00:00']);
    return k;
  };
  const kA = await kunj('A', { masuk: '2025-03-10 08:00:00', keluar: '2025-03-15 10:00:00', tt: ids.tt[0] });
  await kunj('B', { masuk: '2025-03-20 10:00:00', keluar: '2025-03-20 15:00:00', mati: true, tt: ids.tt[1] });
  await kunj('C', { masuk: '2025-03-28 09:00:00', keluar: null, tt: ids.tt[0] });

  // Tagihan A: 2 item @ 500.000 (12 Maret) + pembayaran 300.000 (15 Maret) + piutang > 90 hari + klaim grouper.
  const tg = (await query("INSERT INTO tagihan (no_tagihan, kunjungan_id, penjamin_id, status, total) VALUES (?, ?, ?, 'FINAL', 1000000)", [`${T}-TG`, kA, pj.id])).insertId;
  ids.tagihan.push(tg);
  for (const i of [1, 2]) {
    await query("INSERT INTO tagihan_item (tagihan_id, sumber, deskripsi, unit_id, qty, harga, waktu) VALUES (?, 'TINDAKAN', ?, ?, 1, 500000, '2025-03-12 10:00:00')", [tg, `${T} item ${i}`, ids.unit]);
  }
  await query("INSERT INTO pembayaran (no_kwitansi, tagihan_id, metode, jumlah, kasir_id, waktu) VALUES (?, ?, 'TUNAI', 300000, ?, '2025-03-15 11:00:00')", [`${T}-KW`, tg, admin.id]);
  const akunRow = await queryOne('SELECT id FROM akun ORDER BY id LIMIT 1');
  ids.piutang.push((await query("INSERT INTO piutang (tagihan_id, porsi, pasien_id, akun_id, tanggal, nominal) VALUES (?, 'PASIEN', ?, ?, '2025-03-15', 700000)", [tg, ids.pasien[0], akunRow.id])).insertId);
  ids.klaim.push((await query("INSERT INTO klaim (kunjungan_id, status, tarif_rs, tarif_klaim, kode_grup, deskripsi_grup) VALUES (?, 'FINAL', 1000000, 1200000, ?, 'GRUP UJI')", [kA, `Z-${T}`])).insertId);
}

const agregatTotal = () => queryOne('SELECT COUNT(*) AS baris, SUM(n) AS n, SUM(nilai) AS nilai FROM bi_agregat_harian WHERE tanggal >= ? AND tanggal <= ?', [DARI, '2025-04-05']);

test('E2E izin: tanpa bi.lihat 403, rupiah disembunyikan tanpa laporan.keuangan, hitung ulang wajib bi.kelola', opts, async () => {
  await siapkan();
  assert.equal((await api('dash', 'GET', '/bi/ringkasan')).status, 403);
  assert.equal((await api('dash', 'GET', '/bi/kepatuhan')).status, 403);

  let r = await api('direksi', 'GET', `/bi/ringkasan?dari=${DARI}&sampai=${SAMPAI}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.keuangan, null, 'tanpa laporan.keuangan tidak ada angka rupiah');
  r = await api('direksi', 'GET', `/bi/tren?dari=${DARI}&sampai=${SAMPAI}`);
  assert.equal(r.status, 200);
  assert.ok(!('pendapatan' in r.json.data[0]));
  assert.equal((await api('direksi', 'GET', `/bi/rincian?jenis=pendapatan&dimensi=UNIT&dari=${DARI}&sampai=${SAMPAI}`)).status, 403);
  assert.equal((await api('direksi', 'GET', '/bi/piutang-umur')).status, 403);
  assert.equal((await api('direksi', 'POST', '/bi/hitung-ulang', { dari: DARI, sampai: SAMPAI })).status, 403);
  assert.equal((await api('direksi', 'GET', `/bi/rincian?jenis=kunjungan&dimensi=UNIT&dari=${DARI}&sampai=${SAMPAI}`)).status, 200);

  // Validasi masukan.
  assert.equal((await api('direksi', 'GET', '/bi/ringkasan?dari=2025-02-30&sampai=2025-03-31')).status, 400);
  assert.equal((await api('direksi', 'GET', '/bi/ringkasan?dari=2025-04-01&sampai=2025-03-01')).status, 400);
  assert.equal((await api('direksi', 'GET', '/bi/ringkasan?dari=2023-01-01&sampai=2025-03-01')).status, 400, 'periode > 366 hari');
  assert.equal((await api('direksi', 'GET', '/bi/rincian?jenis=kunjungan&dimensi=GRUP')).status, 400);
  assert.equal((await api('direksi', 'GET', '/bi/rincian?jenis=__proto__&dimensi=UNIT')).status, 400);
  assert.equal((await api('admin', 'POST', '/bi/hitung-ulang', { dari: '2023-01-01', sampai: '2025-03-01' })).status, 400, 'rentang > 400 hari');
  assert.equal((await api('admin', 'POST', '/bi/hitung-ulang', { dari: DARI, sampai: SAMPAI, x: 1 })).status, 422, 'skema ketat (galat validasi)');
});

test('E2E: hitung ulang idempoten + KPI ruang sesuai rumus + total RS = RL 3.1/3.2', opts, async () => {
  await siapkan();
  await dataUji();
  let r = await api('admin', 'POST', '/bi/hitung-ulang', { dari: DARI, sampai: '2025-04-05' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'OK');
  const satu = await agregatTotal();
  r = await api('admin', 'POST', '/bi/hitung-ulang', { dari: DARI, sampai: '2025-04-05' });
  assert.equal(r.status, 200);
  const dua = await agregatTotal();
  assert.deepEqual(dua, satu, 'menghitung ulang dua kali menghasilkan data mart identik');
  assert.equal(r.json.data.baris, Number(satu.baris));

  // Drill-down rawat inap per ruang: HP 5 + 1 + 4 = 10, D = 2, LD = 6, mati 1 (< 48 jam), TT 2, 31 hari.
  r = await api('admin', 'GET', `/bi/rincian?jenis=rawat_inap&dimensi=UNIT&dari=${DARI}&sampai=${SAMPAI}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const ruang = r.json.data.rows.find((x) => x.id === ids.unit);
  assert.ok(ruang, 'ruang uji ada di drill-down');
  assert.equal(ruang.nama, `${T} Ruang Uji`);
  assert.equal(ruang.hari_perawatan, 10);
  assert.equal(ruang.pasien_keluar, 2);
  assert.equal(ruang.lama_dirawat, 6);
  assert.equal(ruang.mati, 1);
  assert.equal(ruang.tt, 2);
  assert.deepEqual(
    { bor: ruang.bor, alos: ruang.alos, toi: ruang.toi, bto: ruang.bto, ndr: ruang.ndr, gdr: ruang.gdr },
    indikatorRuang({ A: 2, t: 31, HP: 10, D: 2, LD: 6, mati: 1, mati48: 0 }),
  );

  // Total RS dashboard = RL SIRS 6.3 (fungsi & rumus sama) untuk bulan yang sama.
  r = await api('admin', 'GET', `/bi/ringkasan?dari=${DARI}&sampai=${SAMPAI}`);
  assert.equal(r.status, 200);
  const ri = r.json.data.rawat_inap;
  const rl32 = (await buildRL('RL3.2', { tahun: 2025, bulan: 3 })).tables[0].rows.at(-1);
  assert.equal(ri.hari_perawatan, rl32.hari_perawatan, 'HP = RL 3.2');
  assert.equal(ri.pasien_keluar, rl32.keluar_hidup + rl32.mati_l_kurang48 + rl32.mati_l_lebih48 + rl32.mati_p_kurang48 + rl32.mati_p_lebih48, 'D = RL 3.2');
  assert.equal(ri.lama_dirawat, rl32.lama_dirawat, 'LD = RL 3.2');
  // tables[0] = isian SIRS per jenis pelayanan (baris terakhir = 'Rata-rata' juknis: rerata nilai indikator kelompok);
  // dashboard memakai agregat RS → bandingkan dengan baris 'TOTAL RS (agregat)' di tabel per ruang.
  const rl31 = (await buildRL('RL3.1', { tahun: 2025, bulan: 3 })).tables[1].rows.find((x) => x.ruang === 'TOTAL RS (agregat)');
  if (ri.tt_rerata === rl31.tt) {
    for (const k of ['bor', 'alos', 'toi', 'bto', 'ndr', 'gdr']) assert.equal(ri[k], rl31[k], `${k} = RL 3.1`);
  } else {
    for (const k of ['alos', 'ndr', 'gdr']) assert.equal(ri[k], rl31[k], `${k} = RL 3.1`);
  }
  assert.ok(r.json.data.kunjungan.RI >= 3);
  assert.ok(r.json.data.keuangan.pendapatan >= 1_000_000);

  // Tren harian: 31 titik, BOR ruang terisi pada 10 Maret.
  r = await api('admin', 'GET', `/bi/tren?dari=${DARI}&sampai=${SAMPAI}`);
  assert.equal(r.json.data.length, 31);
  assert.ok('pendapatan' in r.json.data[0]);
});

test('E2E: drill-down rupiah (pendapatan per ruang, klaim per grup + margin) & umur piutang', opts, async () => {
  await siapkan();
  let r = await api('admin', 'GET', `/bi/rincian?jenis=pendapatan&dimensi=UNIT&dari=${DARI}&sampai=${SAMPAI}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.rows.find((x) => x.id === ids.unit)?.nilai, 1_000_000);
  r = await api('admin', 'GET', `/bi/rincian?jenis=klaim&dimensi=GRUP&dari=${DARI}&sampai=${SAMPAI}`);
  const g = r.json.data.rows.find((x) => x.kode === `Z-${T}`);
  assert.ok(g, JSON.stringify(r.json.data.rows));
  assert.equal(g.nama, `Z-${T} — GRUP UJI`);
  assert.equal(g.margin, 200_000);
  assert.equal(g.margin_persen, 20);
  r = await api('admin', 'GET', '/bi/piutang-umur');
  assert.equal(r.status, 200);
  const pasien = r.json.data.rows.find((x) => x.porsi === 'PASIEN');
  assert.ok(pasien.u90 >= 700_000, 'piutang 15-03-2025 masuk kelompok > 90 hari');
  r = await api('admin', 'GET', `/bi/kepatuhan?dari=${DARI}&sampai=${SAMPAI}`);
  assert.equal(r.status, 200);
  const tte = r.json.data.find((x) => x.kode === 'TTE_RESUME');
  assert.ok(tte && tte.penyebut >= 2, 'resume pulang dihitung dari pasien keluar RI');
  r = await api('admin', 'GET', '/bi/status');
  assert.equal(r.status, 200);
  assert.ok(r.json.data.log.some((l) => l.sumber === 'MANUAL' && l.status === 'OK'));
});
