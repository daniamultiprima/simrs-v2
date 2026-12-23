/**
 * Uji MODEL AKSES BERJENJANG (migrasi 470, docs/KEAMANAN.md):
 *
 *  1. Depo farmasi per petugas (worklist, detail, aksi resep, stok, penjualan bebas, ekspor)
 *     + kebijakan `depo_tanpa_penugasan` (TOLAK/SEMUA) + farmasi.semua_depo.
 *  2. Laporan per peran (laporan.kasir/keuangan/klinis/operasional) + nilai rupiah disembunyikan.
 *  3. Endpoint opsi lintas modul wajib izin (akun, pengguna, gudang, pemasok, grade, barang).
 *  4. Token verifikasi dokumen hanya bagi yang berhak melihat dokumennya (izin, unit, rahasia, depo).
 *  5. Penetapan peran: izin peran ⊆ izin aktor (kecuali Super Admin), termasuk reset password.
 *  6. Data pribadi pegawai/nakes tersamar kecuali pengelola SDM/master.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/akses-berjenjang.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306 (database kerja).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { tanpaNilaiUang, kategoriLaporan } = await import('../src/modules/laporan/laporan.akses.js');
const { maskPegawai } = await import('../src/core/mask.js');
const { invalidateUserCache } = await import('../src/middlewares/auth.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    if (!(await queryOne("SELECT id FROM pengguna WHERE username = 'admin'"))) dbOk = false;
    if (!(await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND deleted_at IS NULL LIMIT 1"))) dbOk = false;
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], unit: [], barang: null, resep: {}, pasien: [], kunjungan: [], pegawai: null, nakes: null };
const cookies = {};
let server;
let base;
let siap = null;

async function buatPeran(kode, level, izin) {
  const r = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, ?, ?)', [`UJ_${kode}_${T}`, `Uji ${kode} ${T}`, level, JSON.stringify(izin)]);
  ids.peran.push(r.insertId);
  return r.insertId;
}
async function buatPengguna(nama, peranId, { unitIds = null } = {}) {
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id, unit_ids) VALUES (?, ?, 'x', ?, ?)", [
    `uj.${nama}.${T}`.toLowerCase(), `Uji ${nama}`, peranId, unitIds ? JSON.stringify(unitIds) : null,
  ]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  return r.insertId;
}

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookies.sa = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  for (const k of ['A', 'B']) ids.unit.push((ids[`depo${k}`] = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'FARMASI')", [`UJD${k}${T}`, `Depo Uji ${k} ${T}`])).insertId));
  ids.unit.push((ids.poli = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'POLI')", [`UJP${T}`, `Poli Uji ${T}`])).insertId));
  ids.unit.push((ids.poli2 = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'POLI')", [`UJQ${T}`, `Poli Uji Lain ${T}`])).insertId));
  ids.barang = (await query("INSERT INTO barang (kode, nama, jenis, satuan, golongan, harga_beli, harga_jual) VALUES (?, ?, 'OBAT', 'Tablet', 'BEBAS', 1000, 1500)", [`UJB${T}`, `Obat Uji Akses ${T}`])).insertId;

  // Peran uji
  const FARM = ['farmasi.lihat', 'farmasi.telaah', 'farmasi.serah', 'farmasi.stok', 'pasien.lihat'];
  const pApt = await buatPeran('APT', 40, [...FARM, 'dashboard.lihat', 'laporan.lihat', 'laporan.operasional']);
  const pKaf = await buatPeran('KAF', 60, [...FARM, 'farmasi.semua_depo']);
  const pKasir = await buatPeran('KASIR', 40, ['dashboard.lihat', 'kasir.lihat', 'laporan.lihat', 'laporan.kasir']);
  const pDok = await buatPeran('DOK', 40, ['farmasi.lihat', 'farmasi.resep', 'rme.lihat', 'pasien.lihat']);
  const pNol = await buatPeran('NOL', 40, ['dashboard.lihat']);
  const pKeu = await buatPeran('KEU', 40, ['akuntansi.lihat']);
  const pSdmL = await buatPeran('SDML', 60, ['sdm.lihat']);
  const pSdmK = await buatPeran('SDMK', 40, ['sdm.lihat', 'sdm.kelola']);
  ids.pAdm = await buatPeran('ADM', 80, ['pengguna.lihat', 'pengguna.kelola', 'rme.lihat', 'dashboard.lihat']);
  ids.pSubset = await buatPeran('SUB', 40, ['rme.lihat', 'dashboard.lihat']);
  ids.pDok = pDok;

  await buatPengguna('apt', pApt, { unitIds: [ids.depoA] });
  await buatPengguna('aptnol', pApt);
  await buatPengguna('kaf', pKaf);
  await buatPengguna('kasir', pKasir);
  await buatPengguna('dok', pDok);
  await buatPengguna('dokunit', pDok, { unitIds: [ids.poli2] });
  await buatPengguna('nol', pNol);
  await buatPengguna('keu', pKeu);
  await buatPengguna('sdml', pSdmL);
  await buatPengguna('sdmk', pSdmK);
  await buatPengguna('adm', ids.pAdm);
  ids.korbanDok = await buatPengguna('korbandok', pDok);
  ids.korbanSub = await buatPengguna('korbansub', ids.pSubset);
  await buatPengguna('adminrs', (await queryOne("SELECT id FROM peran WHERE kode = 'ADMIN'")).id);

  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  // Stok & resep penjualan bebas di depo A dan B (dibuat Super Admin).
  const tgl = (await queryOne('SELECT CURDATE() AS d')).d;
  for (const k of ['A', 'B']) {
    await ok('sa', 'POST', '/farmasi/stok/penerimaan', { depo_id: ids[`depo${k}`], tanggal: tgl, supplier: 'Uji', items: [{ barang_id: ids.barang, no_batch: 'UJI-1', expired_at: '2030-01-01', qty: 100, harga_beli: 1000 }] });
    ids.resep[k] = (await ok('sa', 'POST', '/farmasi/penjualan-bebas', { depo_id: ids[`depo${k}`], nama_pembeli: `Pembeli Uji ${k}`, items: [{ barang_id: ids.barang, qty: 1, signa: '3x1' }] })).id;
  }

  // Pasien biasa & rahasia + kunjungan di poli uji (untuk token verifikasi).
  const penjamin = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' AND deleted_at IS NULL ORDER BY id LIMIT 1")).id;
  for (const [i, rahasia] of [[1, 0], [2, 1]]) {
    const pid = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, is_rahasia) VALUES (?, ?, 'P', '1990-01-01', ?)", [`AK${i}${T}`, `PASIEN UJI AKSES ${i}`, rahasia])).insertId;
    ids.pasien.push(pid);
    ids.kunjungan.push(
      (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, 'DILAYANI', NOW())", [`UJAK${i}-${T}`, pid, ids.poli, penjamin])).insertId,
    );
  }

  ids.pegawai = (await query(
    "INSERT INTO sdm_pegawai (nip, nama, jenis_kelamin, tanggal_masuk, nik, no_hp, alamat, bank_rekening, npwp) VALUES (?, 'Pegawai Uji Akses', 'L', '2020-01-01', '1271011403689999', '+6281234567890', 'Jl. Rahasia Pegawai No. 99 Medan', '1234567890', '1234567890123456')",
    [`UJPG${T}`],
  )).insertId;
  ids.nakes = (await query("INSERT INTO nakes (kode, nama, profesi, nik, no_hp) VALUES (?, 'Nakes Uji Akses', 'PERAWAT', '1271011403688888', '+6281299998888')", [`UJN${T}`])).insertId;
}
const ready = () => (siap ??= setup());

const call = (who, method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookies[who], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json().catch(() => null),
  }));
async function ok(who, method, path, body) {
  const r = await call(who, method, path, body);
  assert.ok(r.status < 300, `${who} ${method} ${path} → ${r.status} ${JSON.stringify(r.json?.error ?? r.json)}`);
  return r.json?.data ?? r.json;
}
async function ditolak(who, method, path, body, code) {
  const r = await call(who, method, path, body);
  assert.equal(r.status, 403, `${who} ${method} ${path} seharusnya 403, dapat ${r.status} ${JSON.stringify(r.json?.error ?? '')}`);
  if (code) assert.equal(r.json?.error?.code, code);
  return r.json;
}

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch {
      /* data uji yang masih dirujuk dibiarkan */
    }
  };
  if (dbOk && siap) {
    await hapus("INSERT INTO pengaturan (kunci, nilai) VALUES ('keamanan', JSON_OBJECT('depo_tanpa_penugasan', 'TOLAK')) ON DUPLICATE KEY UPDATE nilai = JSON_SET(nilai, '$.depo_tanpa_penugasan', 'TOLAK')");
    const resep = Object.values(ids.resep).filter(Boolean);
    if (resep.length) {
      await hapus('DELETE FROM dokumen_verifikasi WHERE jenis = ? AND ref_id IN (?)', ['RESEP', resep]);
      await hapus('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.resep_id IN (?)', [resep]);
      await hapus('DELETE FROM tagihan WHERE resep_id IN (?)', [resep]);
      await hapus('DELETE FROM resep_item WHERE resep_id IN (?)', [resep]);
      await hapus('DELETE FROM resep WHERE id IN (?)', [resep]);
    }
    await hapus('DELETE FROM dokumen_verifikasi WHERE jenis = ? AND ref_id IN (?)', ['RESUME_MEDIS', ids.kunjungan.length ? ids.kunjungan : [0]]);
    await hapus('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?) OR pasien_id IN (?)', [ids.kunjungan.length ? ids.kunjungan : [0], ids.pasien.length ? ids.pasien : [0]]);
    await hapus('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan.length ? ids.kunjungan : [0]]);
    await hapus('DELETE FROM pasien WHERE id IN (?)', [ids.pasien.length ? ids.pasien : [0]]);
    await hapus('DELETE FROM stok_mutasi WHERE barang_id = ?', [ids.barang]);
    await hapus('DELETE FROM stok WHERE barang_id = ?', [ids.barang]);
    await hapus('DELETE i FROM penerimaan_barang_item i JOIN penerimaan_barang p ON p.id = i.penerimaan_id WHERE p.depo_id IN (?)', [ids.unit]);
    await hapus('DELETE FROM penerimaan_barang WHERE depo_id IN (?)', [ids.unit]);
    await hapus('DELETE FROM antrean WHERE unit_id IN (?)', [ids.unit]);
    await hapus('DELETE FROM barang WHERE id = ?', [ids.barang]);
    await hapus('DELETE FROM sdm_pegawai WHERE id = ?', [ids.pegawai]);
    await hapus('DELETE FROM nakes WHERE id = ?', [ids.nakes]);
    await hapus('DELETE FROM pengguna WHERE username LIKE ?', [`%.${T.toLowerCase()}`]);
    await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
    await hapus('DELETE FROM unit WHERE id IN (?)', [ids.unit]);
  }
  server?.close();
  await pool.end();
});

