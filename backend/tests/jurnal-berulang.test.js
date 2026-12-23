/**
 * Jurnal berulang & balik otomatis (akuntansi/jurnal-berulang.js, migrasi 826).
 *   - jadwal: akhir bulan, tanggal > panjang bulan, triwulanan, mingguan;
 *   - balik otomatis: validasi tanggal; dibuat saat disetujui bila jatuh tempo; jurnal asal tetap POSTED;
 *     jatuh tempo kemudian → pekerja, tidak ganda; batal jurnal asal → jurnal balik ikut dibalik (bersih nol);
 *   - templat: pemisahan tugas; setujui → kejar jadwal s.d. hari ini (POSTED, keterangan terisi, balik otomatis);
 *     pekerja kedua tidak menggandakan; periode TUTUP → galat dicatat & jadwal tidak dilewati; AKTIF tak bisa diubah.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/jurnal-berulang.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const JB = await import('../src/modules/akuntansi/jurnal-berulang.js');
const { formatDate } = await import('../src/utils/date.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

let server;
let base;
const T = Date.now().toString().slice(-6);
const ids = { templat: [] };
const cookies = {};
let siap = null;
const hari = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return formatDate(d); };

async function tokenUntuk(username) {
  const { env } = await import('../src/config/env.js');
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE username = ?', [username]);
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
}
async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  cookies.admin = await tokenUntuk('admin');
  const bcrypt = (await import('bcryptjs')).default;
  const pr = await queryOne("SELECT id FROM peran WHERE kode = 'KEUANGAN'");
  const uname = `ujijb${T}keu`;
  ids.keu = (await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, `UJI JB KEU ${T}`, await bcrypt.hash('UjiJb123!', 4), pr.id])).insertId;
  cookies.keu = await tokenUntuk(uname);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.kas = (await queryOne("SELECT id FROM akun WHERE kode = '1-1101'")).id;
  ids.beban = (await queryOne("SELECT id FROM akun WHERE kode = '5-1101'")).id;
}
const ready = () => (siap ??= setup());
const call = (who, method, path, body) =>
  fetch(`${base}${path}`, {
    method,
    headers: { Cookie: cookies[who], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json() }));
const baris = (n) => [{ akun_id: ids.beban, debit: n, kredit: 0 }, { akun_id: ids.kas, debit: 0, kredit: n }];
const sisi = async (jid) => Object.fromEntries((await query('SELECT akun_id, debit, kredit FROM jurnal_detail WHERE jurnal_id = ?', [jid])).map((r) => [r.akun_id, Number(r.debit) - Number(r.kredit)]));

test('jadwal: akhir bulan, tanggal > panjang bulan, triwulanan, mingguan', () => {
  const akhir = { frekuensi: 'BULANAN', hari_ke: 0 };
  assert.equal(JB.jadwalPertama(akhir, '2026-01-15'), '2026-01-31');
  assert.equal(JB.jadwalBerikut(akhir, '2026-01-31'), '2026-02-28');
  assert.equal(JB.jadwalBerikut(akhir, '2026-02-28'), '2026-03-31');
  assert.equal(JB.jadwalBerikut(akhir, '2026-12-31'), '2027-01-31');
  const tgl25 = { frekuensi: 'BULANAN', hari_ke: 25 };
  assert.equal(JB.jadwalPertama(tgl25, '2026-01-26'), '2026-02-25');
  assert.equal(JB.jadwalPertama(tgl25, '2026-01-25'), '2026-01-25');
  const tri = { frekuensi: 'TRIWULANAN', hari_ke: 15 };
  assert.equal(JB.jadwalPertama(tri, '2026-02-20'), '2026-05-15');
  assert.equal(JB.jadwalBerikut(tri, '2026-11-15'), '2027-02-15');
  const thn = { frekuensi: 'TAHUNAN', hari_ke: 0 };
  assert.equal(JB.jadwalBerikut(thn, '2027-02-28'), '2028-02-29');
  const senin = { frekuensi: 'MINGGUAN', hari_ke: 1 };
  const p = JB.jadwalPertama(senin, '2026-12-09'); // Rabu
  assert.equal(new Date(`${p}T00:00:00Z`).getUTCDay(), 1);
  assert.equal(p, '2026-12-14');
  assert.equal(JB.jadwalBerikut(senin, p), '2026-12-21');
  assert.equal(JB.awalBulanBerikut('2026-12-31'), '2027-01-01');
  assert.equal(JB.isiKeterangan('Sewa {bulan} ({periode}) tgl {tanggal}', '2026-03-31'), 'Sewa Maret 2026 (03/2026) tgl 31/03/2026');
});

test('balik otomatis: validasi, dibuat saat disetujui, batal asal ikut membalik', opts, async () => {
  await ready();
  const salah = await call('keu', 'POST', '/akuntansi/jurnal', { tanggal: hari(-2), keterangan: `UJI BALIK ${T}`, baris: baris(1000), balik_tanggal: hari(-2), ajukan: true });
  assert.equal(salah.status, 422, JSON.stringify(salah.json));

  const j = await call('keu', 'POST', '/akuntansi/jurnal', { tanggal: hari(-2), keterangan: `UJI BALIK ${T}`, baris: baris(1000), balik_tanggal: hari(-1), ajukan: true });
  assert.equal(j.status, 201, JSON.stringify(j.json));
  const st = await call('admin', 'POST', `/akuntansi/jurnal/${j.json.data.id}/setujui`, {});
  assert.equal(st.status, 200, JSON.stringify(st.json));
  assert.equal(st.json.data.status, 'POSTED');
  assert.ok(st.json.data.balik_no, 'jurnal balik dibuat saat disetujui');
  const asal = await queryOne('SELECT * FROM jurnal WHERE id = ?', [j.json.data.id]);
  const bk = await queryOne('SELECT * FROM jurnal WHERE id = ?', [asal.jurnal_balik_id]);
  assert.equal(bk.sumber, 'BALIK_OTOMATIS');
  assert.equal(bk.status, 'POSTED');
  assert.equal(JB.tglStr(bk.tanggal), hari(-1));
  const s1 = await sisi(asal.id);
  const s2 = await sisi(bk.id);
  assert.equal(s1[ids.beban], 1000);
  assert.equal(s2[ids.beban], -1000);

  // Pekerja tidak membuat balik kedua.
  await JB.prosesBalikOtomatis(hari(5));
  assert.equal(Number((await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE sumber = 'BALIK_OTOMATIS' AND ref_id = ?", [asal.id])).n), 1);

  // Batal jurnal asal → asal & balik DIBATALKAN, efek bersih empat jurnal = 0.
  const bt = await call('admin', 'POST', `/akuntansi/jurnal/${asal.id}/batal`, { alasan: 'uji batal' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  const semua = await query(
    `SELECT SUM(d.debit - d.kredit) AS net FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
      WHERE d.akun_id = ? AND (j.id IN (?, ?) OR j.jurnal_asal_id IN (?, ?))`,
    [ids.beban, asal.id, bk.id, asal.id, bk.id],
  );
  assert.equal(Number(semua[0].net), 0);
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [bk.id])).status, 'DIBATALKAN');
});

test('balik otomatis jatuh tempo nanti → pekerja, sekali saja', opts, async () => {
  await ready();
  const j = await call('keu', 'POST', '/akuntansi/jurnal', { tanggal: hari(0), keterangan: `UJI BALIK NANTI ${T}`, baris: baris(2500), balik_tanggal: hari(1), ajukan: true });
  assert.equal(j.status, 201, JSON.stringify(j.json));
  const st = await call('admin', 'POST', `/akuntansi/jurnal/${j.json.data.id}/setujui`, {});
  assert.equal(st.json.data.balik_no, null);
  assert.equal((await JB.prosesBalikOtomatis(hari(0))).dibuat >= 0, true);
  assert.equal((await queryOne('SELECT jurnal_balik_id FROM jurnal WHERE id = ?', [j.json.data.id])).jurnal_balik_id, null, 'belum jatuh tempo');
  await JB.prosesBalikOtomatis(hari(1));
  await JB.prosesBalikOtomatis(hari(1));
  assert.equal(Number((await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE sumber = 'BALIK_OTOMATIS' AND ref_id = ?", [j.json.data.id])).n), 1);
});

test('jurnal berulang: persetujuan, kejar jadwal, tidak ganda, balik otomatis', opts, async () => {
  await ready();
  const d = new Date();
  const mulai = formatDate(new Date(d.getFullYear(), d.getMonth() - 3, 1));
  const body = { nama: `Sewa gedung ${T}`, keterangan: 'Akrual sewa {bulan}', frekuensi: 'BULANAN', hari_ke: 0, mulai, balik_otomatis: true, baris: baris(5_000_000), ajukan: true };
  const r = await call('keu', 'POST', '/akuntansi/jurnal-berulang', body);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = r.json.data.id;
  ids.templat.push(id);
  assert.equal(r.json.data.status, 'DIAJUKAN');
  assert.equal((await call('keu', 'POST', `/akuntansi/jurnal-berulang/${id}/setujui`, {})).status, 403, 'pembuat tidak boleh menyetujui');
  const st = await call('admin', 'POST', `/akuntansi/jurnal-berulang/${id}/setujui`, {});
  assert.equal(st.status, 200, JSON.stringify(st.json));
  assert.equal(st.json.data.status, 'AKTIF');
  // 3 akhir bulan lalu sudah lewat (bulan berjalan belum, kecuali hari ini akhir bulan).
  const akhirIni = formatDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
  const harap = akhirIni === formatDate() ? 4 : 3;
  assert.equal(st.json.data.hasil_jalan.dibuat.length, harap, JSON.stringify(st.json.data.hasil_jalan));
  const jl = await query('SELECT r.tanggal, j.id, j.status, j.keterangan, j.balik_tanggal, j.disetujui_oleh FROM jurnal_berulang_jalan r JOIN jurnal j ON j.id = r.jurnal_id WHERE r.berulang_id = ? ORDER BY r.tanggal', [id]);
  assert.equal(jl.length, harap);
  for (const x of jl) {
    assert.equal(x.status, 'POSTED');
    assert.match(x.keterangan, /^Akrual sewa \w+ \d{4}$/);
    assert.equal(JB.tglStr(x.balik_tanggal), JB.awalBulanBerikut(JB.tglStr(x.tanggal)));
  }
  // Pekerja: tidak ada jurnal berulang baru; balik otomatis untuk yang jatuh tempo.
  const pk = await JB.pekerjaJurnalOtomatis();
  assert.equal(pk.berulang.filter((b) => b.id === id).reduce((s, b) => s + b.dibuat.length, 0), 0);
  await JB.pekerjaJurnalOtomatis();
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS n FROM jurnal_berulang_jalan WHERE berulang_id = ?', [id])).n), harap);
  const sudahBalik = await query("SELECT COUNT(*) AS n FROM jurnal WHERE sumber = 'BALIK_OTOMATIS' AND ref_id IN (?)", [jl.map((x) => x.id)]);
  assert.equal(Number(sudahBalik[0].n), jl.filter((x) => JB.tglStr(x.balik_tanggal) <= formatDate()).length);

  // AKTIF tidak bisa diubah; nonaktif → ubah → DRAFT (wajib disetujui ulang).
  assert.equal((await call('keu', 'PATCH', `/akuntansi/jurnal-berulang/${id}`, body)).status, 409);
  assert.equal((await call('keu', 'POST', `/akuntansi/jurnal-berulang/${id}/nonaktif`, {})).status, 200);
  const ub = await call('keu', 'PATCH', `/akuntansi/jurnal-berulang/${id}`, { ...body, ajukan: false });
  assert.equal(ub.status, 200, JSON.stringify(ub.json));
  assert.equal(ub.json.data.status, 'DRAFT');
  assert.equal((await call('keu', 'DELETE', `/akuntansi/jurnal-berulang/${id}`)).status, 409, 'sudah pernah jalan → tidak boleh dihapus');
});

test('jurnal berulang: periode tutup → galat dicatat, jadwal tidak dilewati', opts, async () => {
  await ready();
  const thn = 2001 + (Number(T) % 20);
  await query("INSERT INTO periode_akuntansi (tahun, bulan, status) VALUES (?, 1, 'TUTUP') ON DUPLICATE KEY UPDATE status = 'TUTUP'", [thn]);
  const r = await call('keu', 'POST', '/akuntansi/jurnal-berulang', { nama: `Lama ${T}`, keterangan: 'Uji {periode}', frekuensi: 'BULANAN', hari_ke: 10, mulai: `${thn}-01-01`, berakhir: `${thn}-03-31`, baris: baris(100), ajukan: true });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.templat.push(r.json.data.id);
  const st = await call('admin', 'POST', `/akuntansi/jurnal-berulang/${r.json.data.id}/setujui`, {});
  assert.equal(st.status, 200);
  assert.match(st.json.data.galat_terakhir ?? '', /ditutup/);
  assert.equal(JB.tglStr(st.json.data.berikut), `${thn}-01-10`);
  assert.equal(st.json.data.jalan.length, 0);
  // Periode dibuka → jalan semua (Jan–Mar) lalu SELESAI.
  await query('UPDATE periode_akuntansi SET status = ? WHERE tahun = ? AND bulan = 1', ['BUKA', thn]);
  const jl = await call('admin', 'POST', `/akuntansi/jurnal-berulang/${r.json.data.id}/jalankan`, {});
  assert.equal(jl.status, 200, JSON.stringify(jl.json));
  assert.equal(jl.json.data.hasil_jalan.dibuat.length, 3);
  assert.equal(jl.json.data.status, 'SELESAI');
});

after(async () => {
  if (dbOk && siap && ids.templat.length) await query("UPDATE jurnal_berulang SET status = 'NONAKTIF' WHERE id IN (?) AND status = 'AKTIF'", [ids.templat]);
  server?.close();
  await pool.end();
});
