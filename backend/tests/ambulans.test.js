/**
 * Uji modul AMBULANS / transportasi pasien.
 *
 *  1. Fungsi murni: tarif flat/per km, jarak tagih dari odometer, kecocokan jenis armada.
 *  2. E2E di dalam proses (createApp().listen(0) + cookie JWT admin) terhadap DATABASE UJI:
 *     order rujukan tertaut kunjungan → tugaskan (aturan armada jenazah, wajib sopir, kru bentrok)
 *     → berangkat (odometer) → tiba → selesai → item tagihan otomatis → laporan → batal order lain.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji_int node --test tests/ambulans.test.js
 *
 * Bagian E2E dilewati bila DB tidak terjangkau, tabel ambulans belum dimigrasi, atau DB_PORT=3306.
 * Data uji berawalan "UJIAMB" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const svc = await import('../src/modules/ambulans/ambulans.service.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate } = await import('../src/utils/date.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM ambulans_order LIMIT 1');
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 277 tidak tersedia' };

// =============================================================================
// FUNGSI MURNI
// =============================================================================
test('Tarif PER_KM: dasar + per km di atas km termasuk (km pecahan dibulatkan ke atas)', () => {
  const a = { metode: 'PER_KM', tarif_dasar: 100000, tarif_per_km: 5000, km_termasuk: 10 };
  assert.equal(svc.hitungTarifAmbulans(a, 8), 100000);
  assert.equal(svc.hitungTarifAmbulans(a, 10), 100000);
  assert.equal(svc.hitungTarifAmbulans(a, 10.2), 105000);
  assert.equal(svc.hitungTarifAmbulans(a, 25), 175000);
  assert.equal(svc.hitungTarifAmbulans({ ...a, km_termasuk: 0 }, 0), 100000);
});

test('Tarif FLAT: tarif layanan bila ada, selain itu tarif dasar; tanpa aturan = 0', () => {
  assert.equal(svc.hitungTarifAmbulans({ metode: 'FLAT', tarif_dasar: 250000, layanan_id: 7 }, 99, 300000), 300000);
  assert.equal(svc.hitungTarifAmbulans({ metode: 'FLAT', tarif_dasar: 250000, layanan_id: null }, 99, 300000), 250000);
  assert.equal(svc.hitungTarifAmbulans({ metode: 'FLAT', tarif_dasar: 250000 }, 5), 250000);
  assert.equal(svc.hitungTarifAmbulans(null, 5), 0);
  assert.throws(() => svc.hitungTarifAmbulans({ metode: 'ANEH' }, 1), /tidak dikenal/);
});

test('Jarak tagih dari odometer, fallback perkiraan jarak', () => {
  assert.equal(svc.kmTagih({ km_awal: 1000, km_akhir: 1025, jarak_km: 12 }), 25);
  assert.equal(svc.kmTagih({ km_awal: null, km_akhir: null, jarak_km: '12.5' }), 12.5);
  assert.equal(svc.kmTagih({}), 0);
  assert.throws(() => svc.kmTagih({ km_awal: 100, km_akhir: 90 }), /lebih kecil/);
});

test('Mobil jenazah hanya untuk order jenazah (dan sebaliknya)', () => {
  assert.doesNotThrow(() => svc.assertArmadaCocok('JENAZAH', 'JENAZAH'));
  assert.doesNotThrow(() => svc.assertArmadaCocok('RUJUKAN', 'GAWAT_DARURAT'));
  assert.doesNotThrow(() => svc.assertArmadaCocok('ANTAR_PULANG', 'TRANSPORT'));
  assert.throws(() => svc.assertArmadaCocok('JENAZAH', 'TRANSPORT'), /mobil jenazah/);
  assert.throws(() => svc.assertArmadaCocok('RUJUKAN', 'JENAZAH'), /tidak boleh/);
});

// =============================================================================
// E2E
// =============================================================================
const RUN = `UJIAMB${Date.now().toString(36).slice(-5).toUpperCase()}`;
const ids = { order: [] };
let server;
let base;
let cookie;
let ready = null;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'IGD Uji Ambulans', 'IGD')", [RUN])).insertId;
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI AMBULANS', 'P', '1970-01-01')", [`A${Date.now().toString().slice(-9)}`])).insertId;
  ids.kunjungan = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status) VALUES (?, ?, 'IGD', ?, ?, 'DILAYANI')", [`${RUN}-REG`, ids.pasien, ids.unit, ids.penjamin])).insertId;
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
    if (dbOk && ids.unit) {
      if (ids.kunjungan) {
        await query('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id = ?', [ids.kunjungan]);
        await query('DELETE FROM tagihan WHERE kunjungan_id = ?', [ids.kunjungan]);
      }
      if (ids.order.length) {
        await query('DELETE FROM ambulans_order_kru WHERE order_id IN (?)', [ids.order]);
        await query('DELETE FROM ambulans_order WHERE id IN (?)', [ids.order]);
      }
      for (const [t, k] of [['ambulans_armada', 'armada'], ['ambulans_kru', 'kru'], ['ambulans_tarif', 'tarif']]) {
        const list = ids[k] ?? [];
        if (list.length) await query(`DELETE FROM ${t} WHERE id IN (?)`, [list]);
      }
      if (ids.kunjungan) await query('DELETE FROM kunjungan WHERE id = ?', [ids.kunjungan]);
      if (ids.pasien) {
        await query('DELETE FROM akses_rm_log WHERE pasien_id = ?', [ids.pasien]).catch(() => {});
        await query('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
      }
      await query('DELETE FROM unit WHERE id = ?', [ids.unit]);
    }
  } finally {
    server?.close();
    await pool.end();
  }
});

test('E2E Ambulans: order rujukan → tugaskan → perjalanan → selesai → tagihan otomatis', opts, async () => {
  await siap();
  const tarif = await ok('POST', '/ambulans/tarif', { kode: `${RUN}-T`, nama: 'Ambulans rujukan per km', metode: 'PER_KM', tarif_dasar: 100000, tarif_per_km: 5000, km_termasuk: 10 });
  ids.tarif = [tarif.id];
  const amb = await ok('POST', '/ambulans/armada', { kode: `${RUN}-1`, no_polisi: `B ${Date.now().toString().slice(-4)} UJI`, nama: 'Ambulans GD Uji', jenis: 'GAWAT_DARURAT', km_terakhir: 1000 });
  const jen = await ok('POST', '/ambulans/armada', { kode: `${RUN}-2`, no_polisi: `B ${Date.now().toString().slice(-4)} JNZ`, nama: 'Mobil Jenazah Uji', jenis: 'JENAZAH' });
  ids.armada = [amb.id, jen.id];
  const sopir = await ok('POST', '/ambulans/kru', { nama: 'Sopir Uji', peran: 'SOPIR', no_hp: '081200000001', sim_berlaku: '2030-12-31' });
  const perawat = await ok('POST', '/ambulans/kru', { nama: 'Perawat Uji', peran: 'PERAWAT' });
  const sopirMati = await ok('POST', '/ambulans/kru', { nama: 'Sopir SIM Mati', peran: 'SOPIR', sim_berlaku: '2020-01-01' });
  ids.kru = [sopir.id, perawat.id, sopirMati.id];

  // Order tertaut kunjungan (pasien otomatis dari kunjungan)
  const o = await ok('POST', '/ambulans/order', {
    jenis: 'RUJUKAN', prioritas: 'GAWAT_DARURAT', kunjungan_id: ids.kunjungan, alamat_jemput: 'IGD RS', alamat_tujuan: 'RSUP Rujukan', tujuan_faskes: 'RSUP Rujukan', jarak_km: 20, tarif_id: tarif.id, no_hp: '081299998888',
  });
  ids.order.push(o.id);
  assert.equal(o.pasien_id, ids.pasien);
  assert.equal(o.status, 'MENUNGGU');
  // Standar data: telepon disimpan E.164 (tampilan lokal di layar memakai formatTelepon).
  assert.equal(o.no_hp, '+6281299998888', 'petugas dispatch melihat nomor kontak lengkap');

  // Aturan penugasan
  let r = await api('POST', `/ambulans/order/${o.id}/tugaskan`, { armada_id: jen.id, kru_ids: [sopir.id] });
  assert.equal(r.status, 409, 'mobil jenazah tidak untuk pasien');
  r = await api('POST', `/ambulans/order/${o.id}/tugaskan`, { armada_id: amb.id, kru_ids: [perawat.id] });
  assert.equal(r.status, 400, 'wajib ada sopir');
  r = await api('POST', `/ambulans/order/${o.id}/tugaskan`, { armada_id: amb.id, kru_ids: [sopirMati.id] });
  assert.equal(r.status, 409, 'SIM kedaluwarsa ditolak');
  const t = await ok('POST', `/ambulans/order/${o.id}/tugaskan`, { armada_id: amb.id, kru_ids: [sopir.id, perawat.id] });
  assert.equal(t.status, 'DITUGASKAN');
  assert.equal(t.kru.length, 2);
  assert.equal((await queryOne('SELECT status FROM ambulans_armada WHERE id = ?', [amb.id])).status, 'BERTUGAS');

  // Order kedua: armada & kru bentrok
  const o2 = await ok('POST', '/ambulans/order', { jenis: 'JEMPUT', nama_penumpang: 'Tn. Uji', alamat_jemput: 'Jl. Uji 2', alamat_tujuan: 'IGD RS' });
  ids.order.push(o2.id);
  assert.equal((await api('POST', `/ambulans/order/${o2.id}/tugaskan`, { armada_id: amb.id, kru_ids: [sopir.id] })).status, 409, 'armada sedang bertugas');

  // Perjalanan
  assert.equal((await api('POST', `/ambulans/order/${o.id}/berangkat`, { km_awal: 999 })).status, 400, 'odometer mundur ditolak');
  await ok('POST', `/ambulans/order/${o.id}/berangkat`, { km_awal: 1000 });
  assert.equal((await api('POST', `/ambulans/order/${o.id}/batal`, { alasan: 'tidak jadi' })).status, 409, 'tidak bisa batal setelah berangkat');
  await ok('POST', `/ambulans/order/${o.id}/tiba`, {});
  assert.equal((await api('POST', `/ambulans/order/${o.id}/selesai`, { km_akhir: 990 })).status, 400);
  const s = await ok('POST', `/ambulans/order/${o.id}/selesai`, { km_akhir: 1025, bbm_liter: 4.5, bbm_biaya: 45000 });
  assert.equal(s.status, 'SELESAI');
  assert.equal(Number(s.km_tagih), 25);
  assert.equal(Number(s.total_tarif), 175000);
  assert.equal(s.ditagihkan, 1);
  const item = await queryOne(
    "SELECT ti.harga, ti.sumber FROM tagihan_item ti JOIN tagihan tg ON tg.id = ti.tagihan_id WHERE tg.kunjungan_id = ? AND ti.ref_tipe = 'ambulans_order' AND ti.ref_id = ?",
    [ids.kunjungan, o.id],
  );
  assert.equal(Number(item.harga), 175000);
  assert.equal(item.sumber, 'LAINNYA');
  const arm = await queryOne('SELECT status, km_terakhir FROM ambulans_armada WHERE id = ?', [amb.id]);
  assert.deepEqual([arm.status, Number(arm.km_terakhir)], ['SIAP', 1025]);

  // Kru kini bebas → order kedua bisa ditugaskan, lalu dibatalkan (armada kembali SIAP)
  await ok('POST', `/ambulans/order/${o2.id}/tugaskan`, { armada_id: amb.id, kru_ids: [sopir.id] });
  const b = await ok('POST', `/ambulans/order/${o2.id}/batal`, { alasan: 'Keluarga membawa kendaraan sendiri' });
  assert.equal(b.status, 'BATAL');
  assert.equal((await queryOne('SELECT status FROM ambulans_armada WHERE id = ?', [amb.id])).status, 'SIAP');

  // Laporan & daftar
  const lap = await ok('GET', `/ambulans/laporan?dari=${formatDate()}&sampai=${formatDate()}`);
  const baris = lap.per_armada.find((x) => x.id === amb.id);
  assert.equal(baris.perjalanan, 1);
  assert.equal(baris.km_tempuh, 25);
  assert.equal(baris.pendapatan, 175000);
  assert.ok(lap.per_jenis.some((x) => x.jenis === 'RUJUKAN' && x.selesai >= 1));
  const daftar = await ok('GET', `/ambulans/order?q=${RUN}`);
  assert.ok(Array.isArray(daftar));
  const kj = await ok('GET', `/ambulans/kunjungan-pasien/${ids.pasien}`);
  assert.ok(kj.some((k) => k.id === ids.kunjungan));
});

test('E2E Ambulans: order jenazah tanpa pasien terdaftar & validasi input', opts, async () => {
  await siap();
  assert.equal((await api('POST', '/ambulans/order', { jenis: 'JEMPUT', alamat_jemput: 'A', alamat_tujuan: 'B' })).status, 400, 'pasien / nama penumpang wajib');
  const o = await ok('POST', '/ambulans/order', { jenis: 'JENAZAH', nama_penumpang: 'Alm. Uji', alamat_jemput: 'Kamar jenazah RS', alamat_tujuan: 'Rumah duka' });
  ids.order.push(o.id);
  const jen = ids.armada[1];
  const sopir = ids.kru[0];
  const t = await ok('POST', `/ambulans/order/${o.id}/tugaskan`, { armada_id: jen, kru_ids: [sopir] });
  assert.equal(t.armada_jenis, 'JENAZAH');
  await ok('POST', `/ambulans/order/${o.id}/berangkat`, { km_awal: 0 });
  await ok('POST', `/ambulans/order/${o.id}/tiba`, {});
  const s = await ok('POST', `/ambulans/order/${o.id}/selesai`, { km_akhir: 12 });
  assert.equal(Number(s.total_tarif), 0, 'tanpa aturan tarif');
  assert.equal(s.ditagihkan, 0);
});
