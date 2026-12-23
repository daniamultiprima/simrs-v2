/**
 * Uji SATUSEHAT RME (paket G3, N3-17): riwayat lintas fasyankes (baca-saja, atas persetujuan pasien)
 * & KYC SATUSEHAT Mobile — terhadap server tiruan (scripts/mock-integrasi/g3-satusehat-rme-tiruan.js).
 *
 *  1. Fungsi murni: enkripsi/dekripsi pesan KYC (armor, RSA-OAEP + AES-GCM), normalisasi PEM satu baris,
 *     ringkasan resource FHIR per jenis, XHTML → teks polos (skrip dibuang).
 *  2. E2E: 503 saat nonaktif → persetujuan wajib (403) → catat persetujuan (422/201) → baca riwayat
 *     (hasil per resource, penanda "dikirim RS ini", resource gagal → SEBAGIAN) → di luar lingkup 403 →
 *     cabut → 403; log akses; KYC URL (JSON & TERENKRIPSI), NIK agen kosong 422, kode verifikasi; izin 403.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/satusehat-rme-g3.test.js
 * Konfigurasi integrasi SATUSEHAT di DB uji disimpan & DIPULIHKAN setelah tes.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const kc = await import('../src/modules/satusehat-rme/kyc.crypto.js');
const rw = await import('../src/modules/satusehat-rme/riwayat.service.js');
const { query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { encryptSecret } = await import('../src/core/vault.js');
const { invalidateIntegrasi } = await import('../src/core/integrasi.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM satusehat_riwayat_persetujuan LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 751 tidak tersedia' };

// =============================================================================
// FUNGSI MURNI
// =============================================================================
test('KYC crypto: enkripsi ↔ dekripsi, armor 76 kolom CRLF, PEM satu baris dinormalkan, pesan rusak ditolak', () => {
  const a = kc.buatPasanganKunci();
  const pesan = JSON.stringify({ agent_name: 'Uji', agent_nik: '3171000000000001' });
  const teks = kc.enkripsi(pesan, a.publicKey);
  assert.ok(teks.startsWith(`${kc.ARMOR_AWAL}\r\n`));
  assert.ok(teks.endsWith(kc.ARMOR_AKHIR));
  assert.ok(teks.split('\r\n').slice(1, -1).every((b) => b.length <= 76));
  assert.equal(kc.dekripsi(teks, a.privateKey), pesan);
  const b = kc.buatPasanganKunci();
  assert.throws(() => kc.dekripsi(teks, b.privateKey), 'kunci lain gagal');
  const rusak = teks.replace(/A/, 'B');
  assert.throws(() => kc.dekripsi(rusak, a.privateKey));
  assert.ok(kc.normalPem(a.publicKey.replace(/\n/g, '')), 'PEM tanpa baris baru diterima');
  assert.ok(kc.normalPem(a.publicKey.replace(/\n/g, '\\n')), 'PEM dengan \\n literal diterima');
  assert.equal(kc.normalPem('bukan kunci'), null);
  assert.equal(kc.lepasArmor('{"a":1}'), null);
});

test('Ringkasan resource riwayat & teks polos tanpa HTML/skrip', () => {
  const c = rw.ringkasResource({ resourceType: 'Condition', id: 'c1', code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10', code: 'E11.9', display: 'DM tipe 2' }] }, clinicalStatus: { coding: [{ code: 'active' }] }, recordedDate: '2026-01-02' });
  assert.equal(c.judul, 'DM tipe 2');
  assert.equal(c.kode.code, 'E11.9');
  assert.equal(c.status, 'active');
  const m = rw.ringkasResource({ resourceType: 'MedicationRequest', id: 'm1', contained: [{ resourceType: 'Medication', id: 'o', code: { coding: [{ code: '93001019', display: 'Metformin' }] } }], medicationReference: { reference: '#o' }, dosageInstruction: [{ text: '2x1' }] });
  assert.equal(m.judul, 'Metformin');
  assert.equal(m.rincian.aturan_pakai, '2x1');
  const k = rw.ringkasResource({ resourceType: 'Composition', id: 'k1', title: 'Resume', section: [{ title: 'A', text: { div: '<div><p>Isi &amp; catatan</p><script>alert(1)</script></div>' } }] });
  assert.equal(k.rincian.bagian[0].teks, 'Isi & catatan');
  assert.equal(rw.teksPolos('<b>x</b><br/>y'), 'x\ny');
  const e = rw.ringkasResource({ resourceType: 'Encounter', id: 'e1', class: { code: 'AMB', display: 'ambulatory' }, period: { start: '2026-01-01' }, serviceProvider: { reference: 'Organization/1' } });
  assert.equal(e.rincian.penyedia.reference, 'Organization/1');
});

// =============================================================================
// E2E
// =============================================================================
const RUN = `G3S${Date.now().toString(36).slice(-6).toUpperCase()}`;
const ids = { pasien: [], kunjungan: [], pengguna: [], peran: [], nakes: [] };
const cookies = {};
let server;
let base;
let tiruan;
let ssLama;
let ready;

async function pengguna(nama, izin, nakesNik) {
  const pr = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`${RUN}_${nama}`.slice(0, 40), `Uji ${RUN} ${nama}`, JSON.stringify(izin)]);
  ids.peran.push(pr.insertId);
  let nakesId = null;
  if (nakesNik) {
    const n = await query("INSERT INTO nakes (kode, nik, nama, profesi) VALUES (?, ?, ?, 'LAINNYA')", [`${RUN}${nama}`.slice(0, 20), nakesNik, `Petugas ${nama}`]);
    ids.nakes.push(n.insertId);
    nakesId = n.insertId;
  }
  const u = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, nakes_id) VALUES (?, ?, 'x', ?, ?)", [`${RUN}.${nama}`.toLowerCase(), `Uji ${nama}`, pr.insertId, nakesId]);
  ids.pengguna.push(u.insertId);
  const row = await queryOne('SELECT token_versi FROM pengguna WHERE id = ?', [u.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.insertId), ver: row.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
}

async function aturIntegrasi(kode, aktif, konfigurasi, rahasia) {
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [kode, aktif ? 1 : 0, JSON.stringify(konfigurasi), rahasia ? encryptSecret(rahasia) : null],
  );
  invalidateIntegrasi(kode);
}

async function setup() {
  const { satusehatRmeTiruan } = await import('../scripts/mock-integrasi/g3-satusehat-rme-tiruan.js');
  tiruan = await satusehatRmeTiruan();
  ssLama = await queryOne('SELECT * FROM integrasi WHERE kode = ?', ['SATUSEHAT']);
  await aturIntegrasi('SATUSEHAT', true, { auth_url: `${tiruan.base}/oauth2/v1`, base_url: `${tiruan.base}/fhir-r4/v1`, client_id: `cid-${RUN}`, organization_id: '10000004' }, { client_secret: 'rahasia' });
  await aturIntegrasi('SATUSEHAT_RME', false, {}, null);
  const { clearTokenCache } = await import('../src/modules/satusehat/satusehat.client.js');
  clearTokenCache();
  const IZIN = ['satusehat_rme.lihat', 'satusehat_rme.persetujuan', 'satusehat_rme.kyc', 'satusehat_rme.log', 'rme.lihat', 'pasien.lihat'];
  await pengguna('petugas', IZIN, `3171${String(Date.now()).slice(-12)}`);
  await pengguna('tanpanik', IZIN, null);
  await pengguna('biasa', ['rme.lihat', 'pasien.lihat'], null);
  const unit = await queryOne("SELECT id FROM unit WHERE aktif = 1 AND deleted_at IS NULL AND jenis = 'POLI' ORDER BY id LIMIT 1");
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  const p = await query("INSERT INTO pasien (no_rm, nik, ihs_number, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'P02478375538', ?, 'L', '1980-01-01')", [RUN.slice(-10), `3173${String(Date.now()).slice(-12)}`, `PASIEN ${RUN}`]);
  ids.pasien.push(p.insertId);
  const k = await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', NOW())", [`${RUN}-1`, p.insertId, unit.id, pj.id]);
  ids.kunjungan.push(k.insertId);
  // Penanda "dikirim RS ini": Condition cond-luar-2 tercatat sebagai kiriman RS.
  await query("INSERT INTO satusehat_resource (entitas, entitas_id, resource_type, resource_id, kunjungan_id) VALUES ('uji_g3', ?, 'Condition', 'cond-luar-2', ?)", [k.insertId, k.insertId]);
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1/satusehat-rme`;
}
const siap = () => (ready ??= setup());

after(async () => {
  server?.close();
  await tiruan?.tutup();
  if (!dbOk) return;
  const any = (a) => (a.length ? a : [0]);
  try {
    if (ssLama) {
      await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [ssLama.aktif, ssLama.mode, JSON.stringify(ssLama.konfigurasi), ssLama.rahasia, 'SATUSEHAT']);
    } else await query("DELETE FROM integrasi WHERE kode = 'SATUSEHAT'");
    await query("DELETE FROM integrasi WHERE kode = 'SATUSEHAT_RME'");
    await query("DELETE FROM satusehat_resource WHERE entitas = 'uji_g3'");
    await query('DELETE FROM satusehat_riwayat_akses WHERE pasien_id IN (?) OR pengguna_id IN (?)', [any(ids.pasien), any(ids.pengguna)]);
    await query('DELETE FROM satusehat_kyc_log WHERE pengguna_id IN (?)', [any(ids.pengguna)]);
    await query('DELETE FROM satusehat_riwayat_persetujuan WHERE pasien_id IN (?)', [any(ids.pasien)]);
    await query('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [any(ids.pasien)]).catch(() => {});
    await query('DELETE FROM kunjungan WHERE id IN (?)', [any(ids.kunjungan)]);
    await query('DELETE FROM pasien WHERE id IN (?)', [any(ids.pasien)]);
    await query('DELETE FROM integrasi_log WHERE kode IN (?) AND pengguna_id IN (?)', [['SATUSEHAT', 'SATUSEHAT_RME'], any(ids.pengguna)]);
    await query('DELETE FROM audit_log WHERE pengguna_id IN (?)', [any(ids.pengguna)]).catch(() => {});
    await query('DELETE FROM pengguna WHERE id IN (?)', [any(ids.pengguna)]);
    await query('DELETE FROM nakes WHERE id IN (?)', [any(ids.nakes)]);
    await query('DELETE FROM peran WHERE id IN (?)', [any(ids.peran)]);
  } finally {
    const { pool } = await import('../src/db/pool.js');
    await pool.end().catch(() => {});
  }
});

const call = (siapa, method, p, body) =>
  fetch(`${base}${p}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));

test('Riwayat: nonaktif 503 → persetujuan wajib 403 → catat persetujuan → baca hasil per resource & sumber → cabut', opts, async () => {
  await siap();
  const kid = ids.kunjungan[0];
  const pid = ids.pasien[0];
  assert.equal((await call('biasa', 'GET', `/kunjungan/${kid}/riwayat`)).status, 403, 'tanpa izin satusehat_rme.lihat');
  assert.equal((await call('petugas', 'GET', `/kunjungan/${kid}/riwayat`)).status, 503, 'integrasi nonaktif');
  await aturIntegrasi('SATUSEHAT_RME', true, { riwayat_aktif: true, dasar_akses: 'PKS uji G3', kyc_aktif: true, kyc_base_url: `${tiruan.base}/kyc/v1`, kyc_mode: 'JSON' }, null);
  const st0 = await call('petugas', 'GET', `/kunjungan/${kid}/riwayat/status`);
  assert.equal(st0.status, 200);
  assert.equal(st0.json.data.siap, false);
  assert.ok(st0.json.data.kendala.some((k) => k.includes('persetujuan')));
  const tolak = await call('petugas', 'GET', `/kunjungan/${kid}/riwayat`);
  assert.equal(tolak.status, 403);
  assert.equal(tolak.json.error.code, 'PERSETUJUAN_DIPERLUKAN');
  assert.equal((await call('petugas', 'POST', `/pasien/${pid}/persetujuan`, { cara: 'TERTULIS', keterangan: 'x' })).status, 422);
  assert.equal((await call('petugas', 'POST', `/pasien/${pid}/persetujuan`, { cara: 'TERTULIS', keterangan: 'Form uji 001', berlaku_sampai: '2020-01-01' })).status, 422);
  assert.equal((await call('biasa', 'POST', `/pasien/${pid}/persetujuan`, { cara: 'TERTULIS', keterangan: 'Form uji 001' })).status, 403);
  const ps = await call('petugas', 'POST', `/pasien/${pid}/persetujuan`, { cara: 'TERTULIS', keterangan: 'Form uji 001', ruang_lingkup: ['Condition', 'AllergyIntolerance', 'Immunization', 'Composition', 'MedicationRequest', 'Encounter'] });
  assert.equal(ps.status, 201, JSON.stringify(ps.json));
  assert.equal(ps.json.data.berlaku, true);
  tiruan.atur({ gagal: ['Immunization'] });
  const r = await call('petugas', 'GET', `/kunjungan/${kid}/riwayat`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const h = r.json.data.hasil;
  assert.equal(r.json.data.status, 'SEBAGIAN');
  assert.ok(h.Immunization.galat, 'resource gagal dilaporkan per resource');
  assert.equal(h.MedicationStatement, undefined, 'di luar ruang lingkup persetujuan tidak dibaca');
  assert.equal(h.Condition.entri.length, 2);
  assert.equal(h.Condition.entri.find((e) => e.id === 'cond-luar-2').sumber, 'RS_INI');
  assert.equal(h.Condition.entri.find((e) => e.id === 'cond-luar-1').sumber, 'FASYANKES_LAIN');
  assert.equal(h.MedicationRequest.entri[0].judul, 'Metformin 500 mg');
  assert.ok(!JSON.stringify(h.Composition).includes('<script'), 'narasi tanpa HTML');
  assert.ok(tiruan.log.some((l) => l.path === '/fhir-r4/v1/AllergyIntolerance' && l.query === '?patient=P02478375538'));
  assert.ok(tiruan.log.some((l) => l.path === '/fhir-r4/v1/Condition' && l.query === '?subject=P02478375538'));
  tiruan.atur({});
  assert.equal((await call('petugas', 'GET', `/kunjungan/${kid}/riwayat?resource=MedicationStatement`)).status, 403, 'di luar lingkup');
  assert.equal((await call('petugas', 'GET', `/kunjungan/${kid}/riwayat?resource=Observation`)).status, 400);
  const log = await queryOne('SELECT status, jumlah FROM satusehat_riwayat_akses WHERE pasien_id = ? AND status = ? ORDER BY id DESC LIMIT 1', [pid, 'SEBAGIAN']);
  assert.ok(log, 'akses tercatat');
  assert.equal(log.jumlah.Condition, 2);
  assert.ok(!JSON.stringify(log).includes('Metformin'), 'log tanpa isi klinis');
  const logApi = await call('petugas', 'GET', `/log/akses?pasien_id=${pid}`);
  assert.equal(logApi.status, 200);
  assert.ok(logApi.json.data.length >= 2);
  assert.equal((await call('biasa', 'GET', '/log/akses')).status, 403);
  // Cabut → kembali ditolak.
  const cabut = await call('petugas', 'POST', `/persetujuan/${ps.json.data.id}/cabut`, { alasan: 'Pasien menarik persetujuan' });
  assert.equal(cabut.status, 200);
  assert.equal((await call('petugas', 'POST', `/persetujuan/${ps.json.data.id}/cabut`, { alasan: 'Ulang' })).status, 409);
  assert.equal((await call('petugas', 'GET', `/kunjungan/${kid}/riwayat`)).status, 403);
  assert.equal((await call('petugas', 'GET', '/kunjungan/999999999/riwayat')).status, 404);
});

test('KYC: URL validasi JSON & TERENKRIPSI, NIK agen kosong 422, kode verifikasi, nonaktif 503', opts, async () => {
  await siap();
  await aturIntegrasi('SATUSEHAT_RME', true, { kyc_aktif: true, kyc_base_url: `${tiruan.base}/kyc/v1`, kyc_mode: 'JSON' }, null);
  assert.equal((await call('biasa', 'POST', '/kyc/url-validasi')).status, 403);
  const tanpaNik = await call('tanpanik', 'POST', '/kyc/url-validasi');
  assert.equal(tanpaNik.status, 422);
  assert.equal(tanpaNik.json.error.code, 'NIK_AGEN_KOSONG');
  const u = await call('petugas', 'POST', '/kyc/url-validasi');
  assert.equal(u.status, 200, JSON.stringify(u.json));
  assert.match(u.json.data.url, /^https:\/\/tiruan\.kyc\.local\/kyc\/v1\/validation-web\//);
  assert.equal(tiruan.log.at(-1).tipe, 'application/json');
  // Mode terenkripsi: tanpa public key → 503; dengan public key tiruan (satu baris) → berhasil.
  await aturIntegrasi('SATUSEHAT_RME', true, { kyc_aktif: true, kyc_base_url: `${tiruan.base}/kyc/v1`, kyc_mode: 'TERENKRIPSI' }, null);
  assert.equal((await call('petugas', 'POST', '/kyc/url-validasi')).status, 503);
  await aturIntegrasi('SATUSEHAT_RME', true, { kyc_aktif: true, kyc_base_url: `${tiruan.base}/kyc/v1`, kyc_mode: 'TERENKRIPSI' }, { kyc_public_key: tiruan.publicKey.replace(/\n/g, '') });
  const e = await call('petugas', 'POST', '/kyc/url-validasi');
  assert.equal(e.status, 200, JSON.stringify(e.json));
  assert.equal(e.json.data.mode, 'TERENKRIPSI');
  assert.equal(tiruan.log.at(-1).tipe, 'text/plain');
  const kode = await call('petugas', 'POST', '/kyc/kode-verifikasi', { pasien_id: ids.pasien[0] });
  assert.equal(kode.status, 200, JSON.stringify(kode.json));
  assert.equal(kode.json.data.challenge_code, '804821');
  assert.equal(kode.json.data.ihs_sama, true);
  assert.equal((await call('petugas', 'POST', '/kyc/kode-verifikasi', {})).status, 422);
  const logKyc = await queryOne("SELECT nik_samaran FROM satusehat_kyc_log WHERE jenis = 'KODE_VERIFIKASI' AND pasien_id = ? ORDER BY id DESC LIMIT 1", [ids.pasien[0]]);
  assert.match(logKyc.nik_samaran, /^\d{4}\*{8}\d{4}$/, 'NIK disamarkan');
  const il = await query("SELECT response FROM integrasi_log WHERE kode = 'SATUSEHAT_RME' AND pengguna_id IN (?) ORDER BY id DESC LIMIT 5", [ids.pengguna]);
  assert.ok(!JSON.stringify(il).includes('804821') && !JSON.stringify(il).includes('validation-web'), 'kode & URL tidak tercatat di integrasi_log');
  await aturIntegrasi('SATUSEHAT_RME', true, { kyc_aktif: false }, null);
  assert.equal((await call('petugas', 'POST', '/kyc/kode-verifikasi', { pasien_id: ids.pasien[0] })).status, 503);
  assert.equal((await call('petugas', 'GET', '/status')).json.data.kyc_aktif, false);
});
