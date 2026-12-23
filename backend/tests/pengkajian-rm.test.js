/**
 * Uji modul PENGKAJIAN REKAM MEDIS (MRMIK 12).
 *   - Fungsi murni: PRNG ber-seed, sampling acak & berstrata proporsional (dapat diulang),
 *     saran Slovin, skor kelengkapan & mutu isi, butir tidak berlaku diabaikan.
 *   - E2E dalam proses (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI:
 *     validasi, penolakan izin, buat putaran + sampel, isi instrumen (log akses RM),
 *     nama pasien di daftar disamarkan, tutup putaran, laporan per unit/butir, tren.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/pengkajian-rm.test.js
 * Bagian E2E dilewati bila DB tidak terjangkau, memakai port 3306 (DB kerja), atau migrasi 662 belum dijalankan.
 * Data uji berawalan "TPRM" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const ins = await import('../src/modules/pengkajian-rm/instrumen.js');
const { inisial } = await import('../src/modules/pengkajian-rm/pengkajian.service.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'rm_pengkajian_sampel'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 662 tidak tersedia' };

// ---------------------------------------------------------------------------
// Fungsi murni
// ---------------------------------------------------------------------------
const pop = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, strata: i < 40 ? 'POLI A' : i < 55 ? 'POLI B' : 'POLI C' }));

test('Sampling acak: seed sama → sampel sama; seed beda → berbeda; tidak melebihi populasi', () => {
  const a = ins.ambilSampel(pop, 12, 'ACAK', 123);
  assert.deepEqual(a, ins.ambilSampel(pop, 12, 'ACAK', 123));
  assert.notDeepEqual(a.map((x) => x.id), ins.ambilSampel(pop, 12, 'ACAK', 124).map((x) => x.id));
  assert.equal(new Set(a.map((x) => x.id)).size, 12);
  assert.equal(ins.ambilSampel(pop.slice(0, 5), 50, 'ACAK', 1).length, 5);
  assert.deepEqual(ins.ambilSampel([], 5, 'ACAK', 1), []);
});

test('Sampling berstrata: alokasi proporsional, setiap strata terwakili, total tepat', () => {
  const s = ins.ambilSampel(pop, 12, 'STRATA_UNIT', 9);
  assert.equal(s.length, 12);
  const per = (k) => s.filter((x) => x.strata === k).length;
  assert.equal(per('POLI A'), 8);
  assert.equal(per('POLI B'), 3);
  assert.equal(per('POLI C'), 1, 'strata kecil tetap terwakili minimal 1');
  // Sampel lebih kecil dari jumlah strata → total tetap sesuai target.
  assert.equal(ins.ambilSampel(pop, 2, 'STRATA_UNIT', 9).length, 2);
});

test('Saran Slovin & skor instrumen', () => {
  assert.equal(ins.saranSlovin(0), 0);
  assert.equal(ins.saranSlovin(1000, 0.1), 91);
  assert.equal(ins.saranSlovin(20, 0.1), 17);
  const I = ins.instrumenSaatIni();
  // TRIASE hanya berlaku IGD → diabaikan pada RJ.
  const s = ins.hitungSkor(I, 'RJ', { IDENTITAS: 'YA', CPPT: 'YA', DIAGNOSIS: 'TIDAK', TRIASE: 'TIDAK', PROSEDUR: 'NA' }, { KETERBACAAN: 4, KONSISTENSI: 3, AKURASI_KODING: null });
  assert.equal(s.skor_kuantitatif, 66.67);
  assert.equal(s.skor_kualitatif, 87.5);
  assert.equal(s.lengkap, 0);
  assert.equal(ins.hitungSkor(I, 'RI', { IDENTITAS: 'YA', RESUME: 'YA' }, {}).lengkap, 1);
  assert.equal(ins.hitungSkor(I, 'RI', {}, {}).skor_kuantitatif, null);
  assert.equal(inisial('SITI  NUR HALIZAH'), 'S. N. H.');
});

// ---------------------------------------------------------------------------
// E2E
// ---------------------------------------------------------------------------
let server;
let base;
const cookies = {};
const T = `TPRM${Date.now().toString().slice(-6)}`;
const ids = { pasien: [], kunjungan: [], pengkajian: [], pengguna: [], peran: [] };

after(async () => {
  if (dbOk) {
    try {
      if (ids.pengkajian.length) await query('DELETE FROM rm_pengkajian WHERE id IN (?)', [ids.pengkajian]);
      if (ids.kunjungan.length) await query('DELETE FROM rm_pengkajian_sampel WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      if (ids.kunjungan.length) await query('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
      if (ids.pasien.length) {
        await query('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ids.pasien]).catch(() => {});
        await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
      }
      if (ids.pengguna.length) await query('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
      if (ids.peran.length) await query('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    } catch (err) {
      console.error('[bersih pengkajian-rm]', err.message);
    }
  }
  server?.close();
  await pool.end();
});

const tokenUntuk = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi ?? 0, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;

async function akun(label, izin) {
  const peran = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`${T}${label}`, `Uji ${label}`, JSON.stringify(izin)]);
  ids.peran.push(peran.insertId);
  const u = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`${T}${label}`.toLowerCase(), `Uji ${label}`, peran.insertId]);
  ids.pengguna.push(u.insertId);
  cookies[label] = tokenUntuk({ id: u.insertId, token_versi: 0 });
  return u.insertId;
}

async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  await akun('kelola', ['dashboard.lihat', 'pengkajian_rm.lihat', 'pengkajian_rm.kaji', 'pengkajian_rm.kelola']);
  await akun('lihat', ['dashboard.lihat', 'pengkajian_rm.lihat']);
  await akun('lain', ['dashboard.lihat']);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

const api = (siapa, method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

/** Kerangka sampel uji: 6 kunjungan SELESAI tanggal 1999 (tidak bentrok dengan data lain). */
async function siapkanData() {
  const units = await query("SELECT id FROM unit WHERE aktif = 1 AND deleted_at IS NULL AND jenis IN ('POLI','IGD','RAWAT_INAP') ORDER BY id LIMIT 2");
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  for (let i = 0; i < 6; i++) {
    const p = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nik) VALUES (?, ?, 'L', '1970-01-01', NULL)", [`${T}${i}`.slice(-12), `${T} PASIEN NOMOR ${i}`]);
    ids.pasien.push(p.insertId);
    const k = await query(
      "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar, waktu_selesai) VALUES (?, ?, 'RJ', ?, ?, 'SELESAI', ?, ?)",
      [`${T}-${i}`, p.insertId, units[i % units.length].id, pj.id, `1999-03-0${i + 1} 09:00:00`, `1999-03-0${i + 1} 11:00:00`],
    );
    ids.kunjungan.push(k.insertId);
  }
}

