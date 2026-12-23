/**
 * Uji N3-13 — GATEWAY PERANGKAT MEDIS (IHE PCD-01) & NURSE CALL (migrasi 747).
 *
 *  Fungsi murni: pembaca PCD-01 (MDC, EUI-64, PID, PV1, zona waktu), pemetaan & konversi satuan, slot,
 *  pembaca PCD-04 (ORU^R40), statistik waktu respons & persentil, shift lintas tengah malam, paket MQTT,
 *  tanda tangan HMAC webhook.
 *  E2E (createApp().listen(0) + cookie JWT + pendengar MLLP in-process + broker MQTT tiruan):
 *   - PCD-01 lewat MLLP → antrian validasi (integrasi nonaktif → AR; perangkat tak terdaftar → AE; slot digabung);
 *   - setujui (koreksi; 422 di luar batas) → tanda_vital + icu_observasi + titrasi infus; tolak → tidak masuk
 *     flowsheet; identitas PID beda → 409; slot tervalidasi tidak berubah; kedaluwarsa;
 *   - izin 403, pembatasan unit, 404;
 *   - nurse call: webhook (token/HMAC 401, 422, duplikat, titik tak dikenal), naik ke DARURAT, aksi petugas
 *     (409/422), ORU^R40 lewat MLLP, MQTT, laporan per ruang/shift, cakupan K04, penutupan kedaluwarsa.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/perangkat-g2.test.js
 * E2E dilewati bila DB tidak terjangkau, DB_PORT=3306, atau migrasi 747 belum dijalankan. Data uji berawalan "UJPG".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { encryptSecret } = await import('../src/core/vault.js');
const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
const H = await import('../src/modules/hl7/hl7.js');
const pcd = await import('../src/modules/perangkat/pcd.js');
const mq = await import('../src/modules/perangkat/mqtt.js');
const tiruan = await import('../scripts/mock-integrasi/g2-perangkat-tiruan.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'nurse_call_panggilan'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 747 tidak tersedia' };

const T = `UJPG${Date.now().toString(36).slice(-5).toUpperCase()}`;
const EUI = `${T}MON01`;
const p2 = (n) => String(n).padStart(2, '0');
const lokal = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;

// =============================================================================
// FUNGSI MURNI
// =============================================================================
test('PCD-01: baca MDC/EUI-64/PID/PV1, peta & konversi satuan (kPa→mmHg), slot', () => {
  const waktu = new Date(2026, 10, 17, 10, 37, 5);
  const teks = tiruan.bangunOruPcd01({ eui64: 'ABCDEF0123456789', rm: '00012345', lokasi: ['ICU', 'K1', 'B2'], waktu, nilai: { hr: 88, spo2: 97, sistolik: 120, diastolik: 80, etco2_kpa: 5.3, peep: 5 } });
  const msg = H.parseHl7(teks);
  assert.equal(pcd.apakahPcd01(msg, 'ORU^R01'), true);
  assert.equal(pcd.apakahPcd01(H.parseHl7('MSH|^~\\&|LIS|RS|SIMRS|RS|20261117||ORU^R01|X1|P|2.3.1\rOBR|1|A1||GDS\rOBX|1|NM|GDS^Gula darah^L||100|mg/dL\r'), 'ORU^R01'), false);
  const b = pcd.bacaPcd01(msg);
  assert.equal(b.rm, '00012345');
  assert.deepEqual(b.lokasi, { poc: 'ICU', kamar: 'K1', bed: 'B2' });
  assert.equal(b.metrik.length, 6);
  assert.ok(b.metrik.every((m) => m.perangkat === 'ABCDEF0123456789'), 'OBX-18 tingkat MDS diwarisi metrik');
  assert.equal(b.metrik[0].waktu, '2026-11-17 10:37:05');
  const peta = [
    { kode_mdc: 147842, ref_id: 'MDC_ECG_HEART_RATE', parameter: 'nadi', prioritas: 1 },
    { kode_mdc: 150456, ref_id: 'MDC_PULS_OXIM_SAT_O2', parameter: 'spo2', prioritas: 1 },
    { kode_mdc: 150021, ref_id: null, parameter: 'sistolik', prioritas: 1 },
    { kode_mdc: null, ref_id: 'MDC_PRESS_BLD_NONINV_DIA', parameter: 'diastolik', prioritas: 1 },
    { kode_mdc: 151708, ref_id: 'MDC_AWAY_CO2_ET', parameter: 'etco2', prioritas: 1 },
    { kode_mdc: null, ref_id: 'MDC_PRESS_AWAY_END_EXP_POS', parameter: 'peep', prioritas: 1 },
  ];
  const h = pcd.petakanMetrik(b.metrik, peta);
  assert.equal(h.nilai.nadi.nilai, 88);
  assert.equal(h.nilai.diastolik.nilai, 80, 'cocok lewat REF ID');
  assert.equal(h.nilai.etco2.nilai, 40, '5,3 kPa ≈ 40 mmHg');
  assert.equal(h.nilai.peep.nilai, 5);
  assert.deepEqual(h.peringatan, []);
  // Satuan tak dikenal → peringatan; °F → °C; prioritas kode.
  assert.match(pcd.konversi('nadi', 80, '', 'MDC_DIM_XYZ').peringatan, /tidak dikenal/);
  assert.equal(pcd.konversi('suhu', 98.6, '', 'MDC_DIM_FAHR').nilai, 37);
  const dua = pcd.petakanMetrik(
    [
      { kode_mdc: 149530, ref_id: 'MDC_PULS_OXIM_PULS_RATE', nilai: 91, satuan_kode: '264864', satuan_ref: '', waktu: '2026-11-17 10:00:00' },
      { kode_mdc: 147842, ref_id: 'MDC_ECG_HEART_RATE', nilai: 90, satuan_kode: '264864', satuan_ref: '', waktu: '2026-11-17 09:59:00' },
    ],
    [{ kode_mdc: 147842, ref_id: null, parameter: 'nadi', prioritas: 1 }, { kode_mdc: 149530, ref_id: null, parameter: 'nadi', prioritas: 2 }],
  );
  assert.equal(dua.nilai.nadi.nilai, 90, 'EKG (prioritas 1) mengalahkan oksimetri');
  assert.equal(pcd.awalSlot('2026-11-17 10:37:05', 60), '2026-11-17 10:00:00');
  assert.equal(pcd.awalSlot('2026-11-17 10:37:05', 15), '2026-11-17 10:30:00');
  assert.equal(pcd.waktuDariTs('20261117103705'), '2026-11-17 10:37:05');
  assert.equal(pcd.waktuDariTs('20260231'), null);
  // Zona eksplisit dikonversi ke waktu lokal server.
  const utc = pcd.waktuDariTs('20261117030000+0000');
  assert.equal(utc, lokal(new Date(Date.UTC(2026, 10, 17, 3, 0, 0))));
});

test('PCD-04 (ORU^R40) → event nurse call; statistik respons; shift lintas tengah malam', async () => {
  const { bacaAcm } = pcd;
  const m1 = H.parseHl7(tiruan.bangunOruR40({ lokasi: ['RIMEL', '301', 'A'], alert: 'CODE_BLUE', fase: 'start', controlId: 'N1' }));
  assert.equal(pcd.apakahAcm(m1, 'ORU^R40'), true);
  const e1 = bacaAcm(m1, 'CODE_BLUE=DARURAT;BATH=TOILET');
  assert.deepEqual([e1.lokasi, e1.event, e1.id_event], ['RIMEL^301^A', 'DARURAT', 'N1']);
  assert.equal(bacaAcm(H.parseHl7(tiruan.bangunOruR40({ lokasi: ['RIMEL', '301', 'A'], fase: 'end' })), '').event, 'RESET');
  assert.equal(bacaAcm(m1, '').event, 'PANGGIL', 'tanpa peta → PANGGIL');

  const N = await import('../src/modules/perangkat/nurse-call.service.js');
  assert.equal(N.persentil([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 90), 90);
  assert.equal(N.persentil([], 50), null);
  const s = N.statistikRespon(
    [
      { status: 'SELESAI', jenis: 'PANGGIL', respon_detik: 60 },
      { status: 'SELESAI', jenis: 'DARURAT', respon_detik: 400 },
      { status: 'HADIR', jenis: 'TOILET', respon_detik: 120 },
      { status: 'KEDALUWARSA', jenis: 'PANGGIL', respon_detik: null },
      { status: 'BATAL', jenis: 'PANGGIL', respon_detik: null },
      { status: 'AKTIF', jenis: 'PANGGIL', respon_detik: null },
    ],
    300,
  );
  assert.deepEqual([s.jumlah, s.ditangani, s.tidak_tertangani, s.batal, s.terbuka, s.darurat, s.toilet], [6, 3, 1, 1, 2, 1, 1]);
  assert.equal(s.median_detik, 120);
  assert.equal(s.rata_detik, 193);
  assert.equal(s.persen_dalam_target, 66.7);
  const shifts = [
    { kode: 'P', jam_mulai: '07:00:00', jam_selesai: '14:00:00' },
    { kode: 'S', jam_mulai: '14:00:00', jam_selesai: '21:00:00' },
    { kode: 'M', jam_mulai: '21:00:00', jam_selesai: '07:00:00' },
  ];
  assert.equal(N.shiftDari('2026-11-17 06:59:00', shifts), 'M');
  assert.equal(N.shiftDari('2026-11-17 07:00:00', shifts), 'P');
  assert.equal(N.shiftDari('2026-11-17 23:10:00', shifts), 'M');
});

test('MQTT: remaining length, CONNECT, SUBSCRIBE, PUBLISH terurai; HMAC webhook', async () => {
  assert.deepEqual([...mq.kodeLength(0)], [0]);
  assert.deepEqual([...mq.kodeLength(321)], [0xc1, 0x02]);
  const p = new mq.PenguraiMqtt();
  const pub = mq.paket(0x32, Buffer.concat([Buffer.from([0, 3]), Buffer.from('a/b'), Buffer.from([0, 7]), Buffer.from('{"x":1}')]));
  const potong = [pub.subarray(0, 3), pub.subarray(3)];
  assert.deepEqual(p.push(potong[0]), []);
  const [hasil] = p.push(potong[1]);
  const d = mq.bacaPublish(hasil.flag, hasil.isi);
  assert.deepEqual([d.topik, d.qos, d.id, d.payload.toString()], ['a/b', 1, 7, '{"x":1}']);
  const c = mq.paketConnect({ clientId: 'c1', username: 'u', password: 'p' });
  assert.equal(c[0], 0x10);
  assert.equal(c.subarray(4, 8).toString(), 'MQTT');
  assert.throws(() => new mq.PenguraiMqtt(10).push(mq.paket(0x30, Buffer.alloc(20))), /melebihi/);
  const { tandaTanganNurseCall } = await import('../src/modules/perangkat/module.js');
  const ev = [{ id_event: 'e1', titik: 'T1', event: 'PANGGIL' }];
  assert.match(tandaTanganNurseCall('rahasia', '1700000000', ev), /^[0-9a-f]{64}$/);
  assert.notEqual(tandaTanganNurseCall('rahasia', '1700000000', ev), tandaTanganNurseCall('rahasia', '1700000001', ev));
});

// =============================================================================
// E2E
// =============================================================================
const ids = { peran: [], pengguna: [], unit: [], kamar: [], bed: [], pasien: [], kunjungan: [], perangkat: [], peta: [], titik: [] };
const ctx = {};
const cookies = {};
let server;
let base;
let mllp;
let mllpPort;
let siap = null;
let integrasiLama = [];

const tok = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
async function api(siapa, method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', ...(cookies[siapa] ? { Cookie: cookies[siapa] } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
async function aturIntegrasi(kode, aktif, konfigurasi, rahasia = {}) {
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [kode, aktif ? 1 : 0, JSON.stringify(konfigurasi), Object.keys(rahasia).length ? encryptSecret(rahasia) : null],
  );
  invalidateIntegrasi(kode);
}
const kirimPcd = (nilai, o = {}) => tiruan.kirimHl7({ port: mllpPort, pesan: tiruan.bangunOruPcd01({ eui64: o.eui ?? EUI, rm: o.rm === undefined ? ctx.noRm : o.rm, waktu: o.waktu, nilai, controlId: `${T}${Math.random().toString(36).slice(2, 8)}` }) }).then((a) => H.bacaAck(a));

function persiapan() {
  siap ??= (async () => {
    integrasiLama = await query("SELECT * FROM integrasi WHERE kode IN ('PERANGKAT_MEDIS','NURSE_CALL')");
    const { createApp } = await import('../src/app.js');
    const hl7svc = await import('../src/modules/hl7/hl7.service.js');
    const { buatServerMllp } = await import('../src/modules/hl7/mllp.js');
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    mllp = buatServerMllp({ onPesan: hl7svc.terimaHl7 });
    await new Promise((r) => mllp.listen(0, '127.0.0.1', r));
    mllpPort = mllp.address().port;

    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.admin = tok(admin);
    const peran = async (nama, izin) => {
      const r = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`${T}_${nama}`, `Uji ${nama} ${T}`, JSON.stringify(izin)]);
      ids.peran.push(r.insertId);
      return r.insertId;
    };
    const pengguna = async (nama, peranId, unitIds = null) => {
      const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, unit_ids) VALUES (?, ?, 'x', ?, ?)", [`${T}.${nama}`.toLowerCase(), `Uji ${nama}`, peranId, unitIds ? JSON.stringify(unitIds) : null]);
      ids.pengguna.push(r.insertId);
      cookies[nama] = tok(await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]));
    };
    const kelas = await queryOne('SELECT id FROM kelas ORDER BY id LIMIT 1');
    const unit = async (kode, jenis) => {
      const r = await query('INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, ?)', [`${T}${kode}`.slice(0, 20), `Ruang ${kode} ${T}`, jenis]);
      ids.unit.push(r.insertId);
      return r.insertId;
    };
    ctx.unit = await unit('I', 'ICU');
    ctx.unitLain = await unit('R', 'RAWAT_INAP');
    const km = await query('INSERT INTO kamar (unit_id, kelas_id, kode, nama, tarif_harian) VALUES (?, ?, ?, ?, 500000)', [ctx.unit, kelas.id, `${T}K1`, `Kamar ICU ${T}`]);
    ids.kamar.push(km.insertId);
    ctx.kamar = km.insertId;
    for (const kode of ['B1', 'B2']) {
      const b = await query('INSERT INTO tempat_tidur (kamar_id, kode) VALUES (?, ?)', [km.insertId, kode]);
      ids.bed.push(b.insertId);
    }
    [ctx.bed1, ctx.bed2] = ids.bed;
    ctx.noRm = `${T}`.slice(-10);
    const ps = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, alamat) VALUES (?, ?, 'L', '1970-01-01', 'Jl. Uji')", [ctx.noRm, `PASIEN ${T}`]);
    ids.pasien.push(ps.insertId);
    const dokter = await queryOne("SELECT id FROM nakes WHERE profesi IN ('DOKTER','DOKTER_SPESIALIS') AND aktif = 1 ORDER BY id LIMIT 1");
    const umum = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
    const k = await query(
      "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar, waktu_mulai, tempat_tidur_id) VALUES (?, ?, 'RI', ?, ?, ?, 'DILAYANI', NOW() - INTERVAL 2 DAY, NOW() - INTERVAL 2 DAY, ?)",
      [`${T}-RI`, ps.insertId, ctx.unit, dokter.id, umum.id, ctx.bed1],
    );
    ids.kunjungan.push(k.insertId);
    ctx.kid = k.insertId;
    await query("UPDATE tempat_tidur SET status = 'TERISI', kunjungan_id = ? WHERE id = ?", [ctx.kid, ctx.bed1]);

    const izinPerawat = ['perangkat.lihat', 'perangkat.validasi', 'nurse_call.lihat', 'nurse_call.tanggapi', 'icu.lihat', 'icu.tulis'];
    await pengguna('perawat', await peran('NS', izinPerawat), [ctx.unit]);
    await pengguna('lain', await peran('NSL', izinPerawat), [ctx.unitLain]);
    await pengguna('kosong', await peran('X', ['dashboard.lihat']));
  })();
  return siap;
}

test('E2E PCD-01: nonaktif → AR; tak terdaftar → AE; antrian digabung per slot; izin & unit', opts, async () => {
  await persiapan();
  await aturIntegrasi('PERANGKAT_MEDIS', false, {});
  let ack = await kirimPcd({ hr: 80 });
  assert.equal(ack.kode, 'AR');
  assert.match(ack.teks, /nonaktif/);
  await aturIntegrasi('PERANGKAT_MEDIS', true, { slot_menit: 60, kedaluwarsa_jam: 4 });
  ack = await kirimPcd({ hr: 80 });
  assert.equal(ack.kode, 'AE');
  assert.match(ack.teks, /tidak terdaftar/);

  // Master perangkat: validasi & 409.
  let r = await api('perawat', 'POST', '/perangkat/master', { kode: EUI, nama: 'Monitor', jenis: 'MONITOR', unit_id: ctx.unit });
  assert.equal(r.status, 403);
  r = await api('admin', 'POST', '/perangkat/master', { kode: EUI, nama: 'Monitor Uji', jenis: 'MONITOR', unit_id: ctx.unit, tempat_tidur_id: ids.bed[0] + 999999 });
  assert.equal(r.status, 422);
  r = await api('admin', 'POST', '/perangkat/master', { kode: EUI, nama: 'Monitor Uji', jenis: 'MONITOR', unit_id: ctx.unit, tempat_tidur_id: ctx.bed1 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.perangkat.push(r.json.data.id);
  r = await api('admin', 'POST', '/perangkat/master', { kode: EUI, nama: 'Ganda', jenis: 'MONITOR', unit_id: ctx.unit });
  assert.equal(r.status, 409);
  r = await api('admin', 'POST', '/perangkat/master', { kode: `${T}PMP`, nama: 'Pompa Uji', jenis: 'POMPA_INFUS', unit_id: ctx.unit, tempat_tidur_id: ctx.bed1 });
  assert.equal(r.status, 201);
  ids.perangkat.push(r.json.data.id);
  ctx.pompa = r.json.data.id;

  ack = await kirimPcd({ hr: 81, spo2: 96, sistolik: 118, diastolik: 76, etco2_kpa: 5.3 });
  assert.equal(ack.kode, 'AA', ack.teks);
  ack = await kirimPcd({ hr: 84, rr: 18, suhu: 37.2 });
  assert.equal(ack.kode, 'AA');
  const baris = await query('SELECT * FROM perangkat_observasi WHERE kunjungan_id = ?', [ctx.kid]);
  assert.equal(baris.length, 1, 'dua pesan dalam satu jam digabung ke satu slot');
  const nilai = typeof baris[0].nilai === 'string' ? JSON.parse(baris[0].nilai) : baris[0].nilai;
  assert.equal(nilai.nadi.nilai, 84, 'nilai terbaru menimpa');
  assert.equal(nilai.spo2.nilai, 96);
  assert.equal(nilai.etco2.nilai, 40);
  assert.equal(nilai.suhu.nilai, 37.2);
  assert.equal(Number(baris[0].jumlah_pesan), 2);
  assert.equal(Number(baris[0].identitas_cocok), 1);
  ctx.antrian = baris[0].id;
  // Data perangkat BELUM menjadi RME.
  assert.equal((await queryOne('SELECT COUNT(*) AS n FROM tanda_vital WHERE kunjungan_id = ?', [ctx.kid])).n, 0);

  r = await api('kosong', 'GET', '/perangkat/antrian');
  assert.equal(r.status, 403);
  r = await api('perawat', 'GET', '/perangkat/antrian?status=MENUNGGU');
  assert.equal(r.status, 200);
  assert.ok(r.json.data.some((x) => x.id === ctx.antrian));
  r = await api('lain', 'GET', '/perangkat/antrian?status=MENUNGGU');
  assert.ok(!r.json.data.some((x) => x.id === ctx.antrian), 'perawat unit lain tidak melihat antrian unit ini');
  r = await api('lain', 'GET', `/perangkat/antrian/${ctx.antrian}`);
  assert.equal(r.status, 403);
  r = await api('perawat', 'GET', '/perangkat/antrian/999999999');
  assert.equal(r.status, 404);
});

test('E2E validasi: 422 koreksi di luar batas, setujui → flowsheet ICU + titrasi pompa, 409, tolak, identitas beda, kedaluwarsa', opts, async () => {
  await persiapan();
  assert.ok(ctx.antrian, 'butuh tes sebelumnya');
  let r = await api('perawat', 'POST', `/perangkat/antrian/${ctx.antrian}/setujui`, { observasi: { spo2: 150 } });
  assert.equal(r.status, 422);
  assert.ok(r.json.error.details.spo2);
  r = await api('lain', 'POST', `/perangkat/antrian/${ctx.antrian}/setujui`, {});
  assert.equal(r.status, 403);
  r = await api('perawat', 'POST', `/perangkat/antrian/${ctx.antrian}/setujui`, { observasi: { nadi: 86, etco2: null, kesadaran: 'ALERT' } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'DISETUJUI');
  assert.equal(r.json.data.diubah_perawat, 1);
  const obs = await queryOne('SELECT o.*, t.nadi, t.spo2, t.kesadaran, t.catatan AS ttv_catatan, t.skor_ews FROM icu_observasi o JOIN tanda_vital t ON t.id = o.tanda_vital_id WHERE o.id = ?', [r.json.data.icu_observasi_id]);
  assert.equal(obs.nadi, 86, 'koreksi perawat dipakai');
  assert.equal(obs.spo2, 96);
  assert.equal(obs.kesadaran, 'ALERT');
  assert.equal(obs.etco2, null, 'nilai yang dihapus perawat tidak disimpan');
  assert.match(obs.ttv_catatan, new RegExp(`Perangkat ${EUI}`));
  assert.ok(obs.skor_ews != null);
  r = await api('perawat', 'POST', `/perangkat/antrian/${ctx.antrian}/setujui`, {});
  assert.equal(r.status, 409);

  // Slot yang sudah divalidasi tidak berubah oleh data berikutnya pada jam yang sama.
  const ack = await kirimPcd({ hr: 120 });
  assert.equal(ack.kode, 'AA');
  assert.match(ack.teks, /diabaikan/);

  // Pompa infus: data pada slot jam sebelumnya → dipetakan ke infus kontinu → titrasi.
  const satuJam = new Date(Date.now() - 60 * 60_000);
  const mulai = lokal(new Date(satuJam.getTime() - 30 * 60_000));
  r = await api('admin', 'POST', `/icu/kunjungan/${ctx.kid}/infus`, { obat: 'NaCl 0,9%', kategori: 'CAIRAN', satuan_dosis: 'ML_JAM', laju_ml_jam: 20, mulai_at: mulai });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ctx.infus = r.json.data.id;
  const a2 = await kirimPcd({ laju: 35 }, { eui: `${T}PMP`, waktu: satuJam });
  assert.equal(a2.kode, 'AA', a2.teks);
  const row2 = await queryOne('SELECT id FROM perangkat_observasi WHERE kunjungan_id = ? AND status = ? ORDER BY id DESC', [ctx.kid, 'MENUNGGU']);
  r = await api('perawat', 'GET', `/perangkat/antrian/${row2.id}`);
  assert.equal(r.json.data.pompa[0].laju_ml_jam, 35);
  assert.ok(r.json.data.infus_berjalan.some((x) => x.id === ctx.infus));
  r = await api('perawat', 'POST', `/perangkat/antrian/${row2.id}/setujui`, {});
  assert.equal(r.status, 422, 'hanya laju pompa tanpa pemetaan infus → tidak ada yang disetujui');
  r = await api('perawat', 'POST', `/perangkat/antrian/${row2.id}/setujui`, { infus: [{ perangkat_id: ctx.pompa, infus_id: ctx.infus }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const tit = await queryOne('SELECT * FROM icu_infus_titrasi WHERE infus_id = ? ORDER BY id DESC LIMIT 1', [ctx.infus]);
  assert.equal(Number(tit.laju_ml_jam), 35);
  assert.match(tit.alasan, /Laju pompa/);

  // Tolak: tidak pernah masuk flowsheet.
  const duaJam = new Date(Date.now() - 2 * 60 * 60_000);
  await kirimPcd({ hr: 30, spo2: 60 }, { waktu: duaJam });
  const row3 = await queryOne("SELECT id FROM perangkat_observasi WHERE kunjungan_id = ? AND status = 'MENUNGGU' ORDER BY id DESC", [ctx.kid]);
  const sebelum = (await queryOne('SELECT COUNT(*) AS n FROM icu_observasi WHERE kunjungan_id = ?', [ctx.kid])).n;
  r = await api('perawat', 'POST', `/perangkat/antrian/${row3.id}/tolak`, { alasan: 'x' });
  assert.equal(r.status, 422);
  r = await api('perawat', 'POST', `/perangkat/antrian/${row3.id}/tolak`, { alasan: 'Artefak — sensor SpO2 terlepas' });
  assert.equal(r.status, 200);
  assert.equal(r.json.data.status, 'DITOLAK');
  assert.equal((await queryOne('SELECT COUNT(*) AS n FROM icu_observasi WHERE kunjungan_id = ?', [ctx.kid])).n, sebelum);

  // PID-3 berbeda dengan pasien di bed → ditandai, tidak bisa disetujui.
  const tigaJam = new Date(Date.now() - 3 * 60 * 60_000);
  await kirimPcd({ hr: 77 }, { waktu: tigaJam, rm: 'RM-LAIN' });
  const row4 = await queryOne("SELECT id, identitas_cocok, peringatan FROM perangkat_observasi WHERE kunjungan_id = ? AND status = 'MENUNGGU' ORDER BY id DESC", [ctx.kid]);
  assert.equal(Number(row4.identitas_cocok), 0);
  r = await api('perawat', 'POST', `/perangkat/antrian/${row4.id}/setujui`, {});
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /Identitas/);

  // Masa depan & terlalu lama ditolak gateway (AE).
  assert.equal((await kirimPcd({ hr: 70 }, { waktu: new Date(Date.now() + 60 * 60_000) })).kode, 'AE');
  assert.equal((await kirimPcd({ hr: 70 }, { waktu: new Date(Date.now() - 6 * 60 * 60_000) })).kode, 'AE');

  // Kedaluwarsa: antrian MENUNGGU lewat batas → KEDALUWARSA.
  await query("UPDATE perangkat_observasi SET waktu_observasi = NOW() - INTERVAL 5 HOUR WHERE id = ?", [row4.id]);
  const { tandaiKedaluwarsa } = await import('../src/modules/perangkat/perangkat.service.js');
  assert.ok((await tandaiKedaluwarsa()) >= 1);
  assert.equal((await queryOne('SELECT status FROM perangkat_observasi WHERE id = ?', [row4.id])).status, 'KEDALUWARSA');
});

test('E2E peta MDC: 422, 201, 409, hapus', opts, async () => {
  await persiapan();
  let r = await api('admin', 'POST', '/perangkat/peta-mdc', { ref_id: 'SALAH', parameter: 'nadi' });
  assert.equal(r.status, 422);
  r = await api('admin', 'POST', '/perangkat/peta-mdc', { parameter: 'nadi' });
  assert.equal(r.status, 422);
  r = await api('admin', 'POST', '/perangkat/peta-mdc', { ref_id: `MDC_UJI_${T}`, parameter: 'pip', prioritas: 3 });
  assert.equal(r.status, 201);
  ids.peta.push(r.json.data.id);
  r = await api('admin', 'POST', '/perangkat/peta-mdc', { ref_id: `MDC_UJI_${T}`, parameter: 'pip' });
  assert.equal(r.status, 409);
  r = await api('perawat', 'DELETE', `/perangkat/peta-mdc/${ids.peta[0]}`);
  assert.equal(r.status, 403);
  r = await api('admin', 'DELETE', `/perangkat/peta-mdc/${ids.peta[0]}`);
  assert.equal(r.status, 200);
  ids.peta.pop();
});

test('E2E nurse call: titik, webhook (401/422/duplikat/GALAT), DARURAT, aksi petugas, HL7 R40, MQTT, laporan, K04, kedaluwarsa', opts, async () => {
  await persiapan();
  // Titik panggil
  let r = await api('admin', 'POST', '/perangkat/nurse-call/titik', { kode: `${T}-B1`, nama: 'Bed 1', jenis_titik: 'BED' });
  assert.equal(r.status, 422);
  r = await api('admin', 'POST', '/perangkat/nurse-call/titik', { kode: `${T}-B1`, kode_hl7: `${T}^K1^B1`, nama: 'Bed 1', jenis_titik: 'BED', tempat_tidur_id: ctx.bed1 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.unit_id, ctx.unit);
  ids.titik.push(r.json.data.id);
  r = await api('admin', 'POST', '/perangkat/nurse-call/titik', { kode: `${T}-B1`, nama: 'Ganda', jenis_titik: 'BED', tempat_tidur_id: ctx.bed1 });
  assert.equal(r.status, 409);
  r = await api('admin', 'POST', '/perangkat/nurse-call/titik', { kode: `${T}-WC`, nama: 'Kamar mandi K1', jenis_titik: 'TOILET', kamar_id: ctx.kamar });
  assert.equal(r.status, 201);
  ids.titik.push(r.json.data.id);

  const url = base.replace('/api/v1', '');
  const ev = (id, titik, event, extra = {}) => ({ id_event: `${T}-${id}`, titik, event, ...extra });
  // Nonaktif → 503
  await aturIntegrasi('NURSE_CALL', false, {});
  let h = await tiruan.kirimEventNurseCall({ url, token: 'tok', events: [ev('0', `${T}-B1`, 'PANGGIL')] });
  assert.equal(h.status, 503);
  await aturIntegrasi('NURSE_CALL', true, { http_aktif: true, hl7_aktif: true, hl7_peta_jenis: 'CODE_BLUE=DARURAT', target_respon_menit: 5, auto_tutup_jam: 12 }, { token: 'token-uji', hmac_secret: 'hmac-uji' });
  h = await tiruan.kirimEventNurseCall({ url, token: 'salah', events: [ev('1', `${T}-B1`, 'PANGGIL')] });
  assert.equal(h.status, 401);
  h = await tiruan.kirimEventNurseCall({ url, token: 'token-uji', events: [ev('1', `${T}-B1`, 'PANGGIL')] });
  assert.equal(h.status, 401, 'HMAC wajib bila rahasia diisi');
  h = await tiruan.kirimEventNurseCall({ url, token: 'token-uji', hmac: 'hmac-salah', events: [ev('1', `${T}-B1`, 'PANGGIL')] });
  assert.equal(h.status, 401);
  h = await tiruan.kirimEventNurseCall({ url, token: 'token-uji', hmac: 'hmac-uji', events: [ev('1', `${T}-B1`, 'NGAWUR')] });
  assert.equal(h.status, 422);
  h = await tiruan.kirimEventNurseCall({ url, token: 'token-uji', hmac: 'hmac-uji', events: [ev('1', `${T}-B1`, 'PANGGIL'), ev('2', `${T}-TIDAKADA`, 'PANGGIL'), ev('3', `${T}-B1`, 'PANGGIL')] });
  assert.equal(h.status, 200, JSON.stringify(h.json));
  assert.deepEqual(h.json.data.hasil.map((x) => x.hasil), ['DIPROSES', 'GALAT', 'DIABAIKAN']);
  const pid1 = h.json.data.hasil[0].panggilan_id;
  h = await tiruan.kirimEventNurseCall({ url, token: 'token-uji', hmac: 'hmac-uji', events: [ev('1', `${T}-B1`, 'PANGGIL')] });
  assert.equal(h.json.data.hasil[0].hasil, 'DIABAIKAN');
  assert.match(h.json.data.hasil[0].pesan, /duplikat/);
  // Naik ke DARURAT
  h = await tiruan.kirimEventNurseCall({ url, token: 'token-uji', hmac: 'hmac-uji', events: [ev('4', `${T}-B1`, 'DARURAT')] });
  assert.equal(h.json.data.hasil[0].hasil, 'DIPROSES');
  let p = await queryOne('SELECT * FROM nurse_call_panggilan WHERE id = ?', [pid1]);
  assert.equal(p.jenis, 'DARURAT');
  assert.equal(Number(p.kunjungan_id), ctx.kid, 'pasien di bed tercatat');

  // Daftar aktif (pembatasan unit)
  r = await api('perawat', 'GET', '/perangkat/nurse-call/aktif');
  assert.ok(r.json.data.rows.some((x) => x.id === pid1));
  r = await api('lain', 'GET', '/perangkat/nurse-call/aktif');
  assert.ok(!r.json.data.rows.some((x) => x.id === pid1));
  r = await api('kosong', 'GET', '/perangkat/nurse-call/aktif');
  assert.equal(r.status, 403);
  r = await api('lain', 'POST', `/perangkat/nurse-call/panggilan/${pid1}/tanggapi`, {});
  assert.equal(r.status, 403);

  // Hadir lewat perangkat → respon; reset → selesai.
  h = await tiruan.kirimEventNurseCall({ url, token: 'token-uji', hmac: 'hmac-uji', events: [ev('5', `${T}-B1`, 'HADIR', { petugas: 'BADGE-07' }), ev('6', `${T}-B1`, 'RESET')] });
  assert.deepEqual(h.json.data.hasil.map((x) => x.hasil), ['DIPROSES', 'DIPROSES']);
  p = await queryOne('SELECT * FROM nurse_call_panggilan WHERE id = ?', [pid1]);
  assert.equal(p.status, 'SELESAI');
  assert.equal(p.ditutup_oleh, 'PERANGKAT');
  assert.equal(p.petugas_eksternal, 'BADGE-07');
  assert.ok(p.respon_detik != null);

  // Toilet + aksi petugas di SIMRS.
  h = await tiruan.kirimEventNurseCall({ url, token: 'token-uji', hmac: 'hmac-uji', events: [ev('7', `${T}-WC`, 'PANGGIL')] });
  const pid2 = h.json.data.hasil[0].panggilan_id;
  p = await queryOne('SELECT jenis FROM nurse_call_panggilan WHERE id = ?', [pid2]);
  assert.equal(p.jenis, 'TOILET', 'panggilan dari titik kamar mandi bertipe TOILET');
  r = await api('perawat', 'POST', `/perangkat/nurse-call/panggilan/${pid2}/tanggapi`, {});
  assert.equal(r.status, 200);
  assert.equal(r.json.data.status, 'DITANGGAPI');
  r = await api('perawat', 'POST', `/perangkat/nurse-call/panggilan/${pid2}/tanggapi`, {});
  assert.equal(r.status, 409);
  r = await api('perawat', 'POST', `/perangkat/nurse-call/panggilan/${pid2}/batal`, {});
  assert.equal(r.status, 422);
  r = await api('perawat', 'POST', `/perangkat/nurse-call/panggilan/${pid2}/hadir`, {});
  assert.equal(r.json.data.status, 'HADIR');
  r = await api('perawat', 'POST', `/perangkat/nurse-call/panggilan/${pid2}/selesai`, { catatan: 'Dibantu ke kamar mandi' });
  assert.equal(r.json.data.status, 'SELESAI');
  r = await api('perawat', 'POST', `/perangkat/nurse-call/panggilan/${pid2}/selesai`, {});
  assert.equal(r.status, 409);
  r = await api('perawat', 'POST', '/perangkat/nurse-call/panggilan/999999999/hadir', {});
  assert.equal(r.status, 404);

  // HL7 ORU^R40 (IHE PCD-04) lewat MLLP.
  let ack = H.bacaAck(await tiruan.kirimHl7({ port: mllpPort, pesan: tiruan.bangunOruR40({ lokasi: [T, 'K1', 'B1'], alert: 'CODE_BLUE', fase: 'start', controlId: `${T}R1` }) }));
  assert.equal(ack.kode, 'AA', ack.teks);
  p = await queryOne("SELECT * FROM nurse_call_panggilan WHERE titik_id = ? AND status = 'AKTIF'", [ids.titik[0]]);
  assert.equal(p.jenis, 'DARURAT');
  assert.equal(p.sumber, 'HL7');
  ack = H.bacaAck(await tiruan.kirimHl7({ port: mllpPort, pesan: tiruan.bangunOruR40({ lokasi: [T, 'K1', 'B1'], fase: 'end', controlId: `${T}R2` }) }));
  assert.equal(ack.kode, 'AA');
  assert.equal((await queryOne('SELECT status FROM nurse_call_panggilan WHERE id = ?', [p.id])).status, 'SELESAI');
  ack = H.bacaAck(await tiruan.kirimHl7({ port: mllpPort, pesan: tiruan.bangunOruR40({ lokasi: ['X', 'Y', 'Z'], controlId: `${T}R3` }) }));
  assert.equal(ack.kode, 'AE');

  // MQTT (klien bawaan ↔ broker tiruan berkredensial).
  const broker = await tiruan.brokerMqttTiruan({ username: 'nc', password: 'pw' });
  const modul = await import('../src/modules/perangkat/module.js');
  try {
    await aturIntegrasi(
      'NURSE_CALL',
      true,
      { http_aktif: true, hl7_aktif: true, mqtt_aktif: true, mqtt_url: `mqtt://127.0.0.1:${broker.port}`, mqtt_topik: `${T}/nc/#`, mqtt_client_id: T, mqtt_username: 'nc', target_respon_menit: 5 },
      { token: 'token-uji', hmac_secret: 'hmac-uji', mqtt_password: 'pw' },
    );
    await modul.sinkronMqtt();
    for (let i = 0; i < 50 && !modul.statusMqtt().terhubung; i++) await new Promise((res) => setTimeout(res, 50));
    assert.equal(modul.statusMqtt().terhubung, true, JSON.stringify(modul.statusMqtt()));
    assert.equal(broker.publish(`${T}/nc/b1`, JSON.stringify({ id_event: `${T}-M1`, titik: `${T}-B1`, event: 'PANGGIL' })), 1);
    broker.publish(`${T}/nc/b1`, 'bukan json');
    let pm = null;
    for (let i = 0; i < 50 && !pm; i++) {
      pm = await queryOne("SELECT * FROM nurse_call_panggilan WHERE titik_id = ? AND sumber = 'MQTT' AND status = 'AKTIF'", [ids.titik[0]]);
      if (!pm) await new Promise((res) => setTimeout(res, 50));
    }
    assert.ok(pm, 'panggilan dari MQTT tercatat');
    assert.ok(broker.puback.length >= 1, 'QoS 1 dibalas PUBACK');
    ctx.pidMqtt = pm.id;
  } finally {
    await modul.hentikanMqtt();
    await broker.tutup();
  }

  // Penutupan otomatis: panggilan tanpa kehadiran > batas jam → KEDALUWARSA.
  await query('UPDATE nurse_call_panggilan SET dipanggil_at = NOW() - INTERVAL 13 HOUR WHERE id = ?', [ctx.pidMqtt]);
  const N = await import('../src/modules/perangkat/nurse-call.service.js');
  await N.tutupKedaluwarsa();
  assert.equal((await queryOne('SELECT status FROM nurse_call_panggilan WHERE id = ?', [ctx.pidMqtt])).status, 'KEDALUWARSA');

  // Laporan & K04.
  r = await api('perawat', 'GET', '/perangkat/nurse-call/laporan');
  assert.equal(r.status, 403);
  const hari = lokal(new Date()).slice(0, 10);
  const kemarin = lokal(new Date(Date.now() - 86_400_000)).slice(0, 10);
  r = await api('admin', 'GET', `/perangkat/nurse-call/laporan?dari=${kemarin}&sampai=${hari}&unit_id=${ctx.unit}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const u = r.json.data.per_unit.find((x) => x.unit_id === ctx.unit);
  assert.equal(u.jumlah, 4);
  assert.equal(u.ditangani, 3);
  assert.equal(u.tidak_tertangani, 1);
  assert.equal(u.toilet, 1);
  assert.ok(r.json.data.per_shift.length >= 1);
  assert.equal(r.json.data.target_respon_detik, 300);
  r = await api('admin', 'GET', `/perangkat/nurse-call/laporan?dari=${hari}&sampai=${kemarin}`);
  assert.equal(r.status, 400);
  r = await api('admin', 'GET', `/perangkat/nurse-call/cakupan-k04?unit_id=${ctx.unit}`);
  const kmr = r.json.data.kamar.find((x) => x.kamar_id === ctx.kamar);
  assert.deepEqual([kmr.jumlah_tt, kmr.tt_bertitik, kmr.tt_berfungsi, kmr.lengkap], [2, 1, 1, false]);
  assert.deepEqual(kmr.tt_tanpa_titik, ['B2']);
  r = await api('admin', 'GET', `/perangkat/nurse-call/panggilan?dari=${kemarin}&sampai=${hari}&unit_id=${ctx.unit}`);
  assert.equal(r.json.meta.total, 4);

  // Titik yang punya riwayat tidak bisa dihapus.
  r = await api('admin', 'DELETE', `/perangkat/nurse-call/titik/${ids.titik[0]}`);
  assert.equal(r.status, 409);
});

after(async () => {
  if (!dbOk) return pool.end();
  try {
    const del = (sql, p) => query(sql, p).catch((e) => console.error('[cleanup]', e.message));
    if (siap) {
      const kid = ids.kunjungan.length ? ids.kunjungan : [0];
      const titik = ids.titik.length ? ids.titik : [0];
      await del('DELETE FROM nurse_call_panggilan WHERE titik_id IN (?)', [titik]);
      await del('DELETE FROM nurse_call_event WHERE titik_kode LIKE ? OR id_eksternal LIKE ? OR remote LIKE ?', [`${T}%`, `${T}%`, `mqtt:${T}%`]);
      await del('DELETE FROM nurse_call_titik WHERE id IN (?)', [titik]);
      await del('DELETE FROM perangkat_observasi WHERE kunjungan_id IN (?)', [kid]);
      await del('DELETE FROM icu_infus_titrasi WHERE infus_id IN (SELECT id FROM icu_infus WHERE kunjungan_id IN (?))', [kid]);
      await del('DELETE FROM icu_infus WHERE kunjungan_id IN (?)', [kid]);
      await del('DELETE FROM icu_observasi WHERE kunjungan_id IN (?)', [kid]);
      await del('DELETE FROM tanda_vital WHERE kunjungan_id IN (?)', [kid]);
      await del('DELETE FROM perangkat_medis WHERE kode LIKE ?', [`${T}%`]);
      if (ids.peta.length) await del('DELETE FROM perangkat_peta_mdc WHERE id IN (?)', [ids.peta]);
      await del("DELETE FROM hl7_pesan WHERE pengirim LIKE 'GATEWAY_TIRUAN%' OR pengirim LIKE 'NURSECALL_TIRUAN%' OR control_id LIKE ?", [`${T}%`]);
      await del('UPDATE tempat_tidur SET kunjungan_id = NULL WHERE kunjungan_id IN (?)', [kid]);
      await del('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?)', [kid]);
      await del('DELETE FROM satusehat_antrian WHERE kunjungan_id IN (?)', [kid]);
      await del('DELETE FROM kunjungan WHERE id IN (?)', [kid]);
      if (ids.pasien.length) await del('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
      if (ids.bed.length) await del('DELETE FROM tempat_tidur WHERE id IN (?)', [ids.bed]);
      if (ids.kamar.length) await del('DELETE FROM kamar WHERE id IN (?)', [ids.kamar]);
      if (ids.unit.length) await del('DELETE FROM unit WHERE id IN (?)', [ids.unit]);
      if (ids.pengguna.length) await del('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
      if (ids.peran.length) await del('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
      // Kembalikan konfigurasi integrasi semula.
      await del("DELETE FROM integrasi WHERE kode IN ('PERANGKAT_MEDIS','NURSE_CALL')");
      for (const r of integrasiLama) {
        await del('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [r.kode, r.aktif, r.mode, typeof r.konfigurasi === 'string' ? r.konfigurasi : JSON.stringify(r.konfigurasi), r.rahasia]);
      }
      invalidateIntegrasi();
    }
  } finally {
    if (mllp) await new Promise((r) => mllp.close(() => r()));
    if (server) await new Promise((r) => server.close(() => r()));
    const { tutupPekerja } = await import('../src/core/pekerja.js');
    await tutupPekerja().catch(() => {});
    await pool.end();
  }
});
