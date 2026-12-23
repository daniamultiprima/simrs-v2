/**
 * Uji BANK DARAH (BDRS):
 *  1. Fungsi murni — kecocokan ABO/Rh per jenis komponen, interpretasi crossmatch,
 *     saran FEFO, status permintaan.
 *  2. E2E di dalam proses (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI:
 *     permintaan → terima kantong UTD → periksa golongan → saran FEFO → crossmatch
 *     (kompatibel / inkompatibel / bersyarat) → serah (+BPPD) → pemantauan & reaksi →
 *     kembali dari ruangan (BPPD dibatalkan) → laporan.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji node --test tests/bank-darah.test.js
 *
 * Bagian E2E dilewati otomatis bila DB tidak terjangkau / tabel belum dimigrasi.
 * Data uji berawalan "UJIBD" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { cekKompatibel, hasilCrossmatch, saranFefo, hitungStatusPermintaan } from '../src/modules/bank-darah/darah.rules.js';

process.env.NODE_ENV = 'test';

// =============================================================================
// 1. FUNGSI MURNI
// =============================================================================
const P = (golongan, rhesus) => ({ golongan, rhesus });

test('Sel darah merah: aturan ABO (O universal donor) & Rh(−) wajib Rh(−)', () => {
  const s = (pas, ktg) => cekKompatibel('SEL_DARAH_MERAH', pas, ktg).ok;
  assert.equal(s(P('O', '+'), P('O', '+')), true);
  assert.equal(s(P('O', '+'), P('A', '+')), false);
  assert.equal(s(P('A', '+'), P('O', '-')), true);
  assert.equal(s(P('A', '+'), P('B', '+')), false);
  assert.equal(s(P('B', '+'), P('AB', '+')), false);
  assert.equal(s(P('AB', '+'), P('A', '+')), true);
  assert.equal(s(P('AB', '+'), P('O', '+')), true);
  assert.equal(s(P('A', '-'), P('A', '+')), false, 'Rh(−) tidak boleh menerima Rh(+)');
  assert.equal(s(P('A', '+'), P('A', '-')), true);
  assert.match(cekKompatibel('SEL_DARAH_MERAH', P('O', '+'), P('A', '+')).alasan, /tidak cocok/);
});

test('Darah lengkap (WB): wajib ABO identik', () => {
  assert.equal(cekKompatibel('WHOLE_BLOOD', P('A', '+'), P('A', '+')).ok, true);
  assert.equal(cekKompatibel('WHOLE_BLOOD', P('A', '+'), P('O', '+')).ok, false);
  assert.equal(cekKompatibel('WHOLE_BLOOD', P('AB', '+'), P('A', '+')).ok, false);
  assert.equal(cekKompatibel('WHOLE_BLOOD', P('B', '-'), P('B', '+')).ok, false);
});

test('Plasma (FFP): kebalikan sel darah merah — AB donor universal, Rh diabaikan', () => {
  const s = (pas, ktg) => cekKompatibel('PLASMA', pas, ktg).ok;
  assert.equal(s(P('O', '+'), P('AB', '+')), true);
  assert.equal(s(P('O', '-'), P('A', '+')), true);
  assert.equal(s(P('A', '+'), P('O', '+')), false);
  assert.equal(s(P('A', '+'), P('AB', '-')), true);
  assert.equal(s(P('AB', '+'), P('A', '+')), false);
  assert.equal(s(P('AB', '-'), P('AB', '+')), true);
});

test('Trombosit/kriopresipitat: tidak diblokir, tetapi diberi peringatan', () => {
  const tc = cekKompatibel('TROMBOSIT', P('A', '-'), P('O', '+'));
  assert.equal(tc.ok, true);
  assert.equal(tc.peringatan.length, 2);
  assert.deepEqual(cekKompatibel('TROMBOSIT', P('O', '+'), P('A', '+')).peringatan.length, 0);
  assert.equal(cekKompatibel('KRIOPRESIPITAT', P('A', '+'), P('O', '+')).peringatan.length, 1);
});

test('Golongan pasien belum diperiksa → ditolak', () => {
  const r = cekKompatibel('SEL_DARAH_MERAH', { golongan: null, rhesus: null }, P('O', '-'));
  assert.equal(r.ok, false);
  assert.match(r.alasan, /belum diperiksa/);
});

test('Interpretasi crossmatch mayor/minor/autokontrol', () => {
  assert.equal(hasilCrossmatch('NEGATIF', 'NEGATIF', 'NEGATIF'), 'KOMPATIBEL');
  assert.equal(hasilCrossmatch('POSITIF', 'NEGATIF', 'NEGATIF'), 'INKOMPATIBEL');
  assert.equal(hasilCrossmatch('POSITIF', 'POSITIF', 'POSITIF'), 'INKOMPATIBEL');
  assert.equal(hasilCrossmatch('NEGATIF', 'POSITIF', 'NEGATIF'), 'INKOMPATIBEL');
  assert.equal(hasilCrossmatch('NEGATIF', 'POSITIF', 'POSITIF'), 'BERSYARAT');
  assert.equal(hasilCrossmatch('NEGATIF', 'NEGATIF', 'POSITIF'), 'BERSYARAT');
});

test('Saran FEFO: hanya tersedia + belum kedaluwarsa + cocok; kedaluwarsa terdekat dulu, lalu identik', () => {
  const k = [
    { id: 1, golongan: 'A', rhesus: '+', tgl_kedaluwarsa: '2026-11-20', status: 'TERSEDIA' },
    { id: 2, golongan: 'O', rhesus: '+', tgl_kedaluwarsa: '2026-11-10', status: 'TERSEDIA' },
    { id: 3, golongan: 'B', rhesus: '+', tgl_kedaluwarsa: '2026-11-06', status: 'TERSEDIA' }, // tidak cocok
    { id: 4, golongan: 'A', rhesus: '+', tgl_kedaluwarsa: '2026-11-01', status: 'TERSEDIA' }, // kedaluwarsa
    { id: 5, golongan: 'A', rhesus: '+', tgl_kedaluwarsa: '2026-11-08', status: 'DICADANGKAN' }, // bukan tersedia
    { id: 6, golongan: 'A', rhesus: '+', tgl_kedaluwarsa: '2026-11-10', status: 'TERSEDIA' }, // sama tanggal dgn #2, identik
  ];
  const s = saranFefo(k, P('A', '+'), 'SEL_DARAH_MERAH', '2026-11-04');
  assert.deepEqual(s.map((x) => x.id), [6, 2, 1]);
  assert.equal(s[0].identik, true);
  assert.equal(s[1].identik, false);
});

test('Status permintaan dari jumlah dicadangkan & diserahkan', () => {
  const p = { status: 'DIMINTA', jumlah_kantong: 2, golongan_pasien: null };
  assert.equal(hitungStatusPermintaan(p, { diserahkan: 0, dicadangkan: 0 }), 'DIMINTA');
  assert.equal(hitungStatusPermintaan({ ...p, golongan_pasien: 'A' }, { diserahkan: 0, dicadangkan: 1 }), 'DIPROSES');
  assert.equal(hitungStatusPermintaan(p, { diserahkan: 1, dicadangkan: 1 }), 'SIAP');
  assert.equal(hitungStatusPermintaan(p, { diserahkan: 2, dicadangkan: 0 }), 'SELESAI');
  assert.equal(hitungStatusPermintaan({ ...p, status: 'BATAL' }, { diserahkan: 0, dicadangkan: 0 }), 'BATAL');
});

// =============================================================================
// 2. E2E (DB uji)
// =============================================================================
let dbOk = false;
let pool;
let query;
let queryOne;
try {
  ({ pool, query, queryOne } = await import('../src/db/pool.js'));
  const { env } = await import('../src/config/env.js');
  await query('SELECT 1 FROM darah_kantong LIMIT 1');
  dbOk = Number(env.DB_PORT) !== 3306; // jangan pernah menguji di database kerja
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji (dengan migrasi 275) tidak tersedia' };

let server;
let base;
let cookie;
const ids = { kantong: [] };
const RUN = Date.now().toString(36).toUpperCase();
const tgl = (hari) => {
  const d = new Date(Date.now() + hari * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const reaksiEvent = [];

after(async () => {
  if (dbOk) {
    const del = (sql, p) => query(sql, p).catch((e) => console.error('[bersih]', e.message));
    if (ids.aturanBedside) await del('UPDATE darah_bedside_aturan SET wajib_verifikasi = ? WHERE id = 1', [ids.aturanBedside.wajib_verifikasi]);
    if (ids.permintaan?.length) {
      await del('DELETE o FROM darah_transfusi_obs o JOIN darah_transfusi t ON t.id = o.transfusi_id WHERE t.permintaan_id IN (?)', [ids.permintaan]);
      await del('DELETE FROM darah_transfusi WHERE permintaan_id IN (?)', [ids.permintaan]);
      await del('DELETE FROM darah_crossmatch WHERE permintaan_id IN (?)', [ids.permintaan]);
    }
    await del("DELETE FROM darah_kantong WHERE no_kantong LIKE 'UJIBD%'");
    if (ids.permintaan?.length) await del('DELETE FROM darah_permintaan WHERE id IN (?)', [ids.permintaan]);
    if (ids.kunjungan) {
      await del('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id = ?', [ids.kunjungan]);
      await del('DELETE FROM tagihan WHERE kunjungan_id = ?', [ids.kunjungan]);
      await del('DELETE FROM tindakan WHERE kunjungan_id = ?', [ids.kunjungan]);
      await del('DELETE FROM kunjungan WHERE id = ?', [ids.kunjungan]);
    }
    if (ids.pasien) await del('DELETE FROM pasien WHERE id = ?', [ids.pasien]);
    if (ids.unit) await del('DELETE FROM unit WHERE id = ?', [ids.unit]);
  }
  server?.close();
  await pool?.end();
});

async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  const { onEvent } = await import('../src/core/events.js');
  onEvent('darah.reaksi', (p) => reaksiEvent.push(p));

  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Ruang Uji BDRS', 'RAWAT_INAP')", [`UJIBD${RUN}`.slice(0, 20)])).insertId;
  const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN UJI BDRS', 'P', '1990-01-01')", [`BD${RUN}`.slice(0, 12)])).insertId;
  ids.kunjungan = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RI', ?, ?, 'DILAYANI', NOW())",
    [`UJIBD-${RUN}`, ids.pasien, ids.unit, pj.id],
  )).insertId;

  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1/bank-darah`;
}

const api = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));
const okData = (r, status = 200) => {
  assert.equal(r.status, status, JSON.stringify(r.json));
  return r.json.data;
};
const itemTagihan = () =>
  query(
    `SELECT ti.deskripsi, ti.harga FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id = ? AND ti.deleted_at IS NULL ORDER BY ti.id`,
    [ids.kunjungan],
  );

test('E2E: alur lengkap permintaan → crossmatch → serah → transfusi → kembali', opts, async () => {
  await siapkan();
  const prc = await queryOne("SELECT id FROM darah_komponen WHERE kode = 'PRC'");

  // --- Permintaan dari ruangan ---
  const p = okData(await api('POST', '/permintaan', { kunjungan_id: ids.kunjungan, komponen_id: prc.id, jumlah_kantong: 2, urgensi: 'CITO', indikasi: 'Anemia berat Hb 5,8 g/dL', hb: 5.8 }), 201);
  ids.permintaan = [p.id];
  assert.equal(p.status, 'DIMINTA');
  assert.match(p.no_permintaan, /^BD-\d{8}-\d{4}$/);

  // --- Penerimaan kantong dari UTD ---
  const k = (no, golongan, rhesus, exp, extra = {}) => ({ no_kantong: `UJIBD${RUN}${no}`, komponen_id: prc.id, golongan, rhesus, volume_ml: 250, tgl_kedaluwarsa: tgl(exp), lolos_imltd: true, ...extra });
  const tolakImltd = await api('POST', '/kantong/terima', { sumber: 'UTD PMI Uji', kantong: [k('X', 'A', '+', 10, { lolos_imltd: false })] });
  assert.equal(tolakImltd.status, 400);
  const tolakExp = await api('POST', '/kantong/terima', { sumber: 'UTD PMI Uji', kantong: [k('Y', 'A', '+', -1)] });
  assert.equal(tolakExp.status, 400);
  const t = okData(await api('POST', '/kantong/terima', { sumber: 'UTD PMI Uji', no_dokumen: `SJ-${RUN}`, kantong: [k('A1', 'A', '+', 10), k('O1', 'O', '-', 3), k('B1', 'B', '+', 2)] }), 201);
  assert.equal(t.jumlah, 3);
  const [kA, kO, kB] = t.ids;
  assert.equal((await api('POST', '/kantong/terima', { sumber: 'UTD PMI Uji', kantong: [k('A1', 'A', '+', 10)] })).status, 409, 'nomor kantong ganda ditolak');

  // --- Crossmatch sebelum golongan diperiksa → ditolak ---
  assert.equal((await api('POST', `/permintaan/${p.id}/crossmatch`, { kantong_id: kO, mayor: 'NEGATIF', minor: 'NEGATIF', autokontrol: 'NEGATIF' })).status, 409);

  // --- Periksa golongan → data pasien dilengkapi ---
  const g = okData(await api('POST', `/permintaan/${p.id}/golongan`, { golongan: 'A', rhesus: '+' }));
  assert.equal(g.status, 'DIPROSES');
  assert.deepEqual(await queryOne('SELECT golongan_darah, rhesus FROM pasien WHERE id = ?', [ids.pasien]), { golongan_darah: 'A', rhesus: '+' });

  // --- Saran FEFO: O− (3 hari) lalu A+ (10 hari); B+ tidak cocok ---
  const saran = okData(await api('GET', `/permintaan/${p.id}/saran`));
  const mine = saran.saran.filter((s) => s.no_kantong.startsWith(`UJIBD${RUN}`)).map((s) => s.id);
  assert.deepEqual(mine, [kO, kA]);

  // --- Crossmatch kantong B+ → ditolak aturan ABO ---
  const xB = await api('POST', `/permintaan/${p.id}/crossmatch`, { kantong_id: kB, mayor: 'NEGATIF', minor: 'NEGATIF', autokontrol: 'NEGATIF' });
  assert.equal(xB.status, 409);
  assert.match(xB.json.error.message, /tidak cocok/);

  // --- O−: kompatibel → dicadangkan ---
  const x1 = okData(await api('POST', `/permintaan/${p.id}/crossmatch`, { kantong_id: kO, mayor: 'NEGATIF', minor: 'NEGATIF', autokontrol: 'NEGATIF' }), 201);
  assert.equal(x1.hasil_crossmatch, 'KOMPATIBEL');
  assert.equal(x1.dicadangkan.length, 1);
  // --- A+: minor positif → inkompatibel, kantong tetap tersedia ---
  const x2 = okData(await api('POST', `/permintaan/${p.id}/crossmatch`, { kantong_id: kA, mayor: 'NEGATIF', minor: 'POSITIF', autokontrol: 'NEGATIF' }), 201);
  assert.equal(x2.hasil_crossmatch, 'INKOMPATIBEL');
  assert.equal((await queryOne('SELECT status FROM darah_kantong WHERE id = ?', [kA])).status, 'TERSEDIA');
  // --- A+ diulang: autokontrol positif → bersyarat (dicadangkan), status SIAP ---
  const x3 = okData(await api('POST', `/permintaan/${p.id}/crossmatch`, { kantong_id: kA, mayor: 'NEGATIF', minor: 'POSITIF', autokontrol: 'POSITIF' }), 201);
  assert.equal(x3.hasil_crossmatch, 'BERSYARAT');
  assert.equal(x3.status, 'SIAP');
  assert.equal((await itemTagihan()).filter((i) => /Crossmatch/.test(i.deskripsi)).length, 3, 'setiap crossmatch ditagihkan');

  // --- Serah: bersyarat tanpa persetujuan DPJP ditolak ---
  assert.equal((await api('POST', `/permintaan/${p.id}/serah`, { kantong_id: kA, penerima: 'Ns. Uji' })).status, 409);
  const s1 = okData(await api('POST', `/permintaan/${p.id}/serah`, { kantong_id: kA, penerima: 'Ns. Uji', persetujuan_dpjp: true }), 201);
  assert.equal(s1.transfusi.length, 1);
  const s2 = okData(await api('POST', `/permintaan/${p.id}/serah`, { kantong_id: kO, penerima: 'Ns. Uji' }), 201);
  assert.equal(s2.status, 'SELESAI');
  assert.equal((await itemTagihan()).filter((i) => /BPPD/.test(i.deskripsi)).length, 2, 'BPPD per kantong');
  const [tA, tO] = s2.transfusi.map((x) => x.id);

  // --- Pemantauan: mulai tanpa TTV pra ditolak ---
  assert.equal((await api('POST', `/transfusi/${tA}/mulai`)).status, 409);
  okData(await api('POST', `/transfusi/${tA}/observasi`, { fase: 'PRA', sistolik: 110, diastolik: 70, nadi: 88, suhu: 36.8 }), 201);
  // Closed-loop (migrasi 748): selama verifikasi samping pasien diwajibkan, mulai langsung ditolak.
  // Alur pindai gelang + kantong + petugas kedua diuji di transfusi-asi-g2.test.js; di sini dimatikan sementara.
  ids.aturanBedside ??= await queryOne('SELECT wajib_verifikasi FROM darah_bedside_aturan WHERE id = 1');
  await query('UPDATE darah_bedside_aturan SET wajib_verifikasi = 1 WHERE id = 1');
  assert.equal((await api('POST', `/transfusi/${tA}/mulai`)).status, 409);
  await query('UPDATE darah_bedside_aturan SET wajib_verifikasi = 0 WHERE id = 1');
  okData(await api('POST', `/transfusi/${tA}/mulai`));
  await query('UPDATE darah_bedside_aturan SET wajib_verifikasi = ? WHERE id = 1', [ids.aturanBedside?.wajib_verifikasi ?? 1]);
  okData(await api('POST', `/transfusi/${tA}/observasi`, { fase: '15_MENIT', sistolik: 108, diastolik: 70, nadi: 96, suhu: 38.4 }), 201);
  const r = okData(await api('POST', `/transfusi/${tA}/reaksi`, { jenis: 'Febris non-hemolitik', gejala: 'Demam 38,4 °C, menggigil', tindakan: 'Transfusi dihentikan, parasetamol', hentikan: true, volume_masuk_ml: 50 }));
  assert.equal(r.transfusi.find((x) => x.id === tA).status, 'DIHENTIKAN');
  assert.equal(Number(r.jumlah_reaksi), 1);
  await new Promise((res) => setTimeout(res, 20));
  assert.equal(reaksiEvent.at(-1)?.transfusiId, tA, 'event darah.reaksi dikirim');

  // --- Kantong O− kembali dari ruangan (belum dipakai, layak) → TERSEDIA, BPPD dibatalkan ---
  const kem = okData(await api('POST', `/transfusi/${tO}/kembali`, { alasan: 'Pasien menolak transfusi', layak: true }));
  assert.equal(kem.status, 'DIPROSES');
  assert.equal((await queryOne('SELECT status, permintaan_id FROM darah_kantong WHERE id = ?', [kO])).status, 'TERSEDIA');
  assert.equal((await itemTagihan()).filter((i) => /BPPD/.test(i.deskripsi)).length, 1);

  // --- Golongan berbeda dari data pasien → ditolak (risiko salah identifikasi) ---
  const p2 = okData(await api('POST', '/permintaan', { kunjungan_id: ids.kunjungan, komponen_id: prc.id, jumlah_kantong: 1, indikasi: 'Uji' }), 201);
  ids.permintaan.push(p2.id);
  const beda = await api('POST', `/permintaan/${p2.id}/golongan`, { golongan: 'B', rhesus: '+' });
  assert.equal(beda.status, 409);
  assert.match(beda.json.error.message, /berbeda/);
  okData(await api('POST', `/permintaan/${p2.id}/batal`, { alasan: 'Uji pembatalan' }));

  // --- Pemusnahan kantong B+ dengan berita acara ---
  okData(await api('POST', `/kantong/${kB}/keluarkan`, { aksi: 'MUSNAHKAN', alasan: 'Kantong bocor', no_berita_acara: `BA-${RUN}` }));
  assert.equal((await queryOne('SELECT status FROM darah_kantong WHERE id = ?', [kB])).status, 'DIMUSNAHKAN');

  // --- Laporan ---
  const stok = okData(await api('GET', '/laporan/stok'));
  assert.ok(stok.some((x) => x.komponen_kode === 'PRC'));
  const pakai = okData(await api('GET', `/laporan/pemakaian?dari=${tgl(-1)}&sampai=${tgl(1)}`));
  const rowPrc = pakai.komponen.find((x) => x.kode === 'PRC');
  assert.ok(rowPrc.crossmatch >= 3 && rowPrc.diserahkan >= 1 && rowPrc.reaksi >= 1);
  assert.ok(pakai.rinci.some((x) => x.no_permintaan === p.no_permintaan));
});
