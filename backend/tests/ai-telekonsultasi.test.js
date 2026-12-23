/**
 * Uji PAKET G1 — Layanan AI (N3-01 saran koding, N3-02 scribe & ringkasan pulang) dan
 * Telekonsultasi (N3-03a pasien–RS, N3-03b tele-ekspertise antar-RS), memakai server tiruan
 * LLM/STT (scripts/mock-integrasi/ai-tiruan.js) di dalam proses.
 *
 * Diuji: gerbang DPIA (draf / tanpa pemicu AI / disetujui), integrasi nonaktif 503, penyedia eksternal
 * ditolak (on-premise), batas laju 429, validasi kode ICD terhadap master lokal (kode karangan, format
 * salah & kode kategori DITOLAK SISTEM), keputusan koder & evaluasi akurasi, tiga dialek LLM (OpenAI-compat,
 * Anthropic, Ollama), PSEUDONIMISASI (nama/NIK/No. RM/alamat/HP pasien tidak pernah sampai ke penyedia),
 * persetujuan perekaman + penghapusan audio, draf SOAP & ringkasan pulang (tidak tersimpan ke RME),
 * booking telekonsultasi portal, persetujuan telemedis, buka ruang (kunjungan RJ, ruang acak + JWT Jitsi),
 * durasi, check-in anjungan ditolak, tele-ekspertise API ber-HMAC (hub–spoke dalam satu server), mitra manual.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/ai-telekonsultasi.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM ai_pengaturan LIMIT 1');
    await queryOne('SELECT 1 FROM tele_sesi LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 740–743 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const NIK = `3201${String(Date.now()).slice(-12)}`.slice(0, 16);
const NAMA = `Kartini Wulandari Uji${T}`;
const ALAMAT = `Jl. Melati Uji No. ${T} RT 01/02`;
const HP = `0812${String(Date.now()).slice(-8)}`;
const RAHASIA_MITRA = crypto.randomBytes(24).toString('hex');
const ids = { peran: [], pengguna: [], pasien: [], kunjungan: [], nakes: [], unit: null, dpia: [], mitra: [], icd: [], rujukan: [], cppt: [], portalSesi: [] };
const cookies = {};
const cadangan = {};
let server;
let base;
let origin;
let ai;
let penjaminUmum;
let jadwalId;
let teleSesiPortal;
let teleSesiPetugas;
let kunjunganId;

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function peranDanPengguna(nama, izin, { nakesId = null } = {}) {
  const p = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJG1_${nama}_${T}`.slice(0, 50), `Uji G1 ${nama} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(p.insertId);
  const u = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, nakes_id) VALUES (?, ?, 'x', ?, ?)", [`ujg1.${nama}.${T}`.toLowerCase(), `Uji ${nama}`, p.insertId, nakesId]);
  ids.pengguna.push(u.insertId);
  const r = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [u.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(r.id), ver: r.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '30m' })}`;
  return u.insertId;
}
async function portalSesi(nama, pasienId) {
  const token = crypto.randomBytes(24).toString('hex');
  const r = await query('INSERT INTO portal_sesi (pasien_id, token_hash, idle_sampai, maks_sampai) VALUES (?, ?, NOW() + INTERVAL 30 MINUTE, NOW() + INTERVAL 1 DAY)', [pasienId, sha256(token)]);
  ids.portalSesi.push(r.insertId);
  cookies[nama] = `portal_session=${token}`;
}
async function call(siapa, method, p, body, headers = {}) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(base + p, {
    method,
    headers: { 'X-Requested-With': 'simrs', ...(cookies[siapa] ? { Cookie: cookies[siapa] } : {}), ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const pesan = (r) => JSON.stringify(r.json);
async function setIntegrasi(kode, aktif, konfigurasi, rahasia = null) {
  const { encryptSecret } = await import('../src/core/vault.js');
  await query('REPLACE INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [kode, aktif ? 1 : 0, 'DEV', JSON.stringify(konfigurasi), rahasia ? encryptSecret(rahasia) : null]);
  (await import('../src/core/integrasi.js')).invalidateIntegrasi();
}
const formatTgl = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const formatWaktu = (d) => `${formatTgl(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
const bodiAi = () => ai.rekaman.filter((r) => r.path !== '/v1/audio/transcriptions').map((r) => r.body).join('\n');
function assertTanpaIdentitas(teks, label) {
  for (const [jenis, nilai] of [['NIK', NIK], ['nama', 'Kartini'], ['nama', 'Wulandari'], ['alamat', ALAMAT], ['HP', HP]]) {
    assert.ok(!teks.includes(nilai), `${label}: ${jenis} pasien (${nilai}) terkirim ke penyedia AI`);
  }
}

before(async () => {
  if (!dbOk) return;
  for (const k of ['AI_LLM', 'AI_STT', 'TELEMEDIS_VIDEO']) cadangan[k] = await queryOne('SELECT * FROM integrasi WHERE kode = ?', [k]);
  cadangan.aiPengaturan = await queryOne('SELECT * FROM ai_pengaturan WHERE id = 1');
  cadangan.aiFitur = await query('SELECT * FROM ai_fitur');
  cadangan.peng = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'telekonsultasi'");
  await query("UPDATE ai_pengaturan SET dpia_id = NULL, hanya_on_premise = 1, izinkan_eksternal = 0, eksternal_dasar = NULL, simpan_prompt = 0, retensi_audio_jam = 0, batas_per_jam_pengguna = 30, batas_token_harian = 500000, anggaran_bulanan = 0 WHERE id = 1");
  await query('UPDATE ai_fitur SET aktif = 0');
  for (const k of ['AI_LLM', 'AI_STT', 'TELEMEDIS_VIDEO']) await query('DELETE FROM integrasi WHERE kode = ?', [k]);
  (await import('../src/core/integrasi.js')).invalidateIntegrasi();

  const { mulaiAiTiruan } = await import('../scripts/mock-integrasi/ai-tiruan.js');
  ai = await mulaiAiTiruan();

  const { hariIso } = await import('../src/utils/date.js');
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'POLI')", [`UJG1${T}`, `Poli Tele Uji ${T}`])).insertId;
  const dok = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, ?, 'DOKTER')", [`UJG1D${T}`, `Dokter Tele Uji ${T}`])).insertId;
  const dok2 = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, ?, 'DOKTER_SPESIALIS')", [`UJG1E${T}`, `Dokter Pengampu Uji ${T}`])).insertId;
  ids.nakes.push(dok, dok2);
  ids.dokter = dok;
  jadwalId = (await query("INSERT INTO jadwal_dokter (nakes_id, unit_id, hari, jam_mulai, jam_selesai, kuota, kuota_jkn) VALUES (?, ?, ?, '00:00', '23:59', 30, 0)", [dok, ids.unit, hariIso()])).insertId;
  ids.pasienUtama = (await query("INSERT INTO pasien (no_rm, nama, nik, jenis_kelamin, tanggal_lahir, alamat, no_hp) VALUES (?, ?, ?, 'P', '1985-04-21', ?, ?)", [`G1${T}`, NAMA, NIK, ALAMAT, HP])).insertId;
  ids.pasienLain = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1990-01-01')", [`G1L${T}`, `Pasien Lain Uji ${T}`])).insertId;
  ids.pasien.push(ids.pasienUtama, ids.pasienLain);
  penjaminUmum = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;

  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookies.admin = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '30m' })}`;
  const IZIN_DOKTER = ['telekonsultasi.lihat', 'telekonsultasi.layani', 'telekonsultasi.ekspertise', 'ai.klinis', 'rme.lihat', 'rme.tulis'];
  await peranDanPengguna('dokter', IZIN_DOKTER, { nakesId: dok });
  await peranDanPengguna('dokter2', IZIN_DOKTER, { nakesId: dok2 });
  await peranDanPengguna('koder', ['ai.koding', 'klaim.lihat']);
  await peranDanPengguna('tanpa', ['dashboard.lihat']);
  await peranDanPengguna('daftar', ['telekonsultasi.lihat', 'telekonsultasi.kelola']);
  await peranDanPengguna('kelolaai', ['ai.kelola', 'ai.audit']);
  await peranDanPengguna('mitra', ['telekonsultasi.mitra', 'telekonsultasi.lihat']);
  await portalSesi('pasien', ids.pasienUtama);
  await portalSesi('pasienLain', ids.pasienLain);

  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  origin = `http://127.0.0.1:${server.address().port}`;
  base = `${origin}/api/v1`;
});

// =============================================================================
// TELEKONSULTASI PASIEN–RS
// =============================================================================
test('telekonsultasi: pengaturan, booking portal, persetujuan, batal, check-in anjungan ditolak', opts, async () => {
  const { TEKS_PERSETUJUAN_BAWAAN } = await import('../src/modules/telekonsultasi/sesi.service.js');
  const peng = { aktif: true, unit_ids: [ids.unit], durasi_menit: 15, buka_sebelum_menit: 15, wajib_lunas_sebelum_gabung: false, teks_persetujuan: TEKS_PERSETUJUAN_BAWAAN, versi_persetujuan: `uji-${T}` };
  assert.equal((await call('tanpa', 'PUT', '/pengaturan/telekonsultasi', peng)).status, 403);
  const p = await call('daftar', 'PUT', '/pengaturan/telekonsultasi', peng);
  assert.equal(p.status, 200, pesan(p));

  const info = await call('pasien', 'GET', '/portal/telekonsultasi/info');
  assert.equal(info.status, 200, pesan(info));
  assert.equal(info.json.data.aktif, true);
  assert.ok(info.json.data.unit.some((u) => u.id === ids.unit));
  assert.equal((await call(null, 'GET', '/portal/telekonsultasi/info')).status, 401);

  const jd = await call('pasien', 'GET', '/portal/telekonsultasi/jadwal');
  assert.equal(jd.status, 200);
  const slot = jd.json.data.find((j) => j.jadwal_id === jadwalId);
  assert.ok(slot, 'jadwal hari ini tersedia');

  assert.equal((await call('pasien', 'POST', '/portal/telekonsultasi/booking', { jadwal_id: jadwalId, tanggal: slot.tanggal, penjamin_id: penjaminUmum })).status, 422); // keluhan wajib
  const b = await call('pasien', 'POST', '/portal/telekonsultasi/booking', { jadwal_id: jadwalId, tanggal: slot.tanggal, penjamin_id: penjaminUmum, keluhan: 'Batuk 5 hari' });
  assert.equal(b.status, 201, pesan(b));
  teleSesiPortal = b.json.data;
  assert.equal(teleSesiPortal.status, 'TERJADWAL');
  const bk = await queryOne('SELECT b.kode_booking, b.jenis FROM portal_booking b JOIN tele_sesi s ON s.booking_id = b.id WHERE s.id = ?', [teleSesiPortal.id]);
  assert.equal(bk.jenis, 'TELEKONSULTASI');
  const ci = await call(null, 'POST', '/portal/checkin', { kode_booking: bk.kode_booking });
  assert.equal(ci.status, 409, pesan(ci)); // tidak check-in fisik

  // Pasien lain tidak bisa membuka sesi ini.
  assert.equal((await call('pasienLain', 'GET', `/portal/telekonsultasi/sesi/${teleSesiPortal.id}`)).status, 404);
  const g0 = await call('pasien', 'POST', `/portal/telekonsultasi/sesi/${teleSesiPortal.id}/gabung`);
  assert.equal(g0.status, 409);
  assert.equal(g0.json.error.code, 'BELUM_PERSETUJUAN');
  assert.equal((await call('pasien', 'POST', `/portal/telekonsultasi/sesi/${teleSesiPortal.id}/persetujuan`, { setuju: true, versi: 'lama' })).status, 409);
  assert.equal((await call('pasien', 'POST', `/portal/telekonsultasi/sesi/${teleSesiPortal.id}/persetujuan`, { setuju: false, versi: `uji-${T}` })).status, 422);
  const st = await call('pasien', 'POST', `/portal/telekonsultasi/sesi/${teleSesiPortal.id}/persetujuan`, { setuju: true, versi: `uji-${T}` });
  assert.equal(st.status, 200, pesan(st));
  assert.ok(st.json.data.persetujuan_at);
  const g1 = await call('pasien', 'POST', `/portal/telekonsultasi/sesi/${teleSesiPortal.id}/gabung`);
  assert.equal(g1.status, 409); // ruang belum dibuka
  const daftarSesi = await call('pasien', 'GET', '/portal/telekonsultasi/sesi');
  assert.ok(daftarSesi.json.data.some((s) => s.id === teleSesiPortal.id));
  assert.ok(!('ruang' in daftarSesi.json.data[0]));

  const bt = await call('pasien', 'POST', `/portal/telekonsultasi/sesi/${teleSesiPortal.id}/batal`, {});
  assert.equal(bt.status, 200, pesan(bt));
  assert.equal(bt.json.data.status, 'BATAL');
  assert.equal((await queryOne('SELECT status FROM portal_booking WHERE kode_booking = ?', [bk.kode_booking])).status, 'BATAL');
});

test('telekonsultasi: jadwal petugas, buka ruang (kunjungan + ruang acak + JWT), gabung, durasi', opts, async () => {
  const mulai = formatWaktu(new Date(Date.now() + 5 * 60_000));
  const body = { pasien_id: ids.pasienUtama, unit_id: ids.unit, nakes_id: ids.dokter, penjamin_id: penjaminUmum, jadwal_mulai: mulai, keluhan: 'Kontrol hasil' };
  assert.equal((await call('dokter', 'POST', '/telekonsultasi/sesi', body)).status, 403); // dokter tanpa izin kelola
  assert.equal((await call('daftar', 'POST', '/telekonsultasi/sesi', { ...body, unit_id: 999999999 })).status, 422);
  const bpjs = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND aktif = 1 AND deleted_at IS NULL LIMIT 1");
  if (bpjs) assert.equal((await call('daftar', 'POST', '/telekonsultasi/sesi', { ...body, penjamin_id: bpjs.id })).status, 422);
  const c = await call('daftar', 'POST', '/telekonsultasi/sesi', body);
  assert.equal(c.status, 201, pesan(c));
  teleSesiPetugas = c.json.data;

  const b0 = await call('dokter', 'POST', `/telekonsultasi/sesi/${teleSesiPetugas.id}/buka`);
  assert.equal(b0.status, 409);
  assert.equal(b0.json.error.code, 'BELUM_PERSETUJUAN');
  assert.equal((await call('pasien', 'POST', `/portal/telekonsultasi/sesi/${teleSesiPetugas.id}/persetujuan`, { setuju: true, versi: `uji-${T}` })).status, 200);
  assert.equal((await call('dokter2', 'POST', `/telekonsultasi/sesi/${teleSesiPetugas.id}/buka`)).status, 403); // bukan dokter sesi
  assert.equal((await call('daftar', 'POST', `/telekonsultasi/sesi/${teleSesiPetugas.id}/buka`)).status, 403); // tanpa izin layani
  // Tanpa integrasi video → video BAWAAN (WebRTC dalam aplikasi) dipakai, jadi uji "gagal sebelum kunjungan
  // terbentuk" memakai konfigurasi penyedia yang tidak dikenal.
  await setIntegrasi('TELEMEDIS_VIDEO', true, { penyedia: 'ZOOM' });
  const b1 = await call('dokter', 'POST', `/telekonsultasi/sesi/${teleSesiPetugas.id}/buka`);
  assert.equal(b1.status, 503, pesan(b1));
  assert.equal(b1.json.error.code, 'INTEGRASI_KONFIGURASI');
  const s0 = await queryOne('SELECT status, kunjungan_id FROM tele_sesi WHERE id = ?', [teleSesiPetugas.id]);
  assert.equal(s0.status, 'TERJADWAL');
  assert.equal(s0.kunjungan_id, null);

  const SECRET_JWT = `jitsi-uji-${T}-${crypto.randomBytes(8).toString('hex')}`;
  await setIntegrasi('TELEMEDIS_VIDEO', true, { penyedia: 'JITSI', base_url: 'https://meet.jit.si', awalan_ruang: 'rs-uji', jwt_app_id: 'simrs-uji', masa_token_menit: 60 }, { jwt_app_secret: SECRET_JWT });
  const b2 = await call('dokter', 'POST', `/telekonsultasi/sesi/${teleSesiPetugas.id}/buka`);
  assert.equal(b2.status, 200, pesan(b2));
  assert.equal(b2.json.data.sesi.status, 'DIBUKA');
  kunjunganId = b2.json.data.sesi.kunjungan_id;
  assert.ok(kunjunganId);
  ids.kunjungan.push(kunjunganId);
  // Kunjungan RME dari sesi video ditandai cara masuk TELEKONSULTASI (bukan "Datang Sendiri").
  assert.equal((await queryOne('SELECT cara_masuk FROM kunjungan WHERE id = ?', [kunjunganId])).cara_masuk, 'TELEKONSULTASI');
  const urlDokter = new URL(b2.json.data.tautan.url);
  assert.equal(urlDokter.host, 'meet.jit.si');
  const ruang = decodeURIComponent(urlDokter.pathname.slice(1));
  assert.match(ruang, /^rs-uji-[0-9a-f]{32}$/);
  const klaim = jwt.verify(urlDokter.searchParams.get('jwt'), SECRET_JWT, { audience: 'jitsi', issuer: 'simrs-uji' });
  assert.equal(klaim.room, ruang);
  assert.equal(klaim.context.user.moderator, true);
  const k = await queryOne('SELECT pasien_id, unit_id, jenis, catatan FROM kunjungan WHERE id = ?', [kunjunganId]);
  assert.equal(k.pasien_id, ids.pasienUtama);
  assert.equal(k.jenis, 'RJ');
  assert.match(k.catatan, /Telekonsultasi/);
  // Buka ulang = idempoten (tautan baru, kunjungan sama).
  const b3 = await call('dokter', 'POST', `/telekonsultasi/sesi/${teleSesiPetugas.id}/buka`);
  assert.equal(b3.json.data.sesi.kunjungan_id, kunjunganId);

  const gp = await call('pasien', 'POST', `/portal/telekonsultasi/sesi/${teleSesiPetugas.id}/gabung`);
  assert.equal(gp.status, 200, pesan(gp));
  const urlPasien = new URL(gp.json.data.tautan.url);
  assert.equal(decodeURIComponent(urlPasien.pathname.slice(1)), ruang);
  assert.equal(jwt.verify(urlPasien.searchParams.get('jwt'), SECRET_JWT).context.user.moderator, false);
  assert.equal((await call('pasienLain', 'POST', `/portal/telekonsultasi/sesi/${teleSesiPetugas.id}/gabung`)).status, 404);

  assert.equal((await call('dokter', 'POST', `/telekonsultasi/sesi/${teleSesiPetugas.id}/selesai`, {})).status, 409); // belum mulai
  const m = await call('dokter', 'POST', `/telekonsultasi/sesi/${teleSesiPetugas.id}/mulai`);
  assert.equal(m.status, 200, pesan(m));
  assert.equal(m.json.data.status, 'BERLANGSUNG');
  const s = await call('dokter', 'POST', `/telekonsultasi/sesi/${teleSesiPetugas.id}/selesai`, { catatan: 'Koneksi stabil' });
  assert.equal(s.status, 200, pesan(s));
  assert.equal(s.json.data.status, 'SELESAI');
  assert.ok(Number(s.json.data.durasi_detik) >= 0);
  assert.equal((await queryOne('SELECT ruang FROM tele_sesi WHERE id = ?', [teleSesiPetugas.id])).ruang, null);
  assert.equal((await call('pasien', 'POST', `/portal/telekonsultasi/sesi/${teleSesiPetugas.id}/gabung`)).status, 409);

  const d = await call('daftar', 'GET', `/telekonsultasi/sesi/${teleSesiPetugas.id}`);
  assert.equal(d.status, 200);
  const peristiwa = d.json.data.log.map((l) => l.peristiwa);
  for (const p of ['DIBUAT', 'PERSETUJUAN', 'DIBUKA', 'GABUNG_DOKTER', 'GABUNG_PASIEN', 'MULAI', 'SELESAI']) assert.ok(peristiwa.includes(p), `log ${p}`);
  assert.equal((await call('tanpa', 'GET', '/telekonsultasi/sesi')).status, 403);
  const l = await call('daftar', 'GET', `/telekonsultasi/sesi?tanggal=${formatTgl(new Date())}`);
  assert.ok(l.json.data.some((x) => x.id === teleSesiPetugas.id));
  assert.ok(l.json.data.every((x) => !('ruang' in x)));
});

// =============================================================================
// AI — GERBANG DPIA, KODING, PSEUDONIMISASI
// =============================================================================
async function dpia(status, pemicu) {
  const r = await query("INSERT INTO pdp_dpia (no_dpia, judul, pemicu, deskripsi, status, versi) VALUES (?, ?, ?, 'Uji pemrosesan AI', ?, 1)", [`DPIAUJ-${T}-${ids.dpia.length}`, `DPIA AI uji ${T}`, JSON.stringify(pemicu), status]);
  await query('UPDATE pdp_dpia SET grup_id = id WHERE id = ?', [r.insertId]);
  ids.dpia.push(r.insertId);
  return r.insertId;
}
const pengaturanAi = (x = {}) => ({
  dpia_id: null, hanya_on_premise: true, izinkan_eksternal: false, eksternal_dasar: null, simpan_prompt: false, retensi_prompt_hari: 30, retensi_audio_jam: 0,
  batas_per_jam_pengguna: 30, batas_token_harian: 500000, biaya_per_1k_masuk: 0, biaya_per_1k_keluar: 0, biaya_per_menit_audio: 0, anggaran_bulanan: 0, ...x,
});

test('AI: gerbang DPIA & aktivasi fitur', opts, async () => {
  assert.equal((await call('tanpa', 'GET', '/ai/status')).status, 403);
  const f0 = await call('kelolaai', 'PUT', '/ai/fitur/KODING', { aktif: true });
  assert.equal(f0.status, 409);
  assert.equal(f0.json.error.code, 'AI_DPIA_BELUM');
  const draf = await dpia('DRAF', ['TEKNOLOGI_BARU']);
  const tanpaAi = await dpia('DISETUJUI', ['DATA_SPESIFIK']);
  const sah = await dpia('DISETUJUI', ['DATA_SPESIFIK', 'TEKNOLOGI_BARU']);
  assert.equal((await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: draf }))).status, 200);
  assert.equal((await call('kelolaai', 'PUT', '/ai/fitur/KODING', { aktif: true })).status, 409);
  assert.equal((await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: tanpaAi }))).status, 200);
  const f1 = await call('kelolaai', 'PUT', '/ai/fitur/KODING', { aktif: true });
  assert.equal(f1.status, 409);
  assert.match(f1.json.error.message, /Teknologi baru/);
  assert.equal((await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: 999999999 }))).status, 422);
  assert.equal((await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: sah }))).status, 200);
  for (const kode of ['KODING', 'SCRIBE', 'RINGKASAN_PULANG']) {
    const r = await call('kelolaai', 'PUT', `/ai/fitur/${kode}`, { aktif: true });
    assert.equal(r.status, 200, pesan(r));
    assert.equal(r.json.data.aktif, 1);
  }
  assert.equal((await call('kelolaai', 'PUT', '/ai/fitur/TIDAKADA', { aktif: true })).status, 404);
  assert.equal((await call('koder', 'PUT', '/ai/fitur/KODING', { aktif: true })).status, 403);
  // Fitur aktif → DPIA tidak boleh diganti ke yang belum disetujui; eksternal butuh dasar & on-premise mati.
  assert.equal((await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: draf }))).status, 409);
  assert.equal((await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: sah, izinkan_eksternal: true, eksternal_dasar: 'PKS 1' }))).status, 422);
  assert.equal((await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: sah, hanya_on_premise: false, izinkan_eksternal: true }))).status, 422);
  assert.equal((await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: sah, bidang_asing: 1 }))).status, 422);

  // Integrasi LLM belum aktif → 503, tercatat DITOLAK.
  const r = await call('koder', 'POST', `/ai/koding/${kunjunganId}`);
  assert.equal(r.status, 503, pesan(r));
  assert.equal(r.json.error.code, 'INTEGRASI_NONAKTIF');
  const st = await call('dokter', 'GET', '/ai/status');
  assert.equal(st.json.data.fitur.KODING.siap, false);
  assert.equal(st.json.data.dpia.ok, true);
  assert.ok(!JSON.stringify(st.json.data).includes('api_key'));
});

test('AI: saran koding — validasi master ICD, keputusan koder, pseudonimisasi, 3 dialek, evaluasi', opts, async () => {
  // Teks klinis bebas yang (sengaja) memuat identitas pasien.
  const c = await query(
    "INSERT INTO cppt (kunjungan_id, waktu, profesi, subjective, objective, assessment, plan, penulis_id) VALUES (?, NOW(), 'DOKTER', ?, ?, 'Pneumonia komunitas, hipertensi', 'Foto toraks, antibiotik', ?)",
    [kunjunganId, `Pasien ${NAMA} (NIK ${NIK}, No. RM G1${T}) mengeluh batuk berdahak 5 hari, demam. Tinggal di ${ALAMAT}, HP ${HP}.`, 'TD 160/95, suhu 38,5, ronki basah kanan bawah', ids.dokter],
  );
  ids.cppt.push(c.insertId);
  await query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe) VALUES (?, 'J18.9', 'PRIMER')", [kunjunganId]);
  if (!(await queryOne("SELECT kode FROM icd10 WHERE kode = 'U98'"))) {
    await query("INSERT INTO icd10 (kode, nama, validcode, aktif) VALUES ('U98', 'Kategori uji (punya subkode)', 0, 1)");
    ids.icd.push('U98');
  }
  await setIntegrasi('AI_LLM', true, { penyedia: 'OPENAI_COMPAT', base_url: `http://127.0.0.1:${ai.port}/v1`, model: 'model-uji', mode_json: true }, { api_key: 'tiruan-ai-key' });
  ai.reset();
  ai.atur({
    koding: {
      diagnosa: [
        { kode: 'j18.9', tipe: 'PRIMER', alasan: 'ronki + demam', keyakinan: 0.9 },
        { kode: 'I10', tipe: 'PRIMER', alasan: 'TD tinggi', keyakinan: 0.6 },
        { kode: 'Z99.999', tipe: 'SEKUNDER', alasan: 'karangan', keyakinan: 0.4 },
        { kode: 'ABC', tipe: 'SEKUNDER', alasan: 'format salah', keyakinan: 0.2 },
        { kode: 'U98', tipe: 'SEKUNDER', alasan: 'kategori', keyakinan: 0.5 },
        { kode: 'J18.9', tipe: 'SEKUNDER', alasan: 'duplikat', keyakinan: 0.5 },
      ],
      prosedur: [{ kode: '87.44', alasan: 'foto toraks', keyakinan: 95 }, { kode: '99.999', alasan: 'karangan', keyakinan: 0.3 }],
      catatan: 'SpO2 tidak tercatat',
    },
  });
  assert.equal((await call('tanpa', 'POST', `/ai/koding/${kunjunganId}`)).status, 403);
  const r = await call('koder', 'POST', `/ai/koding/${kunjunganId}`);
  assert.equal(r.status, 201, pesan(r));
  assert.equal(r.json.data.penanda, 'Saran AI — verifikasi sebelum digunakan');
  const it = r.json.data.items;
  const cari = (jenis, kode) => it.find((x) => x.jenis === jenis && x.kode === kode);
  assert.equal(cari('ICD10', 'J18.9').valid, 1);
  assert.equal(cari('ICD10', 'J18.9').tipe, 'PRIMER');
  assert.equal(cari('ICD10', 'J18.9').nama, (await queryOne("SELECT nama FROM icd10 WHERE kode = 'J18.9'")).nama); // nama dari master
  assert.equal(cari('ICD10', 'I10').tipe, 'SEKUNDER'); // hanya satu PRIMER
  assert.equal(it.filter((x) => x.kode === 'J18.9').length, 1); // duplikat dibuang
  assert.equal(cari('ICD10', 'Z99.999').keputusan, 'TIDAK_VALID');
  assert.match(cari('ICD10', 'Z99.999').galat_validasi, /tidak ada di master/);
  assert.equal(it.find((x) => x.kode_mentah === 'ABC').keputusan, 'TIDAK_VALID');
  assert.match(cari('ICD10', 'U98').galat_validasi, /kategori/i);
  assert.equal(cari('ICD9CM', '87.44').valid, 1);
  assert.equal(Number(cari('ICD9CM', '87.44').keyakinan), 0.95);
  assert.equal(cari('ICD9CM', '99.999').keputusan, 'TIDAK_VALID');
  assert.equal(r.json.data.jumlah_valid, 3);
  assert.equal(r.json.data.jumlah_ditolak_sistem, 4);

  // PSEUDONIMISASI: identitas pasien tidak sampai ke penyedia; penanda samaran ada.
  const kirim = ai.rekaman.find((x) => x.path === '/v1/chat/completions');
  assert.ok(kirim, 'permintaan ke LLM tiruan');
  assert.ok(kirim.ada_kunci);
  assertTanpaIdentitas(kirim.body, 'koding');
  assert.match(kirim.body, /\[PASIEN\]/);
  assert.match(kirim.body, /\[NIK\]/);
  assert.match(kirim.body, /response_format/);
  assert.ok(!kirim.body.includes(`G1${T}`), 'No. RM tidak terkirim');
  const pg = await queryOne("SELECT * FROM ai_panggilan WHERE fitur = 'KODING' AND kunjungan_id = ? AND status = 'OK' ORDER BY id DESC LIMIT 1", [kunjunganId]);
  assert.ok(pg.token_masuk > 0 && pg.token_keluar > 0);
  assert.equal(pg.lokasi, 'ON_PREMISE');
  assert.equal(pg.prompt, null);
  assert.match(pg.prompt_hash, /^[0-9a-f]{64}$/);

  // Keputusan koder (tidak mengubah klaim).
  const valid = cari('ICD10', 'J18.9');
  assert.equal((await call('koder', 'POST', `/ai/koding/item/${valid.id}/putuskan`, { keputusan: 'DITERIMA' })).status, 200);
  const i10 = cari('ICD10', 'I10');
  assert.equal((await call('koder', 'POST', `/ai/koding/item/${i10.id}/putuskan`, { keputusan: 'DITOLAK' })).status, 422);
  assert.equal((await call('koder', 'POST', `/ai/koding/item/${i10.id}/putuskan`, { keputusan: 'DITOLAK', alasan: 'Hipertensi tidak ditangani' })).status, 200);
  assert.equal((await call('koder', 'POST', `/ai/koding/item/${cari('ICD10', 'Z99.999').id}/putuskan`, { keputusan: 'DITERIMA' })).status, 409);
  assert.equal((await call('koder', 'POST', `/ai/koding/item/${valid.id}/putuskan`, { keputusan: 'MUNGKIN' })).status, 422);
  assert.equal((await call('koder', 'POST', '/ai/koding/item/999999999/putuskan', { keputusan: 'DITERIMA' })).status, 404);
  const klaim = await queryOne('SELECT koding FROM klaim WHERE kunjungan_id = ?', [kunjunganId]);
  assert.ok(!klaim || !klaim.koding, 'saran AI tidak menulis ke klaim');
  const last = await call('koder', 'GET', `/ai/koding/${kunjunganId}`);
  assert.equal(last.json.data.id, r.json.data.id);
  const ev = await call('kelolaai', 'GET', `/ai/koding-evaluasi?dari=${formatTgl(new Date())}&sampai=${formatTgl(new Date())}`);
  assert.equal(ev.status, 200, pesan(ev));
  const e10 = ev.json.data.per_jenis.find((x) => x.jenis === 'ICD10');
  assert.ok(e10.diterima >= 1 && e10.ditolak >= 1 && e10.tidak_valid >= 3);
  assert.equal((await call('kelolaai', 'GET', '/ai/koding-evaluasi?dari=2026-13-01')).status, 422);

  // Dialek ANTHROPIC & OLLAMA.
  ai.reset();
  await setIntegrasi('AI_LLM', true, { penyedia: 'ANTHROPIC', base_url: `http://127.0.0.1:${ai.port}`, model: 'model-uji' }, { api_key: 'tiruan-ai-key' });
  const ra = await call('koder', 'POST', `/ai/koding/${kunjunganId}`);
  assert.equal(ra.status, 201, pesan(ra));
  const ka = ai.rekaman.find((x) => x.path === '/v1/messages');
  assert.equal(ka.header['anthropic-version'], '2023-06-01');
  assertTanpaIdentitas(ka.body, 'anthropic');
  ai.reset();
  await setIntegrasi('AI_LLM', true, { penyedia: 'OLLAMA', base_url: `http://127.0.0.1:${ai.port}`, model: 'model-uji', mode_json: true });
  const ro = await call('koder', 'POST', `/ai/koding/${kunjunganId}`);
  assert.equal(ro.status, 201, pesan(ro));
  const ko = ai.rekaman.find((x) => x.path === '/api/chat');
  assert.equal(JSON.parse(ko.body).format, 'json');
  assert.ok(!ko.ada_kunci);
  // Keluaran bukan JSON & penyedia galat.
  ai.atur({ koding: 'Maaf, saya tidak dapat membantu.' });
  const rj = await call('koder', 'POST', `/ai/koding/${kunjunganId}`);
  assert.equal(rj.status, 502);
  assert.equal(rj.json.error.code, 'AI_KELUARAN_TIDAK_VALID');
  ai.atur({ gagal: 500 });
  const rg = await call('koder', 'POST', `/ai/koding/${kunjunganId}`);
  assert.equal(rg.status, 502);
  assert.ok(await queryOne("SELECT id FROM ai_panggilan WHERE kunjungan_id = ? AND status = 'GAGAL'", [kunjunganId]));
  ai.reset();

  // Simpan prompt (sudah tersamar) → lalu dimatikan → dihapus.
  const sah = ids.dpia[2];
  await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: sah, simpan_prompt: true }));
  assert.equal((await call('koder', 'POST', `/ai/koding/${kunjunganId}`)).status, 201);
  const pp = await queryOne("SELECT id, prompt FROM ai_panggilan WHERE kunjungan_id = ? AND status = 'OK' ORDER BY id DESC LIMIT 1", [kunjunganId]);
  assert.ok(pp.prompt);
  assertTanpaIdentitas(pp.prompt, 'prompt tersimpan');
  assert.equal((await call('kelolaai', 'GET', `/ai/panggilan/${pp.id}`)).status, 200);
  await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: sah, simpan_prompt: false }));
  assert.equal((await queryOne('SELECT prompt FROM ai_panggilan WHERE id = ?', [pp.id])).prompt, null);

  // Batas laju per pengguna.
  await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: sah, batas_per_jam_pengguna: 1 }));
  const rl = await call('koder', 'POST', `/ai/koding/${kunjunganId}`);
  assert.equal(rl.status, 429);
  assert.equal(rl.json.error.code, 'AI_BATAS_LAJU');
  await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: sah }));

  // Penyedia EKSTERNAL (alamat publik) ditolak saat "hanya on-premise" — tidak ada data yang keluar.
  ai.reset();
  await setIntegrasi('AI_LLM', true, { penyedia: 'OPENAI_COMPAT', base_url: 'http://8.8.8.8:9/v1', model: 'model-uji' });
  const rx = await call('koder', 'POST', `/ai/koding/${kunjunganId}`);
  assert.equal(rx.status, 403, pesan(rx));
  assert.equal(rx.json.error.code, 'AI_EKSTERNAL_DITOLAK');
  assert.ok(await queryOne("SELECT id FROM ai_panggilan WHERE kunjungan_id = ? AND status = 'DITOLAK' AND kode_galat = 'AI_EKSTERNAL_DITOLAK'", [kunjunganId]));
  await setIntegrasi('AI_LLM', true, { penyedia: 'OPENAI_COMPAT', base_url: `http://127.0.0.1:${ai.port}/v1`, model: 'model-uji', mode_json: true });
  const lg = await call('kelolaai', 'GET', '/ai/panggilan?fitur=KODING');
  assert.equal(lg.status, 200);
  assert.ok(lg.json.data.every((x) => !('prompt' in x)));
  assert.equal((await call('koder', 'GET', '/ai/panggilan')).status, 403);
});

test('AI: pseudonimisasi (fungsi murni) & gagal-aman bila identitas tersisa', opts, async () => {
  const { samarkanTeks, cekBocor, parseJsonLonggar } = await import('../src/modules/ai/pseudonim.js');
  const idt = { nama: 'Tn. Budi Santoso', nik: '3201234567890123', no_rm: '00012345', no_bpjs: '0001234567890', no_hp: '081234567890', alamat: 'Jl. Kenanga 5', tanggal_lahir: '1970-02-03', nama_lain: ['dr. Andi Pratama'] };
  const t = 'Budi santoso (NIK 3201 2345 6789 0123, RM 00012345, BPJS 0001234567890) lahir 03-02-1970 di Jl. Kenanga 5, hp 0812-3456-7890, email budi@x.id; diperiksa dr. Andi. Pasien lain NIK 3171111111111111.';
  const s = samarkanTeks(t, idt);
  assert.deepEqual(cekBocor(s, idt), []);
  for (const x of ['Budi', 'santoso', '3201', '00012345', '0001234567890', '1970', 'Kenanga', '3456', 'budi@x.id', 'Andi', '3171111111111111']) assert.ok(!s.includes(x), `${x} tersamar`);
  assert.deepEqual(cekBocor('Budi datang', idt), ['Nama']);
  assert.deepEqual(parseJsonLonggar('Berikut:\n```json\n{"a":1}\n```'), { a: 1 });
  assert.equal(parseJsonLonggar('bukan json'), null);

  ai.reset();
  const { panggilLlm } = await import('../src/modules/ai/gerbang.js');
  // Lapis akhir (gerbang.siapkanPrompt): identitas mentah yang lolos dari penyamaran per-kolom tetap disamarkan
  // di gerbang SEBELUM dikirim — jaminan yang diuji: tidak ada identitas yang sampai ke penyedia (dibuktikan dari
  // rekaman server tiruan), dan pasien tetap terlayani (dulu: ditolak AI_PSEUDONIM_GAGAL).
  await panggilLlm({ user: { id: ids.pengguna[2] } }, { fitur: 'KODING', kunjunganId, system: 'prompt sistem tes', pesan: `Pasien ${NAMA} NIK ${NIK}`, identitas: { nama: NAMA, nik: NIK } });
  assert.ok(ai.rekaman.length >= 1, 'permintaan terkirim ke penyedia');
  const terkirim = bodiAi();
  assert.ok(!terkirim.includes(NIK), 'NIK tidak terkirim');
  // Periksa ISI PESAN ke model (bukan seluruh body): nama model uji ("model-uji") bisa kebetulan sama dengan
  // token nama "Uji" bila akhiran acak T diawali angka → tes flaky.
  const isiPesan = ai.rekaman.filter((r) => r.path !== '/v1/audio/transcriptions').map((r) => {
    try {
      return (JSON.parse(r.body).messages ?? []).map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
    } catch {
      return String(r.body);
    }
  }).join('\n');
  for (const t of NAMA.split(/[^\p{L}]+/u).filter((x) => x.length >= 3)) {
    assert.ok(!new RegExp(`(?<![\\p{L}])${t}(?![\\p{L}])`, 'iu').test(isiPesan), `token nama "${t}" tidak terkirim`);
  }
  assert.match(terkirim, /\[PASIEN\]/, 'nama diganti penanda');
});

test('AI scribe: persetujuan, transkripsi, audio dihapus, draf SOAP (tidak tersimpan ke RME)', opts, async () => {
  const { wavHening } = await import('../src/modules/ai/penyedia.js');
  const wav = () => new Blob([wavHening(1)], { type: 'audio/wav' });
  const form = (persetujuanId, blob = wav(), nama = 'rekaman.wav') => {
    const f = new FormData();
    f.append('kunjungan_id', String(kunjunganId));
    f.append('persetujuan_id', String(persetujuanId));
    f.append('file', blob, nama);
    return f;
  };
  const r0 = await call('dokter', 'POST', '/ai/scribe/transkripsi', form(1));
  assert.equal(r0.status, 503, pesan(r0)); // integrasi STT belum aktif
  await setIntegrasi('AI_STT', true, { penyedia: 'OPENAI_COMPAT', base_url: `http://127.0.0.1:${ai.port}/v1`, model: 'whisper-uji', bahasa: 'id' });

  assert.equal((await call('dokter', 'POST', '/ai/scribe/persetujuan', { kunjungan_id: kunjunganId, pemberi: 'PASIEN', nama_pemberi: NAMA, metode: 'LISAN_DISAKSIKAN', setuju: true })).status, 422); // saksi
  assert.equal((await call('dokter', 'POST', '/ai/scribe/persetujuan', { kunjungan_id: kunjunganId, pemberi: 'WALI', nama_pemberi: 'X', metode: 'TERTULIS', setuju: true })).status, 422); // hubungan
  assert.equal((await call('koder', 'POST', '/ai/scribe/persetujuan', { kunjungan_id: kunjunganId, pemberi: 'PASIEN', nama_pemberi: NAMA, metode: 'TERTULIS', setuju: true })).status, 403);
  const ps = await call('dokter', 'POST', '/ai/scribe/persetujuan', { kunjungan_id: kunjunganId, pemberi: 'PASIEN', nama_pemberi: NAMA, metode: 'LISAN_DISAKSIKAN', saksi: 'Ns. Dewi', setuju: true });
  assert.equal(ps.status, 201, pesan(ps));
  const persetujuanId = ps.json.data.id;

  assert.equal((await call('dokter', 'POST', '/ai/scribe/transkripsi', form(999999999))).status, 422);
  const pdf = new Blob([Buffer.from('%PDF-1.4 bukan audio sama sekali')], { type: 'audio/wav' });
  assert.equal((await call('dokter', 'POST', '/ai/scribe/transkripsi', form(persetujuanId, pdf))).status, 400);

  ai.reset();
  ai.atur({ transkrip: `Dokter: Nama lengkap? Pasien: ${NAMA}, NIK ${NIK}. Saya batuk lima hari, demam. Alamat ${ALAMAT}.` });
  const tr = await call('dokter', 'POST', '/ai/scribe/transkripsi', form(persetujuanId));
  assert.equal(tr.status, 201, pesan(tr));
  assert.equal(tr.json.data.status, 'SELESAI');
  assert.equal(tr.json.data.audio_tersimpan, false);
  assert.equal(tr.json.data.durasi_detik, 12);
  const row = await queryOne('SELECT audio_path, audio_dihapus_at FROM ai_transkripsi WHERE id = ?', [tr.json.data.id]);
  assert.equal(row.audio_path, null);
  assert.ok(row.audio_dihapus_at);
  assert.ok(ai.rekaman.some((x) => x.path === '/v1/audio/transcriptions'));

  const so = await call('dokter', 'POST', '/ai/scribe/soap', { kunjungan_id: kunjunganId, transkripsi_id: tr.json.data.id });
  assert.equal(so.status, 201, pesan(so));
  assert.equal(so.json.data.jenis, 'SOAP');
  assert.ok(so.json.data.isi.subjective && so.json.data.isi.plan);
  assert.equal(so.json.data.status, 'DRAF');
  assertTanpaIdentitas(bodiAi(), 'scribe SOAP');
  const jumlahCppt = (await queryOne('SELECT COUNT(*) AS n FROM cppt WHERE kunjungan_id = ? AND deleted_at IS NULL', [kunjunganId])).n;
  assert.equal(jumlahCppt, 1, 'draf tidak tersimpan otomatis sebagai CPPT');
  assert.equal((await call('dokter2', 'POST', `/ai/draf/${so.json.data.id}/status`, { status: 'DITERAPKAN' })).status, 403);
  assert.equal((await call('dokter', 'POST', `/ai/draf/${so.json.data.id}/status`, { status: 'DITERAPKAN' })).status, 200);
  assert.equal((await call('dokter', 'POST', `/ai/draf/${so.json.data.id}/status`, { status: 'DIBUANG' })).status, 409);

  // Retensi 24 jam → audio disimpan; cabut persetujuan → audio dihapus & unggah berikutnya ditolak.
  await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: ids.dpia[2], retensi_audio_jam: 24 }));
  const tr2 = await call('dokter', 'POST', '/ai/scribe/transkripsi', form(persetujuanId));
  assert.equal(tr2.status, 201, pesan(tr2));
  assert.equal(tr2.json.data.audio_tersimpan, true);
  const fileAudio = (await queryOne('SELECT audio_path FROM ai_transkripsi WHERE id = ?', [tr2.json.data.id])).audio_path;
  assert.ok(fs.existsSync(path.resolve(env.UPLOAD_DIR, 'private', 'ai-audio', fileAudio)));
  const cb = await call('dokter', 'POST', `/ai/scribe/persetujuan/${persetujuanId}/cabut`, { alasan: 'Pasien menarik persetujuan' });
  assert.equal(cb.status, 200, pesan(cb));
  assert.equal(cb.json.data.audio_dihapus, 1);
  assert.ok(!fs.existsSync(path.resolve(env.UPLOAD_DIR, 'private', 'ai-audio', fileAudio)));
  assert.equal((await call('dokter', 'POST', '/ai/scribe/transkripsi', form(persetujuanId))).status, 409);
  assert.equal((await call('dokter', 'POST', `/ai/scribe/persetujuan/${persetujuanId}/cabut`, { alasan: 'lagi' })).status, 409);
  await call('kelolaai', 'PUT', '/ai/pengaturan', pengaturanAi({ dpia_id: ids.dpia[2] }));
});

test('AI ringkasan pulang: draf isian Resume Medis tersamar', opts, async () => {
  ai.reset();
  assert.equal((await call('koder', 'POST', '/ai/ringkasan-pulang', { kunjungan_id: kunjunganId })).status, 403);
  const r = await call('dokter', 'POST', '/ai/ringkasan-pulang', { kunjungan_id: kunjunganId });
  assert.equal(r.status, 201, pesan(r));
  assert.equal(r.json.data.jenis, 'RINGKASAN_PULANG');
  for (const k of ['indikasi_rawat', 'kondisi_pulang', 'instruksi_pulang']) assert.ok(r.json.data.isi[k], k);
  assertTanpaIdentitas(bodiAi(), 'ringkasan pulang');
  assert.equal((await call('dokter', 'POST', '/ai/ringkasan-pulang', { kunjungan_id: 'x' })).status, 422);
  const pm = await call('kelolaai', 'GET', '/ai/pemakaian');
  assert.equal(pm.status, 200);
  assert.ok(pm.json.data.hari_ini.token > 0);
});

// =============================================================================
// TELE-EKSPERTISE ANTAR-RS
// =============================================================================
test('tele-ekspertise: mitra API ber-HMAC (hub–spoke), tunda/stabilisasi/jawab, rujukan, mitra manual', opts, async () => {
  const kodeHub = `UJH${T}`;
  const kodeSpoke = `UJS${T}`;
  const mitraBody = (x) => ({ kode: kodeHub, kode_kami: kodeSpoke, nama: `RS Pengampu Uji ${T}`, peran: 'PENGAMPU', mode: 'API', base_url: origin, rahasia: RAHASIA_MITRA, layanan: 'Penyakit dalam', aktif: true, ...x });
  assert.equal((await call('tanpa', 'POST', '/telekonsultasi/mitra', mitraBody())).status, 403);
  assert.equal((await call('mitra', 'POST', '/telekonsultasi/mitra', mitraBody({ rahasia: null }))).status, 422);
  assert.equal((await call('mitra', 'POST', '/telekonsultasi/mitra', mitraBody({ rahasia: 'pendek' }))).status, 422);
  assert.equal((await call('mitra', 'POST', '/telekonsultasi/mitra', mitraBody({ base_url: 'http://169.254.169.254' }))).status, 400);
  const a = await call('mitra', 'POST', '/telekonsultasi/mitra', mitraBody());
  assert.equal(a.status, 201, pesan(a));
  assert.equal(a.json.data.rahasia_terisi, true);
  assert.ok(!('rahasia' in a.json.data));
  ids.mitra.push(a.json.data.id);
  // Sisi "pengampu" (server yang sama) mengenal RS ini sebagai RS diampu.
  const b = await call('mitra', 'POST', '/telekonsultasi/mitra', mitraBody({ kode: kodeSpoke, kode_kami: kodeHub, nama: `RS Diampu Uji ${T}`, peran: 'DIAMPU' }));
  assert.equal(b.status, 201, pesan(b));
  ids.mitra.push(b.json.data.id);
  assert.equal((await call('mitra', 'POST', '/telekonsultasi/mitra', mitraBody())).status, 422); // kode ganda

  // Permintaan KELUAR (spoke) — teks memuat identitas, harus tersamar di sisi pengampu.
  const k = await call('dokter', 'POST', '/telekonsultasi/ekspertise', {
    arah: 'KELUAR', mitra_id: a.json.data.id, kunjungan_id: kunjunganId, layanan: 'Penyakit dalam', urgensi: 'SEGERA',
    pertanyaan: `Mohon saran tata laksana pneumonia pada ${NAMA} (NIK ${NIK})`, ringkasan_klinis: `Demam 5 hari, alamat ${ALAMAT}`, diagnosa_kerja: 'Pneumonia komunitas',
    lampiran: [{ judul: 'EKG', isi: 'Sinus takikardia 110x/menit' }],
  });
  assert.equal(k.status, 201, pesan(k));
  const keluar = k.json.data;
  assert.equal(keluar.sinkron, 'TERKIRIM', JSON.stringify(keluar.outbox));
  assert.ok(keluar.ref_mitra);
  const masuk = await queryOne("SELECT * FROM tele_ekspertise WHERE arah = 'MASUK' AND mitra_id = ? AND ref_mitra = ?", [b.json.data.id, String(keluar.id)]);
  assert.ok(masuk, 'permintaan tercatat di sisi pengampu');
  assert.equal(String(masuk.id), keluar.ref_mitra);
  assert.equal(masuk.pasien_id, null);
  assert.equal(masuk.pasien_jk, 'P');
  assert.equal(masuk.pasien_inisial, 'KWU');
  for (const isi of [masuk.pertanyaan, masuk.ringkasan_klinis]) assertTanpaIdentitas(isi, 'tele-ekspertise');
  assert.match(masuk.pertanyaan, /\[PASIEN\]/);

  // Permintaan antar-RS palsu / tanpa tanda tangan / kedaluwarsa → 401.
  const palsu = { ref: '1', layanan: 'x', urgensi: 'BIASA', pertanyaan: 'x', pasien: {} };
  assert.equal((await call(null, 'POST', '/telekonsultasi/antar-rs/masuk', palsu)).status, 401);
  const { tandaTangan } = await import('../src/modules/telekonsultasi/ekspertise.js');
  const lama = String(Math.floor(Date.now() / 1000) - 3600);
  assert.equal((await call(null, 'POST', '/telekonsultasi/antar-rs/masuk', palsu, { 'X-Tele-Pengirim': kodeSpoke, 'X-Tele-Waktu': lama, 'X-Tele-Tanda': tandaTangan(RAHASIA_MITRA, lama, palsu) })).status, 401);
  const kini = String(Math.floor(Date.now() / 1000));
  assert.equal((await call(null, 'POST', '/telekonsultasi/antar-rs/masuk', palsu, { 'X-Tele-Pengirim': kodeSpoke, 'X-Tele-Waktu': kini, 'X-Tele-Tanda': tandaTangan('rahasia-salah-rahasia-salah-rahasia-salah', kini, palsu) })).status, 401);

  // Hub: alur status.
  assert.equal((await call('dokter2', 'POST', `/telekonsultasi/ekspertise/${masuk.id}/jawab`, { temuan: 'x', rekomendasi: 'y' })).status, 409); // belum diterima
  assert.equal((await call('dokter2', 'POST', `/telekonsultasi/ekspertise/${masuk.id}/status`, { status: 'DITOLAK' })).status, 422);
  const stb = await call('dokter2', 'POST', `/telekonsultasi/ekspertise/${masuk.id}/status`, { status: 'STABILISASI', alasan: 'Berikan O2 & cairan, rujuk bila SpO2 < 92%' });
  assert.equal(stb.status, 200, pesan(stb));
  assert.equal((await queryOne('SELECT status, alasan_status FROM tele_ekspertise WHERE id = ?', [keluar.id])).status, 'STABILISASI');
  assert.equal((await call('dokter', 'POST', `/telekonsultasi/ekspertise/${keluar.id}/status`, { status: 'DITERIMA' })).status, 409); // arah KELUAR
  const jw = await call('dokter2', 'POST', `/telekonsultasi/ekspertise/${masuk.id}/jawab`, { temuan: 'Pneumonia CURB-65 skor 1', rekomendasi: 'Antibiotik empiris; rujuk bila memburuk', saran_rujuk: true });
  assert.equal(jw.status, 200, pesan(jw));
  const kk = await call('dokter', 'GET', `/telekonsultasi/ekspertise/${keluar.id}`);
  assert.equal(kk.json.data.status, 'DIJAWAB');
  assert.equal(kk.json.data.saran_rujuk, 1);
  assert.match(kk.json.data.jawaban_rekomendasi, /Antibiotik empiris/);
  assert.ok(kk.json.data.penjawab_nama);

  // Tautkan rujukan keluar (rekomendasi rujuk).
  const rj = await call('admin', 'POST', '/rujukan', { arah: 'KELUAR', pasien_id: ids.pasienUtama, kunjungan_id: kunjunganId, faskes_nama: `RS Pengampu Uji ${T}`, alasan: 'KOMPETENSI' });
  assert.equal(rj.status, 201, pesan(rj));
  ids.rujukan.push(rj.json.data.id);
  assert.equal((await call('dokter', 'POST', `/telekonsultasi/ekspertise/${keluar.id}/rujukan`, { rujukan_id: 999999999 })).status, 422);
  assert.equal((await call('dokter', 'POST', `/telekonsultasi/ekspertise/${keluar.id}/rujukan`, { rujukan_id: rj.json.data.id })).status, 200);

  const sl = await call('dokter', 'POST', `/telekonsultasi/ekspertise/${keluar.id}/selesai`);
  assert.equal(sl.status, 200, pesan(sl));
  assert.equal((await queryOne('SELECT status FROM tele_ekspertise WHERE id = ?', [masuk.id])).status, 'SELESAI');
  assert.equal((await call('dokter', 'POST', `/telekonsultasi/ekspertise/${keluar.id}/kirim-ulang`)).status, 409);

  // Mitra MANUAL: respons pengampu dicatat petugas.
  const c = await call('mitra', 'POST', '/telekonsultasi/mitra', { kode: `UJM${T}`, nama: `RS Manual Uji ${T}`, peran: 'KEDUANYA', mode: 'MANUAL', aktif: true });
  assert.equal(c.status, 201, pesan(c));
  ids.mitra.push(c.json.data.id);
  const km = await call('dokter', 'POST', '/telekonsultasi/ekspertise', { arah: 'KELUAR', mitra_id: c.json.data.id, kunjungan_id: kunjunganId, layanan: 'Kardiologi', pertanyaan: 'Interpretasi EKG' });
  assert.equal(km.status, 201, pesan(km));
  assert.equal(km.json.data.sinkron, 'TIDAK_PERLU');
  assert.equal((await call('dokter', 'POST', `/telekonsultasi/ekspertise/${km.json.data.id}/respons`, { status: 'DIJAWAB', temuan: 'Sinus' })).status, 422);
  const rm = await call('dokter', 'POST', `/telekonsultasi/ekspertise/${km.json.data.id}/respons`, { status: 'DIJAWAB', temuan: 'Sinus takikardia', rekomendasi: 'Atasi demam', penjawab_nama: 'dr. X, Sp.JP' });
  assert.equal(rm.status, 200, pesan(rm));
  assert.equal(rm.json.data.status, 'DIJAWAB');
  const mm = await call('dokter2', 'POST', '/telekonsultasi/ekspertise', { arah: 'MASUK', mitra_id: c.json.data.id, pasien_inisial: 'AB', pasien_umur_tahun: 3, pasien_jk: 'L', layanan: 'Anak', urgensi: 'GAWAT', pertanyaan: 'Kejang demam berulang' });
  assert.equal(mm.status, 201, pesan(mm));
  assert.equal(mm.json.data.arah, 'MASUK');
  const ls = await call('dokter', 'GET', '/telekonsultasi/ekspertise?arah=KELUAR');
  assert.ok(ls.json.data.some((x) => x.id === keluar.id));
  assert.equal((await call('tanpa', 'GET', '/telekonsultasi/ekspertise')).status, 403);
  const mt = await call('mitra', 'DELETE', `/telekonsultasi/mitra/${c.json.data.id}`);
  assert.equal(mt.status, 422); // masih ada permintaan berjalan (MASUK DIKIRIM)
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch (e) {
      console.error('[bersih]', e.message);
    }
  };
  if (server) await new Promise((r) => server.close(r));
  if (ai) await ai.tutup();
  if (dbOk) {
    const kunj = ids.kunjungan.length ? ids.kunjungan : [0];
    const pas = ids.pasien.length ? ids.pasien : [0];
    // Data AI & tele milik uji.
    const tr = await query('SELECT audio_path FROM ai_transkripsi WHERE kunjungan_id IN (?) AND audio_path IS NOT NULL', [kunj]).catch(() => []);
    for (const t of tr) fs.rmSync(path.resolve(env.UPLOAD_DIR, 'private', 'ai-audio', t.audio_path), { force: true });
    await hapus('DELETE FROM ai_draf WHERE kunjungan_id IN (?)', [kunj]);
    await hapus('DELETE FROM ai_transkripsi WHERE kunjungan_id IN (?)', [kunj]);
    await hapus('DELETE FROM ai_persetujuan_rekam WHERE kunjungan_id IN (?)', [kunj]);
    await hapus('DELETE FROM ai_saran_koding WHERE kunjungan_id IN (?)', [kunj]);
    await hapus('DELETE FROM ai_panggilan WHERE kunjungan_id IN (?) OR pengguna_id IN (?)', [kunj, ids.pengguna.length ? ids.pengguna : [0]]);
    if (ids.mitra.length) await hapus('DELETE FROM tele_ekspertise WHERE mitra_id IN (?)', [ids.mitra]);
    if (ids.mitra.length) await hapus('DELETE FROM tele_mitra WHERE id IN (?)', [ids.mitra]);
    await hapus('DELETE FROM tele_sesi WHERE pasien_id IN (?)', [pas]);
    if (ids.rujukan.length) await hapus('DELETE FROM rujukan WHERE id IN (?)', [ids.rujukan]);
    // Kunjungan & turunannya.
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
    await hapus('DELETE FROM jadwal_dokter WHERE unit_id = ?', [ids.unit ?? 0]);
    if (ids.nakes.length) await hapus('DELETE FROM nakes WHERE id IN (?)', [ids.nakes]);
    if (ids.unit) await hapus('DELETE FROM unit WHERE id = ?', [ids.unit]);
    if (ids.icd.length) await hapus('DELETE FROM icd10 WHERE kode IN (?)', [ids.icd]);
    // Konfigurasi global dikembalikan.
    const p = cadangan.aiPengaturan;
    if (p) {
      await hapus(
        `UPDATE ai_pengaturan SET dpia_id = ?, hanya_on_premise = ?, izinkan_eksternal = ?, eksternal_dasar = ?, eksternal_disetujui_by = ?, eksternal_disetujui_at = ?, simpan_prompt = ?,
                retensi_prompt_hari = ?, retensi_audio_jam = ?, batas_per_jam_pengguna = ?, batas_token_harian = ?, biaya_per_1k_masuk = ?, biaya_per_1k_keluar = ?,
                biaya_per_menit_audio = ?, anggaran_bulanan = ? WHERE id = 1`,
        [p.dpia_id, p.hanya_on_premise, p.izinkan_eksternal, p.eksternal_dasar, p.eksternal_disetujui_by, p.eksternal_disetujui_at, p.simpan_prompt, p.retensi_prompt_hari, p.retensi_audio_jam,
          p.batas_per_jam_pengguna, p.batas_token_harian, p.biaya_per_1k_masuk, p.biaya_per_1k_keluar, p.biaya_per_menit_audio, p.anggaran_bulanan],
      );
    }
    for (const f of cadangan.aiFitur ?? []) await hapus('UPDATE ai_fitur SET aktif = ?, diaktifkan_by = ?, diaktifkan_at = ?, catatan = ? WHERE kode = ?', [f.aktif, f.diaktifkan_by, f.diaktifkan_at, f.catatan, f.kode]);
    if (ids.dpia.length) await hapus('DELETE FROM pdp_dpia WHERE id IN (?)', [ids.dpia]);
    for (const k of ['AI_LLM', 'AI_STT', 'TELEMEDIS_VIDEO']) {
      await hapus('DELETE FROM integrasi WHERE kode = ?', [k]);
      const c = cadangan[k];
      if (c) await hapus('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [c.kode, c.aktif, c.mode, JSON.stringify(c.konfigurasi ?? {}), c.rahasia]);
    }
    await hapus("DELETE FROM pengaturan WHERE kunci = 'telekonsultasi'");
    if (cadangan.peng) await hapus("INSERT INTO pengaturan (kunci, nilai, is_publik) VALUES ('telekonsultasi', ?, 0)", [JSON.stringify(cadangan.peng.nilai)]);
    (await import('../src/core/integrasi.js')).invalidateIntegrasi();
    if (ids.pengguna.length) await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  }
  await new Promise((r) => setTimeout(r, 500)); // pendengar event kunjungan (latar) selesai dulu
  const { tutupPekerja } = await import('../src/core/pekerja.js');
  await tutupPekerja();
  await pool.end();
});