// =============================================================================
// Unit murni
// =============================================================================
test('laporan: kategori bawaan & penghapusan nilai rupiah', () => {
  assert.equal(kategoriLaporan('pembayaran'), 'kasir');
  assert.equal(kategoriLaporan('pendapatan'), 'keuangan');
  assert.equal(kategoriLaporan('morbiditas'), 'klinis');
  assert.equal(kategoriLaporan('laporan-baru-belum-dipetakan'), 'keuangan', 'laporan belum dipetakan = paling ketat');
  const r = tanpaNilaiUang({
    columns: [{ key: 'kamar', type: 'text' }, { key: 'hari', type: 'number' }, { key: 'pendapatan', type: 'money' }],
    rows: [{ kamar: 'A', hari: 3, pendapatan: 900000 }],
    summary: { hari: 3, pendapatan: 900000, total_nilai: 1 },
    chart: { x: 'kamar', y: 'pendapatan' },
  });
  assert.deepEqual(r.columns.map((c) => c.key), ['kamar', 'hari']);
  assert.deepEqual(r.rows[0], { kamar: 'A', hari: 3 });
  assert.deepEqual(r.summary, { hari: 3 });
  assert.equal(r.chart, undefined);
});

test('mask: data pribadi pegawai tersamar', () => {
  const m = maskPegawai({ nama: 'Budi', nik: '1271011403689999', no_hp: '+6281234567890', bank_rekening: '1234567890', alamat: 'Jl. Panjang Sekali No. 1', npwp: '1234567890123456' });
  assert.equal(m.nama, 'Budi');
  assert.equal(m.nik, '1271••••••••9999');
  assert.equal(m.bank_rekening, '••••7890');
  assert.ok(!m.no_hp.includes('234567'));
  assert.ok(m.alamat.endsWith('…'));
  assert.ok(m.npwp.includes('•'));
});

