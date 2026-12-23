/**
 * Uji BARCODE GS1 / UDI (N2-38, migrasi 722–723).
 *
 *  A. Unit (tanpa DB): pengurai GS1 — HRI ber-kurung, FNC1/GS (+ pengganti ~ ^ | {GS} ␝), identifier
 *     simbologi ]d2/]C1/]Q3/]e0, GTIN-8/12/13/14, digit cek salah, DD=00, aturan abad §7.12, AI panjang
 *     tetap berurutan tanpa pemisah, batas panjang, AI tak dikenal, HIBC, Digital Link, "<GS>" BUKAN
 *     pemisah; cocok obat eMAR; gabung pindai & aturan kedaluwarsa implan; filter registri.
 *  B. Integrasi (DB uji, app in-process): eMAR scan GS1 cocok/tidak cocok/kedaluwarsa + kode internal
 *     lama + PRN; /gs1/urai; master GTIN (normalisasi, 422, 409); implan OK (CRUD, 422, 409, 403,
 *     kunci status, kedaluwarsa + kronologi); registri implan (cari, masking, 403, ekspor);
 *     migrasi 722 dijalankan ulang → idempoten & teks lama tersalin sekali.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/gs1-udi.test.js
 * Bagian B dilewati bila DB tidak terjangkau, belum dimigrasi 722, atau DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const gs1 = await import('../src/core/gs1.js');
const { uraiGs1, normalGtin, cekGtin, tahunGs1, tanggalGs1, sudahKedaluwarsa, hitungCekDigitGs1, validCekDigitGs1 } = gs1;
const { cocokScanObat } = await import('../src/modules/emar/scan-obat.js');
const { cekEnamBenar } = await import('../src/modules/emar/module.js');
const { gabungPindai, cekImplan } = await import('../src/modules/kamar-operasi/implan.js');
const { normalFilter, samarkanBaris } = await import('../src/modules/registri-implan/module.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate, formatDateTime } = await import('../src/utils/date.js');


const O = { tahunSekarang: 2026 };
const GTIN = '09506000134352'; // contoh GTIN resmi dokumentasi GS1
const GS = '\u001d';

// =============================================================================
// A. UNIT
// =============================================================================
test('GS1: HRI ber-kurung (01)(17)(10)(21)', () => {
  const h = uraiGs1('(01)09506000134352(17)261231(10)AB-12(21)S/0001', O);
  assert.equal(h.jenis, 'GS1');
  assert.equal(h.valid, true);
  assert.equal(h.gtin, GTIN);
  assert.equal(h.kedaluwarsa, '2026-12-31');
  assert.equal(h.batch, 'AB-12');
  assert.equal(h.serial, 'S/0001');
  assert.deepEqual(h.ai, { '01': GTIN, 17: '261231', 10: 'AB-12', 21: 'S/0001' });
  // Spasi di HRI diabaikan.
  assert.equal(uraiGs1('(01) 09506000134352 (10) LOT1', O).batch, 'LOT1');
});

test('GS1: string mentah dengan FNC1/GS, identifier simbologi ]d2 ]C1 ]Q3 ]e0', () => {
  for (const sid of [']d2', ']C1', ']Q3', ']e0']) {
    const h = uraiGs1(`${sid}0109506000134352172612311012345${GS}21XYZ`, O);
    assert.equal(h.valid, true, sid);
    assert.equal(h.simbologi, sid);
    assert.equal(h.batch, '12345');
    assert.equal(h.serial, 'XYZ');
    assert.equal(h.kedaluwarsa, '2026-12-31');
  }
  // FNC1 di awal (scanner tanpa identifier) & GS di akhir.
  const h = uraiGs1(`${GS}01095060001343521012345${GS}17261231${GS}`, O);
  assert.equal(h.valid, true);
  assert.equal(h.batch, '12345');
  assert.equal(h.kedaluwarsa, '2026-12-31');
});

test('GS1: pengganti GS yang aman (~ ^ | {GS} ␝) diterima; "<GS>" (karakter sah data) TIDAK dianggap pemisah', () => {
  for (const sep of ['~', '^', '|', '{GS}', '␝']) {
    const h = uraiGs1(`0109506000134352${'10'}LOT9${sep}21SER1`, O);
    assert.equal(h.batch, 'LOT9', sep);
    assert.equal(h.serial, 'SER1', sep);
  }
  const h = uraiGs1('010950600013435210LOT9<GS>21S', O);
  assert.equal(h.batch, 'LOT9<GS>21S', '"<GS>" tetap bagian data lot');
  assert.equal(h.serial, null);
});

test('GS1: AI panjang tetap berurutan tanpa pemisah (01, 11, 17, 3103, 20) lalu variabel', () => {
  const h = uraiGs1('01095060001343521125010017270600310300150020051012AB', O);
  assert.equal(h.valid, true, JSON.stringify(h.galat));
  assert.equal(h.tgl_produksi, '2025-01-31', 'DD=00 → hari terakhir bulan');
  assert.equal(h.kedaluwarsa, '2027-06-30', 'DD=00 → 30 Juni');
  assert.equal(h.ai['3103'], '001500');
  assert.equal(h.ai['20'], '05');
  assert.equal(h.batch, '12AB');
  // Tanpa pemisah, lot "menelan" seri (batas GS1) — tidak bisa ditebak, tetapi tidak salah urai sebelumnya.
  assert.equal(uraiGs1('0109506000134352172612001021S1', O).batch, '21S1');
});

test('GS1: GTIN polos EAN-8 / UPC-A / EAN-13 / GTIN-14 dinormalkan ke 14 digit', () => {
  assert.equal(uraiGs1('96385074', O).gtin, '00000096385074');
  assert.equal(uraiGs1('036000291452', O).gtin, '00036000291452');
  assert.equal(uraiGs1('9506000134352', O).gtin, GTIN);
  assert.equal(uraiGs1(GTIN, O).gtin, GTIN);
  assert.equal(uraiGs1(']E09506000134352', O).gtin, GTIN);
  assert.equal(uraiGs1('9506000134352', O).jenis, 'GTIN');
  assert.equal(normalGtin('950-6000-134352'), GTIN);
  assert.equal(normalGtin('123'), null);
  assert.equal(hitungCekDigitGs1('0950600013435'), 2);
  assert.ok(validCekDigitGs1(GTIN));
});

test('GS1: digit cek salah, tanggal tidak valid, AI tak dikenal, panjang melebihi batas', () => {
  const cd = uraiGs1('9506000134353', O);
  assert.equal(cd.valid, false);
  assert.equal(cd.gtin, null);
  assert.equal(cd.galat[0].kode, 'CEK_DIGIT');
  assert.match(cekGtin('9506000134353'), /digit cek/i);
  const cd01 = uraiGs1('(01)09506000134353(10)A', O);
  assert.equal(cd01.galat[0].kode, 'CEK_DIGIT');
  assert.equal(cd01.gtin, null);
  const tgl = uraiGs1('(01)09506000134352(17)261331', O);
  assert.equal(tgl.galat[0].kode, 'TANGGAL');
  assert.equal(tgl.kedaluwarsa, null);
  assert.equal(uraiGs1('(01)09506000134352(17)250229', O).galat[0].kode, 'TANGGAL', '29 Feb 2025 tidak ada');
  assert.equal(uraiGs1('(01)09506000134352(17)280229', O).kedaluwarsa, '2028-02-29', 'tahun kabisat');
  const ai = uraiGs1('(01)09506000134352(4399)X', O);
  assert.equal(ai.galat[0].kode, 'AI_TIDAK_DIKENAL');
  const panjang = uraiGs1(`0109506000134352${'10'}${'A'.repeat(21)}`, O);
  assert.equal(panjang.galat[0].kode, 'PANJANG');
  assert.match(panjang.galat[0].pesan, /20 karakter/);
  assert.equal(uraiGs1(`(01)09506000134352(21)${'S'.repeat(21)}`, O).galat[0].kode, 'PANJANG');
  assert.equal(uraiGs1('(01)0950600013435', O).galat[0].kode, 'PANJANG', 'GTIN 13 digit di AI 01');
  assert.equal(uraiGs1('(10)AB CD', O).galat[0].kode, 'FORMAT', 'spasi bukan karakter GS1');
  assert.equal(uraiGs1('(01)09506000134352(10)A(10)B', O).galat[0].kode, 'AI_GANDA');
});

test('GS1: aturan abad §7.12 & DD=00', () => {
  assert.equal(tahunGs1(76, 2026), 2076);
  assert.equal(tahunGs1(77, 2026), 1977);
  assert.equal(tahunGs1(0, 2026), 2000);
  assert.equal(tahunGs1(10, 2095), 2110, 'selisih −85 → abad berikutnya');
  assert.equal(tahunGs1(99, 2051), 2099);
  assert.equal(tanggalGs1('240200', 2026), '2024-02-29');
  assert.equal(tanggalGs1('250200', 2026), '2025-02-28');
  assert.equal(tanggalGs1('251100', 2026), '2025-11-30');
  assert.equal(tanggalGs1('251100', 2026, false), null);
  assert.equal(tanggalGs1('250000', 2026), null);
  assert.equal(sudahKedaluwarsa('2026-11-16', '2026-11-17'), true);
  assert.equal(sudahKedaluwarsa('2026-11-17', '2026-11-17'), false, 'hari kedaluwarsa masih boleh');
  assert.equal(sudahKedaluwarsa(null, '2026-11-17'), false);
});

test('GS1: bukan GS1 → kode internal; HIBC & simbologi non-GS1 dikenali; Digital Link', () => {
  const k = uraiGs1('OB001', O);
  assert.equal(k.jenis, 'BUKAN_GS1');
  assert.equal(k.gs1, false);
  assert.equal(k.kode, 'OB001');
  assert.equal(uraiGs1('+A99912345/$$52001510X3', O).galat[0].kode, 'HIBC');
  const c0 = uraiGs1(']C0ABC123', O);
  assert.equal(c0.jenis, 'BUKAN_GS1');
  assert.equal(c0.kode, 'ABC123');
  assert.equal(uraiGs1('', O).jenis, 'KOSONG');
  const dl = uraiGs1('https://id.gs1.org/01/09506000134352/10/AB%2F12/21/S1?17=261231&linkType=gs1:pip', O);
  assert.equal(dl.jenis, 'DIGITAL_LINK');
  assert.equal(dl.valid, true);
  assert.equal(dl.batch, 'AB/12');
  assert.equal(dl.serial, 'S1');
  assert.equal(dl.kedaluwarsa, '2026-12-31');
  assert.equal(uraiGs1('https://contoh.rs/obat/123', O).jenis, 'BUKAN_GS1');
  assert.equal(uraiGs1('x'.repeat(600), O).galat[0].kode, 'PANJANG');
});

test('eMAR cocokScanObat: kode internal lama, GTIN cocok/tidak, belum terdaftar, kedaluwarsa', () => {
  const barang = { id: 7, kode: 'OB001', gtin: GTIN };
  const o = { tanggal: '2026-11-17', namaObat: 'Parasetamol 500 mg', tahunSekarang: 2026 };
  assert.deepEqual(cocokScanObat('ob001', barang, o), { ok: true, gs1: null });
  assert.deepEqual(cocokScanObat('7', barang, o), { ok: true, gs1: null });
  const ok = cocokScanObat(`]d20109506000134352172612311012345${GS}21SN1`, barang, o);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.gs1, { gtin: GTIN, batch: '12345', kedaluwarsa: '2026-12-31', serial: 'SN1' });
  assert.equal(cocokScanObat('9506000134352', barang, o).ok, true, 'EAN-13 polos');
  const salah = cocokScanObat('(01)00036000291452', barang, o);
  assert.equal(salah.ok, false);
  assert.match(salah.pesan, /TIDAK sesuai/);
  assert.match(cocokScanObat('(01)09506000134352', { ...barang, gtin: null }, o).pesan, /belum terdaftar/);
  const exp = cocokScanObat('(01)09506000134352(17)261116(10)B1', barang, o);
  assert.equal(exp.ok, false);
  assert.equal(exp.kedaluwarsa, true);
  assert.match(exp.pesan, /KEDALUWARSA/);
  assert.equal(cocokScanObat('(01)09506000134352(17)261117', barang, o).ok, true, 'hari kedaluwarsa masih boleh');
  assert.match(cocokScanObat('(01)09506000134352(17)261340', barang, o).pesan, /tidak terbaca/);
  assert.match(cocokScanObat('OB999', barang, o).pesan, /tidak sesuai jadwal/);
});

test('eMAR cekEnamBenar: GS1 cocok → flag + data kemasan; kedaluwarsa → galat scan_obat', () => {
  const jadwal = { nama_obat: 'Parasetamol', dosis: '1 Tablet', rute: 'ORAL', waktu_jadwal: '2026-11-17 08:00:00', is_high_alert: 0 };
  const now = new Date(2026, 10, 17, 8, 10);
  const barang = { id: 1, kode: 'OB001', gtin: GTIN };
  const ok = cekEnamBenar({ jadwal, pasien: { no_rm: '1' }, barang, body: { scan_rm: '1', scan_obat: `(01)${GTIN}(10)L1(17)271231` }, petugasId: 1, now });
  assert.deepEqual(ok.err, {});
  assert.equal(ok.flags.scan_obat, 1);
  assert.equal(ok.flags.gs1.batch, 'L1');
  const exp = cekEnamBenar({ jadwal, pasien: { no_rm: '1' }, barang, body: { scan_rm: '1', scan_obat: `(01)${GTIN}(17)250101` }, petugasId: 1, now });
  assert.match(exp.err.scan_obat, /KEDALUWARSA/);
});

test('Implan: gabungPindai (isi dari barcode, tolak isian berbeda) & cekImplan (kedaluwarsa + kronologi)', () => {
  const g = gabungPindai({ udi_mentah: `(01)${GTIN}(17)271231(10)LOTA(21)SER1`, nama: 'Plat', lot: null }, O);
  assert.deepEqual(g.err, {});
  assert.equal(g.sumber, 'PINDAI');
  assert.equal(g.data.gtin, GTIN);
  assert.equal(g.data.serial, 'SER1');
  assert.equal(g.data.kedaluwarsa, '2027-12-31');
  assert.ok(gabungPindai({ udi_mentah: `(01)${GTIN}(10)LOTA`, lot: 'LAIN' }, O).err.lot, 'lot manual ≠ barcode');
  assert.ok(gabungPindai({ udi_mentah: 'OB001' }, O).err.udi_mentah, 'bukan GS1');
  assert.ok(gabungPindai({ udi_mentah: `(01)${GTIN}(17)271340` }, O).err.udi_mentah, 'tanggal salah');
  assert.equal(gabungPindai({ nama: 'X', lot: 'L' }).sumber, 'MANUAL');
  // cekImplan
  assert.ok(cekImplan({ nama: 'Plat' }, '2026-11-17').err.lot, 'tanpa GTIN/lot/seri ditolak');
  assert.deepEqual(cekImplan({ nama: 'Teks lama' }, '2026-11-17', { migrasiTeks: true }).err, {});
  assert.ok(cekImplan({ lot: 'L' }, '2026-11-17').err.nama);
  const kd = cekImplan({ nama: 'Plat', lot: 'L', kedaluwarsa: '2026-11-16' }, '2026-11-17');
  assert.ok(kd.err.kedaluwarsa && kd.err.alasan_kedaluwarsa);
  const kd2 = cekImplan({ nama: 'Plat', lot: 'L', kedaluwarsa: '2026-11-16', alasan_kedaluwarsa: 'Sudah terpasang, ED baru diketahui saat dokumentasi' }, '2026-11-17');
  assert.deepEqual(kd2.err, {});
  assert.equal(kd2.kedaluwarsaSaatPasang, 1);
  assert.ok(cekImplan({ nama: 'P', lot: 'L', kedaluwarsa: '2027-01-01', tgl_produksi: '2027-02-01' }, '2026-11-17').err.tgl_produksi);
});

test('Registri: normalFilter (pindai GS1 → gtin/lot/seri; GTIN EAN-13 → 14 digit; tidak valid → 422) & samarkanBaris', () => {
  assert.deepEqual(normalFilter({ pindai: `(01)${GTIN}(10)L1(21)S9` }), { gtin: GTIN, lot: 'L1', serial: 'S9' });
  assert.deepEqual(normalFilter({ gtin: '9506000134352', produsen: 'Acme' }), { gtin: GTIN, produsen: 'Acme' });
  assert.throws(() => normalFilter({ gtin: '9506000134353' }), (e) => e.status === 422 && Boolean(e.details.gtin));
  assert.throws(() => normalFilter({ pindai: 'OB001' }), (e) => e.status === 422 && Boolean(e.details.pindai));
  const rows = [{ pasien_nama: 'BUDI', no_rm: '00012345', no_hp: '081234567890', alamat: 'Jl. Merdeka No. 10 Medan', tanggal_lahir: '1980-01-01', no_registrasi: 'R1', is_rahasia: 1 }];
  const samar = samarkanBaris(rows, { izin: ['implan.lihat'] })[0];
  assert.equal(samar.pasien_nama, 'PASIEN RAHASIA');
  assert.equal(samar.no_rm, '00******');
  assert.equal(samar.no_hp, null);
  assert.equal(samar.rahasia, true);
  const utuh = samarkanBaris(rows, { izin: ['*'] })[0];
  assert.equal(utuh.pasien_nama, 'BUDI');
  assert.equal(utuh.no_hp, '081234567890');
  const biasa = samarkanBaris([{ ...rows[0], is_rahasia: 0 }], { izin: ['implan.lihat'] })[0];
  assert.equal(biasa.pasien_nama, 'BUDI');
  assert.notEqual(biasa.no_hp, '081234567890', 'No. HP disamarkan tanpa akses.lihat_lengkap');
});

// =============================================================================
// B. INTEGRASI
// =============================================================================
let dbOk = Number(env.DB_PORT) !== 3306;
let ri = null;
let ruangOk = null;
let nakes = null;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT gtin FROM barang LIMIT 1');
    await queryOne('SELECT id FROM operasi_implan LIMIT 1');
    ri = await queryOne(
      `SELECT k.id, k.pasien_id, p.no_rm FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id
        WHERE k.jenis = 'RI' AND k.status IN ('MENUNGGU','DILAYANI','TRIASE') AND p.is_rahasia = 0 AND p.deleted_at IS NULL ORDER BY k.id DESC LIMIT 1`,
    );
    ruangOk = await queryOne("SELECT id FROM unit WHERE jenis = 'OK' AND aktif = 1 AND deleted_at IS NULL LIMIT 1");
    nakes = await queryOne('SELECT id FROM nakes WHERE deleted_at IS NULL ORDER BY id LIMIT 1');
    if (!ri || !ruangOk || !nakes) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) bermigrasi 722 dengan kunjungan RI & ruang OK tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], barang: [], emar: [], jadwal: [] };
const cookies = {};
let server;
let base;
let siap = null;
let gtinUji;
let gtinUji2;

/** GTIN-14 unik untuk data uji (awalan 0899 + acak + digit cek). */
function gtinAcak() {
  const badan = `0899${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  return `${badan}${hitungCekDigitGs1(badan)}`;
}
const yymmdd = (d) => `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
const tglPlus = (hari) => {
  const d = new Date();
  d.setDate(d.getDate() + hari);
  return d;
};

async function buatPengguna(nama, izin, nakesId = null) {
  const p = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJGS1_${nama}_${T}`, `Uji GS1 ${nama} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(p.insertId);
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, nakes_id) VALUES (?, ?, 'x', ?, ?)", [`ujgs1.${nama}.${T}`.toLowerCase(), `Uji ${nama}`, p.insertId, nakesId]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}

async function call(siapa, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', Cookie: cookies[siapa] },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const teks = await res.text();
  let json = null;
  try {
    json = JSON.parse(teks);
  } catch {
    /* bukan JSON (berkas ekspor) */
  }
  return { status: res.status, json, teks, type: res.headers.get('content-type') };
}

async function buatJadwal(status, extra = {}) {
  const r = await query(
    `INSERT INTO jadwal_operasi (kodebooking, kunjungan_id, pasien_id, tanggal_operasi, ruang_ok, jenis_tindakan, dokter_operator_id, status, mulai_at, created_by)
     VALUES (?, ?, ?, CURDATE(), ?, ?, ?, ?, ?, NULL)`,
    [`UJGS1-${T}-${ids.jadwal.length}`, ri.id, ri.pasien_id, ruangOk.id, `Uji pemasangan implan ${T}`, nakes.id, status, status === 'DIJADWALKAN' ? null : formatDateTime(), ...[]],
  );
  ids.jadwal.push(r.insertId);
  if (extra.laporanImplan) {
    await query('INSERT INTO laporan_operasi (jadwal_id, diagnosa_pasca, implan) VALUES (?, ?, ?)', [r.insertId, 'Uji', extra.laporanImplan]);
  }
  return r.insertId;
}

async function buatEmar() {
  const r = await query(
    "INSERT INTO emar (kunjungan_id, barang_id, nama_obat, dosis, rute, waktu_jadwal, is_high_alert, created_by) VALUES (?, ?, ?, '1 Tablet', 'ORAL', ?, 0, NULL)",
    [ri.id, ids.barang[0], `Obat Uji GS1 ${T}`, formatDateTime()],
  );
  ids.emar.push(r.insertId);
  return r.insertId;
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
    cookies.sa = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
    gtinUji = gtinAcak();
    gtinUji2 = gtinAcak();
    for (const [i, g, jenis] of [[0, gtinUji, 'OBAT'], [1, gtinUji2, 'ALKES']]) {
      const r = await query("INSERT INTO barang (kode, nama, jenis, satuan, gtin) VALUES (?, ?, ?, 'Pcs', ?)", [`UJGS${i}${T}`, `Barang Uji GS1 ${i} ${T}`, jenis, g]);
      ids.barang.push(r.insertId);
    }
    await buatPengguna('tanpa', ['dashboard.lihat']);
    await buatPengguna('mutu', ['implan.lihat']);
    await buatPengguna('ok', ['ok.lihat', 'ok.layani'], nakes.id);
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

// Satu hook after: pembersihan lalu pool.end(). (Hook pool.end() terpisah di awal berkas bisa
// berjalan saat modul masih menunggu pemeriksaan DB → bagian B terlewati diam-diam.)
after(async () => {
  try {
    if (!dbOk || !siap) return;
    if (ids.jadwal.length) {
      await query('DELETE FROM operasi_implan WHERE jadwal_id IN (?)', [ids.jadwal]);
      await query('DELETE FROM laporan_operasi WHERE jadwal_id IN (?)', [ids.jadwal]);
      await query('DELETE FROM jadwal_operasi WHERE id IN (?)', [ids.jadwal]);
    }
    if (ids.barang.length) {
      await query('DELETE FROM operasi_implan WHERE barang_id IN (?)', [ids.barang]);
      await query('DELETE FROM emar WHERE barang_id IN (?)', [ids.barang]);
      await query('DELETE FROM barang WHERE id IN (?)', [ids.barang]);
    }
    if (ids.pengguna.length) await query('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    if (ids.peran.length) await query('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  } finally {
    server?.close();
    await pool.end();
  }
});

test('eMAR: scan GS1 kedaluwarsa → 422, GTIN obat lain → 422, cocok → tersimpan batch/ED/seri; kode internal lama tetap diterima; PRN', opts, async () => {
  await persiapan();
  const kode = (await queryOne('SELECT kode FROM barang WHERE id = ?', [ids.barang[0]])).kode;
  const dasar = { status: 'DIBERIKAN', scan_rm: ri.no_rm, petugas_id: nakes.id };
  const e1 = await buatEmar();
  const kedaluwarsa = await call('sa', 'POST', `/emar/${e1}/beri`, { ...dasar, scan_obat: `]d201${gtinUji}17${yymmdd(tglPlus(-2))}10EXP1` });
  assert.equal(kedaluwarsa.status, 422, JSON.stringify(kedaluwarsa.json));
  assert.match(kedaluwarsa.json.error.details.scan_obat, /KEDALUWARSA/);
  const lain = await call('sa', 'POST', `/emar/${e1}/beri`, { ...dasar, scan_obat: `(01)${gtinUji2}` });
  assert.equal(lain.status, 422);
  assert.match(lain.json.error.details.scan_obat, /TIDAK sesuai/);
  const ed = yymmdd(tglPlus(400));
  const cocok = await call('sa', 'POST', `/emar/${e1}/beri`, { ...dasar, scan_obat: `]d201${gtinUji}17${ed}10B-77${GS}21SN${T}` });
  assert.equal(cocok.status, 200, JSON.stringify(cocok.json));
  const row = await queryOne('SELECT status, scan_obat, scan_gtin, scan_batch, scan_kedaluwarsa, scan_serial FROM emar WHERE id = ?', [e1]);
  assert.equal(row.status, 'DIBERIKAN');
  assert.equal(row.scan_obat, 1);
  assert.equal(row.scan_gtin, gtinUji);
  assert.equal(row.scan_batch, 'B-77');
  assert.equal(String(row.scan_kedaluwarsa).slice(0, 10), formatDate(tglPlus(400)));
  assert.equal(row.scan_serial, `SN${T}`);
  // Kode internal lama.
  const e2 = await buatEmar();
  const internal = await call('sa', 'POST', `/emar/${e2}/beri`, { ...dasar, scan_obat: kode.toLowerCase() });
  assert.equal(internal.status, 200, JSON.stringify(internal.json));
  const row2 = await queryOne('SELECT scan_obat, scan_gtin FROM emar WHERE id = ?', [e2]);
  assert.equal(row2.scan_obat, 1);
  assert.equal(row2.scan_gtin, null);
  // PRN dengan GS1.
  const prn = await call('sa', 'POST', '/emar/prn', { ...dasar, status: undefined, kunjungan_id: ri.id, barang_id: ids.barang[0], dosis: '1 Tablet', alasan: 'nyeri skala 6', scan_obat: `(01)${gtinUji}(17)${ed}(10)PRN1` });
  assert.equal(prn.status, 201, JSON.stringify(prn.json));
  ids.emar.push(prn.json.data.id);
  assert.equal((await queryOne('SELECT scan_batch FROM emar WHERE id = ?', [prn.json.data.id])).scan_batch, 'PRN1');
});

test('POST /gs1/urai: urai + barang via GTIN / kode internal; 403 tanpa izin; 422 kosong', opts, async () => {
  await persiapan();
  const r = await call('sa', 'POST', '/gs1/urai', { kode: `(01)${gtinUji2}(10)L5(17)${yymmdd(tglPlus(30))}` });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.hasil.gtin, gtinUji2);
  assert.equal(r.json.data.barang.id, ids.barang[1]);
  assert.equal(r.json.data.cocok_lewat, 'GTIN');
  assert.ok(!('harga_beli' in r.json.data.barang), 'tanpa harga beli');
  const kode = (await queryOne('SELECT kode FROM barang WHERE id = ?', [ids.barang[0]])).kode;
  const internal = await call('sa', 'POST', '/gs1/urai', { kode });
  assert.equal(internal.json.data.cocok_lewat, 'KODE');
  assert.equal(internal.json.data.barang.id, ids.barang[0]);
  assert.equal((await call('ok', 'POST', '/gs1/urai', { kode: gtinUji })).status, 200, 'ok.layani boleh');
  assert.equal((await call('tanpa', 'POST', '/gs1/urai', { kode: gtinUji })).status, 403);
  assert.equal((await call('sa', 'POST', '/gs1/urai', { kode: '' })).status, 422);
});

test('Master barang: GTIN dinormalkan (EAN-13 / string GS1), digit cek salah → 422, duplikat → 409', opts, async () => {
  await persiapan();
  const id = ids.barang[1];
  const ean13 = gtinUji2.slice(1);
  const r = await call('sa', 'PATCH', `/master/barang/${id}`, { gtin: `(01)${gtinUji2}(10)X` });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await queryOne('SELECT gtin FROM barang WHERE id = ?', [id])).gtin, gtinUji2);
  if (gtinUji2.startsWith('0')) {
    assert.equal((await call('sa', 'PATCH', `/master/barang/${id}`, { gtin: ean13 })).status, 200);
    assert.equal((await queryOne('SELECT gtin FROM barang WHERE id = ?', [id])).gtin, gtinUji2);
  }
  const salah = await call('sa', 'PATCH', `/master/barang/${id}`, { gtin: `${gtinUji2.slice(0, 13)}${(Number(gtinUji2[13]) + 1) % 10}` });
  assert.equal(salah.status, 422);
  assert.ok(salah.json.error.details.gtin);
  const dup = await call('sa', 'PATCH', `/master/barang/${id}`, { gtin: gtinUji });
  assert.equal(dup.status, 409, JSON.stringify(dup.json));
});

