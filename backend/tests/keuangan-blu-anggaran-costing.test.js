/**
 * Uji PAKET F2 — laporan basis SAP (N1-14), anggaran/RKAP/RBA (N3-20), patient-level costing (N3-09).
 *
 *  1. Fungsi murni: alokasi kas per jurnal, pembagian proporsional, pemetaan bawaan COA standar.
 *  2. SAP: LO = laba SAK, Neraca = posisi keuangan SAK, LRA (SiLPA + non-anggaran) = Δkas buku
 *     besar, LPE/LAK/LP-SAL cocok; delta LRA per pos sesuai jurnal uji; pemetaan eksplisit; SP3B.
 *  3. Anggaran: persetujuan berjenjang + pemisahan tugas, realisasi = jurnal (Σ baris + tidak
 *     dianggarkan = buku besar), peringatan/blokir kas keluar & jurnal manual, pergeseran, revisi.
 *  4. Costing: rekonsiliasi kolam biaya = buku besar, HPP episode = jurnal HPP, izin rinci.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/keuangan-blu-anggaran-costing.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306. Data uji memakai tahun kosong (≥ 2093) &
 * awalan unik, dibersihkan di akhir; pengaturan akuntansi dikembalikan seperti semula.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { alokasiKasJurnal, bagiProporsional, pemetaanBawaan } = await import('../src/modules/blu/sap.pos.js');
const { bagiRata } = await import('../src/modules/anggaran/anggaran.service.js');
const { DEFAULT_COA } = await import('../src/modules/akuntansi/coa.default.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM sap_pos LIMIT 1');
    await queryOne('SELECT 1 FROM anggaran LIMIT 1');
    if (!(await queryOne("SELECT id FROM akun WHERE kode = '5-2201'"))) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 730–732 & COA standar tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], unit: [], jurnal: [], kunjungan: [], tagihan: [], resep: [], mutasi: [], sp3b: [], pemetaan: [], posResmi: [] };
const cookies = {};
let server;
let base;
let siap = null;
let Y;
const akun = {};
let pengaturanAsal = [];

const sen = (v) => Math.round(Number(v) * 100);

async function buatPengguna(nama, izin, level = 40) {
  const p = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, ?, ?)', [`UJF2_${nama}_${T}`, `Uji F2 ${nama} ${T}`, level, JSON.stringify(izin)]);
  ids.peran.push(p.insertId);
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`ujf2.${nama}.${T}`.toLowerCase(), `Uji F2 ${nama}`, p.insertId]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '30m' })}`;
  return r.insertId;
}
async function call(siapa, method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa], ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const ct = res.headers.get('content-type') ?? '';
  return { status: res.status, json: ct.includes('json') ? await res.json().catch(() => null) : null, text: ct.includes('json') ? null : await res.text() };
}

/** Jurnal uji langsung lewat inti jurnal (POSTED). baris: [kodeAkun, debit, kredit, unitId?] rupiah. */
async function jurnal(tanggal, keterangan, baris) {
  const { createJurnal } = await import('../src/modules/akuntansi/jurnal.service.js');
  const j = await transaction((conn) => createJurnal(conn, {
    tanggal, keterangan: `UJF2 ${T} ${keterangan}`, jenis: 'UMUM', sumber: 'MANUAL',
    lines: baris.map(([k, d, c, u]) => ({ akunId: akun[k], debit: sen(d), kredit: sen(c), unitId: u ?? null })),
  }));
  ids.jurnal.push(j.id);
  return j;
}

