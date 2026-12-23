/**
 * Uji regresi temuan QA klinis via frontend (RME, rawat inap, bank darah, mutu, rehab medik):
 *  1. Asesmen dari template tanpa isian wajib tidak boleh disimpan KOSONG (422, field `_`).
 *  2. Pulangkan dengan cara pulang "Dirawat Inap" ditolak — rawat inap wajib lewat admisi.
 *  3. Bank darah: filter status AKTIF tetap menampilkan permintaan SELESAI yang transfusinya belum tuntas.
 *  4. IKP: investigasi dengan diagram tulang ikan terisi SEBAGIAN bisa disimpan (zod partialRecord).
 *  5. Rehab medik: catat sesi tanpa layanan/tarif → 422 dengan error per kolom `layanan_id`.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji node --test tests/klinis-qa-frontend.test.js
 *
 * Dilewati otomatis bila DB uji tidak terjangkau. Data uji berawalan "UJIQK" dan dibersihkan di akhir.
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
  await query('SELECT 1 FROM form_template LIMIT 1');
  await query('SELECT 1 FROM darah_transfusi LIMIT 1');
  dbOk = Number(env.DB_PORT) !== 3306; // jangan pernah menguji di database kerja
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

const RUN = `UJIQK${Date.now().toString(36).slice(-5).toUpperCase()}`;
const ids = { kunjungan: [], permintaan: [], ikp: [], program: [] };
let server;
let base;
let cookie;
let admin;
let ready = null;

async function setup() {
  const { createApp } = await import('../src/app.js');
  admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Ruang Uji QA Klinis', 'POLI')", [RUN])).insertId;
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI QK', 'L', '1980-01-01')", [`QK${Date.now().toString().slice(-9)}`])).insertId;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (ready ??= setup());

async function kunjungan(jenis = 'RJ') {
  const id = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, ?, ?, ?, 'DILAYANI', NOW() - INTERVAL 1 HOUR)",
    [`${RUN}-${ids.kunjungan.length}`, ids.pasien, jenis, ids.unit, ids.penjamin],
  )).insertId;
  ids.kunjungan.push(id);
  return id;
}

async function api(method, path, body) {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
}

after(async () => {
  try {
    if (dbOk && ids.unit) {
      const del = (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
      if (ids.program.length) {
        await del('DELETE FROM kfr_sesi WHERE program_id IN (?)', [ids.program]);
        await del('DELETE FROM kfr_program WHERE id IN (?)', [ids.program]);
      }
      if (ids.permintaan.length) {
        await del('DELETE FROM darah_transfusi WHERE permintaan_id IN (?)', [ids.permintaan]);
        await del('DELETE FROM darah_crossmatch WHERE permintaan_id IN (?)', [ids.permintaan]);
        await del('DELETE FROM darah_kantong WHERE no_kantong LIKE ?', [`${RUN}%`]);
        await del('DELETE FROM darah_permintaan WHERE id IN (?)', [ids.permintaan]);
      }
      if (ids.ikp.length) await del('DELETE FROM ikp WHERE id IN (?)', [ids.ikp]);
      if (ids.kunjungan.length) {
        await del('DELETE FROM asesmen WHERE kunjungan_id IN (?)', [ids.kunjungan]);
        await del('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [ids.kunjungan]);
        await del('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [ids.kunjungan]);
        await del('DELETE FROM tindakan WHERE kunjungan_id IN (?)', [ids.kunjungan]);
        await del('DELETE FROM kunjungan_waktu WHERE kunjungan_id IN (?)', [ids.kunjungan]);
        await del('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
      }
      await del('DELETE FROM akses_rm_log WHERE pasien_id = ?', [ids.pasien]);
      await del('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
      await del('DELETE FROM unit WHERE id = ?', [ids.unit]);
    }
  } finally {
    server?.close();
    await pool?.end();
  }
});

test('Asesmen: formulir tanpa isian wajib tidak bisa disimpan kosong', opts, async () => {
  await siap();
  const kid = await kunjungan('RJ');
  const tpl = await queryOne("SELECT id, skema FROM form_template WHERE kode = 'ASESMEN_AWAL_KEPERAWATAN'");
  assert.ok(tpl, 'template ASESMEN_AWAL_KEPERAWATAN ada');
  const kosong = await api('POST', `/rme/kunjungan/${kid}/asesmen`, { template_id: tpl.id, data: {} });
  assert.equal(kosong.status, 422, JSON.stringify(kosong.json));
  assert.ok(kosong.json.error.details._, 'pesan "Isi minimal satu isian formulir"');
  // Satu isian saja sudah cukup.
  const skema = typeof tpl.skema === 'string' ? JSON.parse(tpl.skema) : tpl.skema;
  const f = skema.sections.flatMap((s) => s.fields).find((x) => ['text', 'textarea'].includes(x.type) && !x.showIf);
  const isi = await api('POST', `/rme/kunjungan/${kid}/asesmen`, { template_id: tpl.id, data: { [f.key]: 'Uji QA' } });
  assert.equal(isi.status, 201, JSON.stringify(isi.json));
});

test('Pulangkan dengan cara "Dirawat Inap" ditolak (wajib lewat admisi rawat inap)', opts, async () => {
  await siap();
  const kid = await kunjungan('RJ');
  const r = await api('POST', `/kunjungan/${kid}/pulang`, { cara_pulang: 'DIRAWAT' });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  assert.match(r.json.error.details.cara_pulang, /Rawat Inapkan/);
  assert.equal((await queryOne('SELECT status FROM kunjungan WHERE id = ?', [kid])).status, 'DILAYANI');
  const ok = await api('POST', `/kunjungan/${kid}/pulang`, { cara_pulang: 'ATAS_PERSETUJUAN' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});

test('Bank darah: filter AKTIF memuat permintaan SELESAI yang transfusinya belum tuntas', opts, async () => {
  await siap();
  const svc = await import('../src/modules/bank-darah/darah.service.js');
  const kid = await kunjungan('RJ');
  const user = { id: admin.id, nakesId: null };
  const cryo = await queryOne("SELECT id FROM darah_komponen WHERE perlu_crossmatch = 0 AND aktif = 1 LIMIT 1");
  assert.ok(cryo, 'ada komponen tanpa crossmatch');
  const { id: pid } = await svc.buatPermintaan({ kunjungan_id: kid, komponen_id: cryo.id, jumlah_kantong: 1, urgensi: 'BIASA', indikasi: 'Uji QA' }, user);
  ids.permintaan.push(pid);
  await svc.periksaGolongan(pid, { golongan: 'O', rhesus: '+' }, user);
  const t = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
  const [k1] = await svc.terimaKantong({ sumber: 'UTD Uji', kantong: [{ no_kantong: `${RUN}1`, komponen_id: cryo.id, golongan: 'O', rhesus: '+', tgl_kedaluwarsa: t, lolos_imltd: true }] }, user);
  await svc.serahKantong(pid, { kantong_id: k1, penerima: 'Perawat Uji', persetujuan_dpjp: false }, user);
  assert.equal((await queryOne('SELECT status FROM darah_permintaan WHERE id = ?', [pid])).status, 'SELESAI');

  const aktif = await svc.listPermintaan({ status: 'AKTIF', q: 'PASIEN UJI QK' });
  assert.ok(aktif.some((r) => r.id === pid), 'transfusi DISERAHKAN → masih tampil di filter Aktif');
  // Transfusi tuntas → tidak lagi muncul di filter Aktif.
  await query("UPDATE darah_transfusi SET status = 'SELESAI' WHERE permintaan_id = ?", [pid]);
  const aktif2 = await svc.listPermintaan({ status: 'AKTIF', q: 'PASIEN UJI QK' });
  assert.ok(!aktif2.some((r) => r.id === pid));
  // Kompatibilitas: daftar status eksplisit tetap berfungsi.
  const selesai = await svc.listPermintaan({ status: 'SELESAI', q: 'PASIEN UJI QK' });
  assert.ok(selesai.some((r) => r.id === pid));
});

test('IKP: investigasi dengan tulang ikan terisi sebagian bisa disimpan', opts, async () => {
  await siap();
  const r = await api('POST', '/mutu/ikp', { jenis: 'KNC', tanggal_insiden: '2026-11-01 08:00:00', unit_id: ids.unit, kronologi: `Uji QA ${RUN}`, dampak: 1, probabilitas: 1 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.ikp.push(r.json.data.id);
  const p = await api('PATCH', `/mutu/ikp/${r.json.data.id}`, { tindak_lanjut: 'Edukasi', rca: { lima_mengapa: ['a'], tulang_ikan: { manusia: 'Tidak didampingi' }, akar_masalah: 'Tanpa pendamping' } });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  const row = await queryOne('SELECT rca FROM ikp WHERE id = ?', [r.json.data.id]);
  const rca = typeof row.rca === 'string' ? JSON.parse(row.rca) : row.rca;
  assert.equal(rca.tulang_ikan.manusia, 'Tidak didampingi');
});

test('Rehab medik: catat sesi tanpa layanan → 422 per kolom layanan_id', opts, async () => {
  await siap();
  const kid = await kunjungan('RJ');
  const c = await api('POST', '/rehab-medik/program', {
    kunjungan_id: kid,
    diagnosis_fungsi: 'Uji QA',
    tujuan_jangka_pendek: 'Mandiri',
    program_terapi: [{ jenis: 'FISIOTERAPI', modalitas: 'Latihan', dosis: null, layanan_id: null }],
    jumlah_sesi_rencana: 4,
  });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  ids.program.push(c.json.data.id);
  const s = await api('POST', `/rehab-medik/program/${c.json.data.id}/sesi`, { kunjungan_id: kid, tindakan: [{ jenis: 'FISIOTERAPI', modalitas: 'Latihan', durasi_menit: null }] });
  assert.equal(s.status, 422, JSON.stringify(s.json));
  assert.match(s.json.error.details.layanan_id, /layanan/i);
});
