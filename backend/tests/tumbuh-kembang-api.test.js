/**
 * Uji API TUMBUH KEMBANG (migrasi 808) sesuai alur layar RME → KIA & KB → Tumbuh Kembang
 * (frontend features/tumbuh-kembang: GrafikPertumbuhan & SkriningPerkembangan):
 *   pratinjau z-skor (POST /hitung) = hasil simpan · pengukuran dengan koreksi cara ukur · ringkasan pasien
 *   (cara ukur & instrumen yang berlaku) · ubah/hapus · register risiko + CSV · KPSP (butir master & mode ringkas,
 *   KPSP ulang tetap meragukan → penyimpangan) · CHAT · validasi umur instrumen · kurva WHO · master instrumen.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji DB_PASSWORD= node --test tests/tumbuh-kembang-api.test.js
 * Dilewati bila DB tidak terjangkau, memakai port 3306 (DB kerja), atau migrasi 808 belum dijalankan.
 * Data uji berawalan "UTK" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { hitungAntropometri, umurHari } = await import('../src/modules/tumbuh-kembang/zscore.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'tk_instrumen_item'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 808 tidak tersedia' };

const T = `UTK${Date.now().toString().slice(-6)}`;
const ids = { unit: [], pasien: [], kunjungan: [] };
let server;
let base;
let cookie;

after(async () => {
  if (dbOk && server) {
    const del = async (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
    const ps = ids.pasien.length ? ids.pasien : [0];
    await del('DELETE FROM tk_pengukuran WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM tk_skrining WHERE pasien_id IN (?)', [ps]);
    await del("DELETE FROM tk_instrumen_item WHERE jenis = 'KPSP' AND kelompok = '9' AND nomor = 30");
    await del('DELETE FROM satusehat_antrian WHERE kunjungan_id IN (?)', [ids.kunjungan.length ? ids.kunjungan : [0]]);
    await del('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan.length ? ids.kunjungan : [0]]);
    await del('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ps]);
    await del('DELETE FROM pasien WHERE id IN (?)', [ps]);
    await del('DELETE FROM unit WHERE id IN (?)', [ids.unit.length ? ids.unit : [0]]);
  }
  server?.close();
  await pool.end();
});

const api = async (method, path, body) => {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const teks = await r.text();
  let json = null;
  try {
    json = JSON.parse(teks);
  } catch {
    json = null;
  }
  return { status: r.status, json, teks, type: r.headers.get('content-type') };
};

const p2 = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const mundurHari = (n) => fmt(new Date(Date.now() - n * 86_400_000));
const ctx = {};

async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  const u = await query('INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, ?)', [T, `Poli Anak Uji ${T}`, 'POLI']);
  ids.unit.push(u.insertId);
  ctx.lahirAnak = mundurHari(25 * 30 + 12); // ± 25 bulan
  ctx.lahirBayi = mundurHari(118); // ± 3 bln 27 hari → KPSP dibulatkan 4 bln → kelompok 3
  const a = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nama_ibu, alamat) VALUES (?, 'AN. SITI UJI TUMBUH', 'P', ?, 'NY. UJI', 'Jl. Uji 1')", [`${T}A`.slice(-12), ctx.lahirAnak]);
  const b = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nama_ibu) VALUES (?, 'BY. BUDI UJI TUMBUH', 'L', ?, 'NY. UJI')", [`${T}B`.slice(-12), ctx.lahirBayi]);
  ids.pasien.push(a.insertId, b.insertId);
  ctx.anak = a.insertId;
  ctx.bayi = b.insertId;
  const dokter = await queryOne("SELECT id FROM nakes WHERE profesi IN ('DOKTER','DOKTER_SPESIALIS') AND aktif = 1 ORDER BY id LIMIT 1");
  const umum = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  const k = await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai) VALUES (?, ?, 'RJ', ?, ?, ?, 'DILAYANI', NOW(), NOW())",
    [`${T}-RJ`, ctx.anak, u.insertId, dokter.id, umum.id],
  );
  ids.kunjungan.push(k.insertId);
  ctx.kid = k.insertId;
  ctx.hariIni = fmt(new Date());
}

test('Pengukuran: pratinjau = simpan, koreksi −0,7 cm, ringkasan pasien, ubah & validasi', opts, async () => {
  await siapkan();
  // validasi: tanpa hasil ukur, PB tanpa cara ukur, tanggal masa depan
  let r = await api('POST', '/tumbuh-kembang/pengukuran', { pasien_id: ctx.anak, tanggal: ctx.hariIni });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.bb_kg);
  r = await api('POST', '/tumbuh-kembang/pengukuran', { pasien_id: ctx.anak, tanggal: ctx.hariIni, pb_tb_cm: 86 });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.cara_ukur);
  r = await api('POST', '/tumbuh-kembang/pengukuran', { pasien_id: ctx.anak, tanggal: mundurHari(-2), bb_kg: 11 });
  assert.equal(r.status, 422);
  r = await api('POST', '/tumbuh-kembang/pengukuran', { pasien_id: ctx.anak, tanggal: fmt(new Date(Date.parse(ctx.lahirAnak) - 5 * 86_400_000)), bb_kg: 3 });
  assert.equal(r.status, 422);

  const isi = { bb_kg: 11.2, pb_tb_cm: 86.4, cara_ukur: 'TERLENTANG', lk_cm: 47.5, lila_cm: 15.2 };
  const pra = await api('POST', '/tumbuh-kembang/hitung', { pasien_id: ctx.anak, tanggal: ctx.hariIni, ...isi });
  assert.equal(pra.status, 200, pra.teks);
  const harap = hitungAntropometri({ jenis_kelamin: 'P', umur_hari: umurHari(ctx.lahirAnak, ctx.hariIni), ...isi });
  assert.equal(pra.json.data.koreksi_cm, -0.7);
  assert.equal(pra.json.data.indikator.tb_u.z, harap.indikator.tb_u.z);

  r = await api('POST', '/tumbuh-kembang/pengukuran', { pasien_id: ctx.anak, kunjungan_id: ctx.kid, tanggal: ctx.hariIni, ...isi, catatan: 'uji' });
  assert.equal(r.status, 201, r.teks);
  const u = r.json.data;
  ctx.ukur1 = u.id;
  assert.equal(u.standar, 'WHO2006');
  assert.equal(u.pb_tb_koreksi_cm, 85.7);
  for (const k of ['bb_u', 'tb_u', 'bb_tb', 'imt_u', 'lk_u', 'lila_u']) assert.equal(u[`z_${k}`], harap.indikator[k]?.z ?? null, `z_${k}`);
  assert.equal(u.kat_tb_u, harap.indikator.tb_u.kategori.kode);
  assert.equal(u.indikator.bb_u.z, harap.indikator.bb_u.z);
  assert.ok(u.peringatan.some((p) => p.includes('−0,7')));

  // kunjungan pasien lain ditolak
  r = await api('POST', '/tumbuh-kembang/pengukuran', { pasien_id: ctx.bayi, kunjungan_id: ctx.kid, tanggal: ctx.hariIni, bb_kg: 6 });
  assert.equal(r.status, 422);

  // ubah BB → z BB/U & BB/TB dihitung ulang
  r = await api('PATCH', `/tumbuh-kembang/pengukuran/${ctx.ukur1}`, { bb_kg: 9.0 });
  assert.equal(r.status, 200, r.teks);
  const h2 = hitungAntropometri({ jenis_kelamin: 'P', umur_hari: umurHari(ctx.lahirAnak, ctx.hariIni), ...isi, bb_kg: 9.0 });
  assert.equal(r.json.data.z_bb_u, h2.indikator.bb_u.z);
  assert.equal(r.json.data.z_bb_tb, h2.indikator.bb_tb.z);
  assert.equal(r.json.data.catatan, 'uji');
  assert.equal(r.json.data.wasting, h2.status.wasting ? 1 : 0);

  // ringkasan pasien
  r = await api('GET', `/tumbuh-kembang/pasien/${ctx.anak}`);
  assert.equal(r.status, 200, r.teks);
  const d = r.json.data;
  assert.equal(d.pasien.jenis_kelamin, 'P');
  assert.equal(d.cara_ukur_disarankan, 'BERDIRI');
  assert.equal(d.pengukuran.length, 1);
  assert.ok(d.skrining_berlaku.some((s) => s.jenis === 'CHAT'));
  assert.equal(d.skrining_berlaku.find((s) => s.jenis === 'KPSP').kelompok, '24');
});

test('Register risiko (stunting) + CSV, hapus pengukuran', opts, async () => {
  await siapkan();
  // Anak sangat pendek 3 bulan lalu → stunting
  const tgl = mundurHari(90);
  let r = await api('POST', '/tumbuh-kembang/pengukuran', { pasien_id: ctx.anak, tanggal: tgl, bb_kg: 8.1, pb_tb_cm: 72.5, cara_ukur: 'TERLENTANG' });
  assert.equal(r.status, 201, r.teks);
  assert.equal(r.json.data.stunting, 1);
  ctx.ukurPendek = r.json.data.id;

  r = await api('GET', `/tumbuh-kembang/register?dari=${mundurHari(120)}&sampai=${ctx.hariIni}&kategori=STUNTING&q=${encodeURIComponent('SITI UJI TUMBUH')}`);
  assert.equal(r.status, 200, r.teks);
  assert.ok(r.json.data.rows.some((x) => x.id === ctx.ukurPendek));
  assert.ok(r.json.data.rekap.stunting >= 1);
  assert.ok(r.json.meta.total >= 1);

  r = await api('GET', `/tumbuh-kembang/register?dari=${mundurHari(120)}&sampai=${ctx.hariIni}&kategori=STUNTING&format=csv&q=${encodeURIComponent('SITI UJI TUMBUH')}`);
  assert.equal(r.status, 200);
  assert.match(r.type, /text\/csv/);
  assert.match(r.teks, /Kategori PB-TB\/U/);
  assert.match(r.teks, /AN\. SITI UJI TUMBUH/);
  assert.match(r.teks, /Sangat pendek|Pendek/);

  r = await api('GET', '/tumbuh-kembang/register?dari=2026-02-01&sampai=2025-01-01');
  assert.equal(r.status, 400);

  r = await api('DELETE', `/tumbuh-kembang/pengukuran/${ctx.ukurPendek}`, { alasan: 'salah input uji' });
  assert.equal(r.status, 200);
  r = await api('GET', `/tumbuh-kembang/pasien/${ctx.anak}/pengukuran`);
  assert.ok(!r.json.data.some((x) => x.id === ctx.ukurPendek));
  r = await api('GET', `/tumbuh-kembang/pengukuran/${ctx.ukurPendek}`);
  assert.equal(r.status, 404);
});

test('Skrining: KPSP butir master (3 bln) & ulang meragukan, KPSP ringkas, CHAT, validasi umur', opts, async () => {
  await siapkan();
  const it = await api('GET', '/tumbuh-kembang/instrumen?jenis=KPSP&kelompok=3');
  assert.equal(it.status, 200);
  assert.equal(it.json.data.length, 10);
  const jawab = (nYa) => Object.fromEntries(it.json.data.map((x, i) => [String(x.nomor), i < nYa]));

  // belum lengkap → 422
  let r = await api('POST', '/tumbuh-kembang/skrining', { pasien_id: ctx.bayi, tanggal: ctx.hariIni, jenis: 'KPSP', jawaban: { 1: true } });
  assert.equal(r.status, 422);
  // meragukan 3 minggu lalu, lalu ulang hari ini tetap meragukan → penyimpangan
  r = await api('POST', '/tumbuh-kembang/skrining', { pasien_id: ctx.bayi, tanggal: mundurHari(14), jenis: 'KPSP', jawaban: jawab(8) });
  assert.equal(r.status, 201, r.teks);
  assert.equal(r.json.data.kelompok, '3');
  assert.equal(r.json.data.hasil, 'MERAGUKAN');
  assert.equal(r.json.data.skor, 8);
  assert.ok(r.json.data.tindak_lanjut.includes('2 minggu'));
  r = await api('POST', '/tumbuh-kembang/skrining', { pasien_id: ctx.bayi, tanggal: ctx.hariIni, jenis: 'KPSP', jawaban: jawab(7), tindak_lanjut: 'Rujuk RS tumbuh kembang' });
  assert.equal(r.status, 201, r.teks);
  assert.equal(r.json.data.hasil, 'PENYIMPANGAN');
  assert.equal(r.json.data.rujuk, 1);
  assert.equal(r.json.data.rincian.ulang_tetap_meragukan, true);
  assert.equal(r.json.data.tindak_lanjut, 'Rujuk RS tumbuh kembang');
  const sid = r.json.data.id;
  // ubah jawaban → semua Ya → sesuai, tindak lanjut otomatis
  r = await api('PATCH', `/tumbuh-kembang/skrining/${sid}`, { jawaban: jawab(10) });
  assert.equal(r.status, 200, r.teks);
  assert.equal(r.json.data.hasil, 'SESUAI');
  assert.equal(r.json.data.rujuk, 0);
  assert.ok(r.json.data.tindak_lanjut.includes('pujian'));

  // KPSP anak 25 bln → kelompok 24 belum ada butir → mode ringkas
  r = await api('POST', '/tumbuh-kembang/skrining', { pasien_id: ctx.anak, kunjungan_id: ctx.kid, tanggal: ctx.hariIni, jenis: 'KPSP', jawaban: { jumlah_ya: 9 } });
  assert.equal(r.status, 201, r.teks);
  assert.equal(r.json.data.kelompok, '24');
  assert.equal(r.json.data.hasil, 'SESUAI');
  assert.equal(r.json.data.rincian.mode, 'RINGKAS');
  // kelompok lebih muda (anak datang dengan keluhan) boleh; lebih tua ditolak
  r = await api('POST', '/tumbuh-kembang/skrining', { pasien_id: ctx.anak, tanggal: ctx.hariIni, jenis: 'KPSP', kelompok: '21', jawaban: { jumlah_ya: 6 } });
  assert.equal(r.status, 201, r.teks);
  assert.equal(r.json.data.kelompok, '21');
  r = await api('POST', '/tumbuh-kembang/skrining', { pasien_id: ctx.anak, tanggal: ctx.hariIni, jenis: 'KPSP', kelompok: '30', jawaban: { jumlah_ya: 9 } });
  assert.equal(r.status, 422);

  // CHAT (18–36 bln): risiko tinggi
  const chat = Object.fromEntries(['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9', 'B1', 'B2', 'B3', 'B4', 'B5'].map((k) => [k, !['A5', 'A7', 'B2', 'B3', 'B4'].includes(k)]));
  r = await api('POST', '/tumbuh-kembang/skrining', { pasien_id: ctx.anak, tanggal: ctx.hariIni, jenis: 'CHAT', jawaban: chat });
  assert.equal(r.status, 201, r.teks);
  assert.equal(r.json.data.hasil, 'RISIKO_TINGGI');
  assert.equal(r.json.data.hasil_label, 'Risiko tinggi autis');

  // TDL hanya 36–72 bulan; CHAT pada bayi 3 bulan ditolak
  r = await api('POST', '/tumbuh-kembang/skrining', { pasien_id: ctx.anak, tanggal: ctx.hariIni, jenis: 'TDL', jawaban: { kanan: 3, kiri: 3 } });
  assert.equal(r.status, 422);
  assert.match(r.json.error.details.jenis, /36–72/);
  // TDD 12–24 bln untuk anak 25 bln → kelompok 24-36
  const tdd = await api('GET', '/tumbuh-kembang/instrumen?jenis=TDD&kelompok=24-36');
  assert.equal(tdd.json.data.length, 3);
  r = await api('POST', '/tumbuh-kembang/skrining', { pasien_id: ctx.anak, tanggal: ctx.hariIni, jenis: 'TDD', jawaban: { 1: true, 2: true, 3: false } });
  assert.equal(r.status, 201, r.teks);
  assert.equal(r.json.data.kelompok, '24-36');
  assert.equal(r.json.data.hasil, 'KEMUNGKINAN_GANGGUAN');

  r = await api('GET', `/tumbuh-kembang/pasien/${ctx.anak}/skrining`);
  assert.equal(r.status, 200);
  assert.ok(r.json.data.length >= 4);
  r = await api('DELETE', `/tumbuh-kembang/skrining/${sid}`, { alasan: 'x' });
  assert.equal(r.status, 422, 'alasan minimal 3 karakter');
  r = await api('DELETE', `/tumbuh-kembang/skrining/${sid}`, { alasan: 'uji hapus' });
  assert.equal(r.status, 200);
});

test('Kurva WHO, referensi & master instrumen', opts, async () => {
  await siapkan();
  let r = await api('GET', '/tumbuh-kembang/kurva?indikator=tb_u&jk=P&sampai_bulan=120');
  assert.equal(r.status, 200);
  assert.equal(r.json.data.x, 'bulan');
  assert.equal(r.json.data.titik.at(-1).x, 120);
  r = await api('GET', '/tumbuh-kembang/kurva?indikator=bb_tb&jk=L&ukur=TB');
  assert.equal(r.json.data.titik[0].x, 65);
  r = await api('GET', '/tumbuh-kembang/kurva?indikator=xx&jk=L');
  assert.equal(r.status, 422);
  r = await api('GET', '/tumbuh-kembang/referensi');
  assert.equal(r.status, 200);
  assert.ok(r.json.data.kategori['bb_tb.BALITA']);
  assert.deepEqual(r.json.data.skrining.jadwal_kpsp.slice(0, 3), [3, 6, 9]);
  // master instrumen (admin = master.kelola)
  r = await api('POST', '/tumbuh-kembang/instrumen', { jenis: 'KPSP', kelompok: '9', nomor: 30, teks: 'Butir uji', domain: 'GERAK_HALUS', sampel: true });
  assert.equal(r.status, 200, r.teks);
  assert.equal(r.json.data.teks, 'Butir uji');
  r = await api('POST', '/tumbuh-kembang/instrumen', { jenis: 'KPSP', kelompok: '9', nomor: 30, teks: 'Butir uji diubah', domain: 'GERAK_HALUS', aktif: false });
  assert.equal(r.json.data.aktif, 0);
  r = await api('POST', '/tumbuh-kembang/instrumen', { jenis: 'KPSP', kelompok: '10', nomor: 1, teks: 'x', domain: 'GERAK_HALUS' });
  assert.equal(r.status, 422);
});

test('Router portal orang tua (dipasang modul portal): data anak sendiri tanpa data internal', opts, async () => {
  await siapkan();
  const express = (await import('express')).default;
  const { portalTumbuhKembangRouter } = await import('../src/modules/tumbuh-kembang/portal.js');
  const app = express();
  app.use((req, _res, next) => {
    req.portal = { pasienId: ctx.anak };
    next();
  });
  app.use('/tumbuh-kembang', portalTumbuhKembangRouter);
  const srv = app.listen(0);
  await new Promise((r) => srv.once('listening', r));
  try {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/tumbuh-kembang`).then((x) => x.json());
    assert.equal(r.success, true);
    assert.equal(r.data.pasien.jenis_kelamin, 'P');
    assert.ok(r.data.pengukuran.length >= 1);
    assert.equal(r.data.pengukuran[0].catatan, undefined, 'catatan internal tidak dikirim');
    assert.equal(r.data.pengukuran[0].dicatat_nama, undefined);
    assert.ok(r.data.pengukuran[0].indikator.bb_u);
    assert.ok(r.data.skrining.every((s) => s.jawaban === undefined));
    const k = await fetch(`http://127.0.0.1:${srv.address().port}/tumbuh-kembang/kurva?indikator=bb_u&jk=P`).then((x) => x.json());
    assert.equal(k.data.titik.at(-1).x, 60);
  } finally {
    srv.close();
  }
});
