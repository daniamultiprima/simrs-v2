/**
 * Uji regresi audit klinis (RME, rawat inap, visite, consent, askep, pathway) — E2E dalam proses
 * terhadap DB UJI.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji_xxx node --test tests/klinis-audit-a.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIKAA".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { onEvent } = await import('../src/core/events.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

const T = Date.now().toString().slice(-7);
const ids = { pasien: [], kunjungan: [] };
let server;
let base;
const cookies = {};
let siap = null;

const selesaiEvents = [];
onEvent('kunjungan.selesai', (p) => selesaiEvents.push(p));

async function pasienBaru(nama, extra = '') {
  const id = (await query(`INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir${extra ? ', is_rahasia' : ''}) VALUES (?, ?, 'L', '1980-05-05'${extra ? ', 1' : ''})`, [`A${T}${ids.pasien.length}`, nama])).insertId;
  ids.pasien.push(id);
  return id;
}
async function kunjungan(pasienId, { jenis = 'RI', status = 'DILAYANI', unit = ids.unitRi, extra = {} } = {}) {
  const cols = { no_registrasi: `UJIKAA-${T}-${ids.kunjungan.length}`, pasien_id: pasienId, jenis, unit_id: unit, dokter_id: ids.dokter, penjamin_id: ids.penjamin, status, waktu_daftar: '2026-01-01 08:00:00', waktu_mulai: '2026-01-01 08:00:00', ...extra };
  const id = (await query(`INSERT INTO kunjungan (${Object.keys(cols).join(', ')}) VALUES (${Object.keys(cols).map(() => '?').join(', ')})`, Object.values(cols))).insertId;
  ids.kunjungan.push(id);
  return id;
}

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi, peran_id FROM pengguna WHERE username = 'admin'");
  const sign = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi ?? 0, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  cookies.admin = sign(admin);

  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.kelas = (await queryOne('SELECT id FROM kelas ORDER BY id LIMIT 1')).id;
  ids.unitRi = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Ruang Uji KAA', 'RAWAT_INAP')", [`UJIKAA${T}`])).insertId;
  ids.unitIgd = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'IGD Uji KAA', 'IGD')", [`UJIKAAG${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'dr. Uji KAA', 'DOKTER')", [`UJIKAA-D${T}`])).insertId;
  ids.perawat = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'Ns. Uji KAA', 'PERAWAT')", [`UJIKAA-P${T}`])).insertId;
  ids.kamar = (await query("INSERT INTO kamar (unit_id, kelas_id, kode, nama, tarif_harian) VALUES (?, ?, ?, 'Kamar Uji KAA', 100000)", [ids.unitRi, ids.kelas, `KA${T}`])).insertId;
  ids.bed = (await query("INSERT INTO tempat_tidur (kamar_id, kode, status) VALUES (?, 'A1', 'KOSONG')", [ids.kamar])).insertId;

  // Perawat (tertaut nakes PERAWAT) dengan izin penuh — menguji atribusi "dokter" bukan dari akun perawat.
  const perawat = (await query('INSERT INTO pengguna (username, nama, password_hash, peran_id, nakes_id) VALUES (?, ?, ?, ?, ?)', [`ujikaa${T}`, 'Perawat Uji KAA', 'x', admin.peran_id, ids.perawat])).insertId;
  ids.penggunaPerawat = perawat;
  cookies.perawat = sign({ id: perawat, token_versi: 0 });
  // Staf pengaturan tanpa akses rahasia (uji /consent/template/:id).
  ids.peranStaf = (await query("INSERT INTO peran (kode, nama, izin) VALUES (?, 'Staf Uji KAA', JSON_ARRAY('pengaturan.ubah','consent.lihat'))", [`UJIKAA${T}`])).insertId;
  const staf = (await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [`ujikaas${T}`, 'Staf Uji KAA', 'x', ids.peranStaf])).insertId;
  ids.penggunaStaf = staf;
  cookies.staf = sign({ id: staf, token_versi: 0 });

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const ready = () => (siap ??= setup());

const call = (who, method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookies[who], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

after(async () => {
  try {
    if (server) await new Promise((r) => server.close(r));
  } finally {
    await pool.end();
  }
});

test('visite: akun perawat tertaut nakes tidak tercatat sebagai dokter visite', opts, async () => {
  await ready();
  const kid = await kunjungan(await pasienBaru('Pasien Visite KAA'), { extra: { waktu_mulai: '2026-01-01 08:00:00' } });
  const tanpa = await call('perawat', 'POST', `/visite/kunjungan/${kid}`, { peran: 'DPJP_UTAMA' });
  assert.equal(tanpa.status, 422, JSON.stringify(tanpa.json));
  const bukanDokter = await call('perawat', 'POST', `/visite/kunjungan/${kid}`, { nakes_id: ids.perawat, peran: 'DPJP_UTAMA' });
  assert.equal(bukanDokter.status, 422);
  const ok = await call('perawat', 'POST', `/visite/kunjungan/${kid}`, { nakes_id: ids.dokter, peran: 'DPJP_UTAMA' });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal(Number(ok.json.data.nakes_id), ids.dokter);
});

test('consent: pemberi penjelasan wajib dokter, bukan akun perawat', opts, async () => {
  await ready();
  const pid = await pasienBaru('Pasien Consent KAA');
  const kid = await kunjungan(pid);
  const tpl = await queryOne("SELECT id FROM consent_template WHERE jenis = 'INFORMED' AND aktif = 1 ORDER BY id LIMIT 1");
  const tanpa = await call('perawat', 'POST', '/consent', { template_id: tpl.id, pasien_id: pid, kunjungan_id: kid, data: {} });
  assert.equal(tanpa.status, 400, JSON.stringify(tanpa.json));
  const perawat = await call('perawat', 'POST', '/consent', { template_id: tpl.id, pasien_id: pid, kunjungan_id: kid, dokter_id: ids.perawat, data: {} });
  assert.equal(perawat.status, 422);
  const ok = await call('perawat', 'POST', '/consent', { template_id: tpl.id, pasien_id: pid, kunjungan_id: kid, dokter_id: ids.dokter, data: {} });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal(Number(ok.json.data.dokter_id), ids.dokter);
  // Batal mengembalikan dokumen lengkap (dipakai frontend untuk cache detail).
  const batal = await call('admin', 'POST', `/consent/${ok.json.data.id}/batal`, { alasan: 'uji batal' });
  assert.equal(batal.status, 200);
  assert.equal(batal.json.data.status, 'DIBATALKAN');
  assert.equal(batal.json.data.pasien_id, pid);
});

test('consent: /template/:id tidak terkena aturan akses consent ber-id sama (pasien rahasia)', opts, async () => {
  await ready();
  const tpl = await queryOne('SELECT id, nama FROM consent_template ORDER BY id LIMIT 1');
  // Consent ber-id sama dengan id template milik pasien RAHASIA (dibuat bila belum ada; bila sudah ada,
  // pasiennya ditandai rahasia sementara lalu dikembalikan).
  let ada = await queryOne('SELECT c.id, c.pasien_id, p.is_rahasia FROM consent c JOIN pasien p ON p.id = c.pasien_id WHERE c.id = ?', [tpl.id]);
  let dibuat = false;
  if (!ada) {
    const pid = await pasienBaru('Pasien Rahasia KAA', 'rahasia');
    await query("INSERT INTO consent (id, token, template_id, jenis, pasien_id, judul, data, isi_snapshot, created_by) VALUES (?, ?, ?, 'GENERAL', ?, 'uji', '{}', 'uji', ?)", [tpl.id, `${T}`.padEnd(32, 'a'), tpl.id, pid, ids.penggunaStaf]);
    ada = { id: tpl.id, pasien_id: pid, is_rahasia: 1 };
    dibuat = true;
  } else {
    await query('UPDATE pasien SET is_rahasia = 1 WHERE id = ?', [ada.pasien_id]);
  }
  try {
    const r = await call('staf', 'PATCH', `/consent/template/${tpl.id}`, { nama: tpl.nama });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    // Sebaliknya membuka consent pasien rahasia itu tetap ditolak.
    const d = await call('staf', 'GET', `/consent/${tpl.id}`);
    assert.equal(d.status, 403);
  } finally {
    if (dibuat) await query('DELETE FROM consent WHERE id = ?', [tpl.id]);
    else await query('UPDATE pasien SET is_rahasia = ? WHERE id = ?', [ada.is_rahasia ? 1 : 0, ada.pasien_id]);
  }
});

test('diagnosis: menurunkan PRIMER menaikkan sekunder lain (tetap ada diagnosis utama)', opts, async () => {
  await ready();
  const kid = await kunjungan(await pasienBaru('Pasien Dx KAA'));
  const kode = (await query("SELECT kode FROM icd10 WHERE aktif = 1 AND kode NOT REGEXP '^[VWXY]' AND LENGTH(kode) >= 3 ORDER BY kode LIMIT 2")).map((r) => r.kode);
  assert.equal(kode.length, 2);
  const a = await call('admin', 'POST', `/rme/kunjungan/${kid}/diagnosa`, { icd10_kode: kode[0] });
  const b = await call('admin', 'POST', `/rme/kunjungan/${kid}/diagnosa`, { icd10_kode: kode[1] });
  assert.equal(a.json.data.tipe, 'PRIMER');
  assert.equal(b.json.data.tipe, 'SEKUNDER');
  const p = await call('admin', 'PATCH', `/rme/diagnosa/${a.json.data.id}`, { tipe: 'SEKUNDER' });
  assert.equal(p.status, 200);
  const rows = await query('SELECT id, tipe FROM diagnosa WHERE kunjungan_id = ?', [kid]);
  assert.equal(rows.filter((r) => r.tipe === 'PRIMER').length, 1);
  assert.equal(rows.find((r) => r.tipe === 'PRIMER').id, b.json.data.id);
});

test('askep: catatan pada rencana tertutup ditolak; aktifkan ulang tidak boleh duplikat', opts, async () => {
  await ready();
  const kid = await kunjungan(await pasienBaru('Pasien Askep KAA'));
  const map = await queryOne('SELECT diagnosa_kode, luaran_kode, intervensi_kode FROM askep_pemetaan WHERE luaran_kode IS NOT NULL AND intervensi_kode IS NOT NULL LIMIT 1');
  const body = { diagnosa_kode: map.diagnosa_kode, luaran: [{ kode: map.luaran_kode, kriteria: [] }], intervensi: [map.intervensi_kode] };
  const r1 = await call('perawat', 'POST', `/askep/kunjungan/${kid}/rencana`, body);
  assert.equal(r1.status, 201, JSON.stringify(r1.json));
  assert.equal((await call('perawat', 'PATCH', `/askep/rencana/${r1.json.data.id}`, { status: 'TERATASI' })).status, 200);
  const impl = await call('perawat', 'POST', `/askep/rencana/${r1.json.data.id}/implementasi`, { tindakan: 'Observasi' });
  assert.equal(impl.status, 409);
  const r2 = await call('perawat', 'POST', `/askep/kunjungan/${kid}/rencana`, body);
  assert.equal(r2.status, 201);
  const aktifkan = await call('perawat', 'PATCH', `/askep/rencana/${r1.json.data.id}`, { status: 'AKTIF' });
  assert.equal(aktifkan.status, 409);
});

test('pathway: LOS rata-rata laporan tidak berbobot jumlah checklist', opts, async () => {
  await ready();
  const pw = (await query("INSERT INTO pathway (kode, nama, los_target_hari) VALUES (?, 'Pathway Uji KAA', 3)", [`KAA${T}`])).insertId;
  const a1 = (await query("INSERT INTO pathway_aktivitas (pathway_id, hari_ke, kategori, uraian) VALUES (?, 1, 'ASESMEN', 'A1')", [pw])).insertId;
  const a2 = (await query("INSERT INTO pathway_aktivitas (pathway_id, hari_ke, kategori, uraian) VALUES (?, 1, 'EDUKASI', 'A2')", [pw])).insertId;
  const kA = await kunjungan(await pasienBaru('PW A'), { status: 'SELESAI', extra: { waktu_mulai: '2026-02-01 08:00:00', waktu_selesai: '2026-02-03 08:00:00' } }); // LOS 2
  const kB = await kunjungan(await pasienBaru('PW B'), { status: 'SELESAI', extra: { waktu_mulai: '2026-02-01 08:00:00', waktu_selesai: '2026-02-07 08:00:00' } }); // LOS 6
  const ppA = (await query("INSERT INTO pathway_pasien (kunjungan_id, pathway_id, mulai_tanggal) VALUES (?, ?, '2026-02-01')", [kA, pw])).insertId;
  await query("INSERT INTO pathway_pasien (kunjungan_id, pathway_id, mulai_tanggal) VALUES (?, ?, '2026-02-01')", [kB, pw]);
  await query("INSERT INTO pathway_checklist (pathway_pasien_id, aktivitas_id, status) VALUES (?, ?, 'YA'), (?, ?, 'TIDAK')", [ppA, a1, ppA, a2]);
  const r = await call('admin', 'GET', '/pathway/laporan/kepatuhan?dari=2026-02-01&sampai=2026-02-01');
  assert.equal(r.status, 200);
  const it = r.json.data.items.find((x) => x.id === pw);
  assert.equal(it.pasien, 2);
  assert.equal(it.los_rata, 4); // (2 + 6) / 2 — dulu 3,3 karena baris checklist pasien A dihitung dua kali
  assert.equal(it.ya, 1);
  assert.equal(it.tidak, 1);
  // Hari rawat pathway pasien yang sudah pulang berhenti di tanggal pulang.
  const pp = await call('admin', 'GET', `/pathway/kunjungan/${kA}`);
  assert.equal(pp.json.data[0].hari_ke_sekarang, 3);
});

test('admisi RI dari IGD: kunjungan asal ditutup + event kunjungan.selesai terkirim', opts, async () => {
  await ready();
  const pid = await pasienBaru('Pasien Admisi KAA');
  const asal = await kunjungan(pid, { jenis: 'IGD', status: 'TRIASE', unit: ids.unitIgd, extra: { waktu_daftar: '2026-11-01 08:00:00', waktu_mulai: null } });
  selesaiEvents.length = 0;
  const r = await call('admin', 'POST', '/rawat-inap/admit', { kunjungan_asal_id: asal, tempat_tidur_id: ids.bed, dokter_id: ids.dokter, keluhan_utama: 'Observasi febris' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.kunjungan.push(r.json.data.id);
  const k = await queryOne('SELECT status, cara_pulang, waktu_mulai FROM kunjungan WHERE id = ?', [asal]);
  assert.equal(k.status, 'SELESAI');
  assert.equal(k.cara_pulang, 'DIRAWAT');
  assert.ok(k.waktu_mulai);
  await new Promise((res) => setTimeout(res, 50));
  assert.ok(selesaiEvents.some((e) => e.kunjunganId === asal), 'event kunjungan.selesai untuk kunjungan asal');
  // Pindah bed / hitung kamar memakai pemeriksaan akses kunjungan (param :kid) — kunjungan tidak ada → 404 bukan 500.
  const tidakAda = await call('admin', 'POST', '/rawat-inap/999999999/hitung-kamar');
  assert.equal(tidakAda.status, 404);
});

test('TTV: kunjungan terkunci (selesai > 48 jam) tidak bisa dihapus datanya', opts, async () => {
  await ready();
  const kid = await kunjungan(await pasienBaru('Pasien TTV KAA'), { status: 'SELESAI', extra: { waktu_selesai: '2026-01-02 08:00:00' } });
  const id = (await query('INSERT INTO tanda_vital (kunjungan_id, waktu, nadi, created_by) VALUES (?, NOW(), 80, ?)', [kid, ids.penggunaPerawat])).insertId;
  const r = await call('perawat', 'DELETE', `/rme/ttv/${id}`, { alasan: 'uji hapus' });
  assert.equal(r.status, 409, JSON.stringify(r.json));
});
