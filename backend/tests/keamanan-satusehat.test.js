/**
 * Uji kontrol SATUSEHAT Security Assessment (migrasi 832):
 *
 *  A. Unit (tanpa DB): daftar izin IP/CIDR (IPv4, IPv6, IPv4-mapped, gagal tertutup), aturan IP
 *     admin per level + sakelar pemulihan, verifikasi password (bcrypt / MD5 dibungkus / MD5 polos /
 *     dinonaktifkan), kandidat & tingkat anomali, penilaian enkripsi at rest, evaluasi cek otomatis,
 *     tingkat keparahan event SIEM baru.
 *  B. Integrasi (DB uji, app in-process): pembatasan IP admin (request ber-sesi & login, tidak
 *     berlaku untuk level rendah, pencegahan admin mengunci diri), pembungkusan MD5 v1 → bmd5 →
 *     upgrade bcrypt saat login, deteksi anomali (volume akses RM, cetak massal, BTG berulang,
 *     naik ke KRITIS membuka ulang tinjauan, nonaktif), API anomali (daftar/rincian/tinjau),
 *     identitas klien di integrasi_log, cek otomatis asesmen.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=ssa_uji node --test tests/keamanan-satusehat.test.js
 * Bagian B dilewati bila DB tidak terjangkau, belum dimigrasi 832, atau DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
delete process.env.ADMIN_IP_IZIN_ABAIKAN;

const ipIzin = await import('../src/core/ip-izin.js');
const authSvc = await import('../src/modules/auth/auth.service.js');
const anomali = await import('../src/modules/keamanan/anomali.js');
const { nilaiEnkripsi } = await import('../src/core/enkripsi-db.js');
const { evaluasi } = await import('../src/modules/asesmen-keamanan/cek-otomatis.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM keamanan_anomali LIMIT 1');
    await queryOne('SELECT klien FROM integrasi_log LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 832 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toLowerCase();
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
const ids = { peran: [], pengguna: [], pasien: [] };
const cookies = {};
let server;
let root;
let siap = null;
let keamananAwal; // undefined = belum dibaca; null = baris tidak ada

after(async () => {
  if (dbOk) {
    try {
      if (keamananAwal !== undefined) {
        if (keamananAwal === null) await query("DELETE FROM pengaturan WHERE kunci = 'keamanan'");
        else await query("UPDATE pengaturan SET nilai = ? WHERE kunci = 'keamanan'", [JSON.stringify(keamananAwal)]);
      }
      if (ids.pengguna.length) {
        await query('DELETE FROM keamanan_anomali WHERE pengguna_id IN (?)', [ids.pengguna]);
        await query('DELETE FROM akses_rm_log WHERE pengguna_id IN (?)', [ids.pengguna]);
        await query('DELETE FROM akses_darurat WHERE pengguna_id IN (?)', [ids.pengguna]);
        await query('DELETE FROM sesi WHERE pengguna_id IN (?)', [ids.pengguna]);
        await query('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
      }
      if (ids.peran.length) await query('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
      if (ids.pasien.length) await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
      await query("DELETE FROM integrasi_log WHERE endpoint LIKE ?", [`/uji-ssa-${T}%`]);
      await query("DELETE FROM siem_antrian WHERE JSON_UNQUOTE(JSON_EXTRACT(payload, '$.username')) LIKE ?", [`ujs.%.${T}`]).catch(() => {});
    } catch (err) {
      console.error('pembersihan gagal:', err.message);
    }
  }
  server?.close();
  const { tutupPekerja } = await import('../src/core/pekerja.js');
  await tutupPekerja();
  await pool.end();
});

// =============================================================================
// A. UNIT
// =============================================================================
test('ip-izin: validasi entri IPv4/IPv6/CIDR', () => {
  for (const ok of ['10.1.2.3', '10.0.0.0/8', '0.0.0.0/0', '192.168.1.0/24', '::1', 'fd00::/8', '2001:db8::/32', '::ffff:10.1.2.3']) assert.equal(ipIzin.ipCidrValid(ok), true, ok);
  for (const salah of ['', '10.1.2', '10.1.2.256', '10.0.0.0/33', '10.0.0.0/x', 'fd00::/129', 'server-rs', '10.0.0.0/8/1', null]) assert.equal(ipIzin.ipCidrValid(salah), false, JSON.stringify(salah));
  assert.equal(ipIzin.ipCidrValid(' 10.1.2.3 '), true, 'spasi tepi dipangkas');
  assert.equal(ipIzin.normalIp('::ffff:192.168.1.9'), '192.168.1.9');
  assert.equal(ipIzin.normalIp('::1'), '::1');
});

test('ip-izin: pencocokan daftar — kosong = bebas, alamat tak valid = ditolak, IPv4-mapped', () => {
  assert.equal(ipIzin.ipDiizinkanDaftar([], '203.0.113.9'), true);
  const d = ['10.10.0.0/16', '192.168.5.20', 'fd00:abcd::/32'];
  assert.equal(ipIzin.ipDiizinkanDaftar(d, '10.10.200.1'), true);
  assert.equal(ipIzin.ipDiizinkanDaftar(d, '::ffff:10.10.0.5'), true);
  assert.equal(ipIzin.ipDiizinkanDaftar(d, '10.11.0.1'), false);
  assert.equal(ipIzin.ipDiizinkanDaftar(d, '192.168.5.20'), true);
  assert.equal(ipIzin.ipDiizinkanDaftar(d, '192.168.5.21'), false);
  assert.equal(ipIzin.ipDiizinkanDaftar(d, 'fd00:abcd:1::7'), true);
  assert.equal(ipIzin.ipDiizinkanDaftar(d, 'fd00:abce::7'), false);
  assert.equal(ipIzin.ipDiizinkanDaftar(d, ''), false, 'alamat kosong → gagal tertutup');
  assert.equal(ipIzin.ipDiizinkanDaftar(d, undefined), false);
  assert.equal(ipIzin.ipDiizinkanDaftar(d, 'bukan-ip'), false);
});

test('ip-izin: loopback dikenali & entri yang mencakup loopback ditandai', () => {
  for (const ip of ['127.0.0.1', '127.5.6.7', '::1', '::ffff:127.0.0.1']) assert.equal(ipIzin.ipLoopback(ip), true, ip);
  for (const ip of ['10.0.0.1', '::2', '', undefined]) assert.equal(ipIzin.ipLoopback(ip), false, String(ip));
  for (const e of ['127.0.0.1', '127.0.0.0/8', '0.0.0.0/0', '::1', '::/0', '::ffff:127.0.0.1']) assert.equal(ipIzin.mencakupLoopback(e), true, e);
  for (const e of ['10.0.0.0/8', '128.0.0.0/1', 'fd00::/8', 'bukan-ip']) assert.equal(ipIzin.mencakupLoopback(e), false, e);
});

test('ip-izin: ditolakIpAdmin per level & sakelar pemulihan ADMIN_IP_IZIN_ABAIKAN', () => {
  const k = { admin_ip_izin: ['10.0.0.0/8'], admin_ip_level: 80 };
  assert.equal(ipIzin.ditolakIpAdmin(k, 100, '203.0.113.1'), true);
  assert.equal(ipIzin.ditolakIpAdmin(k, 80, '203.0.113.1'), true);
  assert.equal(ipIzin.ditolakIpAdmin(k, 79, '203.0.113.1'), false, 'level di bawah ambang tidak dibatasi');
  assert.equal(ipIzin.ditolakIpAdmin(k, 100, '10.2.3.4'), false);
  assert.equal(ipIzin.ditolakIpAdmin({ admin_ip_izin: [] }, 100, '203.0.113.1'), false, 'daftar kosong = fitur tidak aktif');
  assert.equal(ipIzin.ditolakIpAdmin({ admin_ip_izin: ['10.0.0.0/8'] }, 80, '203.0.113.1'), true, 'level bawaan 80');
  assert.equal(ipIzin.ditolakIpAdmin(undefined, 100, '203.0.113.1'), false);
  process.env.ADMIN_IP_IZIN_ABAIKAN = 'true';
  try {
    assert.equal(ipIzin.ditolakIpAdmin(k, 100, '203.0.113.1'), false);
  } finally {
    delete process.env.ADMIN_IP_IZIN_ABAIKAN;
  }
});

test('password: bcrypt, MD5 dibungkus bcrypt (bmd5:), MD5 polos (transisi), format lain selalu gagal', async () => {
  const pw = 'Rahasia#2026';
  const b = await authSvc.hashPassword(pw);
  assert.match(b, /^\$2[aby]\$12\$/, 'bcrypt cost 12');
  assert.deepEqual(await authSvc.verifyPassword(pw, b), { valid: true, legacy: false });
  assert.deepEqual(await authSvc.verifyPassword('salah', b), { valid: false, legacy: false });

  const w = await authSvc.bungkusMd5(md5(pw).toUpperCase());
  assert.match(w, /^bmd5:\$2[aby]\$12\$/);
  assert.ok(!w.includes(md5(pw)), 'MD5 asli tidak tersimpan');
  assert.deepEqual(await authSvc.verifyPassword(pw, w), { valid: true, legacy: true });
  assert.equal((await authSvc.verifyPassword('salah', w)).valid, false);
  await assert.rejects(authSvc.bungkusMd5('bukan-md5'), /tidak valid/);

  assert.deepEqual(await authSvc.verifyPassword(pw, `md5:${md5(pw)}`), { valid: true, legacy: true });
  assert.equal((await authSvc.verifyPassword('salah', `md5:${md5(pw)}`)).valid, false);
  for (const s of ['disabled:md5-rusak:1', '', null, 'x', md5(pw)]) assert.equal((await authSvc.verifyPassword(pw, s)).valid, false, String(s));
});

test('anomali: tingkat (KRITIS ≥ 3× ambang) & kandidat hanya yang mencapai ambang', () => {
  assert.equal(anomali.tingkatAnomali(59, 20), 'PERINGATAN');
  assert.equal(anomali.tingkatAnomali(60, 20), 'KRITIS');
  const baris = [
    { pengguna_id: 1, nilai: 4, mulai: 'a', selesai: 'b', ip: '10.0.0.1' },
    { pengguna_id: 2, nilai: 5, mulai: 'a', selesai: 'b', ip: null },
    { pengguna_id: '3', nilai: '15', mulai: 'a', selesai: 'b', ip: 'x'.repeat(60) },
  ];
  const k = anomali.susunKandidat('VOLUME_AKSES_RM', baris, 5);
  assert.deepEqual(k.map((x) => [x.pengguna_id, x.nilai, x.tingkat]), [[2, 5, 'PERINGATAN'], [3, 15, 'KRITIS']]);
  assert.equal(k[0].jendela_menit, 60);
  assert.equal(k[1].ip.length, 45);
  assert.equal(anomali.susunKandidat('BTG_BERULANG', baris, 5)[0].jendela_menit, 1440);
  assert.deepEqual(anomali.susunKandidat('TIDAK_ADA', baris, 5), []);
  assert.deepEqual(anomali.susunKandidat('CETAK_MASSAL', baris, 0), []);
  assert.deepEqual(anomali.JENIS, ['VOLUME_AKSES_RM', 'CETAK_MASSAL', 'BTG_BERULANG']);
});

test('enkripsi at rest: penilaian MEMENUHI / SEBAGIAN / TIDAK_MEMENUHI', () => {
  const dasar = { server: '8.4.3', mariadb: false, keyring: { aktif: true, komponen: 'component_keyring_file' }, skema: { default_enkripsi: true }, tabel: { total: 10, terenkripsi: 10 }, log: { redo: true, undo: true, binlog: false, binlog_aktif: false } };
  assert.equal(nilaiEnkripsi(dasar).status, 'MEMENUHI');
  assert.equal(nilaiEnkripsi({ ...dasar, keyring: { aktif: false } }).status, 'TIDAK_MEMENUHI');
  assert.equal(nilaiEnkripsi({ ...dasar, tabel: { total: 10, terenkripsi: 0 } }).status, 'TIDAK_MEMENUHI');
  const s = nilaiEnkripsi({ ...dasar, tabel: { total: 10, terenkripsi: 8 }, log: { ...dasar.log, undo: false } });
  assert.equal(s.status, 'SEBAGIAN');
  assert.match(s.keterangan, /2 tabel belum terenkripsi.*undo log/);
  assert.equal(nilaiEnkripsi({ ...dasar, log: { ...dasar.log, binlog_aktif: true, binlog: false } }).status, 'SEBAGIAN', 'binlog aktif wajib terenkripsi');
  assert.equal(nilaiEnkripsi({ ...dasar, mariadb: true }).status, 'SEBAGIAN');

  // Akun aplikasi tanpa hak membaca performance_schema.keyring_component_status → status null (tidak
  // diketahui), BUKAN "tidak aktif". Bila tabel terenkripsi, statusEnkripsiDb menyimpulkan keyring aktif.
  const takTerbaca = nilaiEnkripsi({ ...dasar, keyring: { aktif: null, komponen: null }, tabel: { total: 10, terenkripsi: 0 }, log: { ...dasar.log, redo: false, undo: false } });
  assert.equal(takTerbaca.status, 'TIDAK_MEMENUHI');
  assert.match(takTerbaca.keterangan, /tidak dapat dibaca akun aplikasi/);
  const disimpulkan = nilaiEnkripsi({ ...dasar, keyring: { aktif: true, komponen: null, disimpulkan: true } });
  assert.equal(disimpulkan.status, 'MEMENUHI');
  assert.match(disimpulkan.keterangan, /disimpulkan dari tabel\/log terenkripsi/);
});

test('enkripsi at rest: status keyring tak terbaca disimpulkan dari tabel/log terenkripsi', async (t) => {
  const { statusEnkripsiDb } = await import('../src/core/enkripsi-db.js');
  const st = await statusEnkripsiDb().catch(() => null);
  if (!st) return t.skip('MySQL uji tidak tersedia');
  if (st.mariadb) return t.skip('MariaDB');
  // Konsistensi: keyring hanya boleh "tidak aktif" (false) bila memang tidak ada tabel/log terenkripsi.
  if (st.tabel.terenkripsi > 0 || st.log.redo || st.log.undo) assert.equal(st.keyring.aktif, true);
  assert.ok([true, false, null].includes(st.keyring.aktif));
});

test('cek otomatis: hash_password, admin_ip, anomali_akses', () => {
  assert.equal(evaluasi.hash_password({ polos: 1, terbungkus: 0, bcrypt: 5, lain: 0 }).status, 'TIDAK_MEMENUHI');
  assert.equal(evaluasi.hash_password({ polos: 0, terbungkus: 3, bcrypt: 5, lain: 1 }).status, 'MEMENUHI');
  assert.equal(evaluasi.admin_ip({ jumlah: 0, level: 80 }).status, 'SEBAGIAN');
  assert.equal(evaluasi.admin_ip({ jumlah: 2, level: 80 }).status, 'MEMENUHI');
  const st = { aktif: true, ambang: { pasien_per_jam: 60, cetak_per_jam: 20, btg_per_hari: 3 }, belum_ditinjau: 1, belum_ditinjau_lebih_7_hari: 0, temuan_30_hari: 4 };
  assert.equal(evaluasi.anomali_akses(st).status, 'MEMENUHI');
  assert.equal(evaluasi.anomali_akses({ ...st, belum_ditinjau_lebih_7_hari: 2 }).status, 'SEBAGIAN');
  assert.equal(evaluasi.anomali_akses({ ...st, aktif: false }).status, 'TIDAK_MEMENUHI');
});

test('SIEM: event keamanan baru berkeparahan tinggi (≤ 4)', async () => {
  const siem = await import('../src/modules/keamanan/siem.js');
  const tingkat = siem.TINGKAT_EVENT ?? siem.default?.TINGKAT_EVENT;
  if (!tingkat) return; // tidak diekspor — diuji lewat integrasi paket E
  for (const e of ['AKSES_ANOMALI', 'AKSES_ADMIN_IP_DITOLAK', 'LOGIN_ADMIN_IP_DITOLAK']) assert.ok(tingkat[e] !== undefined && tingkat[e] <= 4, e);
});

test('rahasia dari berkas: <NAMA>_FILE dibaca (baris baru akhir dibuang), konflik & berkas hilang → berhenti', async () => {
  const { spawnSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'simrs-rahasia-'));
  try {
    fs.writeFileSync(path.join(dir, 'app_key'), 'k'.repeat(40) + '\n');
    const loader = new URL('../src/config/load-env.js', import.meta.url).href;
    const jalankan = (envTambahan) =>
      spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(loader)}); console.log(JSON.stringify({ k: process.env.APP_KEY ?? null }))`], {
        cwd: dir, // tanpa .env
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...envTambahan },
        encoding: 'utf8',
      });
    const ok = jalankan({ APP_KEY_FILE: path.join(dir, 'app_key') });
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(JSON.parse(ok.stdout).k, 'k'.repeat(40));
    assert.equal(jalankan({ APP_KEY_FILE: path.join(dir, 'app_key'), APP_KEY: 'k'.repeat(40) }).status, 0, 'nilai sama → boleh');
    const konflik = jalankan({ APP_KEY_FILE: path.join(dir, 'app_key'), APP_KEY: 'x'.repeat(40) });
    assert.equal(konflik.status, 1);
    assert.match(konflik.stderr, /APP_KEY dan APP_KEY_FILE/);
    const hilang = jalankan({ APP_KEY_FILE: path.join(dir, 'tidak-ada') });
    assert.equal(hilang.status, 1);
    assert.match(hilang.stderr, /APP_KEY_FILE tidak dapat dibaca/);
    assert.ok(!hilang.stderr.includes('k'.repeat(40)), 'nilai rahasia tidak dicetak');
    assert.equal(JSON.parse(jalankan({ SIEM_CA_FILE: path.join(dir, 'app_key') }).stdout).k, null, 'hanya daftar rahasia eksplisit');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// =============================================================================
// B. INTEGRASI
// =============================================================================
async function buatPengguna(nama, { level = 40, izin = [], password = 'x' } = {}) {
  const pr = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, ?, ?)', [`UJS_${nama}_${T}`.toUpperCase(), `Uji SSA ${nama} ${T}`, level, JSON.stringify(izin)]);
  ids.peran.push(pr.insertId);
  const r = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [`ujs.${nama}.${T}`, `Uji ${nama}`, password, pr.insertId]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  return u.id;
}

async function call(siapa, method, path, body, ip) {
  const res = await fetch(root + path, {
    method,
    headers: {
      'X-Requested-With': 'simrs',
      Cookie: cookies[siapa] ?? '',
      ...(ip ? { 'X-Forwarded-For': ip } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const teks = await res.text();
  let json = null;
  try {
    json = JSON.parse(teks);
  } catch {
    /* bukan JSON */
  }
  return { status: res.status, json, teks };
}

