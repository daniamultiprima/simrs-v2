/**
 * Uji PORTAL MCU KORPORAT (paket G3, N3-16).
 *
 *  - Petugas: akun korporat (422 jenis penjamin, 409 ganda), pengguna HR (kata sandi sementara sekali
 *    tampil, email ganda 409), izin 403.
 *  - HR: login 2 langkah (kata sandi salah 401 tanpa enumerasi, OTP salah 401, sesi cookie), wajib ganti
 *    kata sandi (403 GANTI_PASSWORD), pengajuan peserta (422 per baris, paket di luar kontrak 422) →
 *    petugas memproses (peserta terdaftar via mcu.imporBatch) → HR melihat peserta perusahaannya saja
 *    (perusahaan lain 404), kesimpulan saja → persetujuan karyawan (petugas tertulis & portal pasien) →
 *    hasil rinci; rekap per departemen; hak per fitur 403; akun dinonaktifkan → sesi gugur 401.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/mcu-korporat-g3.test.js
 * Data uji berawalan unik & dihapus (termasuk pasien/kunjungan/tagihan hasil pendaftaran) di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
process.env.KORPORAT_OTP_DEBUG = '1';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
let paket = null;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM mcu_korporat_akun LIMIT 1');
    paket = await queryOne("SELECT id FROM paket_layanan WHERE jenis = 'MCU' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
    const unit = await queryOne("SELECT id FROM unit WHERE jenis = 'MCU' AND aktif = 1 AND deleted_at IS NULL LIMIT 1");
    if (!paket || !unit) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 750, paket & unit MCU tidak tersedia' };

const RUN = `G3K${Date.now().toString(36).slice(-6).toUpperCase()}`;
const ids = { penjamin: [], akun: [], kontrak: [], pengguna: [], peran: [], email: [], pasienPortal: [] };
let server;
let base;
let adminCookie;
let ready;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  adminCookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  const pr = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`${RUN}_BIASA`, `Uji ${RUN}`, JSON.stringify(['mcu.lihat'])]);
  ids.peran.push(pr.insertId);
  const u = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'Uji biasa', 'x', ?)", [`${RUN}.biasa`.toLowerCase(), pr.insertId]);
  ids.pengguna.push(u.insertId);
  const ur = await queryOne('SELECT token_versi FROM pengguna WHERE id = ?', [u.insertId]);
  ids.biasaCookie = `simrs_at=${jwt.sign({ sub: String(u.insertId), ver: ur.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  for (const [suf, jenis] of [['A', 'PERUSAHAAN'], ['B', 'PERUSAHAAN'], ['U', 'UMUM']]) {
    const p = await query('INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, ?)', [`${RUN}${suf}`.slice(0, 20), `PT Uji ${RUN} ${suf}`, jenis]);
    ids.penjamin.push(p.insertId);
  }
  const k = await query('INSERT INTO mcu_kontrak (penjamin_id, paket_id, harga, berlaku_mulai) VALUES (?, ?, 250000, CURDATE())', [ids.penjamin[0], paket.id]);
  ids.kontrak.push(k.insertId);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (ready ??= setup());

/** Hapus baris beserta seluruh turunannya (FK) — dipakai membersihkan pasien/kunjungan hasil pendaftaran MCU. */
async function hapusBertingkat(conn, tabel, kolom, nilai, dalam = 0) {
  if (!nilai.length || dalam > 6) return;
  const anak = await conn.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = ? AND REFERENCED_COLUMN_NAME = 'id'`,
    [tabel],
  ).then(([r]) => r);
  const idBaris = kolom === 'id' ? nilai : (await conn.query(`SELECT id FROM \`${tabel}\` WHERE \`${kolom}\` IN (?)`, [nilai]).then(([r]) => r.map((x) => x.id)).catch(() => []));
  for (const a of anak) {
    if (a.t === tabel || !idBaris.length) continue;
    const punyaId = await conn.query("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = 'id'", [a.t]).then(([r]) => r.length > 0);
    if (punyaId) await hapusBertingkat(conn, a.t, a.c, idBaris, dalam + 1);
    else await conn.query(`DELETE FROM \`${a.t}\` WHERE \`${a.c}\` IN (?)`, [idBaris]);
  }
  await conn.query(`DELETE FROM \`${tabel}\` WHERE \`${kolom}\` IN (?)`, [nilai]);
}

