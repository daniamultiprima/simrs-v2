/**
 * Uji PAKET E — keandalan & observabilitas (N2-32, N2-33, N2-36; migrasi 720–721).
 *
 *  A. Unit (tanpa DB): format metrik Prometheus, label rute (termasuk setelah galat), proteksi
 *     /metrics (token/IP/CIDR), konfigurasi adapter Socket.IO, kondisi alert, minimisasi &
 *     format syslog RFC 5424 SIEM.
 *  B. Integrasi (DB uji, app in-process): kunci pekerja lintas instans (GET_LOCK) + status
 *     pekerja_latar, /health/ready, /metrics (401/200 + label rute), API observabilitas
 *     (200/403/422), alert AKTIF→PULIH, ambang (422/200), SIEM end-to-end via syslog TCP & HTTP
 *     webhook tiruan (minimisasi, HMAC, coba ulang), validasi konfigurasi SIEM, room unit:SISTEM.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/paket-e-keandalan.test.js
 * Bagian B dilewati bila DB tidak terjangkau, belum dimigrasi 720/721, atau DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const TOKEN_METRIK = `uji-metrik-${crypto.randomBytes(12).toString('hex')}`;
process.env.METRICS_TOKEN = TOKEN_METRIK;
delete process.env.METRICS_IZIN_IP;

const metrik = await import('../src/core/metrik.js');
const obs = await import('../src/core/observabilitas.js');
const { konfigurasiAdapter } = await import('../src/realtime/adapter.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const pekerja = await import('../src/core/pekerja.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM pekerja_latar LIMIT 1');
    await queryOne('SELECT 1 FROM siem_antrian LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 720/721 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toLowerCase();
const ids = { peran: [], pengguna: [] };
const pekerjaUji = [];
const cookies = {};
let server;
let root;
let siap = null;
let integrasiSiemAwal = null;
let ambangAwal;

after(async () => {
  if (dbOk) {
    try {
      if (pekerjaUji.length) {
        await query('DELETE FROM pekerja_latar WHERE nama IN (?)', [pekerjaUji]);
        await query('DELETE FROM observabilitas_alert WHERE kode IN (?)', [pekerjaUji.map((n) => `PEKERJA_GAGAL:${n}`)]);
      }
      await query("DELETE FROM siem_antrian WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.username')) LIKE ?", [`uji-e-${T}%`]);
      if (siap) {
        const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
        if (integrasiSiemAwal) {
          await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [
            integrasiSiemAwal.aktif, integrasiSiemAwal.mode, JSON.stringify(integrasiSiemAwal.konfigurasi ?? {}), integrasiSiemAwal.rahasia, 'SIEM',
          ]);
        } else await query("DELETE FROM integrasi WHERE kode = 'SIEM'");
        invalidateIntegrasi('SIEM');
        if (ambangAwal === null) await query("DELETE FROM pengaturan WHERE kunci = 'observabilitas'");
        else if (ambangAwal) await query("UPDATE pengaturan SET nilai = ? WHERE kunci = 'observabilitas'", [JSON.stringify(ambangAwal)]);
      }
      if (ids.pengguna.length) await query('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
      if (ids.peran.length) await query('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    } catch (err) {
      console.error('pembersihan gagal:', err.message);
    }
  }
  server?.close();
  await pekerja.tutupPekerja();
  await pool.end();
});

// =============================================================================
// A. UNIT
// =============================================================================
test('metrik: escape label, format angka, histogram kumulatif & +Inf = count', async () => {
  assert.equal(metrik.escLabel('a"b\\c\nd'), 'a\\"b\\\\c\\nd');
  assert.equal(metrik.teksLabel({ a: 1, b: 'x' }), '{a="1",b="x"}');
  assert.equal(metrik.teksLabel({}), '');
  assert.equal(metrik.angka(Infinity), '+Inf');
  assert.equal(metrik.angka(Number.NaN), 'NaN');
  metrik.resetMetrikHttp();
  metrik.catatRequest({ method: 'GET', route: '/uji/:id', status: 200, detik: 0.003 });
  metrik.catatRequest({ method: 'GET', route: '/uji/:id', status: 500, detik: 0.2 });
  const teks = await metrik.renderMetrik();
  assert.match(teks, /^simrs_http_requests_total\{method="GET",route="\/uji\/:id",status="200"\} 1$/m);
  assert.match(teks, /^simrs_http_requests_total\{method="GET",route="\/uji\/:id",status="500"\} 1$/m);
  assert.match(teks, /^simrs_http_request_duration_seconds_bucket\{method="GET",route="\/uji\/:id",le="0.005"\} 1$/m);
  assert.match(teks, /^simrs_http_request_duration_seconds_bucket\{method="GET",route="\/uji\/:id",le="0.25"\} 2$/m);
  assert.match(teks, /^simrs_http_request_duration_seconds_bucket\{method="GET",route="\/uji\/:id",le="\+Inf"\} 2$/m);
  assert.match(teks, /^simrs_http_request_duration_seconds_count\{method="GET",route="\/uji\/:id"\} 2$/m);
  assert.match(teks, /^# TYPE simrs_db_pool_koneksi gauge$/m);
  // Setiap baris sampel: nama{label} nilai — tanpa baris kosong di tengah.
  for (const l of teks.trim().split('\n')) assert.ok(l.startsWith('#') || /^[a-zA-Z_:][a-zA-Z0-9_:]*(\{.*\})? \S+$/.test(l), `baris tidak sah: ${l}`);
  const r = metrik.ringkasanHttp();
  assert.equal(r.galat_5xx, 1);
  assert.equal(r.rute[0].route, '/uji/:id');
  metrik.resetMetrikHttp();
});

test('metrik: label rute = pola Express (bukan URL/ID), tetap benar setelah galat async', async () => {
  metrik.resetMetrikHttp();
  const app = express();
  app.use(metrik.middlewareMetrik);
  const dalam = express.Router();
  dalam.get('/:id', async (req, res) => {
    if (req.params.id === 'galat') throw new Error('boom');
    res.json({ ok: 1 });
  });
  const tengah = express.Router();
  tengah.use('/pasien', dalam);
  app.use('/api/v1', tengah);
  app.use((_req, res) => res.status(404).end());
  app.use((_err, _req, res, _next) => res.status(500).end());
  const s = app.listen(0);
  await new Promise((r) => s.once('listening', r));
  const b = `http://127.0.0.1:${s.address().port}`;
  for (const p of ['/api/v1/pasien/3201234567890001', '/api/v1/pasien/galat', '/api/v1/tidak-ada']) await (await fetch(b + p)).arrayBuffer();
  s.close();
  await new Promise((r) => setTimeout(r, 20));
  const teks = await metrik.renderMetrik();
  assert.match(teks, /simrs_http_requests_total\{method="GET",route="\/api\/v1\/pasien\/:id",status="200"\} 1/);
  assert.match(teks, /simrs_http_requests_total\{method="GET",route="\/api\/v1\/pasien\/:id",status="500"\} 1/);
  assert.match(teks, /simrs_http_requests_total\{method="GET",route="tidak_cocok",status="404"\} 1/);
  assert.doesNotMatch(teks, /3201234567890001/, 'ID/NIK di URL tidak boleh menjadi label');
  metrik.resetMetrikHttp();
});

test('proteksi /metrics: token minimal 24, IP & CIDR (IPv4-mapped), nonaktif bila kosong', () => {
  assert.equal(obs.konfigurasiMetrik({}).aktif, false);
  assert.throws(() => obs.konfigurasiMetrik({ METRICS_TOKEN: 'pendek' }), /24/);
  assert.throws(() => obs.konfigurasiMetrik({ METRICS_IZIN_IP: '10.0.0.0/33' }), /prefiks/);
  assert.throws(() => obs.konfigurasiMetrik({ METRICS_IZIN_IP: 'server-prometheus' }), /bukan alamat/);
  const c = obs.konfigurasiMetrik({ METRICS_IZIN_IP: '10.1.0.0/16, 192.168.5.7, ::1' });
  assert.equal(c.aktif, true);
  assert.equal(obs.ipDiizinkan(c, '10.1.200.3'), true);
  assert.equal(obs.ipDiizinkan(c, '::ffff:10.1.2.3'), true);
  assert.equal(obs.ipDiizinkan(c, '::ffff:10.2.0.1'), false);
  assert.equal(obs.ipDiizinkan(c, '192.168.5.7'), true);
  assert.equal(obs.ipDiizinkan(c, '192.168.5.8'), false);
  assert.equal(obs.ipDiizinkan(c, '::1'), true);
  assert.equal(obs.ipDiizinkan(obs.konfigurasiMetrik({ METRICS_TOKEN: 'x'.repeat(24) }), '127.0.0.1'), false, 'tanpa daftar IP → hanya token');
});

test('adapter Socket.IO: bawaan memori; redis wajib REDIS_URL; jenis/prefiks tak dikenal ditolak', () => {
  assert.deepEqual(konfigurasiAdapter({}), { jenis: 'memori' });
  assert.deepEqual(konfigurasiAdapter({ SOCKET_ADAPTER: 'memory' }), { jenis: 'memori' });
  assert.throws(() => konfigurasiAdapter({ SOCKET_ADAPTER: 'redis' }), /REDIS_URL/);
  assert.throws(() => konfigurasiAdapter({ SOCKET_ADAPTER: 'kafka' }), /tidak dikenal/);
  assert.throws(() => konfigurasiAdapter({ SOCKET_ADAPTER: 'redis', REDIS_URL: 'redis://x:6379', REDIS_PREFIKS: 'a b' }), /REDIS_PREFIKS/);
  const r = konfigurasiAdapter({ SOCKET_ADAPTER: 'REDIS', REDIS_URL: 'rediss://:rahasia@10.0.0.5:6380/0' });
  assert.equal(r.jenis, 'redis');
  assert.equal(r.prefiks, `simrs:${env.DB_NAME}`);
});

test('alert: antrean macet (PERINGATAN/KRITIS), integrasi nonaktif dilewati, pekerja gagal & terlambat', async () => {
  const { hitungKondisi, batasTerlambatDetik, SKEMA_AMBANG } = await import('../src/modules/observabilitas/alert.js');
  const ambang = SKEMA_AMBANG.parse({});
  assert.equal(batasTerlambatDetik(60, 3), 360, 'min. interval + 5 menit');
  assert.equal(batasTerlambatDetik(3600, 3), 10800);
  const antrean = [
    { kode: 'satusehat', label: 'SATUSEHAT', tersedia: true, integrasi_aktif: true, tertunda: 10, tertua_detik: 61 * 60, gagal_24j: 0 },
    { kode: 'bpjs_antrean', label: 'BPJS', tersedia: true, integrasi_aktif: true, tertunda: 3, tertua_detik: 95 * 60, gagal_24j: 60 },
    { kode: 'notifikasi', label: 'Notif', tersedia: true, integrasi_aktif: false, tertunda: 99, tertua_detik: 999 * 60, gagal_24j: 999 },
    { kode: 'siem', label: 'SIEM', tersedia: false, integrasi_aktif: true },
  ];
  const pekerjaRows = [
    { nama: 'a', gagal_beruntun: 3, galat_terakhir: 'koneksi ditolak', detik_sejak_selesai: 10 },
    { nama: 'b', gagal_beruntun: 0, detik_sejak_selesai: 4000 },
  ];
  const terdaftar = [
    { nama: 'b', intervalMs: 60_000 },
    { nama: 'c', intervalMs: 60_000 },
    { nama: 'd', intervalMs: null },
  ];
  const k = hitungKondisi({ antrean, pekerja: pekerjaRows, terdaftar, uptimeDetik: 3600, ambang });
  const per = Object.fromEntries(k.map((x) => [x.kode, x]));
  assert.equal(per['ANTREAN:satusehat'].tingkat, 'PERINGATAN');
  assert.equal(per['ANTREAN:bpjs_antrean'].tingkat, 'KRITIS', '≥ 3× ambang 30 menit');
  assert.ok(per['ANTREAN_GAGAL:bpjs_antrean']);
  assert.ok(!per['ANTREAN:notifikasi'] && !per['ANTREAN_GAGAL:notifikasi'], 'integrasi nonaktif tidak dinilai');
  assert.equal(per['PEKERJA_GAGAL:a'].tingkat, 'KRITIS');
  assert.ok(per['PEKERJA_MACET:b'], 'selesai 4000 dtk lalu dengan jadwal 60 dtk');
  assert.ok(per['PEKERJA_MACET:c'], 'terdaftar tetapi tak pernah selesai setelah lama berjalan');
  assert.ok(!per['PEKERJA_MACET:a'] && !per['PEKERJA_MACET:d'], 'tidak terdaftar / tanpa jadwal tidak dinilai terlambat');
  // Masa tenggang setelah start: status lama instans mati tidak langsung memicu alert.
  const k2 = hitungKondisi({ antrean: [], pekerja: pekerjaRows, terdaftar, uptimeDetik: 30, ambang });
  assert.ok(!k2.some((x) => x.kode.startsWith('PEKERJA_MACET:')), 'baru start 30 dtk → belum dinilai terlambat');
  assert.ok(k2.some((x) => x.kode === 'PEKERJA_GAGAL:a'), 'gagal beruntun tetap dinilai');
});

test('SIEM: minimisasi (tanpa no_rm/galat, NIK di path disamarkan), syslog RFC 5424 & octet-counting', async () => {
  const siem = await import('../src/modules/keamanan/siem.js');
  const p = siem.minimalkan({
    t: '2026-11-17T03:00:00.000Z',
    tipe: 'KEAMANAN',
    event: 'BREAK_THE_GLASS',
    request_id: 'abc',
    pengguna_id: 7,
    ip: '10.0.0.9',
    method: 'POST',
    path: '/api/v1/bpjs/peserta/nik/3201234567890001',
    pasien_id: 12,
    no_rm: '00-12-34',
    galat: 'stack rahasia',
    alasan: 'pasien Budi kecelakaan',
    rusak: { seq: 9, alasan: 'x' },
  });
  assert.equal(p.event, 'BREAK_THE_GLASS');
  assert.equal(p.path, '/api/v1/bpjs/peserta/nik/:x');
  assert.equal(p.pasien_id, 12);
  assert.equal(p.rusak_seq, 9);
  for (const k of ['no_rm', 'galat', 'alasan', 'tipe', 'rusak']) assert.ok(!(k in p), `${k} tidak boleh diteruskan`);
  assert.equal(siem.tingkatEvent('AUDIT_RUSAK'), 2);
  assert.equal(siem.tingkatEvent('TAK_DIKENAL'), 5);
  const msg = siem.formatSyslog({ tingkat: 4, waktuIso: p.waktu, hostname: 'srv simrs', appName: 'simrs', procId: 123, msgId: 'LOGIN_GAGAL', msg: siem.jsonAscii({ u: 'dr. Siti — é' }) });
  assert.equal(msg, '<84>1 2026-11-17T03:00:00.000Z srvsimrs simrs 123 LOGIN_GAGAL - {"u":"dr. Siti \\u2014 \\u00e9"}');
  assert.ok(/^[\x20-\x7e]+$/.test(msg), 'MSG ASCII murni (MSG-ANY tanpa BOM)');
  assert.equal(siem.bingkaiOktet('é'), '2 é', 'panjang dalam byte UTF-8');
  assert.equal(siem.tokenSyslog('', 10), '-');
  assert.equal(siem.auditRelevan({ aksi: 'LOGIN', entitas: 'pengguna' }), true);
  assert.equal(siem.auditRelevan({ aksi: 'LOGIN_GAGAL', entitas: 'pengguna' }), false);
  assert.equal(siem.auditRelevan({ aksi: 'UPDATE', entitas: 'peran' }), true);
  assert.equal(siem.auditRelevan({ aksi: 'CREATE', entitas: 'resep' }), false);
});

// =============================================================================
// B. INTEGRASI
// =============================================================================
async function buatPengguna(nama, izin) {
  const pr = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJE_${nama}_${T}`.toUpperCase(), `Uji E ${nama} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(pr.insertId);
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`uje.${nama}.${T}`, `Uji ${nama}`, pr.insertId]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}

async function call(siapa, method, path, body) {
  const res = await fetch(root + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa] ?? '', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const teks = await res.text();
  let json = null;
  try {
    json = JSON.parse(teks);
  } catch {
    /* bukan JSON */
  }
  return { status: res.status, json, teks, headers: res.headers };
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.sa = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
    await buatPengguna('kasir', ['kasir.lihat']);
    integrasiSiemAwal = await queryOne("SELECT aktif, mode, konfigurasi, rahasia FROM integrasi WHERE kode = 'SIEM'");
    const a = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'observabilitas'");
    ambangAwal = a ? a.nilai : null;
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    root = `http://127.0.0.1:${server.address().port}`;
  })();
  return siap;
}