async function setKeamanan(ubah) {
  const { invalidateSettingsCache } = await import('../src/modules/pengaturan/pengaturan.routes.js');
  const row = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'keamanan'");
  const kini = row ? (typeof row.nilai === 'string' ? JSON.parse(row.nilai) : row.nilai) : {};
  const baru = { ...kini, ...ubah };
  if (row) await query("UPDATE pengaturan SET nilai = ? WHERE kunci = 'keamanan'", [JSON.stringify(baru)]);
  else await query("INSERT INTO pengaturan (kunci, nilai) VALUES ('keamanan', ?)", [JSON.stringify(baru)]);
  invalidateSettingsCache();
}

async function pasienUji(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'P', '1990-01-01')", [`S${T}${ids.pasien.length}`, `Pasien Uji SSA ${ids.pasien.length}`]);
    ids.pasien.push(r.insertId);
    out.push(r.insertId);
  }
  return out;
}

function persiapan() {
  siap ??= (async () => {
    const row = await queryOne("SELECT nilai FROM pengaturan WHERE kunci = 'keamanan'");
    keamananAwal = row ? (typeof row.nilai === 'string' ? JSON.parse(row.nilai) : row.nilai) : null;
    // Ambang serendah mungkin (batas skema) agar data uji kecil cukup memicu deteksi.
    await setKeamanan({ admin_ip_izin: [], admin_ip_level: 80, anomali_aktif: true, anomali_pasien_per_jam: 5, anomali_cetak_per_jam: 2, anomali_btg_per_hari: 2 });
    const { createApp } = await import('../src/app.js');
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    root = `http://127.0.0.1:${server.address().port}`;
    await buatPengguna('admin', { level: 100, izin: ['*'], password: await authSvc.hashPassword('AdminUji#2026') });
    await buatPengguna('petugas', { level: 40, izin: ['pasien.lihat'] });
    await buatPengguna('keamanan', { level: 60, izin: ['keamanan.akses_log', 'keamanan.btg_tinjau'] });
  })();
  return siap;
}