test('Implan OK: tambah via pindai GS1 & manual, validasi 422, seri ganda 409, kedaluwarsa + kronologi, ubah, hapus, kunci status, izin 403', opts, async () => {
  await persiapan();
  const jid = await buatJadwal('BERLANGSUNG');
  const ed = yymmdd(tglPlus(700));
  const seri = `SR${T}`;
  const udi = `]d201${gtinUji2}17${ed}10LOT${T}${GS}21${seri}`;
  // Tanpa izin ok.layani → 403; tanpa akses → 403.
  assert.equal((await call('mutu', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { udi_mentah: udi })).status, 403);
  const p = await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { udi_mentah: udi, lokasi: 'Tibia proksimal', sisi: 'KANAN', produsen: 'Produsen Uji' });
  assert.equal(p.status, 201, JSON.stringify(p.json));
  const im = p.json.data;
  assert.equal(im.sumber, 'PINDAI');
  assert.equal(im.gtin, gtinUji2);
  assert.equal(im.lot, `LOT${T}`);
  assert.equal(im.serial, seri);
  assert.equal(im.barang_id, ids.barang[1], 'barang master dari GTIN');
  assert.match(im.nama, /Barang Uji GS1 1/);
  assert.equal(im.udi_mentah, udi);
  // Seri yang sama → 409.
  const dup = await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { udi_mentah: udi });
  assert.equal(dup.status, 409);
  // Validasi 422.
  assert.equal((await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { nama: 'Plat tanpa pengenal' })).status, 422);
  const beda = await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { udi_mentah: `(01)${gtinUji2}(10)AAA`, lot: 'BBB' });
  assert.equal(beda.status, 422);
  assert.ok(beda.json.error.details.lot);
  assert.equal((await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { udi_mentah: 'OB001' })).status, 422);
  assert.equal((await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { nama: 'X', lot: 'L', jumlah: 0 })).status, 422);
  assert.equal((await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { nama: 'X', lot: 'L'.repeat(21) })).status, 422);
  // Kedaluwarsa: ditolak; dengan kronologi tercatat & ditandai.
  const kd = { nama: 'Sekrup kortikal 3,5', lot: `KD${T}`, kedaluwarsa: formatDate(tglPlus(-3)) };
  const tolak = await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, kd);
  assert.equal(tolak.status, 422);
  assert.match(tolak.json.error.details.kedaluwarsa, /KEDALUWARSA/);
  const catat = await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { ...kd, alasan_kedaluwarsa: 'Sudah terpasang; ED baru diketahui saat dokumentasi' });
  assert.equal(catat.status, 201, JSON.stringify(catat.json));
  assert.equal(catat.json.data.kedaluwarsa_saat_pasang, 1);
  // Manual.
  const man = await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { nama: 'Mesh hernia', gtin: gtinAcak(), produsen: 'Acme', jumlah: 2 });
  assert.equal(man.status, 201, JSON.stringify(man.json));
  assert.equal(man.json.data.sumber, 'MANUAL');
  // Ubah: kolom hasil pindai terkunci, kolom lain boleh.
  const kunci = await call('ok', 'PATCH', `/kamar-operasi/implan/${im.id}`, { lot: 'GANTI' });
  assert.equal(kunci.status, 422);
  const ubah = await call('ok', 'PATCH', `/kamar-operasi/implan/${im.id}`, { lokasi: 'Femur distal', jumlah: 1 });
  assert.equal(ubah.status, 200, JSON.stringify(ubah.json));
  assert.equal(ubah.json.data.lokasi, 'Femur distal');
  // Daftar.
  const daftar = await call('ok', 'GET', `/kamar-operasi/jadwal/${jid}/implan`);
  assert.equal(daftar.status, 200);
  assert.equal(daftar.json.data.items.length, 3);
  assert.equal(daftar.json.data.boleh_ubah, true);
  // Hapus beralasan.
  assert.equal((await call('ok', 'DELETE', `/kamar-operasi/implan/${man.json.data.id}`, { alasan: '' })).status, 422);
  assert.equal((await call('ok', 'DELETE', `/kamar-operasi/implan/${man.json.data.id}`, { alasan: 'salah pilih pasien' })).status, 200);
  assert.equal((await call('ok', 'GET', `/kamar-operasi/jadwal/${jid}/implan`)).json.data.items.length, 2);
  // Operasi selesai → terkunci (409); dijadwalkan → 409.
  await query("UPDATE jadwal_operasi SET status = 'SELESAI' WHERE id = ?", [jid]);
  assert.equal((await call('ok', 'POST', `/kamar-operasi/jadwal/${jid}/implan`, { nama: 'X', lot: 'L2' })).status, 409);
  assert.equal((await call('ok', 'PATCH', `/kamar-operasi/implan/${im.id}`, { lokasi: 'x' })).status, 409);
  const jd = await buatJadwal('DIJADWALKAN');
  assert.equal((await call('ok', 'POST', `/kamar-operasi/jadwal/${jd}/implan`, { nama: 'X', lot: 'L3' })).status, 409);
  assert.equal((await call('ok', 'GET', '/kamar-operasi/jadwal/999999999/implan')).status, 404);
});