// =============================================================================
// Seed: hibah izin per peran
// =============================================================================
test('seed: hibah izin peran bawaan sesuai model akses', opts, async () => {
  const izin = async (kode) => {
    const r = await queryOne('SELECT izin FROM peran WHERE kode = ?', [kode]);
    return r ? (Array.isArray(r.izin) ? r.izin : JSON.parse(r.izin)) : null;
  };
  const kasir = await izin('KASIR');
  assert.ok(kasir.includes('laporan.kasir'));
  assert.ok(!kasir.includes('laporan.keuangan') && !kasir.includes('laporan.klinis') && !kasir.includes('laporan.operasional'));
  assert.ok((await izin('KEPALA_FARMASI'))?.includes('farmasi.semua_depo'));
  assert.ok(!(await izin('APOTEKER')).includes('farmasi.semua_depo'));
  // Admin RS wajib memegang seluruh izin Dokter & Perawat agar tetap bisa membuat akun mereka.
  const admin = await izin('ADMIN');
  for (const kode of ['DOKTER', 'PERAWAT', 'APOTEKER', 'KASIR', 'PENDAFTARAN']) {
    const kurang = (await izin(kode)).filter((c) => !admin.includes(c));
    assert.deepEqual(kurang, [], `ADMIN kurang izin peran ${kode}`);
  }
  // ...tetapi tidak memegang izin keuangan/penggajian (pemisahan tugas).
  assert.ok(!admin.includes('akuntansi.jurnal') && !admin.includes('gaji.proses'));
});

