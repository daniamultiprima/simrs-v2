/**
 * Uji GABUNG DATA PASIEN GANDA (modules/pasien-gabung) — E2E dalam proses terhadap DB UJI.
 *
 *   DB_PORT=3307 DB_NAME=fitur_baru node --test tests/gabung-pasien.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji bernama "UJIGBG ..." (soft-delete di akhir).
 *
 * Invarian utama: setelah digabung TIDAK ADA referensi tersisa ke pasien duplikat
 * (dihitung dari information_schema, sama dengan yang dipakai service), baris bentrok UNIQUE
 * ditangani, log append-only, detail RM lama diarahkan ke RM baru.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');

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
const T = Date.now().toString().slice(-6);
const ids = { pasien: [], unit: null, dokter: null, penjamin: null, kontrak: null };
let siap = null;
let urut = 0;

async function pasienBaru(nama, extra = {}) {
  urut += 1;
  const cols = { no_rm: `G${T}${urut}`, nama, jenis_kelamin: 'P', tanggal_lahir: '1975-03-14', ...extra };
  const k = Object.keys(cols);
  const id = (await query(`INSERT INTO pasien (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`, k.map((c) => cols[c]))).insertId;
  ids.pasien.push(id);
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
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'Poli Uji Gabung', 'POLI', 'G')", [`UJIGBG${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'UJI GABUNG DOKTER', 'DOKTER')", [`UJIGBG${T}`])).insertId;
  const pjAsuransi = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'ASURANSI' AND deleted_at IS NULL LIMIT 1"))?.id ?? ids.penjamin;
  ids.kontrak = (await query(
    "INSERT INTO kontrak_penjamin (penjamin_id, no_kontrak, nama, berlaku_mulai, berlaku_sampai) VALUES (?, ?, 'Kontrak Uji Gabung', '2026-01-01', '2026-12-31')",
    [pjAsuransi, `UJIGBG-${T}`],
  )).insertId;
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

/** Kunjungan langsung di DB (status bisa diatur). */
async function kunjungan(pasienId, status = 'SELESAI') {
  urut += 1;
  return (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status) VALUES (?, ?, 'RJ', ?, ?, ?, ?)",
    [`UJIGBG-${T}-${urut}`, pasienId, ids.unit, ids.dokter, ids.penjamin, status],
  )).insertId;
}

