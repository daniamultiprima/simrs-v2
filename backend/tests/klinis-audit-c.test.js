/**
 * Uji regresi audit klinis (bank darah, ambulans, PPI, mutu):
 *  1. Kantong DICADANGKAN yang kedaluwarsa → status permintaan dihitung ulang (SIAP → DIPROSES).
 *  2. Kantong darah tidak boleh diserahkan untuk kunjungan yang sudah BATAL.
 *  3. Dua penugasan ambulans bersamaan untuk kru yang sama → hanya satu yang berhasil.
 *  4. PPI: kejadian/audit bertanggal masa depan & pasangan pasien–kunjungan tidak cocok ditolak.
 *  5. Mutu: risiko residual wajib berpasangan; IKP dengan kunjungan → pasien diambil dari kunjungan.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji node --test tests/klinis-audit-c.test.js
 *
 * Dilewati otomatis bila DB uji tidak terjangkau. Data uji berawalan "UJIKC" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';

let dbOk = false;
let pool;
let query;
let queryOne;
let env;
try {
  ({ pool, query, queryOne } = await import('../src/db/pool.js'));
  ({ env } = await import('../src/config/env.js'));
  await query('SELECT 1 FROM darah_kantong LIMIT 1');
  await query('SELECT 1 FROM ambulans_order LIMIT 1');
  dbOk = Number(env.DB_PORT) !== 3306; // jangan pernah menguji di database kerja
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

const RUN = `UJIKC${Date.now().toString(36).slice(-5).toUpperCase()}`;
const ids = { permintaan: [], order: [], armada: [], kru: [], kejadian: [], audit: [], risiko: [], ikp: [] };
let server;
let base;
let cookie;
let admin;
let ready = null;

const tgl = (hari) => {
  const d = new Date(Date.now() + hari * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

async function setup() {
  const { createApp } = await import('../src/app.js');
  admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Ruang Uji Audit C', 'RAWAT_INAP')", [RUN])).insertId;
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  ids.pasienA = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI KC A', 'L', '1980-01-01')", [`KA${Date.now().toString().slice(-9)}`])).insertId;
  ids.pasienB = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI KC B', 'P', '1985-01-01')", [`KB${Date.now().toString().slice(-9)}`])).insertId;
  ids.kunjungan = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RI', ?, ?, 'DILAYANI', NOW())",
    [`${RUN}-REG`, ids.pasienA, ids.unit, pj.id],
  )).insertId;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (ready ??= setup());

async function api(method, path, body) {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
}

after(async () => {
  try {
    if (dbOk && ids.unit) {
      const del = (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
      if (ids.permintaan.length) {
        await del('DELETE FROM darah_transfusi WHERE permintaan_id IN (?)', [ids.permintaan]);
        await del('DELETE FROM darah_crossmatch WHERE permintaan_id IN (?)', [ids.permintaan]);
      }
      await del('DELETE FROM darah_kantong WHERE no_kantong LIKE ?', [`${RUN}%`]);
      if (ids.permintaan.length) await del('DELETE FROM darah_permintaan WHERE id IN (?)', [ids.permintaan]);
      if (ids.order.length) {
        await del('DELETE FROM ambulans_order_kru WHERE order_id IN (?)', [ids.order]);
        await del('DELETE FROM ambulans_order WHERE id IN (?)', [ids.order]);
      }
      if (ids.armada.length) await del('DELETE FROM ambulans_armada WHERE id IN (?)', [ids.armada]);
      if (ids.kru.length) await del('DELETE FROM ambulans_kru WHERE id IN (?)', [ids.kru]);
      if (ids.kejadian.length) await del('DELETE FROM ppi_kejadian WHERE id IN (?)', [ids.kejadian]);
      if (ids.audit.length) await del('DELETE FROM ppi_audit WHERE id IN (?)', [ids.audit]);
      if (ids.risiko.length) await del('DELETE FROM risiko_register WHERE id IN (?)', [ids.risiko]);
      if (ids.ikp.length) await del('DELETE FROM ikp WHERE id IN (?)', [ids.ikp]);
      await del('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id = ?', [ids.kunjungan]);
      await del('DELETE FROM tagihan WHERE kunjungan_id = ?', [ids.kunjungan]);
      await del('DELETE FROM tindakan WHERE kunjungan_id = ?', [ids.kunjungan]);
      await del('DELETE FROM kunjungan WHERE id = ?', [ids.kunjungan]);
      for (const pid of [ids.pasienA, ids.pasienB]) {
        await del('DELETE FROM akses_rm_log WHERE pasien_id = ?', [pid]);
        await del('DELETE FROM pasien WHERE id = ?', [pid]);
      }
      await del('DELETE FROM unit WHERE id = ?', [ids.unit]);
    }
  } finally {
    server?.close();
    await pool?.end();
  }
});

test('Bank darah: cadangan kedaluwarsa → status permintaan dihitung ulang; serah ditolak untuk kunjungan BATAL', opts, async () => {
  await siap();
  const svc = await import('../src/modules/bank-darah/darah.service.js');
  const user = { id: admin.id, nakesId: null };
  const prc = await queryOne("SELECT id FROM darah_komponen WHERE kode = 'PRC'");
  const { id: pid } = await svc.buatPermintaan({ kunjungan_id: ids.kunjungan, komponen_id: prc.id, jumlah_kantong: 1, urgensi: 'BIASA', indikasi: 'Uji audit' }, user);
  ids.permintaan.push(pid);
  await svc.periksaGolongan(pid, { golongan: 'O', rhesus: '+' }, user);
  const [k1, k2] = await svc.terimaKantong(
    {
      sumber: 'UTD Uji',
      kantong: [
        { no_kantong: `${RUN}1`, komponen_id: prc.id, golongan: 'O', rhesus: '+', tgl_kedaluwarsa: tgl(1), lolos_imltd: true },
        { no_kantong: `${RUN}2`, komponen_id: prc.id, golongan: 'O', rhesus: '+', tgl_kedaluwarsa: tgl(5), lolos_imltd: true },
      ],
    },
    user,
  );
  const neg = { metode: 'GEL', mayor: 'NEGATIF', minor: 'NEGATIF', autokontrol: 'NEGATIF' };
  await svc.crossmatch(pid, { ...neg, kantong_id: k1 }, user);
  assert.equal((await queryOne('SELECT status FROM darah_permintaan WHERE id = ?', [pid])).status, 'SIAP');

  // Kantong cadangan melewati tanggal kedaluwarsa.
  await query('UPDATE darah_kantong SET tgl_kedaluwarsa = ? WHERE id = ?', [tgl(-1), k1]);
  assert.ok((await svc.tandaiKedaluwarsa()) >= 1);
  assert.equal((await queryOne('SELECT status FROM darah_kantong WHERE id = ?', [k1])).status, 'KEDALUWARSA');
  assert.equal((await queryOne('SELECT status FROM darah_permintaan WHERE id = ?', [pid])).status, 'DIPROSES', 'status SIAP tidak boleh tertinggal');

  // Kantong pengganti siap, lalu kunjungan dibatalkan → serah ditolak.
  await svc.crossmatch(pid, { ...neg, kantong_id: k2 }, user);
  await query("UPDATE kunjungan SET status = 'BATAL' WHERE id = ?", [ids.kunjungan]);
  try {
    await assert.rejects(svc.serahKantong(pid, { kantong_id: k2, penerima: 'Perawat Uji', persetujuan_dpjp: false }, user), (e) => e.status === 409);
    assert.equal((await queryOne('SELECT status FROM darah_kantong WHERE id = ?', [k2])).status, 'DICADANGKAN');
  } finally {
    await query("UPDATE kunjungan SET status = 'DILAYANI' WHERE id = ?", [ids.kunjungan]);
  }
});

test('Ambulans: dua penugasan bersamaan untuk kru yang sama → hanya satu berhasil', opts, async () => {
  await siap();
  const svc = await import('../src/modules/ambulans/ambulans.service.js');
  const user = { id: admin.id };
  for (const n of [1, 2]) {
    ids.armada.push((await query("INSERT INTO ambulans_armada (kode, no_polisi, nama, jenis) VALUES (?, ?, 'Ambulans Uji KC', 'TRANSPORT')", [`${RUN}${n}`, `KC ${n}${RUN.slice(-3)}`])).insertId);
  }
  const sopir = (await query("INSERT INTO ambulans_kru (nama, peran) VALUES ('Sopir Uji KC', 'SOPIR')")).insertId;
  ids.kru.push(sopir);
  const o1 = (await svc.buatOrder({ jenis: 'JEMPUT', prioritas: 'BIASA', nama_penumpang: 'Uji 1', alamat_jemput: 'A', alamat_tujuan: 'B' }, user)).id;
  const o2 = (await svc.buatOrder({ jenis: 'JEMPUT', prioritas: 'BIASA', nama_penumpang: 'Uji 2', alamat_jemput: 'C', alamat_tujuan: 'D' }, user)).id;
  ids.order.push(o1, o2);
  const hasil = await Promise.allSettled([
    svc.tugaskan(o1, { armada_id: ids.armada[0], kru_ids: [sopir] }),
    svc.tugaskan(o2, { armada_id: ids.armada[1], kru_ids: [sopir] }),
  ]);
  assert.equal(hasil.filter((h) => h.status === 'fulfilled').length, 1, 'kru tidak boleh bertugas di dua order sekaligus');
  assert.equal(hasil.find((h) => h.status === 'rejected').reason.status, 409);
  const n = await queryOne("SELECT COUNT(*) AS n FROM ambulans_order_kru ok JOIN ambulans_order o ON o.id = ok.order_id WHERE ok.kru_id = ? AND o.status = 'DITUGASKAN'", [sopir]);
  assert.equal(Number(n.n), 1);
});

test('PPI: tanggal masa depan & pasangan pasien–kunjungan tidak cocok ditolak', opts, async () => {
  await siap();
  let r = await api('POST', '/ppi/kejadian', { tanggal: tgl(2), unit_id: ids.unit, jenis: 'ISK' });
  assert.equal(r.status, 400);
  r = await api('POST', '/ppi/kejadian', { tanggal: tgl(0), unit_id: ids.unit, jenis: 'ISK', pasien_id: ids.pasienB, kunjungan_id: ids.kunjungan });
  assert.equal(r.status, 400, 'kunjungan milik pasien lain');
  r = await api('POST', '/ppi/kejadian', { tanggal: tgl(0), unit_id: ids.unit, jenis: 'PHLEBITIS', kunjungan_id: ids.kunjungan });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.kejadian.push(r.json.data.id);
  assert.equal(r.json.data.pasien_id, ids.pasienA, 'pasien diambil dari kunjungan');
  r = await api('POST', '/ppi/audit', { tanggal: tgl(3), unit_id: ids.unit, jenis: 'APD', profesi: 'PERAWAT', peluang: 5, patuh: 4 });
  assert.equal(r.status, 400);
  r = await api('POST', '/ppi/audit', { tanggal: tgl(0), unit_id: ids.unit, jenis: 'APD', profesi: 'PERAWAT', peluang: 5, patuh: 4, detail: { masker: { peluang: 2, patuh: 3 } } });
  assert.equal(r.status, 400, 'rincian patuh > peluang');
  assert.equal((await api('GET', '/ppi/sensus/saran')).status, 400, 'ruangan wajib');
});

test('Mutu: residual risiko wajib berpasangan; IKP mengambil pasien dari kunjungan', opts, async () => {
  await siap();
  const dasar = { unit_id: ids.unit, kategori: 'KLINIS', risiko: `Risiko uji ${RUN}`, dampak: 4, probabilitas: 4 };
  let r = await api('POST', '/mutu/risiko', { ...dasar, dampak_residual: 2 });
  assert.equal(r.status, 400);
  r = await api('POST', '/mutu/risiko', dasar);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.risiko.push(r.json.data.id);
  assert.equal(r.json.data.grading_residual, null);
  assert.equal((await api('PATCH', `/mutu/risiko/${r.json.data.id}`, { probabilitas_residual: 1 })).status, 400);
  r = await api('PATCH', `/mutu/risiko/${r.json.data.id}`, { dampak_residual: 2, probabilitas_residual: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.grading_residual, 'BIRU');

  const ikp = { jenis: 'KNC', tanggal_insiden: `${tgl(0)} 00:01`, unit_id: ids.unit, kronologi: 'Uji audit', dampak: 2, probabilitas: 2 };
  r = await api('POST', '/mutu/ikp', { ...ikp, pasien_id: ids.pasienB, kunjungan_id: ids.kunjungan });
  assert.equal(r.status, 400);
  r = await api('POST', '/mutu/ikp', { ...ikp, kunjungan_id: ids.kunjungan });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.ikp.push(r.json.data.id);
  assert.equal(r.json.data.pasien_id, ids.pasienA);
  assert.equal(r.json.data.grading, 'BIRU');
});
