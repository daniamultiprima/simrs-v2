/**
 * Uji PENJAMINAN LANJUTAN (ANALISIS-GAP-2026-NOV N1-09, N2-03 s.d. N2-06) — migrasi 675–679.
 *
 *  1. Fungsi murni: pembagian multi-penjamin (COB), risk sharing POJK 36/2025, tambah bulan.
 *  2. Multi-penjamin KLL: Jasa Raharja (plafon bawaan) → BPJS; finalisasi → porsi per penjamin,
 *     jurnal TAGIHAN_FINAL satu Dr piutang per penjamin (seimbang), kartu piutang PENJAMIN per
 *     penjamin; tanggungan manual ditolak; invoice kolektif hanya porsi penjamin tsb; kembali satu
 *     penjamin → piutang porsi lama BATAL, jurnal lama dibalik.
 *  3. Risk sharing kontrak asuransi (RJ 5%, maks Rp300 rb) saat finalisasi.
 *  4. JKN tertunda: catat, validasi 3 bulan, finalisasi tagihan ditahan (409), surat Dinsos, aktif
 *     kembali, konversi ke JKN (riwayat penjamin), izin 403.
 *  5. Kasus kecelakaan kerja: validasi program/perusahaan, tenggat 12 bulan otomatis, pengingat.
 *  6. Alat bantu: resep spesialis, plafon kelas, tagihan terpisah, frekuensi 409, batal.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/penjaminan-lanjutan.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306. Data uji berawalan "UJIPJL".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { formatDate } = await import('../src/utils/date.js');
const { bagiPorsi } = await import('../src/modules/billing/cob.calc.js');
const { hitungKontrak, hitungRiskSharing, konfigRiskSharing } = await import('../src/modules/kontrak/kontrak.calc.js');
const { tambahBulan } = await import('../src/modules/kontrak/kasus.service.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM kunjungan_penjamin_cob LIMIT 1');
    await queryOne('SELECT 1 FROM alat_bantu_klaim LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306, migrasi 675–679) tidak tersedia' };

const T = Date.now().toString().slice(-6);
const HARI = formatDate();
const ids = { pasien: [], kunjungan: [], penjamin: [], kontrak: [], kasus: [], jkn: [], abk: [], peran: [], pengguna: [] };
const cookies = {};
let server;
let base;
let siap = null;
let n = 0;

const tokenUntuk = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;

async function setup() {
  const { createApp } = await import('../src/app.js');
  cookies.admin = tokenUntuk(await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'"));
  // Pengguna tanpa izin penjaminan (uji 403).
  const peran = (await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJIPJL_${T}`, `Uji PJL ${T}`, JSON.stringify(['dashboard.lihat', 'kasir.lihat'])])).insertId;
  ids.peran.push(peran);
  const pg = (await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'Uji PJL', 'x', ?)", [`ujipjl.${T}`, peran])).insertId;
  ids.pengguna.push(pg);
  cookies.terbatas = tokenUntuk(await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [pg]));

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  ids.bpjs = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.umum = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  ids.jr = (await query("INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, 'JAMINAN_LAIN')", [`UJIPJLJR${T}`, `UJIPJL Jasa Raharja ${T}`])).insertId;
  ids.asr = (await query("INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, 'ASURANSI')", [`UJIPJLAS${T}`, `UJIPJL Asuransi ${T}`])).insertId;
  ids.penjamin.push(ids.jr, ids.asr);
  await query("INSERT INTO penjamin_plafon_cob (penjamin_id, jenis_kasus, plafon) VALUES (?, 'KLL', 20000000)", [ids.jr]);
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'UJIPJL Poli', 'POLI', 'J')", [`UJIPJL${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'UJIPJL Dokter Umum', 'DOKTER')", [`UJIPJLD${T}`])).insertId;
  ids.spesialis = (await query("INSERT INTO nakes (kode, nama, profesi, spesialisasi) VALUES (?, 'UJIPJL Dokter Mata', 'DOKTER_SPESIALIS', 'Sp.M')", [`UJIPJLS${T}`])).insertId;
  ids.kelas1 = (await queryOne("SELECT id FROM kelas WHERE kode_bpjs = '1' LIMIT 1"))?.id ?? null;
}
const ready = () => (siap ??= setup());

const call = (method, path, body, siapa = 'admin') =>
  fetch(`${base}${path}`, {
    method,
    headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));

const tunggu = async (fn, pesan) => {
  for (let i = 0; i < 80; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  const gagal = await query('SELECT sumber, ref_id, pesan FROM akuntansi_posting_gagal WHERE selesai = 0 ORDER BY id DESC LIMIT 3');
  throw new Error(`${pesan} — posting gagal terakhir: ${JSON.stringify(gagal)}`);
};

/** Kunjungan + tagihan TERBUKA bernilai `nominal` (satu item administrasi). */
async function kunjunganTagihan(penjaminId, nominal, { jenis = 'RJ', kelasHakId = null, noKartu = null } = {}) {
  n += 1;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, no_bpjs) VALUES (?, ?, 'L', '1980-01-01', ?)", [`J${T}${n}`, `UJIPJL PASIEN ${n}`, noKartu])).insertId;
  ids.pasien.push(pasienId);
  const kid = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, kelas_hak_id, no_kartu, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DILAYANI')",
    [`UJIPJL-${T}-${n}`, pasienId, jenis, ids.unit, ids.dokter, penjaminId, kelasHakId, noKartu],
  )).insertId;
  ids.kunjungan.push(kid);
  let tid = null;
  if (nominal) {
    const { addItem } = await import('../src/modules/billing/billing.core.js');
    tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'UJIPJL layanan', unitId: ids.unit, qty: 1, harga: nominal }));
  }
  return { pasienId, kid, tid };
}

