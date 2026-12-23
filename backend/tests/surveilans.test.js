/**
 * Uji PELAPORAN SURVEILANS (SITB · SIHA · W1 · MPDN · SKDR W2 · ekspor SIPNAP/ASPAK).
 *
 *   Bagian murni  : pencocokan ICD, program per diagnosis, MPDN, minggu epidemiologi,
 *                   rekap W2, formulir & transisi status.
 *   Bagian E2E    : aplikasi dijalankan di dalam proses (createApp().listen(0)) terhadap
 *                   DATABASE UJI; aplikasi program DITIRU lewat globalThis.fetch (tanpa
 *                   jaringan keluar). Dilewati bila DB tidak terjangkau / port 3306.
 *     DB_PORT=3307 DB_NAME=simrs_uji_int node --test tests/surveilans.test.js
 * Data uji berawalan "UJISRV" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import {
  cocokPola,
  programDariDiagnosa,
  deteksiMpdn,
  mingguEpid,
  rentangMinggu,
  rekapSkdr,
  kurangWajib,
  bersihkanData,
  assertTransisi,
  jedaCobaUlang,
  payloadKasus,
  ambilPath,
} from '../src/modules/surveilans/surveilans.rules.js';
import { headerAuth, gabungUrl } from '../src/modules/surveilans/adapter.js';

process.env.NODE_ENV = 'test';
const SKDR = [
  { kode: 'A', nama: 'Diare Akut', icd_pola: 'A09,A08,A04,K52', segera: 0, aktif: 1 },
  { kode: 'L', nama: 'Suspek Difteri', icd_pola: 'A36', segera: 1, aktif: 1 },
  { kode: 'T', nama: 'Klaster', icd_pola: '-', segera: 1, aktif: 1 },
];

// ---- Murni ---------------------------------------------------------------------------
test('ICD: pencocokan awalan tanpa titik', () => {
  assert.equal(cocokPola('A15.0', 'A15,A16'), true);
  assert.equal(cocokPola('a16', ['A15', 'A16']), true);
  assert.equal(cocokPola('A150', 'A16'), false);
  assert.equal(cocokPola('G61.0', 'A80,G61.0'), true);
  assert.equal(cocokPola('G61.8', 'A80,G61.0'), false);
  assert.equal(cocokPola('A09', '-'), false);
  assert.equal(cocokPola('', 'A09'), false);
});

test('Program wajib lapor dari diagnosis', () => {
  assert.deepEqual(programDariDiagnosa('A15.0', SKDR), [{ program: 'SITB' }]);
  assert.deepEqual(programDariDiagnosa('B20.1', SKDR), [{ program: 'SIHA', sub: 'HIV' }]);
  assert.deepEqual(programDariDiagnosa('Z21', SKDR), [{ program: 'SIHA', sub: 'HIV' }]);
  assert.deepEqual(programDariDiagnosa('A51.0', SKDR), [{ program: 'SIHA', sub: 'IMS' }]);
  assert.deepEqual(programDariDiagnosa('A36.0', SKDR), [{ program: 'W1', skdr: { kode: 'L', nama: 'Suspek Difteri' } }]);
  assert.deepEqual(programDariDiagnosa('A09', SKDR), [], 'diare akut tidak segera → tidak W1 (cukup W2)');
  assert.deepEqual(programDariDiagnosa('J18.9', SKDR), []);
  // penyakit nonaktif tidak memicu W1
  assert.deepEqual(programDariDiagnosa('A36', [{ ...SKDR[1], aktif: 0 }]), []);
});

test('MPDN: kematian ibu & neonatal', () => {
  assert.equal(deteksiMpdn({ jenisKelamin: 'P', umurHari: 30 * 365, kodeDiagnosa: ['O72.0'] }), 'IBU');
  assert.equal(deteksiMpdn({ jenisKelamin: 'P', umurHari: 30 * 365, kodeDiagnosa: ['I21.9'] }), null);
  assert.equal(deteksiMpdn({ jenisKelamin: 'L', umurHari: 30 * 365, kodeDiagnosa: ['O72.0'] }), null);
  assert.equal(deteksiMpdn({ jenisKelamin: 'P', umurHari: 70 * 365, kodeDiagnosa: ['O72.0'] }), null, 'di luar usia subur');
  assert.equal(deteksiMpdn({ jenisKelamin: 'L', umurHari: 3, kodeDiagnosa: ['P22.0'] }), 'NEONATAL');
  assert.equal(deteksiMpdn({ jenisKelamin: 'L', umurHari: 29, kodeDiagnosa: ['P22.0'] }), null);
  assert.equal(deteksiMpdn({ jenisKelamin: 'P', umurHari: 0, kodeDiagnosa: [] }), 'NEONATAL');
});

test('Minggu epidemiologi: ISO (Senin) & Minggu', () => {
  // 1 Jan 2026 = Kamis → minggu 1 ISO dimulai Senin 29 Des 2025
  assert.deepEqual(mingguEpid('2026-01-01'), { tahun: 2026, minggu: 1, tanggal_awal: '2025-12-29', tanggal_akhir: '2026-01-04' });
  assert.deepEqual(mingguEpid('2025-12-29'), { tahun: 2026, minggu: 1, tanggal_awal: '2025-12-29', tanggal_akhir: '2026-01-04' });
  assert.equal(mingguEpid('2026-11-04').minggu, 45);
  // 3 Jan 2021 (Minggu) → ISO masih minggu 53 tahun 2020
  assert.deepEqual(mingguEpid('2021-01-03'), { tahun: 2020, minggu: 53, tanggal_awal: '2020-12-28', tanggal_akhir: '2021-01-03' });
  // awal Minggu: minggu 1 2026 = Minggu 4 Jan 2026 – Sabtu 10 Jan 2026 (memuat 4 Jan)
  assert.deepEqual(mingguEpid('2026-01-05', 'MINGGU'), { tahun: 2026, minggu: 1, tanggal_awal: '2026-01-04', tanggal_akhir: '2026-01-10' });
  assert.equal(mingguEpid('2026-01-03', 'MINGGU').tahun, 2025);
  assert.deepEqual(rentangMinggu(2026, 45), { tahun: 2026, minggu: 45, tanggal_awal: '2026-11-02', tanggal_akhir: '2026-11-08' });
  assert.equal(rentangMinggu(2026, 53).tanggal_akhir, '2027-01-03', '2026 diawali Kamis → 53 minggu ISO');
  assert.throws(() => rentangMinggu(2025, 53), /tidak ada/);
  assert.equal(rentangMinggu(2020, 53).tanggal_awal, '2020-12-28');
});

test('Rekap W2: satu kunjungan dihitung sekali per kode', () => {
  const data = rekapSkdr(
    [
      { kunjungan_id: 1, icd10_kode: 'A09' },
      { kunjungan_id: 1, icd10_kode: 'K52.9' }, // kunjungan sama → tetap 1 kasus diare
      { kunjungan_id: 2, icd10_kode: 'A09' },
      { kunjungan_id: 3, icd10_kode: 'A36.0' },
      { kunjungan_id: 4, icd10_kode: 'I10' },
    ],
    SKDR,
  );
  assert.equal(data.A.kasus, 2);
  assert.deepEqual(data.A.rincian, { A09: 2 });
  assert.equal(data.L.kasus, 1);
  assert.equal(data.T.kasus, 0);
});

test('Formulir: kelengkapan, pembersihan, transisi, backoff, payload', () => {
  assert.ok(kurangWajib('SITB', {}).includes('Tipe diagnosis'));
  const lengkap = { tanggal_diagnosis: '2026-11-01', tipe_diagnosis: 'KLINIS', lokasi_anatomi: 'PARU', riwayat_pengobatan: 'BARU', status_hiv: 'NEGATIF', tindak_lanjut: 'DIRUJUK' };
  assert.deepEqual(kurangWajib('SITB', lengkap), ['Faskes tujuan rujukan']);
  assert.deepEqual(kurangWajib('SITB', { ...lengkap, faskes_rujukan: 'Puskesmas X' }), []);
  assert.deepEqual(bersihkanData('SITB', { tipe_diagnosis: 'NGAWUR', lokasi_anatomi: 'PARU', asing: 'x', cd4: 'abc' }), { lokasi_anatomi: 'PARU' });
  assert.deepEqual(bersihkanData('SIHA', { cd4: '350', hasil: 'REAKTIF' }), { cd4: 350, hasil: 'REAKTIF' });
  assert.doesNotThrow(() => assertTransisi('DRAFT', 'SIAP'));
  assert.doesNotThrow(() => assertTransisi('GAGAL', 'TERKIRIM'));
  assert.throws(() => assertTransisi('TERKIRIM', 'DRAFT'), /tidak bisa/);
  assert.throws(() => assertTransisi('DRAFT', 'TERKIRIM'), /tidak bisa/);
  assert.deepEqual([1, 2, 3, 10].map(jedaCobaUlang), [5, 10, 20, 720]);
  const p = payloadKasus({ id: 9, program: 'SITB', icd10_kode: 'A15.0', data: { a: 1 } }, { nik: '3201', no_rm: '01', nama: 'X', jenis_kelamin: 'L', tanggal_lahir: '1990-01-01' }, { kode_rs: '3201011' });
  assert.equal(p.program, 'SITB');
  assert.equal(p.pasien.nik, '3201');
  assert.equal(p.diagnosis.kode, 'A15.0');
  assert.equal(ambilPath({ data: { id: 'X1' } }, 'data.id'), 'X1');
  assert.equal(ambilPath({}, 'data.id'), null);
});

test('Adapter: path kirim dari konfigurasi tidak bisa mengubah host (anti SSRF)', () => {
  assert.equal(gabungUrl('https://sitb.kemkes.go.id', '/api/kirim'), 'https://sitb.kemkes.go.id/api/kirim');
  assert.equal(gabungUrl('https://sitb.kemkes.go.id/v1', 'kasus'), 'https://sitb.kemkes.go.id/v1/kasus');
  for (const jahat of ['https://evil.example/x', 'http:evil', '\\\\evil\\x', '/a b']) {
    assert.throws(() => gabungUrl('https://sitb.kemkes.go.id', jahat), /tidak valid|mengubah alamat/, jahat);
  }
  // "@evil" / "//evil" sebagai path tetap di host yang sama (bukan userinfo/host).
  assert.equal(new URL(gabungUrl('https://sitb.kemkes.go.id', '//evil.example/x')).host, 'sitb.kemkes.go.id');
  assert.equal(new URL(gabungUrl('https://sitb.kemkes.go.id', '@evil.example/x')).host, 'sitb.kemkes.go.id');
});

test('Adapter: header autentikasi bearer / basic / header', () => {
  const cfg = (auth) => ({ konfigurasi: { auth, username: 'rs01' }, rahasia: { token: 'tkn' } });
  assert.deepEqual(headerAuth(cfg('bearer')), { Authorization: 'Bearer tkn' });
  assert.deepEqual(headerAuth(cfg('basic')), { Authorization: `Basic ${Buffer.from('rs01:tkn').toString('base64')}` });
  assert.deepEqual(headerAuth(cfg('header')), { 'X-Username': 'rs01', 'X-Token': 'tkn' });
});

// ---- E2E -------------------------------------------------------------------------------
let dbOk = false;
let mods;
try {
  mods = { ...(await import('../src/db/pool.js')) };
  const { env } = await import('../src/config/env.js');
  if (Number(env.DB_PORT) !== 3306) {
    await mods.pingDatabase();
    await mods.query('SELECT 1 FROM surveilans_kasus LIMIT 1');
    dbOk = true;
  }
} catch {
  dbOk = false;
}
const e2e = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 270 tidak tersedia' };

const ids = {};
const kirimanProgram = [];
let server;
let base;
let cookie;
let modeTiruan = 'ok';
let jedaTiruan = 0;
const fetchAsli = globalThis.fetch;
const backupIntegrasi = {};
const icdBaru = [];
let setupP = null;
const ready = () => (setupP ??= setup());

async function setup() {
  const { query, queryOne } = mods;
  const { createApp } = await import('../src/app.js');
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const { env } = await import('../src/config/env.js');

  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://program.uji.local')) return fetchAsli(url, init);
    kirimanProgram.push({ url: u, headers: init.headers, body: JSON.parse(init.body) });
    if (jedaTiruan) await tunggu(jedaTiruan);
    if (modeTiruan === 'gagal') return new Response(JSON.stringify({ message: 'Server sibuk' }), { status: 503 });
    if (modeTiruan === 'tolak') return new Response(JSON.stringify({ message: 'NIK tidak valid' }), { status: 422 });
    return new Response(JSON.stringify({ data: { id: `EXT-${kirimanProgram.length}` }, message: 'OK' }), { status: 201, headers: { 'content-type': 'application/json' } });
  };
  for (const kode of ['SITB', 'SKDR', 'SIHA', 'MPDN']) {
    backupIntegrasi[kode] = await queryOne('SELECT * FROM integrasi WHERE kode = ?', [kode]);
    await query("DELETE FROM integrasi WHERE kode = ?", [kode]);
  }
  invalidateIntegrasi();

  for (const [kode, nama] of [['A15.0', 'TB paru uji'], ['A36.0', 'Difteri uji'], ['A09', 'Diare uji'], ['O72.0', 'HPP uji']]) {
    const r = await query('INSERT IGNORE INTO icd10 (kode, nama) VALUES (?, ?)', [kode, nama]);
    if (r.affectedRows) icdBaru.push(kode);
  }
  const t = Date.now().toString().slice(-7);
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Poli Uji Surveilans', 'POLI')", [`UJISRV${t}`])).insertId;
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nik, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'UJISRV PASIEN', 'L', '1980-02-02')", [`US${t}`, `3201${t}00000`.slice(0, 16)])).insertId;
  ids.ibu = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'UJISRV IBU', 'P', '1995-03-03')", [`UI${t}`])).insertId;
  ids.kunjungan = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', NOW())",
    [`UJISRV-${t}-1`, ids.pasien, ids.unit, ids.penjamin],
  )).insertId;

  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  ids.admin = admin.id;
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

async function aktifkan(kode, ekstra = {}) {
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  await mods.query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, 1, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = 1, konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [kode, JSON.stringify({ base_url: 'https://program.uji.local', path_kirim: `/${kode.toLowerCase()}/kirim`, auth: 'bearer', field_id: 'data.id', ...ekstra }), encryptSecret({ token: 'token-uji-palsu' })],
  );
  invalidateIntegrasi(kode);
}

const api = (method, path, body) =>
  fetchAsli(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));
async function kasusDari(program, kunjunganId) {
  for (let i = 0; i < 40; i++) {
    const row = await mods.queryOne('SELECT * FROM surveilans_kasus WHERE program = ? AND kunjungan_id = ?', [program, kunjunganId]);
    if (row) return row;
    await tunggu(50);
  }
  return null;
}

after(async () => {
  globalThis.fetch = fetchAsli;
  server?.close();
  if (dbOk && setupP) {
    const { query } = mods;
    const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
    await query('DELETE FROM surveilans_kasus WHERE pasien_id IN (?, ?)', [ids.pasien, ids.ibu]);
    await query('DELETE FROM diagnosa WHERE kunjungan_id IN (SELECT id FROM kunjungan WHERE pasien_id IN (?, ?))', [ids.pasien, ids.ibu]);
    await query('DELETE FROM akses_rm_log WHERE pasien_id IN (?, ?)', [ids.pasien, ids.ibu]).catch(() => {});
    await query('DELETE FROM kunjungan WHERE pasien_id IN (?, ?)', [ids.pasien, ids.ibu]);
    await query('DELETE FROM pasien WHERE id IN (?, ?)', [ids.pasien, ids.ibu]);
    await query('DELETE FROM unit WHERE id = ?', [ids.unit]);
    if (ids.skdrTahun) await query('DELETE FROM skdr_laporan WHERE tahun = ? AND minggu = ?', [ids.skdrTahun, ids.skdrMinggu]);
    for (const kode of icdBaru) await query('DELETE FROM icd10 WHERE kode = ?', [kode]).catch(() => {});
    for (const [kode, row] of Object.entries(backupIntegrasi)) {
      await query('DELETE FROM integrasi WHERE kode = ?', [kode]);
      if (row) await query('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [kode, row.aktif, row.mode, JSON.stringify(row.konfigurasi), row.rahasia]);
    }
    invalidateIntegrasi();
  }
  await mods?.pool?.end();
});

test('E2E: diagnosis TBC & difteri → draf SITB + W1 (≤ 24 jam), verifikasi, kirim, coba ulang', e2e, async () => {
  await ready();
  for (const kode of ['A15.0', 'A36.0']) {
    const r = await api('POST', `/rme/kunjungan/${ids.kunjungan}/diagnosa`, { icd10_kode: kode });
    assert.equal(r.status, 201, JSON.stringify(r.json));
  }
  const sitb = await kasusDari('SITB', ids.kunjungan);
  const w1 = await kasusDari('W1', ids.kunjungan);
  assert.ok(sitb, 'draf SITB dibuat dari event diagnosa.dibuat');
  assert.ok(w1, 'draf W1 dibuat');
  assert.equal(sitb.status, 'DRAFT');
  assert.ok(w1.batas_lapor_at, 'W1 punya tenggat 24 jam');

  // Diagnosis TBC kedua (kunjungan sama/lain dalam 12 bln) tidak membuat notifikasi ganda.
  const svc = await import('../src/modules/surveilans/surveilans.service.js');
  assert.deepEqual(await svc.prosesDiagnosa({ kunjunganId: ids.kunjungan, icd10Kode: 'A15.0' }), []);

  // Verifikasi ditolak bila formulir belum lengkap.
  let r = await api('POST', `/surveilans/kasus/${sitb.id}/verifikasi`);
  assert.equal(r.status, 400);
  assert.match(r.json.error.message, /Tipe diagnosis/);
  r = await api('PATCH', `/surveilans/kasus/${sitb.id}`, { data: { tipe_diagnosis: 'BAKTERIOLOGIS', lokasi_anatomi: 'PARU', riwayat_pengobatan: 'BARU', status_hiv: 'NEGATIF', tindak_lanjut: 'DIOBATI_RS', field_asing: 'dibuang' } });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.data.field_asing, undefined);
  r = await api('POST', `/surveilans/kasus/${sitb.id}/verifikasi`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'SIAP');

  // Integrasi belum aktif → 503 dengan arahan lapor manual.
  r = await api('POST', `/surveilans/kasus/${sitb.id}/kirim`);
  assert.equal(r.status, 503);

  // Aktif tapi server program gagal → GAGAL + jadwal coba ulang.
  await aktifkan('SITB');
  modeTiruan = 'gagal';
  r = await api('POST', `/surveilans/kasus/${sitb.id}/kirim`);
  assert.equal(r.json.data.status, 'GAGAL');
  assert.ok(r.json.data.coba_lagi_at);
  assert.equal(r.json.data.percobaan, 1);

  // Worker mengirim ulang setelah jatuh tempo → TERKIRIM + ID eksternal.
  modeTiruan = 'ok';
  await mods.query('UPDATE surveilans_kasus SET coba_lagi_at = NOW() - INTERVAL 1 MINUTE WHERE id = ?', [sitb.id]);
  await svc.runWorkerOnce();
  const akhir = await mods.queryOne('SELECT * FROM surveilans_kasus WHERE id = ?', [sitb.id]);
  assert.equal(akhir.status, 'TERKIRIM');
  assert.match(akhir.id_eksternal, /^EXT-/);
  const kiriman = kirimanProgram.at(-1);
  assert.equal(kiriman.url, 'https://program.uji.local/sitb/kirim');
  assert.equal(kiriman.headers.Authorization, 'Bearer token-uji-palsu');
  assert.equal(kiriman.body.program, 'SITB');
  assert.equal(kiriman.body.data.tipe_diagnosis, 'BAKTERIOLOGIS');
  // Log integrasi tidak menyimpan NIK/nama pasien.
  const log = await mods.queryOne("SELECT request FROM integrasi_log WHERE kode = 'SITB' ORDER BY id DESC LIMIT 1");
  assert.doesNotMatch(String(log.request), /UJISRV|3201/);

  // TERKIRIM tidak bisa diubah lagi.
  r = await api('POST', `/surveilans/kasus/${sitb.id}/abaikan`, { alasan: 'coba ubah' });
  assert.equal(r.status, 409);

  // W1: dilaporkan manual (SKDR belum aktif) wajib no. registrasi.
  r = await api('POST', `/surveilans/kasus/${w1.id}/manual`, {});
  assert.equal(r.status, 422);
  await api('PATCH', `/surveilans/kasus/${w1.id}`, { data: { tanggal_onset: '2026-11-01', gejala: 'Demam, nyeri telan, pseudomembran' } });
  r = await api('POST', `/surveilans/kasus/${w1.id}/manual`, { id_eksternal: 'W1-DINKES-001' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'DILAPORKAN_MANUAL');

  // Daftar & ringkasan
  r = await api('GET', '/surveilans/kasus?q=UJISRV');
  assert.equal(r.status, 200);
  assert.ok(r.json.data.rows.length >= 2);
});

test('E2E: kematian ibu → draf MPDN; SKDR W2 susun-koreksi-final-kirim; ekspor', e2e, async () => {
  await ready();
  const svc = await import('../src/modules/surveilans/surveilans.service.js');
  // MPDN
  const kid = (await mods.query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar, waktu_selesai, cara_pulang, keadaan_pulang) VALUES (?, ?, 'RI', ?, ?, 'SELESAI', NOW(), NOW(), 'MENINGGAL', 'MENINGGAL_KURANG_48')",
    [`UJISRV-${Date.now()}-M`, ids.ibu, ids.unit, ids.penjamin],
  )).insertId;
  await mods.query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe) VALUES (?, 'O72.0', 'PRIMER')", [kid]);
  const dibuat = await svc.prosesKunjunganSelesai(kid);
  assert.deepEqual(dibuat.map((d) => d.program), ['MPDN']);
  const mpdn = await mods.queryOne("SELECT * FROM surveilans_kasus WHERE program = 'MPDN' AND kunjungan_id = ?", [kid]);
  assert.equal(mpdn.data.kategori, 'IBU');
  assert.equal(mpdn.data.penyebab_langsung, 'O72.0');
  assert.ok(mpdn.batas_lapor_at);
  assert.deepEqual(await svc.prosesKunjunganSelesai(kid), [], 'idempoten');

  // SKDR: kunjungan minggu lalu dengan 2 diagnosis diare (1 kunjungan) + 1 difteri.
  const lalu = new Date(Date.now() - 7 * 86_400_000);
  const tgl = `${lalu.getFullYear()}-${String(lalu.getMonth() + 1).padStart(2, '0')}-${String(lalu.getDate()).padStart(2, '0')}`;
  const { tahun, minggu } = mingguEpid(tgl);
  ids.skdrTahun = tahun;
  ids.skdrMinggu = minggu;
  const sebelum = await svc.susunSkdr(tahun, minggu);
  const dasarA = sebelum.data.A?.kasus ?? 0;
  const k2 = (await mods.query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'SELESAI', ?)",
    [`UJISRV-${Date.now()}-S`, ids.pasien, ids.unit, ids.penjamin, `${tgl} 09:00:00`],
  )).insertId;
  await mods.query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe, kasus) VALUES (?, 'A09', 'PRIMER', 'BARU')", [k2]);

  let r = await api('POST', `/surveilans/skdr/${tahun}/${minggu}/susun`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.data.A.kasus, dasarA + 1);
  r = await api('POST', `/surveilans/skdr/${tahun}/${minggu}/koreksi`, { kasus: { T: 2 } });
  assert.equal(r.json.data.data.T.kasus, 2);
  r = await api('POST', `/surveilans/skdr/${tahun}/${minggu}/final`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'FINAL');
  r = await api('POST', `/surveilans/skdr/${tahun}/${minggu}/susun`);
  assert.equal(r.status, 409, 'laporan final tidak dihitung ulang');

  // Minggu berjalan tidak bisa difinalkan.
  const { formatDate } = await import('../src/utils/date.js');
  const kini = mingguEpid(formatDate());
  await svc.susunSkdr(kini.tahun, kini.minggu);
  r = await api('POST', `/surveilans/skdr/${kini.tahun}/${kini.minggu}/final`);
  assert.equal(r.status, 400);
  await mods.query('DELETE FROM skdr_laporan WHERE tahun = ? AND minggu = ?', [kini.tahun, kini.minggu]);

  await aktifkan('SKDR', { username: 'RS-SENTINEL-01' });
  r = await api('POST', `/surveilans/skdr/${tahun}/${minggu}/kirim`);
  assert.equal(r.json.data.status, 'TERKIRIM', JSON.stringify(r.json));
  const w2 = kirimanProgram.at(-1).body;
  assert.equal(w2.jenis, 'W2');
  assert.equal(w2.minggu, minggu);
  assert.equal(w2.faskes.kode_unit, 'RS-SENTINEL-01');
  assert.equal(w2.penyakit.find((p) => p.kode === 'T').kasus, 2);

  // Ekspor
  r = await api('GET', '/surveilans/ekspor/sipnap?bulan=2026-10');
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.json.data));
  r = await api('GET', '/surveilans/ekspor/sipnap?bulan=2026-13');
  assert.equal(r.status, 400);
  r = await api('GET', '/surveilans/ekspor/aspak');
  assert.equal(r.status, 200);
  r = await api('GET', '/surveilans/formulir');
  assert.ok(r.json.data.formulir.SITB.length > 5);
  assert.equal(r.json.data.integrasi_aktif.SITB, true);
});

test('E2E: kirim serentak (petugas + worker) → hanya SATU kiriman; 4xx tidak dicoba ulang; PROSES macet dipulihkan', e2e, async () => {
  await ready();
  const svc = await import('../src/modules/surveilans/surveilans.service.js');
  await aktifkan('MPDN');
  const k = await svc.buatManual(
    { program: 'MPDN', pasien_id: ids.ibu, data: { kategori: 'IBU', waktu_kematian: '2026-11-01 10:00', tempat_kematian: 'RS', penyebab_langsung: 'O72.0', kronologi: 'Perdarahan pascasalin' } },
    ids.admin,
  );
  await svc.verifikasi(k.id, ids.admin);
  const sebelum = kirimanProgram.length;
  jedaTiruan = 120;
  const hasil = await Promise.allSettled([svc.kirimKasus(k.id), svc.kirimKasus(k.id), svc.runWorkerOnce()]);
  jedaTiruan = 0;
  assert.equal(kirimanProgram.filter((x) => x.url.endsWith('/mpdn/kirim')).length >= 1, true);
  assert.equal(kirimanProgram.length - sebelum, 1, 'aplikasi program hanya menerima satu kiriman');
  assert.ok(hasil.some((h) => h.status === 'rejected' && h.reason.status === 409), 'pengirim kedua ditolak (409)');
  assert.equal((await svc.getKasus(k.id)).status, 'TERKIRIM');

  // Penolakan data (422) → GAGAL tanpa jadwal coba ulang otomatis.
  const k2 = await svc.buatManual(
    { program: 'MPDN', pasien_id: ids.ibu, data: { kategori: 'IBU', waktu_kematian: '2026-11-02 10:00', tempat_kematian: 'RS', penyebab_langsung: 'O72.0', kronologi: 'Uji tolak' } },
    ids.admin,
  );
  await svc.verifikasi(k2.id, ids.admin);
  modeTiruan = 'tolak';
  const g = await svc.kirimKasus(k2.id);
  modeTiruan = 'ok';
  assert.equal(g.status, 'GAGAL');
  assert.equal(g.coba_lagi_at, null, '4xx tidak dicoba ulang');
  assert.match(g.pesan, /422/);

  // Baris PROSES macet (proses mati) → worker memulihkan ke GAGAL tanpa coba ulang otomatis.
  await mods.query("UPDATE surveilans_kasus SET status = 'PROSES', updated_at = NOW() - INTERVAL 1 HOUR WHERE id = ?", [k2.id]);
  await svc.runWorkerOnce();
  const pulih = await svc.getKasus(k2.id);
  assert.equal(pulih.status, 'GAGAL');
  assert.equal(pulih.coba_lagi_at, null);
  assert.match(pulih.pesan, /terhenti/);
});
