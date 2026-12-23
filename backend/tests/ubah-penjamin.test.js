/**
 * Uji UBAH PENJAMIN / SEP SETELAH PENDAFTARAN (PATCH /kunjungan/:id + kunjungan.penjamin.js).
 *
 *   DB_PORT=3307 DB_NAME=fitur_baru node --test tests/ubah-penjamin.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIUPJ".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

let server;
let base;
let cookie;
const T = Date.now().toString().slice(-6);
const ids = { pasien: [], kunjungan: [] };
let siap = null;
let n = 0;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.umum = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.bpjs = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.asuransi = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'ASURANSI' AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'Poli Uji UPJ', 'POLI', 'U')", [`UJIUPJ${T}`])).insertId;
  ids.depo = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Depo Uji UPJ', 'FARMASI')", [`UJIUPJD${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'UJI UPJ DOKTER', 'DOKTER')", [`UJIUPJ${T}`])).insertId;
  ids.barang = (await query("INSERT INTO barang (kode, nama, jenis, satuan, harga_beli, harga_jual) VALUES (?, 'UJI UPJ OBAT', 'OBAT', 'TAB', 1000, 1500)", [`UJIUPJ${T}`])).insertId;
  // Harga khusus barang ini untuk penjamin ASURANSI (aturan per barang → tidak memengaruhi uji lain).
  await query("INSERT INTO harga_penjamin (penjamin_jenis, barang_id, harga_tetap) VALUES ('ASURANSI', ?, 2000)", [ids.barang]);
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

/** Kunjungan + tagihan terbuka berisi 1 item obat dari resep (qty 10 × Rp1.500). */
async function kunjunganDenganObat({ status = 'DILAYANI' } = {}) {
  n += 1;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, no_bpjs) VALUES (?, ?, 'L', '1990-02-02', ?)", [`U${T}${n}`, `UJIUPJ PASIEN ${n}`, `000${T}${String(n).padStart(4, '0')}`])).insertId;
  ids.pasien.push(pasienId);
  const kid = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status) VALUES (?, ?, 'RJ', ?, ?, ?, ?)",
    [`UJIUPJ-${T}-${n}`, pasienId, ids.unit, ids.dokter, ids.umum, status],
  )).insertId;
  ids.kunjungan.push(kid);
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const resepItem = await transaction(async (conn) => {
    const r = await query(
      "INSERT INTO resep (no_resep, kunjungan_id, pasien_id, depo_id, jenis, waktu_resep) VALUES (?, ?, ?, ?, 'RAWAT_JALAN', NOW())",
      [`UJIUPJ/${T}/${n}`, kid, pasienId, ids.depo],
      conn,
    );
    const ri = await query("INSERT INTO resep_item (resep_id, barang_id, qty, signa, harga) VALUES (?, ?, 10, '3x1', 1500)", [r.insertId, ids.barang], conn);
    await addItem(conn, { kunjunganId: kid, sumber: 'OBAT', refTipe: 'resep_item', refId: ri.insertId, deskripsi: 'UJI UPJ OBAT', qty: 10, harga: 1500 });
    return ri.insertId;
  });
  return { kid, pasienId, resepItem };
}