// =============================================================================
// 1. Depo farmasi per petugas
// =============================================================================
test('depo: petugas hanya melihat & mengolah depo penugasannya', opts, async () => {
  await ready();
  const opsi = await ok('apt', 'GET', '/farmasi/depo-saya');
  assert.deepEqual(opsi.map((o) => o.value).filter((v) => [ids.depoA, ids.depoB].includes(v)), [ids.depoA]);

  // Worklist
  await ditolak('apt', 'GET', `/farmasi/resep?depo_id=${ids.depoB}`, undefined, 'BUKAN_DEPO');
  const listA = await call('apt', 'GET', `/farmasi/resep?depo_id=${ids.depoA}&limit=100`);
  assert.equal(listA.status, 200);
  const semua = (await ok('apt', 'GET', '/farmasi/resep?limit=100&q=Pembeli Uji')).map((r) => r.id);
  assert.ok(semua.includes(ids.resep.A) && !semua.includes(ids.resep.B), 'tanpa depo_id: hanya resep depo penugasan');

  // Detail & aksi resep
  await ok('apt', 'GET', `/farmasi/resep/${ids.resep.A}`);
  await ditolak('apt', 'GET', `/farmasi/resep/${ids.resep.B}`, undefined, 'BUKAN_DEPO');
  await ditolak('apt', 'POST', `/farmasi/resep/${ids.resep.B}/batal`, { alasan: 'uji akses' }, 'BUKAN_DEPO');
  await ditolak('apt', 'POST', `/farmasi/resep/${ids.resep.B}/siapkan`, { items: [] }, 'BUKAN_DEPO');
  await ditolak('apt', 'POST', '/farmasi/penjualan-bebas', { depo_id: ids.depoB, nama_pembeli: 'X', items: [{ barang_id: ids.barang, qty: 1, signa: '1x1' }] }, 'BUKAN_DEPO');

  // Stok
  await ok('apt', 'GET', `/farmasi/stok?depo_id=${ids.depoA}`);
  await ditolak('apt', 'GET', `/farmasi/stok?depo_id=${ids.depoB}`);
  await ditolak('apt', 'GET', `/farmasi/stok/batch?barang_id=${ids.barang}&depo_id=${ids.depoB}`);
  await ditolak('apt', 'GET', `/farmasi/stok/kartu?barang_id=${ids.barang}&depo_id=${ids.depoB}`);
  const tgl = (await queryOne('SELECT CURDATE() AS d')).d;
  await ditolak('apt', 'POST', '/farmasi/stok/penerimaan', { depo_id: ids.depoB, tanggal: tgl, items: [{ barang_id: ids.barang, no_batch: 'X1', expired_at: '2030-01-01', qty: 1 }] });
  await ditolak('apt', 'POST', '/farmasi/stok/penyesuaian', { depo_id: ids.depoB, barang_id: ids.barang, no_batch: 'UJI-1', qty_fisik: 0, alasan: 'uji' });
  await ditolak('apt', 'POST', '/farmasi/stok/rusak-expired', { depo_id: ids.depoB, barang_id: ids.barang, no_batch: 'UJI-1', qty: 1, alasan: 'uji' });
  await ditolak('apt', 'POST', '/farmasi/stok/transfer', { dari_depo_id: ids.depoB, ke_depo_id: ids.depoA, items: [{ barang_id: ids.barang, qty: 1 }] });
  // Depo ASAL = depo penugasan → boleh mengirim ke depo lain.
  await ok('apt', 'POST', '/farmasi/stok/transfer', { dari_depo_id: ids.depoA, ke_depo_id: ids.depoB, items: [{ barang_id: ids.barang, qty: 1 }] });
  const terima = await ok('apt', 'GET', '/farmasi/stok/penerimaan?limit=100');
  assert.ok(terima.every((p) => p.depo_id !== ids.depoB), 'daftar penerimaan tidak memuat depo lain');
});