after(async () => {
  server?.close();
  if (!dbOk) return;
  // Beri waktu pekerja notifikasi (OTP email) yang berjalan di latar selesai sebelum pool ditutup.
  await new Promise((r) => setTimeout(r, 1500));
  const any = (a) => (a.length ? a : [0]);
  const conn = await pool.getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    const peserta = await conn.query('SELECT id, pasien_id, kunjungan_id FROM mcu_peserta WHERE penjamin_id IN (?)', [any(ids.penjamin)]).then(([r]) => r);
    const pasienIds = [...new Set([...peserta.map((p) => p.pasien_id), ...ids.pasienPortal])];
    await conn.query('DELETE FROM mcu_persetujuan_hasil WHERE peserta_id IN (?)', [any(peserta.map((p) => p.id))]);
    await conn.query('DELETE FROM mcu_peserta WHERE id IN (?)', [any(peserta.map((p) => p.id))]);
    await hapusBertingkat(conn, 'kunjungan', 'id', peserta.map((p) => p.kunjungan_id));
    await conn.query('DELETE FROM mcu_korporat_pengajuan WHERE akun_id IN (?)', [any(ids.akun)]);
    await conn.query('DELETE FROM mcu_korporat_otp WHERE pengguna_id IN (SELECT id FROM mcu_korporat_pengguna WHERE akun_id IN (?))', [any(ids.akun)]);
    await conn.query('DELETE FROM mcu_korporat_sesi WHERE pengguna_id IN (SELECT id FROM mcu_korporat_pengguna WHERE akun_id IN (?))', [any(ids.akun)]);
    await conn.query('DELETE FROM mcu_korporat_pengguna WHERE akun_id IN (?)', [any(ids.akun)]);
    await conn.query('DELETE FROM mcu_korporat_akun WHERE id IN (?)', [any(ids.akun)]);
    await conn.query('DELETE FROM mcu_kontrak WHERE id IN (?)', [any(ids.kontrak)]);
    await conn.query('DELETE FROM portal_sesi WHERE pasien_id IN (?)', [any(pasienIds)]).catch(() => {});
    await hapusBertingkat(conn, 'pasien', 'id', pasienIds);
    await conn.query('DELETE FROM penjamin WHERE id IN (?)', [any(ids.penjamin)]);
    await conn.query('DELETE FROM notifikasi_antrian WHERE tujuan IN (?)', [any(ids.email)]).catch(() => {});
    await conn.query("DELETE FROM audit_log WHERE entitas = 'mcu_korporat' AND entitas_id IN (?)", [any(ids.akun).map(String)]).catch(() => {});
    await conn.query('DELETE FROM pengguna WHERE id IN (?)', [any(ids.pengguna)]);
    await conn.query('DELETE FROM peran WHERE id IN (?)', [any(ids.peran)]);
  } finally {
    await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
    conn.release();
    await pool.end().catch(() => {});
  }
});

const staf = (method, p, body, cookie = adminCookie) =>
  fetch(`${base}/mcu-korporat/admin${p}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));

/** Klien HR: menyimpan cookie korporat_session. */
function klienHr() {
  let cookie = '';
  const fn = async (method, p, body) => {
    const r = await fetch(`${base}/mcu-korporat/portal${p}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const set = r.headers.get('set-cookie');
    if (set?.startsWith('korporat_session=')) cookie = set.split(';')[0];
    return { status: r.status, json: await r.json(), setCookie: set };
  };
  fn.masuk = async (email, password) => {
    const a = await fn('POST', '/masuk', { email, password });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    const b = await fn('POST', '/masuk/verifikasi', { tantangan: a.json.data.tantangan, kode: a.json.data.kode_debug });
    assert.equal(b.status, 200, JSON.stringify(b.json));
    assert.match(b.setCookie, /HttpOnly/i);
    assert.match(b.setCookie, /SameSite=Strict/i);
    return b;
  };
  return fn;
}