test('pekerja: status tercatat, galat beruntun, tanpa tumpang-tindih & kunci lintas instans (GET_LOCK)', opts, async () => {
  const nama = `uji-e-${T}`;
  pekerjaUji.push(nama);
  const ok1 = await pekerja.jalankanPekerja(nama, async () => 42, { intervalMs: 60_000 });
  assert.deepEqual(ok1, { jalan: true, ok: true, hasil: 42 });
  let row = await queryOne('SELECT * FROM pekerja_latar WHERE nama = ?', [nama]);
  assert.equal(Number(row.jumlah_sukses), 1);
  assert.equal(Number(row.interval_detik), 60);
  assert.equal(row.instans, pekerja.ID_INSTANS);
  assert.ok(row.terakhir_sukses);

  const g = await pekerja.jalankanPekerja(nama, async () => {
    throw new Error('sengaja gagal');
  });
  assert.equal(g.ok, false);
  await pekerja.jalankanPekerja(nama, async () => {
    throw new Error('sengaja gagal lagi');
  });
  row = await queryOne('SELECT * FROM pekerja_latar WHERE nama = ?', [nama]);
  assert.equal(Number(row.gagal_beruntun), 2);
  assert.equal(row.galat_terakhir, 'sengaja gagal lagi');
  assert.equal(Number(row.jumlah_gagal), 2);

  // Dalam proses: putaran kedua saat yang pertama masih berjalan dilewati.
  let lepas;
  const tahan = new Promise((r) => (lepas = r));
  const p1 = pekerja.jalankanPekerja(nama, () => tahan);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(await pekerja.jalankanPekerja(nama, async () => 1), { jalan: false, alasan: 'BERJALAN' });
  lepas('ok');
  assert.equal((await p1).ok, true);
  row = await queryOne('SELECT gagal_beruntun FROM pekerja_latar WHERE nama = ?', [nama]);
  assert.equal(Number(row.gagal_beruntun), 0, 'sukses mereset galat beruntun');

  // Antar-instans: koneksi lain (= instans lain) memegang kunci → putaran dilewati.
  const conn = await pool.getConnection();
  try {
    const [[k]] = await conn.query("SELECT GET_LOCK(LEFT(CONCAT(DATABASE(), ':pk:', ?), 64), 0) AS dapat", [nama]);
    assert.equal(Number(k.dapat), 1);
    let dipanggil = false;
    const r = await pekerja.jalankanPekerja(nama, async () => {
      dipanggil = true;
    });
    assert.deepEqual(r, { jalan: false, alasan: 'INSTANS_LAIN' });
    assert.equal(dipanggil, false);
    await conn.query("SELECT RELEASE_LOCK(LEFT(CONCAT(DATABASE(), ':pk:', ?), 64))", [nama]);
  } finally {
    conn.release();
  }
  assert.equal((await pekerja.jalankanPekerja(nama, async () => 'lagi')).ok, true, 'kunci lepas → instans ini mengambil alih');
  await assert.rejects(() => pekerja.jalankanPekerja('Nama Tidak Sah', async () => 1), /tidak valid/);
});

