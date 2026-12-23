/**
 * Uji regresi QA2 (ruang kerja RME):
 *  1. CDSS alergi: baris alergi terstruktur TANPA kode/kelas (teks bebas "Penisilin (sesak)") tetap memblokir
 *     obat segolongan (amoksisilin) — dulu lolos tanpa peringatan karena jalur teks dilewati.
 *  2. sinkronTeks: keterangan reaksi dalam kurung tidak menghalangi pencocokan referensi alergen
 *     ("Penisilin (sesak)" → ATC J01C, kelas PENISILIN).
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/qa2-klinis-rme.test.js
 *
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306 (database kerja). Data uji dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase, transaction } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { cekResep } = await import('../src/modules/cdss/cdss.service.js');
const { sinkronTeks } = await import('../src/modules/alergi/alergi.service.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM pasien_alergi LIMIT 1');
    await queryOne("SELECT 1 FROM alergen_ref WHERE kode = 'J01C'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan tabel alergi terstruktur tidak tersedia' };
const RUN = `UJIQA2${Date.now().toString(36).toUpperCase()}`;
const ids = { pasien: [], barang: [] };

after(async () => {
  if (dbOk) {
    if (ids.pasien.length) {
      await query('DELETE FROM pasien_alergi WHERE pasien_id IN (?)', [ids.pasien]);
      await query('DELETE FROM pasien_alergi_kajian WHERE pasien_id IN (?)', [ids.pasien]).catch(() => {});
      await query('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
    }
    if (ids.barang.length) await query('DELETE FROM barang WHERE id IN (?)', [ids.barang]);
  }
  await pool.end();
});

async function pasienUji(nama) {
  const r = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1980-01-01')", [`Q2${Date.now().toString().slice(-7)}${ids.pasien.length}`, `${RUN} ${nama}`]);
  ids.pasien.push(r.insertId);
  return r.insertId;
}
async function barangUji(nama, generik, kelasTerapi, kelasAlergi = null) {
  const r = await query("INSERT INTO barang (kode, nama, nama_generik, jenis, kelas_terapi, kelas_alergi, satuan) VALUES (?, ?, ?, 'OBAT', ?, ?, 'tablet')", [
    `${RUN}${ids.barang.length}`.slice(-30),
    `${nama} ${RUN}`,
    generik,
    kelasTerapi,
    kelasAlergi,
  ]);
  ids.barang.push(r.insertId);
  return r.insertId;
}

test('CDSS: alergi terstruktur tanpa kode ("Penisilin (sesak)") tetap memblokir amoksisilin', opts, async () => {
  const pid = await pasienUji('ALERGI TANPA KODE');
  // Baris lama/impor: tanpa alergen_id, kode, kelas_silang, barang_id.
  await query("INSERT INTO pasien_alergi (pasien_id, kategori, jenis, nama_zat, status_klinis, status_verifikasi, sumber) VALUES (?, 'OBAT', 'ALERGI', 'Penisilin (sesak)', 'AKTIF', 'BELUM_TERKONFIRMASI', 'PASIEN')", [pid]);
  const amox = await barangUji('Amoxicillin', 'Amoxicillin', 'Antibiotik penisilin', 'PENISILIN');
  const pct = await barangUji('Paracetamol', 'Paracetamol', 'Analgesik');
  const h = await cekResep({ items: [{ barang_id: amox, qty: 10, signa: '3x1' }, { barang_id: pct, qty: 10, signa: '3x1' }], pasien: { id: pid, alergi: 'Penisilin (sesak)' } });
  const alergi = h.peringatan.filter((p) => p.jenis === 'ALERGI');
  assert.equal(h.blokir, true, 'resep amoksisilin harus diblokir');
  assert.equal(alergi.length, 1, 'tepat satu peringatan alergi (paracetamol tidak ikut)');
  assert.equal(alergi[0].level, 'KONTRAINDIKASI');
  assert.match(alergi[0].barang[0], /Amoxicillin/);
});

test('sinkronTeks: keterangan reaksi dalam kurung tetap dicocokkan ke referensi alergen', opts, async () => {
  const pid = await pasienUji('TEKS ALERGI');
  await transaction((conn) => sinkronTeks(conn, pid, 'Penisilin (sesak), Kotrimoksazol (ruam kulit)', { sumber: 'PASIEN' }));
  const rows = await query('SELECT nama_zat, kode, kelas_silang FROM pasien_alergi WHERE pasien_id = ? ORDER BY id', [pid]);
  assert.deepEqual(
    rows.map((r) => [r.nama_zat, r.kode, r.kelas_silang]),
    [
      ['Penisilin (sesak)', 'J01C', 'PENISILIN'],
      ['Kotrimoksazol (ruam kulit)', 'J01E', 'SULFONAMIDA'],
    ],
  );
});
