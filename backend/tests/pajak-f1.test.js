/**
 * Uji PAKET F1 — PAJAK CORETAX (N2-08) & JURNAL PENGGANTIAN OBAT (tindak lanjut D1).
 *
 *  1. Fungsi murni: PPh 21 bukan pegawai (PMK 168/2023, DPP 50%, Ps. 17 tidak kumulatif), PPh 23, NPWP/NITKU,
 *     XML impor e-Bupot (struktur templat resmi DJP), golongan kolom BPA1.
 *  2. Utang jasa vendor + PPh 23 → jurnal SEIMBANG (Dr beban / Cr utang neto / Cr Utang PPh 23), BPPU,
 *     ekspor XML; batal utang → jurnal pembalik & BPPU batal.
 *  3. Jasa dokter mitra (porsi "tidak tersalur") → PPh 21 BP21 + jurnal SEIMBANG; distribusi terkunci;
 *     pembayaran (Dr utang jasa / Cr bank); batal sebelum dibayar.
 *  4. BPMP & BPA1 dari slip gaji yang disetujui.
 *  5. penggantian_obat.dibayar → jurnal kas keluar SEIMBANG + masuk rekap kas kasir (total_kas berkurang).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/pajak-f1.test.js
 * Dilewati bila DB tidak terjangkau / DB_PORT=3306. Data uji berawalan "UJIF1".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate } = await import('../src/utils/date.js');
const calc = await import('../src/modules/akuntansi/pajak.calc.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM bukti_potong LIMIT 1');
    await queryOne("SELECT id FROM rekening_kas WHERE kode = 'BANK-1'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306, migrasi 725–729) tidak tersedia' };
const T = Date.now().toString(36).slice(-5).toUpperCase();
const HARI = formatDate();
/**
 * NIK uji unik yang STRUKTURNYA valid (NPWP 16 digit non-0 = NIK → wajib lolos cek Dukcapil):
 * 317k01 + DDMMYY + urut 4 digit, diturunkan dari waktu agar tidak bentrok antar-run.
 */
const nikUji = (k) => {
  const t = Date.now();
  const p2 = (n) => String(n).padStart(2, '0');
  return `317${k}01${p2(1 + (t % 28))}${p2(1 + (Math.floor(t / 28) % 12))}${p2(Math.floor(t / 336) % 100)}${String(1 + (Math.floor(t / 33_600) % 9999)).padStart(4, '0')}`;
};
const cookies = {};
const ids = { nakes: [], lawan: [], gaji: [], pegawai: [] };
let server;
let base;
let siap = null;
let pajakLama = null;

async function cookieUntuk(username) {
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE username = ? AND aktif = 1', [username]);
  if (!u) return null;
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    cookies.sa = await cookieUntuk('admin');
    cookies.keu = (await cookieUntuk('keu.hendra')) ?? cookies.sa;
    cookies.kasir = await cookieUntuk('kasir.lina');
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    pajakLama = (await queryOne("SELECT nilai FROM akuntansi_pengaturan WHERE kunci = 'pajak'"))?.nilai ?? null;
    const r = await call('sa', 'PUT', '/akuntansi/pajak/pengaturan', { npwp_pemotong: '0012345678901000', nitku_pemotong: '', nama_pemotong: 'RS UJI F1', pph21_bp_kode: '21-100-07', pph21_bp_deemed: 50 });
    assert.equal(r.status, 200, JSON.stringify(r.json));
  })();
  return siap;
}

async function call(siapa, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa], ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const teks = await res.text();
  let json = null;
  try {
    json = JSON.parse(teks);
  } catch {
    json = null;
  }
  return { status: res.status, json, teks, type: res.headers.get('content-type') };
}

const akunId = async (kode) => (await queryOne('SELECT id FROM akun WHERE kode = ?', [kode])).id;
async function barisJurnal(jurnalId) {
  return query('SELECT d.akun_id, a.kode, d.debit, d.kredit FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id WHERE d.jurnal_id = ?', [jurnalId]);
}
function assertSeimbang(baris, pesan) {
  const D = baris.reduce((s, d) => s + Math.round(Number(d.debit) * 100), 0);
  const K = baris.reduce((s, d) => s + Math.round(Number(d.kredit) * 100), 0);
  assert.ok(baris.length >= 2, `${pesan}: jurnal punya baris`);
  assert.equal(D, K, `${pesan}: debit = kredit`);
  return D / 100;
}
const nilai = (baris, kode, sisi) => baris.filter((d) => d.kode === kode).reduce((s, d) => s + Number(d[sisi]), 0);

