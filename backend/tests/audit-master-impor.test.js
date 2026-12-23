/**
 * Uji regresi audit domain Master / Impor / Ekspor / Dokumen:
 *
 *  1. Fungsi murni: pembaca XLSX (baris kosong self-closing, sel t="d"), aturan wajib NIK
 *     pada pemeriksaan impor pasien.
 *  2. E2E di dalam proses (createApp().listen(0) + cookie JWT admin) terhadap DATABASE UJI:
 *     - tarif "semua kelas" (kelas_id NULL) ganda ditolak; /master/tarif/options tidak 500
 *     - bed terisi tidak bisa dikosongkan/dihapus lewat master; kamar terisi tidak bisa dihapus
 *     - impor obat mode tambah_ubah: sel kosong tidak menimpa data lama (golongan, margin)
 *     - formularium hanya OBAT/ALKES/BMHP
 *     - ekspor yang diputus klien di tengah jalan tidak mengunci slot ekspor pengguna (429)
 *
 *   DB_PORT=3307 DB_NAME=audit_penunjang node --test tests/audit-master-impor.test.js
 *
 * Bagian E2E dilewati bila DB tidak terjangkau atau DB_PORT=3306 (database kerja).
 * Data uji berawalan "UJIAM" dan dibersihkan di akhir.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import zlib from 'node:zlib';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { readXlsx } = await import('../src/core/spreadsheet.js');
const { JENIS_IMPOR } = await import('../src/modules/impor/impor.jenis.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

// =============================================================================
// FUNGSI MURNI
// =============================================================================
/** Arsip ZIP "stored" (tanpa kompresi) minimal untuk menyusun .xlsx buatan tangan. */
function zipStored(files) {
  const lokal = [];
  const pusat = [];
  let offset = 0;
  for (const [nama, isi] of Object.entries(files)) {
    const n = Buffer.from(nama);
    const d = Buffer.from(isi);
    const crc = zlib.crc32(d);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(d.length, 18);
    h.writeUInt32LE(d.length, 22);
    h.writeUInt16LE(n.length, 26);
    lokal.push(h, n, d);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(d.length, 20);
    c.writeUInt32LE(d.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    pusat.push(c, n);
    offset += 30 + n.length + d.length;
  }
  const cd = Buffer.concat(pusat);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0);
  e.writeUInt16LE(Object.keys(files).length, 8);
  e.writeUInt16LE(Object.keys(files).length, 10);
  e.writeUInt32LE(cd.length, 12);
  e.writeUInt32LE(offset, 16);
  return Buffer.concat([...lokal, cd, e]);
}

