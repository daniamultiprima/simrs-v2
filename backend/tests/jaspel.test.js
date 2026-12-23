/**
 * Uji JASA PELAYANAN berbasis aturan (P2-16, modules/jaspel):
 *   - Fungsi murni: pemilihan aturan paling spesifik, poin pegawai, validasi porsi,
 *     distribusi (Σ hasil + Σ tidak tersalur = pool, pembulatan rupiah sisa terbesar).
 *   - E2E dalam proses (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI:
 *     validasi aturan, penolakan izin, simulasi → tetapkan → slip gaji memuat JASPEL hasil aturan,
 *     batal tetapkan → kembali ke % periode.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/jaspel.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { distribusi, pilihAturan, hitungPoin, cekPorsi, bulatkanSisaTerbesar } = await import('../src/modules/jaspel/jaspel.engine.js');
const { bulanLayanan } = await import('../src/modules/jaspel/jaspel.service.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jaspel_aturan'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 663 tidak tersedia' };

// ---------------------------------------------------------------------------
// Fungsi murni
// ---------------------------------------------------------------------------
test('aturan paling spesifik menang: layanan > kategori > unit > umum; tidak cocok → null', () => {
  const aturan = [
    { id: 1, layanan_id: null, kategori_layanan: null, unit_id: null },
    { id: 2, layanan_id: null, kategori_layanan: 'OPERASI', unit_id: null },
    { id: 3, layanan_id: 9, kategori_layanan: null, unit_id: null },
    { id: 4, layanan_id: null, kategori_layanan: 'OPERASI', unit_id: 5 },
  ];
  assert.equal(pilihAturan(aturan, { layanan_id: 9, kategori: 'OPERASI', unit_id: 5 }).id, 3);
  assert.equal(pilihAturan(aturan, { layanan_id: 8, kategori: 'OPERASI', unit_id: 5 }).id, 4);
  assert.equal(pilihAturan(aturan, { layanan_id: 8, kategori: 'OPERASI', unit_id: 6 }).id, 2);
  assert.equal(pilihAturan(aturan, { layanan_id: 8, kategori: 'TINDAKAN', unit_id: 6 }).id, 1);
  assert.equal(pilihAturan(aturan.slice(1), { layanan_id: 8, kategori: 'TINDAKAN', unit_id: 6 }), null);
});

test('poin = Σ bobot × nilai (nilai khusus → ref grade/jabatan → bawaan)', () => {
  const faktor = [
    { id: 1, kode: 'DASAR', bobot: 2, sumber: 'GRADE', nilai_default: 1 },
    { id: 2, kode: 'POSISI', bobot: 1, sumber: 'JABATAN', nilai_default: 1 },
    { id: 3, kode: 'RISIKO', bobot: 0.5, sumber: 'MANUAL', nilai_default: 1 },
  ];
  const ref = new Map([['1:GRADE:7', 3], ['2:JABATAN:4', 2.5]]);
  const khusus = new Map([['10:3', 4]]);
  assert.equal(hitungPoin({ id: 10, grade_id: 7, jabatan_id: 4 }, faktor, ref, khusus).poin, 2 * 3 + 2.5 + 0.5 * 4);
  assert.equal(hitungPoin({ id: 11, grade_id: null, jabatan_id: 99 }, faktor, ref, khusus).poin, 2 * 1 + 1 + 0.5);
});

test('validasi porsi: total 100%, peran unik, profesi hanya untuk tim unit', () => {
  assert.equal(cekPorsi([{ peran: 'PELAKSANA', persen: 60 }, { peran: 'KEBERSAMAAN', persen: 40 }]), null);
  assert.match(cekPorsi([{ peran: 'PELAKSANA', persen: 60 }, { peran: 'KEBERSAMAAN', persen: 30 }]), /100%/);
  assert.match(cekPorsi([{ peran: 'PELAKSANA', persen: 50 }, { peran: 'PELAKSANA', persen: 50 }]), /lebih dari sekali/);
  assert.equal(cekPorsi([{ peran: 'TIM_UNIT', profesi: 'PERAWAT', persen: 50 }, { peran: 'TIM_UNIT', profesi: 'BIDAN', persen: 50 }]), null);
  assert.match(cekPorsi([{ peran: 'DPJP', profesi: 'PERAWAT', persen: 100 }]), /profesi/);
  assert.match(cekPorsi([]), /minimal/);
});

test('pembulatan sisa terbesar: total = round(Σ), tiap nilai floor/ceil', () => {
  const v = [33.3333, 33.3333, 33.3334, 0.4, 0.6];
  const b = bulatkanSisaTerbesar(v);
  assert.equal(b.reduce((a, x) => a + x, 0), Math.round(v.reduce((a, x) => a + x, 0)));
  b.forEach((x, i) => assert.ok(x === Math.floor(v[i]) || x === Math.ceil(v[i])));
});

test('distribusi: Σ hasil + tidak tersalur = pool; tim dibagi poin; peran kosong → kebersamaan; nakes non-pegawai → tidak tersalur', () => {
  const aturan = [{ id: 1, nama: 'Operasi', layanan_id: null, kategori_layanan: 'OPERASI', unit_id: null, peran: [
    { peran: 'OPERATOR', persen: 50 }, { peran: 'ANESTESI', persen: 20 }, { peran: 'TIM_UNIT', profesi: 'PERAWAT', persen: 20 }, { peran: 'KEBERSAMAAN', persen: 10 },
  ] }];
  const pegawai = [
    { id: 1, nama: 'dr. Bedah', nakes_id: 100, unit_id: 50, profesi: 'DOKTER_SPESIALIS', poin: 6 },
    { id: 2, nama: 'Ns. A', nakes_id: 200, unit_id: 50, profesi: 'PERAWAT', poin: 2 },
    { id: 3, nama: 'Ns. B', nakes_id: 201, unit_id: 50, profesi: 'PERAWAT', poin: 1 },
    { id: 4, nama: 'Admin', nakes_id: null, unit_id: 51, profesi: null, poin: 1 },
  ];
  const tindakan = [
    // operasi dengan anestesi (dr. mitra, bukan pegawai) → 20% tidak tersalur
    { id: 1, layanan_id: 9, kategori: 'OPERASI', unit_id: 50, jasa: 1_000_000, pelaksana_id: 100, dpjp_id: 100, operator_id: 100, anestesi_id: 999 },
    // operasi tanpa anestesi → porsi anestesi ke kebersamaan
    { id: 2, layanan_id: 9, kategori: 'OPERASI', unit_id: 50, jasa: 333_333.33, pelaksana_id: 100, dpjp_id: 100, operator_id: null, anestesi_id: null },
    // tindakan biasa tanpa aturan cocok → 100% pelaksana
    { id: 3, layanan_id: 7, kategori: 'TINDAKAN', unit_id: 50, jasa: 100_001, pelaksana_id: 200, dpjp_id: 100, operator_id: null, anestesi_id: null },
  ];
  const h = distribusi({ tindakan, aturan, pegawai, persenDibagi: 75, namaNakes: new Map([[999, 'dr. Mitra Anestesi']]) });
  const pool = Math.round((1_000_000 + 333_333.33 + 100_001) * 0.75);
  assert.equal(h.total_pool, pool);
  const sumHasil = h.hasil.reduce((a, x) => a + x.total, 0);
  assert.equal(sumHasil + h.total_tidak_tersalur, pool, 'Σ hasil + tidak tersalur = pool');
  assert.equal(h.total_tersalur, sumHasil);
  for (const x of h.hasil) {
    assert.ok(Number.isInteger(x.total), 'rupiah bulat');
    assert.equal(x.langsung + x.tim + x.kebersamaan, x.total);
    assert.ok(x.kebersamaan >= 0);
  }
  assert.equal(h.tidak_tersalur.length, 1);
  assert.equal(h.tidak_tersalur[0].nama, 'dr. Mitra Anestesi');
  assert.equal(h.tidak_tersalur[0].nominal, Math.round(1_000_000 * 0.75 * 0.2));
  const ns = (id) => h.hasil.find((x) => x.pegawai_id === id);
  // Tim perawat dibagi 2:1 menurut poin (dua operasi × 20%)
  const timTotal = (1_000_000 + 333_333.33) * 0.75 * 0.2;
  assert.ok(Math.abs(ns(2).tim - (timTotal * 2) / 3) <= 1);
  assert.ok(Math.abs(ns(3).tim - timTotal / 3) <= 1);
  // Operator tindakan #2 kosong → jatuh ke pelaksana (operator = pelaksana bila tanpa jadwal operasi)
  assert.ok(Math.abs(ns(1).langsung - (1_000_000 + 333_333.33) * 0.75 * 0.5) <= 1);
  // Admin (unit lain, tanpa nakes) hanya dapat kebersamaan
  assert.equal(ns(4).langsung + ns(4).tim, 0);
  assert.ok(ns(4).kebersamaan > 0);
  assert.equal(h.per_aturan.find((a) => a.aturan_id === null).tindakan, 1);
});

test('bulan layanan: geser 1 bulan melewati tahun', () => {
  assert.equal(bulanLayanan({ tahun: 2026, bulan: 1 }, 1), '2025-12');
  assert.equal(bulanLayanan({ tahun: 2026, bulan: 11 }, 0), '2026-11');
});

// ---------------------------------------------------------------------------
// E2E
// ---------------------------------------------------------------------------
let server;
let base;
const cookies = {};
const T = `UJP${Date.now().toString().slice(-6)}`;
const TAHUN = 2080 + (Date.now() % 9);
const ids = { pegawai: [], nakes: [], unit: [], layanan: null, pasien: null, kunjungan: null, periode: null, aturan: [], peran: null, pengguna: null, penjamin: null };

after(async () => {
  if (dbOk) {
    try {
      if (ids.periode) await query('DELETE FROM gaji_periode WHERE id = ?', [ids.periode]);
      if (ids.aturan.length) await query('DELETE FROM jaspel_aturan WHERE id IN (?)', [ids.aturan]);
      if (ids.kunjungan) {
        await query('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id = ?', [ids.kunjungan]);
        await query('DELETE FROM tagihan WHERE kunjungan_id = ?', [ids.kunjungan]);
        await query('DELETE FROM tindakan WHERE kunjungan_id = ?', [ids.kunjungan]);
        await query('DELETE FROM kunjungan WHERE id = ?', [ids.kunjungan]);
      }
      if (ids.pasien) await query('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
      if (ids.layanan) {
        await query('DELETE FROM tarif_layanan WHERE layanan_id = ?', [ids.layanan]);
        await query('DELETE FROM layanan WHERE id = ?', [ids.layanan]);
      }
      if (ids.pegawai.length) {
        await query('DELETE FROM gaji_komponen_pegawai WHERE pegawai_id IN (?)', [ids.pegawai]);
        await query('DELETE FROM sdm_pegawai WHERE id IN (?)', [ids.pegawai]);
      }
      if (ids.nakes.length) await query('DELETE FROM nakes WHERE id IN (?)', [ids.nakes]);
      if (ids.unit.length) await query('DELETE FROM unit WHERE id IN (?)', [ids.unit]);
      if (ids.pengguna) await query('DELETE FROM pengguna WHERE id = ?', [ids.pengguna]);
      if (ids.peran) await query('DELETE FROM peran WHERE id = ?', [ids.peran]);
    } catch (err) {
      console.error('[bersih jaspel]', err.message);
    }
  }
  server?.close();
  await pool.end();
});

const tokenUntuk = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;

async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  cookies.admin = tokenUntuk(await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'"));
  ids.peran = (await query("INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, '[\"dashboard.lihat\",\"gaji.lihat\"]')", [`UJ_JP_${T}`, `Uji Jaspel ${T}`])).insertId;
  ids.pengguna = (await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'Uji Tanpa Izin Jaspel', 'x', ?)", [`uj.jp.${T}`.toLowerCase(), ids.peran])).insertId;
  cookies.tanpa = tokenUntuk(await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [ids.pengguna]));

  // Unit OK + layanan operasi bertarif jasa pelayanan 1.000.000
  ids.unit.push((ids.ok = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'OK')", [`${T}OK`, `Kamar Operasi Uji ${T}`])).insertId));
  ids.layanan = (await query("INSERT INTO layanan (kode, nama, kategori) VALUES (?, ?, 'OPERASI')", [`${T}L`, `Operasi Uji ${T}`])).insertId;
  await query("INSERT INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, jasa_pelayanan, bahan, berlaku_mulai) VALUES (?, NULL, 500000, 1000000, 0, '2000-01-01')", [ids.layanan]);
  // Nakes & pegawai: operator (spesialis) + 2 perawat unit OK
  const gapok = (await queryOne("SELECT id FROM gaji_komponen WHERE kode = 'GAPOK'")).id;
  const buat = async (i, profesi, nama) => {
    const nk = (await query('INSERT INTO nakes (kode, nama, profesi) VALUES (?, ?, ?)', [`${T}N${i}`, nama, profesi])).insertId;
    ids.nakes.push(nk);
    const pg = (await query("INSERT INTO sdm_pegawai (nip, nama, jenis_kelamin, ptkp, tanggal_masuk, unit_id, nakes_id) VALUES (?, ?, 'L', 'TK/0', '2020-01-01', ?, ?)", [`${T}-${i}`, nama, ids.ok, nk])).insertId;
    ids.pegawai.push(pg);
    await query('INSERT INTO gaji_komponen_pegawai (pegawai_id, komponen_id, nominal) VALUES (?, ?, 6000000)', [pg, gapok]);
    return { nk, pg };
  };
  ids.op = await buat(1, 'DOKTER_SPESIALIS', 'BEDAH UJI JASPEL');
  ids.ns1 = await buat(2, 'PERAWAT', 'PERAWAT SATU UJI');
  ids.ns2 = await buat(3, 'PERAWAT', 'PERAWAT DUA UJI');
  // Kunjungan + 2 tindakan operasi di bulan Maret TAHUN (pelaksana = operator)
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' ORDER BY id LIMIT 1")).id;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI JASPEL', 'P', '1980-01-01')", [`J${Date.now().toString().slice(-9)}`])).insertId;
  ids.kunjungan = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar, dokter_id) VALUES (?, ?, 'RI', ?, ?, 'DILAYANI', ?, ?)", [`${T}-REG`, ids.pasien, ids.ok, ids.penjamin, `${TAHUN}-03-10 08:00:00`, ids.op.nk])).insertId;
  for (const tgl of ['10', '20']) {
    await query('INSERT INTO tindakan (kunjungan_id, layanan_id, unit_id, waktu, qty, tarif, pelaksana_id) VALUES (?, ?, ?, ?, 1, 1500000, ?)', [ids.kunjungan, ids.layanan, ids.ok, `${TAHUN}-03-${tgl} 09:00:00`, ids.op.nk]);
  }
  // Periode gaji Maret (bulan layanan = bulan gaji)
  ids.periode = (await query("INSERT INTO gaji_periode (tahun, bulan, tanggal_bayar, jasa_pelayanan_persen, created_by) VALUES (?, 3, ?, 10, 1)", [TAHUN, `${TAHUN}-03-28`])).insertId;

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

const api = (siapa, method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
const okData = (r) => {
  assert.ok(r.json?.success, JSON.stringify(r.json?.error ?? r.json).slice(0, 400));
  return r.json.data;
};

test('izin: tanpa jaspel.lihat/kelola → 403 (baca, ubah aturan, tetapkan)', opts, async () => {
  await siapkan();
  assert.equal((await api('tanpa', 'GET', '/jaspel/aturan')).status, 403);
  assert.equal((await api('tanpa', 'GET', '/jaspel/indeks')).status, 403);
  assert.equal((await api('tanpa', 'POST', '/jaspel/aturan', { nama: 'x', peran: [{ peran: 'PELAKSANA', persen: 100 }] })).status, 403);
  assert.equal((await api('tanpa', 'POST', `/jaspel/periode/${ids.periode}/tetapkan`, {})).status, 403);
});

test('validasi aturan: porsi ≠ 100%, peran tidak dikenal, profesi di peran langsung, kolom asing → 400/422', opts, async () => {
  await siapkan();
  const a = await api('admin', 'POST', '/jaspel/aturan', { nama: 'Salah', layanan_id: ids.layanan, peran: [{ peran: 'OPERATOR', persen: 50 }, { peran: 'KEBERSAMAAN', persen: 30 }] });
  assert.equal(a.status, 400);
  assert.match(a.json.error.message, /100%/);
  // Galat skema (Zod) → 422 VALIDATION_ERROR; aturan bisnis → 400
  assert.equal((await api('admin', 'POST', '/jaspel/aturan', { nama: 'Salah', peran: [{ peran: 'DIREKTUR', persen: 100 }] })).status, 422);
  assert.equal((await api('admin', 'POST', '/jaspel/aturan', { nama: 'Salah', peran: [{ peran: 'DPJP', profesi: 'PERAWAT', persen: 100 }] })).status, 400);
  assert.equal((await api('admin', 'POST', '/jaspel/aturan', { nama: 'Salah', peran: [] })).status, 422);
  assert.equal((await api('admin', 'POST', '/jaspel/aturan', { nama: 'Salah', peran: [{ peran: 'PELAKSANA', persen: 100 }], kolom_asing: 1 })).status, 422);
  assert.equal((await api('admin', 'POST', '/jaspel/aturan', { nama: 'Salah', peran: [{ peran: 'PELAKSANA', persen: 100 }], layanan_id: 999999999 })).status, 400);
  assert.equal((await api('admin', 'POST', '/jaspel/simulasi', { gaji_periode_id: ids.periode, persen_dibagi: 150 })).status, 422);
});

test('simulasi → tetapkan → slip memuat JASPEL hasil aturan; Σ = pool; batal → % periode', opts, async () => {
  await siapkan();
  // Aturan khusus layanan uji: operator 60, tim perawat OK 30, kebersamaan 10
  const at = okData(await api('admin', 'POST', '/jaspel/aturan', {
    nama: `Operasi uji ${T}`, layanan_id: ids.layanan,
    peran: [{ peran: 'OPERATOR', persen: 60 }, { peran: 'TIM_UNIT', profesi: 'PERAWAT', persen: 30 }, { peran: 'KEBERSAMAAN', persen: 10 }],
  }));
  ids.aturan.push(at.id);
  assert.equal(at.peran.length, 3);
  // Nilai indeks khusus: perawat satu poin lebih tinggi dari perawat dua
  const ix = okData(await api('admin', 'GET', '/jaspel/indeks'));
  const fKinerja = ix.faktor.find((f) => f.kode === 'KINERJA');
  okData(await api('admin', 'PUT', `/jaspel/indeks/${ids.ns1.pg}`, { nilai: { [fKinerja.id]: 5 } }));
  assert.equal((await api('admin', 'PUT', `/jaspel/indeks/${ids.ns1.pg}`, { nilai: { [fKinerja.id]: -1 } })).status, 422);

  const sim = okData(await api('admin', 'POST', '/jaspel/simulasi', { gaji_periode_id: ids.periode, sumber_pool: 'DITAGIH', persen_dibagi: 80, geser_bulan: 0 }));
  assert.equal(sim.bulan_layanan, `${TAHUN}-03`);
  const tindakanUji = sim.per_aturan.find((x) => x.aturan_id === at.id);
  assert.equal(tindakanUji.tindakan, 2);
  assert.equal(tindakanUji.nominal, 1_600_000);
  const sum = sim.hasil.reduce((a, x) => a + x.total, 0);
  assert.equal(sum + sim.total_tidak_tersalur, sim.total_pool);
  const byPg = (h, id) => h.hasil.find((x) => x.pegawai_id === id);
  assert.equal(byPg(sim, ids.op.pg).langsung, 960_000); // 2 × 1.000.000 × 80% × 60%
  const t1 = byPg(sim, ids.ns1.pg).tim;
  const t2 = byPg(sim, ids.ns2.pg).tim;
  assert.ok(Math.abs(t1 + t2 - 480_000) <= 1, 'tim perawat = 30% pool aturan');
  assert.ok(t1 > t2, 'poin lebih tinggi → bagian tim lebih besar');
  // Simulasi tidak menyimpan
  assert.equal(okData(await api('admin', 'GET', `/jaspel/periode/${ids.periode}`)).distribusi, null);

  // Hitung gaji dulu (perilaku lama: 10% × jasa pelaksana) → DIHITUNG
  okData(await api('admin', 'POST', `/penggajian/periode/${ids.periode}/hitung`));
  const slipLama = await queryOne("SELECT i.nominal FROM gaji_slip s JOIN gaji_slip_item i ON i.slip_id = s.id AND i.komponen_kode = 'JASPEL' WHERE s.periode_id = ? AND s.pegawai_id = ?", [ids.periode, ids.op.pg]);
  assert.equal(Number(slipLama.nominal), 200_000, 'tanpa penetapan → % periode (10% × 2 × 1.000.000)');

  // Tetapkan → periode kembali DRAFT, hitung ulang → JASPEL = hasil aturan
  const tp = okData(await api('admin', 'POST', `/jaspel/periode/${ids.periode}/tetapkan`, { sumber_pool: 'DITAGIH', persen_dibagi: 80, geser_bulan: 0 }));
  assert.equal(tp.hasil.reduce((a, x) => a + x.total, 0) + tp.total_tidak_tersalur, tp.total_pool);
  assert.equal((await queryOne('SELECT status FROM gaji_periode WHERE id = ?', [ids.periode])).status, 'DRAFT');
  okData(await api('admin', 'POST', `/penggajian/periode/${ids.periode}/hitung`));
  const hasilOp = tp.hasil.find((x) => x.pegawai_id === ids.op.pg);
  const slipBaru = await queryOne("SELECT i.nominal, i.nama FROM gaji_slip s JOIN gaji_slip_item i ON i.slip_id = s.id AND i.komponen_kode = 'JASPEL' WHERE s.periode_id = ? AND s.pegawai_id = ?", [ids.periode, ids.op.pg]);
  assert.equal(Number(slipBaru.nominal), hasilOp.total);
  assert.match(slipBaru.nama, /poin/);
  const slipNs = await queryOne("SELECT i.nominal FROM gaji_slip s JOIN gaji_slip_item i ON i.slip_id = s.id AND i.komponen_kode = 'JASPEL' WHERE s.periode_id = ? AND s.pegawai_id = ?", [ids.periode, ids.ns1.pg]);
  assert.equal(Number(slipNs.nominal), tp.hasil.find((x) => x.pegawai_id === ids.ns1.pg).total, 'perawat (bukan pelaksana) kini menerima jasa tim');
  // Jejak audit penetapan
  assert.ok(await queryOne("SELECT id FROM audit_log WHERE entitas = 'jaspel_periode' AND entitas_id = ? ORDER BY id DESC LIMIT 1", [String(ids.periode)]));

  // Sumber DIBAYAR: tidak ada tagihan LUNAS → pool aturan uji 0
  const simBayar = okData(await api('admin', 'POST', '/jaspel/simulasi', { gaji_periode_id: ids.periode, sumber_pool: 'DIBAYAR', persen_dibagi: 80 }));
  assert.equal(simBayar.per_aturan.find((x) => x.aturan_id === at.id), undefined);

  // Periode disetujui → tidak bisa batal/ubah penetapan
  await query("UPDATE gaji_periode SET status = 'DISETUJUI' WHERE id = ?", [ids.periode]);
  assert.equal((await api('admin', 'DELETE', `/jaspel/periode/${ids.periode}/tetapkan`)).status, 409);
  await query("UPDATE gaji_periode SET status = 'DIHITUNG' WHERE id = ?", [ids.periode]);
  okData(await api('admin', 'DELETE', `/jaspel/periode/${ids.periode}/tetapkan`));
  okData(await api('admin', 'POST', `/penggajian/periode/${ids.periode}/hitung`));
  const slipKembali = await queryOne("SELECT i.nominal FROM gaji_slip s JOIN gaji_slip_item i ON i.slip_id = s.id AND i.komponen_kode = 'JASPEL' WHERE s.periode_id = ? AND s.pegawai_id = ?", [ids.periode, ids.op.pg]);
  assert.equal(Number(slipKembali.nominal), 200_000, 'batal penetapan → kembali ke % periode');

  // Hapus aturan (soft) → tidak tampil di daftar
  okData(await api('admin', 'DELETE', `/jaspel/aturan/${at.id}`));
  assert.ok(!okData(await api('admin', 'GET', '/jaspel/aturan')).some((x) => x.id === at.id));
});
