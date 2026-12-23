/**
 * Integrasi Accurate lewat berkas (akuntansi/accurate.js, migrasi 825).
 *   - ekspor hanya jurnal efektif; PENUTUP, SALDO_AWAL (bawaan), DRAFT, IMPOR_ACCURATE & pembaliknya tidak ikut;
 *   - akun tanpa pemetaan → 422 bila kode SIMRS tidak diizinkan; berkas memakai No. Akun Accurate & format tanggal;
 *   - batch kedua tidak mengulang jurnal; jurnal bertanggal mundur terdeteksi (TERTINGGAL) & terjaring; pembalik ikut;
 *   - mode RINGKAS: satu bukti per (tanggal, sumber), saldo bersih, seimbang;
 *   - batal batch → jurnal bisa diekspor ulang;
 *   - impor: bukti seimbang → jurnal IMPOR_ACCURATE DIAJUKAN; tak seimbang / akun tak dikenal / ganda / asal SIMRS ditolak;
 *   - pengaturan kolom tanpa No. Akun ditolak (422).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/accurate.test.js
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
const T = Date.now().toString().slice(-6);
const Y = 2040 + (Number(T) % 45);
const tgl = (m, d) => `${Y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const ids = {};
const cookies = {};
let siap = null;
let setelanAwal;

async function tokenUntuk(username) {
  const { env } = await import('../src/config/env.js');
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE username = ?', [username]);
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
}

const { createJurnal, reverseJurnal } = await import('../src/modules/akuntansi/jurnal.service.js');
async function jurnal({ tanggal, sumber = 'UJI_ACC', jenis = 'UMUM', status = 'POSTED', nilai = 100000, kredit = 'pend' }) {
  return transaction((conn) => createJurnal(conn, {
    tanggal, jenis, sumber, status, keterangan: `Uji Accurate ${T} ${sumber}`, userId: ids.admin, linesInRupiah: true,
    lines: [{ akunId: ids.kas, debit: nilai, kredit: 0 }, { akunId: ids[kredit], debit: 0, kredit: nilai }],
  }));
}

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  cookies.admin = await tokenUntuk('admin');
  ids.admin = (await queryOne("SELECT id FROM pengguna WHERE username = 'admin'")).id;
  const bcrypt = (await import('bcryptjs')).default;
  const pr = await queryOne("SELECT id FROM peran WHERE kode = 'KEUANGAN'");
  const uname = `ujiacc${T}keu`;
  ids.keu = (await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, `UJI ACC KEU ${T}`, await bcrypt.hash('UjiAcc123!', 4), pr.id])).insertId;
  cookies.keu = await tokenUntuk(uname);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.kas = (await queryOne("SELECT id FROM akun WHERE kode = '1-1101'")).id;
  ids.pend = (await queryOne("SELECT id FROM akun WHERE kode = '4-1101'")).id;
  ids.modal = (await queryOne("SELECT id FROM akun WHERE kode = '3-1001'")).id;
  setelanAwal = await queryOne("SELECT nilai FROM akuntansi_pengaturan WHERE kunci = 'accurate'");
  ids.petaAwal = await query('SELECT akun_id, no_akun FROM akun_accurate WHERE akun_id IN (?)', [[ids.kas, ids.pend, ids.modal]]);
}
const ready = () => (siap ??= setup());
const call = (who, method, path, body) =>
  fetch(`${base}${path}`, {
    method,
    headers: { Cookie: cookies[who], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json() }));

const setelan = (ubah = {}) => call('admin', 'PUT', '/akuntansi/pengaturan/accurate', {
  pakai_kode_simrs: false, format_tanggal: 'DD/MM/YYYY', awalan_bukti: 'S-', maks_baris_berkas: 50, mulai_tanggal: tgl(1, 1),
  kolom: [
    { isi: 'no_bukti', judul: 'Nomor Bukti' }, { isi: 'tanggal', judul: 'Tanggal' }, { isi: 'keterangan', judul: 'Keterangan' },
    { isi: 'no_akun', judul: 'No. Akun' }, { isi: 'debit', judul: 'Debit' }, { isi: 'kredit', judul: 'Kredit' }, { isi: 'no_jurnal_simrs', judul: 'Ref' },
  ],
  ...ubah,
});

test('pengaturan kolom Accurate divalidasi', opts, async () => {
  await ready();
  const r = await setelan({ kolom: [{ isi: 'no_bukti', judul: 'A' }, { isi: 'tanggal', judul: 'B' }, { isi: 'debit', judul: 'C' }, { isi: 'kredit', judul: 'D' }] });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  const r2 = await setelan({ kolom: [{ isi: 'no_bukti', judul: 'A' }, { isi: 'tanggal', judul: 'B' }, { isi: 'no_akun', judul: 'C' }, { isi: 'nilai', judul: 'D' }] });
  assert.equal(r2.status, 422, 'nilai tanpa tipe ditolak');
  assert.equal((await setelan()).status, 200);
});

test('ekspor: pemilihan jurnal, pemetaan akun, berkas, tidak ganda', opts, async () => {
  await ready();
  ids.j1 = (await jurnal({ tanggal: tgl(3, 10) })).id;
  ids.j2 = (await jurnal({ tanggal: tgl(3, 10), nilai: 25000.5 })).id;
  ids.jSaldo = (await jurnal({ tanggal: tgl(3, 1), jenis: 'SALDO_AWAL', kredit: 'modal' })).id;
  ids.jTutup = (await jurnal({ tanggal: tgl(3, 31), jenis: 'PENUTUP', sumber: 'UJI_TUTUP' })).id;
  ids.jDraft = (await jurnal({ tanggal: tgl(3, 10), status: 'DRAFT' })).id;

  // Akun pendapatan belum dipetakan & kode SIMRS tidak diizinkan → 422.
  await call('admin', 'PUT', '/akuntansi/accurate/akun', { baris: [{ akun_id: ids.kas, no_akun: '110101' }, { akun_id: ids.pend, no_akun: null }] });
  const q = `dari=${tgl(3, 1)}&sampai=${tgl(3, 31)}`;
  const pv = await call('admin', 'GET', `/akuntansi/accurate/ekspor/pratinjau?${q}`);
  assert.equal(pv.status, 200, JSON.stringify(pv.json));
  assert.ok(pv.json.data.akun_tanpa_pemetaan.some((a) => a.kode === '4-1101'));
  assert.ok(pv.json.data.peringatan.some((p) => p.kode === 'BELUM_POSTED'));
  const gagal = await call('admin', 'POST', '/akuntansi/accurate/ekspor', { dari: tgl(3, 1), sampai: tgl(3, 31) });
  assert.equal(gagal.status, 422, JSON.stringify(gagal.json));

  await call('admin', 'PUT', '/akuntansi/accurate/akun', { baris: [{ akun_id: ids.pend, no_akun: '410101' }] });
  const ek = await call('admin', 'POST', '/akuntansi/accurate/ekspor', { dari: tgl(3, 1), sampai: tgl(3, 31) });
  assert.equal(ek.status, 201, JSON.stringify(ek.json));
  ids.batch1 = ek.json.data.id;
  const det = await call('admin', 'GET', `/akuntansi/accurate/ekspor/${ids.batch1}`);
  const jids = det.json.data.jurnal.map((j) => j.id);
  assert.ok(jids.includes(ids.j1) && jids.includes(ids.j2));
  for (const x of [ids.jSaldo, ids.jTutup, ids.jDraft]) assert.ok(!jids.includes(x), `jurnal ${x} tidak boleh ikut`);

  const bk = await call('admin', 'GET', `/akuntansi/accurate/ekspor/${ids.batch1}/berkas`);
  assert.equal(bk.status, 200);
  const { kolom, baris } = bk.json.data;
  assert.deepEqual(kolom, ['Nomor Bukti', 'Tanggal', 'Keterangan', 'No. Akun', 'Debit', 'Kredit', 'Ref']);
  const j2no = det.json.data.jurnal.find((j) => j.id === ids.j2).no_jurnal;
  const rj2 = baris.filter((b) => b[6] === j2no);
  assert.equal(rj2.length, 2);
  assert.equal(rj2[0][0], `S-${j2no}`);
  assert.equal(rj2[0][1], `10/03/${Y}`);
  assert.deepEqual(rj2.map((b) => b[3]).sort(), ['110101', '410101']);
  assert.equal(rj2.find((b) => b[3] === '110101')[4], 25000.5);
  assert.equal(rj2.find((b) => b[3] === '410101')[5], 25000.5);

  // Batch kedua untuk rentang sama → tidak ada jurnal baru.
  const lagi = await call('admin', 'POST', '/akuntansi/accurate/ekspor', { dari: tgl(3, 1), sampai: tgl(3, 31) });
  assert.equal(lagi.status, 409);
});

test('ekspor: jurnal mundur terdeteksi, pembalik ikut, mode ringkas seimbang', opts, async () => {
  await ready();
  ids.jMundur = (await jurnal({ tanggal: tgl(3, 5), nilai: 7000 })).id;
  ids.jMundur2 = (await jurnal({ tanggal: tgl(3, 5), nilai: 3000 })).id;
  ids.pembalik = (await transaction((conn) => reverseJurnal(conn, ids.j1, { alasan: 'uji', userId: ids.admin, tanggal: tgl(4, 2) }))).id;

  const pv = await call('admin', 'GET', `/akuntansi/accurate/ekspor/pratinjau?dari=${tgl(4, 1)}&sampai=${tgl(4, 30)}`);
  assert.ok(pv.json.data.peringatan.some((p) => p.kode === 'TERTINGGAL'), JSON.stringify(pv.json.data.peringatan));

  const ek = await call('admin', 'POST', '/akuntansi/accurate/ekspor', { dari: tgl(3, 1), sampai: tgl(4, 30), mode: 'RINGKAS' });
  assert.equal(ek.status, 201, JSON.stringify(ek.json));
  ids.batch2 = ek.json.data.id;
  const det = await call('admin', 'GET', `/akuntansi/accurate/ekspor/${ids.batch2}`);
  const jids = det.json.data.jurnal.map((j) => j.id);
  assert.ok(jids.includes(ids.jMundur) && jids.includes(ids.jMundur2) && jids.includes(ids.pembalik));
  assert.ok(!jids.includes(ids.j1), 'jurnal asal sudah di batch 1');
  const bk = (await call('admin', 'GET', `/akuntansi/accurate/ekspor/${ids.batch2}/berkas`)).json.data;
  // Dua jurnal mundur (tanggal & sumber sama) → satu bukti, kas didebit 10.000 bersih.
  const nbMundur = det.json.data.jurnal.find((j) => j.id === ids.jMundur).no_bukti;
  assert.equal(nbMundur, det.json.data.jurnal.find((j) => j.id === ids.jMundur2).no_bukti);
  const rows = bk.baris.filter((b) => b[0] === nbMundur);
  assert.equal(rows.length, 2);
  assert.equal(rows.find((b) => b[3] === '110101')[4], 10000);
  for (const nb of new Set(bk.baris.map((b) => b[0]))) {
    const r = bk.baris.filter((b) => b[0] === nb);
    assert.equal(Math.round(r.reduce((s, b) => s + b[4] - b[5], 0) * 100), 0, `bukti ${nb} seimbang`);
  }
  ids.nbRingkas = nbMundur;
});

test('batal batch → jurnal bisa diekspor ulang', opts, async () => {
  await ready();
  const tanpaAlasan = await call('admin', 'POST', `/akuntansi/accurate/ekspor/${ids.batch1}/batal`, {});
  assert.equal(tanpaAlasan.status, 422);
  const b = await call('admin', 'POST', `/akuntansi/accurate/ekspor/${ids.batch1}/batal`, { alasan: 'impor Accurate gagal' });
  assert.equal(b.status, 200, JSON.stringify(b.json));
  assert.ok(b.json.data.jurnal_dilepas >= 2);
  assert.equal((await call('admin', 'GET', `/akuntansi/accurate/ekspor/${ids.batch1}/berkas`)).status, 409);
  const ek = await call('admin', 'POST', '/akuntansi/accurate/ekspor', { dari: tgl(3, 10), sampai: tgl(3, 10) });
  assert.equal(ek.status, 201, JSON.stringify(ek.json));
  const det = await call('admin', 'GET', `/akuntansi/accurate/ekspor/${ek.json.data.id}`);
  assert.ok(det.json.data.jurnal.some((j) => j.id === ids.j1));
});

test('impor dari Accurate: validasi, jurnal DIAJUKAN, tidak ganda, tidak diekspor balik', opts, async () => {
  await ready();
  await setelan({ pakai_kode_simrs: true });
  const nb = `JV-${T}`;
  const baris = [
    { no_bukti: nb, tanggal: tgl(5, 3), no_akun: '110101', debit: 150000, kredit: 0, keterangan: 'Setoran modal', baris_berkas: 2 },
    { no_bukti: nb, tanggal: tgl(5, 3), no_akun: '3-1001', debit: 0, kredit: 150000, baris_berkas: 3 },
    { no_bukti: `${nb}-X`, tanggal: tgl(5, 3), no_akun: '110101', debit: 1000, kredit: 0 },
    { no_bukti: `${nb}-X`, tanggal: tgl(5, 3), no_akun: '410101', debit: 0, kredit: 900 },
    { no_bukti: `${nb}-Y`, tanggal: tgl(5, 3), no_akun: 'TIDAKADA', debit: 5, kredit: 0 },
    { no_bukti: `${nb}-Y`, tanggal: tgl(5, 3), no_akun: '410101', debit: 0, kredit: 5 },
    { no_bukti: ids.nbRingkas, tanggal: tgl(5, 3), no_akun: '110101', debit: 5, kredit: 0 },
    { no_bukti: ids.nbRingkas, tanggal: tgl(5, 3), no_akun: '410101', debit: 0, kredit: 5 },
  ];
  const pv = await call('keu', 'POST', '/akuntansi/accurate/impor/pratinjau', { baris });
  assert.equal(pv.status, 200, JSON.stringify(pv.json));
  const g = Object.fromEntries(pv.json.data.bukti.map((b) => [b.no_bukti, b.galat.join(' | ')]));
  assert.equal(g[nb], '');
  assert.match(pv.json.data.bukti.find((b) => b.no_bukti === nb).peringatan.join(' '), /kas\/bank/, 'kas 1-1101 adalah akun rekening kas');
  assert.match(g[`${nb}-X`], /seimbang/);
  assert.match(g[`${nb}-Y`], /belum dipetakan/);
  assert.match(g[ids.nbRingkas], /ekspor SIMRS/);

  const im = await call('keu', 'POST', '/akuntansi/accurate/impor', { baris, nama_berkas: 'uji.xlsx' });
  assert.equal(im.status, 201, JSON.stringify(im.json));
  assert.equal(im.json.data.jumlah_bukti, 1);
  assert.equal(im.json.data.jumlah_lewat, 3);
  const jid = im.json.data.dibuat[0].jurnal_id;
  const j = await queryOne('SELECT status, sumber, total FROM jurnal WHERE id = ?', [jid]);
  assert.equal(j.status, 'DIAJUKAN');
  assert.equal(j.sumber, 'IMPOR_ACCURATE');
  assert.equal(Number(j.total), 150000);
  const akun = await query('SELECT akun_id FROM jurnal_detail WHERE jurnal_id = ? ORDER BY urutan', [jid]);
  assert.deepEqual(akun.map((a) => a.akun_id), [ids.kas, ids.modal]);

  // Impor ulang berkas yang sama → semua dilewati.
  const ulang = await call('keu', 'POST', '/akuntansi/accurate/impor', { baris: baris.slice(0, 2) });
  assert.equal(ulang.status, 409);

  // Disetujui pengguna lain → POSTED, tetapi tidak pernah diekspor balik (begitu pula pembaliknya).
  const st = await call('admin', 'POST', `/akuntansi/jurnal/${jid}/setujui`, {});
  assert.equal(st.status, 200, JSON.stringify(st.json));
  const pb = await transaction((conn) => reverseJurnal(conn, jid, { alasan: 'uji', userId: ids.admin, tanggal: tgl(5, 4) }));
  const ek = await call('admin', 'POST', '/akuntansi/accurate/ekspor', { dari: tgl(5, 1), sampai: tgl(5, 31) });
  if (ek.status === 201) {
    const det = await call('admin', 'GET', `/akuntansi/accurate/ekspor/${ek.json.data.id}`);
    assert.ok(!det.json.data.jurnal.some((x) => x.id === jid || x.id === pb.id));
  } else assert.equal(ek.status, 409, JSON.stringify(ek.json));

  // Draf impor yang dihapus melepaskan No. bukti → bisa diimpor lagi.
  const nb2 = `JV2-${T}`;
  const b2 = [{ no_bukti: nb2, tanggal: tgl(5, 6), no_akun: '110101', debit: 10, kredit: 0 }, { no_bukti: nb2, tanggal: tgl(5, 6), no_akun: '410101', debit: 0, kredit: 10 }];
  const d1 = await call('keu', 'POST', '/akuntansi/accurate/impor', { baris: b2, status: 'DRAFT' });
  assert.equal(d1.status, 201);
  const del = await call('keu', 'DELETE', `/akuntansi/jurnal/${d1.json.data.dibuat[0].jurnal_id}`);
  assert.equal(del.status, 200, JSON.stringify(del.json));
  assert.equal((await call('keu', 'POST', '/akuntansi/accurate/impor', { baris: b2, status: 'DRAFT' })).status, 201);
});

after(async () => {
  if (dbOk && siap) {
    await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'accurate'");
    if (setelanAwal) await query("INSERT INTO akuntansi_pengaturan (kunci, nilai) VALUES ('accurate', ?)", [JSON.stringify(setelanAwal.nilai)]);
    await query('DELETE FROM akun_accurate WHERE akun_id IN (?)', [[ids.kas, ids.pend, ids.modal]]);
    for (const p of ids.petaAwal ?? []) await query('INSERT INTO akun_accurate (akun_id, no_akun) VALUES (?, ?)', [p.akun_id, p.no_akun]);
  }
  server?.close();
  await pool.end();
});