test('depo: semua_depo, non-petugas, & kebijakan petugas tanpa penugasan', opts, async () => {
  await ready();
  // Kepala Instalasi Farmasi (farmasi.semua_depo) → semua depo.
  const opsiKaf = (await ok('kaf', 'GET', '/farmasi/depo-saya')).map((o) => o.value);
  assert.ok(opsiKaf.includes(ids.depoA) && opsiKaf.includes(ids.depoB));
  await ok('kaf', 'GET', `/farmasi/resep/${ids.resep.B}`);
  // Dokter (bukan petugas farmasi) tidak dibatasi depo.
  await ok('dok', 'GET', `/farmasi/resep?depo_id=${ids.depoB}`);

  // Petugas tanpa penugasan + kebijakan bawaan TOLAK → tidak ada depo.
  await ok('sa', 'PUT', '/pengaturan/keamanan', { depo_tanpa_penugasan: 'TOLAK' });
  invalidateUserCache();
  assert.deepEqual(await ok('aptnol', 'GET', '/farmasi/depo-saya'), []);
  const tolak = await ditolak('aptnol', 'GET', `/farmasi/resep?depo_id=${ids.depoA}`, undefined, 'BUKAN_DEPO');
  assert.match(tolak.error.message, /belum ditugaskan/);
  assert.deepEqual(await ok('aptnol', 'GET', '/farmasi/resep?limit=5'), []);

  // Masa transisi: SEMUA → boleh semua depo.
  await ok('sa', 'PUT', '/pengaturan/keamanan', { depo_tanpa_penugasan: 'SEMUA' });
  invalidateUserCache();
  await ok('aptnol', 'GET', `/farmasi/resep?depo_id=${ids.depoB}`);
  // Petugas BERPENUGASAN tetap dibatasi walau kebijakan SEMUA.
  await ditolak('apt', 'GET', `/farmasi/resep/${ids.resep.B}`);
  await ok('sa', 'PUT', '/pengaturan/keamanan', { depo_tanpa_penugasan: 'TOLAK' });
  invalidateUserCache();
});

// =============================================================================
// 2. Laporan per peran
// =============================================================================
test('laporan: kasir hanya laporan kasir; nilai rupiah disembunyikan bagi non-keuangan', opts, async () => {
  await ready();
  assert.deepEqual(await ok('kasir', 'GET', '/laporan'), ['pembayaran']);
  const lap = await ok('kasir', 'GET', '/laporan/pembayaran?group=metode');
  assert.ok(lap.columns.some((c) => c.key === 'jumlah'));
  for (const n of ['pendapatan', 'morbiditas', 'kunjungan', 'kamar-detail']) await ditolak('kasir', 'GET', `/laporan/${n}`, undefined, 'LAPORAN_TIDAK_DIIZINKAN');

  // Operasional tanpa laporan.keuangan: boleh kamar-detail, tanpa kolom pendapatan; pendapatan ditolak.
  const kamar = await ok('apt', 'GET', '/laporan/kamar-detail');
  assert.ok(!kamar.columns.some((c) => c.type === 'money'), 'kolom rupiah dihapus');
  assert.ok(kamar.rows.every((r) => !('pendapatan' in r)));
  await ditolak('apt', 'GET', '/laporan/pendapatan');
  await ditolak('apt', 'GET', '/laporan/pembayaran');
  // Super Admin: kolom pendapatan tetap ada.
  assert.ok((await ok('sa', 'GET', '/laporan/kamar-detail')).columns.some((c) => c.type === 'money'));

  // Ekspor data: kasir tidak bisa mengekspor tagihan (keuangan) via laporan.lihat.
  const ds = (await ok('apt', 'GET', '/ekspor')).map((d) => d.kode);
  assert.ok(!ds.includes('tagihan') && !ds.includes('pembayaran'), 'laporan.lihat saja tidak membuka ekspor keuangan');
  // Dashboard: penerimaan kas hanya untuk kasir/keuangan.
  assert.equal((await ok('apt', 'GET', '/dashboard/ringkasan')).pendapatan, null);
  const dashKasir = await ok('kasir', 'GET', '/dashboard/ringkasan');
  assert.ok(dashKasir.pendapatan);
});