after(async () => {
  if (dbOk && ids.unit) {
    await query('DELETE FROM harga_penjamin WHERE barang_id = ?', [ids.barang]).catch(() => {});
    await query('UPDATE barang SET aktif = 0 WHERE id = ?', [ids.barang]).catch(() => {});
    await query('UPDATE unit SET aktif = 0 WHERE id IN (?, ?)', [ids.unit, ids.depo]).catch(() => {});
    await query('UPDATE nakes SET aktif = 0 WHERE id = ?', [ids.dokter]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Ubah penjamin wajib alasan; tagihan terbuka dihitung ulang (harga obat per penjamin) + riwayat', opts, async () => {
  await ready();
  const { kid, resepItem } = await kunjunganDenganObat();
  const r0 = await call('PATCH', `/kunjungan/${kid}`, { penjamin_id: ids.asuransi });
  assert.equal(r0.status, 422);
  assert.ok(r0.json.error.details.alasan, 'pesan field alasan');

  const r1 = await call('PATCH', `/kunjungan/${kid}`, { penjamin_id: ids.asuransi, no_kartu: 'POL-123', alasan: 'Pasien menunjukkan kartu asuransi' });
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  assert.equal(r1.json.data.penjamin_id, ids.asuransi);
  assert.equal(r1.json.data.perubahan_jaminan.harga_ulang.total_baru, 20000);
  const t = await queryOne('SELECT * FROM tagihan WHERE kunjungan_id = ?', [kid]);
  assert.equal(t.penjamin_id, ids.asuransi);
  assert.equal(Number(t.total), 20000, '10 × Rp2.000 (harga ASURANSI)');
  assert.equal(Number((await queryOne('SELECT harga FROM resep_item WHERE id = ?', [resepItem])).harga), 2000, 'snapshot resep ikut disesuaikan');

  const rw = await call('GET', `/kunjungan/${kid}/riwayat-penjamin`);
  assert.equal(rw.status, 200);
  assert.equal(rw.json.data.length, 1);
  assert.equal(rw.json.data[0].alasan, 'Pasien menunjukkan kartu asuransi');
  assert.equal(rw.json.data[0].sebelum.penjamin_id, ids.umum);
  await assert.rejects(() => query('DELETE FROM kunjungan_penjamin_riwayat WHERE kunjungan_id = ?', [kid]), /append-only/);

  // Kirim nilai sama tanpa alasan → bukan perubahan jaminan, tidak ditolak.
  const r2 = await call('PATCH', `/kunjungan/${kid}`, { penjamin_id: ids.asuransi, keluhan_utama: 'Batuk' });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
});

test('BPJS: No. kartu wajib & valid, SEP tidak boleh dipakai dua kunjungan, non-BPJS wajib tanpa SEP', opts, async () => {
  await ready();
  const a = await kunjunganDenganObat();
  const b = await kunjunganDenganObat();
  const alasan = 'Pasien beralih ke JKN';
  const bad = await call('PATCH', `/kunjungan/${a.kid}`, { penjamin_id: ids.bpjs, no_kartu: '123', alasan });
  assert.equal(bad.status, 422);
  assert.ok(bad.json.error.details.no_kartu);

  const sep = `0301R001${T}V0000${n}`.slice(0, 19);
  const ok1 = await call('PATCH', `/kunjungan/${a.kid}`, { penjamin_id: ids.bpjs, no_sep: sep, alasan }); // No. kartu diambil dari No. BPJS pasien
  assert.equal(ok1.status, 200, JSON.stringify(ok1.json));
  assert.equal(ok1.json.data.no_sep, sep);
  assert.match(String(ok1.json.data.no_kartu), /^\d{13}$/);
  assert.equal(Number((await queryOne('SELECT total FROM tagihan WHERE kunjungan_id = ?', [a.kid])).total), 15000, 'tanpa aturan BPJS → harga jual standar');

  const dup = await call('PATCH', `/kunjungan/${b.kid}`, { penjamin_id: ids.bpjs, no_sep: sep, alasan });
  assert.equal(dup.status, 409, 'SEP sudah dipakai kunjungan lain');

  const umumDenganSep = await call('PATCH', `/kunjungan/${a.kid}`, { penjamin_id: ids.umum, alasan: 'Kembali ke umum' });
  assert.equal(umumDenganSep.status, 422);
  assert.ok(umumDenganSep.json.error.details.no_sep);
  const umum = await call('PATCH', `/kunjungan/${a.kid}`, { penjamin_id: ids.umum, no_sep: null, alasan: 'Kembali ke umum, SEP dihapus di BPJS' });
  assert.equal(umum.status, 200, JSON.stringify(umum.json));
  assert.equal(umum.json.data.no_sep, null);
});

test('Tagihan FINAL/LUNAS → ditolak sampai dibuka kembali; kunjungan SELESAI hanya data jaminan', opts, async () => {
  await ready();
  const { kid } = await kunjunganDenganObat({ status: 'SELESAI' });
  const t = await queryOne('SELECT id FROM tagihan WHERE kunjungan_id = ?', [kid]);
  const fin = await call('POST', `/billing/tagihan/${t.id}/final`);
  assert.equal(fin.status, 200, JSON.stringify(fin.json));

  const r1 = await call('PATCH', `/kunjungan/${kid}`, { penjamin_id: ids.asuransi, alasan: 'Penjamin salah pilih' });
  assert.equal(r1.status, 409);
  assert.equal(r1.json.error.code, 'TAGIHAN_FINAL');
  assert.equal((await queryOne('SELECT penjamin_id FROM kunjungan WHERE id = ?', [kid])).penjamin_id, ids.umum, 'tidak berubah (rollback)');

  const buka = await call('POST', `/billing/tagihan/${t.id}/buka`, { alasan: 'Koreksi penjamin pasien' });
  assert.equal(buka.status, 200, JSON.stringify(buka.json));
  const r2 = await call('PATCH', `/kunjungan/${kid}`, { penjamin_id: ids.asuransi, alasan: 'Penjamin salah pilih' });
  assert.equal(r2.status, 200, JSON.stringify(r2.json));
  assert.equal(Number((await queryOne('SELECT total FROM tagihan WHERE id = ?', [t.id])).total), 20000);

  // Kunjungan SELESAI: data pelayanan tetap terkunci.
  const r3 = await call('PATCH', `/kunjungan/${kid}`, { keluhan_utama: 'diubah' });
  assert.equal(r3.status, 409);
});
