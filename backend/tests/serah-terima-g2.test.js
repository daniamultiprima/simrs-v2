/**
 * Uji SERAH TERIMA DINAS SBAR & KLASIFIKASI KETERGANTUNGAN (N3-15, migrasi 749).
 *
 *  Murni : klasifikasi Douglas/Orem (terbanyak, seri → lebih tinggi), koefisien & pembulatan kebutuhan,
 *          interval shift lintas tengah malam & shift penerima, level risiko jatuh, draf SBAR.
 *  API   : SBAR otomatis dari data demo; draf → serahkan → terima (penerima = penyerah ditolak,
 *          kata sandi salah ditolak, akun tanpa izin ditolak) → terkunci 409 → adendum; tarik/kembalikan;
 *          izin 403, BUKAN_UNIT 403, 404, 422; ketergantungan upsert; kebutuhan vs jadwal dinas SDM
 *          (shift N ikut periode pagi lewat titik tengah, pegawai cuti tidak dihitung).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/serah-terima-g2.test.js
 * Dilewati bila DB tidak terjangkau, DB_PORT=3306, migrasi 749 belum ada, atau tidak ada pasien RI aktif
 * yang sudah dirawat sejak kemarin pagi (jalankan db:demo).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { KOEFISIEN_DOUGLAS, KRITERIA, bandingkanJadwal, kebutuhanDouglas, klasifikasi } from '../src/modules/serah-terima/ketergantungan.calc.js';
import { intervalDinas, levelRisikoJatuh, shiftBerikutnya, shiftSaatIni, susunDrafSbar } from '../src/modules/serah-terima/sbar.calc.js';

process.env.NODE_ENV = 'test';

// =============================================================================
// FUNGSI MURNI
// =============================================================================
test('klasifikasi: kategori dengan kriteria terbanyak; seri → ketergantungan lebih tinggi', () => {
  assert.equal(klasifikasi(['M1', 'M2', 'M3']).kategori, 'MINIMAL');
  assert.equal(klasifikasi(['M1', 'M2', 'P1']).kategori, 'MINIMAL');
  assert.equal(klasifikasi(['M1', 'P1']).kategori, 'PARSIAL'); // seri 1–1 → parsial
  assert.equal(klasifikasi(['P1', 'T1']).kategori, 'TOTAL'); // seri → total
  assert.equal(klasifikasi(['M1', 'M2', 'P1', 'P2', 'T1', 'T2']).kategori, 'TOTAL');
  assert.equal(klasifikasi(['T4']).kategori, 'TOTAL');
  assert.equal(klasifikasi(['p2', 'P2', ' p3 ']).kategori, 'PARSIAL'); // normalisasi & unik
  assert.deepEqual(klasifikasi(['P2', 'M1', 'P1']).jumlah, { MINIMAL: 1, PARSIAL: 2, TOTAL: 0 });
  assert.deepEqual(klasifikasi(['T1', 'M1']).kriteria, ['M1', 'T1']); // urut instrumen
  assert.throws(() => klasifikasi([]), /minimal satu/);
  assert.throws(() => klasifikasi(['M1', 'Z9']), /tidak dikenal: Z9/);
  assert.equal(KRITERIA.filter((k) => k.kategori === 'TOTAL').length, 7);
});

test('kebutuhan Douglas: koefisien resmi & pembulatan ke atas tanpa derau float', () => {
  assert.deepEqual(KOEFISIEN_DOUGLAS.MINIMAL, { PAGI: 0.17, SIANG: 0.14, MALAM: 0.07 });
  assert.deepEqual(KOEFISIEN_DOUGLAS.PARSIAL, { PAGI: 0.27, SIANG: 0.15, MALAM: 0.1 });
  assert.deepEqual(KOEFISIEN_DOUGLAS.TOTAL, { PAGI: 0.36, SIANG: 0.3, MALAM: 0.2 });
  // 10 minimal + 8 parsial + 2 total pagi = 1,7 + 2,16 + 0,72 = 4,58 → 5 perawat
  assert.deepEqual(kebutuhanDouglas({ MINIMAL: 10, PARSIAL: 8, TOTAL: 2 }, 'PAGI'), { jam_perawat: 4.58, kebutuhan: 5 });
  assert.deepEqual(kebutuhanDouglas({ MINIMAL: 10, PARSIAL: 8, TOTAL: 2 }, 'MALAM'), { jam_perawat: 1.9, kebutuhan: 2 });
  // 10 parsial malam = 1,0 tepat → 1 (bukan 2 karena 0,1 × 10 = 1,0000000000000002)
  assert.deepEqual(kebutuhanDouglas({ PARSIAL: 10 }, 'MALAM'), { jam_perawat: 1, kebutuhan: 1 });
  assert.deepEqual(kebutuhanDouglas({}, 'SIANG'), { jam_perawat: 0, kebutuhan: 0 });
  assert.throws(() => kebutuhanDouglas({ MINIMAL: 1 }, 'SORE'), /Periode/);
  assert.throws(() => kebutuhanDouglas({ MINIMAL: -1 }, 'PAGI'), /tidak valid/);
  assert.deepEqual(bandingkanJadwal(3, 2), { selisih: -1, status: 'KURANG' });
  assert.deepEqual(bandingkanJadwal(3, 3), { selisih: 0, status: 'SESUAI' });
  assert.deepEqual(bandingkanJadwal(1, 2), { selisih: 1, status: 'LEBIH' });
});

const SHIFTS = [
  { shift_id: 1, periode: 'PAGI', jam_mulai: '07:00', jam_selesai: '14:00' },
  { shift_id: 2, periode: 'SIANG', jam_mulai: '14:00', jam_selesai: '21:00' },
  { shift_id: 3, periode: 'MALAM', jam_mulai: '21:00', jam_selesai: '07:00' },
];

test('shift dinas: lintas tengah malam, shift saat ini, shift penerima', () => {
  const m = intervalDinas('2026-11-17', SHIFTS[2]);
  assert.equal(m.mulai.getHours(), 21);
  assert.equal(m.selesai.getDate(), 18);
  assert.deepEqual(shiftSaatIni(SHIFTS, new Date(2026, 10, 18, 3, 0)), { tanggal: '2026-11-17', shift_id: 3 });
  assert.deepEqual(shiftSaatIni(SHIFTS, new Date(2026, 10, 18, 7, 0)), { tanggal: '2026-11-18', shift_id: 1 });
  assert.deepEqual(shiftSaatIni(SHIFTS, new Date(2026, 10, 18, 13, 59)), { tanggal: '2026-11-18', shift_id: 1 });
  const b1 = shiftBerikutnya(SHIFTS, '2026-11-17', 1);
  assert.equal(b1.shift_id, 2);
  assert.equal(b1.tanggal, '2026-11-17');
  const b3 = shiftBerikutnya(SHIFTS, '2026-11-17', 3);
  assert.equal(b3.shift_id, 1);
  assert.equal(b3.tanggal, '2026-11-18');
  assert.equal(shiftBerikutnya(SHIFTS, '2026-11-17', 99), null);
});

test('risiko jatuh & draf SBAR', () => {
  assert.deepEqual(levelRisikoJatuh('RISIKO_JATUH_MORSE', 45), { instrumen: 'Morse Fall Scale', skor: 45, level: 'TINGGI' });
  assert.equal(levelRisikoJatuh('RISIKO_JATUH_MORSE', '30').level, 'SEDANG');
  assert.equal(levelRisikoJatuh('RISIKO_JATUH_MORSE', 0).level, 'RENDAH');
  assert.equal(levelRisikoJatuh('RISIKO_JATUH_HUMPTY', 12).level, 'TINGGI');
  assert.equal(levelRisikoJatuh('RISIKO_JATUH_HUMPTY', 11).level, 'RENDAH');
  assert.equal(levelRisikoJatuh('RISIKO_JATUH_MORSE', null), null);
  const d = susunDrafSbar({
    pasien: { nama: 'A', no_rm: '1', jenis_kelamin: 'L', umur: '50 th', bed: 'M1', hari_rawat: 2, dpjp_nama: 'dr. B', tanggal_masuk: '2026-11-16 10:00:00' },
    diagnosis: [{ kode: 'E11.9', nama: 'DM tipe 2' }],
    masalah_keperawatan: [],
    alergi: [{ nama_zat: 'Amoksisilin', reaksi: 'ruam', kritikalitas: 'TINGGI' }],
    risiko_jatuh: { instrumen: 'Morse Fall Scale', skor: 50, level: 'TINGGI', waktu: '2026-11-16 11:00:00' },
    ttv: { waktu: '2026-11-17 06:00:00', sistolik: 90, diastolik: 60, nadi: 120, news2: { skor: 7, risiko: 'TINGGI' } },
    obat: { diberikan_shift_ini: 2, terlambat: [{ waktu_jadwal: '2026-11-17 06:00:00', nama_obat: 'Insulin', dosis: '4 IU' }], sisa_shift_ini: [], jatuh_tempo_berikut: [{ waktu_jadwal: '2026-11-17 08:00:00', nama_obat: 'Heparin', dosis: '5000 IU', rute: 'SC', is_high_alert: true }] },
    penunjang_tertunda: [{ jenis: 'LAB', no_order: 'L1', status: 'DIPROSES', prioritas: 'CITO' }],
    konsul_tertunda: [],
    tugas_tertunda: [{ diagnosa: 'Risiko jatuh' }],
  });
  assert.match(d.situation, /DM tipe 2 \(E11\.9\)/);
  assert.match(d.background, /ALERGI: Amoksisilin \(ruam\) \[kritikalitas tinggi\]/);
  assert.match(d.background, /Risiko jatuh TINGGI/);
  assert.match(d.assessment, /NEWS2 7 \(risiko tinggi\)/);
  assert.match(d.recommendation, /TERLAMBAT.*Insulin/);
  assert.match(d.recommendation, /08:00 Heparin 5000 IU SC \[HIGH-ALERT\]/);
  assert.match(d.recommendation, /LAB L1 \(diproses, CITO\)/);
  assert.match(d.recommendation, /pencegahan risiko jatuh tinggi/);
  assert.match(d.recommendation, /NEWS2 sedang\/tinggi/);
});

// =============================================================================
// API (DB uji)
// =============================================================================
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { hashPassword } = await import('../src/modules/auth/auth.service.js');

let dbOk = Number(env.DB_PORT) !== 3306;
let ri = null;
let kemarin = null;
let shiftPagi = null;
let shiftMalam = null;
let shiftN = null;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM serah_terima LIMIT 1');
    kemarin = (await queryOne("SELECT DATE_FORMAT(CURDATE() - INTERVAL 1 DAY, '%Y-%m-%d') AS t")).t;
    shiftPagi = await queryOne("SELECT ks.shift_id FROM keperawatan_shift ks WHERE ks.periode = 'PAGI' AND ks.aktif = 1");
    shiftMalam = await queryOne("SELECT ks.shift_id FROM keperawatan_shift ks WHERE ks.periode = 'MALAM' AND ks.aktif = 1");
    shiftN = await queryOne("SELECT id FROM sdm_shift WHERE kode = 'N' AND is_libur = 0");
    ri = await queryOne(
      `SELECT k.id, k.unit_id FROM kunjungan k JOIN unit u ON u.id = k.unit_id JOIN pasien p ON p.id = k.pasien_id
        WHERE k.jenis = 'RI' AND k.status = 'DILAYANI' AND p.is_rahasia = 0 AND u.jenis = 'RAWAT_INAP'
          AND EXISTS (SELECT 1 FROM kunjungan_bed kb WHERE kb.kunjungan_id = k.id AND kb.masuk_at < CONCAT(?, ' 07:00:00'))
          AND NOT EXISTS (SELECT 1 FROM serah_terima st WHERE st.kunjungan_id = k.id AND st.tanggal = ?)
          AND NOT EXISTS (SELECT 1 FROM ketergantungan_pasien kp JOIN keperawatan_shift ks ON ks.shift_id = kp.shift_id AND ks.periode IN ('PAGI','MALAM') WHERE kp.kunjungan_id = k.id AND kp.tanggal = ?)
        ORDER BY k.id LIMIT 1`,
      [kemarin, kemarin, kemarin],
    );
    if (!ri || !shiftPagi || !shiftMalam || !shiftN) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 749 & pasien RI aktif tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const PW = 'UjiSerah12345!';
const ids = { peran: [], pengguna: [], unit: [], pegawai: [], st: [], ktg: [] };
const cookies = {};
const akun = {};
let server;
let base;
let siap = null;

async function buatPeran(kode, izin) {
  const r = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJST_${kode}_${T}`, `Uji ST ${kode} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(r.insertId);
  return r.insertId;
}
async function buatPengguna(nama, peranId, unitIds) {
  const username = `ujst.${nama}.${T}`.toLowerCase();
  const r = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id, unit_ids) VALUES (?, ?, ?, ?, ?)', [username, `Uji ${nama}`, await hashPassword(PW), peranId, unitIds ? JSON.stringify(unitIds) : null]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  akun[nama] = { id: r.insertId, username };
}
async function call(siapa, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', Cookie: cookies[siapa] },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    const IZIN = ['serah_terima.lihat', 'serah_terima.tulis', 'serah_terima.terima', 'ketergantungan.lihat', 'ketergantungan.nilai', 'ketergantungan.rekap', 'rme.lihat'];
    const perawat = await buatPeran('PRW', IZIN);
    await buatPengguna('a', perawat, null);
    await buatPengguna('b', perawat, null);
    await buatPengguna('dokter', await buatPeran('DR', ['serah_terima.lihat', 'rme.lihat']), null);
    // Unit uji rawat inap + pegawai & jadwal dinas untuk menguji hitungan perawat terjadwal.
    ids.ruang = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'RAWAT_INAP')", [`UJST${T}`, `Ruang Uji ST ${T}`])).insertId;
    ids.unit.push(ids.ruang);
    await buatPengguna('lain', perawat, [ids.ruang]); // dibatasi ke ruang uji → pasien ruang lain BUKAN_UNIT
    const jab = await queryOne("SELECT id FROM sdm_jabatan WHERE kode = 'PRW'");
    const jabAdm = await queryOne("SELECT id FROM sdm_jabatan WHERE kode = 'ADM'");
    const peg = async (n, jabatanId) => {
      const r = await query("INSERT INTO sdm_pegawai (nip, nama, jenis_kelamin, tanggal_masuk, unit_id, jabatan_id) VALUES (?, ?, 'P', '2020-01-01', ?, ?)", [`UJST${T}${n}`, `Perawat Uji ${n}`, ids.ruang, jabatanId]);
      ids.pegawai.push(r.insertId);
      return r.insertId;
    };
    const p1 = await peg(1, jab.id); // shift P
    const p2 = await peg(2, jab.id); // shift N 08–16 → ikut periode pagi (titik tengah 10:30)
    const p3 = await peg(3, jab.id); // shift M
    const p4 = await peg(4, jab.id); // shift P tetapi cuti disetujui → tidak dihitung
    const p5 = await peg(5, jabAdm.id); // staf administrasi shift P → bukan perawat
    const jd = (p, s) => query("INSERT INTO sdm_jadwal (pegawai_id, tanggal, shift_id, unit_id, status) VALUES (?, ?, ?, ?, 'TERBIT')", [p, kemarin, s, ids.ruang]);
    await jd(p1, shiftPagi.shift_id);
    await jd(p2, shiftN.id);
    await jd(p3, shiftMalam.shift_id);
    await jd(p4, shiftPagi.shift_id);
    await jd(p5, shiftPagi.shift_id);
    const jc = await queryOne('SELECT id FROM sdm_jenis_cuti ORDER BY id LIMIT 1');
    await query("INSERT INTO sdm_cuti (pegawai_id, jenis_cuti_id, tanggal_mulai, tanggal_selesai, jumlah_hari, alasan, status, pemohon_user_id) VALUES (?, ?, ?, ?, 1, 'uji', 'DISETUJUI', ?)", [p4, jc.id, kemarin, kemarin, akun.a.id]);
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

test('SBAR otomatis dari RME + alur draf → serahkan → terima → terkunci → adendum', opts, async () => {
  await persiapan();
  const sp = shiftPagi.shift_id;
  const q = `tanggal=${kemarin}&shift_id=${sp}`;
  // Data otomatis tersusun dari RME (tanpa menulis).
  const det = await call('a', 'GET', `/serah-terima/kunjungan/${ri.id}?${q}`);
  assert.equal(det.status, 200, JSON.stringify(det.json));
  assert.equal(det.json.data.serah_terima, null);
  assert.ok(det.json.data.otomatis.pasien.no_rm);
  assert.ok(Array.isArray(det.json.data.otomatis.obat.jatuh_tempo_berikut));
  assert.ok(det.json.data.draf.situation.includes(det.json.data.otomatis.pasien.no_rm));

  // 422 / 403 / 404
  assert.equal((await call('a', 'GET', `/serah-terima/kunjungan/${ri.id}?tanggal=x&shift_id=${sp}`)).status, 422);
  assert.equal((await call('a', 'GET', `/serah-terima/kunjungan/${ri.id}?tanggal=${kemarin}&shift_id=999999`)).status, 422);
  assert.equal((await call('a', 'GET', `/serah-terima/kunjungan/99999999?${q}`)).status, 404);
  assert.equal((await call('dokter', 'PUT', `/serah-terima/kunjungan/${ri.id}`, { tanggal: kemarin, shift_id: sp })).status, 403);
  const bu = await call('lain', 'GET', `/serah-terima/kunjungan/${ri.id}?${q}`);
  assert.equal(bu.status, 403);
  assert.equal(bu.json.error.code, 'BUKAN_UNIT');
  assert.equal((await call('lain', 'GET', `/serah-terima/ruang?unit_id=${ri.unit_id}&${q}`)).status, 403);
  // Shift yang belum dimulai ditolak saat menulis.
  const besok = (await queryOne("SELECT DATE_FORMAT(CURDATE() + INTERVAL 2 DAY, '%Y-%m-%d') AS t")).t;
  assert.equal((await call('a', 'PUT', `/serah-terima/kunjungan/${ri.id}`, { tanggal: besok, shift_id: sp })).status, 422);

  // Draf
  const d1 = await call('a', 'PUT', `/serah-terima/kunjungan/${ri.id}`, { tanggal: kemarin, shift_id: sp, situation: 'Situasi uji', catatan: 'catatan uji' });
  assert.equal(d1.status, 201, JSON.stringify(d1.json));
  const id = d1.json.data.id;
  ids.st.push(id);
  assert.equal(d1.json.data.status, 'DRAF');
  const d2 = await call('a', 'PUT', `/serah-terima/kunjungan/${ri.id}`, { tanggal: kemarin, shift_id: sp, situation: 'Situasi uji 2' });
  assert.equal(d2.status, 200);
  assert.equal(d2.json.data.id, id);
  assert.equal((await call('a', 'PUT', `/serah-terima/kunjungan/${ri.id}`, { tanggal: kemarin, shift_id: sp, situation: 'x'.repeat(4001) })).status, 422);

  // Terima sebelum diserahkan → 409
  assert.equal((await call('b', 'POST', `/serah-terima/${id}/terima`, { username: akun.b.username, password: PW })).status, 409);

  // Serahkan: bagian kosong diisi draf otomatis, cuplikan dibekukan + hash
  const s1 = await call('a', 'POST', `/serah-terima/${id}/serahkan`);
  assert.equal(s1.status, 200, JSON.stringify(s1.json));
  assert.equal(s1.json.data.status, 'DISERAHKAN');
  assert.equal(s1.json.data.situation, 'Situasi uji 2');
  assert.ok(s1.json.data.recommendation.length > 0, 'recommendation terisi dari draf otomatis');
  assert.match(s1.json.data.hash_isi, /^[0-9a-f]{64}$/);
  assert.ok(s1.json.data.data_otomatis?.pasien);
  assert.equal((await call('a', 'POST', `/serah-terima/${id}/serahkan`)).status, 409);
  assert.equal((await call('a', 'PUT', `/serah-terima/kunjungan/${ri.id}`, { tanggal: kemarin, shift_id: sp, situation: 'ubah' })).status, 409);

  // Tarik hanya oleh penyerah; kembalikan bukan oleh penyerah
  assert.equal((await call('b', 'POST', `/serah-terima/${id}/tarik`)).status, 403);
  assert.equal((await call('a', 'POST', `/serah-terima/${id}/kembalikan`, { alasan: 'coba' })).status, 403);
  const kb = await call('b', 'POST', `/serah-terima/${id}/kembalikan`, { alasan: 'Lengkapi data infus' });
  assert.equal(kb.status, 200);
  assert.equal(kb.json.data.status, 'DRAF');
  assert.equal(kb.json.data.dikembalikan_alasan, 'Lengkapi data infus');
  assert.equal((await call('a', 'POST', `/serah-terima/${id}/serahkan`)).status, 200);

  // Penerima = penyerah ditolak; kata sandi salah ditolak; akun tanpa izin terima ditolak; validasi kosong 422
  const sama = await call('a', 'POST', `/serah-terima/${id}/terima`, { username: akun.a.username, password: PW });
  assert.equal(sama.status, 422);
  assert.ok(sama.json.error.details.username);
  const salah = await call('a', 'POST', `/serah-terima/${id}/terima`, { username: akun.b.username, password: 'salah-sekali' });
  assert.equal(salah.status, 422);
  assert.ok(salah.json.error.details.password);
  assert.equal((await call('a', 'POST', `/serah-terima/${id}/terima`, { username: 'tidak.ada.sama.sekali', password: 'x' })).status, 422);
  const tanpaIzin = await call('a', 'POST', `/serah-terima/${id}/terima`, { username: akun.dokter.username, password: PW });
  assert.equal(tanpaIzin.status, 422);
  assert.ok(tanpaIzin.json.error.details.username);
  assert.equal((await call('a', 'POST', `/serah-terima/${id}/terima`, { username: '', password: '' })).status, 422);
  assert.equal((await call('dokter', 'POST', `/serah-terima/${id}/terima`, { username: akun.b.username, password: PW })).status, 403);
  // Gagal kata sandi tercatat (penguncian akun) lalu direset setelah berhasil.
  assert.ok(Number((await queryOne('SELECT gagal_login FROM pengguna WHERE id = ?', [akun.b.id])).gagal_login) >= 1);

  // Terima: penyerah login, penerima mengetik akunnya sendiri.
  const ok = await call('a', 'POST', `/serah-terima/${id}/terima`, { username: akun.b.username, password: PW, catatan_penerima: 'Diterima' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.data.status, 'DITERIMA');
  assert.equal(Number(ok.json.data.diterima_oleh), akun.b.id);
  assert.equal(ok.json.data.metode_verifikasi, 'KATA_SANDI');
  assert.equal(Number((await queryOne('SELECT gagal_login FROM pengguna WHERE id = ?', [akun.b.id])).gagal_login), 0);

  // Terkunci
  assert.equal((await call('b', 'POST', `/serah-terima/${id}/terima`, { username: akun.b.username, password: PW })).status, 409);
  assert.equal((await call('a', 'PUT', `/serah-terima/kunjungan/${ri.id}`, { tanggal: kemarin, shift_id: sp, situation: 'ubah' })).status, 409);
  assert.equal((await call('a', 'POST', `/serah-terima/${id}/tarik`)).status, 409);
  // Adendum
  assert.equal((await call('a', 'POST', `/serah-terima/${id}/adendum`, { isi: '' })).status, 422);
  const ad = await call('b', 'POST', `/serah-terima/${id}/adendum`, { isi: 'Koreksi uji' });
  assert.equal(ad.status, 201);
  assert.equal(ad.json.data.adendum.length, 1);
  // Detail menampilkan cuplikan beku; daftar ruang menampilkan status; lembar cetak memuat catatan
  const det2 = await call('dokter', 'GET', `/serah-terima/kunjungan/${ri.id}?${q}`);
  assert.equal(det2.status, 200);
  assert.deepEqual(det2.json.data.otomatis, ok.json.data.data_otomatis);
  const ruang = await call('a', 'GET', `/serah-terima/ruang?unit_id=${ri.unit_id}&${q}`);
  assert.equal(ruang.status, 200);
  assert.equal(ruang.json.data.pasien.find((p) => p.kunjungan_id === ri.id)?.status, 'DITERIMA');
  const lembar = await call('a', 'GET', `/serah-terima/ruang/lembar?unit_id=${ri.unit_id}&${q}`);
  assert.equal(lembar.status, 200);
  assert.ok(lembar.json.data.items.some((x) => x.id === id));
  assert.equal((await call('a', 'GET', '/serah-terima/99999999')).status, 404);
});

test('serahkan & terima massal satu ruang/shift', opts, async () => {
  await persiapan();
  const sm = shiftMalam.shift_id; // malam kemarin (sudah dimulai)
  const r = await call('a', 'POST', '/serah-terima/ruang/serahkan', { unit_id: ri.unit_id, tanggal: kemarin, shift_id: sm, kunjungan_ids: [ri.id] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.diserahkan.length, 1);
  const id = r.json.data.diserahkan[0].id;
  ids.st.push(id);
  const t = await call('a', 'POST', '/serah-terima/ruang/terima', { unit_id: ri.unit_id, tanggal: kemarin, shift_id: sm, ids: [id, 99999999], username: akun.b.username, password: PW });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  assert.equal(t.json.data.diterima.length, 1);
  assert.equal(t.json.data.gagal.length, 1); // id tidak ada → gagal, bukan membatalkan semuanya
  assert.equal((await call('a', 'POST', '/serah-terima/ruang/terima', { unit_id: ri.unit_id, tanggal: kemarin, shift_id: sm, ids: [], username: akun.b.username, password: PW })).status, 422);
});

test('ketergantungan: nilai per shift (upsert) & kebutuhan perawat vs jadwal dinas', opts, async () => {
  await persiapan();
  const sp = shiftPagi.shift_id;
  const url = `/serah-terima/ketergantungan/kunjungan/${ri.id}`;
  assert.equal((await call('a', 'PUT', url, { tanggal: kemarin, shift_id: sp, kriteria: [] })).status, 422);
  assert.equal((await call('a', 'PUT', url, { tanggal: kemarin, shift_id: sp, kriteria: ['Q1'] })).status, 422);
  assert.equal((await call('dokter', 'PUT', url, { tanggal: kemarin, shift_id: sp, kriteria: ['M1'] })).status, 403);
  assert.equal((await call('lain', 'PUT', url, { tanggal: kemarin, shift_id: sp, kriteria: ['M1'] })).status, 403);
  const n1 = await call('a', 'PUT', url, { tanggal: kemarin, shift_id: sp, kriteria: ['T1', 'T2', 'P1'] });
  assert.equal(n1.status, 201, JSON.stringify(n1.json));
  ids.ktg.push(n1.json.data.id);
  assert.equal(n1.json.data.kategori, 'TOTAL');
  assert.equal(n1.json.data.periode, 'PAGI');
  const n2 = await call('b', 'PUT', url, { tanggal: kemarin, shift_id: sp, kriteria: ['P1', 'P2'] });
  assert.equal(n2.status, 200);
  assert.equal(n2.json.data.id, n1.json.data.id);
  assert.equal(n2.json.data.kategori, 'PARSIAL');
  const riw = await call('a', 'GET', url);
  assert.equal(riw.status, 200);
  assert.ok(riw.json.data.some((x) => x.id === n1.json.data.id && x.kategori === 'PARSIAL'));

  // Ruang pasien: pasien dinilai PARSIAL pada pagi kemarin; malam kemarin memakai penilaian yang DIBAWA (≤ 24 jam).
  const kr = await call('a', 'GET', `/serah-terima/ketergantungan/ruang?unit_id=${ri.unit_id}&tanggal=${kemarin}&shift_id=${sp}`);
  assert.equal(kr.status, 200, JSON.stringify(kr.json));
  const ps = kr.json.data.pasien.find((p) => p.kunjungan_id === ri.id);
  assert.equal(ps.kategori, 'PARSIAL');
  assert.equal(ps.sumber, 'SHIFT_INI');
  assert.ok(kr.json.data.PARSIAL >= 1);
  const km = await call('a', 'GET', `/serah-terima/ketergantungan/ruang?unit_id=${ri.unit_id}&tanggal=${kemarin}&shift_id=${shiftMalam.shift_id}`);
  assert.equal(km.json.data.pasien.find((p) => p.kunjungan_id === ri.id)?.sumber, 'DIBAWA');

  // Ruang uji tanpa pasien: perawat terjadwal pagi = P + N (cuti & staf administrasi tidak dihitung), malam = 1.
  const pagi = await call('a', 'GET', `/serah-terima/ketergantungan/ruang?unit_id=${ids.ruang}&tanggal=${kemarin}&shift_id=${sp}`);
  assert.equal(pagi.status, 200, JSON.stringify(pagi.json));
  assert.equal(pagi.json.data.jumlah_pasien, 0);
  assert.equal(pagi.json.data.kebutuhan, 0);
  assert.equal(pagi.json.data.terjadwal, 2);
  assert.deepEqual(pagi.json.data.perawat.sort(), ['Perawat Uji 1', 'Perawat Uji 2']);
  assert.equal(pagi.json.data.status, 'LEBIH');
  const malam = await call('a', 'GET', `/serah-terima/ketergantungan/ruang?unit_id=${ids.ruang}&tanggal=${kemarin}&shift_id=${shiftMalam.shift_id}`);
  assert.equal(malam.json.data.terjadwal, 1);
  // IGD / unit non-rawat ditolak untuk Douglas
  const igd = await queryOne("SELECT id FROM unit WHERE jenis = 'IGD' AND deleted_at IS NULL LIMIT 1");
  if (igd) assert.equal((await call('a', 'GET', `/serah-terima/ketergantungan/ruang?unit_id=${igd.id}&tanggal=${kemarin}&shift_id=${sp}`)).status, 422);

  // Rekap: izin rekap, rentang maksimal 62 hari, urutan tanggal
  const rk = await call('a', 'GET', `/serah-terima/ketergantungan/rekap?unit_id=${ids.ruang}&dari=${kemarin}&sampai=${kemarin}`);
  assert.equal(rk.status, 200);
  assert.ok(rk.json.data.baris.length >= 2);
  assert.equal(rk.json.data.baris.find((b) => b.shift_id === sp).terjadwal, 2);
  assert.equal((await call('a', 'GET', `/serah-terima/ketergantungan/rekap?unit_id=${ids.ruang}&dari=2026-01-01&sampai=2026-12-31`)).status, 422);
  assert.equal((await call('dokter', 'GET', `/serah-terima/ketergantungan/rekap?unit_id=${ids.ruang}&dari=${kemarin}&sampai=${kemarin}`)).status, 403);
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch {
      /* data uji yang masih dirujuk dibiarkan */
    }
  };
  if (dbOk && siap) {
    if (ids.st.length) {
      await hapus('DELETE FROM serah_terima_adendum WHERE serah_terima_id IN (?)', [ids.st]);
      await hapus('DELETE FROM serah_terima WHERE id IN (?)', [ids.st]);
    }
    if (ids.ktg.length) await hapus('DELETE FROM ketergantungan_pasien WHERE id IN (?)', [ids.ktg]);
    if (ids.pegawai.length) {
      await hapus('DELETE FROM sdm_cuti WHERE pegawai_id IN (?)', [ids.pegawai]);
      await hapus('DELETE FROM sdm_jadwal WHERE pegawai_id IN (?)', [ids.pegawai]);
      await hapus('DELETE FROM sdm_pegawai WHERE id IN (?)', [ids.pegawai]);
    }
    if (ids.pengguna.length) {
      await hapus('DELETE FROM akses_rm_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM audit_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    if (ids.unit.length) await hapus('DELETE FROM unit WHERE id IN (?)', [ids.unit]);
  }
  server?.close();
  await pool.end();
});
