/**
 * Uji PANGGILAN VIDEO BAWAAN telekonsultasi DENGAN database uji + server API + Socket.IO sungguhan:
 *  - buka ruang TANPA integrasi TELEMEDIS_VIDEO → penyedia BAWAAN (kunjungan RJ TELEKONSULTASI terbentuk),
 *  - otorisasi token: dokter sesi (buka/gabung) ✔, dokter lain ✘ 403, pasien pemilik ✔, pasien lain ✘ 404,
 *    aturan wajib lunas tetap berlaku,
 *  - namespace /tele: dokter & pasien tersambung, relai offer, status BERLANGSUNG disiarkan saat mulai,
 *    selesai → tele:berakhir + diputus, token lama ditolak, jejak VIDEO_MASUK/KELUAR tercatat,
 *  - JITSI tetap memakai tautan tab baru bila dikonfigurasi.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/telekonsultasi-video-db.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM tele_sesi LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const __dirname = path.dirname(fileURLToPath(import.meta.url));
let ioc = null;
try {
  ioc = createRequire(path.resolve(__dirname, '../../frontend/package.json'))('socket.io-client').io;
} catch {
  ioc = null;
}
const opts = { skip: !dbOk ? 'DB uji (bukan 3306) dengan migrasi 741 tidak tersedia' : !ioc ? 'socket.io-client tidak tersedia' : false };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], pasien: [], kunjungan: [], nakes: [], unit: null, portalSesi: [] };
const cookies = {};
const cadangan = {};
let server;
let base;
let origin;
let penjaminUmum;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
async function peranDanPengguna(nama, izin, { nakesId = null } = {}) {
  const p = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJTV_${nama}_${T}`.slice(0, 50), `Uji TV ${nama} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(p.insertId);
  const u = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, nakes_id) VALUES (?, ?, 'x', ?, ?)", [`ujtv.${nama}.${T}`.toLowerCase(), `Uji ${nama}`, p.insertId, nakesId]);
  ids.pengguna.push(u.insertId);
  const r = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [u.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(r.id), ver: r.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '30m' })}`;
}
async function portalSesi(nama, pasienId) {
  const token = crypto.randomBytes(24).toString('hex');
  const r = await query('INSERT INTO portal_sesi (pasien_id, token_hash, idle_sampai, maks_sampai) VALUES (?, ?, NOW() + INTERVAL 30 MINUTE, NOW() + INTERVAL 1 DAY)', [pasienId, sha256(token)]);
  ids.portalSesi.push(r.insertId);
  cookies[nama] = `portal_session=${token}`;
}
async function call(siapa, method, p, body) {
  const res = await fetch(base + p, {
    method,
    headers: { 'X-Requested-With': 'simrs', ...(cookies[siapa] ? { Cookie: cookies[siapa] } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const pesan = (r) => JSON.stringify(r.json);
const formatTgl = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const formatWaktu = (d) => `${formatTgl(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
const tunggu = (sock, ev, ms = 5000) =>
  new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout menunggu ${ev}`)), ms);
    sock.once(ev, (d) => {
      clearTimeout(t);
      res(d);
    });
  });
const sambung = (token) => ioc(`${origin}/tele`, { path: '/socket.io', transports: ['websocket'], auth: { token }, reconnection: false, forceNew: true });
let versi;
const pengaturan = (lunas) => ({ aktif: true, unit_ids: [ids.unit], durasi_menit: 15, buka_sebelum_menit: 15, wajib_lunas_sebelum_gabung: lunas, kelas_encounter_satusehat: 'AMB', teks_persetujuan: 'x'.repeat(10) + ' Persetujuan telemedis uji otomatis untuk panggilan video bawaan SIMRS.', versi_persetujuan: versi });

before(async () => {
  if (!dbOk || !ioc) return;
  versi = `uji-tv-${T}`;
  cadangan.video = await queryOne("SELECT * FROM integrasi WHERE kode = 'TELEMEDIS_VIDEO'");
  cadangan.peng = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'telekonsultasi'");
  await query("DELETE FROM integrasi WHERE kode = 'TELEMEDIS_VIDEO'");
  (await import('../src/core/integrasi.js')).invalidateIntegrasi();

  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'POLI')", [`UJTV${T}`, `Poli Video Uji ${T}`])).insertId;
  const dok = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, ?, 'DOKTER')", [`UJTVD${T}`, `Dokter Video Uji ${T}`])).insertId;
  const dok2 = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, ?, 'DOKTER')", [`UJTVE${T}`, `Dokter Lain Uji ${T}`])).insertId;
  ids.nakes.push(dok, dok2);
  ids.dokter = dok;
  ids.pasienA = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'P', '1988-02-03')", [`TVA${T}`, `Ratna Video Uji ${T}`])).insertId;
  ids.pasienB = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1979-07-08')", [`TVB${T}`, `Bayu Video Uji ${T}`])).insertId;
  ids.pasien.push(ids.pasienA, ids.pasienB);
  penjaminUmum = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;

  const IZIN_DOKTER = ['telekonsultasi.lihat', 'telekonsultasi.layani', 'rme.lihat', 'rme.tulis'];
  await peranDanPengguna('dokter', IZIN_DOKTER, { nakesId: dok });
  await peranDanPengguna('dokter2', IZIN_DOKTER, { nakesId: dok2 });
  await peranDanPengguna('daftar', ['telekonsultasi.lihat', 'telekonsultasi.kelola']);
  await portalSesi('pasienA', ids.pasienA);
  await portalSesi('pasienB', ids.pasienB);

  const { createApp } = await import('../src/app.js');
  const { initSocket } = await import('../src/realtime/socket.js');
  server = http.createServer(createApp());
  initSocket(server); // namespace utama + /tele (dependensi DB bawaan)
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  base = `${origin}/api/v1`;
  const p = await call('daftar', 'PUT', '/pengaturan/telekonsultasi', pengaturan(false));
  assert.equal(p.status, 200, pesan(p));
});

async function sesiBaru(pasienId, siapaPortal) {
  const c = await call('daftar', 'POST', '/telekonsultasi/sesi', { pasien_id: pasienId, unit_id: ids.unit, nakes_id: ids.dokter, penjamin_id: penjaminUmum, jadwal_mulai: formatWaktu(new Date(Date.now() + 5 * 60_000)), keluhan: 'Kontrol video' });
  assert.equal(c.status, 201, pesan(c));
  const st = await call(siapaPortal, 'POST', `/portal/telekonsultasi/sesi/${c.json.data.id}/persetujuan`, { setuju: true, versi });
  assert.equal(st.status, 200, pesan(st));
  return c.json.data;
}

test('BAWAAN tanpa integrasi: otorisasi token dokter/pasien, sinyal /tele, mulai & selesai memutus panggilan', opts, async () => {
  const { verifikasiTokenTele } = await import('../src/modules/telekonsultasi/sinyal.js');
  const sesi = await sesiBaru(ids.pasienA, 'pasienA');

  // Pasien belum bisa bergabung sebelum ruang dibuka; dokter lain tidak boleh membuka.
  assert.equal((await call('pasienA', 'POST', `/portal/telekonsultasi/sesi/${sesi.id}/gabung`)).status, 409);
  assert.equal((await call('dokter2', 'POST', `/telekonsultasi/sesi/${sesi.id}/buka`)).status, 403);

  // Buka TANPA integrasi TELEMEDIS_VIDEO → BAWAAN (dulu 503 INTEGRASI_NONAKTIF).
  const b = await call('dokter', 'POST', `/telekonsultasi/sesi/${sesi.id}/buka`);
  assert.equal(b.status, 200, pesan(b));
  const kunjunganId = b.json.data.sesi.kunjungan_id;
  ids.kunjungan.push(kunjunganId);
  assert.equal(b.json.data.sesi.status, 'DIBUKA');
  assert.equal((await queryOne('SELECT cara_masuk FROM kunjungan WHERE id = ?', [kunjunganId])).cara_masuk, 'TELEKONSULTASI');
  const tb = b.json.data.tautan;
  assert.equal(tb.penyedia, 'BAWAAN');
  assert.equal(tb.url, null);
  assert.ok(tb.ice_servers.some((s) => s.urls.includes('stun:stun.l.google.com:19302')));
  const kDok = verifikasiTokenTele(tb.token);
  assert.equal(kDok.sid, sesi.id);
  assert.equal(kDok.peran, 'DOKTER');
  assert.ok(!JSON.stringify(b.json.data).includes((await queryOne('SELECT ruang FROM tele_sesi WHERE id = ?', [sesi.id])).ruang), 'nama ruang tidak bocor');

  // Gabung: dokter sesi ✔, dokter lain ✘, pasien pemilik ✔, pasien lain ✘.
  const gd = await call('dokter', 'POST', `/telekonsultasi/sesi/${sesi.id}/gabung`);
  assert.equal(gd.status, 200, pesan(gd));
  assert.equal(verifikasiTokenTele(gd.json.data.tautan.token).peran, 'DOKTER');
  assert.equal((await call('dokter2', 'POST', `/telekonsultasi/sesi/${sesi.id}/gabung`)).status, 403);
  assert.equal((await call('pasienB', 'POST', `/portal/telekonsultasi/sesi/${sesi.id}/gabung`)).status, 404);
  assert.equal((await call(null, 'POST', `/portal/telekonsultasi/sesi/${sesi.id}/gabung`)).status, 401);
  // Aturan wajib lunas tetap berlaku untuk panggilan bawaan.
  assert.equal((await call('daftar', 'PUT', '/pengaturan/telekonsultasi', pengaturan(true))).status, 200);
  const gl = await call('pasienA', 'POST', `/portal/telekonsultasi/sesi/${sesi.id}/gabung`);
  assert.equal(gl.status, 409, pesan(gl));
  assert.equal(gl.json.error.code, 'BELUM_LUNAS');
  assert.equal((await call('daftar', 'PUT', '/pengaturan/telekonsultasi', pengaturan(false))).status, 200);
  const gp = await call('pasienA', 'POST', `/portal/telekonsultasi/sesi/${sesi.id}/gabung`);
  assert.equal(gp.status, 200, pesan(gp));
  const kPas = verifikasiTokenTele(gp.json.data.tautan.token);
  assert.equal(kPas.peran, 'PASIEN');
  assert.equal(kPas.sid, sesi.id);
  assert.match(kPas.nama, /Ratna Video Uji/);

  // Namespace /tele: token wajib & sah.
  const tanpa = sambung(undefined);
  const e0 = await tunggu(tanpa, 'connect_error');
  assert.equal(e0.data?.kode, 'TOKEN_KOSONG');
  tanpa.close();

  const dok = sambung(gd.json.data.tautan.token);
  const pas = sambung(gp.json.data.tautan.token);
  try {
    const siapDok = await tunggu(dok, 'tele:siap');
    assert.equal(siapDok.status, 'DIBUKA');
    const siapPas = await tunggu(pas, 'tele:siap');
    assert.deepEqual(siapPas.peers.map((p) => p.peran), ['DOKTER']);
    const offer = tunggu(pas, 'offer');
    dok.emit('offer', { type: 'offer', sdp: 'v=0 uji' });
    assert.equal((await offer).sdp, 'v=0 uji');

    const status = tunggu(pas, 'tele:status');
    const m = await call('dokter', 'POST', `/telekonsultasi/sesi/${sesi.id}/mulai`);
    assert.equal(m.status, 200, pesan(m));
    assert.deepEqual(await status, { status: 'BERLANGSUNG' });

    const berakhir = Promise.all([tunggu(dok, 'tele:berakhir'), tunggu(pas, 'tele:berakhir')]);
    const putus = Promise.all([tunggu(dok, 'disconnect', 6000), tunggu(pas, 'disconnect', 6000)]);
    const s = await call('dokter', 'POST', `/telekonsultasi/sesi/${sesi.id}/selesai`, {});
    assert.equal(s.status, 200, pesan(s));
    assert.deepEqual((await berakhir)[1], { status: 'SELESAI' });
    await putus;
  } finally {
    dok.close();
    pas.close();
  }
  // Token yang sama tidak bisa dipakai lagi setelah sesi selesai (ruang dikosongkan).
  const lagi = sambung(gp.json.data.tautan.token);
  assert.equal((await tunggu(lagi, 'connect_error')).data?.kode, 'SESI_TIDAK_AKTIF');
  lagi.close();
  assert.equal((await call('pasienA', 'POST', `/portal/telekonsultasi/sesi/${sesi.id}/gabung`)).status, 409);

  await new Promise((r) => setTimeout(r, 300));
  const log = (await query('SELECT peristiwa, pelaku FROM tele_sesi_log WHERE sesi_id = ? ORDER BY id', [sesi.id])).map((l) => `${l.peristiwa}/${l.pelaku}`);
  for (const p of ['DIBUKA/PETUGAS', 'VIDEO_MASUK_DOKTER/PETUGAS', 'VIDEO_MASUK_PASIEN/PASIEN', 'MULAI/PETUGAS', 'SELESAI/PETUGAS', 'VIDEO_KELUAR_PASIEN/PASIEN', 'VIDEO_KELUAR_DOKTER/PETUGAS']) assert.ok(log.includes(p), `${p} ∉ ${log.join(', ')}`);
});

test('JITSI tetap tautan tab baru bila integrasi dikonfigurasi', opts, async () => {
  const sesi = await sesiBaru(ids.pasienB, 'pasienB');
  await query("REPLACE INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('TELEMEDIS_VIDEO', 1, 'DEV', ?, NULL)", [JSON.stringify({ penyedia: 'JITSI', base_url: 'https://meet.jit.si', awalan_ruang: 'rs-uji' })]);
  (await import('../src/core/integrasi.js')).invalidateIntegrasi();
  const b = await call('dokter', 'POST', `/telekonsultasi/sesi/${sesi.id}/buka`);
  assert.equal(b.status, 200, pesan(b));
  ids.kunjungan.push(b.json.data.sesi.kunjungan_id);
  assert.equal(b.json.data.tautan.penyedia, 'JITSI');
  assert.equal(new URL(b.json.data.tautan.url).host, 'meet.jit.si');
  assert.ok(!('token' in b.json.data.tautan));
  const gp = await call('pasienB', 'POST', `/portal/telekonsultasi/sesi/${sesi.id}/gabung`);
  assert.equal(gp.status, 200, pesan(gp));
  assert.match(gp.json.data.tautan.url, /^https:\/\/meet\.jit\.si\/rs-uji-[0-9a-f]{32}/);
  const batal = await call('dokter', 'POST', `/telekonsultasi/sesi/${sesi.id}/batal`, { alasan: 'Selesai uji' });
  assert.equal(batal.status, 200, pesan(batal));
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch (e) {
      console.error('[bersih]', e.message);
    }
  };
  if (server) {
    const { getIo } = await import('../src/realtime/socket.js');
    getIo()?.close();
    await new Promise((r) => server.close(() => r()));
  }
  if (dbOk && ioc) {
    const kunj = ids.kunjungan.filter(Boolean).length ? ids.kunjungan.filter(Boolean) : [0];
    const pas = ids.pasien.length ? ids.pasien : [0];
    await hapus('DELETE FROM tele_sesi WHERE pasien_id IN (?)', [pas]);
    const kolom = await query("SELECT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'kunjungan_id' AND TABLE_NAME NOT IN ('kunjungan','audit_log')");
    const tg = (await query('SELECT id FROM tagihan WHERE kunjungan_id IN (?)', [kunj])).map((r) => r.id);
    if (tg.length) {
      await hapus('DELETE FROM tagihan_item WHERE tagihan_id IN (?)', [tg]);
      await hapus('DELETE FROM pembayaran WHERE tagihan_id IN (?)', [tg]);
    }
    await hapus('UPDATE kunjungan SET antrean_id = NULL WHERE id IN (?)', [kunj]);
    for (let putaran = 0; putaran < 3; putaran++) {
      for (const { t } of kolom) {
        try {
          await query(`DELETE FROM \`${t}\` WHERE kunjungan_id IN (?)`, [kunj]);
        } catch {
          // FK berantai — diulang pada putaran berikutnya
        }
      }
    }
    await hapus('DELETE FROM kunjungan WHERE id IN (?)', [kunj]);
    await hapus('DELETE FROM portal_booking WHERE pasien_id IN (?)', [pas]);
    await hapus('DELETE FROM antrean WHERE pasien_id IN (?)', [pas]);
    await hapus('DELETE FROM portal_sesi WHERE pasien_id IN (?)', [pas]);
    await hapus('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [pas]);
    await hapus('DELETE FROM pasien WHERE id IN (?)', [pas]);
    if (ids.nakes.length) await hapus('DELETE FROM nakes WHERE id IN (?)', [ids.nakes]);
    if (ids.unit) await hapus('DELETE FROM unit WHERE id = ?', [ids.unit]);
    await hapus("DELETE FROM integrasi WHERE kode = 'TELEMEDIS_VIDEO'");
    const c = cadangan.video;
    if (c) await hapus('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [c.kode, c.aktif, c.mode, JSON.stringify(c.konfigurasi ?? {}), c.rahasia]);
    await hapus("DELETE FROM pengaturan WHERE kunci = 'telekonsultasi'");
    if (cadangan.peng) await hapus("INSERT INTO pengaturan (kunci, nilai, is_publik) VALUES ('telekonsultasi', ?, 0)", [JSON.stringify(cadangan.peng.nilai)]);
    (await import('../src/core/integrasi.js')).invalidateIntegrasi();
    if (ids.pengguna.length) await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  }
  await new Promise((r) => setTimeout(r, 500));
  const { tutupPekerja } = await import('../src/core/pekerja.js');
  await tutupPekerja();
  await pool.end();
});
