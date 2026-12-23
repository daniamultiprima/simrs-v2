/**
 * Uji modul CSSD (Instalasi Sterilisasi Sentral).
 *
 *  1. Fungsi murni: kedaluwarsa kemasan, status masa simpan, keputusan rilis load,
 *     kewajiban Bowie-Dick, pemilihan paket recall, penolakan distribusi.
 *  2. E2E di dalam proses (createApp().listen(0) + cookie JWT admin) terhadap DATABASE UJI:
 *     penerimaan → cuci → kemas → load ditolak tanpa Bowie-Dick → load gagal (indikator kimia)
 *     → load ulang dirilis → distribusi (pindai No. paket) → indikator biologis GAGAL
 *     → recall otomatis (gudang + unit) → tangani → tutup recall.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji_int node --test tests/cssd.test.js
 *
 * Bagian E2E dilewati bila DB tidak terjangkau, tabel CSSD belum dimigrasi, atau DB_PORT=3306
 * (database kerja). Data uji berawalan "UJICS" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const svc = await import('../src/modules/cssd/cssd.service.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate } = await import('../src/utils/date.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM cssd_paket LIMIT 1');
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 276 tidak tersedia' };

// =============================================================================
// FUNGSI MURNI
// =============================================================================
test('Kedaluwarsa = tanggal steril + masa simpan kemasan (lintas bulan/tahun)', () => {
  assert.equal(svc.hitungKedaluwarsa('2026-11-04 10:15:00', 7), '2026-11-11');
  assert.equal(svc.hitungKedaluwarsa('2026-12-28', 7), '2027-01-04');
  assert.equal(svc.hitungKedaluwarsa('2028-02-28', 1), '2028-02-29');
  assert.equal(svc.hitungKedaluwarsa('2026-01-01', 180), '2026-06-30');
  assert.throws(() => svc.hitungKedaluwarsa('2026-01-01', 0), /≥ 1 hari/);
  assert.throws(() => svc.hitungKedaluwarsa('bukan-tanggal', 7), /tidak valid/);
});

test('Status masa simpan: KEDALUWARSA / SEGERA (≤ 3 hari) / AMAN', () => {
  assert.equal(svc.statusKedaluwarsa('2026-11-03', '2026-11-04'), 'KEDALUWARSA');
  assert.equal(svc.statusKedaluwarsa('2026-11-04', '2026-11-04'), 'SEGERA');
  assert.equal(svc.statusKedaluwarsa('2026-11-07', '2026-11-04'), 'SEGERA');
  assert.equal(svc.statusKedaluwarsa('2026-11-08', '2026-11-04'), 'AMAN');
  assert.equal(svc.statusKedaluwarsa(null, '2026-11-04'), null);
});

test('Rilis load: wajib indikator kimia; GAGAL kimia/biologis → load GAGAL', () => {
  assert.equal(svc.evaluasiLoad({ ik_eksternal: 'LULUS', ik_internal: 'LULUS' }), 'DIRILIS');
  assert.equal(svc.evaluasiLoad({ ik_eksternal: 'LULUS', ik_internal: 'LULUS', indikator_biologis: 'TIDAK_DIUJI' }), 'DIRILIS');
  assert.equal(svc.evaluasiLoad({ ik_eksternal: 'GAGAL', ik_internal: 'LULUS' }), 'GAGAL');
  assert.equal(svc.evaluasiLoad({ ik_eksternal: 'LULUS', ik_internal: 'GAGAL' }), 'GAGAL');
  assert.equal(svc.evaluasiLoad({ ik_eksternal: 'LULUS', ik_internal: 'LULUS', indikator_biologis: 'GAGAL' }), 'GAGAL');
  assert.throws(() => svc.evaluasiLoad({ ik_eksternal: 'LULUS' }), /wajib/);
});

test('Rilis dini ditolak: waktu sejak mulai < durasi siklus (GAGAL & durasi kosong tidak ditahan)', () => {
  const pesan = svc.tolakRilisDini({ hasil: 'DIRILIS', durasiMenit: 18, berjalanDetik: 3 * 60 + 20 });
  assert.match(pesan, /Siklus baru berjalan 3 dari 18 menit/);
  assert.match(pesan, /±15 menit/);
  assert.match(svc.tolakRilisDini({ hasil: 'DIRILIS', durasiMenit: 18, berjalanDetik: 5 }), /berjalan 0 dari 18 menit.*±18 menit/);
  assert.match(svc.tolakRilisDini({ hasil: 'DIRILIS', durasiMenit: 7, berjalanDetik: -30 }), /berjalan 0 dari 7/, 'jam mundur dianggap 0');
  assert.equal(svc.tolakRilisDini({ hasil: 'DIRILIS', durasiMenit: 18, berjalanDetik: 18 * 60 }), null);
  assert.equal(svc.tolakRilisDini({ hasil: 'DIRILIS', durasiMenit: 18, berjalanDetik: 3600 }), null);
  assert.equal(svc.tolakRilisDini({ hasil: 'GAGAL', durasiMenit: 18, berjalanDetik: 10 }), null, 'siklus dihentikan/gagal boleh dicatat lebih awal');
  assert.equal(svc.tolakRilisDini({ hasil: 'DIRILIS', durasiMenit: null, berjalanDetik: 10 }), null, 'durasi tidak diketahui → tidak ditahan');
  assert.equal(svc.tolakRilisDini({ hasil: 'DIRILIS', durasiMenit: undefined, berjalanDetik: 10 }), null);
});

test('Bowie-Dick hanya wajib untuk sterilisator uap pra-vakum', () => {
  assert.equal(svc.butuhBowieDick({ metode: 'UAP', pra_vakum: 1 }), true);
  assert.equal(svc.butuhBowieDick({ metode: 'UAP', pra_vakum: 0 }), false);
  assert.equal(svc.butuhBowieDick({ metode: 'PLASMA', pra_vakum: 1 }), false);
});

test('Recall memilih paket di gudang & unit, melewati yang sudah keluar siklus', () => {
  const hasil = svc.pilihPaketRecall([
    { id: 1, status: 'STERIL' },
    { id: 2, status: 'DIDISTRIBUSIKAN', distribusi_id: 9, distribusi_unit_id: 5 },
    { id: 3, status: 'DITARIK' },
    { id: 4, status: 'PROSES_ULANG' },
    { id: 5, status: 'DIKEMAS' },
  ]);
  assert.deepEqual(hasil, [
    { paket_id: 1, lokasi: 'GUDANG_CSSD', unit_id: null, distribusi_id: null },
    { paket_id: 2, lokasi: 'UNIT', unit_id: 5, distribusi_id: 9 },
  ]);
  assert.deepEqual(svc.pilihPaketRecall(null), []);
});

test('Distribusi ditolak untuk paket kedaluwarsa / load belum dirilis / biologis gagal', () => {
  const ok = { status: 'STERIL', load_status: 'DIRILIS', indikator_biologis: null, kedaluwarsa: '2026-11-10', no_load: 'AC1-20261104-01' };
  assert.equal(svc.alasanTolakDistribusi(ok, '2026-11-04'), null);
  assert.equal(svc.alasanTolakDistribusi(ok, '2026-11-10'), null);
  assert.match(svc.alasanTolakDistribusi(ok, '2026-11-11'), /kedaluwarsa/);
  assert.match(svc.alasanTolakDistribusi({ ...ok, status: 'RECALL' }, '2026-11-04'), /RECALL/);
  assert.match(svc.alasanTolakDistribusi({ ...ok, load_status: 'PROSES' }, '2026-11-04'), /belum dirilis/);
  assert.match(svc.alasanTolakDistribusi({ ...ok, indikator_biologis: 'GAGAL' }, '2026-11-04'), /biologis/);
  assert.equal(svc.alasanTolakDistribusi(undefined), 'tidak ditemukan');
});

// =============================================================================
// E2E
// =============================================================================
const RUN = `UJICS${Date.now().toString(36).slice(-5).toUpperCase()}`;
const ids = {};
let server;
let base;
let cookie;
let ready = null;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  ids.unitOk = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'OK Uji CSSD', 'OK')", [`${RUN}A`])).insertId;
  ids.unitIgd = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'IGD Uji CSSD', 'IGD')", [`${RUN}B`])).insertId;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (ready ??= setup());

async function api(method, path, body) {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
}
async function ok(method, path, body) {
  const r = await api(method, path, body);
  assert.ok(r.status < 300, `${method} ${path} → ${r.status} ${JSON.stringify(r.json?.error ?? r.json)}`);
  return r.json.data;
}

after(async () => {
  try {
    if (dbOk && ids.setId) {
      const pk = (await query('SELECT id FROM cssd_paket WHERE set_id = ?', [ids.setId])).map((r) => r.id);
      const loads = (await query('SELECT id FROM cssd_load WHERE mesin_id = ?', [ids.mesinId ?? 0])).map((r) => r.id);
      if (loads.length) {
        await query('DELETE ri FROM cssd_recall_item ri JOIN cssd_recall r ON r.id = ri.recall_id WHERE r.load_id IN (?)', [loads]);
        await query('DELETE FROM cssd_recall WHERE load_id IN (?)', [loads]);
      }
      if (pk.length) {
        await query('UPDATE cssd_paket SET asal_paket_id = NULL, load_id = NULL, distribusi_id = NULL WHERE id IN (?)', [pk]);
        await query('DELETE FROM cssd_paket WHERE id IN (?)', [pk]);
      }
      await query('DELETE FROM cssd_distribusi WHERE unit_id IN (?)', [[ids.unitOk, ids.unitIgd]]);
      if (loads.length) await query('DELETE FROM cssd_load WHERE id IN (?)', [loads]);
      await query('DELETE FROM cssd_bowie_dick WHERE mesin_id = ?', [ids.mesinId ?? 0]);
      await query('DELETE FROM cssd_penerimaan WHERE unit_id IN (?)', [[ids.unitOk, ids.unitIgd]]);
      await query('DELETE FROM cssd_set WHERE id = ?', [ids.setId]);
      await query('DELETE FROM cssd_mesin WHERE id = ?', [ids.mesinId ?? 0]);
    }
    if (dbOk && ids.unitOk) await query('DELETE FROM unit WHERE id IN (?)', [[ids.unitOk, ids.unitIgd]]);
  } finally {
    server?.close();
    await pool.end();
  }
});

test('E2E CSSD: siklus lengkap sampai recall indikator biologis', opts, async () => {
  await siap();
  // Master
  const set = await ok('POST', '/cssd/set', { kode: `${RUN}-SET`, nama: 'Set Partus Uji', metode_default: 'UAP', kemasan_default: 'POUCH' });
  ids.setId = set.id;
  const isi = await ok('PUT', `/cssd/set/${set.id}/isi`, { items: [{ nama_item: 'Gunting episiotomi', jumlah: 1 }, { nama_item: 'Klem arteri', jumlah: 2 }] });
  assert.equal(isi.length, 2);
  const mesin = await ok('POST', '/cssd/mesin', { kode: `${RUN}-AC`, nama: 'Autoclave Uji', metode: 'UAP', pra_vakum: true });
  ids.mesinId = mesin.id;

  // Penerimaan → cuci → kemas
  const terima = await ok('POST', '/cssd/penerimaan', { unit_id: ids.unitOk, penyerah_nama: 'Perawat OK', items: [{ set_id: set.id, jumlah: 3, kondisi: 'LENGKAP' }] });
  assert.equal(terima.paket.length, 3);
  const pid = terima.paket.map((p) => p.id);
  assert.equal((await api('POST', '/cssd/paket/kemas', { paket_ids: pid })).status, 409, 'kemas sebelum dicuci ditolak');
  await ok('POST', '/cssd/paket/cuci', { paket_ids: pid, metode_cuci: 'WASHER_DISINFECTOR' });
  await ok('POST', '/cssd/paket/kemas', { paket_ids: pid });

  // Load tanpa Bowie-Dick ditolak; Bowie-Dick GAGAL juga ditolak
  let r = await api('POST', '/cssd/load', { mesin_id: mesin.id, paket_ids: pid });
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /Bowie-Dick/);
  await ok('POST', '/cssd/bowie-dick', { mesin_id: mesin.id, hasil: 'GAGAL' });
  assert.equal((await api('POST', '/cssd/load', { mesin_id: mesin.id, paket_ids: pid })).status, 409);
  await ok('POST', '/cssd/bowie-dick', { mesin_id: mesin.id, hasil: 'LULUS' });

  // Load 1: indikator kimia internal GAGAL → paket kembali DIKEMAS (siklus gagal boleh dicatat seketika)
  const load1 = await ok('POST', '/cssd/load', { mesin_id: mesin.id, paket_ids: pid });
  assert.equal(load1.siklus_ke, 1);
  assert.ok(Number(load1.berjalan_detik) >= 0 && Number(load1.berjalan_detik) < 60, 'detail load PROSES memuat berjalan_detik dari jam server');
  assert.equal((await api('POST', '/cssd/load', { mesin_id: mesin.id, paket_ids: pid })).status, 409, 'mesin sedang dipakai');
  const s1 = await ok('POST', `/cssd/load/${load1.id}/selesai`, { suhu_c: 134, tekanan_kpa: 210, durasi_menit: 7, ik_eksternal: 'LULUS', ik_internal: 'GAGAL' });
  assert.equal(s1.status, 'GAGAL');
  assert.ok(s1.paket.every((p) => p.load_id === null) || s1.paket.length === 0);
  const dikemas = await ok('GET', `/cssd/paket?status=DIKEMAS&set_id=${set.id}`);
  assert.equal(dikemas.length, 3);

  // Load 2: dirilis → STERIL dengan kedaluwarsa pouch (180 hari)
  const load2 = await ok('POST', '/cssd/load', { mesin_id: mesin.id, paket_ids: pid });
  assert.equal(load2.siklus_ke, 2);
  // Rilis beberapa detik setelah mulai padahal durasi 7 menit → 422 per kolom, load tetap PROSES.
  const dini = await api('POST', `/cssd/load/${load2.id}/selesai`, { suhu_c: 134, tekanan_kpa: 210, durasi_menit: 7, ik_eksternal: 'LULUS', ik_internal: 'LULUS' });
  assert.equal(dini.status, 422);
  assert.match(dini.json.error.message, /Siklus baru berjalan 0 dari 7 menit/);
  assert.match(dini.json.error.details.durasi_menit, /tunggu ±7 menit/);
  assert.equal((await ok('GET', `/cssd/load/${load2.id}`)).status, 'PROSES');
  // Jam klien tidak dipercaya: yang menentukan mulai_at di server. Mundurkan mulai 8 menit (setara siklus berjalan).
  await query('UPDATE cssd_load SET mulai_at = NOW() - INTERVAL 8 MINUTE WHERE id = ?', [load2.id]);
  const s2 = await ok('POST', `/cssd/load/${load2.id}/selesai`, { suhu_c: 134, tekanan_kpa: 210, durasi_menit: 7, ik_eksternal: 'LULUS', ik_internal: 'LULUS' });
  assert.equal(s2.status, 'DIRILIS');
  const exp = svc.hitungKedaluwarsa(formatDate(), 180);
  assert.ok(s2.paket.every((p) => p.status === 'STERIL' && p.kedaluwarsa === exp));

  // Distribusi 2 paket ke IGD via No. paket (pindai); paket tidak dikenal ditolak
  const no = s2.paket.map((p) => p.no_paket);
  assert.equal((await api('POST', '/cssd/distribusi', { unit_id: ids.unitIgd, no_paket: [no[0], 'CS-TIDAK-ADA'] })).status, 409);
  const dist = await ok('POST', '/cssd/distribusi', { unit_id: ids.unitIgd, penerima_nama: 'Perawat IGD', no_paket: [no[0].toLowerCase(), no[1]] });
  assert.equal(dist.jumlah, 2);
  assert.equal((await api('POST', '/cssd/distribusi', { unit_id: ids.unitIgd, no_paket: [no[0]] })).status, 409, 'paket sama tidak bisa didistribusikan dua kali');
  const detailDist = await ok('GET', `/cssd/distribusi/${dist.id}`);
  assert.equal(detailDist.paket.length, 2);

  // Indikator biologis GAGAL → recall otomatis 3 paket (2 di unit, 1 di gudang)
  const ib = await ok('POST', `/cssd/load/${load2.id}/indikator-biologis`, { hasil: 'GAGAL' });
  assert.equal(ib.status, 'RECALL');
  assert.equal(ib.recall.jumlah, 3);
  const rec = await ok('GET', `/cssd/recall/${ib.recall.id}`);
  assert.equal(rec.item.filter((i) => i.lokasi === 'UNIT' && i.unit_id === ids.unitIgd).length, 2);
  assert.equal(rec.item.filter((i) => i.lokasi === 'GUDANG_CSSD').length, 1);
  assert.equal((await api('POST', '/cssd/distribusi', { unit_id: ids.unitIgd, no_paket: [no[2]] })).status, 409, 'paket recall tidak bisa didistribusikan');
  assert.equal((await api('POST', `/cssd/load/${load2.id}/indikator-biologis`, { hasil: 'LULUS' })).status, 409, 'hasil biologis tidak bisa diubah');

  // Tutup recall ditolak sebelum semua item ditangani
  assert.equal((await api('POST', `/cssd/recall/${rec.id}/tutup`, { tindak_lanjut: 'Uji' })).status, 409);
  const [i1, i2, i3] = rec.item;
  const h1 = await ok('POST', `/cssd/recall-item/${i1.id}`, { status_kembali: 'DIKEMBALIKAN' });
  assert.ok(h1.paket_baru?.no_paket, 'paket pengganti dibuat');
  await ok('POST', `/cssd/recall-item/${i2.id}`, { status_kembali: 'DIKEMBALIKAN' });
  await ok('POST', `/cssd/recall-item/${i3.id}`, { status_kembali: 'SUDAH_DIPAKAI', catatan: 'Lapor Komite PPI' });
  assert.equal((await api('POST', `/cssd/recall-item/${i3.id}`, { status_kembali: 'DIKEMBALIKAN' })).status, 409);
  const tutup = await ok('POST', `/cssd/recall/${rec.id}/tutup`, { tindak_lanjut: 'Penelusuran pasien oleh Komite PPI' });
  assert.equal(tutup.status, 'SELESAI');
  const baru = await ok('GET', `/cssd/paket/${h1.paket_baru.id}`);
  assert.equal(baru.status, 'DITERIMA');
  assert.equal(baru.isi.length, 2);
  assert.ok(baru.riwayat.some((x) => /recall/i.test(x.keterangan)));

  // Pindai No. paket & laporan
  const scan = await ok('GET', `/cssd/paket/no/${encodeURIComponent(no[0])}`);
  assert.equal(scan.status, 'DITARIK');
  const lap = await ok('GET', `/cssd/laporan?dari=${formatDate()}&sampai=${formatDate()}`);
  assert.ok(lap.load.total >= 2);
  assert.ok(lap.load.ib_gagal >= 1);
  assert.ok(lap.per_unit.some((u) => u.id === ids.unitOk && u.diterima === 3));
  assert.ok(lap.per_unit.some((u) => u.id === ids.unitIgd && u.didistribusikan === 2));
  const label = await ok('GET', `/cssd/label?ids=${pid.join(',')}`);
  assert.equal(label.length, 3);
  const ring = await ok('GET', '/cssd/ringkasan');
  assert.ok(ring.mesin.some((m) => m.id === mesin.id && m.bowie_dick === 'LULUS'));
});

test('E2E CSSD: metode set harus sama dengan mesin', opts, async () => {
  await siap();
  const plasma = await ok('POST', '/cssd/mesin', { kode: `${RUN}-PL`, nama: 'Plasma Uji', metode: 'PLASMA', pra_vakum: false });
  try {
    const t = await ok('POST', '/cssd/penerimaan', { unit_id: ids.unitOk, items: [{ set_id: ids.setId, jumlah: 1 }] });
    const id = t.paket[0].id;
    await ok('POST', '/cssd/paket/cuci', { paket_ids: [id], metode_cuci: 'MANUAL' });
    await ok('POST', '/cssd/paket/kemas', { paket_ids: [id], kemasan: 'LINEN' });
    const r = await api('POST', '/cssd/load', { mesin_id: plasma.id, paket_ids: [id] });
    assert.equal(r.status, 409);
    assert.match(r.json.error.message, /Metode sterilisasi/);
    const p = await ok('GET', `/cssd/paket/${id}`);
    assert.equal(p.kemasan, 'LINEN');
  } finally {
    await query('DELETE FROM cssd_mesin WHERE id = ?', [plasma.id]);
  }
});