after(async () => {
  if (dbOk && base) {
    if (pajakLama) await query("UPDATE akuntansi_pengaturan SET nilai = ? WHERE kunci = 'pajak'", [JSON.stringify(pajakLama)]).catch(() => {});
    else await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'pajak'").catch(() => {});
    if (ids.lawan.length) await query('UPDATE pajak_lawan SET aktif = 0 WHERE id IN (?)', [ids.lawan]).catch(() => {});
    if (ids.nakes.length) await query('UPDATE nakes SET aktif = 0 WHERE id IN (?)', [ids.nakes]).catch(() => {});
    if (ids.gajiHapus?.length) {
      await query('DELETE i FROM gaji_slip_item i JOIN gaji_slip s ON s.id = i.slip_id WHERE s.periode_id IN (?)', [ids.gajiHapus]).catch(() => {});
      await query('DELETE FROM gaji_slip WHERE periode_id IN (?)', [ids.gajiHapus]).catch(() => {});
      await query('DELETE FROM gaji_periode WHERE id IN (?)', [ids.gajiHapus]).catch(() => {});
    }
    if (ids.pegawai.length) await query('UPDATE sdm_pegawai SET aktif = 0, deleted_at = NOW() WHERE id IN (?)', [ids.pegawai]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

// =============================================================================
// 1. Fungsi murni
// =============================================================================
test('PPh 21 bukan pegawai: DPP 50% × bruto, tarif Ps. 17 progresif, tidak kumulatif', () => {
  const a = calc.pph21BukanPegawai(10_000_000);
  assert.deepEqual([a.dpp, a.pph, a.tarif, a.neto], [5_000_000, 250_000, 5, 9_750_000]);
  // DPP 100 jt: 60 jt × 5% + 40 jt × 15% = 9 jt.
  const b = calc.pph21BukanPegawai(200_000_000);
  assert.deepEqual([b.dpp, b.pph, b.tarif], [100_000_000, 9_000_000, 15]);
  // DPP dapat dikonfigurasi (mis. 100%).
  assert.equal(calc.pph21BukanPegawai(1_000_000, { deemed: 100 }).pph, 50_000);
  assert.throws(() => calc.pph21BukanPegawai(1000, { deemed: 0 }));
  assert.equal(calc.tarifLapisanTertinggi(60_000_000), 5);
  assert.equal(calc.tarifLapisanTertinggi(60_000_001), 15);
});

test('PPh tarif tetap & hitungPotongan (PPh 23 DPP tanpa PPN)', () => {
  assert.deepEqual(calc.pphTarif(10_000_000, 2), { dpp: 10_000_000, tarif: 2, pph: 200_000 });
  const h = calc.hitungPotongan({ metode: 'TARIF', tarif: 2, deemed: 100 }, 11_100_000, { dpp: 10_000_000 });
  assert.equal(h.pph, 200_000);
  assert.equal(h.dpp, 10_000_000);
  assert.throws(() => calc.hitungPotongan({ metode: 'TARIF', tarif: 2, deemed: 100 }, 1000, { dpp: 2000 }), /DPP/);
  assert.equal(calc.hitungPotongan({ metode: 'PS17', tarif: null, deemed: 50 }, 2_000_000).pph, 50_000);
});

test('NPWP 15→16 digit, NITKU default, PTKP', () => {
  assert.equal(calc.normalisasiTin('01.234.567.8-901.000'), '0012345678901000');
  // NPWP 16 digit tanpa awalan 0 = NIK → struktur NIK wajib valid (standar normalNpwp).
  assert.equal(calc.normalisasiTin('3171014501900001'), '3171014501900001');
  assert.equal(calc.normalisasiTin('3171234567890001'), null); // bulan lahir 67 → bukan NIK valid
  assert.equal(calc.normalisasiTin('123'), null);
  assert.equal(calc.normalisasiNitku('', '3171014501900001'), '3171014501900001000000');
  assert.equal(calc.normalisasiNitku('123', '3171014501900001'), null);
  assert.equal(calc.normalisasiNitku('0012345678901000000001', '3171014501900001'), null); // tidak diawali NPWP
  assert.ok(calc.PTKP_VALID.includes('K/3'));
});

test('XML e-Bupot mengikuti struktur templat resmi DJP (root, list, elemen, nil)', () => {
  const p = { tin: '0012345678901000', nitku: '0012345678901000000000' };
  const x = calc.xmlBp21(p, [{ bulan: 11, tahun: 2026, tin: '3171234567890001', nitku: '3171234567890001000000', ptkp: 'K/1', kode_objek: '21-100-07', bruto: 10_000_000, deemed: 50, tarif: 5, dokumen_no: 'A&B<1>', dokumen_tanggal: '2026-11-17', tanggal_potong: '2026-11-17' }]);
  assert.match(x, /^<\?xml version="1.0" encoding="UTF-8" standalone="yes"\?>\n<Bp21Bulk xmlns:xsi="http:\/\/www.w3.org\/2001\/XMLSchema-instance">/);
  for (const tag of ['<TIN>0012345678901000</TIN>', '<ListOfBp21>', '<Bp21>', '<TaxObjectCode>21-100-07</TaxObjectCode>', '<Gross>10000000</Gross>', '<Deemed>50</Deemed>', '<Rate>5</Rate>', '<Document>PaymentProof</Document>', '<DocumentNumber>A&amp;B&lt;1&gt;</DocumentNumber>', '<IDPlaceOfBusinessActivity>0012345678901000000000</IDPlaceOfBusinessActivity>', '<WithholdingDate>2026-11-17</WithholdingDate>']) {
    assert.ok(x.includes(tag), `memuat ${tag}`);
  }
  const m = calc.xmlBpmp(p, [{ bulan: 3, tahun: 2026, tin: '3171234567890001', ptkp: 'TK/0', posisi: 'Perawat', bruto: 6_000_000, tarif: 1.5, tanggal_potong: '2026-03-25' }]);
  assert.ok(m.includes('<MmPayrollBulk') && m.includes('<CounterpartPassport xsi:nil="true"/>') && m.includes('<Rate>1.5</Rate>') && m.includes('<TaxObjectCode>21-100-01</TaxObjectCode>'));
  const u = calc.xmlBppu(p, [{ bulan: 11, tahun: 2026, tin: '0012345678999000', nitku: '0012345678999000000000', kode_objek: '24-104-36', dpp: 10_000_000, tarif: 2, dokumen_no: 'INV1', dokumen_tanggal: '2026-11-17', tanggal_potong: '2026-11-17' }]);
  assert.ok(u.includes('<BpuBulk') && u.includes('<TaxBase>10000000</TaxBase>') && u.includes('<GovTreasurerOpt>N/A</GovTreasurerOpt>') && u.includes('<SP2DNumber xsi:nil="true"/>'));
  const a1 = calc.xmlBpa1(p, [{ tahun: 2026, bulan_awal: 1, bulan_akhir: 12, tin: '3171234567890001', ptkp: 'K/0', posisi: 'Dokter', status_potong: 'FullYear', gaji: 120_000_000, tunjangan_lain: 1, honorarium: 0, asuransi: 2, bonus_thr: 3, iuran_pensiun: 4, tanggal_potong: '2026-12-25' }]);
  assert.ok(a1.includes('<A1Bulk') && a1.includes('<StatusOfWithholding>FullYear</StatusOfWithholding>') && a1.includes('<Article21IncomeTax>0</Article21IncomeTax>'));
  assert.throws(() => calc.xmlBp21({ tin: '1', nitku: '' }, []), /NPWP pemotong/);
  assert.equal(calc.kolomA1({ komponen_kode: 'THR', nama: 'Tunjangan Hari Raya' }), 'bonus_thr');
  assert.equal(calc.kolomA1({ komponen_kode: 'GAPOK', nama: 'Gaji pokok', dasar_bpjs: true }), 'gaji');
  assert.equal(calc.kolomA1({ komponen_kode: 'JASPEL', nama: 'Jasa pelayanan' }), 'tunjangan_lain');
});

// =============================================================================
// 2. Utang jasa vendor + PPh 23 (BPPU)
// =============================================================================
test('Utang jasa vendor + PPh 23: jurnal seimbang, BPPU, ekspor XML, batal → pembalik', opts, async () => {
  await persiapan();
  const l = await call('keu', 'POST', '/akuntansi/pajak/lawan', { jenis: 'BADAN', nama: `PT UJIF1 Bersih ${T}`, npwp: '01.234.567.8-999.000' });
  assert.equal(l.status, 201, JSON.stringify(l.json));
  ids.lawan.push(l.json.data.id);
  assert.equal(l.json.data.identitas.nitku, '0012345678999000000000');
  // Validasi: NPWP salah 422, izin 403.
  assert.equal((await call('keu', 'POST', '/akuntansi/pajak/lawan', { jenis: 'BADAN', nama: 'X', npwp: '12' })).status, 422);
  if (cookies.kasir) assert.equal((await call('kasir', 'POST', '/akuntansi/pajak/lawan', { jenis: 'BADAN', nama: 'X' })).status, 403);

  const beban = await akunId('5-2205');
  const body = { pemasok: `PT UJIF1 Bersih ${T}`, no_faktur: `UJIF1-${T}`, tanggal: HARI, jatuh_tempo: HARI, nominal: 11_100_000, akun_debit_id: beban, pph23: { lawan_id: l.json.data.id, kode_objek: '24-104-36', dpp: 10_000_000 } };
  const salahObjek = await call('keu', 'POST', '/akuntansi/hutang', { ...body, pph23: { ...body.pph23, kode_objek: '21-100-07' } });
  assert.equal(salahObjek.status, 422);
  const h = await call('keu', 'POST', '/akuntansi/hutang', body);
  assert.equal(h.status, 201, JSON.stringify(h.json));
  assert.equal(h.json.data.pph23, 200_000);
  assert.equal(Number(h.json.data.nominal), 10_900_000);
  const hutang = await queryOne('SELECT * FROM hutang WHERE id = ?', [h.json.data.id]);
  assert.equal(Number(hutang.nominal), 10_900_000, 'utang ke vendor = bruto − PPh 23');
  const j = await queryOne("SELECT * FROM jurnal WHERE sumber = 'HUTANG_MANUAL' AND ref_tipe = 'hutang' AND ref_id = ? AND status = 'POSTED'", [hutang.id]);
  const baris = await barisJurnal(j.id);
  assert.equal(assertSeimbang(baris, 'jurnal utang + PPh 23'), 11_100_000);
  assert.equal(nilai(baris, '5-2205', 'debit'), 11_100_000);
  assert.equal(nilai(baris, '2-1402', 'kredit'), 200_000, 'Cr Utang PPh 23');
  const bp = await queryOne('SELECT * FROM bukti_potong WHERE id = ?', [h.json.data.bukti_potong.id]);
  assert.deepEqual([bp.jenis, bp.kode_objek, Number(bp.dpp), Number(bp.pph), bp.jurnal_id, bp.counterpart_tin], ['BPPU', '24-104-36', 10_000_000, 200_000, j.id, '0012345678999000']);

  const [th, bl] = HARI.split('-').map(Number);
  const x = await call('keu', 'GET', `/akuntansi/pajak/ekspor/BPPU?tahun=${th}&bulan=${bl}&format=xml`);
  assert.equal(x.status, 200);
  assert.match(x.type, /xml/);
  assert.ok(x.teks.includes(`<DocumentNumber>UJIF1-${T}</DocumentNumber>`));
  const xl = await call('keu', 'GET', `/akuntansi/pajak/ekspor/BPPU?tahun=${th}&bulan=${bl}&format=xlsx`);
  assert.equal(xl.status, 200);
  assert.match(xl.type, /spreadsheetml/);
  assert.equal((await call('keu', 'GET', '/akuntansi/pajak/ekspor/XYZ?tahun=2026&bulan=1')).status, 404);
  assert.equal((await call('keu', 'GET', '/akuntansi/pajak/rekap?tahun=2026&bulan=13')).status, 400);
  const rek = await call('keu', 'GET', `/akuntansi/pajak/rekap?tahun=${th}&bulan=${bl}`);
  assert.ok(rek.json.data.bppu.pph >= 200_000);

  // Bukti potong sumber utang tidak boleh dibatalkan langsung.
  assert.equal((await call('keu', 'POST', `/akuntansi/pajak/bukti-potong/${bp.id}/batal`, { alasan: 'uji' })).status, 409);
  const b = await call('keu', 'POST', `/akuntansi/hutang/${hutang.id}/batal`, { alasan: 'salah input uji' });
  assert.equal(b.status, 200, JSON.stringify(b.json));
  assert.equal((await queryOne('SELECT status FROM hutang WHERE id = ?', [hutang.id])).status, 'BATAL');
  assert.equal((await queryOne('SELECT status FROM bukti_potong WHERE id = ?', [bp.id])).status, 'BATAL');
  const rev = await barisJurnal(b.json.data.jurnal_pembalik.id);
  assertSeimbang(rev, 'jurnal pembalik utang');
  assert.equal(nilai(rev, '2-1402', 'debit'), 200_000, 'Utang PPh 23 dibalik');
  assert.equal((await call('keu', 'POST', `/akuntansi/hutang/${hutang.id}/batal`, { alasan: 'lagi' })).status, 409);

  // Bukti potong manual (tanpa jurnal) + nomor DJP.
  const m = await call('keu', 'POST', '/akuntansi/pajak/bukti-potong', { jenis: 'BPPU', lawan_id: l.json.data.id, kode_objek: '24-104-39', bruto: 5_000_000, dokumen_no: `UJIF1-M-${T}`, dokumen_tanggal: HARI, tanggal_potong: HARI });
  assert.equal(m.status, 201, JSON.stringify(m.json));
  assert.equal(Number(m.json.data.pph), 100_000);
  assert.equal((await call('keu', 'PATCH', `/akuntansi/pajak/bukti-potong/${m.json.data.id}/djp`, { no_bupot_djp: `25A${T}` })).status, 200);
  assert.equal((await call('keu', 'POST', `/akuntansi/pajak/bukti-potong/${m.json.data.id}/batal`, { alasan: 'uji batal' })).status, 200);
});

// =============================================================================
// 3. Jasa dokter mitra (BP21)
// =============================================================================
test('Jasa dokter mitra: PPh 21 BP21 + jurnal seimbang, distribusi terkunci, bayar & batal', opts, async () => {
  await persiapan();
  const { ALASAN_MITRA } = await import('../src/modules/jaspel/jaspel.engine.js');
  const nk1 = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, ?, 'DOKTER_SPESIALIS')", [`UJIF1A${T}`, `dr. UJIF1 Mitra A ${T}`])).insertId;
  const nk2 = (await query("INSERT INTO nakes (kode, nik, nama, profesi) VALUES (?, ?, ?, 'DOKTER_SPESIALIS')", [`UJIF1B${T}`, nikUji(1), `dr. UJIF1 Mitra B ${T}`])).insertId;
  ids.nakes.push(nk1, nk2);
  let tahun = 2001 + (Date.now() % 9); // tahun lampau agar tidak tampil di atas daftar periode gaji
  let bulan = 1 + (Date.now() % 12);
  while (await queryOne('SELECT id FROM gaji_periode WHERE tahun = ? AND bulan = ?', [tahun, bulan])) bulan = (bulan % 12) + 1;
  const gid = (await query("INSERT INTO gaji_periode (tahun, bulan, tanggal_bayar, status) VALUES (?, ?, ?, 'DRAFT')", [tahun, bulan, HARI])).insertId;
  ids.gaji.push(gid);
  const tidak = [
    { alasan: ALASAN_MITRA, nama: `dr. UJIF1 Mitra A ${T}`, nominal: 12_000_000, nakes_id: nk1 },
    { alasan: ALASAN_MITRA, nama: `dr. UJIF1 Mitra B ${T}`, nominal: 3_000_000, nakes_id: nk2 },
  ];
  await query(
    `INSERT INTO jaspel_periode (gaji_periode_id, bulan_layanan, sumber_pool, persen_dibagi, jumlah_tindakan, total_jasa, total_pool, total_tersalur, total_tidak_tersalur, ringkasan)
     VALUES (?, ?, 'DITAGIH', 100, 2, 15000000, 15000000, 0, 15000000, ?)`,
    [gid, `${tahun}-${String(bulan).padStart(2, '0')}`, JSON.stringify({ per_aturan: [], tidak_tersalur: tidak, geser_bulan: 0 })],
  );
  const g = await call('sa', 'GET', `/jaspel/periode/${gid}/mitra`);
  assert.equal(g.status, 200, JSON.stringify(g.json));
  const kA = g.json.data.kandidat.find((k) => k.nakes_id === nk1);
  assert.deepEqual([kA.bruto, kA.dpp, kA.pph, kA.identitas.lengkap], [12_000_000, 6_000_000, 300_000, false]);
  if (cookies.kasir) assert.equal((await call('kasir', 'GET', `/jaspel/periode/${gid}/mitra`)).status, 403);

  // Dokter A belum punya NIK/NPWP → ditolak; isi NIK lalu tetapkan.
  const t0 = await call('sa', 'POST', `/jaspel/periode/${gid}/mitra/tetapkan`, { tanggal: HARI });
  assert.equal(t0.status, 422, JSON.stringify(t0.json));
  assert.equal(t0.json.error.code, 'IDENTITAS_PAJAK');
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS n FROM jaspel_mitra WHERE gaji_periode_id = ?', [gid])).n), 0, 'rollback penuh');
  await query('UPDATE nakes SET nik = ? WHERE id = ?', [nikUji(2), nk1]);
  assert.equal((await call('sa', 'POST', `/jaspel/periode/${gid}/mitra/tetapkan`, { tanggal: HARI, nakes_ids: [999999999] })).status, 400);
  const t1 = await call('sa', 'POST', `/jaspel/periode/${gid}/mitra/tetapkan`, { tanggal: HARI });
  assert.equal(t1.status, 200, JSON.stringify(t1.json));
  assert.equal(t1.json.data.length, 2);
  for (const lw of await query('SELECT id FROM pajak_lawan WHERE nakes_id IN (?)', [[nk1, nk2]])) ids.lawan.push(lw.id);
  const mA = await queryOne('SELECT * FROM jaspel_mitra WHERE gaji_periode_id = ? AND nakes_id = ?', [gid, nk1]);
  assert.deepEqual([Number(mA.bruto), Number(mA.pph21), Number(mA.neto)], [12_000_000, 300_000, 11_700_000]);
  const bA = await barisJurnal(mA.jurnal_id);
  assert.equal(assertSeimbang(bA, 'jurnal jasa mitra'), 12_000_000);
  assert.equal(nilai(bA, '5-1201', 'debit'), 12_000_000);
  assert.equal(nilai(bA, '2-1201', 'kredit'), 11_700_000);
  assert.equal(nilai(bA, '2-1401', 'kredit'), 300_000, 'Cr Utang PPh 21');
  const bp = await queryOne('SELECT * FROM bukti_potong WHERE id = ?', [mA.bukti_potong_id]);
  assert.deepEqual([bp.jenis, bp.kode_objek, Number(bp.deemed), Number(bp.dpp), Number(bp.pph), bp.sumber], ['BP21', '21-100-07', 50, 6_000_000, 300_000, 'JASPEL_MITRA']);

  // Idempoten & distribusi terkunci.
  assert.equal((await call('sa', 'POST', `/jaspel/periode/${gid}/mitra/tetapkan`, { tanggal: HARI })).status, 409);
  const kunci = await call('sa', 'DELETE', `/jaspel/periode/${gid}/tetapkan`);
  assert.equal(kunci.status, 409, JSON.stringify(kunci.json));

  const [th, bl] = HARI.split('-').map(Number);
  const x = await call('keu', 'GET', `/akuntansi/pajak/ekspor/BP21?tahun=${th}&bulan=${bl}`);
  assert.equal(x.status, 200, x.teks);
  assert.ok(x.teks.includes(`<DocumentNumber>JASPEL-${tahun}-${String(bulan).padStart(2, '0')}-${mA.id}</DocumentNumber>`));

  // Bayar dokter A.
  const bank = await queryOne("SELECT id, akun_id FROM rekening_kas WHERE kode = 'BANK-1'");
  assert.equal((await call('sa', 'POST', `/jaspel/mitra/${mA.id}/bayar`, { tanggal: '2000-01-01', rekening_id: bank.id })).status, 422);
  const by = await call('sa', 'POST', `/jaspel/mitra/${mA.id}/bayar`, { tanggal: HARI, rekening_id: bank.id, referensi: `TRF-${T}` });
  assert.equal(by.status, 200, JSON.stringify(by.json));
  const mA2 = await queryOne('SELECT * FROM jaspel_mitra WHERE id = ?', [mA.id]);
  const bb = await barisJurnal(mA2.jurnal_bayar_id);
  assert.equal(assertSeimbang(bb, 'jurnal bayar jasa mitra'), 11_700_000);
  assert.equal(nilai(bb, '2-1201', 'debit'), 11_700_000);
  assert.ok(bb.some((d) => d.akun_id === bank.akun_id && Number(d.kredit) === 11_700_000));
  assert.equal((await call('sa', 'POST', `/jaspel/mitra/${mA.id}/bayar`, { tanggal: HARI, rekening_id: bank.id })).status, 409);
  assert.equal((await call('sa', 'POST', `/jaspel/mitra/${mA.id}/batal`, { alasan: 'uji batal' })).status, 409, 'sudah dibayar');

  // Batal dokter B (belum dibayar) → pembalik & BP21 batal.
  const mB = await queryOne('SELECT * FROM jaspel_mitra WHERE gaji_periode_id = ? AND nakes_id = ?', [gid, nk2]);
  const bt = await call('sa', 'POST', `/jaspel/mitra/${mB.id}/batal`, { alasan: 'salah hitung uji' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  assert.equal((await queryOne('SELECT status FROM bukti_potong WHERE id = ?', [mB.bukti_potong_id])).status, 'BATAL');
  const pembalik = await queryOne("SELECT id FROM jurnal WHERE sumber = 'PEMBALIK' AND ref_tipe = 'jurnal' AND ref_id = ?", [mB.jurnal_id]);
  assertSeimbang(await barisJurnal(pembalik.id), 'pembalik jasa mitra');
  // Penyaluran ulang setelah batal diperbolehkan.
  const t2 = await call('sa', 'POST', `/jaspel/periode/${gid}/mitra/tetapkan`, { tanggal: HARI, nakes_ids: [nk2] });
  assert.equal(t2.status, 200, JSON.stringify(t2.json));
});

// =============================================================================
// 4. BPMP & BPA1 dari slip gaji
// =============================================================================
test('BPMP (TER bulanan) & BPA1 (masa terakhir) dari slip gaji yang disetujui', opts, async () => {
  await persiapan();
  const tahun = 2020 + (Date.now() % 4); // masa pajak valid ≥ 2020; periode uji dihapus di akhir
  for (const b of [3, 12]) {
    const ada = await queryOne('SELECT id FROM gaji_periode WHERE tahun = ? AND bulan = ?', [tahun, b]);
    if (ada) return; // tahun uji sudah terpakai oleh run lain — lewati tanpa mengubah data
  }
  const peg = (await query("INSERT INTO sdm_pegawai (nip, nik, nama, jenis_kelamin, ptkp, tanggal_masuk) VALUES (?, ?, ?, 'P', 'K/1', ?)", [`UJIF1${T}`, nikUji(3), `UJIF1 Pegawai ${T}`, `${tahun}-01-01`])).insertId;
  const pegTanpaNik = (await query("INSERT INTO sdm_pegawai (nip, nama, jenis_kelamin, ptkp, tanggal_masuk) VALUES (?, ?, 'L', 'TK/0', ?)", [`UJIF1X${T}`, `UJIF1 Tanpa NIK ${T}`, `${tahun}-01-01`])).insertId;
  ids.pegawai.push(peg, pegTanpaNik);
  const slip = async (gid, pegawaiId, nama, metode, bruto, tarif, pph) => {
    const s = (await query(
      `INSERT INTO gaji_slip (periode_id, pegawai_id, nama, nip, jabatan_nama, ptkp, kategori_ter, total_pendapatan, upah_bpjs, bpjs_kes_pegawai, bpjs_kes_perusahaan,
                              jht_pegawai, jht_perusahaan, jp_pegawai, jp_perusahaan, jkk, jkm, bruto_pajak, tarif_ter, pph21, metode_pph, total_potongan, neto)
       VALUES (?, ?, ?, ?, 'Perawat', 'K/1', 'B', ?, ?, 0, 40000, 20000, 0, 10000, 0, 2400, 3000, ?, ?, ?, ?, ?, ?)`,
      [gid, pegawaiId, nama, `N${pegawaiId}`, bruto - 45400, bruto - 45400, bruto, tarif, pph, metode, pph + 30000, bruto - 45400 - pph - 30000],
    )).insertId;
    await query("INSERT INTO gaji_slip_item (slip_id, komponen_kode, nama, jenis, kena_pajak, nominal) VALUES (?, 'GAPOK', 'Gaji pokok', 'PENDAPATAN', 1, ?), (?, 'THR', 'Tunjangan Hari Raya', 'PENDAPATAN', 1, 0)", [s, bruto - 45400, s]);
    return s;
  };
  const g3 = (await query("INSERT INTO gaji_periode (tahun, bulan, tanggal_bayar, status) VALUES (?, 3, ?, 'DIKUNCI')", [tahun, `${tahun}-03-25`])).insertId;
  const g12 = (await query("INSERT INTO gaji_periode (tahun, bulan, tanggal_bayar, status) VALUES (?, 12, ?, 'DISETUJUI')", [tahun, `${tahun}-12-24`])).insertId;
  ids.gajiHapus = [g3, g12];
  await slip(g3, peg, `UJIF1 Pegawai ${T}`, 'TER', 8_000_000, 1.5, 120_000);
  await slip(g12, peg, `UJIF1 Pegawai ${T}`, 'PASAL17', 8_000_000, 0, 95_000);

  const pv = await call('keu', 'GET', `/akuntansi/pajak/pratinjau/BPMP?tahun=${tahun}&bulan=3`);
  assert.equal(pv.status, 200);
  const row = pv.json.data.rows.find((r) => r.nama === `UJIF1 Pegawai ${T}`);
  assert.deepEqual([row.bruto, row.tarif, row.pph, row.ptkp, row.kode_objek], [8_000_000, 1.5, 120_000, 'K/1', '21-100-01']);
  const x = await call('keu', 'GET', `/akuntansi/pajak/ekspor/BPMP?tahun=${tahun}&bulan=3`);
  assert.equal(x.status, 200, x.teks);
  assert.ok(x.teks.includes('<Gross>8000000</Gross>') && x.teks.includes('<Rate>1.5</Rate>'));
  // Desember (metode Pasal 17) tidak masuk BPMP; masuk BPA1.
  assert.equal((await call('keu', 'GET', `/akuntansi/pajak/pratinjau/BPMP?tahun=${tahun}&bulan=12`)).json.data.rows.length, 0);
  const a1 = await call('keu', 'GET', `/akuntansi/pajak/pratinjau/BPA1?tahun=${tahun}`);
  const r1 = a1.json.data.rows.find((r) => r.nama === `UJIF1 Pegawai ${T}`);
  assert.deepEqual([r1.bulan_awal, r1.bulan_akhir, r1.status_potong, r1.gaji, r1.asuransi, r1.iuran_pensiun, r1.pph_setahun], [3, 12, 'PartialYear', 2 * (8_000_000 - 45400), 2 * 45400, 2 * 30000, 215_000]);
  // Slip pegawai tanpa NIK → ekspor ditolak dengan daftar masalah.
  await slip(g3, pegTanpaNik, `UJIF1 Tanpa NIK ${T}`, 'TER', 5_000_000, 0.75, 37_500);
  const tolak = await call('keu', 'GET', `/akuntansi/pajak/ekspor/BPMP?tahun=${tahun}&bulan=3`);
  assert.equal(tolak.status, 422);
  assert.equal(tolak.json.error.code, 'DATA_BELUM_LENGKAP');
  if (cookies.kasir) assert.equal((await call('kasir', 'GET', `/akuntansi/pajak/ekspor/BPMP?tahun=${tahun}&bulan=3`)).status, 403);
});

// =============================================================================
// 5. Penggantian obat JKN → jurnal kas keluar + rekap kas kasir
// =============================================================================
test('penggantian_obat.dibayar → jurnal Dr Beban penggantian / Cr Kas (seimbang) & rekap kas kasir konsisten', opts, async () => {
  await persiapan();
  const item = await queryOne(
    `SELECT ri.id, ri.resep_id, ri.barang_id, r.depo_id FROM resep_item ri JOIN resep r ON r.id = ri.resep_id
      WHERE NOT EXISTS (SELECT 1 FROM resep_kekosongan k WHERE k.resep_item_id = ri.id) ORDER BY ri.id DESC LIMIT 1`,
  );
  if (!item) return; // DB tanpa resep (lewati)
  const kasir = await queryOne("SELECT id FROM pengguna WHERE username = 'kasir.lina'") ?? (await queryOne("SELECT id FROM pengguna WHERE username = 'admin'"));
  const { rekapKasir } = await import('../src/modules/billing/billing.service.js');
  const sebelum = await rekapKasir({ tanggal: HARI, kasir_id: kasir.id });
  const no = `PGO-UJIF1-${T}`;
  const kid = (await query(
    `INSERT INTO resep_kekosongan (resep_id, resep_item_id, barang_id, depo_id, jenis, qty_resep, qty_diberikan, qty_kurang, alasan, tindak_lanjut,
                                   hak_penggantian, penggantian_status, nominal_disetujui, bayar_no_bukti, bayar_metode, bayar_penerima, bayar_oleh, bayar_at)
     VALUES (?, ?, ?, ?, 'TIDAK_TERLAYANI', 1, 0, 1, 'STOK_KOSONG', 'BELI_LUAR', 1, 'DIBAYAR', 85000, ?, 'TUNAI', 'Pasien uji', ?, NOW())`,
    [item.resep_id, item.id, item.barang_id, item.depo_id, no, kasir.id],
  )).insertId;
  try {
    const { postPenggantianObat } = await import('../src/modules/akuntansi/posting-f1.js');
    assert.equal(await postPenggantianObat(kid), 'POSTED');
    assert.equal(await postPenggantianObat(kid), 'SKIP', 'idempoten');
    const j = await queryOne("SELECT * FROM jurnal WHERE sumber = 'PENGGANTIAN_OBAT' AND ref_id = ? AND status = 'POSTED'", [kid]);
    const b = await barisJurnal(j.id);
    assert.equal(assertSeimbang(b, 'jurnal penggantian obat'), 85_000);
    assert.equal(nilai(b, '5-1105', 'debit'), 85_000, 'Dr Beban penggantian obat');
    const kasTunai = await queryOne("SELECT akun_id FROM akun_pemetaan WHERE kunci = 'KAS.TUNAI' AND unit_id = 0");
    assert.ok(b.some((d) => d.akun_id === kasTunai.akun_id && Number(d.kredit) === 85_000), 'Cr kas kasir');
    assert.equal(j.tanggal, HARI);
    const sesudah = await rekapKasir({ tanggal: HARI, kasir_id: kasir.id });
    assert.equal(sesudah.penggantian_obat.total - sebelum.penggantian_obat.total, 85_000);
    assert.ok(sesudah.penggantian_obat.transaksi.some((t) => t.no_bukti === no && t.jumlah === 85_000));
    assert.equal(sesudah.total_kas, sesudah.total + sesudah.deposit.terima - sesudah.deposit.refund - sesudah.penggantian_obat.total, 'total kas = penerimaan − kas keluar');
  } finally {
    // Bersihkan data uji (jurnal uji dibalik agar saldo kas tetap).
    const j = await queryOne("SELECT id FROM jurnal WHERE sumber = 'PENGGANTIAN_OBAT' AND ref_id = ? AND status = 'POSTED'", [kid]);
    if (j) {
      const { transaction } = await import('../src/db/pool.js');
      const { reverseJurnal } = await import('../src/modules/akuntansi/jurnal.service.js');
      await transaction((conn) => reverseJurnal(conn, j.id, { alasan: 'Data uji UJIF1' }));
    }
    await query('DELETE FROM resep_kekosongan WHERE id = ?', [kid]);
  }
});
