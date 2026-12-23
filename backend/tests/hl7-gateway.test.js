/**
 * Uji GATEWAY HL7 v2 / ASTM (P2-09, modules/hl7).
 *
 *  1. Fungsi murni: escape/unescape, parser & penomoran field, ORM^O01 lab & radiologi (ACSN di
 *     OBR-18) yang LOLOS validator independen server tiruan (scripts/mock-integrasi/validasi.js),
 *     ACK, ORU, penyamaran PID, bingkai MLLP, checksum & mesin status ASTM E1381, parser E1394,
 *     penjaga host (anti SSRF).
 *  2. E2E terhadap DATABASE UJI + server tiruan sungguhan (spawn scripts/mock-integrasi/server.js
 *     --mllp 0): order lab diterima → ORM NW sampai di tiruan (format valid, ACK AA) → ORU^R01 lewat
 *     MLLP masuk ke hasil_lab (flag dihitung server, status DIPROSES) → duplikat control id; order
 *     radiologi → ORM ke broker MWL dengan ACSN → imaging_pantau.mwl_status TERKIRIM → ORU laporan
 *     → hasil_teks → batal → ORM CA; ASTM E1381 → hasil_lab; tiruan menolak (AE) → DITOLAK;
 *     endpoint (validasi, izin 403, happy path).
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/hl7-gateway.test.js
 *
 * Bagian E2E dilewati bila DB tidak terjangkau, migrasi 611/614 belum ada, atau DB_PORT=3306.
 * Data uji berawalan "UJIH7" dan dibersihkan di akhir; konfigurasi HL7_GATEWAY dipulihkan.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const H = await import('../src/modules/hl7/hl7.js');
const M = await import('../src/modules/hl7/mllp.js');
const A = await import('../src/modules/hl7/astm.js');
const V = await import('../scripts/mock-integrasi/validasi.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM hl7_pesan LIMIT 1');
    await queryOne('SELECT 1 FROM imaging_pantau LIMIT 1');
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 611 & 614 tidak tersedia' };

// =============================================================================
// FUNGSI MURNI
// =============================================================================
test('Escape HL7: | ^ & ~ \\ di-escape dan kembali utuh; \\.br\\ jadi baris baru', () => {
  const s = 'A|B^C&D~E\\F';
  const e = H.escapeHl7(s);
  assert.equal(e, 'A\\F\\B\\S\\C\\T\\D\\R\\E\\E\\F');
  assert.equal(H.unescapeHl7(e), s);
  assert.equal(H.unescapeHl7('baris1\\.br\\baris2'), 'baris1\nbaris2');
  assert.equal(H.escapeHl7('a\r\nb'), 'a b', 'CR/LF di nilai tidak boleh memecah segmen');
  assert.equal(H.unescapeHl7('x\\H\\tebal\\N\\y'), 'xtebaly', 'escape format tak dikenal dibuang');
});

test('Parser HL7: penomoran field MSH & segmen lain, komponen, repetisi', () => {
  const msg = H.parseHl7('MSH|^~\\&|LIS|LAB|SIMRS|RS|20261106101500||ORU^R01|C1|P|2.3.1\rPID|1||RM001^^^RS^MR~X9^^^Y||BUDI^SANTOSO\rOBX|1|NM|GLU^Glukosa^L||105|mg/dL|70-110|N|||F\r');
  const msh = H.segmen(msg, 'MSH');
  assert.equal(H.nilai(msh, 3), 'LIS');
  assert.equal(H.nilai(msh, 9, 1), 'ORU');
  assert.equal(H.nilai(msh, 9, 2), 'R01');
  assert.equal(H.nilai(msh, 10), 'C1');
  assert.equal(H.nilai(msh, 12), '2.3.1');
  const pid = H.segmen(msg, 'PID');
  assert.equal(H.nilai(pid, 3, 1), 'RM001');
  assert.equal(H.nilai(pid, 3, 1, 1), 'X9');
  assert.equal(H.nilai(pid, 5, 2), 'SANTOSO');
  assert.throws(() => H.parseHl7('PID|1'), /MSH/);
});

const dasarOrm = {
  kontrol: 'NW',
  controlId: 'OUJI0001',
  sendingApp: 'SIMRS',
  sendingFacility: 'RSUJI',
  pasien: { no_rm: '00012345', nama: "Siti^Aminah|O'Neil", tanggal_lahir: '1980-05-17', jenis_kelamin: 'P' },
  kunjungan: { no_registrasi: 'RJ-20261106-0001', jenis: 'RJ', unit_kode: 'PDL', unit_nama: 'Poli Penyakit Dalam' },
  order: { no_order: 'LAB2611060001', prioritas: 'CITO', waktu_order: '2026-11-06 08:15:00', diagnosa_klinis: 'DM tipe 2', dokter_kode: 'D001', dokter_nama: 'dr. Andi, Sp.PD' },
};

test('ORM^O01 lab: ORC NW + OBR per pemeriksaan (LOINC), lolos validator server tiruan', () => {
  const t = H.bangunOrm({ ...dasarOrm, tujuan: 'LIS', receivingApp: 'LIS', items: [{ id: 1, kode: 'GDS', nama: 'Gula Darah Sewaktu', loinc: '2345-7' }, { id: 2, kode: 'HB', nama: 'Hemoglobin' }] });
  assert.ok(!t.includes('\n') && t.endsWith('\r'), 'segmen dipisah CR');
  const { masalah, info } = V.cekPesanHl7(t);
  assert.deepEqual(masalah, []);
  assert.equal(info.tipe, 'ORM^O01');
  assert.deepEqual(info.kontrol, ['NW', 'NW']);
  assert.equal(info.radiologi, false);
  const msg = H.parseHl7(t);
  const pid = H.segmen(msg, 'PID');
  assert.equal(H.nilai(pid, 5, 1), "Siti^Aminah|O'Neil", 'nama dengan karakter pemisah di-escape');
  assert.equal(H.nilai(pid, 7), '19800517');
  assert.equal(H.nilai(pid, 8), 'F');
  const obr = H.semuaSegmen(msg, 'OBR');
  assert.equal(H.nilai(obr[0], 2, 1), 'LAB2611060001');
  assert.equal(H.nilai(obr[0], 4, 1), '2345-7');
  assert.equal(H.nilai(obr[0], 4, 3), 'LN');
  assert.equal(H.nilai(obr[1], 4, 1), 'HB');
  assert.equal(H.nilai(obr[0], 5), 'S', 'CITO → prioritas S (stat)');
  assert.equal(H.nilai(H.segmen(msg, 'PV1'), 19), 'RJ-20261106-0001');
});

test('ORM^O01 radiologi: ACSN di OBR-18/19/20, modalitas OBR-24 (IHE RAD-4); CA untuk batal', () => {
  const o = { ...dasarOrm, tujuan: 'RIS', receivingApp: 'MWL', order: { ...dasarOrm.order, no_order: 'RAD2611060007', prioritas: 'RUTIN' } };
  const t = H.bangunOrm({ ...o, items: [{ id: 9, kode: 'THX-PA', nama: 'Thorax PA', acsn: 'RAD261106000009', modalitas: 'CR' }] });
  const { masalah, info } = V.cekPesanHl7(t);
  assert.deepEqual(masalah, []);
  assert.equal(info.radiologi, true);
  assert.deepEqual(info.acsn, ['RAD261106000009']);
  const obr = H.segmen(H.parseHl7(t), 'OBR');
  assert.equal(H.nilai(obr, 18), 'RAD261106000009');
  assert.equal(H.nilai(obr, 19), 'RAD261106000009');
  assert.equal(H.nilai(obr, 24), 'CR');
  const ca = H.bangunOrm({ ...o, kontrol: 'CA', items: [{ id: 9, kode: 'THX-PA', nama: 'Thorax PA', acsn: 'RAD261106000009', modalitas: 'CR' }] });
  assert.deepEqual(V.cekPesanHl7(ca).info.kontrol, ['CA']);
  // Validator menolak ACSN > 16 karakter (VR SH DICOM).
  const salah = H.bangunOrm({ ...o, items: [{ id: 9, kode: 'X', nama: 'X', acsn: 'ACSN-TERLALU-PANJANG-1', modalitas: 'CR' }] });
  assert.ok(V.cekPesanHl7(salah).masalah.some((m) => /OBR\[0\]-18/.test(m)));
});

test('ACK: dibangun dari MSH asal (MSA-2 = control id asal) dan dibaca kembali', () => {
  const asal = H.parseHl7('MSH|^~\\&|LIS|LAB|SIMRS|RS|20261106101500||ORU^R01|ABC123|P|2.5.1\r');
  const ack = H.bangunAck(H.segmen(asal, 'MSH'), 'AE', 'Order X tidak ditemukan', { controlId: 'A1' });
  const b = H.bacaAck(ack);
  assert.equal(b.kode, 'AE');
  assert.equal(b.controlId, 'ABC123');
  assert.match(b.teks, /tidak ditemukan/);
  const msh = H.segmen(H.parseHl7(ack), 'MSH');
  assert.equal(H.nilai(msh, 9, 1), 'ACK');
  assert.equal(H.nilai(msh, 5), 'LIS', 'MSH-5 = pengirim asal');
  assert.equal(H.nilai(msh, 12), '2.5.1', 'versi mengikuti pesan asal');
  assert.throws(() => H.bacaAck('MSH|^~\\&|X|Y\r'), /MSA/);
});

test('ORU^R01: OBX per OBR, teks FT multi-repetisi & \\.br\\', () => {
  const g = H.bacaOru(H.parseHl7(
    'MSH|^~\\&|RIS|RAD|SIMRS|RS|20261106||ORU^R01|R9|P|2.3.1\rOBR|1|RAD1^SIMRS||THX^Thorax||||||||||||||ACSN01\rOBX|1|FT|GDT^Temuan||Cor tidak membesar\\.br\\Pulmo bersih~Sinus baik||||||F\rOBX|2|TX|IMP^Impression||Normal||||||F\r',
  ));
  assert.equal(g.length, 1);
  assert.equal(g[0].no_order, 'RAD1');
  assert.equal(g[0].acsn, 'ACSN01');
  assert.equal(g[0].obx[0].nilai, 'Cor tidak membesar\nPulmo bersih\nSinus baik');
  assert.equal(g[0].obx[1].kode, 'IMP');
});

test('Penyamaran log: nama, tgl lahir, alamat, telepon, NIK disamarkan; No. RM tetap', () => {
  const t = 'MSH|^~\\&|SIMRS|RS|LIS|LAB|20261106||ORM^O01|C1|P|2.3.1\rPID|1||00012345^^^RS^MR||BUDI^SANTOSO||19800517|M|||Jl. Mawar 5||0812345||||||3171011705800001\rNK1|1|SANTOSO^SRI|IBU\r';
  const s = H.samarkanHl7(t);
  assert.ok(s.includes('00012345'));
  for (const x of ['BUDI', '19800517', 'Mawar', '0812345', '3171011705800001', 'SRI']) assert.ok(!s.includes(x), `${x} harus tersamar`);
  assert.ok(H.samarkanHl7('PID|rusak BUDI').includes('***'));
  assert.ok(H.samarkanHl7(`MSH|^~\\&|A\r${'OBX|1|TX|X||'.padEnd(20_000, 'a')}`).endsWith('[dipotong]'));
});

test('MLLP: bingkai VT…FS CR; pesan terpotong/tergabung; batas ukuran', () => {
  const b = M.bingkaiMllp('MSH|A\r');
  assert.equal(b[0], 0x0b);
  assert.deepEqual([...b.subarray(-2)], [0x1c, 0x0d]);
  const p = new M.PenguraiMllp(1000);
  const gabung = Buffer.concat([Buffer.from('sampah'), M.bingkaiMllp('P1'), M.bingkaiMllp('P2')]);
  assert.deepEqual(p.push(gabung.subarray(0, 8)), []);
  assert.deepEqual(p.push(gabung.subarray(8)), ['P1', 'P2']);
  const kecil = new M.PenguraiMllp(10);
  assert.throws(() => kecil.push(Buffer.concat([Buffer.from([0x0b]), Buffer.alloc(50, 0x41)])), /batas/);
});

test('Penjaga host HL7: metadata/0.0.0.0 & port < 1024 ditolak, LAN diizinkan', async () => {
  await assert.rejects(M.periksaTujuan('169.254.169.254', 2575), /terlarang/);
  await assert.rejects(M.periksaTujuan('0.0.0.0', 2575), /terlarang/);
  await assert.rejects(M.periksaTujuan('10.0.0.5', 22), /1024/);
  await assert.rejects(M.periksaTujuan('http://x', 2575), /tidak valid/);
  assert.deepEqual(await M.periksaTujuan('192.168.10.20', 2575), { host: '192.168.10.20', port: 2575 });
  // Port tertutup → galat jaringan yang jelas (bukan menggantung).
  const srv = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const port = srv.address().port;
  await new Promise((r) => srv.close(r));
  await assert.rejects(M.kirimMllp({ host: '127.0.0.1', port, pesan: 'MSH|x', timeoutMs: 2000 }), /gagal|ditutup/);
});

const ETX = String.fromCharCode(3);
test('ASTM E1381: checksum, ENQ/ACK, bingkai ETB+ETX, NAK checksum salah, EOT → transmisi utuh', () => {
  assert.equal(A.checksumAstm(`1A${ETX}`), ((0x31 + 0x41 + 0x03) % 256).toString(16).toUpperCase());
  const r = new A.PenerimaAstm();
  assert.deepEqual(r.terima(Buffer.from([A.ENQ])).balas.map((b) => b[0]), [A.ACK]);
  // Rekaman R dipecah 2 bingkai (ETB lalu ETX).
  const f1 = A.bingkaiAstm(1, 'H|\\^&|||XN-550\r', true);
  const f2 = A.bingkaiAstm(2, 'R|1|^^^GL', false);
  const f3 = A.bingkaiAstm(3, 'U|105|mg/dL\r', true);
  const rusak = Buffer.from(A.bingkaiAstm(4, 'L|1|N\r', true));
  rusak[rusak.length - 4] = rusak[rusak.length - 4] === 0x46 ? 0x45 : 0x46; // checksum salah
  const out = r.terima(Buffer.concat([f1, f2, f3, rusak]));
  assert.deepEqual(out.balas.map((b) => b[0]), [A.ACK, A.ACK, A.ACK, A.NAK]);
  const ulang = r.terima(A.bingkaiAstm(4, 'L|1|N\r', true));
  assert.deepEqual(ulang.balas.map((b) => b[0]), [A.ACK]);
  const akhir = r.terima(Buffer.from([A.EOT]));
  assert.equal(akhir.pesan.length, 1);
  assert.equal(akhir.pesan[0], 'H|\\^&|||XN-550\rR|1|^^^GLU|105|mg/dL\rL|1|N\r');
});

test('ASTM E1394: H/P/O/R → order (O-3 = no. order) & hasil (R-3 ^^^kode); P tersamar', () => {
  const t = 'H|\\^&|||COBAS^1.0\rP|1||RM1||WATI^SRI||19700101|F\rO|1|LAB2611060001||^^^GLU\\^^^CHOL|R\rR|1|^^^GLU|250|mg/dL||H||F\rR|2|^^^CHOL|190|mg/dL||N||F\rL|1|N\r';
  const p = A.parseAstm(t);
  assert.equal(p.pengirim, 'COBAS');
  assert.equal(p.order[0].no_order, 'LAB2611060001');
  assert.deepEqual(p.order[0].kode, ['GLU', 'CHOL']);
  assert.deepEqual(p.order[0].hasil[0], { kode_parameter: 'GLU', nilai: '250', satuan: 'mg/dL', flag: 'H' });
  const s = A.samarkanAstm(t);
  assert.ok(!s.includes('WATI') && !s.includes('19700101') && s.includes('RM1'));
  assert.throws(() => A.parseAstm('R|1|^^^X|1'), /header/);
});

// =============================================================================
// E2E
// =============================================================================
const RUN = `UJIH7${Date.now().toString(36).slice(-5).toUpperCase()}`;
const ids = { kunjungan: [], pasien: [], peran: [], pengguna: [], order: [], layananUbah: [] };
let server;
let base;
const cookies = {};
let mock;
let mockHttp;
let mockMllp;
let cfgLama;
let svc;
let P;
let siapP = null;

const token = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi ?? 0, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;

async function mulaiMock() {
  mock = spawn(process.execPath, ['scripts/mock-integrasi/server.js', '--port', '0', '--smtp', '0', '--mllp', '0'], { cwd: ROOT, env: { ...process.env, MOCK_LOG: '' } });
  await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error(`server tiruan tidak siap: ${buf}`)), 15_000);
    mock.stdout.on('data', (d) => {
      buf += d;
      const m = /SIAP http=(\d+) smtp=\d+ mllp=(\d+)/.exec(buf);
      if (m) {
        clearTimeout(t);
        mockHttp = `http://127.0.0.1:${m[1]}`;
        mockMllp = Number(m[2]);
        resolve();
      }
    });
    mock.on('exit', (c) => reject(new Error(`server tiruan berhenti (${c}): ${buf}`)));
  });
}
const logMock = async (layanan) => (await fetch(`${mockHttp}/__log?layanan=${layanan}`)).json();

async function setup() {
  svc = await import('../src/modules/hl7/hl7.service.js');
  P = await import('../src/modules/penunjang/penunjang.service.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const { createApp } = await import('../src/app.js');
  await mulaiMock();
  cfgLama = await queryOne("SELECT * FROM integrasi WHERE kode = 'HL7_GATEWAY'");
  const konfigurasi = { lis_host: '127.0.0.1', lis_port: mockMllp, ris_host: '127.0.0.1', ris_port: mockMllp, sending_app: 'SIMRS', sending_facility: 'RSUJI', lis_app: 'LIS', ris_app: 'MWL', timeout_ms: 5000 };
  await query(
    "INSERT INTO integrasi (kode, aktif, mode, konfigurasi) VALUES ('HL7_GATEWAY', 1, 'DEV', ?) ON DUPLICATE KEY UPDATE aktif = 1, mode = 'DEV', konfigurasi = VALUES(konfigurasi)",
    [JSON.stringify(konfigurasi)],
  );
  invalidateIntegrasi('HL7_GATEWAY');

  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  ids.admin = admin.id;
  cookies.admin = token(admin);
  const peran = await query("INSERT INTO peran (kode, nama, level, izin) VALUES (?, 'Uji tanpa HL7', 40, ?)", [RUN, JSON.stringify(['dashboard.lihat', 'lab.lihat'])]);
  ids.peran.push(peran.insertId);
  const staf = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'Staf Uji HL7', 'x', ?)", [RUN.toLowerCase(), peran.insertId]);
  ids.pengguna.push(staf.insertId);
  cookies.staf = token({ id: staf.insertId, token_versi: 0 });

  // Master yang sudah ada di seed: unit LAB/RADIOLOGI/POLI, pemeriksaan lab ber-parameter angka, pemeriksaan radiologi.
  ids.unitLab = (await queryOne("SELECT id FROM unit WHERE jenis = 'LAB' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.unitRad = (await queryOne("SELECT id FROM unit WHERE jenis = 'RADIOLOGI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.poli = (await queryOne("SELECT id FROM unit WHERE jenis = 'POLI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  const lab = await queryOne(
    `SELECT l.id, lp.kode, lp.id AS param_id FROM layanan l JOIN lab_parameter lp ON lp.layanan_id = l.id AND lp.aktif = 1 AND lp.tipe_hasil = 'ANGKA'
      WHERE l.kategori = 'LAB' AND l.aktif = 1 AND l.deleted_at IS NULL AND lp.rujukan_max IS NOT NULL ORDER BY l.id, lp.urutan LIMIT 1`,
  );
  ids.layananLab = lab.id;
  ids.paramKode = lab.kode;
  ids.paramId = lab.param_id;
  const rad = await queryOne("SELECT id, dicom_modalitas FROM layanan WHERE kategori = 'RADIOLOGI' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1");
  ids.layananRad = rad.id;
  ids.layananUbah.push({ id: rad.id, dicom: rad.dicom_modalitas });
  await query("UPDATE layanan SET dicom_modalitas = 'CR' WHERE id = ?", [rad.id]);
  const penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  const pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'SRI WAHYUNI UJIHL', 'P', '1979-04-02')", [RUN.slice(-8)])).insertId;
  ids.pasien.push(pasien);
  ids.kunjungan.push(
    (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', NOW())", [`${RUN}-1`, pasien, ids.poli, penjamin])).insertId,
  );
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (siapP ??= setup());

const api = (siapa, method, p, body) =>
  fetch(`${base}${p}`, { method, headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));

async function tunggu(fn, label, ms = 8000) {
  const batas = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > batas) throw new Error(`Menunggu terlalu lama: ${label}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function orderBaru(jenis) {
  const user = { id: ids.admin, nakesId: null };
  const o = await P.createOrder({ kunjungan_id: ids.kunjungan[0], jenis, unit_tujuan_id: jenis === 'LAB' ? ids.unitLab : ids.unitRad, items: [jenis === 'LAB' ? ids.layananLab : ids.layananRad], prioritas: 'RUTIN' }, user);
  ids.order.push(o.id);
  await P.terimaOrder(o.id, user);
  return o;
}

after(async () => {
  try {
    if (dbOk && siapP) {
      const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
      const kids = ids.kunjungan.length ? ids.kunjungan : [0];
      const ord = ids.order.length ? ids.order : [0];
      await query("DELETE FROM hl7_pesan WHERE order_id IN (?) OR control_id LIKE ? OR pengirim LIKE 'UJIH7%'", [ord, `${RUN}%`]);
      await query('DELETE FROM order_penunjang WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM tindakan WHERE kunjungan_id IN (?)', [kids]);
      await query('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?) OR pasien_id IN (?)', [kids, ids.pasien.length ? ids.pasien : [0]]).catch(() => null);
      await query('DELETE FROM kunjungan WHERE id IN (?)', [kids]);
      await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien.length ? ids.pasien : [0]]);
      if (ids.pengguna.length) await query('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
      if (ids.peran.length) await query('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
      for (const l of ids.layananUbah) await query('UPDATE layanan SET dicom_modalitas = ? WHERE id = ?', [l.dicom ?? null, l.id]);
      if (cfgLama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ? WHERE kode = ?', [cfgLama.aktif, cfgLama.mode, JSON.stringify(cfgLama.konfigurasi), 'HL7_GATEWAY']);
      else await query("DELETE FROM integrasi WHERE kode = 'HL7_GATEWAY'");
      invalidateIntegrasi('HL7_GATEWAY');
      await svc?.hentikanPendengar();
    }
  } finally {
    mock?.kill();
    server?.close();
    await pool.end();
  }
});

test('E2E lab: order diterima → ORM^O01 NW sampai di tiruan (format valid, ACK AA) → ORU^R01 MLLP → hasil_lab', opts, async () => {
  await siap();
  const o = await orderBaru('LAB');
  const row = await tunggu(() => queryOne("SELECT * FROM hl7_pesan WHERE order_id = ? AND arah = 'KELUAR' AND status NOT IN ('PENDING','PROSES')", [o.id]), 'ORM lab terkirim');
  assert.equal(row.status, 'TERKIRIM', row.error ?? '');
  assert.equal(row.ack_code, 'AA');
  assert.equal(row.tujuan, 'LIS');
  assert.ok(!row.payload.includes('SRI WAHYUNI'), 'payload log tersamar');
  assert.ok(row.payload.includes(RUN.slice(-8)), 'No. RM tetap ada di log');
  const rek = (await logMock('HL7_LIS')).filter((r) => r.body.control_id === row.control_id);
  assert.equal(rek.length, 1, 'pesan sampai di server tiruan');
  assert.deepEqual(rek[0].masalah, [], `format ORM: ${rek[0].masalah.join('; ')}`);
  assert.deepEqual(rek[0].body.kontrol, ['NW']);
  assert.match(rek[0].body.pesan, new RegExp(`OBR\\|1\\|${o.no_order}`));

  // Hasil masuk lewat pendengar MLLP sungguhan (port acak).
  const srv = M.buatServerMllp({ onPesan: svc.terimaHl7 });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const oru = (cid, nilai) =>
    `MSH|^~\\&|${RUN}LIS|LAB|SIMRS|RSUJI|20261106101500||ORU^R01|${RUN}${cid}|P|2.3.1\rPID|1||${RUN.slice(-8)}^^^RS^MR\rOBR|1|${o.no_order}^SIMRS||X\rOBX|1|NM|${ids.paramKode}^Param^L||${nilai}|u||H|||F\rOBX|2|NM|TIDAKADA^X^L||1|||||F\r`;
  try {
    const ack = H.bacaAck(await M.kirimMllp({ host: '127.0.0.1', port, pesan: oru('A', '99999'), timeoutMs: 5000 }));
    assert.equal(ack.kode, 'AA', ack.teks);
    assert.equal(ack.controlId, `${RUN}A`);
    const h = await queryOne('SELECT h.nilai, h.flag, h.catatan FROM hasil_lab h JOIN order_penunjang_item i ON i.id = h.order_item_id WHERE i.order_id = ? AND h.parameter_id = ?', [o.id, ids.paramId]);
    assert.equal(h.nilai, '99999');
    assert.ok(['H', 'HH'].includes(h.flag), 'flag dihitung server');
    assert.match(h.catatan, /^HL7: /);
    assert.equal((await queryOne('SELECT status FROM order_penunjang WHERE id = ?', [o.id])).status, 'DIPROSES', 'tetap menunggu validasi');
    const masuk = await queryOne("SELECT * FROM hl7_pesan WHERE arah = 'MASUK' AND control_id = ?", [`${RUN}A`]);
    assert.equal(masuk.status, 'DITERIMA');
    assert.equal(masuk.order_id, o.id);
    assert.equal(masuk.jumlah_hasil, 1);
    // Duplikat control id → AA tanpa memproses ulang.
    const dup = H.bacaAck(await M.kirimMllp({ host: '127.0.0.1', port, pesan: oru('A', '1'), timeoutMs: 5000 }));
    assert.equal(dup.kode, 'AA');
    assert.match(dup.teks, /Duplikat/);
    assert.equal((await queryOne('SELECT h.nilai FROM hasil_lab h JOIN order_penunjang_item i ON i.id = h.order_item_id WHERE i.order_id = ? AND h.parameter_id = ?', [o.id, ids.paramId])).nilai, '99999');
    // Order tak dikenal → AE; tipe tak didukung → AR; sampah → AR.
    const ae = H.bacaAck(await M.kirimMllp({ host: '127.0.0.1', port, pesan: oru('B', '1').replace(o.no_order, 'TIDAKADA-999'), timeoutMs: 5000 }));
    assert.equal(ae.kode, 'AE');
    assert.match(ae.teks, /tidak ditemukan/);
    const ar = H.bacaAck(await M.kirimMllp({ host: '127.0.0.1', port, pesan: `MSH|^~\\&|${RUN}LIS|LAB|SIMRS|RS|20261106||ADT^A01|${RUN}C|P|2.3.1\r`, timeoutMs: 5000 }));
    assert.equal(ar.kode, 'AR');
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('E2E radiologi: ACSN siap → ORM ke broker MWL (OBR-18) → imaging_pantau TERKIRIM → ORU laporan → batal → ORM CA', opts, async () => {
  await siap();
  const { emitEvent } = await import('../src/core/events.js');
  const o = await orderBaru('RADIOLOGI');
  const item = await queryOne('SELECT id FROM order_penunjang_item WHERE order_id = ?', [o.id]);
  // ACSN dibuat modul imaging SATUSEHAT (P1-04) bila sudah terpasang; bila belum, disiapkan di sini.
  await new Promise((r) => setTimeout(r, 400));
  let acsn = (await queryOne('SELECT acsn FROM order_penunjang_item WHERE id = ?', [item.id])).acsn;
  if (!acsn) {
    acsn = `U${Date.now().toString().slice(-12)}`;
    await query('UPDATE order_penunjang_item SET acsn = ? WHERE id = ?', [acsn, item.id]);
    await query("INSERT IGNORE INTO imaging_pantau (order_item_id, order_id, kunjungan_id, acsn, modalitas) VALUES (?, ?, ?, ?, 'CR')", [item.id, o.id, ids.kunjungan[0], acsn]);
    emitEvent('imaging.acsn_siap', { orderId: o.id, kunjunganId: ids.kunjungan[0] });
  }
  const row = await tunggu(() => queryOne("SELECT * FROM hl7_pesan WHERE order_id = ? AND arah = 'KELUAR' AND kontrol = 'NW' AND status NOT IN ('PENDING','PROSES')", [o.id]), 'ORM radiologi terkirim');
  assert.equal(row.status, 'TERKIRIM', row.error ?? '');
  assert.equal(row.tujuan, 'RIS');
  const rek = (await logMock('HL7_RIS')).find((r) => r.body.control_id === row.control_id);
  assert.ok(rek, 'pesan sampai di tiruan sebagai HL7_RIS');
  assert.deepEqual(rek.masalah, []);
  assert.deepEqual(rek.body.acsn, [acsn]);
  const pantau = await tunggu(() => queryOne("SELECT mwl_status, mwl_terkirim_at FROM imaging_pantau WHERE order_item_id = ? AND mwl_status = 'TERKIRIM'", [item.id]), 'mwl_status TERKIRIM');
  assert.ok(pantau.mwl_terkirim_at);

  // Laporan radiologi (ORU) → hasil_teks & kesan item yang ACSN-nya cocok.
  const ack = H.bacaAck(await svc.terimaHl7(`MSH|^~\\&|${RUN}RIS|RAD|SIMRS|RS|20261106||ORU^R01|${RUN}R|P|2.3.1\rOBR|1|${o.no_order}^SIMRS||THX||||||||||||||${acsn}\rOBX|1|FT|GDT^Temuan||Cor dan pulmo normal\\.br\\Tulang intak||||||F\rOBX|2|TX|IMP^Kesan||Thorax normal||||||F\r`, '127.0.0.1:1'));
  assert.equal(ack.kode, 'AA', ack.teks);
  const it = await queryOne('SELECT hasil_teks, kesan FROM order_penunjang_item WHERE id = ?', [item.id]);
  assert.equal(it.hasil_teks, 'Cor dan pulmo normal\nTulang intak');
  assert.equal(it.kesan, 'Thorax normal');

  // Batal → ORM CA dikirim (NW pernah terkirim), mwl_status BATAL.
  await P.batalOrder(o.id, 'Uji pembatalan gateway');
  const ca = await tunggu(() => queryOne("SELECT * FROM hl7_pesan WHERE order_id = ? AND kontrol = 'CA' AND status NOT IN ('PENDING','PROSES')", [o.id]), 'ORM CA terkirim');
  assert.equal(ca.status, 'TERKIRIM', ca.error ?? '');
  const rekCa = (await logMock('HL7_RIS')).find((r) => r.body.control_id === ca.control_id);
  assert.deepEqual(rekCa.body.kontrol, ['CA']);
  assert.deepEqual(rekCa.masalah, []);
  assert.equal((await queryOne('SELECT mwl_status FROM imaging_pantau WHERE order_item_id = ?', [item.id])).mwl_status, 'BATAL');
});

test('E2E ASTM E1381/E1394 lewat TCP → hasil_lab; log ASTM tersamar', opts, async () => {
  await siap();
  const o = await orderBaru('LAB');
  const srv = svc.buatServerAstm({});
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const sock = net.connect(srv.address().port, '127.0.0.1');
    await new Promise((r) => sock.once('connect', r));
    const balasan = [];
    sock.on('data', (d) => balasan.push(...d));
    const kirim = async (buf, n) => {
      sock.write(buf);
      await tunggu(() => balasan.length >= n, 'ACK ASTM', 3000);
    };
    await kirim(Buffer.from([A.ENQ]), 1);
    const recs = [`H|\\^&|||${RUN}ALAT^1\r`, `P|1||${RUN.slice(-8)}||WAHYUNI^SRI||19790402|F\r`, `O|1|${o.no_order}||^^^${ids.paramKode}|R\r`, `R|1|^^^${ids.paramKode}|42|u||N||F\r`, 'L|1|N\r'];
    for (const [i, r] of recs.entries()) await kirim(A.bingkaiAstm(i + 1, r, true), i + 2);
    assert.ok(balasan.every((b) => b === A.ACK), 'semua bingkai di-ACK');
    sock.write(Buffer.from([A.EOT]));
    const row = await tunggu(() => queryOne("SELECT * FROM hl7_pesan WHERE arah = 'MASUK' AND protokol = 'ASTM' AND order_id = ?", [o.id]), 'ASTM tercatat');
    sock.destroy();
    assert.equal(row.status, 'DITERIMA', row.error ?? '');
    assert.equal(row.jumlah_hasil, 1);
    assert.ok(!row.payload.includes('WAHYUNI') && !row.payload.includes('19790402'));
    const h = await queryOne('SELECT h.nilai FROM hasil_lab h JOIN order_penunjang_item i ON i.id = h.order_item_id WHERE i.order_id = ? AND h.parameter_id = ?', [o.id, ids.paramId]);
    assert.equal(h.nilai, '42');
  } finally {
    await new Promise((r) => srv.close(r));
  }
});

test('E2E endpoint: daftar & detail (tersamar), validasi, izin 403, kirim manual, tiruan menolak → DITOLAK', opts, async () => {
  await siap();
  const daftar = await api('admin', 'GET', `/hl7/pesan?order_id=${ids.order[0]}`);
  assert.equal(daftar.status, 200);
  assert.ok(daftar.json.data.length >= 1);
  assert.equal(daftar.json.data[0].payload, undefined, 'daftar tanpa payload');
  const detail = await api('admin', 'GET', `/hl7/pesan/${daftar.json.data.at(-1).id}`);
  assert.equal(detail.status, 200);
  assert.ok(detail.json.data.payload.includes('***'));
  assert.ok(!detail.json.data.payload.includes('SRI WAHYUNI'));

  assert.equal((await api('staf', 'GET', '/hl7/pesan')).status, 403);
  assert.equal((await api('staf', 'POST', `/hl7/order/${ids.order[0]}/kirim`, { kontrol: 'NW' })).status, 403);
  assert.equal((await api('admin', 'POST', `/hl7/order/${ids.order[0]}/kirim`, { kontrol: 'XX' })).status, 422);
  assert.equal((await api('admin', 'POST', '/hl7/order/999999999/kirim', { kontrol: 'NW' })).status, 404);
  const masuk = await queryOne("SELECT id FROM hl7_pesan WHERE arah = 'MASUK' AND control_id = ?", [`${RUN}A`]);
  assert.equal((await api('admin', 'POST', `/hl7/pesan/${masuk.id}/ulang`)).status, 400, 'pesan masuk tidak bisa dikirim ulang');

  const status = await api('admin', 'GET', '/hl7/status');
  assert.equal(status.status, 200);
  assert.equal(status.json.data.aktif, true);
  assert.equal(status.json.data.lis.terisi, true);

  // Kirim manual (happy path) → TERKIRIM.
  const man = await api('admin', 'POST', `/hl7/order/${ids.order[0]}/kirim`, { kontrol: 'NW' });
  assert.equal(man.status, 200, JSON.stringify(man.json));
  assert.equal(man.json.data.status, 'TERKIRIM');
  // Tiruan dipaksa menolak (AE) → DITOLAK, tidak diulang otomatis; kirim ulang → TERKIRIM.
  await fetch(`${mockHttp}/__atur`, { method: 'POST', body: JSON.stringify({ gagal: [{ pola: '^HL7_LIS ORM', kali: 1, kode: 'AE' }] }) });
  const tolak = await api('admin', 'POST', `/hl7/order/${ids.order[0]}/kirim`, { kontrol: 'NW' });
  assert.equal(tolak.json.data.status, 'DITOLAK');
  assert.equal(tolak.json.data.ack_code, 'AE');
  const ulang = await api('admin', 'POST', `/hl7/pesan/${tolak.json.data.id}/ulang`);
  assert.equal(ulang.status, 200);
  assert.equal(ulang.json.data.status, 'TERKIRIM');
  const jejak = await queryOne("SELECT COUNT(*) AS n FROM audit_log WHERE entitas IN ('hl7_order','hl7_pesan') AND pengguna_id = ? AND created_at >= NOW() - INTERVAL 5 MINUTE", [ids.admin]);
  assert.ok(Number(jejak.n) >= 3, 'aksi tulis tercatat di audit_log');
});

test('E2E LIS JSON (pemetaan bersama lis.mapping.js) tetap berfungsi setelah refaktor', opts, async () => {
  await siap();
  const crypto = await import('node:crypto');
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const lama = await queryOne("SELECT * FROM integrasi WHERE kode = 'LIS'");
  const secret = crypto.randomBytes(24).toString('hex');
  await query(
    "INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('LIS', 1, 'DEV', ?, ?) ON DUPLICATE KEY UPDATE aktif = 1, konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)",
    [JSON.stringify({ key_id: `${RUN}K` }), encryptSecret({ secret })],
  );
  invalidateIntegrasi('LIS');
  try {
    const o = await queryOne('SELECT no_order FROM order_penunjang WHERE id = ?', [ids.order[0]]);
    const body = JSON.stringify({ no_order: o.no_order, alat: 'Uji', hasil: [{ kode_parameter: ids.paramKode.toLowerCase(), nilai: 77 }, { kode_parameter: 'TIDAKADA', nilai: 1 }] });
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
    const r = await fetch(`${base}/lis/hasil`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/vnd.simrs.lis+json', 'X-LIS-Key': `${RUN}K`, 'X-LIS-Timestamp': String(ts), 'X-LIS-Signature': sig, 'X-LIS-Message-Id': `${RUN}-lis-1`, 'X-Requested-With': 'simrs' },
      body,
    });
    const j = await r.json();
    assert.equal(r.status, 201, JSON.stringify(j));
    assert.equal(j.data.diterima, 1);
    assert.deepEqual(j.data.tidak_cocok, ['TIDAKADA']);
    const h = await queryOne('SELECT h.nilai, h.catatan FROM hasil_lab h JOIN order_penunjang_item i ON i.id = h.order_item_id WHERE i.order_id = ? AND h.parameter_id = ?', [ids.order[0], ids.paramId]);
    assert.equal(h.nilai, '77');
    assert.equal(h.catatan, 'LIS: Uji');
  } finally {
    await query("DELETE FROM lis_pesan WHERE message_id = ?", [`${RUN}-lis-1`]);
    if (lama) await query('UPDATE integrasi SET aktif = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [lama.aktif, JSON.stringify(lama.konfigurasi), lama.rahasia, 'LIS']);
    else await query("DELETE FROM integrasi WHERE kode = 'LIS'");
    invalidateIntegrasi('LIS');
  }
});