test('IP admin: request ber-sesi akun admin ditolak dari luar daftar; level rendah tidak terdampak', opts, async () => {
  await persiapan();
  assert.equal((await call('admin', 'GET', '/api/v1/auth/me', null, '203.0.113.7')).status, 200, 'daftar kosong → bebas');
  await setKeamanan({ admin_ip_izin: ['10.99.0.0/16', '192.0.2.10'] });
  try {
    const tolak = await call('admin', 'GET', '/api/v1/auth/me', null, '203.0.113.7');
    assert.equal(tolak.status, 403);
    assert.equal(tolak.json?.error?.code ?? tolak.json?.code, 'IP_TIDAK_DIIZINKAN', tolak.teks);
    assert.equal((await call('admin', 'GET', '/api/v1/auth/me', null, '10.99.4.5')).status, 200);
    assert.equal((await call('admin', 'GET', '/api/v1/auth/me', null, '192.0.2.10')).status, 200);
    assert.equal((await call('petugas', 'GET', '/api/v1/auth/me', null, '203.0.113.7')).status, 200, 'level 40 < 80');
    // Login (password benar) dari IP luar daftar → 403 & tidak ada sesi baru.
    const sesiAwal = (await queryOne('SELECT COUNT(*) AS n FROM sesi WHERE pengguna_id = ?', [ids.pengguna[0]])).n;
    const lg = await call(null, 'POST', '/api/v1/auth/login', { username: `ujs.admin.${T}`, password: 'AdminUji#2026' }, '203.0.113.8');
    assert.equal(lg.status, 403, lg.teks);
    assert.equal((await queryOne('SELECT COUNT(*) AS n FROM sesi WHERE pengguna_id = ?', [ids.pengguna[0]])).n, sesiAwal);
    const lgOk = await call(null, 'POST', '/api/v1/auth/login', { username: `ujs.admin.${T}`, password: 'AdminUji#2026' }, '10.99.0.9');
    assert.equal(lgOk.status, 200, lgOk.teks);
  } finally {
    await setKeamanan({ admin_ip_izin: [] });
  }
});

