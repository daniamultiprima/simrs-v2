/**
 * Uji regresi audit domain PENDAFTARAN / ANTREAN / PORTAL / SURAT — E2E dalam proses terhadap DB UJI.
 *
 *   DB_PORT=3307 DB_NAME=audit_daftar node --test tests/pendaftaran-audit.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIDFT" (dinonaktifkan di akhir).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { formatDate, hariIso } = await import('../src/utils/date.js');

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
const ids = { pasien: [], unit: [], nakes: [], jadwal: [] };
const T = Date.now().toString().slice(-7);
let siap = null;

async function pasienBaru(nama, extra = {}) {
  const id = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nik) VALUES (?, ?, 'L', '1980-05-05', ?)", [`D${T}${ids.pasien.length}`, nama, extra.nik ?? null])).insertId;
  ids.pasien.push(id);
  return id;
}
async function unitBaru(jenis, nama) {
  const id = (await query('INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, ?, ?, ?)', [`UJIDFT${T}${ids.unit.length}`, nama, jenis, 'Q'])).insertId;
  ids.unit.push(id);
  return id;
}
async function dokterBaru(nama, profesi = 'DOKTER') {
  const id = (await query('INSERT INTO nakes (kode, nama, profesi) VALUES (?, ?, ?)', [`UJIDFT${T}${ids.nakes.length}`, nama, profesi])).insertId;
  ids.nakes.push(id);
  return id;
}
async function jadwalBaru(nakesId, unitId, mulai, selesai, kuota) {
  const id = (await query('INSERT INTO jadwal_dokter (nakes_id, unit_id, hari, jam_mulai, jam_selesai, kuota, kuota_jkn) VALUES (?, ?, ?, ?, ?, ?, 0)', [nakesId, unitId, hariIso(), mulai, selesai, kuota])).insertId;
  ids.jadwal.push(id);
  return id;
}

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.poliA = await unitBaru('POLI', 'Poli Uji DFT A');
  ids.poliB = await unitBaru('POLI', 'Poli Uji DFT B');
  ids.igd = (await queryOne("SELECT id FROM unit WHERE jenis = 'IGD' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1"))?.id ?? (await unitBaru('IGD', 'IGD Uji DFT'));
  // Dokter 1: dua sesi hari ini (kuota 1 + 1) → total kuota 2.
  ids.dr1 = await dokterBaru('UJI DFT SATU');
  await jadwalBaru(ids.dr1, ids.poliA, '00:00:00', '12:00:00', 1);
  await jadwalBaru(ids.dr1, ids.poliA, '12:00:00', '23:59:59', 1);
  // Dokter 2: hari ini dicatat CUTI di semua poli.
  ids.dr2 = await dokterBaru('UJI DFT DUA');
  await jadwalBaru(ids.dr2, ids.poliA, '00:00:00', '23:59:59', 10);
  await query("INSERT INTO dokter_kehadiran (nakes_id, unit_id, tanggal, status) VALUES (?, 0, ?, 'CUTI')", [ids.dr2, formatDate()]);
  // Dokter 3: poli B, sesi sangat singkat sesudah tengah malam (sudah lewat) — untuk anjungan.
  ids.dr3 = await dokterBaru('UJI DFT TIGA');
  await jadwalBaru(ids.dr3, ids.poliB, '00:00:00', '00:00:01', 10);
  ids.perawat = await dokterBaru('UJI DFT PERAWAT', 'PERAWAT');
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));
const daftarRj = (pasienId, extra = {}) =>
  call('POST', '/kunjungan', { pasien_id: pasienId, jenis: 'RJ', unit_id: ids.poliA, dokter_id: ids.dr1, penjamin_id: ids.penjamin, ...extra });

after(async () => {
  if (dbOk && ids.jadwal.length) {
    // Nonaktifkan master uji agar tidak muncul di layar anjungan / uji lain.
    await query('UPDATE jadwal_dokter SET aktif = 0 WHERE id IN (?)', [ids.jadwal]);
    await query('UPDATE unit SET aktif = 0 WHERE id IN (?)', [ids.unit.length ? ids.unit : [0]]);
    await query('UPDATE nakes SET aktif = 0 WHERE id IN (?)', [ids.nakes]);
    await query('DELETE FROM dokter_kehadiran WHERE nakes_id IN (?)', [ids.nakes]);
  }
  server?.close();
  await pool.end();
});

// ---------------------------------------------------------------------------------
test('Kuota dokter = jumlah semua sesi hari itu; sisa di layanan anjungan konsisten', opts, async () => {
  await ready();
  const r1 = await daftarRj(await pasienBaru('UJI DFT KUOTA SATU'));
  assert.equal(r1.status, 201, JSON.stringify(r1.json));
  // Dulu hanya kuota sesi pertama (1) yang dipakai → pendaftar ke-2 ditolak padahal sesi kedua kosong.
  const r2 = await daftarRj(await pasienBaru('UJI DFT KUOTA DUA'));
  assert.equal(r2.status, 201, JSON.stringify(r2.json));
  const r3 = await daftarRj(await pasienBaru('UJI DFT KUOTA TIGA'));
  assert.equal(r3.status, 409, 'kuota total 2 sudah penuh');
  const lay = await call('GET', '/antrean/publik/layanan');
  const poli = lay.json.data.find((p) => p.unit_id === ids.poliA);
  const sesi = poli.dokter.filter((d) => d.nakes_id === ids.dr1);
  assert.equal(sesi.length, 2);
  assert.ok(sesi.every((d) => d.sisa === 0));
});

test('Dokter CUTI (modul visite): tidak ditawarkan & tidak menerima antrean kecuali di luar jadwal', opts, async () => {
  await ready();
  const lay = await call('GET', '/antrean/publik/layanan');
  const poli = lay.json.data.find((p) => p.unit_id === ids.poliA);
  assert.ok(!poli.dokter.some((d) => d.nakes_id === ids.dr2), 'dokter cuti disembunyikan');
  const pid = await pasienBaru('UJI DFT CUTI');
  const tolak = await daftarRj(pid, { dokter_id: ids.dr2 });
  assert.equal(tolak.status, 409, JSON.stringify(tolak.json));
  assert.match(tolak.json.error.message, /cuti/i);
  const kiosk = await call('POST', '/antrean/publik/ambil', { jenis: 'POLI', unit_id: ids.poliA, nakes_id: ids.dr2 });
  assert.equal(kiosk.status, 409);
  const luar = await daftarRj(pid, { dokter_id: ids.dr2, abaikan_kuota: true });
  assert.equal(luar.status, 201, 'petugas tetap bisa mendaftarkan di luar jadwal');
});

test('Anjungan: sesi praktik yang sudah lewat ditandai tutup & tidak menerbitkan nomor', opts, async () => {
  await ready();
  const lay = await call('GET', '/antrean/publik/layanan');
  const d = lay.json.data.find((p) => p.unit_id === ids.poliB)?.dokter.find((x) => x.nakes_id === ids.dr3);
  assert.equal(d?.sudah_tutup, true);
  const r = await call('POST', '/antrean/publik/ambil', { jenis: 'POLI', unit_id: ids.poliB, nakes_id: ids.dr3 });
  assert.equal(r.status, 409, JSON.stringify(r.json));
});

test('Antrean poli milik kunjungan aktif tidak bisa dibatalkan sendiri; batal kunjungan ikut membatalkan', opts, async () => {
  await ready();
  const pid = await pasienBaru('UJI DFT BATAL');
  const k = await daftarRj(pid, { abaikan_kuota: true });
  assert.equal(k.status, 201, JSON.stringify(k.json));
  const aid = k.json.data.antrean.id;
  const tolak = await call('POST', `/antrean/${aid}/batal`, {});
  assert.equal(tolak.status, 409);
  const b = await call('POST', `/kunjungan/${k.json.data.id}/batal`, { alasan: 'salah daftar' });
  assert.equal(b.status, 200, JSON.stringify(b.json));
  assert.equal((await queryOne('SELECT status FROM antrean WHERE id = ?', [aid])).status, 'BATAL');
  // Kunjungan pertama yang dibatalkan (salah daftar) tidak membuat kunjungan berikutnya tercatat "pasien lama".
  const ulang = await daftarRj(pid, { abaikan_kuota: true });
  assert.equal(ulang.status, 201, JSON.stringify(ulang.json));
  assert.equal(ulang.json.data.is_pasien_baru, 1);
});

test('Tiket antrean poli tidak dapat dipakai untuk pendaftaran IGD', opts, async () => {
  await ready();
  const tiket = await call('POST', '/antrean', { jenis: 'POLI', unit_id: ids.poliA, abaikan_kuota: true });
  assert.equal(tiket.status, 201, JSON.stringify(tiket.json));
  const r = await call('POST', '/kunjungan', { pasien_id: await pasienBaru('UJI DFT IGD'), jenis: 'IGD', unit_id: ids.igd, penjamin_id: ids.penjamin, antrean_id: tiket.json.data.id });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal((await queryOne('SELECT kunjungan_id FROM antrean WHERE id = ?', [tiket.json.data.id])).kunjungan_id, null);
});

test('Ubah kunjungan RJ: pindah poli memindahkan nomor antrean; dokter RJ tidak boleh dikosongkan', opts, async () => {
  await ready();
  const k = await daftarRj(await pasienBaru('UJI DFT PINDAH'), { abaikan_kuota: true });
  assert.equal(k.status, 201);
  const lama = k.json.data.antrean.id;
  const kosong = await call('PATCH', `/kunjungan/${k.json.data.id}`, { dokter_id: null });
  assert.equal(kosong.status, 422);
  const perawat = await call('PATCH', `/kunjungan/${k.json.data.id}`, { dokter_id: ids.perawat });
  assert.equal(perawat.status, 400, 'dokter harus profesi dokter');
  const u = await call('PATCH', `/kunjungan/${k.json.data.id}`, { unit_id: ids.poliB, dokter_id: ids.dr3 });
  assert.equal(u.status, 200, JSON.stringify(u.json));
  assert.equal((await queryOne('SELECT status FROM antrean WHERE id = ?', [lama])).status, 'BATAL');
  const baru = await queryOne("SELECT unit_id, nakes_id, status FROM antrean WHERE kunjungan_id = ? AND jenis = 'POLI' AND status <> 'BATAL'", [k.json.data.id]);
  assert.equal(baru.unit_id, ids.poliB);
  assert.equal(baru.nakes_id, ids.dr3);
});

test('Portal OTP: jeda kirim ulang berlaku sama untuk identitas tak terdaftar (tanpa enumerasi)', opts, async () => {
  await ready();
  const { mintaOtp } = await import('../src/modules/portal/portal.auth.js');
  const identitas = `9${T}1`;
  await mintaOtp({ identitas, tanggal_lahir: '1901-01-01' }, { ip: `10.9.${T % 200}.1` });
  await assert.rejects(() => mintaOtp({ identitas, tanggal_lahir: '1901-01-01' }, { ip: `10.9.${T % 200}.2` }), (e) => e.status === 429);
});

test('Ubah pasien: NIK keluarga/penanggung jawab tidak hilang saat form tidak mengirim NIK kontak', opts, async () => {
  await ready();
  const pid = await pasienBaru('UJI DFT KONTAK');
  await query("INSERT INTO pasien_kontak (pasien_id, nama, hubungan, nik, is_penanggung) VALUES (?, 'BUDI UJI', 'SUAMI', '3271010101900001', 1)", [pid]);
  const r = await call('PATCH', `/pasien/${pid}`, { kontak: [{ nama: 'BUDI UJI', hubungan: 'SUAMI', no_hp: '081234567890', is_penanggung: true }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.kontak[0].nik, '3271010101900001');
});

test('Surat kematian: tidak dobel; dihapus (salah terbit) → status meninggal pasien dipulihkan', opts, async () => {
  await ready();
  const pid = await pasienBaru('UJI DFT SURAT');
  const tgl = formatDate();
  const data = { tanggal_meninggal: tgl, jam_meninggal: '00:00', tempat_meninggal: 'Rumah sakit', sebab_langsung: 'Syok sepsis', sebab_dasar: 'A41.9', cara_kematian: 'Wajar (sakit)' };
  const s = await call('POST', '/surat', { jenis: 'KET_KEMATIAN', pasien_id: pid, dokter_id: ids.dr1, tanggal: tgl, data });
  assert.equal(s.status, 201, JSON.stringify(s.json));
  assert.equal((await queryOne('SELECT is_meninggal FROM pasien WHERE id = ?', [pid])).is_meninggal, 1);
  const dobel = await call('POST', '/surat', { jenis: 'KET_KEMATIAN', pasien_id: pid, dokter_id: ids.dr1, tanggal: tgl, data });
  assert.equal(dobel.status, 409);
  const ttdPerawat = await call('PATCH', `/surat/${s.json.data.id}`, { dokter_id: ids.perawat });
  assert.equal(ttdPerawat.status, 400, 'penanda tangan harus dokter');
  const del = await call('DELETE', `/surat/${s.json.data.id}?alasan=${encodeURIComponent('salah pasien')}`);
  assert.equal(del.status, 200, JSON.stringify(del.json));
  const p = await queryOne('SELECT is_meninggal, tanggal_meninggal FROM pasien WHERE id = ?', [pid]);
  assert.equal(p.is_meninggal, 0);
  assert.equal(p.tanggal_meninggal, null);
});

test('Master jadwal dokter: hanya dokter & sesi tidak boleh bentrok', opts, async () => {
  await ready();
  const perawat = await call('POST', '/master/jadwal-dokter', { nakes_id: ids.perawat, unit_id: ids.poliB, hari: 1, jam_mulai: '08:00', jam_selesai: '10:00' });
  assert.equal(perawat.status, 422, JSON.stringify(perawat.json));
  const bentrok = await call('POST', '/master/jadwal-dokter', { nakes_id: ids.dr1, unit_id: ids.poliB, hari: hariIso(), jam_mulai: '11:00', jam_selesai: '13:00' });
  assert.equal(bentrok.status, 422, JSON.stringify(bentrok.json));
  assert.ok(bentrok.json.error.details.jam_mulai);
});

test('Konsul: tujuan harus dokter aktif; konsul yang sudah dijawab tidak bisa dibatalkan', opts, async () => {
  await ready();
  const k = await daftarRj(await pasienBaru('UJI DFT KONSUL'), { abaikan_kuota: true });
  const kid = k.json.data.id;
  const salah = await call('POST', '/konsul', { kunjungan_id: kid, dari_nakes_id: ids.dr1, ke_nakes_id: ids.perawat, pertanyaan: 'Mohon advis' });
  assert.equal(salah.status, 422, JSON.stringify(salah.json));
  const ok = await call('POST', '/konsul', { kunjungan_id: kid, dari_nakes_id: ids.dr1, ke_nakes_id: ids.dr3, pertanyaan: 'Mohon advis' });
  assert.equal(ok.status, 201, JSON.stringify(ok.json));
  assert.equal((await call('POST', `/konsul/${ok.json.data.id}/jawab`, { jawaban_temuan: 'Temuan', jawaban_saran: 'Saran' })).status, 200);
  const batal = await call('POST', `/konsul/${ok.json.data.id}/batal`, { alasan: 'tidak jadi' });
  assert.equal(batal.status, 409);
  assert.equal((await queryOne('SELECT status FROM konsul WHERE id = ?', [ok.json.data.id])).status, 'DIJAWAB');
});
