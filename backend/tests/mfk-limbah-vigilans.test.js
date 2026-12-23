/**
 * Uji PAKET C1 — surveilans tenggat per penyakit (Permenkes 1/2026, SE P2P 861/2026), limbah B3
 * (logbook, TPS FIFO, manifes, neraca), MFK (K3RS + PEP, bencana & korban massal, B3/MSDS, utilitas,
 * ICRA) dan vigilans alkes (KTD → e-Watch).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/mfk-limbah-vigilans.test.js
 * Dilewati bila DB tidak terjangkau / DB_PORT=3306 / tabel migrasi 700–704 belum ada.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { batasSimpanEfektif, izinMencakup, periodeLaporan, saldoMinimalSejak, statusIzin, statusSimpan, tanggalTertua } from '../src/modules/limbah-b3/limbah.rules.js';
import { evaluasiParameter, jadwalPep, jedaPep, kelasIcra, langkahWajib, skorHva, statusJadwal } from '../src/modules/mfk/mfk.rules.js';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate, formatDateTime } = await import('../src/utils/date.js');

let dbOk = Number(env.DB_PORT) !== 3306;
let igd = null;
let penjamin = null;
if (dbOk) {
  try {
    await pingDatabase();
    for (const t of ['limbah_timbulan', 'k3_insiden', 'icra_proyek', 'alat_vigilans']) await queryOne(`SELECT 1 FROM ${t} LIMIT 1`);
    await queryOne('SELECT tenggat_jam FROM skdr_penyakit LIMIT 1');
    igd = await queryOne("SELECT id FROM unit WHERE jenis = 'IGD' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
    penjamin = await queryOne("SELECT id FROM penjamin WHERE aktif = 1 AND deleted_at IS NULL ORDER BY jenis = 'UMUM' DESC, id LIMIT 1");
    if (!igd || !penjamin) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 700–704 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], kasus: [], jenis: [], pihak: [], tps: [], manifest: [], k3: [], kejadian: [], kunjungan: [], pasien: [], bahan: [], jadwal: [], icra: [], vig: [] };
const cookies = {};
let server;
let base;
let siap = null;

async function buatPeran(kode, izin) {
  const r = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJC1_${kode}_${T}`, `Uji C1 ${kode} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(r.insertId);
  return r.insertId;
}
async function buatPengguna(nama, izin) {
  const peranId = await buatPeran(nama.toUpperCase(), izin);
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`ujc1.${nama}.${T}`.toLowerCase(), `Uji C1 ${nama}`, peranId]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  return r.insertId;
}
async function call(siapa, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa], ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const jamLalu = (j) => formatDateTime(new Date(Date.now() - j * 3_600_000));
const hariLalu = (h) => formatDate(new Date(Date.now() - h * 86_400_000));

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.sa = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
    await buatPengguna('kesling', ['limbah_b3.lihat', 'limbah_b3.catat', 'limbah_b3.kelola', 'k3rs.lapor', 'k3rs.lihat', 'k3rs.kelola', 'mfk.lihat', 'b3.lihat', 'b3.kelola', 'b3.inventaris', 'utilitas.lihat', 'utilitas.catat', 'utilitas.kelola']);
    await buatPengguna('perawat', ['k3rs.lapor', 'limbah_b3.catat', 'vigilans_alkes.lapor', 'bencana.korban', 'surveilans.lihat']);
    await buatPengguna('perawat2', ['k3rs.lapor', 'vigilans_alkes.lapor']);
    await buatPengguna('ipsrs', ['icra.ajukan', 'icra.lihat', 'vigilans_alkes.lihat', 'vigilans_alkes.kelola']);
    await buatPengguna('ppi', ['icra.lihat', 'icra.setujui', 'bencana.lihat', 'bencana.kelola', 'surveilans.lihat', 'surveilans.kelola']);
    await buatPengguna('tanpa', ['dashboard.lihat']);
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

// ============================================================================ ATURAN MURNI
test('Aturan limbah: batas simpan, FIFO, status, izin, periode, saldo', () => {
  const infeksius = { kategori_bahaya: 1, karakteristik: 'INFEKSIUS', batas_simpan_hari: 2, batas_simpan_dingin_hari: 90 };
  assert.equal(batasSimpanEfektif(infeksius, { berpendingin: 0 }).hari, 2);
  assert.equal(batasSimpanEfektif(infeksius, { berpendingin: 1 }).hari, 90);
  const kat1 = { kategori_bahaya: 1, karakteristik: 'BERACUN', batas_simpan_hari: 180 };
  assert.equal(batasSimpanEfektif(kat1, { rataHarianKg: 10 }).hari, 180);
  assert.equal(batasSimpanEfektif(kat1, { rataHarianKg: 50 }).hari, 90, '≥ 50 kg/hari → 90 hari');
  assert.equal(batasSimpanEfektif({ kategori_bahaya: 2, karakteristik: 'BERACUN', batas_simpan_hari: 365 }, { rataHarianKg: 80 }).hari, 365);
  // stok 7 kg dari masuk (terbaru dulu) 5 kg tgl 10, 4 kg tgl 8 → tertua yang tersisa tgl 8
  assert.equal(tanggalTertua([{ tanggal: '2026-11-10', berat_kg: 5 }, { tanggal: '2026-11-08', berat_kg: 4 }, { tanggal: '2026-11-01', berat_kg: 9 }], 7), '2026-11-08');
  assert.equal(tanggalTertua([{ tanggal: '2026-11-10', berat_kg: 5 }], 0), null);
  assert.equal(statusSimpan(3, 2), 'LEWAT');
  assert.equal(statusSimpan(1, 2), 'SEGERA');
  assert.equal(statusSimpan(10, 180), 'AMAN');
  assert.equal(statusIzin('2026-01-01', '2026-11-17').status, 'KEDALUWARSA');
  assert.equal(statusIzin('2026-12-01', '2026-11-17').status, 'SEGERA');
  assert.ok(izinMencakup('', 'A337-1') && izinMencakup('A337-1, A337-2', 'a337-2') && !izinMencakup('A337-1', 'B105d'));
  assert.deepEqual(periodeLaporan('2026-S2'), { dari: '2026-07-01', sampai: '2026-12-31', label: 'Semester II 2026' });
  assert.equal(periodeLaporan('2026-12-01_2026-11-01'), null);
  const mut = [{ tanggal: '2026-11-01', kg: 10 }, { tanggal: '2026-11-05', kg: -8 }];
  assert.equal(saldoMinimalSejak(mut, '2026-11-01', -3), -1, 'membatalkan 3 kg timbulan tgl 1 → saldo tgl 5 jadi −1');
  assert.equal(saldoMinimalSejak(mut, '2026-11-06', -2), 0);
  assert.equal(saldoMinimalSejak([], '2026-11-06', -2), -2);
});

test('Aturan MFK: jadwal PEP, jeda PEP, HVA, parameter utilitas, jadwal, matriks ICRA', () => {
  const j = jadwalPep({ waktu_kejadian: '2026-11-01 10:00:00', pep_keputusan: 'DIBERIKAN', status_vaksin_hb: 'BELUM' });
  assert.deepEqual(j.map((x) => x.jenis).sort(), ['KONSELING', 'KONTROL_ARV', 'LAB_3_BULAN', 'LAB_6_BULAN', 'LAB_6_MINGGU', 'LAB_BASELINE', 'VAKSIN_HB']);
  assert.equal(j.find((x) => x.jenis === 'LAB_6_MINGGU').tanggal_rencana, '2026-12-13');
  assert.equal(jadwalPep({ waktu_kejadian: '2026-11-01 10:00:00', pep_keputusan: 'TIDAK_PERLU', status_vaksin_hb: 'LENGKAP' }).length, 5);
  assert.equal(jedaPep('2026-11-01 10:00:00', '2026-11-01 12:30:00').kategori, 'IDEAL');
  assert.equal(jedaPep('2026-11-01 10:00:00', '2026-11-05 10:00:00').kategori, 'TERLAMBAT');
  assert.equal(skorHva({ probabilitas: 3, dampak_manusia: 3, dampak_properti: 3, dampak_layanan: 3, kesiapan: 3 }), 100);
  assert.equal(evaluasiParameter('GENSET', { ats_detik: 15 }).luar.length, 1);
  assert.match(evaluasiParameter('AIR', { ats_detik: 5 }).galat, /tidak berlaku/);
  assert.equal(statusJadwal({ interval_hari: 7, mulai: '2026-11-01' }, '2026-11-01', '2026-11-10').status, 'TERLAMBAT');
  assert.equal(statusJadwal({ interval_hari: 30, mulai: '2026-11-20' }, null, '2026-11-10').status, 'TERJADWAL');
  assert.deepEqual(kelasIcra('C', 'TINGGI'), { minimal: 'III', rekomendasi: 'IV', opsional_iv: true });
  assert.equal(kelasIcra('A', 'RENDAH').minimal, 'I');
  assert.ok(langkahWajib('IV').includes('I_MIN_DEBU') && langkahWajib('II').every((k) => !k.startsWith('III')));
});

// ============================================================================ SURVEILANS
test('Surveilans: dengue tenggat 3 jam, sisa waktu worklist, kepatuhan, master tenggat', opts, async () => {
  await persiapan();
  // Kunjungan baru milik pasien uji (dibuat lewat registrasi korban di bawah tidak dipakai di sini — buat sendiri).
  const p = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1990-01-01')", [`UJC1${T}`, `PASIEN UJI C1 ${T}`]);
  ids.pasien.push(p.insertId);
  const k = await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'IGD', ?, ?, 'DILAYANI', ?)", [`UJC1-${T}`, p.insertId, igd.id, penjamin.id, jamLalu(2)]);
  ids.kunjungan.push(k.insertId);
  const svc = await import('../src/modules/surveilans/surveilans.service.js');
  const dibuat = await svc.prosesDiagnosa({ kunjunganId: k.insertId, icd10Kode: 'A91', waktu: jamLalu(2) });
  const w1 = dibuat.find((d) => d.program === 'W1');
  assert.ok(w1, 'draf W1 dengue dibuat');
  ids.kasus.push(w1.id);
  const row = await queryOne('SELECT tenggat_jam, skdr_kode, dasar_tenggat, TIMESTAMPDIFF(MINUTE, terdeteksi_at, batas_lapor_at) AS menit FROM surveilans_kasus WHERE id = ?', [w1.id]);
  assert.equal(row.tenggat_jam, 3);
  assert.equal(row.skdr_kode, 'C');
  assert.equal(Number(row.menit), 180);
  assert.match(row.dasar_tenggat, /861\/2026/);

  let r = await call('ppi', 'GET', '/surveilans/kasus?program=W1&status=DRAFT,SIAP,GAGAL&limit=100');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const baris = r.json.data.rows.find((x) => x.id === w1.id);
  assert.ok(baris.sisa_menit > 0 && baris.sisa_menit <= 61, `sisa ±60 menit (dapat ${baris.sisa_menit})`);
  assert.ok(typeof r.json.data.tenggat.lewat === 'number');

  // Notifikasi manual dengue terdeteksi 5 jam lalu → sudah lewat tenggat.
  r = await call('ppi', 'POST', '/surveilans/kasus', { program: 'W1', pasien_id: p.insertId, kunjungan_id: k.insertId, icd10_kode: 'A90', terdeteksi_at: jamLalu(5), data: { penyakit_skdr: 'C — Suspek Dengue' } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.kasus.push(r.json.data.id);
  assert.equal(r.json.data.tenggat_jam, 3);
  assert.ok(r.json.data.sisa_menit < 0, 'lewat tenggat');
  r = await call('ppi', 'GET', '/surveilans/kasus?tenggat=LEWAT&program=W1&limit=100');
  assert.ok(r.json.data.rows.some((x) => x.id === ids.kasus[1]));

  // Kasus pertama dilaporkan manual (dalam tenggat) → tepat waktu di laporan kepatuhan.
  await call('ppi', 'PATCH', `/surveilans/kasus/${w1.id}`, { data: { tanggal_onset: hariLalu(1), gejala: 'Demam tinggi 3 hari, petekie' } });
  r = await call('ppi', 'POST', `/surveilans/kasus/${w1.id}/manual`, { id_eksternal: `SKDR-${T}` });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.tepat_waktu, 1);
  r = await call('ppi', 'GET', `/surveilans/kepatuhan?dari=${hariLalu(1)}&sampai=${formatDate()}&program=W1`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const dengue = r.json.data.baris.find((b) => b.skdr_kode === 'C');
  assert.ok(dengue.tepat >= 1 && dengue.belum_lewat >= 1, JSON.stringify(dengue));
  assert.equal(dengue.tenggat_jam, 3);
  assert.ok(r.json.data.tidak_tepat.some((x) => x.id === ids.kasus[1]));
  assert.equal((await call('ppi', 'GET', '/surveilans/kepatuhan?dari=2026-12-01&sampai=2026-11-01')).status, 400);
  assert.equal((await call('tanpa', 'GET', `/surveilans/kepatuhan?dari=${hariLalu(1)}&sampai=${formatDate()}`)).status, 403);

  // Master: penyakit W1 tanpa tenggat ditolak (422); tenggat tersimpan.
  const c = await queryOne("SELECT * FROM skdr_penyakit WHERE kode = 'C'");
  r = await call('ppi', 'PUT', `/surveilans/skdr/penyakit/${c.id}`, { nama: c.nama, icd_pola: c.icd_pola, segera: true, tenggat_jam: '', aktif: true, urutan: c.urutan });
  assert.equal(r.status, 422);
  r = await call('ppi', 'PUT', `/surveilans/skdr/penyakit/${c.id}`, { nama: c.nama, icd_pola: c.icd_pola, segera: true, tenggat_jam: 3, dasar_tenggat: c.dasar_tenggat, aktif: true, urutan: c.urutan });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.tenggat_jam, 3);
});

// ============================================================================ LIMBAH B3
test('Limbah B3: master, logbook, stok FIFO, manifes (izin & saldo), batal, neraca', opts, async () => {
  await persiapan();
  let r = await call('kesling', 'POST', '/limbah-b3/jenis', { kode_limbah: 'A337-1', nama: `Infeksius uji ${T}`, kategori_bahaya: 1, karakteristik: ['INFEKSIUS'], batas_simpan_hari: 2, batas_simpan_dingin_hari: 90 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const jenis = r.json.data;
  ids.jenis.push(jenis.id);
  assert.equal(jenis.karakteristik, 'INFEKSIUS');
  assert.equal((await call('kesling', 'POST', '/limbah-b3/jenis', { kode_limbah: 'XX', nama: 'x', kategori_bahaya: 3, karakteristik: [], batas_simpan_hari: 0 })).status, 422);
  r = await call('kesling', 'POST', '/limbah-b3/tps', { kode: `TPS${T}`, nama: `TPS uji ${T}`, berpendingin: false });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const tps = r.json.data;
  ids.tps.push(tps.id);
  r = await call('kesling', 'POST', '/limbah-b3/pihak', { nama: `Transporter ${T}`, peran: ['PENGANGKUT'], no_izin: `IZ-A-${T}`, izin_berlaku_sampai: hariLalu(-400) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const angkut = r.json.data;
  ids.pihak.push(angkut.id);
  r = await call('kesling', 'POST', '/limbah-b3/pihak', { nama: `Pengolah ${T}`, peran: ['PENGOLAH'], no_izin: `IZ-O-${T}`, izin_berlaku_sampai: hariLalu(-30), kode_limbah_izin: 'A337-1, A337-2' });
  const olah = r.json.data;
  ids.pihak.push(olah.id);
  assert.equal((await call('kesling', 'GET', `/limbah-b3/pihak/${olah.id}`)).json.data.status_izin.status, 'SEGERA');
  r = await call('kesling', 'POST', '/limbah-b3/pihak', { nama: `Kedaluwarsa ${T}`, peran: ['PENGOLAH'], no_izin: `IZ-X-${T}`, izin_berlaku_sampai: hariLalu(10) });
  const kedaluwarsa = r.json.data;
  ids.pihak.push(kedaluwarsa.id);

  // Logbook: perawat (catat) mengisi 2 hari; ganda jenis ditolak; tanggal masa depan ditolak.
  r = await call('perawat', 'POST', '/limbah-b3/timbulan', { tanggal: hariLalu(3), unit_id: igd.id, tps_id: tps.id, baris: [{ jenis_id: jenis.id, berat_kg: 4 }] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const timbulanLama = r.json.data.ids[0];
  r = await call('perawat', 'POST', '/limbah-b3/timbulan', { tanggal: formatDate(), unit_id: igd.id, tps_id: tps.id, baris: [{ jenis_id: jenis.id, berat_kg: '2,5' }] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal((await call('perawat', 'POST', '/limbah-b3/timbulan', { tanggal: formatDate(), tps_id: tps.id, baris: [{ jenis_id: jenis.id, berat_kg: 1 }, { jenis_id: jenis.id, berat_kg: 2 }] })).status, 400);
  assert.equal((await call('perawat', 'POST', '/limbah-b3/timbulan', { tanggal: hariLalu(-2), tps_id: tps.id, baris: [{ jenis_id: jenis.id, berat_kg: 1 }] })).status, 422);
  assert.equal((await call('perawat', 'POST', '/limbah-b3/manifest', {})).status, 403, 'catat saja tidak boleh membuat manifes');

  r = await call('kesling', 'GET', `/limbah-b3/stok?tps_id=${tps.id}`);
  const s = r.json.data.find((x) => x.jenis_id === jenis.id);
  assert.equal(s.stok_kg, 6.5);
  assert.equal(s.umur_hari, 3);
  assert.equal(s.status, 'LEWAT', 'infeksius 3 hari di TPS tanpa pendingin melewati batas 2 hari');

  // Manifes: izin kedaluwarsa (409), kode tidak tercakup izin, saldo kurang (409), lalu sukses.
  const item = [{ tps_id: tps.id, jenis_id: jenis.id, berat_kg: 5 }];
  r = await call('kesling', 'POST', '/limbah-b3/manifest', { no_manifest: `FX-${T}`, tanggal_angkut: formatDate(), pengangkut_id: angkut.id, penerima_id: kedaluwarsa.id, item });
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /kedaluwarsa/);
  r = await call('kesling', 'POST', '/limbah-b3/manifest', { no_manifest: `FX-${T}`, tanggal_angkut: formatDate(), pengangkut_id: angkut.id, penerima_id: olah.id, item: [{ ...item[0], berat_kg: 50 }] });
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /tidak mencukupi/);
  r = await call('kesling', 'POST', '/limbah-b3/manifest', { no_manifest: `FX-${T}`, tanggal_angkut: hariLalu(4), pengangkut_id: angkut.id, penerima_id: olah.id, item });
  assert.equal(r.status, 409, 'tanggal angkut sebelum limbah masuk → stok tidak cukup');
  r = await call('kesling', 'POST', '/limbah-b3/manifest', { no_manifest: `FX-${T}`, tanggal_angkut: formatDate(), pengangkut_id: angkut.id, penerima_id: olah.id, item, no_polisi: 'B 1234 XY' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const mf = r.json.data;
  ids.manifest.push(mf.id);
  assert.equal(mf.berat_kg, 5);
  assert.equal((await call('kesling', 'POST', '/limbah-b3/manifest', { no_manifest: `fx-${T}`, tanggal_angkut: formatDate(), pengangkut_id: angkut.id, penerima_id: olah.id, item: [{ ...item[0], berat_kg: 1 }] })).status, 409, 'nomor manifes ganda');

  // Batal timbulan lama yang sudah terangkut → ditolak (saldo negatif).
  r = await call('kesling', 'POST', `/limbah-b3/timbulan/${timbulanLama}/batal`, { alasan: 'salah input uji' });
  assert.equal(r.status, 409, JSON.stringify(r.json));
  r = await call('kesling', 'GET', `/limbah-b3/stok?tps_id=${tps.id}`);
  assert.equal(r.json.data.find((x) => x.jenis_id === jenis.id).stok_kg, 1.5);

  // Neraca periode: saldo awal + dihasilkan − diserahkan = saldo akhir.
  r = await call('kesling', 'GET', `/limbah-b3/neraca?dari=${hariLalu(10)}&sampai=${formatDate()}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const n = r.json.data.baris.find((b) => b.jenis_id === jenis.id);
  assert.deepEqual([n.saldo_awal, n.dihasilkan, n.diserahkan, n.saldo_akhir], [0, 6.5, 5, 1.5]);
  assert.ok(r.json.data.manifest.some((m) => m.id === mf.id));
  assert.equal((await call('kesling', 'GET', '/limbah-b3/neraca?periode=2026-S9')).status, 400);

  // Batal manifes → limbah kembali ke TPS; manifes diterima tidak bisa dibatalkan.
  r = await call('kesling', 'POST', `/limbah-b3/manifest/${mf.id}/batal`, { alasan: 'truk batal datang' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'BATAL');
  r = await call('kesling', 'GET', `/limbah-b3/stok?tps_id=${tps.id}`);
  assert.equal(r.json.data.find((x) => x.jenis_id === jenis.id).stok_kg, 6.5);
  r = await call('kesling', 'POST', '/limbah-b3/manifest', { no_manifest: `FY-${T}`, tanggal_angkut: formatDate(), pengangkut_id: angkut.id, penerima_id: olah.id, item });
  ids.manifest.push(r.json.data.id);
  assert.equal((await call('kesling', 'POST', `/limbah-b3/manifest/${r.json.data.id}/terima`, { tanggal_diterima: formatDate(), berat_diterima_kg: 5 })).json.data.status, 'DITERIMA');
  assert.equal((await call('kesling', 'POST', `/limbah-b3/manifest/${r.json.data.id}/batal`, { alasan: 'coba batal' })).status, 409);

  r = await call('kesling', 'GET', '/limbah-b3/peringatan');
  assert.ok(r.json.data.izin.some((x) => x.pihak_id === kedaluwarsa.id && x.status === 'KEDALUWARSA'));
  assert.equal((await call('tanpa', 'GET', '/limbah-b3/ringkasan')).status, 403);
  assert.equal((await call('kesling', 'GET', '/limbah-b3/ringkasan')).status, 200);
});

// ============================================================================ K3RS
test('K3RS: lapor tertusuk jarum, kerahasiaan, PEP & jadwal, status, laporan bulanan', opts, async () => {
  await persiapan();
  let r = await call('perawat', 'POST', '/mfk/k3', { waktu_kejadian: jamLalu(1), jenis: 'TERTUSUK_JARUM', korban_diri_sendiri: true, uraian: 'Tertusuk jarum bekas injeksi saat menutup kembali spuit', unit_id: igd.id });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const ins = r.json.data;
  ids.k3.push(ins.id);
  assert.match(ins.arahan, /PEP/);
  assert.equal(ins.sumber_hiv, undefined, 'data pajanan rahasia tidak dikirim ke pelapor');
  assert.equal((await call('perawat2', 'GET', `/mfk/k3/${ins.id}`)).status, 403, 'pelapor lain tidak boleh membuka');
  r = await call('perawat2', 'GET', '/mfk/k3');
  assert.ok(!r.json.data.some((x) => x.id === ins.id));
  assert.equal((await call('perawat', 'POST', '/mfk/k3', { waktu_kejadian: jamLalu(1), jenis: 'KECELAKAAN_LINGKUNGAN', korban_jenis: 'SDM', korban_nama: 'X', uraian: 'Pengunjung terpeleset di lobi' })).status, 422);
  assert.equal((await call('perawat', 'PATCH', `/mfk/k3/${ins.id}`, { pep_keputusan: 'DIBERIKAN' })).status, 403);

  r = await call('kesling', 'PATCH', `/mfk/k3/${ins.id}`, { pep_keputusan: 'DIBERIKAN' });
  assert.equal(r.status, 400, 'PEP diberikan wajib waktu mulai');
  r = await call('kesling', 'PATCH', `/mfk/k3/${ins.id}`, { sumber_hiv: 'TIDAK_DIKETAHUI', status_vaksin_hb: 'BELUM', pep_keputusan: 'DIBERIKAN', pep_mulai_at: formatDateTime(), pep_regimen: 'TDF+3TC+DTG' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.jeda_pep.kategori, 'IDEAL');
  r = await call('kesling', 'POST', `/mfk/k3/${ins.id}/status`, { status: 'SELESAI' });
  assert.equal(r.status, 409, 'DILAPORKAN tidak langsung SELESAI');
  r = await call('kesling', 'POST', `/mfk/k3/${ins.id}/pep-jadwal`);
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.jadwal.length, 7);
  r = await call('kesling', 'GET', `/mfk/k3/${ins.id}`);
  assert.equal(r.json.data.status, 'TINDAK_LANJUT');
  await call('kesling', 'PATCH', `/mfk/k3/${ins.id}`, { penyebab_dasar: 'Menutup kembali jarum (recapping)', tindakan_korektif: 'Sosialisasi larangan recapping, safety box di troli' });
  r = await call('kesling', 'POST', `/mfk/k3/${ins.id}/status`, { status: 'SELESAI' });
  assert.equal(r.status, 409, 'jadwal PEP masih terbuka');
  const jadwal = await query('SELECT id FROM k3_pep_jadwal WHERE insiden_id = ?', [ins.id]);
  assert.equal((await call('kesling', 'PATCH', `/mfk/k3/pep/${jadwal[0].id}`, { status: 'SELESAI' })).status, 422);
  for (const j of jadwal) await call('kesling', 'PATCH', `/mfk/k3/pep/${j.id}`, { status: 'SELESAI', tanggal_realisasi: formatDate(), hasil: 'Non-reaktif' });
  r = await call('kesling', 'POST', `/mfk/k3/${ins.id}/status`, { status: 'SELESAI' });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  const periode = formatDate().slice(0, 7);
  r = await call('kesling', 'GET', `/mfk/k3/laporan-bulanan?periode=${periode}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.data.otomatis.tertusuk_jarum >= 1 && r.json.data.otomatis.kak_sdm >= 1);
  r = await call('kesling', 'PUT', `/mfk/k3/laporan-bulanan/${periode}`, { sdm_sakit: 3, penyakit_umum_terbanyak: [{ nama: 'ISPA', jumlah: 2 }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.isian.sdm_sakit, 3);
  r = await call('kesling', 'PUT', '/mfk/k3/laporan-bulanan/2099-01', { sdm_sakit: 1 });
  assert.equal(r.status, 422);
  assert.match(r.json.error.details.periode, /belum berjalan/);
  // Isian salah → semua kolom bermasalah sekaligus, pesan Indonesia per kolom (termasuk baris penyakit).
  r = await call('kesling', 'PUT', `/mfk/k3/laporan-bulanan/${periode}`, {
    sdm_sakit: 2, kasus_penyakit_umum: -1, sdm_absen_sakit: 5, hari_absen_sakit: 1.5,
    penyakit_umum_terbanyak: [{ nama: '', jumlah: 0 }, { nama: 'ISPA', jumlah: 3 }, { nama: 'ispa', jumlah: 1 }],
  });
  assert.equal(r.status, 422);
  const d = r.json.error.details;
  assert.equal(d.kasus_penyakit_umum, 'Tidak boleh negatif');
  assert.equal(d.hari_absen_sakit, 'Harus bilangan bulat');
  assert.equal(d['penyakit_umum_terbanyak.0.nama'], 'Nama penyakit wajib diisi');
  assert.equal(d['penyakit_umum_terbanyak.0.jumlah'], 'Jumlah kasus minimal 1');
  // Konsistensi antar-butir (dinilai bila tiap angka sendiri valid).
  r = await call('kesling', 'PUT', `/mfk/k3/laporan-bulanan/${periode}`, { sdm_sakit: 2, kasus_penyakit_umum: 2, sdm_absen_sakit: 5, hari_absen_sakit: 1, penyakit_umum_terbanyak: [{ nama: 'ISPA', jumlah: 3 }, { nama: 'ispa', jumlah: 1 }] });
  assert.equal(r.status, 422);
  assert.match(r.json.error.details.sdm_absen_sakit, /melebihi jumlah SDM yang sakit/);
  assert.match(r.json.error.details.hari_absen_sakit, /Minimal 1 hari per SDM/);
  assert.match(r.json.error.details['penyakit_umum_terbanyak.0.jumlah'], /Melebihi jumlah kasus/);
  assert.equal(r.json.error.details['penyakit_umum_terbanyak.1.nama'], 'Nama penyakit ganda');
  assert.equal((await call('perawat', 'GET', `/mfk/k3/laporan-bulanan?periode=${periode}`)).status, 403);
});

// ============================================================================ BENCANA
test('Bencana: rencana disahkan, simulasi, kejadian & registrasi korban massal ke IGD', opts, async () => {
  await persiapan();
  let r = await call('ppi', 'POST', '/mfk/bencana/rencana', { judul: `HDP uji ${T}`, versi: '1.0', hva: [{ ancaman: 'Gempa bumi', kategori: 'ALAM', probabilitas: 3, dampak_manusia: 3, dampak_properti: 2, dampak_layanan: 3, kesiapan: 2 }] });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const rencana = r.json.data;
  assert.ok(rencana.hva[0].skor > 0);
  r = await call('ppi', 'POST', `/mfk/bencana/rencana/${rencana.id}/sahkan`, { tanggal_pengesahan: formatDate(), disahkan_oleh: 'Direktur', berlaku_sampai: hariLalu(-365) });
  assert.equal(r.status, 400, 'struktur komando wajib');
  await call('ppi', 'PATCH', `/mfk/bencana/rencana/${rencana.id}`, { komando: [{ jabatan: 'Komandan insiden', nama: 'dr. Uji' }] });
  r = await call('ppi', 'POST', `/mfk/bencana/rencana/${rencana.id}/sahkan`, { tanggal_pengesahan: formatDate(), disahkan_oleh: 'Direktur', berlaku_sampai: hariLalu(-365) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'DISAHKAN');
  assert.equal((await call('ppi', 'PATCH', `/mfk/bencana/rencana/${rencana.id}`, { versi: '1.1' })).status, 409);
  ids.rencana = rencana.id;

  // Rencana & simulasi kosong → pesan Indonesia per kolom.
  r = await call('ppi', 'POST', '/mfk/bencana/rencana', { judul: '', versi: '', hva: [{ ancaman: '', probabilitas: -1 }], komando: [{ jabatan: '', nama: '' }] });
  assert.equal(r.status, 422);
  assert.equal(r.json.error.details.judul, 'Judul rencana wajib diisi');
  assert.equal(r.json.error.details.versi, 'Versi wajib diisi');
  assert.equal(r.json.error.details['hva.0.ancaman'], 'Nama ancaman wajib diisi');
  assert.equal(r.json.error.details['hva.0.probabilitas'], 'Skala 0–3');
  assert.equal(r.json.error.details['komando.0.jabatan'], 'Jabatan wajib diisi');
  r = await call('ppi', 'POST', '/mfk/bencana/simulasi', { judul: ' ', jenis_ancaman: '', tanggal_rencana: '0202-01-01' });
  assert.equal(r.status, 422);
  assert.equal(r.json.error.details.judul, 'Judul simulasi wajib diisi');
  assert.equal(r.json.error.details.jenis_ancaman, 'Jenis ancaman wajib diisi');
  assert.match(r.json.error.details.tanggal_rencana, /rentang wajar/);
  r = await call('ppi', 'POST', '/mfk/bencana/simulasi', { rencana_id: rencana.id, judul: `Simulasi gempa ${T}`, jenis_ancaman: 'Gempa', tanggal_rencana: formatDate() });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const sim = r.json.data;
  ids.simulasi = sim.id;
  r = await call('ppi', 'POST', `/mfk/bencana/simulasi/${sim.id}/laporan`, { waktu_pelaksanaan: jamLalu(1), peserta_jumlah: '', waktu_respon_menit: -5, temuan: 'x' });
  assert.equal(r.status, 422);
  assert.equal(r.json.error.details.peserta_jumlah, 'Jumlah peserta wajib diisi');
  assert.equal(r.json.error.details.waktu_respon_menit, 'Waktu respons tidak boleh negatif');
  assert.equal(r.json.error.details.nilai, 'Pilih penilaian');
  assert.equal(r.json.error.details.temuan, 'Temuan minimal 5 karakter');
  assert.equal(r.json.error.details.rekomendasi, 'Rekomendasi wajib diisi');
  r = await call('ppi', 'POST', `/mfk/bencana/simulasi/${sim.id}/laporan`, { waktu_pelaksanaan: jamLalu(1), peserta_jumlah: 40, nilai: 'CUKUP', temuan: 'Jalur evakuasi terhalang troli', rekomendasi: 'Penataan ulang koridor' });
  assert.equal(r.json.data.status, 'TERLAKSANA');

  assert.equal((await call('ppi', 'POST', '/mfk/bencana/kejadian', { nama: 'x', jenis_ancaman: 'x', mulai_at: jamLalu(1), unit_igd_id: 999999, penjamin_id: penjamin.id })).status, 400);
  r = await call('ppi', 'POST', '/mfk/bencana/kejadian', { nama: `Kecelakaan bus uji ${T}`, jenis_ancaman: 'Kecelakaan massal', mulai_at: jamLalu(1), unit_igd_id: igd.id, penjamin_id: penjamin.id, rencana_id: rencana.id });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const kej = r.json.data;
  ids.kejadian.push(kej.id);
  assert.equal((await call('perawat2', 'POST', `/mfk/bencana/kejadian/${kej.id}/korban`, { korban: [] })).status, 403);
  r = await call('perawat', 'POST', `/mfk/bencana/kejadian/${kej.id}/korban`, {
    korban: [
      { triase: 'MERAH', jenis_kelamin: 'L', perkiraan_umur: 35, ciri_ciri: 'Kaos biru' },
      { triase: 'HIJAU', jenis_kelamin: 'P', perkiraan_umur: 8 },
    ],
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.berhasil.length, 2);
  for (const b of r.json.data.berhasil) {
    ids.kunjungan.push(b.kunjungan_id);
    ids.pasien.push(b.pasien_id);
  }
  const kjg = await queryOne('SELECT k.jenis, k.unit_id, p.nama, p.nik FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?', [r.json.data.berhasil[0].kunjungan_id]);
  assert.equal(kjg.jenis, 'IGD');
  assert.equal(Number(kjg.unit_id), igd.id);
  assert.equal(kjg.nik, null);
  assert.match(kjg.nama, new RegExp(`KORBAN ${kej.kode} 001`));
  assert.equal(r.json.data.kejadian.rekap_triase.MERAH, 1);
  const korbanId = r.json.data.berhasil[0].korban_id;
  r = await call('perawat', 'PATCH', `/mfk/bencana/korban/${korbanId}`, { disposisi: 'OPERASI' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await call('ppi', 'POST', `/mfk/bencana/kejadian/${kej.id}/selesai`, { ringkasan_akhir: '2 korban ditangani' });
  assert.equal(r.json.data.status, 'SELESAI');
  assert.equal((await call('perawat', 'POST', `/mfk/bencana/kejadian/${kej.id}/korban`, { korban: [{ triase: 'HIJAU', jenis_kelamin: 'L', perkiraan_umur: 20 }] })).status, 409);
});

// ============================================================================ B3, UTILITAS, ICRA
test('B3/MSDS, utilitas (abnormal wajib tindak lanjut), ICRA (langkah wajib & pemisahan tugas)', opts, async () => {
  await persiapan();
  let r = await call('kesling', 'POST', '/mfk/b3/bahan', { nama: `Natrium hipoklorit ${T}`, no_cas: '7681-52-9', ghs: ['KOROSIF', 'BAHAYA_LINGKUNGAN'], kata_sinyal: 'BAHAYA' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.bahan.push(r.json.data.id);
  assert.equal((await call('kesling', 'GET', `/mfk/b3/bahan/${ids.bahan[0]}`)).json.data.msds_status, 'TIDAK_ADA');
  assert.equal((await call('kesling', 'POST', '/mfk/b3/bahan', { nama: 'x', no_cas: 'abc', ghs: [] })).status, 422);
  r = await call('kesling', 'POST', '/mfk/b3/inventaris', { bahan_id: ids.bahan[0], unit_id: igd.id, lokasi_simpan: 'Lemari B3', jumlah: 6, satuan: 'L', jumlah_maks: 5, tanggal_cek: formatDate() });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.melebihi_batas, true);
  assert.equal((await call('kesling', 'POST', '/mfk/b3/inventaris', { bahan_id: ids.bahan[0], unit_id: igd.id, lokasi_simpan: 'Lemari B3', jumlah: 1, satuan: 'L', tanggal_cek: formatDate() })).status, 409);
  r = await call('kesling', 'GET', '/mfk/b3/ringkasan');
  assert.ok(r.json.data.msds_bermasalah.some((b) => b.id === ids.bahan[0]));

  r = await call('kesling', 'POST', '/mfk/utilitas/jadwal', { sistem: 'GENSET', kegiatan: 'UJI_BEBAN', nama: `Uji beban uji ${T}`, interval_hari: 30, mulai: hariLalu(1) });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.jadwal.push(r.json.data.id);
  r = await call('kesling', 'POST', '/mfk/utilitas/log', { jadwal_id: ids.jadwal[0], sistem: 'GENSET', kegiatan: 'UJI_BEBAN', waktu: jamLalu(1), parameter: { beban_persen: 40, ats_detik: 14 } });
  assert.equal(r.status, 400, 'ATS 14 detik di luar rentang → wajib tindak lanjut');
  r = await call('kesling', 'POST', '/mfk/utilitas/log', { jadwal_id: ids.jadwal[0], sistem: 'AIR', kegiatan: 'UJI_BEBAN', waktu: jamLalu(1) });
  assert.equal(r.status, 400, 'sistem tidak sesuai jadwal');
  r = await call('kesling', 'POST', '/mfk/utilitas/log', { jadwal_id: ids.jadwal[0], sistem: 'GENSET', kegiatan: 'UJI_BEBAN', waktu: jamLalu(1), parameter: { beban_persen: 40, ats_detik: 14 }, tindak_lanjut: 'Setel ulang relay ATS' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.hasil, 'ABNORMAL');
  r = await call('kesling', 'GET', '/mfk/utilitas/jadwal-status');
  assert.equal(r.json.data.find((j) => j.id === ids.jadwal[0]).status, 'TERJADWAL');

  const dasar = { nama_proyek: `Renovasi ruang ICU uji ${T}`, lokasi: 'Lantai 2', deskripsi: 'Bongkar plafon & dinding partisi', tanggal_mulai: formatDate(), tanggal_selesai: hariLalu(-14), tipe_konstruksi: 'C', kelompok_risiko: 'TINGGI' };
  r = await call('ipsrs', 'POST', '/mfk/icra', { ...dasar, langkah: ['I_MIN_DEBU'] });
  assert.equal(r.status, 400, 'langkah kelas III belum lengkap');
  const { langkahWajib: wajib } = await import('../src/modules/mfk/mfk.rules.js');
  r = await call('ipsrs', 'POST', '/mfk/icra', { ...dasar, langkah: wajib('III') });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const icra = r.json.data;
  ids.icra.push(icra.id);
  assert.equal(icra.kelas_minimal, 'III');
  assert.equal(icra.rekomendasi_kelas, 'IV');
  assert.equal((await call('ipsrs', 'POST', `/mfk/icra/${icra.id}/keputusan`, { keputusan: 'DISETUJUI', kelas_ditetapkan: 'III' })).status, 403);
  r = await call('ppi', 'POST', `/mfk/icra/${icra.id}/keputusan`, { keputusan: 'DISETUJUI', kelas_ditetapkan: 'II' });
  assert.equal(r.status, 400, 'kelas di bawah minimal');
  r = await call('ppi', 'POST', `/mfk/icra/${icra.id}/keputusan`, { keputusan: 'DISETUJUI', kelas_ditetapkan: 'IV' });
  assert.equal(r.status, 400, 'kelas IV butuh langkah tambahan');
  r = await call('ppi', 'POST', `/mfk/icra/${icra.id}/keputusan`, { keputusan: 'DISETUJUI', kelas_ditetapkan: 'IV', langkah: wajib('IV') });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await call('ipsrs', 'POST', `/mfk/icra/${icra.id}/selesai`, {})).status, 409);
  assert.equal((await call('ipsrs', 'POST', `/mfk/icra/${icra.id}/mulai`, {})).json.data.status, 'BERJALAN');
  assert.equal((await call('ipsrs', 'POST', `/mfk/icra/${icra.id}/selesai`, {})).status, 400, 'butuh inspeksi PPI');
  assert.equal((await call('ppi', 'POST', `/mfk/icra/${icra.id}/inspeksi`, { tanggal: formatDate(), patuh: false })).status, 422);
  assert.equal((await call('ppi', 'POST', `/mfk/icra/${icra.id}/inspeksi`, { tanggal: formatDate(), patuh: true })).status, 201);
  assert.equal((await call('ipsrs', 'POST', `/mfk/icra/${icra.id}/selesai`, {})).json.data.status, 'SELESAI');

  r = await call('kesling', 'GET', '/mfk/dashboard');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok('limbah' in r.json.data && 'vigilans' in r.json.data);
  assert.equal((await call('ipsrs', 'GET', '/mfk/dashboard')).status, 403);
});

// ============================================================================ VIGILANS
test('Vigilans alkes: lapor KTD, tenggat 10 hari, investigasi, siap kirim, e-Watch, ekspor', opts, async () => {
  await persiapan();
  const dasar = { dampak_ktd: 'KEMATIAN_CEDERA_SERIUS', tanggal_kejadian: jamLalu(3), tanggal_diketahui: jamLalu(2), nama_produk: `Pompa infus uji ${T}`, merek: 'Merk', kronologi: 'Pompa infus memberikan laju 10x lipat tanpa alarm sehingga pasien hipotensi' };
  let r = await call('perawat', 'POST', '/alat/vigilans', { ...dasar, penyebab_langsung: 'x' });
  assert.equal(r.status, 403, 'pelapor tidak mengisi hasil investigasi');
  assert.equal((await call('perawat', 'POST', '/alat/vigilans', { ...dasar, tanggal_diketahui: jamLalu(5) })).status, 400, 'diketahui sebelum kejadian');
  r = await call('perawat', 'POST', '/alat/vigilans', { ...dasar, no_lot_seri: 'SN-001', no_izin_edar: 'akl 20403810123' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const v = r.json.data;
  ids.vig.push(v.id);
  assert.equal(v.no_izin_edar, 'AKL 20403810123');
  const selisih = await queryOne('SELECT TIMESTAMPDIFF(HOUR, tanggal_diketahui, batas_lapor_at) AS jam FROM alat_vigilans WHERE id = ?', [v.id]);
  assert.equal(Number(selisih.jam), 240);
  assert.equal((await call('perawat2', 'GET', `/alat/vigilans/${v.id}`)).status, 403);
  assert.equal((await call('perawat', 'POST', `/alat/vigilans/${v.id}/status`, { status: 'INVESTIGASI' })).status, 403);
  assert.equal((await call('ipsrs', 'POST', `/alat/vigilans/${v.id}/status`, { status: 'DIKIRIM', no_ewatch: 'X' })).status, 409);
  assert.equal((await call('ipsrs', 'POST', `/alat/vigilans/${v.id}/status`, { status: 'INVESTIGASI' })).status, 200);
  assert.equal((await call('perawat', 'PATCH', `/alat/vigilans/${v.id}`, { merek: 'Lain' })).status, 409, 'pelapor tidak mengubah saat investigasi');
  assert.equal((await call('ipsrs', 'POST', `/alat/vigilans/${v.id}/status`, { status: 'SIAP_KIRIM' })).status, 400, 'investigasi belum lengkap');
  r = await call('ipsrs', 'PATCH', `/alat/vigilans/${v.id}`, { pelaku_usaha_nama: 'PT Distributor Uji', penyebab_langsung: 'Kerusakan sensor tetes', rekomendasi: 'Tarik unit sejenis, lapor e-Watch', dampak_ktd: 'BERDAMPAK_LUAS' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const s2 = await queryOne('SELECT TIMESTAMPDIFF(HOUR, tanggal_diketahui, batas_lapor_at) AS jam FROM alat_vigilans WHERE id = ?', [v.id]);
  assert.equal(Number(s2.jam), 48, 'tenggat dihitung ulang saat dampak berubah');
  assert.equal((await call('ipsrs', 'POST', `/alat/vigilans/${v.id}/status`, { status: 'SIAP_KIRIM' })).status, 200);
  r = await call('ipsrs', 'GET', `/alat/vigilans/${v.id}/ewatch`);
  assert.equal(r.status, 200);
  assert.equal(r.json.data.bagian.length, 6);
  assert.equal((await call('ipsrs', 'POST', `/alat/vigilans/${v.id}/status`, { status: 'DIKIRIM' })).status, 422, 'nomor e-Watch wajib');
  r = await call('ipsrs', 'POST', `/alat/vigilans/${v.id}/status`, { status: 'DIKIRIM', no_ewatch: `EW-${T}` });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.tepat_waktu, 1);
  r = await call('ipsrs', 'GET', `/alat/vigilans/ekspor?dari=${hariLalu(1)}&sampai=${formatDate()}`);
  assert.ok(r.json.data.some((x) => x.no_laporan === v.no_laporan && x['3. Nomor lot/batch/seri'] === 'SN-001'));
  assert.equal((await call('perawat', 'GET', `/alat/vigilans/ekspor?dari=${hariLalu(1)}&sampai=${formatDate()}`)).status, 403);
  // Rute /alat/:id tetap berfungsi (vigilans dipasang sebelum /:id).
  assert.equal((await call('sa', 'GET', '/alat/vigilans?limit=5')).status, 200);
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
    if (ids.vig.length) await hapus('DELETE FROM alat_vigilans WHERE id IN (?)', [ids.vig]);
    if (ids.icra.length) {
      await hapus('DELETE FROM icra_inspeksi WHERE proyek_id IN (?)', [ids.icra]);
      await hapus('DELETE FROM icra_proyek WHERE id IN (?)', [ids.icra]);
    }
    if (ids.jadwal.length) {
      await hapus('DELETE FROM utilitas_log WHERE jadwal_id IN (?)', [ids.jadwal]);
      await hapus('DELETE FROM utilitas_jadwal WHERE id IN (?)', [ids.jadwal]);
    }
    if (ids.bahan.length) {
      await hapus('DELETE FROM b3_inventaris WHERE bahan_id IN (?)', [ids.bahan]);
      await hapus('DELETE FROM b3_bahan WHERE id IN (?)', [ids.bahan]);
    }
    if (ids.kejadian.length) await hapus('DELETE FROM bencana_korban WHERE kejadian_id IN (?)', [ids.kejadian]);
    if (ids.kejadian.length) await hapus('DELETE FROM bencana_kejadian WHERE id IN (?)', [ids.kejadian]);
    if (ids.simulasi) await hapus('DELETE FROM bencana_simulasi WHERE id = ?', [ids.simulasi]);
    if (ids.rencana) await hapus('DELETE FROM bencana_rencana WHERE id = ?', [ids.rencana]);
    if (ids.k3.length) await hapus('DELETE FROM k3_insiden WHERE id IN (?)', [ids.k3]);
    if (ids.manifest.length || ids.tps.length) {
      await hapus('DELETE FROM limbah_keluar WHERE tps_id IN (?)', [ids.tps]);
      if (ids.manifest.length) await hapus('DELETE FROM limbah_manifest WHERE id IN (?)', [ids.manifest]);
      await hapus('DELETE FROM limbah_timbulan WHERE tps_id IN (?)', [ids.tps]);
      await hapus('DELETE FROM limbah_tps WHERE id IN (?)', [ids.tps]);
    }
    if (ids.pihak.length) await hapus('DELETE FROM limbah_pihak WHERE id IN (?)', [ids.pihak]);
    if (ids.jenis.length) await hapus('DELETE FROM limbah_jenis WHERE id IN (?)', [ids.jenis]);
    if (ids.kasus.length) await hapus('DELETE FROM surveilans_kasus WHERE id IN (?)', [ids.kasus]);
    if (ids.pasien.length) await hapus('DELETE FROM surveilans_kasus WHERE pasien_id IN (?)', [ids.pasien]);
    // Kunjungan/pasien uji: hapus jejak turunan sebisanya; bila masih dirujuk, tandai batal & terhapus.
    if (ids.kunjungan.length) {
      for (const t of ['kunjungan_waktu', 'diagnosa', 'tagihan_item']) await hapus(`DELETE FROM ${t} WHERE kunjungan_id IN (?)`, [ids.kunjungan]);
      await hapus('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [ids.kunjungan]);
      await hapus('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
      await hapus("UPDATE kunjungan SET status = 'BATAL' WHERE id IN (?)", [ids.kunjungan]);
    }
    if (ids.pasien.length) {
      await hapus('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
      await hapus('UPDATE pasien SET deleted_at = NOW() WHERE id IN (?)', [ids.pasien]);
    }
    if (ids.pengguna.length) {
      await hapus('DELETE FROM akses_rm_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  }
  server?.close();
  await pool.end();
});