test('IP: ambang level 1 = semua akun petugas dibatasi', opts, async () => {
  await persiapan();
  await setKeamanan({ admin_ip_izin: ['10.99.0.0/16'], admin_ip_level: 1 });
  try {
    assert.equal((await call('petugas', 'GET', '/api/v1/auth/me', null, '203.0.113.7')).status, 403, 'level 40 kini ikut dibatasi');
    assert.equal((await call('petugas', 'GET', '/api/v1/auth/me', null, '10.99.3.3')).status, 200);
  } finally {
    await setKeamanan({ admin_ip_izin: [], admin_ip_level: 80 });
  }
});

test('IP admin: simpan pengaturan ditolak bila alamat penyimpan tidak termasuk daftar (anti mengunci diri)', opts, async () => {
  await persiapan();
  const g = await call('admin', 'GET', '/api/v1/pengaturan', null, '203.0.113.7');
  assert.equal(g.status, 200, g.teks);
  const nilai = g.json.data.keamanan;
  assert.ok(nilai && Array.isArray(nilai.admin_ip_izin), JSON.stringify(g.json.data).slice(0, 200));
  const salah = await call('admin', 'PUT', '/api/v1/pengaturan/keamanan', { ...nilai, admin_ip_izin: ['10.99.0.0/16'] }, '203.0.113.7');
  assert.equal(salah.status, 422, salah.teks);
  assert.match(salah.teks, /admin_ip_izin/);
  const tidakValid = await call('admin', 'PUT', '/api/v1/pengaturan/keamanan', { ...nilai, admin_ip_izin: ['10.99.0.0/33'] }, '10.99.0.1');
  assert.equal(tidakValid.status, 422, 'CIDR tidak valid ditolak skema');
  const lo = await call('admin', 'PUT', '/api/v1/pengaturan/keamanan', { ...nilai, admin_ip_izin: ['10.99.0.0/16', '127.0.0.1'] }, '10.99.0.1');
  assert.equal(lo.status, 422, 'entri loopback ditolak');
  assert.match(lo.teks, /loopback/);
  const tanpaProxy = await call('admin', 'PUT', '/api/v1/pengaturan/keamanan', { ...nilai, admin_ip_izin: ['10.99.0.0/16'] });
  assert.equal(tanpaProxy.status, 422, 'penyimpan terlihat sebagai loopback (tanpa reverse proxy) → ditolak');
  assert.match(tanpaProxy.teks, /reverse proxy/);
  const benar = await call('admin', 'PUT', '/api/v1/pengaturan/keamanan', { ...nilai, admin_ip_izin: ['10.99.0.0/16'] }, '10.99.0.1');
  assert.equal(benar.status, 200, benar.teks);
  assert.deepEqual(benar.json.data.admin_ip_izin, ['10.99.0.0/16']);
  await setKeamanan({ admin_ip_izin: [] });
});