test('readXlsx: baris kosong self-closing tidak menggeser nomor baris berikutnya; sel t="d" terbaca', () => {
  const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>kode</t></is></c><c r="B1" t="inlineStr"><is><t>tgl</t></is></c></row>
    <row r="2" spans="1:2"/>
    <row r="3"><c r="A3" t="inlineStr"><is><t>X1</t></is></c><c r="B3" t="d"><v>2026-11-04T00:00:00Z</v></c></row>
    <row r="4"><c r="A4" t="inlineStr"><is><t>X2</t></is></c><c r="B4" t="d"><v>2026-11-04T08:30:00</v></c></row>
  </sheetData></worksheet>`;
  const rows = readXlsx(zipStored({ 'xl/worksheets/sheet1.xml': sheet }));
  assert.deepEqual(rows[0], ['kode', 'tgl']);
  assert.deepEqual(rows[1], [], 'baris 2 kosong');
  assert.deepEqual(rows[2], ['X1', '2026-11-04'], 'data baris 3 tetap di indeks 2');
  assert.deepEqual(rows[3], ['X2', '2026-11-04 08:30:00']);
});

test('readXlsx menandai sel teks: "1.500" di sel teks = 1500 (format Indonesia), angka 1.5 tetap 1.5', async () => {
  const { normalisasiSel } = await import('../src/modules/impor/impor.normalisasi.js');
  const sheet = `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>1.500</t></is></c><c r="B1"><v>1.5</v></c></row></sheetData></worksheet>`;
  const rows = readXlsx(zipStored({ 'xl/worksheets/sheet1.xml': sheet }));
  assert.equal(rows.selTeks.has('0:0'), true);
  assert.equal(rows.selTeks.has('0:1'), false);
  assert.deepEqual(normalisasiSel(rows[0][0], 'angka', 'xlsx-teks'), { v: '1500' });
  assert.deepEqual(normalisasiSel(rows[0][1], 'angka', 'xlsx'), { v: '1.5' });
});

test('Impor pasien: aturan wajib NIK (pengaturan RS) sudah ketahuan saat Periksa', () => {
  const j = JENIS_IMPOR.pasien;
  const ctx = { sistem: { wajib_nik: true }, mode: 'tambah', user: { izin: ['*'] } };
  const dewasa = { nama: 'Budi Uji', jenis_kelamin: 'L', tanggal_lahir: '1990-01-01' };
  assert.match(j.validasi(dewasa, ctx).errors.nik ?? '', /NIK wajib/);
  // Bayi < 1 tahun & WNA dikecualikan; tanpa pengaturan wajib_nik → lolos.
  const bayiLahir = new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  assert.equal(j.validasi({ ...dewasa, tanggal_lahir: bayiLahir }, ctx).errors.nik, undefined);
  assert.equal(j.validasi({ ...dewasa, kewarganegaraan: 'Malaysia' }, ctx).errors.nik, undefined);
  assert.equal(j.validasi(dewasa, { ...ctx, sistem: {} }).errors.nik, undefined);
  // Mode tambah & perbarui butuh izin pasien.ubah.
  assert.equal(j.validasiBerkas([], { mode: 'tambah_ubah', user: { izin: ['impor.proses', 'pasien.tambah'] } }).length, 1);
  assert.equal(j.validasiBerkas([], { mode: 'tambah_ubah', user: { izin: ['pasien.ubah'] } }).length, 0);
});

// =============================================================================
// E2E
// =============================================================================
const RUN = `UJIAM${Date.now().toString(36).slice(-4).toUpperCase()}`;
const ids = {};
let server;
let base;
let cookie;
let ready = null;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const siap = () => (ready ??= setup());

async function api(method, path, body) {
  const r = await fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function unggah(path, csv, fields) {
  const fd = new FormData();
  fd.append('berkas', new Blob([csv]), 'uji.csv');
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const r = await fetch(`${base}${path}`, { method: 'POST', headers: { Cookie: cookie, 'X-Requested-With': 'simrs' }, body: fd });
  return { status: r.status, json: await r.json() };
}

test('Master tarif: tarif "semua kelas" ganda ditolak (UNIQUE tidak berlaku untuk NULL); options tidak 500', opts, async () => {
  await siap();
  const lay = await api('POST', '/master/layanan', { kode: `${RUN}L`, nama: 'Layanan uji audit', kategori: 'TINDAKAN' });
  assert.equal(lay.status, 201, JSON.stringify(lay.json));
  ids.layanan = lay.json.data.id;
  const t1 = await api('POST', '/master/tarif', { layanan_id: ids.layanan, kelas_id: null, jasa_sarana: 10000, berlaku_mulai: '2026-01-01' });
  assert.equal(t1.status, 201, JSON.stringify(t1.json));
  const t2 = await api('POST', '/master/tarif', { layanan_id: ids.layanan, kelas_id: null, jasa_sarana: 20000, berlaku_mulai: '2026-01-01' });
  assert.equal(t2.status, 409);
  assert.equal(t2.json.error.code, 'DUPLICATE');
  // Ubah tarif ke tanggal yang sama dengan dirinya sendiri tetap boleh.
  const p = await api('PATCH', `/master/tarif/${t1.json.data.id}`, { jasa_sarana: 12000 });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(Number(p.json.data.total), 12000);
  const o = await api('GET', `/master/tarif/options?layanan_id=${ids.layanan}`);
  assert.equal(o.status, 200, JSON.stringify(o.json));
  assert.match(o.json.data[0].label, /Semua kelas/);
});

test('Master tempat tidur: bed terisi tidak bisa dikosongkan/dipindah/dihapus; status TERISI tidak bisa diset manual', opts, async () => {
  await siap();
  const unit = await queryOne("SELECT id FROM unit WHERE jenis = 'RAWAT_INAP' AND deleted_at IS NULL LIMIT 1");
  const kelas = await queryOne('SELECT id FROM kelas LIMIT 1');
  const km = await api('POST', '/master/kamar', { unit_id: unit.id, kelas_id: kelas.id, kode: `${RUN}K`, nama: 'Kamar uji audit', tarif_harian: 100000 });
  assert.equal(km.status, 201, JSON.stringify(km.json));
  ids.kamar = km.json.data.id;
  const salah = await api('POST', '/master/tempat-tidur', { kamar_id: ids.kamar, kode: 'A', status: 'TERISI' });
  assert.equal(salah.status, 422);
  const bed = await api('POST', '/master/tempat-tidur', { kamar_id: ids.kamar, kode: 'A' });
  assert.equal(bed.status, 201, JSON.stringify(bed.json));
  ids.bed = bed.json.data.id;
  // Simulasikan pasien masuk (yang biasanya dilakukan modul rawat inap).
  await query("UPDATE tempat_tidur SET status = 'TERISI' WHERE id = ?", [ids.bed]);

  assert.equal((await api('PATCH', `/master/tempat-tidur/${ids.bed}`, { status: 'KOSONG' })).status, 409);
  assert.equal((await api('PATCH', `/master/tempat-tidur/${ids.bed}`, { aktif: false })).status, 409);
  // Form ubah mengirim ulang status yang sama + kode baru → boleh.
  const ok = await api('PATCH', `/master/tempat-tidur/${ids.bed}`, { kamar_id: ids.kamar, kode: 'A1', status: 'TERISI', aktif: true });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal((await api('DELETE', `/master/tempat-tidur/${ids.bed}`)).status, 409);
  assert.equal((await api('DELETE', `/master/kamar/${ids.kamar}`)).status, 409);

  await query("UPDATE tempat_tidur SET status = 'KOSONG' WHERE id = ?", [ids.bed]);
  assert.equal((await api('DELETE', `/master/tempat-tidur/${ids.bed}`)).status, 200);
  ids.bed = null;
});

test('Impor obat tambah_ubah: sel kosong tidak menimpa golongan/margin; harga jual dihitung dengan margin lama', opts, async () => {
  await siap();
  const kode = `${RUN}O`;
  const header = 'kode;nama;satuan;golongan;harga_beli;margin_persen;depo_kode;stok_awal;no_batch';
  const depo = await queryOne("SELECT kode FROM unit WHERE jenis = 'FARMASI' AND deleted_at IS NULL LIMIT 1");
  const r1 = await unggah('/impor/obat/proses', `${header}\r\n${kode};Obat uji audit;TAB;KERAS;1000;20;;;\r\n`, { mode: 'tambah' });
  assert.equal(r1.json.data.status, 'SELESAI', JSON.stringify(r1.json));
  // Pemutakhiran harga: hanya harga beli diisi; golongan & margin kosong.
  const r2 = await unggah('/impor/obat/proses', `${header}\r\n${kode};Obat uji audit;TAB;;2000;;${depo.kode};5;B1\r\n`, { mode: 'tambah_ubah' });
  assert.equal(r2.json.data.status, 'SELESAI', JSON.stringify(r2.json));
  const b = await queryOne('SELECT id, golongan, harga_beli, margin_persen, harga_jual FROM barang WHERE kode = ?', [kode]);
  ids.barang = b.id;
  assert.equal(b.golongan, 'KERAS', 'golongan tidak boleh tertimpa default LAINNYA');
  assert.equal(Number(b.margin_persen), 20);
  assert.equal(Number(b.harga_beli), 2000);
  assert.equal(Number(b.harga_jual), 2400);
  // Harga jual diisi 0 → dihitung ulang; tanpa harga beli → harga beli lama dipakai untuk stok awal.
  const r3 = await unggah('/impor/obat/proses', `${header}\r\n${kode};Obat uji audit;TAB;;;;${depo.kode};3;B2\r\n`, { mode: 'tambah_ubah' });
  assert.equal(r3.json.data.status, 'SELESAI', JSON.stringify(r3.json));
  const batch = await queryOne("SELECT harga_beli FROM stok WHERE barang_id = ? AND no_batch = 'B2'", [b.id]);
  assert.equal(Number(batch.harga_beli), 2000, 'stok awal memakai harga beli barang, bukan Rp 0');
});

test('Formularium: jenis selain OBAT/ALKES/BMHP jatuh ke OBAT (barang non-medis tidak ikut tercetak)', opts, async () => {
  await siap();
  const r = await api('GET', '/dokumen/formularium?jenis=NON_MEDIS');
  assert.equal(r.status, 200);
  assert.equal(r.json.data.jenis, 'OBAT');
});

test('Ekspor diputus klien di tengah jalan tidak mengunci slot ekspor pengguna', opts, async () => {
  await siap();
  const { DATASETS } = await import('../src/modules/ekspor/ekspor.datasets.js');
  const { z } = await import('zod');
  // Dataset sementara yang besar (± puluhan MB) agar backpressure pasti terjadi.
  DATASETS['uji-besar'] = {
    nama: 'Uji besar',
    modul: 'uji-besar',
    izin: ['audit.lihat'],
    filter: z.object({}),
    kolom: null,
    build: () => ({ sql: "SELECT a.kode, REPEAT('x', 2000) AS isi FROM wilayah a CROSS JOIN (SELECT 1 UNION ALL SELECT 2 UNION ALL SELECT 3) b", params: [] }),
  };
  try {
    const { port } = server.address();
    for (let i = 0; i < 3; i++) {
      // Klien membaca header lalu berhenti membaca & memutus koneksi.
      await new Promise((resolve) => {
        const s = net.connect(port, '127.0.0.1', () => {
          s.write(`GET /api/v1/ekspor/uji-besar?format=${i % 2 ? 'csv' : 'xlsx'} HTTP/1.1\r\nHost: x\r\nCookie: ${cookie}\r\nX-Requested-With: simrs\r\n\r\n`);
        });
        s.once('data', () => {
          s.pause();
          setTimeout(() => {
            s.destroy();
            resolve();
          }, 300);
        });
        s.on('error', resolve);
      });
    }
    await new Promise((r) => setTimeout(r, 500));
    const { berjalan } = await import('../src/modules/ekspor/module.js');
    const admin = await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
    assert.equal(berjalan.get(admin.id) ?? 0, 0, 'tidak boleh ada ekspor "menggantung" setelah klien memutus');
    const r = await fetch(`${base}/ekspor/master-kelas?format=csv`, { headers: { Cookie: cookie, 'X-Requested-With': 'simrs' } });
    assert.equal(r.status, 200, 'slot ekspor harus sudah dilepas setelah klien memutus');
    await r.arrayBuffer();
  } finally {
    delete DATASETS['uji-besar'];
  }
});

after(async () => {
  if (dbOk) {
    try {
      if (ids.barang) {
        await query('DELETE FROM stok_mutasi WHERE barang_id = ?', [ids.barang]);
        await query('DELETE FROM stok WHERE barang_id = ?', [ids.barang]);
        await query('DELETE FROM barang WHERE id = ?', [ids.barang]);
      }
      if (ids.kamar) {
        await query('DELETE FROM tempat_tidur WHERE kamar_id = ?', [ids.kamar]);
        await query('DELETE FROM kamar WHERE id = ?', [ids.kamar]);
      }
      if (ids.layanan) {
        await query('DELETE FROM tarif_layanan WHERE layanan_id = ?', [ids.layanan]);
        await query('DELETE FROM layanan WHERE id = ?', [ids.layanan]);
      }
    } catch (e) {
      console.error('Pembersihan data uji gagal:', e.message);
    }
  }
  server?.close();
  server?.closeAllConnections?.();
  await pool.end();
});
