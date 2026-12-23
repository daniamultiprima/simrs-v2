/**
 * Uji regresi QA ronde 2 — area sistem/pengaturan/pengguna/keamanan (temuan uji UI):
 *  1. Admin RS (bukan Super Admin) dapat mengubah NAMA pengguna yang perannya memuat izin di luar
 *     miliknya (form selalu mengirim peran_id yang sama) — sebelumnya 403 PERAN_MELEBIHI_IZIN.
 *     Mengganti ke peran itu tetap ditolak. Sama untuk mengganti nama peran.
 *  2. Mengubah akun sendiri: pembatasan unit / tautan nakes tidak bisa diubah (eskalasi),
 *     reset password akun sendiri lewat jalur admin ditolak (wajib Ganti Password).
 *  3. Pengaturan: dua admin menyimpan grup yang sama → digabung 3 arah (tidak saling menimpa),
 *     field yang bentrok → 409 KONFLIK_PENGATURAN.
 *  4. Kode 2FA salah dihitung ke penguncian akun; akun nonaktif tidak terungkap tanpa password benar.
 *  5. Editor menu: geser urutan tidak menandai is_diubah; "//host" ditolak; grup Sistem tidak bisa disembunyikan.
 *  6. Unggah logo: tipe ditentukan dari isi (PNG bernama .jpg diterima sebagai .png); 0 byte ditolak.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/qa-sistem-ui-r2.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { createApp } = await import('../src/app.js');
const { jalankanMigrasi } = await import('../src/db/migrate.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    if (!(await queryOne("SELECT id FROM pengguna WHERE username = 'admin'"))) dbOk = false;
    if (dbOk) await jalankanMigrasi();
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

const T = Date.now().toString(36).slice(-6);
const bersih = { pengguna: [], peran: [], menu: [], file: [] };
let server;

after(async () => {
  try {
    if (bersih.pengguna.length) {
      await query('DELETE FROM login_tantangan WHERE pengguna_id IN (?)', [bersih.pengguna]);
      await query('DELETE FROM pengguna_2fa WHERE pengguna_id IN (?)', [bersih.pengguna]);
      await query('DELETE FROM sesi WHERE pengguna_id IN (?)', [bersih.pengguna]);
      await query('DELETE FROM pengguna WHERE id IN (?)', [bersih.pengguna]);
    }
    if (bersih.peran.length) await query('DELETE FROM peran WHERE id IN (?)', [bersih.peran]);
    for (const f of bersih.file) await fs.unlink(f).catch(() => {});
  } finally {
    server?.close();
    await pool.end();
  }
});

function cookieUntuk(u) {
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
}

async function klien(username) {
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE username = ?', [username]);
  server ??= createApp().listen(0);
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const headers = { 'X-Requested-With': 'simrs' };
  const api = async (method, p, body) => {
    // Token versi bisa naik (perubahan hak akses) → ambil ulang tiap permintaan.
    const kini = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [u.id]);
    const r = await fetch(`${base}${p}`, {
      method,
      headers: { ...headers, Cookie: cookieUntuk(kini), ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
    return { status: r.status, json: await r.json() };
  };
  return { api, id: u.id };
}

let nAdmin = 0;
async function buatAdminRs() {
  const peran = await queryOne("SELECT id FROM peran WHERE kode = 'ADMIN'");
  const uname = `qa2.admin${(nAdmin += 1)}.${T}`;
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, unit_ids) VALUES (?, 'QA Admin RS', 'x', ?, '[1]')", [uname, peran.id]);
  bersih.pengguna.push(r.insertId);
  return klien(uname);
}

async function buatPengguna(kodePeran, extra = '') {
  const peran = await queryOne('SELECT id FROM peran WHERE kode = ?', [kodePeran]);
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'QA Target', 'x', ?)", [`qa2.${kodePeran.toLowerCase()}${extra}.${T}`, peran.id]);
  bersih.pengguna.push(r.insertId);
  return { id: r.insertId, peranId: peran.id };
}

test('Admin RS: ubah nama pengguna berperan "lebih kaya izin" boleh; menetapkan peran itu tetap ditolak', opts, async () => {
  const { api } = await buatAdminRs();
  const target = await buatPengguna('KEUANGAN');
  // Form mengirim peran_id yang SAMA + izin_tambah kosong → bukan penetapan peran.
  const ubah = await api('PATCH', `/pengguna/${target.id}`, { nama: 'Nama Baru QA', peran_id: target.peranId, izin_tambah: null, izin_kurang: null, unit_ids: null });
  assert.equal(ubah.status, 200, JSON.stringify(ubah.json));
  assert.equal((await queryOne('SELECT nama FROM pengguna WHERE id = ?', [target.id])).nama, 'Nama Baru QA');

  const lain = await buatPengguna('PERAWAT', 'b');
  const tetap = await api('PATCH', `/pengguna/${lain.id}`, { peran_id: target.peranId });
  assert.equal(tetap.status, 403);
  assert.equal(tetap.json.error.code, 'PERAN_MELEBIHI_IZIN');

  // Peran: ganti nama peran yang memuat izin di luar aktor boleh; MENAMBAH izin di luar aktor ditolak.
  const peranQa = await query("INSERT INTO peran (kode, nama, level, izin) VALUES (?, 'QA Peran Kaya', 40, ?)", [`QA2_KAYA_${T}`.toUpperCase(), JSON.stringify(['akuntansi.lihat', 'pasien.lihat'])]);
  bersih.peran.push(peranQa.insertId);
  const rename = await api('PATCH', `/peran/${peranQa.insertId}`, { nama: 'QA Peran Kaya (ganti)', izin: ['akuntansi.lihat', 'pasien.lihat'] });
  assert.equal(rename.status, 200, JSON.stringify(rename.json));
  const tambah = await api('PATCH', `/peran/${peranQa.insertId}`, { izin: ['akuntansi.lihat', 'pasien.lihat', 'akuntansi.jurnal'] });
  assert.equal(tambah.status, 403);
  // Mencabut izin di luar milik aktor (mengurangi hak) boleh.
  const cabut = await api('PATCH', `/peran/${peranQa.insertId}`, { izin: ['pasien.lihat'] });
  assert.equal(cabut.status, 200, JSON.stringify(cabut.json));
});

test('Akun sendiri: batas unit & tautan nakes tidak bisa diubah; reset password sendiri ditolak', opts, async () => {
  const { api, id } = await buatAdminRs();
  const lepas = await api('PATCH', `/pengguna/${id}`, { nama: 'QA Admin RS', unit_ids: null });
  assert.equal(lepas.status, 403, 'melepas batas unit sendiri = eskalasi');
  assert.deepEqual((await queryOne('SELECT unit_ids FROM pengguna WHERE id = ?', [id])).unit_ids, [1]);

  const sama = await api('PATCH', `/pengguna/${id}`, { nama: 'QA Admin RS Ünïcødé', unit_ids: [1] });
  assert.equal(sama.status, 200, 'nilai unit yang sama tetap boleh dikirim');

  const nakes = await queryOne('SELECT id FROM nakes LIMIT 1');
  if (nakes) assert.equal((await api('PATCH', `/pengguna/${id}`, { nakes_id: nakes.id })).status, 403);

  const reset = await api('POST', `/pengguna/${id}/reset-password`, { password: 'BaruSekali12345' });
  assert.equal(reset.status, 403);
});

test('Pengaturan: dua admin menyimpan bersamaan → digabung, bentrok → 409', opts, async () => {
  const { api } = await klien('admin');
  const awal = (await api('GET', '/pengaturan')).json.data.rumah_sakit;
  try {
    // Admin A & B memuat form dari nilai yang sama (awal).
    const a = await api('PUT', '/pengaturan/rumah_sakit', { ...awal, kota: `Kota A ${T}`, _dasar: awal });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    const b = await api('PUT', '/pengaturan/rumah_sakit', { ...awal, provinsi: `Prov B ${T}`, _dasar: awal });
    assert.equal(b.status, 200, JSON.stringify(b.json));
    assert.equal(b.json.data.kota, `Kota A ${T}`, 'perubahan admin A tidak tertimpa');
    assert.equal(b.json.data.provinsi, `Prov B ${T}`);

    const c = await api('PUT', '/pengaturan/rumah_sakit', { ...awal, kota: `Kota C ${T}`, _dasar: awal });
    assert.equal(c.status, 409);
    assert.equal(c.json.error.code, 'KONFLIK_PENGATURAN');
    assert.ok(c.json.error.details.kota);
    // Tanpa _dasar (klien lama) → perilaku lama: menimpa utuh.
    const d = await api('PUT', '/pengaturan/rumah_sakit', { ...awal });
    assert.equal(d.status, 200);
  } finally {
    await api('PUT', '/pengaturan/rumah_sakit', awal);
  }
});

test('2FA: kode salah ikut mengunci akun; akun nonaktif tidak terungkap tanpa password benar', opts, async () => {
  const svc = await import('../src/modules/auth/auth.service.js');
  const mfa = await import('../src/modules/auth/mfa.service.js');
  const { hotp, base32Decode } = await import('../src/core/totp.js');
  const { getKebijakan } = await import('../src/modules/auth/password-policy.js');
  const { maks_gagal_login } = await getKebijakan();
  const peran = await queryOne("SELECT id FROM peran WHERE kode = 'PERAWAT'");
  const uname = `qa2.mfa.${T}`;
  const r = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, 'QA MFA', await svc.hashPassword('MfaQa12345'), peran.id]);
  bersih.pengguna.push(r.insertId);
  const { secret } = await mfa.mulai({ id: r.insertId, username: uname }, 'SIMRS QA');
  await mfa.aktifkan(r.insertId, hotp(base32Decode(secret), Math.floor(Date.now() / 30000)));
  const meta = { ip: '127.0.0.1', userAgent: 'qa' };

  let terkunci = false;
  for (let i = 0; i < maks_gagal_login + 1 && !terkunci; i++) {
    const res = await svc.login(uname, 'MfaQa12345', meta).catch((e) => e);
    if (res instanceof Error) {
      assert.equal(res.code, 'LOCKED');
      terkunci = true;
      break;
    }
    assert.ok(res.perlu2fa);
    const e = await svc.login2fa(res.tantangan, '000000', meta).catch((x) => x);
    assert.ok(e instanceof Error);
    if (e.code === 'LOCKED') terkunci = true;
  }
  assert.ok(terkunci, 'kode 2FA salah berulang harus mengunci akun');
  const lagi = await svc.login(uname, 'MfaQa12345', meta).catch((e) => e);
  assert.equal(lagi.code, 'LOCKED');

  // Akun nonaktif + password SALAH → pesan umum (tidak mengungkap status akun).
  await query('UPDATE pengguna SET aktif = 0, terkunci_sampai = NULL, gagal_login = 0 WHERE id = ?', [r.insertId]);
  const salah = await svc.login(uname, 'Salah12345', meta).catch((e) => e);
  assert.match(salah.message, /Username atau password salah/);
  const benar = await svc.login(uname, 'MfaQa12345', meta).catch((e) => e);
  assert.match(benar.message, /dinonaktifkan/);
});

test('Editor menu: geser urutan tidak membekukan label; "//host" ditolak; grup Sistem wajib tampil', opts, async () => {
  const { api } = await klien('admin');
  const m = await queryOne("SELECT kode, urutan, is_diubah, urutan_diubah FROM menu WHERE kode = 'notifikasi'");
  try {
    const r = await api('PATCH', '/sistem/menu/notifikasi', { urutan: 777 });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const k = await queryOne("SELECT urutan, is_diubah, urutan_diubah FROM menu WHERE kode = 'notifikasi'");
    assert.equal(k.urutan, 777);
    assert.equal(k.urutan_diubah, 1);
    assert.equal(k.is_diubah, m.is_diubah, 'geser urutan saja tidak menandai is_diubah');

    const evil = await api('POST', '/sistem/menu', { kode: `qa2-evil-${T}`, label: 'Evil', href: '//evil.example.com', eksternal: true });
    assert.equal(evil.status, 422);
    assert.equal((await api('PATCH', '/sistem/menu/grp.sistem', { aktif: 0 })).status, 400);
    assert.equal((await api('PATCH', '/sistem/menu/sistem', { aktif: false })).status, 400);
  } finally {
    await query('UPDATE menu SET urutan = ?, is_diubah = ?, urutan_diubah = ? WHERE kode = ?', [m.urutan, m.is_diubah, m.urutan_diubah, m.kode]);
  }
});

test('Unggah logo: tipe dari isi file (PNG bernama .jpg), file 0 byte ditolak', opts, async () => {
  const { api } = await klien('admin');
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const f1 = new FormData();
  f1.append('file', new Blob([png], { type: 'image/jpeg' }), 'logo.jpg');
  const r1 = await api('POST', '/pengaturan/logo', f1);
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  assert.match(r1.json.data.url, /\.png$/);
  bersih.file.push(path.resolve(env.UPLOAD_DIR, 'public', 'branding', path.basename(r1.json.data.url)));

  const f2 = new FormData();
  f2.append('file', new Blob([], { type: 'image/png' }), 'kosong.png');
  const r2 = await api('POST', '/pengaturan/logo', f2);
  assert.equal(r2.status, 400);

  const f3 = new FormData();
  f3.append('file', new Blob(['bukan gambar'], { type: 'image/png' }), 'palsu.png');
  assert.equal((await api('POST', '/pengaturan/logo', f3)).status, 400);
});