test('login: username tak terdaftar terkunci sama seperti akun nyata (cegah enumerasi akun)', opts, async () => {
  await persiapan();
  const pw = 'Benar#2026x';
  await buatPengguna('kunci', { password: await authSvc.hashPassword(pw) });
  const uji = async (username, password, i) => {
    const r = await fetch(root + '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'simrs', 'X-Forwarded-For': `198.18.${i}.1` },
      body: JSON.stringify({ username, password }),
    });
    const j = await r.json();
    return [r.status, j.error?.code ?? 'OK', j.error?.message?.replace(/\d+ menit/, 'N menit') ?? ''];
  };
  const nyata = [];
  const palsu = [];
  for (let i = 1; i <= 6; i++) {
    nyata.push(await uji(`ujs.kunci.${T}`, `salah${i}`, i));
    palsu.push(await uji(`ujs.tidakada.${T}`, `salah${i}`, 10 + i));
  }
  assert.deepEqual(palsu, nyata, 'respons akun nyata & tak terdaftar identik');
  assert.equal(nyata[5][0], 423);
  assert.equal((await uji(`UJS.TIDAKADA.${T}`, 'apa saja', 30))[0], 423, 'tidak peka huruf besar/kecil (seperti kolasi DB)');
  assert.equal((await uji(`ujs.kunci.${T}`, pw, 31))[0], 423, 'password benar tetap ditolak selama terkunci');
  await query('UPDATE pengguna SET terkunci_sampai = NULL, gagal_login = 0 WHERE id = ?', [ids.pengguna.at(-1)]);
  assert.equal((await uji(`ujs.kunci.${T}`, pw, 32))[0], 200);
});

