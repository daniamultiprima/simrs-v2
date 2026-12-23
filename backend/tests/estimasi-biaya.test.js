/**
 * Uji ESTIMASI BIAYA SEBELUM LAYANAN (N2-27, migrasi 715).
 *
 *  1. Fungsi murni estimasi.calc.js: invarian diskon + ditanggung + bagian_pasien = total per skenario,
 *     mode UMUM / KONTRAK (diskon, eksklusi, plafon, item tidak dijamin) / TANPA_KONTRAK / JKN (naik kelas
 *     PMK 3/2023, PBI kelas 3 ditolak), dan level pembanding.
 *  2. API: hitung (tarif aktual per kelas + kamar × LOS), validasi 422, izin 403, siklus
 *     DRAF → ubah → terbitkan (409 ubah) → persetujuan (409 ganda) → tautkan (422 pasien lain) →
 *     pembanding kasir → revisi → batal (409 ganda), 404, pasien rahasia (403 + disamarkan di daftar).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/estimasi-biaya.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const C = await import('../src/modules/estimasi-biaya/estimasi.calc.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM estimasi_biaya LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 715 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], pasien: [], kunjungan: [], layanan: [], kamar: [], estimasi: [] };
const cookies = {};
let server;
let base;
let siap = null;

const inv = (s) => assert.equal(s.diskon + s.ditanggung + s.bagian_pasien, s.total, `invarian: ${JSON.stringify(s)}`);

// =============================================================================
// 1. FUNGSI MURNI
// =============================================================================
test('calc: UMUM, KONTRAK, TANPA_KONTRAK, JKN — invarian & aturan', () => {
  const items = [
    { key: 'a', deskripsi: 'Kamar', sumber: 'KAMAR', qty_min: 2, qty_maks: 4, harga_min: 500_000, harga_maks: 700_000 },
    { key: 'b', deskripsi: 'Operasi', sumber: 'TINDAKAN', layanan_id: 9, qty_min: 1, qty_maks: 1, harga_min: 3_000_000, harga_maks: 3_000_000 },
    { key: 'c', deskripsi: 'Admin', sumber: 'ADMINISTRASI', qty_min: 1, qty_maks: 1, harga_min: 50_000, harga_maks: 50_000 },
    { key: 'd', deskripsi: 'Kosmetik', sumber: 'LAINNYA', qty_min: 1, qty_maks: 1, harga_min: 200_000, harga_maks: 400_000, tidak_dijamin: true },
  ];
  const u = C.hitungEstimasi(items, { mode: 'UMUM' });
  assert.equal(u.min.total, 1_000_000 + 3_000_000 + 50_000 + 200_000);
  assert.equal(u.maks.total, 2_800_000 + 3_000_000 + 50_000 + 400_000);
  assert.equal(u.maks.bagian_pasien, u.maks.total);
  inv(u.min);
  inv(u.maks);
  assert.ok(u.items.every((i) => i.status_jaminan === 'BAYAR_SENDIRI'));

  const k = C.hitungEstimasi(items, {
    mode: 'KONTRAK',
    kontrak: { diskon: [{ sumber: 'SEMUA', tipe: 'PERSEN', nilai: 10 }], eksklusi: [{ jenis: 'SUMBER', sumber: 'ADMINISTRASI' }], plafonKunjungan: 3_500_000, tarifHakKamar: 600_000 },
  });
  inv(k.min);
  inv(k.maks);
  // maks: kamar 4×700rb, hak 600rb → selisih 400rb pasien; dijamin kamar 2,4jt + op 3jt = 5,4jt; diskon 10% = 540rb → 4,86jt > plafon 3,5jt.
  assert.equal(k.maks.rincian.selisih_kelas, 400_000);
  assert.equal(k.maks.diskon, 540_000);
  assert.equal(k.maks.ditanggung, 3_500_000);
  assert.equal(k.maks.rincian.kelebihan_plafon, 1_360_000);
  assert.equal(k.maks.bagian_pasien, 50_000 + 400_000 + 1_360_000 + 400_000);
  const st = Object.fromEntries(k.items.map((i) => [i.key, i.status_jaminan]));
  assert.deepEqual(st, { a: 'SEBAGIAN', b: 'DITANGGUNG', c: 'TIDAK_DITANGGUNG', d: 'TIDAK_DITANGGUNG' });
  assert.ok(k.peringatan.some((p) => /plafon/.test(p)));

  const t = C.hitungEstimasi(items, { mode: 'TANPA_KONTRAK', alasan: 'Pasien tidak terdaftar sebagai peserta kontrak' });
  assert.equal(t.maks.ditanggung, 0);
  inv(t.maks);
  assert.ok(t.items.every((i) => i.status_jaminan === 'BELUM_DIPASTIKAN'));

  const j = C.hitungEstimasi(items, { mode: 'JKN', jkn: { rawatInap: true, hak: '2', naik: 'kelas_1', tarif: { kelas_1: 6_000_000, kelas_2: 5_000_000 }, pct: 75 } });
  inv(j.min);
  inv(j.maks);
  assert.equal(j.maks.rincian.selisih_naik_kelas, 1_000_000);
  assert.equal(j.maks.bagian_pasien, 400_000 + 1_000_000);
  const pbi = C.hitungEstimasi(items, { mode: 'JKN', jkn: { rawatInap: true, hak: '3', naik: 'vip', tarif: { kelas_1: 6_000_000 }, pct: 75 } });
  assert.match(pbi.error, /kelas 3/);
  const rj = C.hitungEstimasi(items, { mode: 'JKN', jkn: { rawatInap: false, hak: '1', naik: 'vip', tarif: { kelas_1: 1 } } });
  assert.match(rj.error, /rawat inap/);
  const tanpaTarif = C.hitungEstimasi(items, { mode: 'JKN', jkn: { rawatInap: true, hak: '1', naik: 'vip', tarif: null, pct: 75 } });
  assert.match(tanpaTarif.error, /tarif INA-CBG/);

  assert.equal(C.bandingkan(500, 1000, 2000).level, 'DI_BAWAH');
  assert.equal(C.bandingkan(1500, 1000, 2000).level, 'DALAM_RENTANG');
  assert.equal(C.bandingkan(1900, 1000, 2000).level, 'MENDEKATI');
  assert.equal(C.bandingkan(2100, 1000, 2000).level, 'MELEWATI');
  assert.equal(C.bandingkan(2100, 1000, 2000).selisih_maks, 100);
  assert.equal(C.sumberDariKategori('MIKRO'), 'LAB');
  assert.equal(C.sumberDariKategori('OPERASI'), 'TINDAKAN');
});

// =============================================================================
// 2. API
// =============================================================================
async function buatPeran(kode, izin) {
  const r = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJEST_${kode}_${T}`, `Uji Estimasi ${kode} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(r.insertId);
  return r.insertId;
}
async function buatPengguna(nama, peranId) {
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`ujest.${nama}.${T}`.toLowerCase(), `Uji ${nama}`, peranId]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}
async function call(siapa, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa], ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    await buatPengguna('kasir', await buatPeran('KSR', ['estimasi_biaya.lihat', 'estimasi_biaya.buat', 'estimasi_biaya.batal', 'kasir.lihat']));
    await buatPengguna('lihat', await buatPeran('LHT', ['estimasi_biaya.lihat']));
    await buatPengguna('kosong', await buatPeran('NOL', ['pasien.lihat']));

    // Kelas uji + 2 kamar (tarif 400rb & 600rb) agar rentang kamar deterministik.
    ids.kelas = (await query('INSERT INTO kelas (kode, nama, urutan) VALUES (?, ?, 99)', [`UJE${T}`, `Kelas Uji ${T}`])).insertId;
    ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'RAWAT_INAP')", [`UJEU${T}`, `Ruang Uji Est ${T}`])).insertId;
    ids.poli = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'POLI')", [`UJEP${T}`, `Poli Uji Est ${T}`])).insertId;
    for (const [i, tarif] of [[1, 400_000], [2, 600_000]].entries()) {
      ids.kamar.push((await query('INSERT INTO kamar (unit_id, kelas_id, kode, nama, tarif_harian) VALUES (?, ?, ?, ?, ?)', [ids.unit, ids.kelas, `UJEK${i}${T}`, `Kamar Uji ${i}`, tarif[1]])).insertId);
    }
    // Layanan uji: tarif umum 100rb, tarif khusus kelas uji 150rb.
    ids.lay = (await query("INSERT INTO layanan (kode, nama, kategori) VALUES (?, ?, 'TINDAKAN')", [`UJEL${T}`, `Tindakan Uji Est ${T}`])).insertId;
    ids.layanan.push(ids.lay);
    await query("INSERT INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, berlaku_mulai) VALUES (?, NULL, 100000, '2020-01-01'), (?, ?, 150000, '2020-01-01')", [ids.lay, ids.lay, ids.kelas]);
    ids.layNon = (await query("INSERT INTO layanan (kode, nama, kategori, aktif) VALUES (?, ?, 'TINDAKAN', 0)", [`UJEN${T}`, `Tindakan Nonaktif ${T}`])).insertId;
    ids.layanan.push(ids.layNon);
    // Penjamin asuransi uji + kontrak: diskon 10%, eksklusi administrasi, plafon kunjungan 1 jt.
    ids.pjUmum = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
    ids.pj = (await query("INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, 'ASURANSI')", [`UJEPJ${T}`, `Asuransi Uji Est ${T}`])).insertId;
    ids.kontrak = (await query(
      "INSERT INTO kontrak_penjamin (penjamin_id, no_kontrak, nama, berlaku_mulai, berlaku_sampai, plafon_kunjungan) VALUES (?, ?, 'Kontrak Uji Estimasi', '2020-01-01', '2099-12-31', 1000000)",
      [ids.pj, `UJEK-${T}`],
    )).insertId;
    await query("INSERT INTO kontrak_diskon (kontrak_id, sumber, tipe, nilai) VALUES (?, 'SEMUA', 'PERSEN', 10)", [ids.kontrak]);
    await query("INSERT INTO kontrak_eksklusi (kontrak_id, jenis, sumber) VALUES (?, 'SUMBER', 'ADMINISTRASI')", [ids.kontrak]);

    const pasien = async (nama, rahasia = 0) => {
      const id = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, is_rahasia) VALUES (?, ?, 'L', '1980-01-01', ?)", [`E${ids.pasien.length}${T}`, nama, rahasia])).insertId;
      ids.pasien.push(id);
      return id;
    };
    ids.p1 = await pasien(`PASIEN UJI EST ${T}`);
    ids.p2 = await pasien(`PASIEN LAIN EST ${T}`);
    ids.pRahasia = await pasien(`PASIEN RAHASIA EST ${T}`, 1);
    const kunj = async (pid, no) => {
      const id = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', NOW())", [`UJEST${no}-${T}`, pid, ids.poli, ids.pjUmum])).insertId;
      ids.kunjungan.push(id);
      return id;
    };
    ids.k1 = await kunj(ids.p1, 1);
    ids.k2 = await kunj(ids.p2, 2);

    const app = createApp();
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

const isian = (over = {}) => ({
  pasien_id: ids.p1,
  penjamin_id: ids.pjUmum,
  jenis_layanan: 'RAWAT_INAP',
  kelas_id: ids.kelas,
  los_min: 2,
  los_maks: 3,
  items: [
    { jenis: 'LAYANAN', layanan_id: ids.lay, qty_min: 1, qty_maks: 2 },
    { jenis: 'MANUAL', deskripsi: 'Obat & BMHP', sumber: 'OBAT', harga_min: 100000, harga_maks: 300000 },
    { jenis: 'MANUAL', deskripsi: 'Administrasi', sumber: 'ADMINISTRASI', harga_min: 50000, harga_maks: 50000 },
  ],
  ...over,
});

test('API hitung: tarif kelas aktual + kamar × LOS, kontrak, validasi & izin', opts, async () => {
  await persiapan();
  const u = await call('kasir', 'POST', '/estimasi-biaya/hitung', isian());
  assert.equal(u.status, 200, JSON.stringify(u.json));
  const r = u.json.data;
  assert.equal(r.mode, 'UMUM');
  // min: kamar 2×400rb + tindakan 1×150rb (tarif kelas) + obat 100rb + admin 50rb
  assert.equal(r.ringkas.total_min, 800_000 + 150_000 + 100_000 + 50_000);
  // maks: kamar 3×600rb + 2×150rb + 300rb + 50rb
  assert.equal(r.ringkas.total_maks, 1_800_000 + 300_000 + 300_000 + 50_000);
  assert.equal(r.ringkas.pasien_maks, r.ringkas.total_maks);
  assert.equal(r.items[0].jenis, 'KAMAR');
  assert.ok(r.peringatan.some((p) => /bervariasi/.test(p)));

  const k = await call('kasir', 'POST', '/estimasi-biaya/hitung', isian({ penjamin_id: ids.pj }));
  assert.equal(k.status, 200, JSON.stringify(k.json));
  const kr = k.json.data;
  assert.equal(kr.mode, 'KONTRAK');
  assert.equal(kr.kontrak.id, ids.kontrak);
  // maks dijamin (tanpa admin) 2.400.000 − diskon 10% = 2.160.000 → dibatasi plafon 1 jt.
  assert.equal(kr.ringkas.diskon_maks, 240_000);
  assert.equal(kr.ringkas.ditanggung_maks, 1_000_000);
  assert.equal(kr.ringkas.pasien_maks, 50_000 + 1_160_000);
  assert.equal(kr.items.find((i) => i.sumber === 'ADMINISTRASI').status_jaminan, 'TIDAK_DITANGGUNG');

  // Validasi 422
  const v1 = await call('kasir', 'POST', '/estimasi-biaya/hitung', isian({ los_min: 5, los_maks: 2 }));
  assert.equal(v1.status, 422);
  assert.ok(v1.json.error.details.los_maks);
  const v2 = await call('kasir', 'POST', '/estimasi-biaya/hitung', isian({ kelas_id: null }));
  assert.equal(v2.status, 422);
  assert.ok(v2.json.error.details.kelas_id);
  const v3 = await call('kasir', 'POST', '/estimasi-biaya/hitung', isian({ tanggal_rencana: '2020-01-01' }));
  assert.equal(v3.status, 422);
  const v4 = await call('kasir', 'POST', '/estimasi-biaya/hitung', isian({ items: [{ jenis: 'LAYANAN', layanan_id: ids.layNon, qty_min: 1 }] }));
  assert.equal(v4.status, 422);
  assert.match(v4.json.error.details['items.0.layanan_id'], /tidak aktif/);
  const v5 = await call('kasir', 'POST', '/estimasi-biaya/hitung', isian({ items: [{ jenis: 'MANUAL', deskripsi: 'x', sumber: 'OBAT', harga_min: 500, harga_maks: 100 }] }));
  assert.equal(v5.status, 422);
  const v6 = await call('kasir', 'POST', '/estimasi-biaya/hitung', isian({ jenis_layanan: 'TINDAKAN', los_min: null, los_maks: null, items: [{ jenis: 'LAYANAN', layanan_id: ids.lay, qty_min: 1, per_hari: true }] }));
  assert.equal(v6.status, 422);
  assert.ok(v6.json.error.details['items.0.per_hari']);
  const v7 = await call('kasir', 'POST', '/estimasi-biaya/hitung', isian({ pasien_id: ids.p2, kunjungan_id: ids.k1 }));
  assert.equal(v7.status, 422);

  // Izin 403
  assert.equal((await call('lihat', 'POST', '/estimasi-biaya/hitung', isian())).status, 403);
  assert.equal((await call('kosong', 'GET', '/estimasi-biaya')).status, 403);
  assert.equal((await call('kosong', 'GET', `/estimasi-biaya/kunjungan/${ids.k1}/pembanding`)).status, 403);
});

test('API siklus: draf → terbitkan → persetujuan → tautkan → pembanding → revisi → batal', opts, async () => {
  await persiapan();
  const c = await call('kasir', 'POST', '/estimasi-biaya', isian());
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const id = c.json.data.id;
  ids.estimasi.push(id);
  assert.match(c.json.data.no_estimasi, /^EST-\d{8}-\d{4}$/);
  assert.equal(c.json.data.status, 'DRAF');
  assert.equal(c.json.data.items.length, 4);

  // Ubah DRAF
  const u = await call('kasir', 'PUT', `/estimasi-biaya/${id}`, isian({ los_min: 1, los_maks: 1, diagnosa_kerja: 'Apendisitis akut' }));
  assert.equal(u.status, 200, JSON.stringify(u.json));
  assert.equal(u.json.data.diagnosa_kerja, 'Apendisitis akut');
  assert.equal(u.json.data.total_min, 400_000 + 150_000 + 100_000 + 50_000);
  // Pasien tidak boleh diganti
  assert.equal((await call('kasir', 'PUT', `/estimasi-biaya/${id}`, isian({ pasien_id: ids.p2 }))).status, 422);

  // Persetujuan sebelum terbit → 409
  assert.equal((await call('kasir', 'POST', `/estimasi-biaya/${id}/persetujuan`, { nama: 'Budi', hubungan: 'ANAK' })).status, 409);
  const tb = await call('kasir', 'POST', `/estimasi-biaya/${id}/terbitkan`, { berlaku_hari: 7 });
  assert.equal(tb.status, 200, JSON.stringify(tb.json));
  assert.equal(tb.json.data.status, 'DITERBITKAN');
  assert.ok(tb.json.data.berlaku_sampai);
  assert.equal((await call('kasir', 'POST', `/estimasi-biaya/${id}/terbitkan`, {})).status, 409);
  assert.equal((await call('kasir', 'PUT', `/estimasi-biaya/${id}`, isian())).status, 409);
  assert.equal((await call('kasir', 'POST', `/estimasi-biaya/${id}/terbitkan`, { berlaku_hari: 0 })).status, 422);

  const p = await call('kasir', 'POST', `/estimasi-biaya/${id}/persetujuan`, { nama: 'Budi Santoso', hubungan: 'ANAK' });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.data.status, 'DISETUJUI');
  assert.equal(p.json.data.persetujuan_nama, 'Budi Santoso');
  assert.equal((await call('kasir', 'POST', `/estimasi-biaya/${id}/persetujuan`, { nama: 'Budi Santoso', hubungan: 'ANAK' })).status, 409);
  assert.equal((await call('kasir', 'POST', `/estimasi-biaya/${id}/persetujuan`, { nama: '', hubungan: 'X' })).status, 422);

  // Tautkan: kunjungan pasien lain ditolak; milik sendiri diterima.
  assert.equal((await call('kasir', 'POST', `/estimasi-biaya/${id}/tautkan`, { kunjungan_id: ids.k2 })).status, 422);
  const t = await call('kasir', 'POST', `/estimasi-biaya/${id}/tautkan`, { kunjungan_id: ids.k1 });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  assert.equal(t.json.data.kunjungan_id, ids.k1);

  // Pembanding kasir: rentang 700rb–1,25jt; tagihan berjalan 1,4 jt → MELEWATI.
  ids.tagihan = (await query("INSERT INTO tagihan (no_tagihan, kunjungan_id, penjamin_id) VALUES (?, ?, ?)", [`UJEINV${T}`, ids.k1, ids.pjUmum])).insertId;
  await query("INSERT INTO tagihan_item (tagihan_id, sumber, deskripsi, qty, harga, waktu) VALUES (?, 'TINDAKAN', 'Tindakan', 1, 1100000, NOW()), (?, 'OBAT', 'Obat', 1, 300000, NOW())", [ids.tagihan, ids.tagihan]);
  await query('UPDATE tagihan SET total = 1400000 WHERE id = ?', [ids.tagihan]);
  const pb = await call('kasir', 'GET', `/estimasi-biaya/kunjungan/${ids.k1}/pembanding`);
  assert.equal(pb.status, 200, JSON.stringify(pb.json));
  assert.equal(pb.json.data.estimasi.id, id);
  assert.equal(pb.json.data.estimasi.total_maks, 1_250_000);
  assert.equal(pb.json.data.tagihan.total, 1_400_000);
  assert.equal(pb.json.data.perbandingan.level, 'MELEWATI');
  assert.equal(pb.json.data.perbandingan.selisih_maks, 150_000);
  assert.ok(pb.json.data.per_sumber.some((s) => s.sumber === 'OBAT' && s.berjalan === 300_000 && s.estimasi_maks === 300_000));
  const pk2 = await call('kasir', 'GET', `/estimasi-biaya/kunjungan/${ids.k2}/pembanding`);
  assert.equal(pk2.status, 200);
  assert.equal(pk2.json.data.estimasi, null);

  // Daftar & detail
  const l = await call('lihat', 'GET', `/estimasi-biaya?pasien_id=${ids.p1}`);
  assert.equal(l.status, 200);
  assert.ok(l.json.data.some((r) => r.id === id));
  const d = await call('lihat', 'GET', `/estimasi-biaya/${id}?cetak=1`);
  assert.equal(d.status, 200);
  assert.equal(d.json.data.items.length, 4);
  assert.equal((await call('lihat', 'GET', '/estimasi-biaya/999999999')).status, 404);

  // Revisi → DRAF baru
  const rv = await call('kasir', 'POST', `/estimasi-biaya/${id}/revisi`);
  assert.equal(rv.status, 201, JSON.stringify(rv.json));
  ids.estimasi.push(rv.json.data.id);
  assert.equal(rv.json.data.status, 'DRAF');
  assert.equal(rv.json.data.revisi_dari_id, id);

  // Batal (izin batal), ganda 409, alasan pendek 422, tanpa izin 403
  assert.equal((await call('lihat', 'POST', `/estimasi-biaya/${id}/batal`, { alasan: 'Batal uji estimasi' })).status, 403);
  assert.equal((await call('kasir', 'POST', `/estimasi-biaya/${id}/batal`, { alasan: 'x' })).status, 422);
  const b = await call('kasir', 'POST', `/estimasi-biaya/${id}/batal`, { alasan: 'Pasien memilih RS lain' });
  assert.equal(b.status, 200);
  assert.equal(b.json.data.status, 'BATAL');
  assert.equal((await call('kasir', 'POST', `/estimasi-biaya/${id}/batal`, { alasan: 'Pasien memilih RS lain' })).status, 409);
  assert.equal((await call('kasir', 'POST', `/estimasi-biaya/${id}/tautkan`, { kunjungan_id: ids.k1 })).status, 409);
});

test('API pasien rahasia: detail 403 tanpa akses.rahasia, daftar disamarkan', opts, async () => {
  await persiapan();
  const [eid] = await Promise.all([
    query("INSERT INTO estimasi_biaya (no_estimasi, pasien_id, penjamin_id, jenis_layanan, input, hasil) VALUES (?, ?, ?, 'TINDAKAN', '{}', '{}')", [`UJEST-R-${T}`, ids.pRahasia, ids.pjUmum]).then((r) => r.insertId),
  ]);
  ids.estimasi.push(eid);
  const d = await call('lihat', 'GET', `/estimasi-biaya/${eid}`);
  assert.equal(d.status, 403);
  assert.equal(d.json.error.code, 'RAHASIA');
  const l = await call('lihat', 'GET', `/estimasi-biaya?pasien_id=${ids.pRahasia}`);
  assert.equal(l.status, 200);
  assert.equal(l.json.data[0].pasien_nama, 'PASIEN RAHASIA');
  // Pencarian nama pasien rahasia tidak membocorkan keberadaannya.
  const cari = await call('lihat', 'GET', `/estimasi-biaya?q=${encodeURIComponent(`PASIEN RAHASIA EST ${T}`)}`);
  assert.equal(cari.json.data.length, 0);
  // Membuat estimasi untuk pasien rahasia juga ditolak.
  assert.equal((await call('kasir', 'POST', '/estimasi-biaya/hitung', isian({ pasien_id: ids.pRahasia }))).status, 403);
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch {
      /* data uji yang masih dirujuk dibiarkan */
    }
  };
  if (server) await new Promise((r) => server.close(r));
  if (dbOk && siap) {
    const est = (await query('SELECT id FROM estimasi_biaya WHERE pasien_id IN (?)', [ids.pasien.length ? ids.pasien : [0]])).map((r) => r.id);
    if (est.length) {
      await hapus('UPDATE estimasi_biaya SET revisi_dari_id = NULL WHERE id IN (?)', [est]);
      await hapus('DELETE FROM estimasi_biaya WHERE id IN (?)', [est]);
    }
    if (ids.tagihan) {
      await hapus('DELETE FROM tagihan_item WHERE tagihan_id = ?', [ids.tagihan]);
      await hapus('DELETE FROM tagihan WHERE id = ?', [ids.tagihan]);
    }
    if (ids.pasien.length) await hapus('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ids.pasien]);
    if (ids.kunjungan.length) await hapus('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
    if (ids.pasien.length) await hapus('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
    if (ids.kontrak) {
      await hapus('DELETE FROM kontrak_diskon WHERE kontrak_id = ?', [ids.kontrak]);
      await hapus('DELETE FROM kontrak_eksklusi WHERE kontrak_id = ?', [ids.kontrak]);
      await hapus('DELETE FROM kontrak_penjamin WHERE id = ?', [ids.kontrak]);
    }
    if (ids.pj) await hapus('DELETE FROM penjamin WHERE id = ?', [ids.pj]);
    if (ids.layanan.length) await hapus('DELETE FROM layanan WHERE id IN (?)', [ids.layanan]);
    if (ids.kamar.length) await hapus('DELETE FROM kamar WHERE id IN (?)', [ids.kamar]);
    if (ids.kelas) await hapus('DELETE FROM kelas WHERE id = ?', [ids.kelas]);
    for (const u of [ids.unit, ids.poli]) if (u) await hapus('DELETE FROM unit WHERE id = ?', [u]);
    if (ids.pengguna.length) {
      await hapus('DELETE FROM akses_rm_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM audit_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  }
  await pool.end();
});
