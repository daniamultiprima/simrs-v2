/**
 * Laba rugi per unit (akuntansi/laporan.service.js → labaRugiPerUnit, labaRugi(unitId)).
 *   - total matriks = laba bersih entitas; laba tiap unit = laba rugi difilter unit itu;
 *   - alokasi overhead: jumlah alokasi = beban tanpa unit, laba setelah alokasi tetap berjumlah sama;
 *   - jurnal uji ber-unit masuk ke unit yang benar.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/laba-rugi-unit.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
let dbOk = true;
try { await pingDatabase(); } catch { dbOk = false; }
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };
const { env } = await import('../src/config/env.js');
const L = await import('../src/modules/akuntansi/laporan.service.js');
const { createJurnal } = await import('../src/modules/akuntansi/jurnal.service.js');
const sen = (x) => Math.round(Number(x) * 100);

test('laba rugi per unit konsisten dengan laba rugi entitas & per unit', opts, async () => {
  assert.notEqual(env.DB_PORT, 3306);
  const T = Date.now().toString().slice(-6);
  const thn = 2090 + (Number(T) % 9);
  const dari = `${thn}-06-01`;
  const sampai = `${thn}-06-30`;
  const units = (await query('SELECT id FROM unit ORDER BY id LIMIT 2')).map((u) => u.id);
  assert.equal(units.length, 2, 'butuh 2 unit di DB uji');
  const akun = async (k) => (await queryOne('SELECT id FROM akun WHERE kode = ?', [k])).id;
  const [kas, pend, hpp, bebanUmum] = [await akun('1-1101'), await akun('4-1101'), await akun('5-1101'), (await queryOne("SELECT id FROM akun WHERE tipe = 'BEBAN' AND kategori = 'BEBAN_USAHA' AND is_header = 0 AND aktif = 1 AND kode NOT LIKE '5-9%' LIMIT 1")).id];
  // Jurnal uji dihapus lagi di akhir: tahun 2090-an juga dipakai uji lain sebagai "tahun kosong" (qa-r2 tutup tahun).
  const dibuat = [];
  try {
    await transaction(async (conn) => {
      const j = async (lines, ket) => dibuat.push((await createJurnal(conn, { tanggal: `${thn}-06-15`, sumber: 'UJI_LRU', keterangan: `${ket} ${T}`, linesInRupiah: true, lines })).id);
      await j([{ akunId: kas, debit: 1000, kredit: 0 }, { akunId: pend, debit: 0, kredit: 1000, unitId: units[0] }], 'pendapatan A');
      await j([{ akunId: kas, debit: 3000, kredit: 0 }, { akunId: pend, debit: 0, kredit: 3000, unitId: units[1] }], 'pendapatan B');
      await j([{ akunId: hpp, debit: 400, kredit: 0, unitId: units[0] }, { akunId: kas, debit: 0, kredit: 400 }], 'hpp A');
      await j([{ akunId: bebanUmum, debit: 100.01, kredit: 0 }, { akunId: kas, debit: 0, kredit: 100.01 }], 'overhead');
    });
    const m = await L.labaRugiPerUnit(dari, sampai, { alokasi: true });
    const lr = await L.labaRugi(dari, sampai);
    assert.equal(sen(m.total.laba), sen(lr.laba_bersih));
    assert.equal(sen(m.total.laba), sen(4000 - 400 - 100.01));
    const a = m.rows.find((r) => r.unit_id === units[0]);
    const b = m.rows.find((r) => r.unit_id === units[1]);
    const tanpa = m.rows.find((r) => r.unit_id === null);
    assert.equal(sen(a.laba), sen(600));
    assert.equal(sen(b.laba), sen(3000));
    assert.equal(sen(tanpa.beban_usaha), sen(100.01));
    assert.equal(sen((await L.labaRugi(dari, sampai, 'sifat', units[0])).laba_bersih), sen(600));
    // Alokasi 100,01 dibagi 1:3 → 25,00 / 75,01 (sisa sen ke pecahan terbesar), total tetap.
    assert.equal(sen(a.alokasi_overhead) + sen(b.alokasi_overhead), sen(100.01));
    assert.equal(sen(tanpa.alokasi_overhead), -sen(100.01));
    assert.equal(sen(a.alokasi_overhead), 2500);
    assert.equal(m.rows.reduce((s, r) => s + sen(r.laba_setelah_alokasi), 0), sen(m.total.laba));
    assert.equal(sen(tanpa.laba_setelah_alokasi), 0);
  } finally {
    if (dibuat.length) {
      await query('DELETE FROM jurnal_detail WHERE jurnal_id IN (?)', [dibuat]);
      await query('DELETE FROM jurnal WHERE id IN (?)', [dibuat]);
    }
  }
});

after(async () => { await pool.end(); });