test('MD5 v1: dibungkus bcrypt oleh pekerja, login sukses lalu di-upgrade ke bcrypt murni; hash rusak dinonaktifkan', opts, async () => {
  await persiapan();
  const pw = 'Warisan#v1';
  const idA = await buatPengguna('v1a', { password: `md5:${md5(pw)}` });
  const idB = await buatPengguna('v1b', { password: 'md5:zzzz' });
  const r = await authSvc.bungkusSemuaMd5();
  assert.ok(r.dibungkus >= 1);
  const a = await queryOne('SELECT password_hash FROM pengguna WHERE id = ?', [idA]);
  assert.match(a.password_hash, /^bmd5:\$2[aby]\$12\$/);
  assert.ok(await bcrypt.compare(md5(pw), a.password_hash.slice(5)));
  assert.match((await queryOne('SELECT password_hash FROM pengguna WHERE id = ?', [idB])).password_hash, /^disabled:md5-rusak:/);
  assert.equal((await queryOne("SELECT COUNT(*) AS n FROM pengguna WHERE password_hash LIKE 'md5:%'")).n, 0, 'tidak ada MD5 polos tersisa');
  assert.equal((await authSvc.bungkusSemuaMd5()).dibungkus, 0, 'idempoten');

  const salah = await call(null, 'POST', '/api/v1/auth/login', { username: `ujs.v1a.${T}`, password: 'bukan' });
  assert.equal(salah.status, 401);
  const lg = await call(null, 'POST', '/api/v1/auth/login', { username: `ujs.v1a.${T}`, password: pw });
  assert.equal(lg.status, 200, lg.teks);
  const up = await queryOne('SELECT password_hash FROM pengguna WHERE id = ?', [idA]);
  assert.match(up.password_hash, /^\$2[aby]\$12\$/, 'di-upgrade ke bcrypt atas password asli');
  assert.ok(await bcrypt.compare(pw, up.password_hash));
});