after(async () => {
  if (dbOk && ids.pasien.length) {
    await query("UPDATE pasien SET deleted_at = COALESCE(deleted_at, NOW()), nik = NULL WHERE id IN (?)", [ids.pasien]).catch(() => {});
    if (ids.unit) await query('UPDATE unit SET aktif = 0 WHERE id = ?', [ids.unit]).catch(() => {});
    if (ids.dokter) await query('UPDATE nakes SET aktif = 0 WHERE id = ?', [ids.dokter]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

// ---------------------------------------------------------------------------------
test('Skor kemiripan: nama mirip + tgl lahir sama → kandidat; nama beda → bukan', opts, async () => {
  const { skorPasangan, kemiripanNama, normalNama } = await import('../src/modules/pasien-gabung/gabung.similar.js');
  assert.equal(normalNama('Ny. Siti  Aminah, S.Pd'), 'SITI AMINAH');
  assert.ok(kemiripanNama('SITI AMINAH', 'AMINAH SITI') > 0.95);
  assert.ok(kemiripanNama('MUHAMAD RIZKI', 'MUHAMMAD RISKI') > 0.9);
  const a = { nama: 'SITI AMINAH', tanggal_lahir: '1975-03-14', jenis_kelamin: 'P' };
  assert.ok(skorPasangan(a, { nama: 'SITI AMINAH', tanggal_lahir: '1975-03-14', jenis_kelamin: 'P' }).skor >= 90);
  assert.ok(skorPasangan(a, { nama: 'BUDI SANTOSO', tanggal_lahir: '1975-03-14', jenis_kelamin: 'L' }).skor < 60);
  assert.equal(skorPasangan({ ...a, no_bpjs: '0001234567890' }, { nama: 'X', no_bpjs: '0001234567890' }).skor, 95);
});

test('Kandidat ditemukan; banding menampilkan referensi & peringatan', opts, async () => {
  await ready();
  const a = await pasienBaru(`UJIGBG SITI AMINAH ${T}`, { no_hp: '+6281200000001' });
  const b = await pasienBaru(`UJIGBG SITI AMINA ${T}`, { no_hp: '+6281200000001', alergi: 'Penisilin' });
  const r = await call('GET', `/pasien-gabung/kandidat?pasien_id=${a}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const pair = r.json.data.find((x) => [x.a.id, x.b.id].includes(b));
  assert.ok(pair, 'pasangan kandidat muncul');
  assert.ok(pair.skor >= 60);
  const bd = await call('GET', `/pasien-gabung/banding?a=${a}&b=${b}`);
  assert.equal(bd.status, 200, JSON.stringify(bd.json));
  assert.equal(bd.json.data.pilihan_bawaan_a_tetap.alergi, 'GABUNG', 'alergi kosong di pasien tetap → ambil dari duplikat');
  // Tandai bukan ganda → tidak muncul lagi.
  const bg = await call('POST', '/pasien-gabung/bukan-ganda', { a, b, alasan: 'Uji: kembar' });
  assert.equal(bg.status, 200);
  const r2 = await call('GET', `/pasien-gabung/kandidat?pasien_id=${a}`);
  assert.ok(!r2.json.data.find((x) => [x.a.id, x.b.id].includes(b)), 'pasangan yang ditandai bukan ganda disembunyikan');
});

test('Gabung memindahkan SEMUA referensi (tanpa yatim), menangani bentrok UNIQUE, log & redirect', opts, async () => {
  await ready();
  const nikDup = `3171${T}000001`.slice(0, 16).padEnd(16, '1');
  const tetap = await pasienBaru(`UJIGBG ANDI WIJAYA ${T}`, { tanggal_lahir: '1980-01-02', jenis_kelamin: 'L', ihs_number: 'P0000001' });
  const dup = await pasienBaru(`UJIGBG ANDI WIJAYA ${T}`, { no_rm: `9${T}${urut + 1}`, tanggal_lahir: '1980-01-02', jenis_kelamin: 'L', nik: nikDup, no_hp: '+6281299999999', alergi: 'Sulfa' });

  // Referensi di berbagai tabel.
  const k1 = await kunjungan(dup, 'SELESAI');
  await kunjungan(tetap, 'SELESAI');
  await query("INSERT INTO pasien_kontak (pasien_id, nama, hubungan) VALUES (?, 'ISTRI UJI', 'ISTRI')", [dup]);
  await query('INSERT INTO pasien_notifikasi (pasien_id, izin_wa) VALUES (?, 1), (?, 0)', [tetap, dup]); // PK bentrok
  await query('INSERT INTO rm_berkas (pasien_id) VALUES (?), (?)', [tetap, dup]); // (pasien_id, volume) bentrok → nomori ulang
  await query('INSERT INTO kontrak_peserta (kontrak_id, pasien_id) VALUES (?, ?), (?, ?)', [ids.kontrak, tetap, ids.kontrak, dup]); // UNIQUE bentrok
  await query("INSERT INTO lampiran (entitas, entitas_id, nama_asli, path, mime, ukuran) VALUES ('pasien', ?, 'ktp.jpg', 'uji/ktp.jpg', 'image/jpeg', 10)", [dup]);
  await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id) VALUES ('pasien_alergi', ?, 'AllergyIntolerance', ?)", [dup, `uji-${T}`]);
  await query(
    "INSERT INTO surat (no_surat, jenis, pasien_id, dokter_id, tanggal, data) VALUES (?, 'SAKIT', ?, ?, CURDATE(), JSON_OBJECT())",
    [`UJIGBG/${T}`, dup, ids.dokter],
  );
  await query(
    "INSERT INTO rujukan (no_rujukan, arah, pasien_id, faskes_nama, tanggal_rujukan) VALUES (?, 'KELUAR', ?, 'RS UJI', NOW())",
    [`UJIGBG${T}`, dup],
  );

  // Konfirmasi wajib: NIK hanya di duplikat (bukan bentrok) → tidak ada peringatan wajib selain tidak ada.
  const r = await call('POST', '/pasien-gabung', {
    pasien_tetap_id: tetap,
    pasien_gabung_id: dup,
    alasan: 'Uji: pasien terdaftar dua kali di loket',
    pilihan: { no_hp: 'GABUNG' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const log = r.json.data;

  // 1) Tidak ada referensi tersisa ke pasien duplikat.
  const { referensiPasien } = await import('../src/modules/pasien-gabung/gabung.service.js');
  for (const ref of await referensiPasien()) {
    const row = await queryOne(`SELECT COUNT(*) AS n FROM \`${ref.tabel}\` WHERE \`${ref.kolom}\` = ?${ref.where ? ` AND ${ref.where}` : ''}`, [dup]);
    assert.equal(Number(row.n), 0, `${ref.tabel}.${ref.kolom} masih menunjuk pasien duplikat`);
  }
  // 2) Tidak ada referensi yatim (menunjuk pasien yang tidak ada).
  for (const ref of await referensiPasien()) {
    if (ref.where) continue;
    const row = await queryOne(
      `SELECT COUNT(*) AS n FROM \`${ref.tabel}\` x LEFT JOIN pasien p ON p.id = x.\`${ref.kolom}\` WHERE x.\`${ref.kolom}\` IS NOT NULL AND p.id IS NULL`,
    );
    assert.equal(Number(row.n), 0, `${ref.tabel}.${ref.kolom} memiliki referensi yatim`);
  }
  // 3) Data berpindah ke pasien tetap.
  assert.equal((await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [k1])).pasien_id, tetap);
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS n FROM rm_berkas WHERE pasien_id = ?', [tetap])).n), 2, 'berkas duplikat dinomori ulang');
  const vol = await query('SELECT volume FROM rm_berkas WHERE pasien_id = ? ORDER BY volume', [tetap]);
  assert.deepEqual(vol.map((v) => v.volume), [1, 2]);
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS n FROM kontrak_peserta WHERE kontrak_id = ? AND pasien_id = ?', [ids.kontrak, tetap])).n), 1);
  assert.equal(Number((await queryOne('SELECT izin_wa FROM pasien_notifikasi WHERE pasien_id = ?', [tetap])).izin_wa), 1, 'preferensi pasien tetap dipertahankan');
  assert.equal(Number((await queryOne("SELECT COUNT(*) AS n FROM lampiran WHERE entitas = 'pasien' AND entitas_id = ?", [tetap])).n), 1);

  // 4) Nilai field: NIK & alergi diambil dari duplikat (tetap kosong), no_hp sesuai pilihan, IHS tetap.
  const p = await queryOne('SELECT * FROM pasien WHERE id = ?', [tetap]);
  assert.equal(p.nik, nikDup);
  assert.equal(p.alergi, 'Sulfa');
  assert.equal(p.no_hp, '+6281299999999');
  assert.equal(p.ihs_number, 'P0000001');
  const d = await queryOne('SELECT * FROM pasien WHERE id = ?', [dup]);
  assert.ok(d.deleted_at, 'duplikat di-soft-delete');
  assert.equal(d.digabung_ke_id, tetap);
  assert.equal(d.nik, null, 'NIK duplikat dikosongkan (UNIQUE)');

  // 5) Log append-only dengan snapshot.
  const l = await queryOne('SELECT * FROM pasien_gabung_log WHERE id = ?', [log.log_id]);
  assert.equal(l.snapshot_gabung.nik, nikDup);
  assert.ok(l.pemindahan.bentrok.length >= 3, 'baris bentrok tercatat di log');
  await assert.rejects(() => query('UPDATE pasien_gabung_log SET alasan = ? WHERE id = ?', ['ubah', log.log_id]), /append-only/);
  await assert.rejects(() => query('DELETE FROM pasien_gabung_log WHERE id = ?', [log.log_id]), /append-only/);

  // 6) Detail RM lama → 410 + tujuan; pencarian No. RM lama menemukan pasien tetap.
  const det = await call('GET', `/pasien/${dup}`);
  assert.equal(det.status, 410);
  assert.equal(det.json.error.code, 'PASIEN_DIGABUNG');
  assert.equal(det.json.error.details.digabung_ke_id, tetap);
  const cari = await call('GET', `/pasien?q=${d.no_rm}`);
  assert.equal(cari.status, 200);
  assert.ok(cari.json.data.some((x) => x.id === tetap), 'No. RM lama menemukan pasien tetap');

  // 7) Tidak bisa digabung dua kali.
  const lagi = await call('POST', '/pasien-gabung', { pasien_tetap_id: tetap, pasien_gabung_id: dup, alasan: 'Uji: gabung ulang harus ditolak' });
  assert.equal(lagi.status, 409);
  // 8) Riwayat tersedia.
  const rw = await call('GET', `/pasien-gabung/riwayat?pasien_id=${tetap}`);
  assert.equal(rw.status, 200);
  assert.ok(rw.json.data.some((x) => x.id === log.log_id));
});

test('Ditolak: kedua pasien punya kunjungan aktif; rahasia/IHS berbeda wajib konfirmasi', opts, async () => {
  await ready();
  const a = await pasienBaru(`UJIGBG BUDI ${T}`, { ihs_number: 'P1111' });
  const b = await pasienBaru(`UJIGBG BUDI ${T}`, { ihs_number: 'P2222', is_rahasia: 1 });
  const ka = await kunjungan(a, 'DILAYANI');
  const kb = await kunjungan(b, 'MENUNGGU');
  const body = { pasien_tetap_id: a, pasien_gabung_id: b, alasan: 'Uji: pasien ganda dengan kunjungan aktif' };
  const r1 = await call('POST', '/pasien-gabung', body);
  assert.equal(r1.status, 409);
  assert.equal(r1.json.error.code, 'GABUNG_DITOLAK');
  // Satu kunjungan diselesaikan → kini butuh konfirmasi RAHASIA & IHS_BERBEDA.
  await query("UPDATE kunjungan SET status = 'SELESAI' WHERE id = ?", [kb]);
  const r2 = await call('POST', '/pasien-gabung', body);
  assert.equal(r2.status, 409);
  assert.equal(r2.json.error.code, 'PERLU_KONFIRMASI');
  const kode = r2.json.error.details.peringatan.map((p) => p.kode).sort();
  assert.deepEqual(kode, ['IHS_BERBEDA', 'RAHASIA']);
  // Masih ada transaksi berjalan (ka aktif) — tetap boleh karena hanya satu sisi aktif.
  const r3 = await call('POST', '/pasien-gabung', { ...body, konfirmasi: ['RAHASIA', 'IHS_BERBEDA'] });
  assert.equal(r3.status, 201, JSON.stringify(r3.json));
  const p = await queryOne('SELECT is_rahasia, ihs_number FROM pasien WHERE id = ?', [a]);
  assert.equal(Number(p.is_rahasia), 1, 'data gabungan menjadi rahasia (paling ketat)');
  assert.equal(p.ihs_number, 'P1111', 'IHS pasien tetap dipertahankan');
  assert.equal((await queryOne('SELECT pasien_id FROM kunjungan WHERE id = ?', [kb])).pasien_id, a);
  void ka;
});

test('Tanpa izin pasien.gabung → 403', opts, async () => {
  await ready();
  const { env } = await import('../src/config/env.js');
  const u = await queryOne(
    "SELECT g.id, g.token_versi FROM pengguna g JOIN peran r ON r.id = g.peran_id WHERE r.kode = 'PENDAFTARAN' AND g.aktif = 1 LIMIT 1",
  );
  if (!u) return; // data demo tidak tersedia
  const ck = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  const r = await fetch(`${base}/pasien-gabung/kandidat`, { headers: { Cookie: ck, 'X-Requested-With': 'simrs' } });
  assert.equal(r.status, 403);
});