test('E2E: validasi, izin, sampel ber-seed, isi instrumen + log akses, tutup, laporan & tren', opts, async () => {
  await siapkan();
  await siapkanData();
  const kerangka = { periode_dari: '1999-03-01', periode_sampai: '1999-03-31', jenis_kunjungan: ['RJ'] };

  // Izin: tanpa izin modul → 403; izin lihat saja tidak boleh membuat/mengkaji.
  assert.equal((await api('lain', 'GET', '/pengkajian-rm')).status, 403);
  assert.equal((await api('lihat', 'POST', '/pengkajian-rm', { judul: 'X', ...kerangka, besar_sampel: 2 })).status, 403);

  // Validasi.
  let r = await api('kelola', 'POST', '/pengkajian-rm', { judul: '', ...kerangka, besar_sampel: 0 });
  assert.equal(r.status, 422, JSON.stringify(r.json));
  assert.ok(r.json.error.details.judul && r.json.error.details.besar_sampel);
  r = await api('kelola', 'POST', '/pengkajian-rm', { judul: 'X', ...kerangka, jenis_kunjungan: [], besar_sampel: 2 });
  assert.equal(r.status, 422);
  r = await api('kelola', 'POST', '/pengkajian-rm', { judul: 'X', ...kerangka, periode_sampai: '1999-02-01', besar_sampel: 2 });
  assert.equal(r.status, 400);
  r = await api('kelola', 'POST', '/pengkajian-rm', { judul: 'X', ...kerangka, besar_sampel: 2, kolom_asing: 1 });
  assert.equal(r.status, 422, 'skema strict menolak field asing');

  r = await api('kelola', 'GET', `/pengkajian-rm/populasi?periode_dari=1999-03-01&periode_sampai=1999-03-31&jenis_kunjungan=RJ`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.populasi, 6);
  assert.equal((await api('lihat', 'GET', `/pengkajian-rm/populasi?periode_dari=1999-03-01&periode_sampai=1999-03-31&jenis_kunjungan=RJ`)).status, 403);

  // Buat putaran: 4 dari 6, seed tetap → sampel dapat diulang.
  r = await api('kelola', 'POST', '/pengkajian-rm', { judul: `${T} Pengkajian`, ...kerangka, metode: 'STRATA_UNIT', besar_sampel: 4, seed: 777 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const id = r.json.data.id;
  ids.pengkajian.push(id);
  assert.equal(r.json.data.populasi, 6);
  assert.equal(r.json.data.sampel, 4);
  const urut1 = (await query('SELECT kunjungan_id FROM rm_pengkajian_sampel WHERE pengkajian_id = ? ORDER BY urutan', [id])).map((x) => x.kunjungan_id);
  r = await api('kelola', 'POST', `/pengkajian-rm/${id}/ambil-ulang`, { seed: 777 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const urut2 = (await query('SELECT kunjungan_id FROM rm_pengkajian_sampel WHERE pengkajian_id = ? ORDER BY urutan', [id])).map((x) => x.kunjungan_id);
  assert.deepEqual(urut2, urut1, 'seed sama → sampel sama');

  // Detail putaran: nama pasien hanya inisial.
  r = await api('lihat', 'GET', `/pengkajian-rm/${id}`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.sampel.length, 4);
  assert.ok(r.json.data.sampel.every((s) => !s.pasien_nama.includes('PASIEN')), 'nama disamarkan di daftar');
  const sid = r.json.data.sampel[0].id;
  const kid = r.json.data.sampel[0].kunjungan_id;

  // Membuka RM sampel wajib izin kaji; dicatat di log akses RM.
  assert.equal((await api('lihat', 'GET', `/pengkajian-rm/sampel/${sid}`)).status, 403);
  r = await api('kelola', 'GET', `/pengkajian-rm/sampel/${sid}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.match(r.json.data.pasien_nama, /PASIEN/);
  assert.equal(r.json.data.saran.IDENTITAS, 'TIDAK', 'NIK kosong → identitas belum lengkap');
  assert.equal(r.json.data.saran.TRIASE, 'NA');
  assert.ok(await queryOne("SELECT 1 AS ada FROM akses_rm_log WHERE kunjungan_id = ? AND sumber = 'Pengkajian RM'", [kid]));

  // Isi instrumen: butir tak dikenal ditolak; selesai wajib semua butir berlaku.
  r = await api('kelola', 'PUT', `/pengkajian-rm/sampel/${sid}`, { kuantitatif: { BUKAN_BUTIR: 'YA' } });
  assert.equal(r.status, 400);
  r = await api('kelola', 'PUT', `/pengkajian-rm/sampel/${sid}`, { kualitatif: { KETERBACAAN: 9 } });
  assert.equal(r.status, 422);
  r = await api('kelola', 'PUT', `/pengkajian-rm/sampel/${sid}`, { kuantitatif: { IDENTITAS: 'YA' }, selesai: true });
  assert.equal(r.status, 400, 'butir belum dinilai');

  // Pengambilan ulang ditolak setelah ada isian.
  await api('kelola', 'PUT', `/pengkajian-rm/sampel/${sid}`, { kuantitatif: { IDENTITAS: 'YA' } });
  assert.equal((await api('kelola', 'POST', `/pengkajian-rm/${id}/ambil-ulang`, {})).status, 409);

  const semua = Object.fromEntries(ins.KUANTITATIF.map((b) => [b.kode, 'YA']));
  const sampel = (await api('kelola', 'GET', `/pengkajian-rm/${id}`)).json.data.sampel;
  for (const [i, s] of sampel.entries()) {
    const kuantitatif = i === 0 ? { ...semua, CONSENT: 'TIDAK' } : semua;
    r = await api('kelola', 'PUT', `/pengkajian-rm/sampel/${s.id}`, { kuantitatif, kualitatif: { KETERBACAAN: 4, KONSISTENSI: 3 }, catatan: 'uji', selesai: true });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.data.skor_kualitatif, 87.5);
  }
  assert.equal(r.json.data.skor_kuantitatif, 100);

  // Tutup: kesimpulan wajib; lalu hasil terkunci.
  assert.equal((await api('kelola', 'POST', `/pengkajian-rm/${id}/selesai`, {})).status, 422);
  r = await api('kelola', 'POST', `/pengkajian-rm/${id}/selesai`, { kesimpulan: 'Persetujuan umum perlu ditingkatkan.' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await api('kelola', 'PUT', `/pengkajian-rm/sampel/${sid}`, { kuantitatif: semua })).status, 409);
  assert.equal((await api('kelola', 'DELETE', `/pengkajian-rm/${id}`)).status, 409);

  // Laporan & tren.
  r = await api('lihat', 'GET', `/pengkajian-rm/${id}/laporan`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const L = r.json.data;
  assert.equal(L.ringkasan.jumlah_dikaji, 4);
  assert.equal(L.ringkasan.persen_lengkap, 75);
  const consent = L.per_butir_kuantitatif.find((b) => b.kode === 'CONSENT');
  assert.equal(consent.ya, 3);
  assert.equal(consent.tidak, 1);
  assert.equal(consent.persen_ya, 75);
  assert.equal(L.per_butir_kuantitatif.find((b) => b.kode === 'TRIASE').na, 4, 'triase tidak berlaku untuk RJ');
  assert.ok(L.per_unit.length >= 1);
  r = await api('lihat', 'GET', '/pengkajian-rm/tren');
  assert.ok(r.json.data.some((x) => x.id === id && x.persen_lengkap === 75));
});