test('anomali: volume akses RM → PERINGATAN, berulang tidak duplikat, naik KRITIS membuka ulang tinjauan', opts, async () => {
  await persiapan();
  const uid = ids.pengguna[1]; // petugas
  const p = await pasienUji(15);
  for (const pid of p.slice(0, 6)) await query("INSERT INTO akses_rm_log (pengguna_id, pasien_id, aksi, sumber, ip) VALUES (?, ?, 'BACA', 'uji', '10.5.5.5')", [uid, pid]);
  // akses berulang ke pasien yang sama tidak menambah hitungan pasien berbeda
  for (let i = 0; i < 5; i++) await query("INSERT INTO akses_rm_log (pengguna_id, pasien_id, aksi, sumber, ip) VALUES (?, ?, 'BACA', 'uji', '10.5.5.6')", [uid, p[0]]);

  const h1 = await anomali.deteksiAnomali();
  assert.ok(h1.baru >= 1, JSON.stringify(h1));
  let row = await queryOne("SELECT * FROM keamanan_anomali WHERE pengguna_id = ? AND jenis = 'VOLUME_AKSES_RM'", [uid]);
  assert.equal(row.nilai, 6);
  assert.equal(row.ambang, 5);
  assert.equal(row.tingkat, 'PERINGATAN');
  assert.equal(row.status, 'BARU');
  assert.equal(row.ip_terakhir, '10.5.5.6');
  // notifikasi lonceng ke petugas keamanan (kabariStaf berjalan di latar — tunggu sebentar)
  let notif = null;
  for (let i = 0; i < 40 && !notif; i++) {
    notif = await queryOne("SELECT pengguna_id, jenis FROM notif_staf WHERE entitas = 'keamanan_anomali' AND entitas_id = ? AND pengguna_id = ?", [row.id, ids.pengguna[2]]);
    if (!notif) await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(notif?.jenis, 'ANOMALI_AKSES', 'petugas keamanan diberi notifikasi');
  assert.equal(await queryOne("SELECT id FROM notif_staf WHERE entitas = 'keamanan_anomali' AND entitas_id = ? AND pengguna_id = ?", [row.id, uid]), null, 'subjek temuan tidak diberi tahu');

  await anomali.deteksiAnomali();
  assert.equal((await queryOne("SELECT COUNT(*) AS n FROM keamanan_anomali WHERE pengguna_id = ? AND jenis = 'VOLUME_AKSES_RM'", [uid])).n, 1, 'tidak duplikat dalam jendela');

  // tinjau WAJAR lewat API
  const t = await call('keamanan', 'POST', `/api/v1/keamanan/anomali/${row.id}/tinjau`, { hasil: 'WAJAR', catatan: 'Rekap laporan bulanan' });
  assert.equal(t.status, 200, t.teks);
  assert.equal((await queryOne('SELECT status FROM keamanan_anomali WHERE id = ?', [row.id])).status, 'DITINJAU');

  // lonjakan ke ≥ 3× ambang → KRITIS & dibuka kembali
  for (const pid of p.slice(6)) await query("INSERT INTO akses_rm_log (pengguna_id, pasien_id, aksi, sumber, ip) VALUES (?, ?, 'BACA', 'uji', '10.5.5.7')", [uid, pid]);
  const h2 = await anomali.deteksiAnomali();
  assert.ok(h2.naik >= 1, JSON.stringify(h2));
  row = await queryOne('SELECT * FROM keamanan_anomali WHERE id = ?', [row.id]);
  assert.equal(row.nilai, 15);
  assert.equal(row.tingkat, 'KRITIS');
  assert.equal(row.status, 'BARU', 'dibuka kembali untuk ditinjau ulang');
  assert.equal(row.hasil_tinjau, null);
});

test('anomali: cetak massal & BTG berulang terdeteksi; nonaktif → dilewati', opts, async () => {
  await persiapan();
  const uid = ids.pengguna[1];
  const p = await pasienUji(3);
  for (const pid of p) await query("INSERT INTO akses_rm_log (pengguna_id, pasien_id, aksi, sumber) VALUES (?, ?, 'CETAK', 'uji')", [uid, pid]);
  for (const pid of p.slice(0, 2)) {
    await query("INSERT INTO akses_darurat (pengguna_id, pasien_id, alasan, ip, berlaku_sampai) VALUES (?, ?, 'uji darurat', '10.6.6.6', NOW() + INTERVAL 1 HOUR)", [uid, pid]);
  }
  await anomali.deteksiAnomali();
  const cetak = await queryOne("SELECT * FROM keamanan_anomali WHERE pengguna_id = ? AND jenis = 'CETAK_MASSAL'", [uid]);
  assert.ok(cetak, 'cetak massal terdeteksi');
  assert.ok(cetak.nilai >= 3);
  const btg = await queryOne("SELECT * FROM keamanan_anomali WHERE pengguna_id = ? AND jenis = 'BTG_BERULANG'", [uid]);
  assert.ok(btg, 'BTG berulang terdeteksi');
  assert.equal(btg.nilai, 2);
  assert.equal(btg.jendela_menit, 1440);

  await setKeamanan({ anomali_aktif: false });
  try {
    assert.equal((await anomali.deteksiAnomali()).dilewati, true);
    assert.equal((await anomali.statusDeteksi()).aktif, false);
  } finally {
    await setKeamanan({ anomali_aktif: true });
  }
});

test('API anomali: hak akses, daftar + status deteksi, rincian akses, validasi & larangan meninjau diri sendiri', opts, async () => {
  await persiapan();
  assert.equal((await call('petugas', 'GET', '/api/v1/keamanan/anomali')).status, 403);
  const d = await call('keamanan', 'GET', '/api/v1/keamanan/anomali?status=baru');
  assert.equal(d.status, 200, d.teks);
  const milik = d.json.data.filter((x) => x.pengguna_id === ids.pengguna[1]);
  assert.ok(milik.length >= 2, 'temuan uji muncul');
  assert.ok(milik.every((x) => x.status === 'BARU' && x.username === `ujs.petugas.${T}` && x.peran_nama));
  assert.equal(d.json.meta.deteksi.aktif, true);
  assert.equal(d.json.meta.deteksi.ambang.pasien_per_jam, 5);
  assert.equal((await call('keamanan', 'GET', '/api/v1/keamanan/anomali?jenis=NGAWUR')).status, 400);

  const vol = milik.find((x) => x.jenis === 'VOLUME_AKSES_RM');
  const r = await call('keamanan', 'GET', `/api/v1/keamanan/anomali/${vol.id}/akses`);
  assert.equal(r.status, 200, r.teks);
  assert.ok(r.json.data.length >= 15);
  assert.ok(r.json.data.every((x) => x.no_rm && x.pasien_nama));
  const btg = milik.find((x) => x.jenis === 'BTG_BERULANG');
  const rb = await call('keamanan', 'GET', `/api/v1/keamanan/anomali/${btg.id}/akses`);
  assert.equal(rb.json.data.length, 2);
  assert.ok(rb.json.data.every((x) => x.aksi === 'BTG' && x.sumber === 'uji darurat'));

  assert.equal((await call('keamanan', 'POST', `/api/v1/keamanan/anomali/${btg.id}/tinjau`, { hasil: 'WAJAR', catatan: 'ok' })).status, 422, 'catatan < 5');
  assert.equal((await call('keamanan', 'POST', `/api/v1/keamanan/anomali/${btg.id}/tinjau`, { hasil: 'BOHONG', catatan: 'catatan cukup' })).status, 422);
  assert.equal((await call('keamanan', 'POST', '/api/v1/keamanan/anomali/999999999/tinjau', { hasil: 'WAJAR', catatan: 'catatan cukup' })).status, 404);

  // akun yang menjadi subjek temuan tidak boleh meninjau temuannya sendiri
  const idK = ids.pengguna[2];
  const p = await pasienUji(5);
  for (const pid of p) await query("INSERT INTO akses_rm_log (pengguna_id, pasien_id, aksi) VALUES (?, ?, 'BACA')", [idK, pid]);
  await anomali.deteksiAnomali();
  const sendiri = await queryOne("SELECT id FROM keamanan_anomali WHERE pengguna_id = ? AND jenis = 'VOLUME_AKSES_RM'", [idK]);
  assert.equal((await call('keamanan', 'POST', `/api/v1/keamanan/anomali/${sendiri.id}/tinjau`, { hasil: 'WAJAR', catatan: 'tinjau sendiri' })).status, 403);

  const ok = await call('keamanan', 'POST', `/api/v1/keamanan/anomali/${btg.id}/tinjau`, { hasil: 'TINDAK_LANJUT', catatan: 'Dikonfirmasi ke kepala ruang' });
  assert.equal(ok.status, 200, ok.teks);
  assert.equal((await call('keamanan', 'POST', `/api/v1/keamanan/anomali/${btg.id}/tinjau`, { hasil: 'WAJAR', catatan: 'tinjau dua kali' })).status, 409);
  const ditinjau = await call('keamanan', 'GET', '/api/v1/keamanan/anomali?status=ditinjau');
  const x = ditinjau.json.data.find((y) => y.id === btg.id);
  assert.equal(x.hasil_tinjau, 'TINDAK_LANJUT');
  assert.equal(x.peninjau_nama, `Uji keamanan`);

  const per = await call('keamanan', 'POST', '/api/v1/keamanan/anomali/periksa');
  assert.equal(per.status, 200, per.teks);
  assert.equal(typeof per.json.data.diperiksa, 'number');
  const rk = await call('keamanan', 'GET', '/api/v1/keamanan/ringkasan');
  if (rk.status === 200) assert.ok(rk.json.data.anomali_belum_ditinjau >= 1);
});

test('integrasi_log: identitas klien API dicatat dari konfigurasi (bukan rahasia) atau diisi eksplisit', opts, async () => {
  await persiapan();
  const { logIntegrasi, invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const ss = await queryOne("SELECT konfigurasi FROM integrasi WHERE kode = 'SATUSEHAT'");
  await logIntegrasi({ kode: 'SATUSEHAT', method: 'GET', endpoint: `/uji-ssa-${T}/a`, statusHttp: 200 });
  await logIntegrasi({ kode: 'SATUSEHAT', arah: 'MASUK', method: 'GET', endpoint: `/uji-ssa-${T}/b`, klien: 'client_id=uji-fhir', statusHttp: 200 });
  await logIntegrasi({ kode: 'TIDAK_TERDAFTAR', method: 'GET', endpoint: `/uji-ssa-${T}/c`, statusHttp: 200 });
  const rows = await query('SELECT endpoint, klien FROM integrasi_log WHERE endpoint LIKE ? ORDER BY id', [`/uji-ssa-${T}%`]);
  assert.equal(rows.length, 3);
  const cfg = ss ? (typeof ss.konfigurasi === 'string' ? JSON.parse(ss.konfigurasi) : ss.konfigurasi) ?? {} : {};
  if (cfg.client_id) assert.equal(rows[0].klien, `client_id=${cfg.client_id}`.slice(0, 100));
  else assert.ok(rows[0].klien === null || /^[a-z_]+=/.test(rows[0].klien));
  assert.equal(rows[1].klien, 'client_id=uji-fhir');
  assert.equal(rows[2].klien, null);
  invalidateIntegrasi('SATUSEHAT');
});

test('cek otomatis asesmen: butir SATUSEHAT terisi dari kondisi sistem', opts, async () => {
  await persiapan();
  const { jalankanCekOtomatis } = await import('../src/modules/asesmen-keamanan/cek-otomatis.js');
  const h = await jalankanCekOtomatis();
  for (const k of ['hash_password', 'admin_ip', 'enkripsi_db', 'anomali_akses']) {
    assert.ok(h[k], k);
    assert.ok(['MEMENUHI', 'SEBAGIAN', 'TIDAK_MEMENUHI'].includes(h[k].status), `${k}: ${h[k].status}`);
    assert.ok(h[k].keterangan, k);
  }
  assert.equal(h.hash_password.status, 'MEMENUHI', h.hash_password.keterangan);
  assert.equal(h.admin_ip.status, 'SEBAGIAN', 'daftar IP kosong pada DB uji');
  const kontrol = await query("SELECT kode, cek_otomatis FROM ssa_kontrol WHERE kode IN ('SS-IP','SS-ENK','SS-ANM','SS-SBOM','V2.4.1') ORDER BY kode");
  assert.deepEqual(kontrol.map((k) => [k.kode, k.cek_otomatis]), [['SS-ANM', 'anomali_akses'], ['SS-ENK', 'enkripsi_db'], ['SS-IP', 'admin_ip'], ['SS-SBOM', null], ['V2.4.1', 'hash_password']]);
});

test('pengaturan publik (tanpa login): identitas RS diminimalkan — tanpa nomor induk direktur, NPWP, izin, pemilik, kode PPK', opts, async () => {
  await persiapan();
  const r = await call(null, 'GET', '/api/v1/pengaturan/publik');
  assert.equal(r.status, 200, r.teks);
  const rs = r.json.data.rumah_sakit;
  for (const f of ['no_induk_direktur', 'npwp', 'no_izin_operasional', 'pemilik', 'kode_ppk_bpjs']) assert.equal(f in rs, false, `${f} tidak boleh publik`);
  for (const f of ['nama', 'nama_singkat', 'alamat', 'telepon']) assert.equal(f in rs, true, `${f} dibutuhkan halaman publik`);
  assert.ok(r.json.data.branding && r.json.data.aplikasi);
  // Lengkap tetap tersedia bagi pengguna yang login (kop cetak & tanda tangan direktur).
  const lengkap = await call('petugas', 'GET', '/api/v1/pengaturan');
  assert.equal(lengkap.status, 200, lengkap.teks);
  assert.equal('no_induk_direktur' in lengkap.json.data.rumah_sakit, true);
});

test('/files/public: berkas tak ada, traversal ter-encode & URL rusak → 404 seragam (bukan 500); berkas ada → 200', opts, async () => {
  await persiapan();
  for (const p of [`/files/public/tidak-ada-${T}.png`, '/files/public/..%2f..%2f.env', '/files/public/x..%2fy', '/files/public/%2e%2e%2f%2e%2e%2fpackage.json', '/files/public/%E0%A4%A']) {
    const r = await fetch(root + p);
    const teks = await r.text();
    assert.equal(r.status, 404, `${p} → ${r.status} ${teks}`);
    assert.equal(JSON.parse(teks).error.code, 'NOT_FOUND');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  }
  // Berkas yang ada tetap tersaji normal (200) dengan CSP sandbox.
  const path = await import('node:path');
  const fsp = await import('node:fs/promises');
  const dir = path.resolve(env.UPLOAD_DIR, 'public');
  await fsp.mkdir(dir, { recursive: true });
  const nama = `uji-${T}.txt`;
  await fsp.writeFile(path.join(dir, nama), 'ok');
  try {
    const r = await fetch(`${root}/files/public/${nama}`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'ok');
    assert.match(r.headers.get('content-security-policy') ?? '', /sandbox/);
  } finally {
    await fsp.rm(path.join(dir, nama), { force: true });
  }
});