const jurnalTagihan = (tid) =>
  queryOne("SELECT * FROM jurnal WHERE sumber = 'TAGIHAN_FINAL' AND ref_tipe = 'tagihan' AND ref_id = ? AND status = 'POSTED' ORDER BY id DESC LIMIT 1", [tid]);

after(async () => {
  if (dbOk && siap) {
    for (const id of ids.abk) await query('UPDATE alat_bantu_klaim SET status = IF(status = \'BATAL\', status, \'BATAL\') WHERE id = ?', [id]).catch(() => {});
    for (const id of ids.kunjungan) await query('DELETE FROM kunjungan_penjamin_cob WHERE kunjungan_id = ?', [id]).catch(() => {});
    await query('DELETE FROM penjamin_plafon_cob WHERE penjamin_id IN (?)', [ids.penjamin]).catch(() => {});
    for (const id of ids.kontrak) await query('UPDATE kontrak_penjamin SET aktif = 0 WHERE id = ?', [id]).catch(() => {});
    await query('UPDATE penjamin SET aktif = 0 WHERE id IN (?)', [ids.penjamin]).catch(() => {});
    await query('UPDATE unit SET aktif = 0 WHERE id = ?', [ids.unit]).catch(() => {});
    await query('UPDATE nakes SET aktif = 0 WHERE id IN (?)', [[ids.dokter, ids.spesialis]]).catch(() => {});
    for (const id of ids.pengguna) await query('DELETE FROM pengguna WHERE id = ?', [id]).catch(() => {});
    for (const id of ids.peran) await query('DELETE FROM peran WHERE id = ?', [id]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

// =============================================================================
// 1. FUNGSI MURNI
// =============================================================================
test('bagiPorsi: KLL Jasa Raharja s.d. plafon → BPJS sisa; invarian diskon + Σporsi + pasien = total', () => {
  const r = bagiPorsi({ total: 30_000_000, diskon: 0, penjamin: [{ penjamin_id: 4, plafon: 20_000_000 }, { penjamin_id: 2 }] });
  assert.deepEqual(r.porsi.map((p) => p.nominal), [20_000_000, 10_000_000]);
  assert.equal(r.bagian_pasien, 0);
  assert.equal(r.diskon + r.ditanggung + r.bagian_pasien, r.total);
  // Di bawah plafon → seluruhnya penjamin I, penjamin II Rp0.
  const k = bagiPorsi({ total: 5_000_000, diskon: 500_000, penjamin: [{ penjamin_id: 4, plafon: 20_000_000 }, { penjamin_id: 2 }] });
  assert.deepEqual(k.porsi.map((p) => p.nominal), [4_500_000, 0]);
  assert.equal(k.diskon + k.ditanggung + k.bagian_pasien, k.total);
});

test('bagiPorsi: JKN tanpa selisih naik kelas → asuransi tambahan s.d. plafon; sisa & risk sharing ke pasien', () => {
  const r = bagiPorsi({
    total: 12_000_000,
    diskon: 0,
    penjamin: [
      { penjamin_id: 2, kecualiSelisih: 2_000_000 },
      { penjamin_id: 9, plafon: 1_500_000, riskSharing: { persen: 5, maks: 3_000_000 } },
    ],
  });
  assert.equal(r.porsi[0].nominal, 10_000_000);
  assert.equal(r.porsi[1].risk_sharing, 75_000);
  assert.equal(r.porsi[1].nominal, 1_425_000);
  assert.equal(r.bagian_pasien, 500_000 + 75_000);
  assert.equal(r.diskon + r.ditanggung + r.bagian_pasien, r.total);
  // Alasan nol (bukan peserta kontrak) → penjamin itu Rp0, lanjut ke berikutnya.
  const z = bagiPorsi({ total: 1000, penjamin: [{ penjamin_id: 1, alasanNol: 'bukan peserta' }, { penjamin_id: 2 }] });
  assert.deepEqual(z.porsi.map((p) => p.nominal), [0, 1000]);
});

test('Risk sharing POJK 36/2025: 5%, maks Rp300 rb RJ / Rp3 jt RI; konfigurasi kontrak & produk', () => {
  assert.equal(hitungRiskSharing(1_000_000, { persen: 5, maks: 300_000 }), 50_000);
  assert.equal(hitungRiskSharing(10_000_000, { persen: 5, maks: 300_000 }), 300_000);
  assert.equal(hitungRiskSharing(100_000_000, { persen: 5, maks: 3_000_000 }), 3_000_000);
  assert.equal(hitungRiskSharing(1_000_000, null), 0);
  const kontrak = { rs_aktif: 1, rs_persen: 5, rs_maks_rj: 300000, rs_maks_ri: 3000000, rs_berlaku_mulai: '2026-03-22' };
  assert.deepEqual(konfigRiskSharing(kontrak, null, { jenisKunjungan: 'RI', tanggal: '2026-11-01' }), { persen: 5, maks: 3000000, jenis: 'RI' });
  assert.equal(konfigRiskSharing(kontrak, null, { jenisKunjungan: 'RJ', tanggal: '2026-03-21' }), null, 'sebelum berlaku');
  assert.equal(konfigRiskSharing({ ...kontrak, rs_aktif: 0 }, null, { jenisKunjungan: 'RJ', tanggal: '2026-11-01' }), null, 'nonaktif');
  assert.deepEqual(konfigRiskSharing(kontrak, { rs_persen: 10, rs_maks_rj: 500000 }, { jenisKunjungan: 'IGD', tanggal: '2026-11-01' }), { persen: 10, maks: 500000, jenis: 'RJ' });
  // hitungKontrak: tanpa risk sharing = perilaku lama; dengan → dipindah ke bagian pasien, invarian tetap.
  const items = [{ id: 1, sumber: 'TINDAKAN', qty: 1, harga: 2_000_000, subtotal: 2_000_000 }];
  const lama = hitungKontrak(items, { diskon: [{ sumber: 'SEMUA', tipe: 'PERSEN', nilai: 10 }] });
  assert.equal(lama.ditanggung, 1_800_000);
  assert.equal(lama.rincian.risk_sharing, null);
  const rs = hitungKontrak(items, { diskon: [{ sumber: 'SEMUA', tipe: 'PERSEN', nilai: 10 }], riskSharing: { persen: 5, maks: 300_000, jenis: 'RJ' } });
  assert.equal(rs.ditanggung, 1_710_000);
  assert.equal(rs.bagian_pasien, 90_000);
  assert.equal(rs.diskon + rs.ditanggung + rs.bagian_pasien, rs.total);
});

test('tambahBulan: akhir bulan dipotong, 12 bulan', () => {
  assert.equal(tambahBulan('2026-01-31', 1), '2026-02-28');
  assert.equal(tambahBulan('2026-08-31', 3), '2026-11-30');
  assert.equal(tambahBulan('2026-11-17', 12), '2027-11-17');
});

// =============================================================================
// 2. MULTI-PENJAMIN — billing, jurnal, piutang, invoice
// =============================================================================
test('Multi-penjamin KLL: validasi urutan, porsi JR (plafon bawaan) → BPJS, jurnal & piutang per penjamin, invoice per porsi, kembali satu penjamin', opts, async () => {
  await ready();
  const { kid, tid, pasienId } = await kunjunganTagihan(ids.bpjs, 30_000_000, { noKartu: `00012${T}99`.slice(0, 13) });

  // Kasus KLL milik pasien.
  const ks = await call('POST', '/kontrak/penjaminan/kasus', { pasien_id: pasienId, kunjungan_id: kid, jenis: 'KLL', tanggal_kejadian: HARI, no_lp: `LP/${T}`, instansi_polisi: 'Polres Uji' });
  assert.equal(ks.status, 201, JSON.stringify(ks.json));
  ids.kasus.push(ks.json.data.id);
  assert.equal(ks.json.data.tenggat_klaim, null, 'KLL tanpa tenggat bawaan');

  // Validasi urutan.
  let r = await call('PUT', `/kunjungan/${kid}/multi-penjamin`, { penjamin: [{ penjamin_id: ids.bpjs }], alasan: 'uji satu saja' });
  assert.equal(r.status, 422, 'minimal 2 penjamin');
  r = await call('PUT', `/kunjungan/${kid}/multi-penjamin`, { penjamin: [{ penjamin_id: ids.jr }, { penjamin_id: ids.asr }], alasan: 'uji tanpa utama' });
  assert.equal(r.status, 422, 'penjamin utama wajib');
  r = await call('PUT', `/kunjungan/${kid}/multi-penjamin`, { penjamin: [{ penjamin_id: ids.jr }, { penjamin_id: ids.jr }], alasan: 'uji ganda' });
  assert.equal(r.status, 422, 'ganda');
  r = await call('PUT', `/kunjungan/${kid}/multi-penjamin`, { penjamin: [{ penjamin_id: ids.jr, kecuali_selisih_kelas: true }, { penjamin_id: ids.bpjs }], alasan: 'uji selisih non bpjs' });
  assert.equal(r.status, 422, 'kecuali selisih hanya BPJS');
  r = await call('PUT', `/kunjungan/${kid}/multi-penjamin`, { penjamin: [{ penjamin_id: ids.jr }, { penjamin_id: ids.bpjs }], alasan: 'x' });
  assert.equal(r.status, 422, 'alasan min 5');
  r = await call('PUT', `/kunjungan/${kid}/multi-penjamin`, { penjamin: [{ penjamin_id: ids.jr, kasus_id: ks.json.data.id, no_jaminan: `GL-${T}` }, { penjamin_id: ids.bpjs }], alasan: 'Pasien KLL — JR penjamin I' }, 'terbatas');
  assert.equal(r.status, 403, 'tanpa izin');
  r = await call('PUT', `/kunjungan/${kid}/multi-penjamin`, { penjamin: [{ penjamin_id: ids.jr, kasus_id: ks.json.data.id, no_jaminan: `GL-${T}` }, { penjamin_id: ids.bpjs }], alasan: 'Pasien KLL — JR penjamin I' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(Number(r.json.data.urutan[0].plafon), 20_000_000, 'plafon bawaan KLL');
  assert.equal(r.json.data.urutan[1].penjamin_id, ids.bpjs);

  // Penjamin utama tidak boleh diganti ke penjamin di luar urutan.
  const ub = await call('PATCH', `/kunjungan/${kid}`, { penjamin_id: ids.umum, alasan: 'uji ganti penjamin utama' });
  assert.equal(ub.status, 422, JSON.stringify(ub.json));

  // Simulasi kasir.
  const sim = await call('GET', `/billing/tagihan/${tid}/porsi-penjamin`);
  assert.equal(sim.status, 200);
  assert.deepEqual(sim.json.data.simulasi.porsi.map((p) => p.nominal), [20_000_000, 10_000_000]);

  // Tanggungan manual ditolak.
  const man = await call('PATCH', `/billing/tagihan/${tid}/penjamin`, { ditanggung: 1000 });
  assert.equal(man.status, 409);
  assert.equal(man.json.error.code, 'MULTI_PENJAMIN');

  // Finalisasi → porsi tersimpan.
  const f = await call('POST', `/billing/tagihan/${tid}/final`);
  assert.equal(f.status, 200, JSON.stringify(f.json));
  assert.equal(f.json.data.ditanggung, 30_000_000);
  assert.equal(f.json.data.sisa, 0);
  assert.deepEqual(f.json.data.porsi_penjamin.map((p) => [p.penjamin_id, p.nominal]), [[ids.jr, 20_000_000], [ids.bpjs, 10_000_000]]);

  // Urutan terkunci setelah FINAL.
  const kunci = await call('PUT', `/kunjungan/${kid}/multi-penjamin`, { penjamin: [], alasan: 'uji kunci final' });
  assert.equal(kunci.status, 409);

  // Jurnal: satu Dr piutang per penjamin, seimbang; kartu piutang PENJAMIN per penjamin.
  const j = await tunggu(() => jurnalTagihan(tid), 'jurnal tagihan multi-penjamin tidak terbentuk');
  const det = await query('SELECT * FROM jurnal_detail WHERE jurnal_id = ?', [j.id]);
  const D = det.reduce((s, d) => s + Number(d.debit), 0);
  const K = det.reduce((s, d) => s + Number(d.kredit), 0);
  assert.equal(D, K, 'seimbang');
  assert.equal(D, 30_000_000);
  const drPj = det.filter((d) => Number(d.debit) > 0 && d.penjamin_id);
  assert.deepEqual(drPj.map((d) => [Number(d.penjamin_id), Number(d.debit)]).sort((a, b) => b[1] - a[1]), [[ids.jr, 20_000_000], [ids.bpjs, 10_000_000]]);
  const piutang = await query("SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = 'PENJAMIN' AND status <> 'BATAL' ORDER BY nominal DESC", [tid]);
  assert.deepEqual(piutang.map((p) => [Number(p.penjamin_id), Number(p.nominal)]), [[ids.jr, 20_000_000], [ids.bpjs, 10_000_000]]);
  assert.equal(piutang.find((p) => Number(p.penjamin_id) === ids.bpjs).status_klaim, 'BELUM_DIAJUKAN');
  assert.equal(piutang.find((p) => Number(p.penjamin_id) === ids.jr).status_klaim, null);
  assert.equal(await queryOne("SELECT id FROM piutang WHERE tagihan_id = ? AND porsi = 'PASIEN' AND status <> 'BATAL'", [tid]), null, 'tanpa porsi pasien');
  // Akun piutang JR (jaminan lain) berbeda dari piutang BPJS.
  assert.notEqual(piutang[0].akun_id, piutang[1].akun_id);

  // Invoice kolektif ke JR: hanya porsi JR.
  const kand = await call('GET', `/kontrak/invoice/kandidat?penjamin_id=${ids.jr}&dari=${HARI}&sampai=${HARI}`);
  assert.equal(kand.status, 200);
  const baris = kand.json.data.find((x) => x.tagihan_id === tid);
  assert.ok(baris, 'tagihan muncul di kandidat JR');
  assert.equal(Number(baris.ditanggung), 20_000_000);
  const inv = await call('POST', '/kontrak/invoice', { penjamin_id: ids.jr, dari: HARI, sampai: HARI });
  assert.equal(inv.status, 201, JSON.stringify(inv.json));
  assert.equal(Number(inv.json.data.total), 20_000_000);
  const item = await queryOne('SELECT * FROM invoice_penjamin_item WHERE invoice_id = ?', [inv.json.data.id]);
  assert.equal(Number(item.penjamin_id), ids.jr);
  // Porsi yang sudah di-invoice mengunci perubahan nilai.
  const hu = await call('POST', `/billing/tagihan/${tid}/porsi-penjamin/hitung-ulang`);
  assert.equal(hu.status, 409);
  const { piutangInvoice } = await import('../src/modules/akuntansi/posting-invoice.js');
  const pInv = await piutangInvoice(undefined, inv.json.data.id);
  assert.deepEqual(pInv.map((p) => Number(p.penjamin_id)), [ids.jr], 'piutang invoice hanya porsi JR');
  assert.equal((await call('POST', `/kontrak/invoice/${inv.json.data.id}/batal`)).status, 200);

  // Buka kembali → hapus multi-penjamin → satu penjamin BPJS ditanggung penuh → piutang JR BATAL, jurnal lama dibalik.
  assert.equal((await call('POST', `/billing/tagihan/${tid}/buka`, { alasan: 'uji kembali satu penjamin' })).status, 200);
  const hapus = await call('PUT', `/kunjungan/${kid}/multi-penjamin`, { penjamin: [], alasan: 'Bukan kasus KLL, salah input' });
  assert.equal(hapus.status, 200, JSON.stringify(hapus.json));
  assert.equal(hapus.json.data.urutan.length, 0);
  const t0 = await queryOne('SELECT ditanggung FROM tagihan WHERE id = ?', [tid]);
  assert.equal(Number(t0.ditanggung), 0, 'tanggungan dinolkan');
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS n FROM tagihan_porsi_penjamin WHERE tagihan_id = ?', [tid])).n), 0);
  assert.equal((await call('PATCH', `/billing/tagihan/${tid}/penjamin`, { ditanggung: 30_000_000 })).status, 200);
  const f2 = await call('POST', `/billing/tagihan/${tid}/final`);
  assert.equal(f2.status, 200, JSON.stringify(f2.json));
  await tunggu(async () => {
    const j2 = await jurnalTagihan(tid);
    return j2 && j2.id !== j.id ? j2 : null;
  }, 'jurnal ulang tidak terbentuk');
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [j.id])).status, 'DIBATALKAN', 'jurnal multi-penjamin lama dibalik');
  const pt2 = await query("SELECT penjamin_id, nominal, status FROM piutang WHERE tagihan_id = ? AND porsi = 'PENJAMIN' ORDER BY id", [tid]);
  assert.equal(pt2.find((p) => Number(p.penjamin_id) === ids.jr).status, 'BATAL');
  const bp = pt2.find((p) => Number(p.penjamin_id) === ids.bpjs);
  assert.equal(Number(bp.nominal), 30_000_000);
  assert.equal(bp.status, 'TERBUKA');
  // Saldo piutang JR di buku besar untuk tagihan ini kembali nol (jurnal asal + pembaliknya).
  const neto = await queryOne(
    `SELECT COALESCE(SUM(d.debit - d.kredit), 0) AS s FROM jurnal_detail d JOIN jurnal jj ON jj.id = d.jurnal_id
      WHERE d.penjamin_id = ? AND (jj.id = ? OR (jj.sumber = 'PEMBALIK' AND jj.ref_tipe = 'jurnal' AND jj.ref_id = ?))`,
    [ids.jr, j.id, j.id],
  );
  assert.equal(Number(neto.s), 0, 'piutang JR di buku besar kembali nol');
});

// =============================================================================
// 3. RISK SHARING
// =============================================================================
test('Risk sharing kontrak asuransi (RJ 5%, maks Rp300 rb) diterapkan saat finalisasi', opts, async () => {
  await ready();
  const k = await call('POST', '/kontrak', {
    penjamin_id: ids.asr, no_kontrak: `UJIPJL-${T}`, nama: `Kontrak UJIPJL ${T}`, berlaku_mulai: '2026-01-01', berlaku_sampai: '2027-12-31',
    rs_aktif: true, rs_persen: 5, rs_maks_rj: 300000, rs_maks_ri: 3000000,
  });
  assert.equal(k.status, 201, JSON.stringify(k.json));
  ids.kontrak.push(k.json.data.id);
  assert.equal(Number(k.json.data.rs_aktif), 1);
  const bad = await call('POST', '/kontrak', { penjamin_id: ids.asr, no_kontrak: `UJIPJLX-${T}`, nama: 'x', berlaku_mulai: '2026-01-01', berlaku_sampai: '2027-12-31', rs_persen: 150 });
  assert.equal(bad.status, 422, 'persen > 100 ditolak');

  const { tid } = await kunjunganTagihan(ids.asr, 1_000_000);
  const f = await call('POST', `/billing/tagihan/${tid}/final`);
  assert.equal(f.status, 200, JSON.stringify(f.json));
  assert.equal(f.json.data.ditanggung, 950_000);
  assert.equal(f.json.data.sisa, 50_000);
  const tk = await queryOne('SELECT rincian FROM tagihan_kontrak WHERE tagihan_id = ?', [tid]);
  const rinci = typeof tk.rincian === 'string' ? JSON.parse(tk.rincian) : tk.rincian;
  assert.equal(rinci.risk_sharing.nominal, 50_000);

  const { tid: tid2 } = await kunjunganTagihan(ids.asr, 10_000_000);
  const f2 = await call('POST', `/billing/tagihan/${tid2}/final`);
  assert.equal(f2.json.data.sisa, 300_000, 'maks Rp300 rb RJ');

  // Nonaktifkan → tanpa porsi pasien (perilaku lama).
  assert.equal((await call('PATCH', `/kontrak/${k.json.data.id}`, { rs_aktif: false })).status, 200);
  const { tid: tid3 } = await kunjunganTagihan(ids.asr, 1_000_000);
  const f3 = await call('POST', `/billing/tagihan/${tid3}/final`);
  assert.equal(f3.json.data.ditanggung, 1_000_000);
});

// =============================================================================
// 4. JKN TERTUNDA
// =============================================================================
test('JKN tertunda: catat, batas 3 bulan, finalisasi ditahan, surat Dinsos, aktif kembali, konversi ke JKN', opts, async () => {
  await ready();
  const noKartu = `0009${T}123`.slice(0, 13);
  const { kid, tid } = await kunjunganTagihan(ids.umum, 250_000, { noKartu });
  const kuno = await call('POST', '/kontrak/penjaminan/jkn-tertunda', { kunjungan_id: kid, tanggal_nonaktif: tambahBulan(HARI, -4) });
  assert.equal(kuno.status, 422, 'lewat 3 bulan');
  const depan = await call('POST', '/kontrak/penjaminan/jkn-tertunda', { kunjungan_id: kid, tanggal_nonaktif: tambahBulan(HARI, 1) });
  assert.equal(depan.status, 422, 'tanggal masa depan');
  const tanpaIzin = await call('POST', '/kontrak/penjaminan/jkn-tertunda', { kunjungan_id: kid, tanggal_nonaktif: HARI }, 'terbatas');
  assert.equal(tanpaIzin.status, 403);
  const c = await call('POST', '/kontrak/penjaminan/jkn-tertunda', { kunjungan_id: kid, tanggal_nonaktif: HARI, jenis_peserta: 'PBI APBN', keterangan_status: 'NONAKTIF SEMENTARA' });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  ids.jkn.push(c.json.data.id);
  assert.equal(c.json.data.batas_layanan, tambahBulan(HARI, 3));
  assert.equal(c.json.data.no_kartu, noKartu);
  assert.equal((await call('POST', '/kontrak/penjaminan/jkn-tertunda', { kunjungan_id: kid, tanggal_nonaktif: HARI })).status, 409, 'ganda');

  // Kasir: finalisasi ditahan.
  const f = await call('POST', `/billing/tagihan/${tid}/final`);
  assert.equal(f.status, 409);
  assert.equal(f.json.error.code, 'JKN_TERTUNDA');
  const fx = await call('POST', `/billing/tagihan/${tid}/final`, { abaikan_jkn_tertunda: true, alasan_jkn_tertunda: 'x' });
  assert.equal(fx.status, 400, 'alasan wajib');
  const d = await call('GET', `/billing/tagihan/${tid}`);
  assert.equal(d.json.data.jkn_tertunda.status, 'MENUNGGU');

  // Surat Dinsos.
  assert.equal((await call('GET', `/kontrak/penjaminan/jkn-tertunda/${c.json.data.id}/surat`)).status, 409, 'belum terbit');
  assert.equal((await call('POST', `/kontrak/penjaminan/jkn-tertunda/${c.json.data.id}/surat`, {})).status, 422, 'dinsos wajib');
  const s = await call('POST', `/kontrak/penjaminan/jkn-tertunda/${c.json.data.id}/surat`, { dinsos_tujuan: 'Dinas Sosial Kota Uji' });
  assert.equal(s.status, 200, JSON.stringify(s.json));
  assert.match(s.json.data.surat_no, /^SKJ-/);
  const s2 = await call('POST', `/kontrak/penjaminan/jkn-tertunda/${c.json.data.id}/surat`, {});
  assert.equal(s2.json.data.surat_no, s.json.data.surat_no, 'idempoten');
  const cetak = await call('GET', `/kontrak/penjaminan/jkn-tertunda/${c.json.data.id}/surat`);
  assert.equal(cetak.status, 200);
  assert.equal(cetak.json.data.no_kartu, noKartu, 'surat memuat No. kartu lengkap');

  // Pengingat & laporan.
  const l = await call('GET', '/kontrak/penjaminan/jkn-tertunda?jatuh_tempo=120&status=MENUNGGU');
  assert.ok(l.json.data.some((x) => x.id === c.json.data.id));

  // Konversi sebelum aktif ditolak; aktif kembali; konversi → penjamin BPJS + riwayat + data SEP backdate.
  assert.equal((await call('POST', `/kontrak/penjaminan/jkn-tertunda/${c.json.data.id}/konversi`, {})).status, 409);
  assert.equal((await call('POST', `/kontrak/penjaminan/jkn-tertunda/${c.json.data.id}/aktif`, { tanggal_aktif: tambahBulan(HARI, 1) })).status, 422);
  const a = await call('POST', `/kontrak/penjaminan/jkn-tertunda/${c.json.data.id}/aktif`, { tanggal_aktif: HARI });
  assert.equal(a.status, 200);
  const fa = await call('POST', `/billing/tagihan/${tid}/final`);
  assert.equal(fa.status, 409, 'aktif kembali tetapi belum dikonversi');
  const kv = await call('POST', `/kontrak/penjaminan/jkn-tertunda/${c.json.data.id}/konversi`, {});
  assert.equal(kv.status, 200, JSON.stringify(kv.json));
  assert.equal(kv.json.data.data.status, 'DIKONVERSI');
  assert.equal(kv.json.data.sep_backdate.jnsPengajuan, '1');
  assert.equal(kv.json.data.sep_backdate.noKartu, noKartu);
  const k = await queryOne('SELECT penjamin_id FROM kunjungan WHERE id = ?', [kid]);
  assert.equal(Number(k.penjamin_id), ids.bpjs);
  assert.ok(await queryOne('SELECT id FROM kunjungan_penjamin_riwayat WHERE kunjungan_id = ?', [kid]), 'riwayat penjamin tercatat');
  assert.equal(Number((await queryOne('SELECT penjamin_id FROM tagihan WHERE id = ?', [tid])).penjamin_id), ids.bpjs, 'tagihan ikut berpindah');
  // Sesudah konversi tagihan boleh difinalkan.
  assert.equal((await call('POST', `/billing/tagihan/${tid}/final`)).status, 200);
  const tutup = await call('POST', `/kontrak/penjaminan/jkn-tertunda/${c.json.data.id}/tutup`, { status: 'BATAL', alasan: 'sudah dikonversi' });
  assert.equal(tutup.status, 409);
});

// =============================================================================
// 5. KASUS KECELAKAAN KERJA
// =============================================================================
test('Kasus kecelakaan kerja: program & perusahaan wajib, tenggat 12 bulan otomatis, pengingat, 404/422', opts, async () => {
  await ready();
  const { pasienId, kid } = await kunjunganTagihan(ids.umum, 0);
  const kurang = await call('POST', '/kontrak/penjaminan/kasus', { pasien_id: pasienId, jenis: 'KK', tanggal_kejadian: HARI });
  assert.equal(kurang.status, 422);
  assert.ok(kurang.json.error.details.program_kk && kurang.json.error.details.nama_perusahaan);
  const kej = tambahBulan(HARI, -11);
  const r = await call('POST', '/kontrak/penjaminan/kasus', {
    pasien_id: pasienId, jenis: 'KK', tanggal_kejadian: kej, program_kk: 'BPJS_TK', nama_perusahaan: 'PT Uji Kerja', no_kepesertaan: `KPJ${T}`,
    no_laporan_tahap1: `LTI-${T}`, tanggal_laporan_tahap1: kej, no_lp: 'tidak disimpan',
  });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.kasus.push(r.json.data.id);
  assert.equal(r.json.data.tenggat_klaim, tambahBulan(kej, 12));
  assert.equal(r.json.data.no_lp, null, 'kolom KLL dikosongkan untuk KK');
  const ingat = await call('GET', '/kontrak/penjaminan/kasus?jatuh_tempo=60');
  assert.ok(ingat.json.data.some((x) => x.id === r.json.data.id), 'muncul di pengingat ≤ 60 hari');
  // Kunjungan sebelum kejadian ditolak.
  const salah = await call('PATCH', `/kontrak/penjaminan/kasus/${r.json.data.id}`, { kunjungan_id: kid, tanggal_kejadian: tambahBulan(HARI, 1) });
  assert.equal(salah.status, 422);
  const ubah = await call('PATCH', `/kontrak/penjaminan/kasus/${r.json.data.id}`, { status: 'KLAIM_DIAJUKAN', no_surat_jaminan: `SJ-${T}` });
  assert.equal(ubah.status, 200, JSON.stringify(ubah.json));
  assert.equal(ubah.json.data.tenggat_klaim, tambahBulan(kej, 12), 'tenggat tidak berubah');
  assert.equal((await call('GET', '/kontrak/penjaminan/kasus/999999999')).status, 404);
  const opsi = await call('GET', `/kontrak/penjaminan/kasus/opsi?pasien_id=${pasienId}`);
  assert.equal(opsi.json.data.length, 1);
});

// =============================================================================
// 6. ALAT BANTU KESEHATAN
// =============================================================================
test('Alat bantu JKN: resep spesialis, plafon kelas, tagihan terpisah, frekuensi, batal', opts, async () => {
  await ready();
  const peng = await call('POST', '/kontrak/penjaminan/alat-bantu/pengaturan/penjamin-khusus');
  assert.equal(peng.status, 200, JSON.stringify(peng.json));
  const jenis = (await call('GET', '/kontrak/penjaminan/alat-bantu/jenis')).json.data.find((j) => j.kode === 'KACAMATA');
  assert.ok(jenis, 'master kacamata ada');

  const umum = await kunjunganTagihan(ids.umum, 0, { kelasHakId: ids.kelas1 });
  const nonJkn = await call('POST', '/kontrak/penjaminan/alat-bantu', { kunjungan_id: umum.kid, jenis_id: jenis.id, kelas_hak: '1', dokter_peresep_id: ids.spesialis, tanggal_resep: HARI, harga: 500000 });
  assert.equal(nonJkn.status, 409);

  const { kid, pasienId } = await kunjunganTagihan(ids.bpjs, 0, { kelasHakId: ids.kelas1 });
  const tanpaSp = await call('POST', '/kontrak/penjaminan/alat-bantu', { kunjungan_id: kid, jenis_id: jenis.id, kelas_hak: '1', dokter_peresep_id: ids.dokter, tanggal_resep: HARI, harga: 500000 });
  assert.equal(tanpaSp.status, 422, 'peresep bukan spesialis');
  const nol = await call('POST', '/kontrak/penjaminan/alat-bantu', { kunjungan_id: kid, jenis_id: jenis.id, kelas_hak: '1', dokter_peresep_id: ids.spesialis, tanggal_resep: HARI, harga: 0 });
  assert.equal(nol.status, 422, 'harga > 0');
  const pv = await call('GET', `/kontrak/penjaminan/alat-bantu/pratinjau?kunjungan_id=${kid}&jenis_id=${jenis.id}&kelas_hak=3&harga=500000`);
  assert.equal(pv.status, 200, JSON.stringify(pv.json));
  assert.equal(pv.json.data.plafon, jenis.plafon['3']);

  const a = await call('POST', '/kontrak/penjaminan/alat-bantu', { kunjungan_id: kid, jenis_id: jenis.id, kelas_hak: '1', dokter_peresep_id: ids.spesialis, tanggal_resep: HARI, spesifikasi: 'S -1.50 / C -0.50', harga: 500000 });
  assert.equal(a.status, 201, JSON.stringify(a.json));
  ids.abk.push(a.json.data.id);
  const plafon = Number(jenis.plafon['1']);
  assert.equal(Number(a.json.data.nilai_klaim), Math.min(500000, plafon));
  assert.equal(Number(a.json.data.selisih_pasien), 500000 - Math.min(500000, plafon));
  // Tagihan terpisah dari tagihan kunjungan.
  const t = await queryOne('SELECT * FROM tagihan WHERE id = ?', [a.json.data.tagihan_id]);
  assert.equal(t.kunjungan_id, null);
  assert.equal(Number(t.penjamin_id), Number(peng.json.data.penjamin_id));
  assert.equal(Number(t.total), 500000);
  assert.equal(Number(t.ditanggung), Number(a.json.data.nilai_klaim));
  const dt = await call('GET', `/billing/tagihan/${t.id}`);
  assert.equal(dt.json.data.pasien_id, pasienId, 'pasien tampil di kasir');
  assert.equal(await queryOne('SELECT id FROM tagihan WHERE kunjungan_id = ?', [kid]), null, 'tagihan kunjungan (INA-CBG) tidak tersentuh');

  // Frekuensi (2 tahun) → 409.
  const ulang = await call('POST', '/kontrak/penjaminan/alat-bantu', { kunjungan_id: kid, jenis_id: jenis.id, kelas_hak: '1', dokter_peresep_id: ids.spesialis, tanggal_resep: HARI, harga: 400000 });
  assert.equal(ulang.status, 409);
  assert.equal(ulang.json.error.code, 'FREKUENSI_ALAT_BANTU');

  // Serahkan (tanggal sebelum resep ditolak), lalu batal ditolak karena status; batal klaim baru OK.
  assert.equal((await call('POST', `/kontrak/penjaminan/alat-bantu/${a.json.data.id}/serahkan`, { tanggal_serah: tambahBulan(HARI, -1) })).status, 422);
  // Finalisasi tagihan alat bantu → jurnal & piutang ke penjamin klaim alat bantu (bukan BPJS INA-CBG).
  const f = await call('POST', `/billing/tagihan/${t.id}/final`);
  assert.equal(f.status, 200, JSON.stringify(f.json));
  const p = await tunggu(() => queryOne("SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = 'PENJAMIN'", [t.id]), 'piutang alat bantu tidak terbentuk');
  assert.equal(Number(p.penjamin_id), Number(peng.json.data.penjamin_id));
  assert.equal(Number(p.pasien_id), pasienId, 'piutang tertaut pasien');
  const batalFinal = await call('POST', `/kontrak/penjaminan/alat-bantu/${a.json.data.id}/batal`, { alasan: 'uji batal setelah final' });
  assert.equal(batalFinal.status, 409, 'tagihan sudah final');
  assert.equal((await call('POST', `/billing/tagihan/${t.id}/buka`, { alasan: 'uji batal alat bantu' })).status, 200);
  const b = await call('POST', `/kontrak/penjaminan/alat-bantu/${a.json.data.id}/batal`, { alasan: 'uji batal alat bantu' });
  assert.equal(b.status, 200, JSON.stringify(b.json));
  assert.equal((await queryOne('SELECT status FROM tagihan WHERE id = ?', [t.id])).status, 'BATAL');
  // Jurnal pendapatan tagihan alat bantu dibalik & kartu piutang dinolkan.
  assert.equal(await jurnalTagihan(t.id), null, 'jurnal TAGIHAN_FINAL tidak lagi aktif');
  const sisaPiutang = await query("SELECT status, nominal FROM piutang WHERE tagihan_id = ?", [t.id]);
  assert.ok(sisaPiutang.length > 0 && sisaPiutang.every((x) => x.status === 'BATAL' && Number(x.nominal) === 0));
  // Setelah batal, frekuensi tidak lagi menghalangi.
  const lagi = await call('GET', `/kontrak/penjaminan/alat-bantu/pratinjau?kunjungan_id=${kid}&jenis_id=${jenis.id}`);
  assert.equal(lagi.json.data.frekuensi.boleh, true);
  assert.equal((await call('GET', '/kontrak/penjaminan/alat-bantu', undefined, 'terbatas')).status, 403);
});