/** NIK berstruktur Dukcapil: wilayah 320101 + DDMMYY lahir (perempuan +40) + nomor urut acak. */
const SEQ = String(Date.now()).slice(-3);
const nikUji = (i, tgl, jk) => {
  const [y, m, d] = tgl.split('-');
  return `320101${String(Number(d) + (jk === 'P' ? 40 : 0)).padStart(2, '0')}${m}${y.slice(2)}${SEQ}${i}`;
};
const hariIni = () => new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);

test('Petugas: akun korporat & pengguna HR (validasi, ganda, izin)', opts, async () => {
  await siap();
  assert.equal((await staf('POST', '/akun', { penjamin_id: ids.penjamin[2] })).status, 422, 'penjamin UMUM ditolak');
  assert.equal((await staf('GET', '/akun', undefined, ids.biasaCookie)).status, 403);
  const a = await staf('POST', '/akun', { penjamin_id: ids.penjamin[0], kontak_nama: 'HRD' });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  ids.akun.push(a.json.data.id);
  assert.equal((await staf('POST', '/akun', { penjamin_id: ids.penjamin[0] })).status, 409);
  const b = await staf('POST', '/akun', { penjamin_id: ids.penjamin[1] });
  ids.akun.push(b.json.data.id);
  const emailA = `hr.${RUN}@contoh.id`.toLowerCase();
  ids.email.push(emailA, `hrb.${RUN}@contoh.id`.toLowerCase(), `hrc.${RUN}@contoh.id`.toLowerCase());
  assert.equal((await staf('POST', `/akun/${ids.akun[0]}/pengguna`, { nama: 'Rina HR', email: emailA, hak: [] })).status, 422, 'hak minimal satu');
  assert.equal((await staf('POST', `/akun/${ids.akun[0]}/pengguna`, { nama: 'Rina HR', email: emailA, hak: ['PESERTA'], kanal_otp: 'WA' })).status, 422, 'WA butuh No. HP');
  const p = await staf('POST', `/akun/${ids.akun[0]}/pengguna`, { nama: 'Rina HR', email: emailA, hak: ['PESERTA', 'PENGAJUAN', 'REKAP', 'TAGIHAN'] });
  assert.equal(p.status, 201, JSON.stringify(p.json));
  assert.ok(p.json.data.password_sementara?.length >= 12);
  assert.ok(!('password_hash' in p.json.data));
  ids.hrA = { id: p.json.data.id, email: emailA, sandi: p.json.data.password_sementara };
  assert.equal((await staf('POST', `/akun/${ids.akun[1]}/pengguna`, { nama: 'Ganda', email: emailA, hak: ['PESERTA'] })).status, 409);
  const pb = await staf('POST', `/akun/${ids.akun[1]}/pengguna`, { nama: 'Budi HR', email: ids.email[1], hak: ['PESERTA'] });
  ids.hrB = { id: pb.json.data.id, email: ids.email[1], sandi: pb.json.data.password_sementara };
  const list = await staf('GET', `/akun/${ids.akun[0]}/pengguna`);
  assert.ok(!JSON.stringify(list.json).includes('password_hash'));
});