// =============================================================================
// 3. Endpoint opsi lintas modul
// =============================================================================
test('opsi lintas modul: wajib izin modul terkait', opts, async () => {
  await ready();
  for (const p of ['/akuntansi/akun/options', '/pengguna/options', '/logistik/gudang/options', '/logistik/pemasok', '/logistik/pemasok/options', '/sdm/master/grade', '/penggajian/komponen', '/mcu/kontrak', '/ambulans/kru']) {
    await ditolak('nol', 'GET', p);
  }
  await ok('keu', 'GET', '/akuntansi/akun/options');
  await ok('sdmk', 'GET', '/pengguna/options');
  await ok('sdml', 'GET', '/sdm/master/grade');
  // Harga beli barang hanya untuk pengelola persediaan/master.
  const opsiDok = await ok('dok', 'GET', `/master/barang/options?q=${encodeURIComponent(`Obat Uji Akses ${T}`)}`);
  assert.ok(opsiDok.length && opsiDok.every((b) => !('harga_beli' in b) && !('margin_persen' in b)));
  const opsiSa = await ok('sa', 'GET', `/master/barang/options?q=${encodeURIComponent(`Obat Uji Akses ${T}`)}`);
  assert.ok('harga_beli' in opsiSa[0]);
});

// =============================================================================
// 4. Token verifikasi dokumen
// =============================================================================
test('verifikasi: token hanya untuk yang berhak melihat dokumennya', opts, async () => {
  await ready();
  const [kBiasa, kRahasia] = ids.kunjungan;
  // Resep: perlu izin farmasi/rme + depo penugasan.
  await ditolak('kasir', 'POST', '/verifikasi', { jenis: 'RESEP', ref_id: ids.resep.A });
  await ditolak('apt', 'POST', '/verifikasi', { jenis: 'RESEP', ref_id: ids.resep.B }, 'BUKAN_DEPO');
  assert.equal((await call('apt', 'POST', '/verifikasi', { jenis: 'RESEP', ref_id: ids.resep.A })).status, 201);
  // Resume medis: rme.lihat + pasien rahasia + pembatasan unit.
  await ditolak('nol', 'POST', '/verifikasi', { jenis: 'RESUME_MEDIS', ref_id: kBiasa });
  assert.equal((await call('dok', 'POST', '/verifikasi', { jenis: 'RESUME_MEDIS', ref_id: kBiasa })).status, 201);
  await ditolak('dok', 'POST', '/verifikasi', { jenis: 'RESUME_MEDIS', ref_id: kRahasia }, 'RAHASIA');
  await ditolak('dokunit', 'POST', '/verifikasi', { jenis: 'RESUME_MEDIS', ref_id: kBiasa }, 'BUKAN_UNIT');
  assert.equal((await call('sa', 'POST', '/verifikasi', { jenis: 'RESUME_MEDIS', ref_id: kRahasia })).status, 201);
  // Kuitansi: kasir.lihat; jenis generik (ringkasan bebas) tidak untuk sembarang akun.
  await ditolak('nol', 'POST', '/verifikasi', { jenis: 'KWITANSI', ref_id: 1 });
  await ditolak('nol', 'POST', '/verifikasi', { jenis: 'LAINNYA', ref_id: 1, ringkasan: { Judul: 'Palsu' } });
  await ditolak('kasir', 'POST', '/verifikasi', { jenis: 'LAINNYA', ref_id: 1, ringkasan: { Judul: 'Palsu' } });
});

