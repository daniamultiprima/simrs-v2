/**
 * Uji regresi QA area sistem/pengaturan/pengguna (temuan uji UI):
 *  - Hapus peran yang hanya direferensikan akun TERHAPUS (soft delete) berhasil — sebelumnya 409
 *    "masih dipakai data lain" (FK) walau daftar peran menampilkan 0 pengguna.
 *  - Konsol Integrasi: setiap integrasi membawa `bisa_uji` (UI menyembunyikan tombol uji koneksi
 *    untuk adapter yang belum punya penguji, bukan "Koneksi gagal").
 *  - Profil: foto_url membawa versi (id lampiran) agar foto baru tidak tertahan cache browser.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { pool, query, queryOne } from '../src/db/pool.js';

let server;
after(async () => {
  server?.close();
  await pool.end();
});

async function siapkan(username = 'admin') {
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE username = ?', [username]);
  const cookie = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server ??= createApp().listen(0);
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const api = (method, path, body) =>
    fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
      status: r.status,
      json: await r.json(),
    }));
  return { api, userId: u.id };
}

test('Hapus peran yang hanya dipakai akun terhapus → berhasil, akun terhapus dipindah', async () => {
  const { api } = await siapkan();
  const kode = `QA_HAPUS_${Date.now().toString().slice(-6)}`;
  const peran = await api('POST', '/peran', { kode, nama: 'Peran QA Hapus', level: 40, izin: ['laporan.lihat'] });
  assert.equal(peran.status, 201, JSON.stringify(peran.json));
  const peranId = peran.json.data.id;
  const uname = `qa.hapus${Date.now().toString().slice(-6)}`;
  const user = await api('POST', '/pengguna', { username: uname, nama: 'QA Hapus', password: 'QaHapus12345', peran_id: peranId });
  assert.equal(user.status, 201, JSON.stringify(user.json));
  const userId = user.json.data.id;

  // Masih dipakai pengguna aktif → 409 yang jelas.
  const blok = await api('DELETE', `/peran/${peranId}`);
  assert.equal(blok.status, 409);
  assert.match(blok.json.error.message, /dipakai 1 pengguna/);

  assert.equal((await api('DELETE', `/pengguna/${userId}`)).status, 200);
  const hapus = await api('DELETE', `/peran/${peranId}`);
  assert.equal(hapus.status, 200, JSON.stringify(hapus.json));
  assert.equal(await queryOne('SELECT id FROM peran WHERE id = ?', [peranId]), null);
  const akun = await queryOne('SELECT p.peran_id, r.is_sistem FROM pengguna p JOIN peran r ON r.id = p.peran_id WHERE p.id = ?', [userId]);
  assert.equal(akun.is_sistem, 1, 'akun terhapus dipindah ke peran bawaan');
  await query('DELETE FROM pengguna WHERE id = ?', [userId]);
});

test('Konsol Integrasi: bisa_uji false untuk adapter tanpa penguji, true untuk BPJS/SMTP', async () => {
  const { api } = await siapkan();
  const r = await api('GET', '/sistem/integrasi');
  assert.equal(r.status, 200);
  const by = Object.fromEntries(r.json.data.map((i) => [i.kode, i]));
  assert.equal(by.BPJS_VCLAIM.bisa_uji, true);
  assert.equal(by.SMTP.bisa_uji, true);
  for (const k of ['SITB', 'SIHA', 'SKDR', 'MPDN', 'PACS']) {
    if (!by[k]) continue;
    assert.equal(by[k].bisa_uji, false, k);
    const uji = await api('POST', `/sistem/integrasi/${k}/uji`);
    assert.equal(uji.status, 400);
  }
});

test('Profil: foto_url memakai versi lampiran (anti cache foto lama)', async () => {
  const { api, userId } = await siapkan('admin');
  const lama = await queryOne('SELECT foto_path FROM pengguna WHERE id = ?', [userId]);
  try {
    await query("UPDATE pengguna SET foto_path = 'lampiran:987654' WHERE id = ?", [userId]);
    const r = await api('GET', '/auth/me/profil');
    assert.equal(r.status, 200);
    assert.equal(r.json.data.foto_url, `/api/v1/auth/foto/${userId}?v=987654`);
  } finally {
    await query('UPDATE pengguna SET foto_path = ? WHERE id = ?', [lama.foto_path, userId]);
  }
});

test('Notifikasi: template buatan bisa dihapus (riwayat antrian tetap), 404 bila tidak ada', async () => {
  const { api } = await siapkan();
  const kode = `QA_TPL_${Date.now().toString().slice(-6)}`;
  const c = await api('POST', '/notifikasi/template', { kode, nama: 'Template QA', kanal: 'WA', pemicu: 'MANUAL', isi: 'Halo {nama}, ini uji.' });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const d = await api('DELETE', `/notifikasi/template/${c.json.data.id}`);
  assert.equal(d.status, 200);
  assert.equal(await queryOne('SELECT id FROM notifikasi_template WHERE kode = ?', [kode]), null);
  assert.equal((await api('DELETE', `/notifikasi/template/${c.json.data.id}`)).status, 404);
});