test('HR: login 2 langkah, salah sandi/OTP 401, wajib ganti sandi, pengajuan → diproses petugas → peserta, rinci atas persetujuan', opts, async () => {
  await siap();
  const hr = klienHr();
  assert.equal((await hr('GET', '/saya')).status, 401);
  const salah = await hr('POST', '/masuk', { email: ids.hrA.email, password: 'salah-sandi-1' });
  const takAda = await hr('POST', '/masuk', { email: `tidakada.${RUN}@contoh.id`, password: 'salah-sandi-1' });
  assert.equal(salah.status, 401);
  assert.equal(takAda.status, 401);
  assert.equal(salah.json.error.message, takAda.json.error.message, 'tanpa enumerasi akun');
  const t = await hr('POST', '/masuk', { email: ids.hrA.email, password: ids.hrA.sandi });
  assert.equal(t.status, 200);
  assert.equal(t.json.data.kanal, 'EMAIL');
  assert.ok(!t.json.data.tujuan.includes(ids.hrA.email), 'tujuan disamarkan');
  assert.equal((await hr('POST', '/masuk/verifikasi', { tantangan: t.json.data.tantangan, kode: t.json.data.kode_debug === '000000' ? '111111' : '000000' })).status, 401);
  const otpRow = await queryOne('SELECT kode_hash FROM mcu_korporat_otp WHERE pengguna_id = ? ORDER BY id DESC LIMIT 1', [ids.hrA.id]);
  assert.notEqual(otpRow.kode_hash, t.json.data.kode_debug, 'OTP tersimpan sebagai HMAC');
  const v = await hr('POST', '/masuk/verifikasi', { tantangan: t.json.data.tantangan, kode: t.json.data.kode_debug });
  assert.equal(v.status, 200);
  assert.equal((await hr('POST', '/masuk/verifikasi', { tantangan: t.json.data.tantangan, kode: t.json.data.kode_debug })).status, 401, 'OTP sekali pakai');
  const saya = await hr('GET', '/saya');
  assert.equal(saya.json.data.harus_ganti_password, true);
  const blok = await hr('GET', '/peserta');
  assert.equal(blok.status, 403);
  assert.equal(blok.json.error.code, 'GANTI_PASSWORD');
  assert.equal((await hr('POST', '/ganti-password', { lama: 'salah', baru: 'SandiBaru2026', ulangi: 'SandiBaru2026' })).status, 422);
  assert.equal((await hr('POST', '/ganti-password', { lama: ids.hrA.sandi, baru: 'pendek', ulangi: 'pendek' })).status, 422);
  assert.equal((await hr('POST', '/ganti-password', { lama: ids.hrA.sandi, baru: 'SandiBaru2026', ulangi: 'SandiBaru2026' })).status, 200);

  // Paket sesuai kontrak & pengajuan.
  const pk = await hr('GET', `/paket?tanggal=${hariIni()}`);
  assert.equal(pk.status, 200);
  assert.ok(pk.json.data.some((p) => p.id === paket.id));
  const baris = [
    { nik: nikUji(1, '1990-05-01', 'L'), nama: `KARYAWAN SATU ${RUN}`, jenis_kelamin: 'L', tanggal_lahir: '1990-05-01', nip_karyawan: 'K-1', bagian: 'Produksi', jabatan: 'Operator' },
    { nik: nikUji(2, '1992-07-02', 'P'), nama: `KARYAWAN DUA ${RUN}`, jenis_kelamin: 'P', tanggal_lahir: '1992-07-02', bagian: 'Gudang' },
  ];
  const buruk = await hr('POST', '/pengajuan', { paket_id: paket.id, tanggal: hariIni(), rows: [...baris, { nik: '123', nama: 'X', jenis_kelamin: 'Z', tanggal_lahir: 'kemarin' }, { ...baris[0] }, { nama: '=HYPERLINK("x")' }] });
  assert.equal(buruk.status, 422);
  assert.deepEqual(buruk.json.error.details.baris.map((b) => b.baris), [3, 4, 5], 'galat per baris: tidak valid, NIK ganda, rumus');
  assert.equal((await hr('POST', '/pengajuan', { paket_id: 999999, tanggal: hariIni(), rows: baris })).status, 422, 'paket di luar kontrak');
  assert.equal((await hr('POST', '/pengajuan', { paket_id: paket.id, tanggal: '2020-01-01', rows: baris })).status, 422, 'tanggal lampau');
  const aju = await hr('POST', '/pengajuan', { paket_id: paket.id, tanggal: hariIni(), batch: `Uji ${RUN}`, rows: baris });
  assert.equal(aju.status, 201, JSON.stringify(aju.json));
  assert.equal(aju.json.data.jumlah_peserta, 2);
  const ajuBatal = await hr('POST', '/pengajuan', { paket_id: paket.id, tanggal: hariIni(), rows: [baris[0]] });
  assert.equal((await hr('POST', `/pengajuan/${ajuBatal.json.data.id}/batal`)).status, 200);
  assert.equal((await hr('POST', `/pengajuan/${ajuBatal.json.data.id}/batal`)).status, 409);

  // Petugas memproses.
  assert.equal((await staf('POST', `/pengajuan/${aju.json.data.id}/proses`, undefined, ids.biasaCookie)).status, 403);
  assert.equal((await staf('POST', `/pengajuan/${ajuBatal.json.data.id}/proses`)).status, 409);
  const pr = await staf('POST', `/pengajuan/${aju.json.data.id}/proses`);
  assert.equal(pr.status, 200, JSON.stringify(pr.json));
  assert.equal(pr.json.data.ringkasan.berhasil, 2, JSON.stringify(pr.json.data.hasil));
  assert.equal((await staf('POST', `/pengajuan/${aju.json.data.id}/proses`)).status, 409, 'tidak bisa diproses dua kali');
  assert.equal((await staf('POST', `/pengajuan/${aju.json.data.id}/tolak`, { alasan: 'xx' })).status, 422);
  const peserta = await query('SELECT id, kunjungan_id FROM mcu_peserta WHERE penjamin_id = ? ORDER BY id', [ids.penjamin[0]]);
  assert.equal(peserta.length, 2);
  const tagihan = await queryOne('SELECT penjamin_id FROM tagihan WHERE kunjungan_id = ?', [peserta[0].kunjungan_id]);
  if (tagihan) assert.equal(Number(tagihan.penjamin_id), ids.penjamin[0], 'tagihan ke perusahaan');

  // HR melihat peserta: kesimpulan saja.
  const l = await hr('GET', '/peserta');
  assert.equal(l.status, 200);
  assert.equal(l.json.data.length, 2);
  assert.ok(!JSON.stringify(l.json).match(/no_rm|"nik"|alamat/), 'tanpa No. RM / NIK / alamat');
  await query("UPDATE mcu_peserta SET status = 'SELESAI', kesimpulan = 'FIT_CATATAN', catatan_kesimpulan = 'Hipertensi grade 1', saran = 'Kontrol TD', disimpulkan_at = NOW() WHERE id = ?", [peserta[0].id]);
  const d1 = await hr('GET', `/peserta/${peserta[0].id}`);
  assert.equal(d1.json.data.kesimpulan, 'FIT_CATATAN');
  assert.equal(d1.json.data.rinci, null);
  assert.ok(!JSON.stringify(d1.json).includes('Hipertensi'), 'catatan dokter tidak bocor tanpa persetujuan');
  // Persetujuan tertulis dicatat petugas → rinci terbuka.
  assert.equal((await staf('POST', `/peserta/${peserta[0].id}/persetujuan`, { rinci: true, keterangan: '' })).status, 422);
  assert.equal((await staf('POST', `/peserta/${peserta[0].id}/persetujuan`, { rinci: true, keterangan: 'Form PRS-MCU/001' })).status, 201);
  assert.equal((await staf('POST', `/peserta/${peserta[0].id}/persetujuan`, { rinci: true, keterangan: 'Form PRS-MCU/001' })).status, 409, 'tidak ada perubahan');
  const d2 = await hr('GET', `/peserta/${peserta[0].id}`);
  assert.equal(d2.json.data.rinci.catatan_kesimpulan, 'Hipertensi grade 1');
  // Karyawan mencabut lewat portal pasien → kembali kesimpulan saja.
  const pasien = await queryOne('SELECT pasien_id FROM mcu_peserta WHERE id = ?', [peserta[0].id]);
  const token = crypto.randomBytes(32).toString('base64url');
  await query('INSERT INTO portal_sesi (pasien_id, token_hash, idle_sampai, maks_sampai) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 30 MINUTE), DATE_ADD(NOW(), INTERVAL 2 HOUR))', [pasien.pasien_id, crypto.createHash('sha256').update(token).digest('hex')]);
  const portal = (method, p, body) => fetch(`${base}/portal${p}`, { method, headers: { Cookie: `portal_session=${token}`, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
  const mcuSaya = await portal('GET', '/mcu');
  assert.equal(mcuSaya.status, 200, JSON.stringify(mcuSaya.json));
  assert.equal(mcuSaya.json.data[0].persetujuan_rinci, true);
  assert.equal((await portal('POST', `/mcu/${peserta[1].id}/persetujuan`, { rinci: true })).status, 404, 'MCU orang lain');
  const cabut = await portal('POST', `/mcu/${peserta[0].id}/persetujuan`, { rinci: false });
  assert.equal(cabut.status, 200, JSON.stringify(cabut.json));
  assert.equal(cabut.json.data.persetujuan_rinci, false);
  assert.equal((await hr('GET', `/peserta/${peserta[0].id}`)).json.data.rinci, null);
  const riwayat = await staf('GET', `/peserta/${peserta[0].id}/persetujuan`);
  assert.deepEqual(riwayat.json.data.riwayat.map((r) => r.cara), ['PORTAL_PASIEN', 'TERTULIS']);

  // Rekap per departemen.
  const rk = await hr('GET', `/rekap?dari=${hariIni()}&sampai=${hariIni()}`);
  assert.equal(rk.status, 200);
  assert.equal(rk.json.data.total.total, 2);
  assert.equal(rk.json.data.per_bagian.find((b) => b.bagian === 'Produksi').fit_catatan, 1);
  assert.equal((await hr('GET', '/rekap?dari=2026-12-01&sampai=2026-01-01')).status, 400);
  assert.equal((await hr('GET', '/tagihan')).status, 200);

  // HR perusahaan lain tidak melihat peserta ini; hak terbatas → 403.
  const hrB = klienHr();
  await hrB.masuk(ids.hrB.email, ids.hrB.sandi);
  await hrB('POST', '/ganti-password', { lama: ids.hrB.sandi, baru: 'SandiBaru2027', ulangi: 'SandiBaru2027' });
  assert.equal((await hrB('GET', `/peserta/${peserta[0].id}`)).status, 404);
  assert.equal((await hrB('GET', '/peserta')).json.data.length, 0);
  assert.equal((await hrB('GET', '/rekap?dari=2026-01-01&sampai=2026-12-31')).status, 403);
  assert.equal((await hrB('GET', '/tagihan')).status, 403);

  // Jejak akses HR tercatat; akun dinonaktifkan → sesi gugur.
  const log = await staf('GET', `/akun/${ids.akun[0]}/log`);
  assert.ok(log.json.data.some((x) => x.aksi === 'KORP_HASIL_RINCI'));
  assert.equal((await staf('PATCH', `/akun/${ids.akun[0]}`, { aktif: false })).status, 200);
  assert.equal((await hr('GET', '/saya')).status, 401);
  assert.equal((await hr('POST', '/masuk', { email: ids.hrA.email, password: 'SandiBaru2026' })).status, 403);
  await staf('PATCH', `/akun/${ids.akun[0]}`, { aktif: true });
  // Reset kata sandi → kata sandi lama tak berlaku.
  const rs = await staf('POST', `/pengguna/${ids.hrA.id}/reset-password`);
  assert.ok(rs.json.data.password_sementara);
  assert.equal((await hr('POST', '/masuk', { email: ids.hrA.email, password: 'SandiBaru2026' })).status, 401);
});