// =============================================================================
// 5. Penetapan peran oleh admin
// =============================================================================
test('peran: admin hanya menetapkan peran yang izinnya ia miliki (kecuali Super Admin)', opts, async () => {
  await ready();
  const akun = (n) => ({ username: `uj.${n}.${T}`.toLowerCase(), nama: `Uji ${n}`, password: 'RahasiaUji123', aktif: true });
  // Peran Dokter-uji memuat farmasi.resep yang tidak dimiliki admin-uji → ditolak dengan pesan jelas.
  const tolak = await ditolak('adm', 'POST', '/pengguna', { ...akun('baru1'), peran_id: ids.pDok }, 'PERAN_MELEBIHI_IZIN');
  assert.match(tolak.error.message, /izin yang tidak Anda miliki/);
  assert.ok(tolak.error.details?.izin_kurang?.includes('farmasi.resep'));
  // Peran subset → boleh.
  const baru = await ok('adm', 'POST', '/pengguna', { ...akun('baru2'), peran_id: ids.pSubset });
  ids.pengguna.push(baru.id);
  await ditolak('adm', 'PATCH', `/pengguna/${baru.id}`, { peran_id: ids.pDok }, 'PERAN_MELEBIHI_IZIN');
  // Reset password akun yang perannya melebihi izin aktor → ditolak (anti ambil-alih akun).
  await ditolak('adm', 'POST', `/pengguna/${ids.korbanDok}/reset-password`, { password: 'RahasiaUji123' }, 'PERAN_MELEBIHI_IZIN');
  await ok('adm', 'POST', `/pengguna/${ids.korbanSub}/reset-password`, { password: 'RahasiaUji123' });
  // Super Admin dikecualikan.
  ids.pengguna.push((await ok('sa', 'POST', '/pengguna', { ...akun('baru3'), peran_id: ids.pDok })).id);

  // Admin RS bawaan tetap bisa membuat akun dokter & perawat, tetapi tidak akun Keuangan.
  const peran = await ok('adminrs', 'GET', '/peran');
  const by = Object.fromEntries(peran.map((p) => [p.kode, p]));
  assert.equal(by.DOKTER.bisa_ditetapkan, true);
  assert.equal(by.PERAWAT.bisa_ditetapkan, true);
  assert.equal(by.KEUANGAN.bisa_ditetapkan, false);
  ids.pengguna.push((await ok('adminrs', 'POST', '/pengguna', { ...akun('dokter'), peran_id: by.DOKTER.id })).id);
  ids.pengguna.push((await ok('adminrs', 'POST', '/pengguna', { ...akun('perawat'), peran_id: by.PERAWAT.id })).id);
  await ditolak('adminrs', 'POST', '/pengguna', { ...akun('keu'), peran_id: by.KEUANGAN.id }, 'PERAN_MELEBIHI_IZIN');
});

// =============================================================================
// 6. Data pribadi pegawai / nakes
// =============================================================================
test('PII pegawai & nakes: utuh hanya bagi pengelola SDM/master', opts, async () => {
  await ready();
  const samar = await ok('sdml', 'GET', `/sdm/pegawai/${ids.pegawai}`);
  assert.equal(samar.nik, '1271••••••••9999');
  assert.equal(samar.bank_rekening, '••••7890');
  assert.ok(!String(samar.no_hp).includes('234567'));
  assert.ok(samar.alamat.endsWith('…'));
  assert.equal(samar.pii_disamarkan, true);
  const daftar = await ok('sdml', 'GET', `/sdm/pegawai?q=UJPG${T}`);
  assert.equal(daftar[0].nik, '1271••••••••9999');
  const utuh = await ok('sdmk', 'GET', `/sdm/pegawai/${ids.pegawai}`);
  assert.equal(utuh.nik, '1271011403689999');
  assert.equal(utuh.bank_rekening, '1234567890');

  const nakesSamar = await ok('dok', 'GET', `/master/nakes/${ids.nakes}`);
  assert.equal(nakesSamar.nik, '1271••••••••8888');
  assert.ok(!String(nakesSamar.no_hp).includes('99998'));
  const nakesSdmLihat = await ok('sdml', 'GET', `/master/nakes/${ids.nakes}`);
  assert.equal(nakesSdmLihat.nik, '1271••••••••8888', 'sdm.lihat saja tidak cukup');
  assert.equal((await ok('sdmk', 'GET', `/master/nakes/${ids.nakes}`)).nik, '1271011403688888');
});