test('/health/ready 200 + /metrics: 401 tanpa/salah token, 200 dengan token, label rute API', opts, async () => {
  await persiapan();
  const ready = await call('anon', 'GET', '/health/ready');
  assert.equal(ready.status, 200, ready.teks);
  assert.equal(ready.json.status, 'siap');
  assert.equal(ready.json.cek.database.ok, true);
  assert.equal(ready.headers.get('cache-control'), 'no-store');
  assert.equal((await call('anon', 'GET', '/health/live')).status, 200);
  assert.equal((await call('anon', 'GET', '/health')).status, 200, 'endpoint lama tetap');

  assert.equal((await call('sa', 'GET', '/api/v1/observabilitas/ringkasan')).status, 200);
  const tanpa = await fetch(`${root}/metrics`);
  assert.equal(tanpa.status, 401);
  assert.match(tanpa.headers.get('www-authenticate') ?? '', /Bearer/);
  assert.equal((await fetch(`${root}/metrics`, { headers: { Authorization: 'Bearer salah-token-yang-cukup-panjang-123' } })).status, 401);
  // X-Forwarded-For palsu tidak membuka akses (yang dicek alamat TCP asli).
  assert.equal((await fetch(`${root}/metrics`, { headers: { 'X-Forwarded-For': '127.0.0.1' } })).status, 401);
  const res = await fetch(`${root}/metrics`, { headers: { Authorization: `Bearer ${TOKEN_METRIK}` } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/plain; version=0\.0\.4/);
  const teks = await res.text();
  assert.match(teks, /simrs_http_requests_total\{method="GET",route="\/api\/v1\/observabilitas\/ringkasan",status="200"\} \d+/);
  assert.match(teks, /^simrs_db_up 1$/m);
  assert.match(teks, /simrs_antrean_tertunda\{antrean="satusehat"\} \d+/);
  assert.match(teks, /simrs_pekerja_gagal_beruntun\{pekerja="uji-e-/);
  assert.match(teks, /simrs_metrik_kolektor_gagal 0/);
});

test('API observabilitas: ringkasan & riwayat (izin sistem.kelola → 403), validasi 422, evaluasi alert', opts, async () => {
  await persiapan();
  const r = await call('sa', 'GET', '/api/v1/observabilitas/ringkasan');
  assert.equal(r.status, 200, r.teks);
  const d = r.json.data;
  assert.equal(d.kesiapan.status, 'siap');
  assert.ok(Array.isArray(d.antrean) && d.antrean.some((a) => a.kode === 'siem'));
  assert.ok(d.pekerja.some((p) => p.nama === `uji-e-${T}`));
  assert.equal(typeof d.pool.batas, 'number');
  assert.equal(d.ambang.satusehat_menit >= 5, true);
  assert.equal(d.metrik_aktif, true);
  assert.equal((await call('kasir', 'GET', '/api/v1/observabilitas/ringkasan')).status, 403);
  assert.equal((await call('kasir', 'GET', '/api/v1/observabilitas/alert')).status, 403);
  assert.equal((await call('kasir', 'POST', '/api/v1/observabilitas/alert/evaluasi')).status, 403);
  assert.equal((await call('anon', 'GET', '/api/v1/observabilitas/ringkasan')).status, 401);
  assert.equal((await call('sa', 'GET', '/api/v1/observabilitas/alert?status=RUSAK')).status, 422);
  const daftar = await call('sa', 'GET', '/api/v1/observabilitas/alert?status=AKTIF&limit=5');
  assert.equal(daftar.status, 200);
  assert.ok(daftar.json.meta && daftar.json.meta.limit === 5);
});

test('alert: pekerja gagal → AKTIF → PULIH; ambang 422/403/200', opts, async () => {
  await persiapan();
  const nama = `uji-e-al-${T}`;
  pekerjaUji.push(nama);
  await query('INSERT INTO pekerja_latar (nama, interval_detik, gagal_beruntun, galat_terakhir, terakhir_selesai) VALUES (?, 60, 7, ?, NOW(3))', [nama, 'uji: koneksi ditolak']);
  // Ambang bawaan aktif (pastikan) — simpan via API (validasi skema & izin).
  const salah = await call('sa', 'PUT', '/api/v1/pengaturan/observabilitas', { aktif: true, satusehat_menit: 1 });
  assert.equal(salah.status, 422, salah.teks);
  assert.equal((await call('kasir', 'PUT', '/api/v1/pengaturan/observabilitas', { aktif: true })).status, 403);
  const benar = await call('sa', 'PUT', '/api/v1/pengaturan/observabilitas', { aktif: true, satusehat_menit: 90, email_admin: false });
  assert.equal(benar.status, 200, benar.teks);
  assert.equal(benar.json.data.satusehat_menit, 90);

  const tunggu = async () => {
    for (let i = 0; i < 20; i++) {
      const e = await call('sa', 'POST', '/api/v1/observabilitas/alert/evaluasi');
      assert.equal(e.status, 200, e.teks);
      if (!e.json.data.dilewati) return e.json.data;
      await new Promise((r) => setTimeout(r, 250)); // evaluasi sedang dipegang instans lain
    }
    throw new Error('evaluasi selalu dilewati');
  };
  await tunggu();
  let a = await queryOne("SELECT * FROM observabilitas_alert WHERE kode = ? AND status = 'AKTIF'", [`PEKERJA_GAGAL:${nama}`]);
  assert.ok(a, 'alert pekerja gagal aktif');
  assert.equal(a.tingkat, 'KRITIS');
  assert.match(a.pesan, /koneksi ditolak/);
  const ringkas = await call('sa', 'GET', '/api/v1/observabilitas/ringkasan');
  assert.ok(ringkas.json.data.alert.some((x) => x.kode === `PEKERJA_GAGAL:${nama}`));
  assert.equal(ringkas.json.data.pekerja.find((p) => p.nama === nama).status, 'GAGAL');

  await query('UPDATE pekerja_latar SET gagal_beruntun = 0 WHERE nama = ?', [nama]);
  await tunggu();
  a = await queryOne('SELECT * FROM observabilitas_alert WHERE id = ?', [a.id]);
  assert.equal(a.status, 'PULIH');
  assert.ok(a.pulih_at);
});

test('SIEM end-to-end: securityLog → outbox minimal → syslog TCP (RFC 5424) & webhook HTTP (HMAC); gagal → coba ulang', opts, async () => {
  await persiapan();
  const siem = await import('../src/modules/keamanan/siem.js');
  const { securityLog } = await import('../src/middlewares/request-context.js');
  const { invalidateIntegrasi, getTester } = await import('../src/core/integrasi.js');
  const { encryptSecret } = await import('../src/core/vault.js');

  // Penerima syslog TCP tiruan.
  const diterima = [];
  const syslog = net.createServer((s) => {
    let buf = '';
    s.on('data', (d) => (buf += d.toString('utf8')));
    s.on('end', () => diterima.push(buf));
  });
  await new Promise((r) => syslog.listen(0, '127.0.0.1', r));
  const portSyslog = syslog.address().port;

  const simpan = async (konfigurasi, rahasia = null, aktif = 1) => {
    await query(
      `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('SIEM', ?, 'DEV', ?, ?)
       ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), mode = VALUES(mode), konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
      [aktif, JSON.stringify(konfigurasi), rahasia ? encryptSecret(rahasia) : null],
    );
    invalidateIntegrasi('SIEM');
  };
  const tungguBaris = async (username) => {
    for (let i = 0; i < 40; i++) {
      const row = await queryOne("SELECT * FROM siem_antrian WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.username')) = ? ORDER BY id DESC LIMIT 1", [username]);
      if (row) return row;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error('peristiwa tidak masuk antrean');
  };
  const req = { id: 'req-uji-e', ip: '10.9.8.7', method: 'POST', originalUrl: '/api/v1/auth/login?x=1', user: null };

  try {
    // Nonaktif → tidak diantrikan.
    await simpan({ protokol: 'SYSLOG_TCP', host: '127.0.0.1', port: portSyslog }, null, 0);
    securityLog('LOGIN_GAGAL', req, { username: `uji-e-${T}-mati`, code: 'INVALID' });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(await queryOne("SELECT id FROM siem_antrian WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.username')) = ?", [`uji-e-${T}-mati`]), null);

    // Aktif → diantrikan (minimal) → terkirim via syslog TCP.
    await simpan({ protokol: 'SYSLOG_TCP', host: '127.0.0.1', port: portSyslog, app_name: 'simrs-uji', hostname: 'rs-uji' });
    securityLog('LOGIN_GAGAL', req, { username: `uji-e-${T}-tcp`, code: 'INVALID', no_rm: '00-11-22', galat: 'rahasia' });
    const row = await tungguBaris(`uji-e-${T}-tcp`);
    const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
    assert.equal(row.tingkat, 4);
    assert.equal(payload.ip, '10.9.8.7');
    assert.equal(payload.path, '/api/v1/auth/login');
    assert.ok(!('no_rm' in payload) && !('galat' in payload));
    const k = await siem.prosesSiem();
    assert.ok(k.terkirim >= 1);
    for (let i = 0; i < 40 && !diterima.some((x) => x.includes(`uji-e-${T}-tcp`)); i++) await new Promise((r) => setTimeout(r, 50));
    const isi = diterima.find((x) => x.includes(`uji-e-${T}-tcp`));
    assert.ok(isi, 'pesan sampai di penerima syslog');
    // Framing octet-counting: "<len> <pesan>" berurutan — urai & cek panjang byte persis.
    const pesan = [];
    let sisa = Buffer.from(isi, 'utf8');
    while (sisa.length) {
      const sp = sisa.indexOf(0x20);
      const len = Number(sisa.subarray(0, sp).toString());
      assert.ok(Number.isInteger(len) && len > 0, 'awalan panjang valid');
      pesan.push(sisa.subarray(sp + 1, sp + 1 + len).toString('utf8'));
      sisa = sisa.subarray(sp + 1 + len);
    }
    const m = pesan.find((x) => x.includes(`uji-e-${T}-tcp`));
    assert.match(m, /^<84>1 \d{4}-\d{2}-\d{2}T[\d:.]+Z rs-uji simrs-uji \d+ LOGIN_GAGAL - \{/);
    assert.equal(JSON.parse(m.slice(m.indexOf('{'))).username, `uji-e-${T}-tcp`);
    assert.equal((await queryOne('SELECT status FROM siem_antrian WHERE id = ?', [row.id])).status, 'TERKIRIM');

    // Webhook HTTP + Bearer + HMAC.
    const masuk = [];
    const web = http.createServer((rq, rs) => {
      let b = '';
      rq.on('data', (d) => (b += d));
      rq.on('end', () => {
        masuk.push({ headers: rq.headers, body: b });
        rs.writeHead(202).end('ok');
      });
    });
    await new Promise((r) => web.listen(0, '127.0.0.1', r));
    try {
      await simpan({ protokol: 'HTTP', url: `http://127.0.0.1:${web.address().port}/ingest` }, { token: 'tok-uji-123', hmac_secret: 'rahasia-hmac' });
      securityLog('PAKSA_LOGOUT', { ...req, user: { id: 1 } }, { target: 99, username: `uji-e-${T}-http` });
      const rowH = await tungguBaris(`uji-e-${T}-http`);
      await siem.prosesSiem();
      for (let i = 0; i < 40 && !masuk.some((x) => x.body.includes(`uji-e-${T}-http`)); i++) await new Promise((r) => setTimeout(r, 50));
      const h = masuk.find((x) => x.body.includes(`uji-e-${T}-http`));
      assert.ok(h, 'webhook menerima peristiwa');
      assert.equal(h.headers.authorization, 'Bearer tok-uji-123');
      const ts = h.headers['x-simrs-timestamp'];
      const harap = `sha256=${crypto.createHmac('sha256', 'rahasia-hmac').update(`${ts}.${h.body}`).digest('hex')}`;
      assert.equal(h.headers['x-simrs-signature'], harap, 'tanda tangan HMAC valid');
      const body = JSON.parse(h.body);
      const ev = body.events.find((e) => e.username === `uji-e-${T}-http`);
      assert.equal(ev.event, 'PAKSA_LOGOUT');
      assert.equal(ev.target, 99);
      assert.equal((await queryOne('SELECT status FROM siem_antrian WHERE id = ?', [rowH.id])).status, 'TERKIRIM');
      const uji = await getTester('SIEM')({ aktif: true, mode: 'DEV', konfigurasi: { protokol: 'HTTP', url: `http://127.0.0.1:${web.address().port}/ingest` }, rahasia: {} });
      assert.equal(uji.ok, true);
    } finally {
      web.close();
    }

    // Penerima mati → kembali PENDING, percobaan +1, dijadwalkan ulang, galat tercatat.
    const mati = net.createServer();
    await new Promise((r) => mati.listen(0, '127.0.0.1', r));
    const portMati = mati.address().port;
    await new Promise((r) => mati.close(r));
    await simpan({ protokol: 'SYSLOG_TCP', host: '127.0.0.1', port: portMati });
    securityLog('RESET_2FA', req, { username: `uji-e-${T}-gagal` });
    const rowG = await tungguBaris(`uji-e-${T}-gagal`);
    await assert.rejects(() => siem.prosesSiem(), /Pengiriman SIEM gagal/);
    const g = await queryOne('SELECT status, percobaan, last_error, next_attempt_at > NOW() AS tunda FROM siem_antrian WHERE id = ?', [rowG.id]);
    assert.equal(g.status, 'PENDING');
    assert.equal(Number(g.percobaan), 1);
    assert.equal(Number(g.tunda), 1);
    assert.ok(g.last_error);
  } finally {
    syslog.close();
  }
});

test('SIEM: validasi konfigurasi (protokol, host terlarang, PROD tanpa TLS/abaikan sertifikat) & PUT integrasi', opts, async () => {
  await persiapan();
  const siem = await import('../src/modules/keamanan/siem.js');
  const cfg = (konfigurasi, mode = 'DEV') => ({ aktif: true, mode, konfigurasi, rahasia: {} });
  await assert.rejects(() => siem.siapkanKonfigurasi(cfg({ protokol: 'FTP' })), /tidak dikenal/);
  await assert.rejects(() => siem.siapkanKonfigurasi(cfg({ protokol: 'SYSLOG_TLS' })), /Host syslog belum diisi/);
  await assert.rejects(() => siem.siapkanKonfigurasi(cfg({ protokol: 'SYSLOG_TLS', host: '169.254.169.254' })), /tidak diizinkan/);
  await assert.rejects(() => siem.siapkanKonfigurasi(cfg({ protokol: 'SYSLOG_TLS', host: 'siem.rs:6514' })), /nama host atau alamat IP/);
  await assert.rejects(() => siem.siapkanKonfigurasi(cfg({ protokol: 'SYSLOG_TCP', host: '8.8.8.8' }, 'PROD')), /SYSLOG_TLS/);
  await assert.rejects(() => siem.siapkanKonfigurasi(cfg({ protokol: 'SYSLOG_TLS', host: '10.0.0.5', tls_abaikan_sertifikat: true }, 'PROD')), /tidak boleh diabaikan/);
  await assert.rejects(() => siem.siapkanKonfigurasi(cfg({ protokol: 'HTTP' })), /URL webhook/);
  const ok = await siem.siapkanKonfigurasi(cfg({ protokol: 'syslog_tls', host: '10.0.0.5' }, 'PROD'));
  assert.equal(ok.protokol, 'SYSLOG_TLS');
  assert.equal(ok.port, 6514);
  assert.equal((await siem.siapkanKonfigurasi(cfg({ protokol: 'SYSLOG_TCP', host: '10.0.0.5' }, 'PROD'))).port, 514);

  const daftar = await call('sa', 'GET', '/api/v1/sistem/integrasi');
  const def = daftar.json.data.find((x) => x.kode === 'SIEM');
  assert.ok(def, 'SIEM terdaftar di Konsol → Integrasi');
  assert.equal(def.bisa_uji, true);
  assert.ok(def.fields.find((f) => f.key === 'token').rahasia, 'token tidak pernah dikirim ke browser');
  assert.equal(def.fields.find((f) => f.key === 'token').nilai, undefined);
  const put = await call('sa', 'PUT', '/api/v1/sistem/integrasi/SIEM', { aktif: false, mode: 'DEV', konfigurasi: { protokol: 'HTTP', url: 'http://169.254.169.254/x' }, rahasia: {} });
  assert.equal(put.status, 400, 'URL metadata ditolak (anti-SSRF)');
});

test('realtime: room unit:SISTEM hanya untuk pemegang sistem.kelola', opts, async () => {
  const { bolehJoin } = await import('../src/realtime/socket.js');
  assert.equal(await bolehJoin({ izin: ['sistem.kelola'] }, 'unit:SISTEM'), true);
  assert.equal(await bolehJoin({ izin: ['*'] }, 'unit:SISTEM'), true);
  assert.equal(await bolehJoin({ izin: ['kasir.lihat'] }, 'unit:SISTEM'), false);
  assert.equal(await bolehJoin(null, 'unit:SISTEM'), false);
});

test('HA: penilaian status replika (sehat, berhenti, tertinggal, bukan replika)', async () => {
  const { nilaiReplika } = await import('../scripts/ha/cek-replikasi.js');
  const dasar = { Replica_IO_Running: 'Yes', Replica_SQL_Running: 'Yes', Seconds_Behind_Source: 3, Source_Host: '10.0.0.1', Source_Port: 3306 };
  assert.equal(nilaiReplika(dasar).kode, 0);
  assert.equal(nilaiReplika({ ...dasar, Replica_IO_Running: 'Connecting', Last_IO_Error: 'error connecting' }).kode, 1);
  assert.equal(nilaiReplika({ ...dasar, Replica_SQL_Running: 'No', Last_SQL_Error: 'Duplicate entry' }).status, 'BERHENTI');
  assert.equal(nilaiReplika({ ...dasar, Seconds_Behind_Source: 900 }, 300).kode, 2);
  assert.equal(nilaiReplika({ ...dasar, Seconds_Behind_Source: null }).kode, 2, 'lag tidak diketahui = tidak sehat');
  assert.equal(nilaiReplika(undefined).kode, 3);
  // Nama kolom lama (SHOW SLAVE STATUS, MySQL < 8.0.22).
  assert.equal(nilaiReplika({ Slave_IO_Running: 'Yes', Slave_SQL_Running: 'Yes', Seconds_Behind_Master: 0 }).kode, 0);
});