function persiapan() {
  siap ??= (async () => {
    for (let y = 2093; y < 2100; y++) {
      const a = await queryOne('SELECT (SELECT COUNT(*) FROM jurnal WHERE YEAR(tanggal) = ?) + (SELECT COUNT(*) FROM kunjungan WHERE YEAR(waktu_selesai) = ?) + (SELECT COUNT(*) FROM anggaran WHERE tahun = ?) AS n', [y, y, y]);
      if (!Number(a.n)) {
        Y = y;
        break;
      }
    }
    assert.ok(Y, 'tidak ada tahun kosong untuk uji');
    for (const k of ['1-1110', '1-1201', '1-1301', '1-2103', '1-2203', '4-1101', '4-1901', '5-1101', '5-2201', '5-2202', '5-2302', '3-1001']) akun[k] = (await queryOne('SELECT id FROM akun WHERE kode = ?', [k])).id;
    pengaturanAsal = await query("SELECT kunci, nilai FROM akuntansi_pengaturan WHERE kunci IN ('bentuk_pengelolaan','anggaran','costing')");
    await query("DELETE FROM akuntansi_pengaturan WHERE kunci IN ('anggaran','costing')");
    ids.u1 = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'POLI')", [`UJF2${T}`, `Poli Uji F2 ${T}`])).insertId;
    ids.unit.push(ids.u1);
    const KEU = ['blu.lihat', 'blu.kelola', 'blu.sp3b', 'anggaran.lihat', 'anggaran.susun', 'anggaran.verifikasi', 'costing.lihat', 'costing.rinci', 'kasbank.kelola', 'kasbank.lihat', 'akuntansi.jurnal', 'akuntansi.lihat'];
    await buatPengguna('keu', KEU, 40);
    await buatPengguna('ver', ['anggaran.lihat', 'anggaran.verifikasi'], 40);
    await buatPengguna('mgr', ['anggaran.lihat', 'anggaran.setujui', 'akuntansi.setujui', 'akuntansi.lihat', 'costing.lihat'], 70);
    await buatPengguna('nope', ['dashboard.lihat'], 40);
    const { createApp } = await import('../src/app.js');
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}

// ---------------------------------------------------------------------------
test('Fungsi murni: alokasi kas, pembagian proporsional, pemetaan bawaan COA', () => {
  // Kas masuk 95 dengan diskon 5 melawan piutang 100 → seluruh 95 ke piutang (pasangan non-kas tidak dihitung).
  assert.deepEqual(alokasiKasJurnal([{ akun_id: 1, net: 9500, kas: true }, { akun_id: 2, net: 500, kas: false }, { akun_id: 3, net: -10000, kas: false }]), [{ akun_id: 3, kas: 9500 }]);
  // Kas keluar 98 + PPh 2 untuk beban 100 → beban −98.
  assert.deepEqual(alokasiKasJurnal([{ akun_id: 1, net: -9800, kas: true }, { akun_id: 4, net: 10000, kas: false }, { akun_id: 5, net: -200, kas: false }]), [{ akun_id: 4, kas: -9800 }]);
  // Transfer antar-kas: tanpa arus.
  assert.deepEqual(alokasiKasJurnal([{ akun_id: 1, net: 100, kas: true }, { akun_id: 6, net: -100, kas: true }]), []);
  // Proporsional: Σ tepat & sisa terbesar.
  const b = bagiProporsional(100, [1, 1, 1]);
  assert.equal(b.reduce((s, x) => s + x, 0), 100);
  assert.deepEqual(bagiProporsional(-10, [3, 1]), [-8, -2]);
  assert.equal(bagiRata(1000.01).reduce((s, x) => s + Math.round(x * 100), 0), 100001);
  // Setiap akun rinci COA standar terpetakan: laba rugi → LO, neraca → Neraca; akun kas tanpa LRA.
  for (const [kode, nama, tipe, kategori, arus, , normal] of DEFAULT_COA) {
    if (!/-\d{4}$/.test(kode)) continue;
    const m = pemetaanBawaan({ kode, nama, tipe, kategori, arus_kas: arus, saldo_normal: normal ?? (tipe === 'ASET' || tipe === 'BEBAN' ? 'D' : 'K') });
    if (tipe === 'PENDAPATAN' || tipe === 'BEBAN') assert.ok(m.lo, `${kode} punya pos LO`);
    else assert.ok(m.neraca, `${kode} punya pos Neraca`);
    if (arus === 'KAS') assert.equal(m.lra, null, `${kode} kas tanpa LRA`);
  }
});

test('SAP: nonaktif bila SWASTA, laporan cocok dengan buku besar, delta LRA sesuai jurnal', opts, async () => {
  await persiapan();
  assert.equal((await call('keu', 'PUT', '/blu/pengaturan', { bentuk: 'SWASTA' })).status, 200);
  assert.equal((await call('keu', 'GET', `/blu/laporan/lra?dari=${Y}-01-01&sampai=${Y}-12-31`)).json.error.code, 'SAP_NONAKTIF');
  assert.equal((await call('nope', 'GET', '/blu/pengaturan')).status, 403);
  assert.equal((await call('keu', 'PUT', '/blu/pengaturan', { bentuk: 'BUMN' })).status, 422);
  assert.equal((await call('keu', 'PUT', '/blu/pengaturan', { bentuk: 'BLUD', nama_satker: `RSUD Uji ${T}` })).status, 200);
  assert.equal((await call('keu', 'GET', `/blu/laporan/lra?dari=${Y}-01-01&sampai=${Y + 1}-01-31`)).status, 422, 'lintas tahun ditolak');
  assert.equal((await call('keu', 'GET', '/blu/laporan/tidak-ada')).status, 404);

  const ambil = async (j) => {
    const r = await call('keu', 'GET', `/blu/laporan/${j}?dari=${Y}-01-01&sampai=${Y}-12-31`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.data.kini;
  };
  const pos = (lra, kode) => lra.sections.flatMap((s) => s.baris).find((b) => b.kode === kode);
  const lra0 = await ambil('lra');
  const lo0 = await ambil('lo');

  await jurnal(`${Y}-01-02`, 'saldo awal', [['1-1110', 5_000_000, 0], ['3-1001', 0, 5_000_000]]).then(async (j) => query("UPDATE jurnal SET jenis = 'SALDO_AWAL' WHERE id = ?", [j.id]));
  await jurnal(`${Y}-03-01`, 'pendapatan tunai', [['1-1110', 1_000_000, 0], ['4-1101', 0, 1_000_000, ids.u1]]);
  await jurnal(`${Y}-03-02`, 'listrik', [['5-2201', 300_000, 0, ids.u1], ['1-1110', 0, 300_000]]);
  await jurnal(`${Y}-03-03`, 'piutang', [['1-1201', 500_000, 0], ['4-1101', 0, 500_000, ids.u1]]);
  await jurnal(`${Y}-03-04`, 'pelunasan', [['1-1110', 400_000, 0], ['1-1201', 0, 400_000]]);
  await jurnal(`${Y}-03-05`, 'alat', [['1-2103', 200_000, 0], ['1-1110', 0, 200_000]]);
  await jurnal(`${Y}-03-06`, 'penyusutan', [['5-2302', 50_000, 0], ['1-2203', 0, 50_000]]);
  await jurnal(`${Y}-03-07`, 'diskon', [['1-1110', 95, 0], ['4-1901', 5, 0], ['1-1201', 0, 100]]);
  await jurnal(`${Y}-03-08`, 'atk overhead', [['5-2202', 60_000, 0], ['1-1110', 0, 60_000]]);

  const [lra, lo, nrc, lpe, lak, sal] = [await ambil('lra'), await ambil('lo'), await ambil('neraca'), await ambil('lpe'), await ambil('lak'), await ambil('sal')];
  assert.ok(lra.cocok, 'LRA: SiLPA + non-anggaran = Δkas buku besar');
  assert.ok(lo.cocok, `LO: surplus ${lo.surplus_lo} = laba SAK ${lo.laba_sak}`);
  assert.ok(nrc.seimbang && nrc.cocok_sak, 'Neraca SAP seimbang & = posisi keuangan SAK');
  assert.ok(lpe.cocok, 'LPE cocok');
  assert.ok(lak.cocok, 'LAK cocok');
  assert.ok(sal.cocok, 'LP-SAL cocok');
  const d = (kode) => sen(pos(lra, kode)?.realisasi ?? 0) - sen(pos(lra0, kode)?.realisasi ?? 0);
  assert.equal(d('LRA.PDP.JASA'), sen(1_000_000 + 400_000 + 95), 'pendapatan kas = tunai + pelunasan piutang neto');
  assert.equal(d('LRA.BLJ.BARANG_JASA'), sen(300_000 + 60_000));
  assert.equal(d('LRA.BLJ.MODAL_PERALATAN'), sen(200_000));
  assert.equal(d('LRA.PDP.APBN_APBD'), 0, 'jurnal saldo awal bukan arus kas');
  assert.equal(sen(lra.kas_awal) - sen(lra0.kas_awal), sen(5_000_000), 'saldo awal masuk kas awal');
  assert.equal(sen(lo.surplus_lo) - sen(lo0.surplus_lo), sen(1_500_000 - 5 - 300_000 - 50_000 - 60_000), 'delta surplus-LO = jurnal uji');
  assert.ok(lo.sections.find((s) => s.kelompok === 'BEBAN').baris.some((b) => b.kode === 'LO.BBN.PENYUSUTAN'), 'beban penyusutan di LO');

  // Pemetaan eksplisit: validasi & efek.
  const posRows = (await call('keu', 'GET', '/blu/pos')).json.data;
  const P = (k) => posRows.find((p) => p.kode === k).id;
  const salah = await call('keu', 'PUT', '/blu/pemetaan', { items: [{ akun_id: akun['5-2201'], lra_pos_id: P('LRA.BLJ.LAIN') }] });
  assert.equal(salah.status, 422, 'akun beban tanpa pos LO ditolak');
  assert.equal((await call('keu', 'PUT', '/blu/pemetaan', { items: [{ akun_id: akun['5-2201'], lra_pos_id: P('LRA.BLJ.LAIN'), lo_pos_id: P('N.EKUITAS') }] })).status, 422, 'pos LO harus dari laporan LO');
  const ok1 = await call('keu', 'PUT', '/blu/pemetaan', { items: [{ akun_id: akun['5-2201'], lra_pos_id: P('LRA.BLJ.LAIN'), lo_pos_id: P('LO.BBN.JASA') }] });
  assert.equal(ok1.status, 200, JSON.stringify(ok1.json));
  ids.pemetaan.push(akun['5-2201']);
  const lra2 = await ambil('lra');
  assert.equal(sen(pos(lra2, 'LRA.BLJ.LAIN')?.realisasi ?? 0) - sen(pos(lra, 'LRA.BLJ.LAIN')?.realisasi ?? 0), sen(300_000), 'pemetaan eksplisit memindahkan belanja listrik');
  assert.equal(sen(pos(lra, 'LRA.BLJ.BARANG_JASA').realisasi) - sen(pos(lra2, 'LRA.BLJ.BARANG_JASA').realisasi), sen(300_000));
  assert.ok(lra2.cocok);
  assert.equal((await call('keu', 'DELETE', `/blu/pemetaan/${akun['5-2201']}`)).status, 200);
  assert.equal((await call('keu', 'DELETE', `/blu/pemetaan/${akun['5-2201']}`)).status, 404);
  ids.pemetaan = [];
  assert.equal((await call('nope', 'PUT', '/blu/pemetaan', { items: [{ akun_id: 1 }] })).status, 403);

  // CaLK
  const calk = await call('keu', 'GET', `/blu/calk/${Y}`);
  assert.equal(calk.status, 200, JSON.stringify(calk.json));
  assert.ok(Object.values(calk.json.data.kecocokan).every(Boolean), JSON.stringify(calk.json.data.kecocokan));
});

test('SP3B: buat, tumpang tindih 409, kode resmi wajib saat diajukan, sahkan, ekspor', opts, async () => {
  await persiapan();
  // Periode lampau (SP3B tidak boleh periode yang belum berakhir) dengan arus kas uji.
  const dari = '2026-01-01';
  const sampai = '2026-01-31';
  await jurnal('2026-01-15', 'kas sp3b', [['1-1110', 777_000, 0], ['4-1101', 0, 777_000, ids.u1]]);
  assert.equal((await call('keu', 'POST', '/blu/sp3b', { dari: `${Y}-01-01`, sampai: `${Y}-01-31` })).status, 422, 'periode belum berakhir');
  const ada = await queryOne("SELECT nomor FROM sap_sp3b WHERE bentuk = 'BLUD' AND status <> 'BATAL' AND dari <= ? AND sampai >= ?", [sampai, dari]);
  if (ada) return; // periode sudah dipakai data lain — lewati sisa uji SP3B
  const r = await call('keu', 'POST', '/blu/sp3b', { dari, sampai });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.sp3b.push(r.json.data.id);
  assert.ok(r.json.data.ringkasan.cocok);
  assert.ok(sen(r.json.data.total_pendapatan) >= sen(777_000));
  assert.equal((await call('keu', 'POST', '/blu/sp3b', { dari: '2026-01-10', sampai: '2026-01-20' })).status, 409);
  assert.equal((await call('nope', 'POST', '/blu/sp3b', { dari, sampai })).status, 403);
  const id = r.json.data.id;
  const rows = r.json.data.ringkasan.rows.filter((x) => x.kelompok !== 'NON_ANGGARAN');
  const tanpa = rows.filter((x) => !x.kode_resmi);
  if (tanpa.length) {
    const aj = await call('keu', 'POST', `/blu/sp3b/${id}/ajukan`);
    assert.equal(aj.status, 422);
    assert.equal(aj.json.error.code, 'KODE_RESMI_KOSONG');
    const posRows = (await call('keu', 'GET', '/blu/pos')).json.data;
    for (const x of tanpa) {
      const p = posRows.find((q) => q.kode === x.kode);
      ids.posResmi.push({ id: p.id, asal: p.kode_resmi });
      assert.equal((await call('keu', 'PATCH', `/blu/pos/${p.id}`, { kode_resmi: `UJ.${T}.${p.id}` })).status, 200);
    }
  }
  const aj = await call('keu', 'POST', `/blu/sp3b/${id}/ajukan`);
  assert.equal(aj.status, 200, JSON.stringify(aj.json));
  assert.equal(aj.json.data.status, 'DIAJUKAN');
  assert.equal((await call('keu', 'POST', `/blu/sp3b/${id}/hitung-ulang`)).status, 409, 'snapshot terkunci setelah diajukan');
  const ex = await call('keu', 'GET', `/blu/sp3b/${id}/ekspor?profil=SIPD_BLUD&format=csv`);
  assert.equal(ex.status, 200);
  assert.match(ex.text, /kode_rekening;uraian;anggaran;realisasi/);
  assert.equal((await call('keu', 'POST', `/blu/sp3b/${id}/sahkan`, { sp2b_nomor: '' })).status, 422);
  const sah = await call('keu', 'POST', `/blu/sp3b/${id}/sahkan`, { sp2b_nomor: `SP2B/${T}`, sp2b_tanggal: '2026-02-10' });
  assert.equal(sah.status, 200, JSON.stringify(sah.json));
  assert.equal(sah.json.data.status, 'DISAHKAN');
  assert.equal((await call('keu', 'POST', `/blu/sp3b/${id}/batal`, { alasan: 'uji batal' })).status, 409);
});

test('Anggaran: persetujuan berjenjang, realisasi = jurnal, peringatan & blokir pengeluaran, pergeseran, revisi', opts, async () => {
  await persiapan();
  const buat = await call('keu', 'POST', '/anggaran', { tahun: Y, jenis: 'RKAP', nama: `RKAP Uji ${T}` });
  assert.equal(buat.status, 201, JSON.stringify(buat.json));
  const id = buat.json.data.id;
  assert.equal((await call('keu', 'POST', '/anggaran', { tahun: Y, jenis: 'RKAP', nama: 'dobel' })).status, 409, 'satu versi terbuka per tahun');
  assert.equal((await call('ver', 'POST', '/anggaran', { tahun: Y, nama: 'x' })).status, 403);
  const tambah = (b) => call('keu', 'POST', `/anggaran/${id}/baris`, b);
  assert.equal((await tambah({ akun_id: akun['1-1110'], total: 1000 })).status, 422, 'akun kas tidak dianggarkan');
  assert.equal((await tambah({ akun_id: akun['5-2201'] })).status, 422, 'nilai wajib');
  assert.equal((await tambah({ akun_id: akun['5-2201'], unit_id: ids.u1, total: 400_000 })).status, 201);
  assert.equal((await tambah({ akun_id: akun['5-2201'], unit_id: ids.u1, total: 1 })).status, 409, 'akun+unit dobel');
  assert.equal((await tambah({ akun_id: akun['5-2201'], total: 100_000 })).status, 201);
  assert.equal((await tambah({ akun_id: akun['4-1101'], volume: 1000, harga_satuan: 2000, satuan: 'kunjungan' })).status, 201);
  const modal = await tambah({ akun_id: akun['1-2103'], bulan: [0, 0, 150_000, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
  assert.equal(modal.status, 201);
  const baris = modal.json.data.baris;
  assert.equal(sen(baris.find((b) => b.akun_id === akun['4-1101']).total), sen(2_000_000), 'volume × harga satuan');
  assert.equal(sen(baris.find((b) => b.akun_id === akun['5-2201'] && b.unit_id === ids.u1).total), sen(400_000), 'bagi rata tepat');

  // Persetujuan berjenjang & pemisahan tugas.
  assert.equal((await call('ver', 'POST', `/anggaran/${id}/verifikasi`)).status, 409, 'belum diajukan');
  assert.equal((await call('keu', 'POST', `/anggaran/${id}/ajukan`)).status, 200);
  assert.equal((await call('keu', 'POST', `/anggaran/${id}/verifikasi`)).status, 403, 'penyusun tidak boleh memverifikasi');
  assert.equal((await call('keu', 'POST', `/anggaran/${id}/baris`, { akun_id: akun['5-2202'], total: 1 })).status, 409, 'terkunci setelah diajukan');
  assert.equal((await call('ver', 'POST', `/anggaran/${id}/verifikasi`)).status, 200);
  assert.equal((await call('ver', 'POST', `/anggaran/${id}/setujui`)).status, 403, 'verifikator tanpa izin setujui');
  const setuju = await call('mgr', 'POST', `/anggaran/${id}/setujui`, { catatan: 'ok' });
  assert.equal(setuju.status, 200, JSON.stringify(setuju.json));
  assert.equal(setuju.json.data.status, 'DISETUJUI');

  // Realisasi otomatis = jurnal.
  const real = await call('keu', 'GET', `/anggaran/${id}/realisasi?sampai=${Y}-12-31`);
  assert.equal(real.status, 200, JSON.stringify(real.json));
  const R = real.json.data;
  assert.equal(R.cocok_buku_besar, true, 'Σ realisasi baris + tidak dianggarkan = buku besar');
  const bU1 = R.baris.find((b) => b.akun_id === akun['5-2201'] && b.unit_id === ids.u1);
  assert.equal(sen(bU1.realisasi), sen(300_000), 'listrik unit uji');
  assert.equal(bU1.serapan_persen, 75);
  assert.equal(sen(R.baris.find((b) => b.akun_id === akun['4-1101']).realisasi), sen(R.ringkasan.PENDAPATAN.realisasi), 'pendapatan RJ semua unit masuk baris tingkat RS');
  assert.ok(R.tidak_dianggarkan.some((t) => t.kode === '5-2302'), 'penyusutan tidak dianggarkan terlihat');
  assert.equal(sen(R.baris.find((b) => b.akun_id === akun['1-2103']).realisasi), sen(200_000), 'belanja modal');

  // Peringatan (mode PERINGATAN bawaan) & blokir.
  const cek = await call('keu', 'POST', '/anggaran/cek', { tanggal: `${Y}-06-01`, baris: [{ akun_id: akun['5-2201'], unit_id: ids.u1, nilai: 200_000 }] });
  assert.equal(cek.status, 200);
  assert.equal(cek.json.data.peringatan[0].status, 'MELAMPAUI');
  assert.equal(cek.json.data.blokir, false);
  assert.equal((await call('nope', 'POST', '/anggaran/cek', { tanggal: `${Y}-06-01`, baris: [{ akun_id: akun['5-2201'], nilai: 1 }] })).status, 403);
  assert.equal((await call('keu', 'PUT', '/anggaran/pengaturan', { mode: 'BLOKIR', ambang_peringatan_persen: 90 })).status, 403);
  assert.equal((await call('mgr', 'PUT', '/anggaran/pengaturan', { mode: 'BLOKIR', ambang_peringatan_persen: 90 })).status, 200);
  const rek = await queryOne('SELECT id FROM rekening_kas WHERE akun_id = ?', [akun['1-1110']]);
  const kas = { jenis: 'KELUAR', tanggal: `${Y}-06-01`, rekening_id: rek.id, akun_lawan_id: akun['5-2201'], unit_id: ids.u1, jumlah: 200_000, keterangan: `UJF2 ${T} kas keluar` };
  const blok = await call('keu', 'POST', '/akuntansi/kas', kas);
  assert.equal(blok.status, 422, JSON.stringify(blok.json));
  assert.equal(blok.json.error.code, 'ANGGARAN_TERLAMPAUI');
  const kecil = await call('keu', 'POST', '/akuntansi/kas', { ...kas, jumlah: 50_000 });
  assert.equal(kecil.status, 201, 'di bawah anggaran tetap lolos saat BLOKIR');
  ids.jurnal.push(kecil.json.data.jurnal.id);
  assert.deepEqual(kecil.json.data.peringatan_anggaran, [], '350/400 = 87,5% < ambang peringatan 90%');
  const kas2 = await call('keu', 'POST', '/akuntansi/kas', { ...kas, jumlah: 20_000 });
  assert.equal(kas2.status, 201);
  ids.jurnal.push(kas2.json.data.jurnal.id);
  assert.equal(kas2.json.data.peringatan_anggaran[0]?.status, 'MENDEKATI', '370/400 = 92,5%');
  assert.equal((await call('mgr', 'PUT', '/anggaran/pengaturan', { mode: 'PERINGATAN', ambang_peringatan_persen: 90 })).status, 200);
  const lolos = await call('keu', 'POST', '/akuntansi/kas', { ...kas, jumlah: 100_000 });
  assert.equal(lolos.status, 201, 'mode PERINGATAN tidak memblokir');
  ids.jurnal.push(lolos.json.data.jurnal.id);
  assert.equal(lolos.json.data.peringatan_anggaran[0].status, 'MELAMPAUI');

  // Jurnal manual: peringatan saat diposting (persetujuan).
  const jm = await call('keu', 'POST', '/akuntansi/jurnal', { tanggal: `${Y}-06-02`, keterangan: `UJF2 ${T} jurnal manual`, ajukan: true, baris: [{ akun_id: akun['5-2201'], unit_id: ids.u1, debit: 10_000, kredit: 0 }, { akun_id: akun['1-1110'], debit: 0, kredit: 10_000 }] });
  assert.equal(jm.status, 201, JSON.stringify(jm.json));
  ids.jurnal.push(jm.json.data.id);
  const sj = await call('mgr', 'POST', `/akuntansi/jurnal/${jm.json.data.id}/setujui`);
  assert.equal(sj.status, 200, JSON.stringify(sj.json));
  assert.equal(sj.json.data.status, 'POSTED');
  assert.equal(sj.json.data.peringatan_anggaran[0].status, 'MELAMPAUI');

  // Realisasi mengikuti jurnal baru (300 + 50 + 20 + 100 + 10).
  const R2 = (await call('keu', 'GET', `/anggaran/${id}/realisasi?sampai=${Y}-12-31`)).json.data;
  const bU1b = R2.baris.find((b) => b.akun_id === akun['5-2201'] && b.unit_id === ids.u1);
  assert.equal(sen(bU1b.realisasi), sen(480_000));
  assert.equal(bU1b.status, 'MELAMPAUI');
  assert.ok(R2.cocok_buku_besar);

  // Pergeseran: bulan 6 baris tingkat RS (100.000/12) → baris unit; pengaju ≠ penyetuju.
  const bRS = R2.baris.find((b) => b.akun_id === akun['5-2201'] && b.unit_id == null);
  assert.equal((await call('keu', 'POST', `/anggaran/${id}/pergeseran`, { dari_baris_id: bRS.id, ke_baris_id: bU1.id, bulan: 6, nilai: 50_000, alasan: 'uji' })).status, 422, 'melebihi nilai bulan asal');
  const pdp = R2.baris.find((b) => b.akun_id === akun['4-1101']);
  assert.equal((await call('keu', 'POST', `/anggaran/${id}/pergeseran`, { dari_baris_id: pdp.id, ke_baris_id: bU1.id, bulan: 6, nilai: 1_000, alasan: 'uji' })).status, 422, 'pendapatan ↔ belanja ditolak');
  const gs = await call('keu', 'POST', `/anggaran/${id}/pergeseran`, { dari_baris_id: bRS.id, ke_baris_id: bU1.id, bulan: 6, nilai: 5_000, alasan: 'uji geser' });
  assert.equal(gs.status, 201, JSON.stringify(gs.json));
  const pid = gs.json.data.pergeseran[0].id;
  assert.equal((await call('keu', 'POST', `/anggaran/pergeseran/${pid}/setujui`)).status, 403);
  const gsOk = await call('mgr', 'POST', `/anggaran/pergeseran/${pid}/setujui`);
  assert.equal(gsOk.status, 200, JSON.stringify(gsOk.json));
  const sesudah = gsOk.json.data.baris;
  assert.equal(sen(sesudah.find((b) => b.id === bU1.id).total), sen(405_000));
  assert.equal(sen(sesudah.find((b) => b.id === bRS.id).total), sen(95_000));
  assert.equal((await call('mgr', 'POST', `/anggaran/pergeseran/${pid}/setujui`)).status, 409);

  // Revisi → versi 2 menggantikan versi 1 setelah disetujui.
  const rv = await call('keu', 'POST', `/anggaran/${id}/revisi`, { alasan: 'revisi uji' });
  assert.equal(rv.status, 201, JSON.stringify(rv.json));
  const id2 = rv.json.data.id;
  assert.equal(rv.json.data.versi, 2);
  assert.equal(rv.json.data.baris.length, sesudah.length);
  assert.equal((await call('keu', 'POST', `/anggaran/${id}/revisi`, { alasan: 'revisi kedua' })).status, 409);
  assert.equal((await call('keu', 'POST', `/anggaran/${id2}/ajukan`)).status, 200);
  assert.equal((await call('ver', 'POST', `/anggaran/${id2}/tolak`, { catatan: 'perbaiki' })).json.data.status, 'DITOLAK');
  assert.equal((await call('keu', 'POST', `/anggaran/${id2}/ajukan`)).status, 200);
  assert.equal((await call('ver', 'POST', `/anggaran/${id2}/verifikasi`)).status, 200);
  assert.equal((await call('mgr', 'POST', `/anggaran/${id2}/setujui`)).status, 200);
  assert.equal((await queryOne('SELECT status FROM anggaran WHERE id = ?', [id])).status, 'DIGANTI');

  // RBA & LRA memakai anggaran aktif.
  const rba = await call('keu', 'GET', `/anggaran/${id2}/rba`);
  assert.equal(rba.status, 200);
  assert.equal(sen(rba.json.data.ringkasan.pendapatan), sen(2_000_000));
  assert.equal(sen(rba.json.data.ringkasan.belanja_modal), sen(150_000));
  const lra = (await call('keu', 'GET', `/blu/laporan/lra?dari=${Y}-01-01&sampai=${Y}-12-31`)).json.data.kini;
  assert.equal(lra.anggaran.id, id2);
  assert.equal(sen(lra.total_pendapatan.anggaran), sen(2_000_000));
  assert.ok(lra.cocok);
});

test('Costing: kolam biaya = buku besar, HPP episode = jurnal HPP, izin rinci', opts, async () => {
  await persiapan();
  const pasien = await queryOne('SELECT id FROM pasien WHERE is_rahasia = 0 ORDER BY id LIMIT 1');
  const penjamin = await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' ORDER BY id LIMIT 1");
  const depo = await queryOne("SELECT id FROM unit WHERE jenis = 'FARMASI' ORDER BY id LIMIT 1");
  const obat = await queryOne('SELECT id, harga_beli FROM barang WHERE harga_beli > 0 ORDER BY id LIMIT 1');
  assert.ok(pasien && penjamin && depo && obat, 'data demo dasar tersedia');
  const kunj = async (no, tindakan) => {
    const k = await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar, waktu_mulai, waktu_selesai) VALUES (?, ?, 'RJ', ?, ?, 'SELESAI', ?, ?, ?)",
      [`UJF2-${T}-${no}`, pasien.id, ids.u1, penjamin.id, `${Y}-03-10 08:00:00`, `${Y}-03-10 08:10:00`, `${Y}-03-10 10:00:00`]);
    ids.kunjungan.push(k.insertId);
    const tg = await query("INSERT INTO tagihan (no_tagihan, kunjungan_id, penjamin_id, status, total) VALUES (?, ?, ?, 'FINAL', ?)", [`UJF2T-${T}-${no}`, k.insertId, penjamin.id, tindakan + 50_000]);
    ids.tagihan.push(tg.insertId);
    await query("INSERT INTO tagihan_item (tagihan_id, sumber, deskripsi, unit_id, qty, harga, waktu) VALUES (?, 'TINDAKAN', 'Tindakan uji', ?, 1, ?, ?), (?, 'ADMINISTRASI', 'Admin uji', ?, 1, 50000, ?)",
      [tg.insertId, ids.u1, tindakan, `${Y}-03-10 09:00:00`, tg.insertId, ids.u1, `${Y}-03-10 09:00:00`]);
    return k.insertId;
  };
  const k1 = await kunj(1, 300_000);
  await kunj(2, 150_000);
  // Resep diserahkan 4 unit obat (tanpa batch → harga beli barang) + jurnal HPP-nya.
  const rs = await query("INSERT INTO resep (no_resep, kunjungan_id, pasien_id, depo_id, jenis, status, waktu_resep, waktu_serah) VALUES (?, ?, ?, ?, 'RAWAT_JALAN', 'DISERAHKAN', ?, ?)", [`UJF2R-${T}`, k1, pasien.id, depo.id, `${Y}-03-10 09:30:00`, `${Y}-03-10 09:40:00`]);
  ids.resep.push(rs.insertId);
  const ri = await query("INSERT INTO resep_item (resep_id, barang_id, qty, signa, harga) VALUES (?, ?, 4, '3x1', 1000)", [rs.insertId, obat.id]);
  const mt = await query("INSERT INTO stok_mutasi (barang_id, unit_id, no_batch, jenis, qty, saldo_akhir, ref_tipe, ref_id, created_at) VALUES (?, ?, ?, 'KELUAR', -4, 0, 'RESEP_ITEM', ?, ?)", [obat.id, depo.id, `UJF2${T}`, ri.insertId, `${Y}-03-10 09:40:00`]);
  ids.mutasi.push(mt.insertId);
  const hpp = 4 * Number(obat.harga_beli);
  await jurnal(`${Y}-03-10`, 'hpp', [['5-1101', hpp, 0, depo.id], ['1-1301', 0, hpp, depo.id]]);

  const q = `dari=${Y}-01-01&sampai=${Y}-12-31`;
  assert.equal((await call('nope', 'GET', `/costing/ringkasan?${q}`)).status, 403);
  const r = await call('mgr', 'GET', `/costing/ringkasan?${q}&per=dpjp`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const d = r.json.data;
  assert.ok(d.rekonsiliasi.cocok, 'HPP + jasa + kolam terserap + tidak terserap = total beban buku besar');
  assert.equal(sen(d.rekonsiliasi.selisih_hpp), 0, 'HPP stok = akun HPP buku besar');
  assert.equal(d.total.episode, 2);
  // Seluruh beban non-HPP tahun uji terserap ke 2 episode uji (satu-satunya pemicu di tahun itu).
  const nonHpp = sen(d.rekonsiliasi.total_beban_buku) - sen(d.rekonsiliasi.hpp_buku);
  assert.ok(Math.abs(sen(d.total.biaya) - sen(hpp) - nonHpp) <= 4, `biaya episode ${d.total.biaya} ≈ HPP + kolam ${nonHpp / 100}`);
  assert.equal(sen(d.total.tarif_rs), sen(300_000 + 50_000 + 150_000 + 50_000));
  assert.equal(sen(d.total.margin), sen(d.total.pendapatan_acuan) - sen(d.total.biaya));
  assert.equal(d.kelompok.reduce((s, g) => s + g.n, 0), 2);
  assert.equal((await call('mgr', 'GET', `/costing/episode?${q}`)).status, 403, 'daftar episode perlu costing.rinci');
  const ep = await call('keu', 'GET', `/costing/episode?${q}&urut=biaya`);
  assert.equal(ep.status, 200, JSON.stringify(ep.json));
  assert.equal(ep.json.meta.total, 2);
  const e1 = ep.json.data.find((e) => e.kunjungan_id === k1);
  assert.equal(sen(e1.biaya.obat), sen(hpp), 'obat episode = HPP jurnal');
  assert.ok(!('pasien_nama' in e1) && !('no_rm' in e1), 'tanpa identitas pasien');
  const det = await call('keu', 'GET', `/costing/episode/${k1}?${q}`);
  assert.equal(det.status, 200, JSON.stringify(det.json));
  assert.equal(sen(det.json.data.episode.biaya_total), sen(e1.biaya_total));
  assert.equal(det.json.data.rincian.obat.length, 1);
  assert.equal((await call('keu', 'GET', `/costing/episode/999999999?${q}`)).status, 404);
  assert.equal((await call('keu', 'GET', `/costing/ringkasan?dari=${Y}-01-01&sampai=${Y + 2}-01-01`)).status, 422);
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch (e) {
      console.error('[cleanup]', e.message);
    }
  };
  if (server) await new Promise((r) => server.close(r));
  if (Y) {
    await hapus('DELETE FROM anggaran_pergeseran WHERE anggaran_id IN (SELECT id FROM anggaran WHERE tahun = ?)', [Y]);
    await hapus('UPDATE anggaran SET dasar_id = NULL WHERE tahun = ?', [Y]);
    await hapus('DELETE FROM anggaran WHERE tahun = ?', [Y]);
  }
  for (const s of ids.sp3b) await hapus('DELETE FROM sap_sp3b WHERE id = ?', [s]);
  for (const p of ids.posResmi) await hapus('UPDATE sap_pos SET kode_resmi = ? WHERE id = ?', [p.asal, p.id]);
  for (const a of ids.pemetaan) await hapus('DELETE FROM sap_pemetaan WHERE akun_id = ?', [a]);
  if (ids.mutasi.length) await hapus('DELETE FROM stok_mutasi WHERE id IN (?)', [ids.mutasi]);
  if (ids.resep.length) await hapus('DELETE FROM resep WHERE id IN (?)', [ids.resep]);
  if (ids.tagihan.length) await hapus('DELETE FROM tagihan WHERE id IN (?)', [ids.tagihan]);
  if (ids.kunjungan.length) {
    await hapus('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?)', [ids.kunjungan]);
    await hapus('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
  }
  if (ids.jurnal.length) {
    await hapus('DELETE FROM transaksi_kas WHERE jurnal_id IN (?)', [ids.jurnal]);
    await hapus('DELETE FROM jurnal WHERE id IN (?)', [ids.jurnal]);
  }
  await hapus("DELETE FROM akuntansi_pengaturan WHERE kunci IN ('bentuk_pengelolaan','anggaran','costing')");
  for (const p of pengaturanAsal) await hapus('INSERT INTO akuntansi_pengaturan (kunci, nilai) VALUES (?, ?)', [p.kunci, JSON.stringify(p.nilai)]);
  if (ids.pengguna.length) await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
  if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  if (ids.unit.length) await hapus('DELETE FROM unit WHERE id IN (?)', [ids.unit]);
  await pool.end();
});
