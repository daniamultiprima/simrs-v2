/**
 * Uji audit LAPORAN operasional & PELAPORAN RL (SIRS 6.3).
 *   - Fungsi murni: hari perawatan per segmen bed (sensus harian).
 *   - Integrasi DB: data rawat inap terkendali pada Februari 2019 → RL 3.2 (keseimbangan
 *     sensus & HP), RL 3.1/indikator-ri (HP sama, NDR menghormati keadaan pulang),
 *     laporan kematian, pemakaian obat (ref RESEP_ITEM neto retur), penunjang (CITO per order),
 *     pasien pulang RI (LOS tanpa waktu_mulai).
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/audit-laporan-rl.test.js
 * Bagian DB dilewati bila DB tidak terjangkau / memakai port 3306 (DB kerja).
 * Data uji berawalan "TLRL" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
const { hariPerawatanSegmen, hariEfektif, buildRL } = await import('../src/modules/pelaporan/rl.service.js');
const { REPORTS } = await import('../src/modules/laporan/laporan.service.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

// ---------------------------------------------------------------------------
// Fungsi murni — hari perawatan
// ---------------------------------------------------------------------------
const P = { dari: '2026-02-01', sampai: '2026-02-28' };
const hp = (segs, hariIni = '2026-11-05') => {
  const m = hariPerawatanSegmen(segs, P, hariIni);
  return segs.map((s) => m.get(s.id));
};

test('HP: hari keluar tidak dihitung; pasien lama keluar di hari pertama periode = 0', () => {
  assert.deepEqual(hp([{ id: 1, kunjungan_id: 1, masuk_at: '2026-01-30 10:00:00', keluar_at: '2026-02-01 09:00:00' }]), [0]);
  assert.deepEqual(hp([{ id: 1, kunjungan_id: 1, masuk_at: '2026-02-03 10:00:00', keluar_at: '2026-02-06 09:00:00' }]), [3]);
});

test('HP: masuk & keluar hari yang sama = 1 per KUNJUNGAN (pindah kamar di hari masuk tidak ganda)', () => {
  assert.deepEqual(hp([{ id: 1, kunjungan_id: 1, masuk_at: '2026-02-10 09:00:00', keluar_at: '2026-02-10 15:00:00' }]), [1]);
  // masuk & pindah di hari yang sama, lalu dirawat 3 malam di ruang tujuan
  assert.deepEqual(hp([
    { id: 1, kunjungan_id: 1, masuk_at: '2026-02-05 08:00:00', keluar_at: '2026-02-05 14:00:00' },
    { id: 2, kunjungan_id: 1, masuk_at: '2026-02-05 14:00:00', keluar_at: '2026-02-08 10:00:00' },
  ]), [0, 3]);
  // masuk, pindah, pulang — semuanya hari yang sama → total 1, dicatat di segmen terakhir
  assert.deepEqual(hp([
    { id: 1, kunjungan_id: 1, masuk_at: '2026-02-05 08:00:00', keluar_at: '2026-02-05 10:00:00' },
    { id: 2, kunjungan_id: 1, masuk_at: '2026-02-05 10:00:00', keluar_at: '2026-02-05 16:00:00' },
  ]), [0, 1]);
});

test('HP: pasien yang masih dirawat dihitung s.d. hari ini, tidak sampai akhir periode yang belum terjadi', () => {
  const seg = [{ id: 1, kunjungan_id: 1, masuk_at: '2026-02-26 08:00:00', keluar_at: null }];
  assert.deepEqual(hp(seg, '2026-11-05'), [3]); // periode lampau: 26, 27, 28
  assert.deepEqual(hp(seg, '2026-02-27'), [2]); // periode berjalan: 26, 27 (hari ini)
  assert.deepEqual(hp([{ id: 1, kunjungan_id: 1, masuk_at: '2026-02-27 08:00:00', keluar_at: null }], '2026-02-26'), [0]);
});

test('hariEfektif: t untuk BOR/TOI = hari periode yang sudah berjalan', () => {
  const feb = { dari: '2026-02-01', sampai: '2026-02-28', hari: 28 };
  assert.equal(hariEfektif(feb, '2026-11-05'), 28);
  assert.equal(hariEfektif(feb, '2026-02-28'), 28);
  assert.equal(hariEfektif(feb, '2026-02-10'), 10);
  assert.equal(hariEfektif(feb, '2026-01-31'), 0);
});

// ---------------------------------------------------------------------------
// Integrasi DB
// ---------------------------------------------------------------------------
const T = `TLRL${Date.now().toString().slice(-7)}`;
const ids = { pasien: [], kunjungan: [], bed: [], mutasi: [], order: [] };

after(async () => {
  if (dbOk) {
    try {
      if (ids.order.length) {
        await query('DELETE FROM order_penunjang_item WHERE order_id IN (?)', [ids.order]);
        await query('DELETE FROM order_penunjang WHERE id IN (?)', [ids.order]);
      }
      if (ids.mutasi.length) await query('DELETE FROM stok_mutasi WHERE id IN (?)', [ids.mutasi]);
      if (ids.bed.length) await query('DELETE FROM kunjungan_bed WHERE id IN (?)', [ids.bed]);
      if (ids.kunjungan.length) await query('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
      if (ids.pasien.length) await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
    } finally {
      await pool.end();
    }
  } else {
    await pool.end().catch(() => {});
  }
});

async function pasien(jk = 'L') {
  const r = await query('INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, ?, ?)', [`${T}${ids.pasien.length}`.slice(0, 20), `${T} Pasien`, jk, '1980-01-01']);
  ids.pasien.push(r.insertId);
  return r.insertId;
}
async function kunjungan(k) {
  const r = await query(
    `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar, waktu_mulai, waktu_selesai, cara_pulang, keadaan_pulang)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [`${T}-${ids.kunjungan.length}`, k.pasien, k.jenis ?? 'RI', k.unit, k.penjamin, k.status ?? 'SELESAI', k.daftar, k.mulai ?? null, k.selesai ?? null, k.cara ?? null, k.keadaan ?? null],
  );
  ids.kunjungan.push(r.insertId);
  return r.insertId;
}
async function bed(kid, tt, masuk, keluar) {
  const r = await query('INSERT INTO kunjungan_bed (kunjungan_id, tempat_tidur_id, kelas_id, tarif_harian, masuk_at, keluar_at) VALUES (?, ?, ?, 100000, ?, ?)', [kid, tt.id, tt.kelas_id, masuk, keluar]);
  ids.bed.push(r.insertId);
}

test('RL 3.2 / RL 3.1 / indikator RI / kematian konsisten pada data rawat inap terkendali', opts, async () => {
  const tts = await query(
    `SELECT tt.id, km.unit_id, km.kelas_id FROM tempat_tidur tt JOIN kamar km ON km.id = tt.kamar_id JOIN unit u ON u.id = km.unit_id
      WHERE u.jenis = 'RAWAT_INAP' AND tt.aktif = 1 AND km.aktif = 1 AND u.deleted_at IS NULL ORDER BY km.unit_id, tt.id`,
  );
  const unitIds = [...new Set(tts.map((t) => t.unit_id))];
  assert.ok(unitIds.length >= 2, 'butuh ≥ 2 ruang rawat inap ber-TT (jalankan seed)');
  const ttA = tts.find((t) => t.unit_id === unitIds[0]);
  const ttB = tts.find((t) => t.unit_id === unitIds[1]);
  const penjamin = (await queryOne('SELECT id FROM penjamin ORDER BY id LIMIT 1')).id;
  const ada = await queryOne("SELECT COUNT(*) AS n FROM kunjungan_bed WHERE masuk_at < '2019-03-08' AND (keluar_at IS NULL OR keluar_at >= '2019-01-25')");
  assert.equal(Number(ada.n), 0, 'periode Februari 2019 harus kosong di DB uji');

  // A: pasien lama, pulang di hari pertama periode → HP Feb 0, pasien awal 1, keluar hidup 1
  const a = await kunjungan({ pasien: await pasien(), unit: ttA.unit_id, penjamin, daftar: '2019-01-30 10:00:00', mulai: '2019-01-30 10:00:00', selesai: '2019-02-01 09:00:00', cara: 'ATAS_PERSETUJUAN', keadaan: 'SEMBUH' });
  await bed(a, ttA, '2019-01-30 10:00:00', '2019-02-01 09:00:00');
  // B: masuk ruang A lalu pindah ke ruang B di hari yang sama, meninggal (keadaan "< 48 jam" walau selisih jam > 48)
  const b = await kunjungan({ pasien: await pasien('P'), unit: ttA.unit_id, penjamin, daftar: '2019-02-05 08:00:00', mulai: '2019-02-05 08:00:00', selesai: '2019-02-08 10:00:00', cara: 'MENINGGAL', keadaan: 'MENINGGAL_KURANG_48' });
  await bed(b, ttA, '2019-02-05 08:00:00', '2019-02-05 14:00:00');
  await bed(b, ttB, '2019-02-05 14:00:00', '2019-02-08 10:00:00');
  // C: masuk & keluar hari yang sama, waktu_mulai tidak tercatat → HP 1, LOS 1
  const c = await kunjungan({ pasien: await pasien(), unit: ttA.unit_id, penjamin, daftar: '2019-02-10 09:00:00', selesai: '2019-02-10 15:00:00', cara: 'ATAS_PERSETUJUAN', keadaan: 'MEMBAIK' });
  await bed(c, ttA, '2019-02-10 09:00:00', '2019-02-10 15:00:00');
  // D: masih dirawat melewati akhir periode → HP 3 (26–28), pasien akhir 1
  const d = await kunjungan({ pasien: await pasien(), unit: ttA.unit_id, penjamin, daftar: '2019-02-26 08:00:00', mulai: '2019-02-26 08:00:00', selesai: '2019-03-03 08:00:00', cara: 'ATAS_PERSETUJUAN', keadaan: 'SEMBUH' });
  await bed(d, ttA, '2019-02-26 08:00:00', '2019-03-03 08:00:00');
  // E: kunjungan BATAL — segmen bed tidak boleh dihitung
  const e = await kunjungan({ pasien: await pasien(), unit: ttA.unit_id, penjamin, status: 'BATAL', daftar: '2019-02-12 08:00:00' });
  await bed(e, ttA, '2019-02-12 08:00:00', '2019-02-14 08:00:00');

  const rl32 = await buildRL('RL3.2', { tahun: 2019, bulan: 2 });
  const tot = rl32.tables[0].rows.find((r) => r.ruang === 'TOTAL');
  const mati = tot.mati_l_kurang48 + tot.mati_l_lebih48 + tot.mati_p_kurang48 + tot.mati_p_lebih48;
  assert.equal(tot.hari_perawatan, 7, 'HP = 0 (A) + 3 (B) + 1 (C) + 3 (D)');
  assert.deepEqual([tot.pasien_awal, tot.masuk, tot.pindahan, tot.dipindahkan, tot.keluar_hidup, mati, tot.pasien_akhir], [1, 3, 1, 1, 2, 1, 1]);
  assert.equal(tot.pasien_awal + tot.masuk + tot.pindahan - tot.keluar_hidup - mati - tot.dipindahkan, tot.pasien_akhir, 'sensus seimbang');
  assert.equal(tot.mati_p_kurang48, 1, 'keadaan pulang "< 48 jam" dihormati');
  const kelasSum = ['hp_vvip', 'hp_vip', 'hp_1', 'hp_2', 'hp_3', 'hp_khusus'].reduce((s, k) => s + tot[k], 0);
  assert.equal(kelasSum, tot.hari_perawatan, 'rincian HP per kelas = total HP');

  const ind = await REPORTS['indikator-ri']({ dari: '2019-02-01', sampai: '2019-02-28' });
  assert.equal(ind.summary.hari_perawatan, 7, 'laporan indikator & RL memakai HP yang sama');
  assert.equal(ind.summary.pasien_keluar, 3);
  assert.equal(ind.summary.mati, 1);
  assert.equal(ind.summary.mati_48_jam, 0, 'NDR: keadaan "< 48 jam" eksplisit tidak dihitung ≥ 48 jam');

  const rl31 = await buildRL('RL3.1', { tahun: 2019, bulan: 2 });
  const rs = rl31.tables[0].rows.at(-1);
  assert.equal(rs.ndr, 0);
  assert.equal(rs.gdr, Math.round((1 / 3) * 1000 * 100) / 100);

  const kem = await REPORTS.kematian({ dari: '2019-02-01', sampai: '2019-02-28' });
  assert.equal(kem.summary.total, 1);
  assert.equal(kem.summary.kurang_48_jam, 1);

  const pulang = await REPORTS['pasien-pulang-ri']({ dari: '2019-02-01', sampai: '2019-02-28' });
  const rowC = pulang.rows.find((r) => r.no_registrasi === `${T}-2`);
  assert.equal(rowC.los, 1, 'LOS tidak NULL walau waktu_mulai kosong');
  assert.equal(rowC.masuk, '2019-02-10');

  const kamar = await REPORTS['kamar-detail']({ dari: '2019-02-01', sampai: '2019-02-28' });
  // A, B (2 kamar), C, D = 5; E (BATAL) tidak ikut.
  assert.equal(kamar.rows.reduce((s, r) => s + r.pasien, 0), 5, 'kunjungan BATAL tidak dihitung di laporan kamar');
});

test('Pemakaian obat: mutasi resep (RESEP_ITEM) dihitung neto retur; penunjang: CITO/selesai per order', opts, async () => {
  const brg = await queryOne("SELECT b.id, b.kode FROM barang b WHERE b.deleted_at IS NULL ORDER BY b.id LIMIT 1");
  const depo = await queryOne("SELECT id FROM unit WHERE jenis = 'FARMASI' ORDER BY id LIMIT 1");
  assert.ok(brg && depo, 'butuh master barang & depo (jalankan seed)');
  for (const [jenis, qty, ref] of [['KELUAR', -5, 'RESEP_ITEM'], ['RETUR', 2, 'RESEP_ITEM'], ['KELUAR', -4, 'BMHP'], ['TRANSFER_KELUAR', -9, 'PERMINTAAN_UNIT']]) {
    const r = await query(
      "INSERT INTO stok_mutasi (barang_id, unit_id, no_batch, jenis, qty, saldo_akhir, ref_tipe, ref_id, created_at) VALUES (?, ?, ?, ?, ?, 0, ?, 1, '2019-02-15 10:00:00')",
      [brg.id, depo.id, T, jenis, qty, ref],
    );
    ids.mutasi.push(r.insertId);
  }
  const obat = await REPORTS.obat({ dari: '2019-02-01', sampai: '2019-02-28', unit_id: depo.id });
  const row = obat.rows.find((r) => r.kode === brg.kode);
  assert.ok(row, 'mutasi resep (ref_tipe RESEP_ITEM) harus muncul');
  assert.equal(row.qty, 7, '5 resep − 2 retur + 4 BMHP; transfer antar-depo tidak dihitung');

  const kid = ids.kunjungan[2] ?? (await queryOne('SELECT id FROM kunjungan ORDER BY id LIMIT 1'))?.id;
  const lab = await queryOne("SELECT id FROM unit WHERE jenis = 'LAB' ORDER BY id LIMIT 1");
  const lay = await query('SELECT id FROM layanan ORDER BY id LIMIT 3');
  if (!kid || !lab || lay.length < 3) return;
  const o = await query(
    "INSERT INTO order_penunjang (no_order, kunjungan_id, jenis, unit_tujuan_id, prioritas, status, waktu_order) VALUES (?, ?, 'LAB', ?, 'CITO', 'SELESAI', '2019-02-10 10:00:00')",
    [`${T}-O1`, kid, lab.id],
  );
  ids.order.push(o.insertId);
  for (const l of lay) await query('INSERT INTO order_penunjang_item (order_id, layanan_id, tarif) VALUES (?, ?, 10000)', [o.insertId, l.id]);
  const pj = await REPORTS.penunjang({ dari: '2019-02-01', sampai: '2019-02-28', group: 'tanggal' });
  const r = pj.rows.find((x) => String(x.grup).startsWith('2019-02-10'));
  assert.equal(r.jumlah_order, 1);
  assert.equal(r.jumlah_pemeriksaan, 3);
  assert.equal(r.cito, 1, 'CITO dihitung per order, bukan per item');
  assert.equal(r.selesai, 1);
  assert.equal(r.nilai, 30000);
});