test('Laporan operasi: PUT tanpa `implan` tidak menimpa teks lama', opts, async () => {
  await persiapan();
  const jid = await buatJadwal('BERLANGSUNG', { laporanImplan: `Teks implan lama ${T}` });
  const r = await call('ok', 'PUT', `/kamar-operasi/jadwal/${jid}/laporan`, { diagnosa_pasca: 'Fraktur tibia' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await queryOne('SELECT implan FROM laporan_operasi WHERE jadwal_id = ?', [jid])).implan, `Teks implan lama ${T}`);
  await call('ok', 'PUT', `/kamar-operasi/jadwal/${jid}/laporan`, { diagnosa_pasca: 'Fraktur tibia', implan: null });
  assert.equal((await queryOne('SELECT implan FROM laporan_operasi WHERE jadwal_id = ?', [jid])).implan, null, 'dikirim null → dikosongkan (perilaku lama)');
});

test('Registri implan: cari per GTIN/lot/pindai, ringkasan, masking, izin 403, ekspor xlsx/csv', opts, async () => {
  await persiapan();
  const r = await call('sa', 'GET', `/registri-implan?gtin=${gtinUji2}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.data.length >= 1);
  assert.ok(r.json.data.every((x) => x.gtin === gtinUji2));
  assert.equal(r.json.data[0].pasien_id, ri.pasien_id);
  assert.ok(r.json.meta.ringkasan.pasien >= 1);
  const lot = await call('sa', 'GET', `/registri-implan?pindai=${encodeURIComponent(`(01)${gtinUji2}(10)LOT${T}`)}`);
  assert.equal(lot.status, 200);
  assert.equal(lot.json.data.length, 1);
  assert.equal(lot.json.meta.filter.lot, `LOT${T}`);
  assert.equal((await call('sa', 'GET', '/registri-implan?gtin=123')).status, 422);
  assert.equal((await call('sa', 'GET', '/registri-implan?dari=2026-02-01&sampai=2026-01-01')).status, 422);
  // Izin & masking.
  assert.equal((await call('tanpa', 'GET', '/registri-implan')).status, 403);
  assert.equal((await call('ok', 'GET', '/registri-implan')).status, 403, 'ok.layani bukan izin registri');
  const mutu = await call('mutu', 'GET', `/registri-implan?gtin=${gtinUji2}`);
  assert.equal(mutu.status, 200);
  const p = await queryOne('SELECT no_hp FROM pasien WHERE id = ?', [ri.pasien_id]);
  if (p.no_hp && p.no_hp.length > 7) assert.notEqual(mutu.json.data[0].no_hp, p.no_hp, 'No. HP disamarkan');
  assert.ok(await queryOne("SELECT id FROM audit_log WHERE entitas = 'operasi_implan' AND aksi = 'READ' AND pengguna_id = ? ORDER BY id DESC LIMIT 1", [ids.pengguna[1]]));
  // Ekspor.
  assert.equal((await call('mutu', 'GET', '/registri-implan/ekspor')).status, 403, 'tanpa implan.ekspor');
  const x = await call('sa', 'GET', `/registri-implan/ekspor?gtin=${gtinUji2}&format=csv`);
  assert.equal(x.status, 200);
  assert.match(x.type, /text\/csv/);
  assert.match(x.teks, new RegExp(`LOT${T}`));
  const xl = await fetch(`${base}/registri-implan/ekspor?gtin=${gtinUji2}`, { headers: { 'X-Requested-With': 'simrs', Cookie: cookies.sa } });
  assert.equal(xl.status, 200);
  assert.match(xl.headers.get('content-type'), /spreadsheetml/);
  const buf = Buffer.from(await xl.arrayBuffer());
  assert.equal(buf.subarray(0, 2).toString(), 'PK');
});

test('Migrasi 722: dijalankan ulang aman; teks implan lama tersalin SEKALI sebagai MIGRASI_TEKS', opts, async () => {
  await persiapan();
  const jid = await buatJadwal('SELESAI', { laporanImplan: `  Implan lama ${T}: plat & 6 sekrup  ` });
  const { koneksiMigrasi, namaDb } = await import('../src/db/migrate.js');
  const sql = fs.readFileSync(new URL('../database/migrations/722_gs1_udi_implan.sql', import.meta.url), 'utf8');
  const conn = await koneksiMigrasi();
  try {
    await conn.query(`USE \`${namaDb()}\``);
    await conn.query(sql);
    await conn.query(sql);
  } finally {
    await conn.end();
  }
  const rows = await query('SELECT nama, sumber, jumlah, gtin, kunjungan_id, pasien_id FROM operasi_implan WHERE jadwal_id = ?', [jid]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sumber, 'MIGRASI_TEKS');
  assert.equal(rows[0].nama, `Implan lama ${T}: plat & 6 sekrup`);
  assert.equal(rows[0].kunjungan_id, ri.id);
  assert.equal(rows[0].pasien_id, ri.pasien_id);
  assert.equal((await queryOne("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'emar' AND COLUMN_NAME LIKE 'scan\\_%'")).n, 6);
  // Baris migrasi tetap tampil di daftar operasi.
  const d = await call('ok', 'GET', `/kamar-operasi/jadwal/${jid}/implan`);
  assert.equal(d.json.data.items[0].sumber, 'MIGRASI_TEKS');
  assert.equal(d.json.data.boleh_ubah, false);
});
