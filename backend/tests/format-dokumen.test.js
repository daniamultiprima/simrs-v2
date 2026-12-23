/**
 * FORMAT DOKUMEN & EKSPOR — registri, validasi, penggabungan bawaan/override, & API.
 *
 *   node --test tests/format-dokumen.test.js                         (bagian unit, tanpa DB)
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/format-dokumen.test.js   (+ API & ekspor)
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { REGISTRI_DOKUMEN, DOKUMEN, dokumenDariRute } = await import('../src/config/dokumen/index.js');
const { KERTAS } = await import('../src/config/dokumen/kertas.js');
const inti = await import('../src/modules/format-dokumen/format.inti.js');
const { readXlsx } = await import('../src/core/spreadsheet.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const feRoot = path.resolve(root, '../frontend/src');

// =============================================================================
// Registri
// =============================================================================
test('registri mencakup SETIAP halaman /cetak di frontend', { skip: !fs.existsSync(path.join(feRoot, 'app/cetak')) && 'frontend tidak ada' }, () => {
  const rute = [];
  const jalan = (d, rel) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) jalan(path.join(d, e.name), `${rel}/${e.name}`);
      else if (e.name === 'page.tsx') rute.push(rel);
    }
  };
  jalan(path.join(feRoot, 'app/cetak'), '/cetak');
  assert.ok(rute.length >= 50, `halaman cetak terlalu sedikit (${rute.length})`);
  for (const r of rute) {
    if (r === '/cetak/akuntansi/[laporan]') {
      for (const k of ['posisi-keuangan', 'laba-rugi', 'neraca-saldo', 'arus-kas', 'buku-besar']) assert.ok(dokumenDariRute(`/cetak/akuntansi/${k}`), `akuntansi ${k}`);
      continue;
    }
    const contoh = r.replace(/\[[^\]]+\]/g, '12');
    assert.ok(dokumenDariRute(contoh), `halaman ${r} belum terdaftar di config/dokumen`);
  }
});

test('registri: kode unik, kertas dikenal, rute cocok ke kodenya sendiri', () => {
  assert.equal(new Set(REGISTRI_DOKUMEN.map((d) => d.kode)).size, REGISTRI_DOKUMEN.length);
  for (const d of REGISTRI_DOKUMEN) {
    if (d.kertas) assert.ok(KERTAS[d.kertas], d.kode);
    for (const r of d.rute) assert.equal(dokumenDariRute(r.replace(/\[[^\]]+\]/g, 'x'))?.kode, d.kode, `${d.kode}: ${r}`);
  }
  assert.equal(dokumenDariRute('/cetak/akuntansi/neraca-saldo').kode, 'akuntansi-neraca-saldo');
  assert.equal(dokumenDariRute('/cetak/resume/99?x=1').kode, 'resume');
  assert.equal(dokumenDariRute('/cetak/tidak-ada/1'), null);
});

// =============================================================================
// Bawaan & penggabungan
// =============================================================================
const G = { ukuran_kertas: 'F4', font_dokumen: 'Times New Roman', tampilkan_logo: true, tampilkan_qr: false, teks_footer: 'Terakreditasi Paripurna', kota_ttd: 'Medan' };

test('bawaan mereproduksi tampilan lama (kertas global, margin, kop)', () => {
  const resume = inti.formatEfektif(DOKUMEN.get('resume'), G);
  assert.equal(resume.kertas, 'F4', 'dokumen tanpa kertas ikut pengaturan global');
  assert.deepEqual([resume.lebar_mm, resume.tinggi_mm, resume.jenis_kertas], [215, 330, 'lembar']);
  assert.deepEqual(resume.margin, { atas: 12, kanan: 14, bawah: 12, kiri: 14 });
  assert.equal(resume.font, 'Times New Roman');
  assert.equal(resume.tampilkan_kop, true);
  assert.equal(resume.tampilkan_qr, false);
  assert.equal(resume.teks_footer, 'Terakreditasi Paripurna');
  assert.deepEqual(resume.ttd.blok, [{ asal: 'Dokter Penanggung Jawab Pelayanan', label: '', tampil: true }]);
  assert.equal(resume.bagian.penunjang, true);

  const kw = inti.formatEfektif(DOKUMEN.get('kwitansi'), G);
  assert.equal(kw.kertas, 'A5');
  assert.equal(kw.tampilkan_kop, false);
  assert.deepEqual(kw.margin, { atas: 8, kanan: 8, bawah: 8, kiri: 8 });

  const etiket = inti.formatEfektif(DOKUMEN.get('etiket'), G);
  assert.equal(etiket.jenis_kertas, 'gulungan');
  assert.equal(etiket.margin.atas, 3);

  const kartu = inti.formatEfektif(DOKUMEN.get('kartu-pasien'), G);
  assert.deepEqual([kartu.lebar_mm, kartu.tinggi_mm, kartu.jenis_kertas, kartu.margin.atas, kartu.font], [86, 54, 'label', 0, '']);
  assert.equal(kartu.tampilkan_judul, false);
});

test('override menang atas bawaan; field lain tetap ikut pengaturan global', () => {
  const def = DOKUMEN.get('resume');
  const b = inti.bersihkanOverrideDokumen(def, {
    kertas: 'A4',
    orientasi: 'lanskap',
    margin: { atas: 20 },
    watermark: 'SALINAN',
    judul: 'RINGKASAN PULANG',
    bagian: { penunjang: false, tidak_dikenal: false },
    ttd: { blok: [{ asal: 'Dokter Penanggung Jawab Pelayanan', label: 'DPJP', tampil: true }, { asal: 'Peran Palsu', label: 'x' }], tambahan: [{ label: 'Mengetahui, Kepala Ruangan' }], tampil_nip: false },
    kunci_aneh: 1,
  });
  assert.ok(b.ok, JSON.stringify(b.issues));
  assert.equal(b.data.kunci_aneh, undefined, 'kunci tak dikenal dibuang');
  assert.deepEqual(b.data.bagian, { penunjang: false });
  assert.equal(b.data.ttd.blok.length, 1);
  const e = inti.formatEfektif(def, G, b.data);
  assert.deepEqual([e.lebar_mm, e.tinggi_mm], [297, 210], 'lanskap menukar ukuran');
  assert.deepEqual(e.margin, { atas: 20, kanan: 14, bawah: 12, kiri: 14 });
  assert.equal(e.font, 'Times New Roman', 'font tidak diubah → ikut global');
  assert.equal(e.ttd.blok[0].label, 'DPJP');
  assert.equal(e.ttd.tampil_nip, false);
  assert.equal(e.ttd.tampil_sip, true);
  assert.equal(e.ttd.tambahan[0].nama, '');
  assert.equal(e.bagian.penunjang, false);
  assert.equal(e.bagian.obat_pulang, true);
  assert.equal(e.desain.kertas, 'F4', 'desain = kertas bawaan (untuk deteksi varian & skala)');
});

test('validasi override: tipe salah, kertas kustom, label maks, dokumen Layar', () => {
  const def = DOKUMEN.get('resume');
  assert.equal(inti.bersihkanOverrideDokumen(def, { kertas: 'A3' }).ok, false);
  assert.equal(inti.bersihkanOverrideDokumen(def, { margin: { atas: 99 } }).ok, false);
  assert.equal(inti.bersihkanOverrideDokumen(def, { ukuran_font: 'besar' }).ok, false);
  assert.equal(inti.bersihkanOverrideDokumen(def, { baris_header: ['a', 'b', 'c', 'd', 'e', 'f'] }).ok, false);
  assert.equal(inti.bersihkanOverrideDokumen(def, { kertas: 'KUSTOM', kustom_lebar: 5 }).ok, false);
  const kus = inti.bersihkanOverrideDokumen(def, { kertas: 'KUSTOM', kustom_lebar: 70, kustom_tinggi: 0 });
  assert.ok(kus.ok);
  assert.equal(inti.formatEfektif(def, G, kus.data).jenis_kertas, 'gulungan');
  const lab = inti.bersihkanOverrideDokumen(DOKUMEN.get('label-spesimen'), { label: { jumlah: 50 } });
  assert.equal(lab.data.label.jumlah, 5, 'dibatasi maks registri');
  assert.equal(inti.bersihkanOverrideDokumen(def, { label: { jumlah: 3 } }).data.label, undefined, 'dokumen tanpa label');
  const layar = inti.bersihkanOverrideDokumen(DOKUMEN.get('laporan'), { orientasi: 'lanskap', judul: 'x', watermark: 'y' });
  assert.deepEqual(layar.data, { orientasi: 'lanskap' });
});

test('selisih & gabungDalam: hanya field berbeda yang disimpan', () => {
  const dasar = { a: 1, m: { x: 1, y: 2 }, arr: [1] };
  assert.deepEqual(inti.selisih(dasar, { a: 1, m: { x: 1, y: 3 }, arr: [1] }), { m: { y: 3 } });
  assert.deepEqual(inti.gabungDalam(dasar, { m: { y: 9 }, arr: [2, 3] }), { a: 1, m: { x: 1, y: 9 }, arr: [2, 3] });
});

// =============================================================================
// Ekspor
// =============================================================================
test('ekspor: profil _semua + override per ekspor, kolom, nama berkas, format', () => {
  const e = inti.eksporEfektif({ pemisah_csv: ';', format_tanggal: 'dd/mm/yyyy' }, { pemisah_csv: ',', judul: 'Daftar Pasien RS' });
  assert.equal(e.pemisah_csv, ',');
  assert.equal(e.format_tanggal, 'dd/mm/yyyy');
  assert.equal(e.judul, 'Daftar Pasien RS');
  assert.equal(e.bekukan_header, true);

  const semua = inti.bersihkanOverrideEkspor(inti.KODE_EKSPOR_SEMUA, { kolom: [{ key: 'a' }], judul: 'x', pemisah_csv: ';' });
  assert.deepEqual(semua.data, { pemisah_csv: ';' }, 'profil _semua tidak mengatur kolom/judul');
  assert.equal(inti.bersihkanOverrideEkspor('pasien', { nama_berkas: '../etc/passwd' }).ok, false);
  assert.equal(inti.bersihkanOverrideEkspor('pasien', { pemisah_csv: '|' }).ok, false);

  const kolom = [{ key: 'no_rm', header: 'No. RM' }, { key: 'nik', header: 'NIK' }, { key: 'nama', header: 'Nama' }];
  const hasil = inti.terapkanKolom(kolom, { kolom: [{ key: 'nama', label: 'Nama Lengkap', tampil: true }, { key: 'nik', label: '', tampil: false }] });
  assert.deepEqual(hasil.map((c) => c.header), ['Nama Lengkap', 'No. RM']);
  assert.deepEqual(inti.terapkanKolom(kolom, { kolom: [{ key: 'NIK', label: 'No KTP', tampil: true }], kolom_lain: 'sembunyi' }).map((c) => c.header), ['No KTP'], 'cocok lewat judul asli');

  const w = new Date(2026, 10, 4, 8, 5);
  assert.equal(inti.namaBerkas('{berkas}', { modul: 'pasien', waktu: w }), 'pasien-2026-11-04');
  assert.equal(inti.namaBerkas('{rs} {modul} {tanggal_id} {jam}', { modul: 'pasien', rs: 'RSU Sehat', waktu: w }), 'RSU_Sehat_pasien_04-11-2026_0805');
  assert.equal(inti.namaBerkas('data_{periode}', { dari: '2026-11-01', sampai: '2026-11-30', waktu: w }), 'data_2026-11-01_sd_2026-11-30');
  assert.equal(inti.namaBerkas('{tidak_ada}', { modul: 'x', waktu: w }), 'x-2026-11-04', 'pola kosong → nama bawaan');

  assert.equal(inti.teksTanggal('2026-11-04 08:30:00', 'd mmmm yyyy', true), '4 November 2026 08:30');
  assert.equal(inti.teksTanggal('2026-11-04', 'dd/mm/yyyy'), '04/11/2026');
  assert.equal(inti.formatSel({ format_tanggal: 'd mmmm yyyy', format_angka: '#,##0', format_rupiah: '#,##0' }).date, '[$-421]d mmmm yyyy');

  const ent = [{ kode: 'rekap-kasir', awalan: ['rekap-kasir'] }, { kode: 'akuntansi', awalan: ['jurnal', 'laba-rugi'] }, { kode: 'rl', awalan: ['RL*'] }];
  assert.equal(inti.eksporDariBerkas(ent, 'rekap-kasir-2026-11-04').kode, 'rekap-kasir');
  assert.equal(inti.eksporDariBerkas(ent, 'laba-rugi-2026-01-01-2026-12-31').kode, 'akuntansi');
  assert.equal(inti.eksporDariBerkas(ent, 'RL3_1_Januari_2026').kode, 'rl');
  assert.equal(inti.eksporDariBerkas(ent, 'jurnalis'), null, 'awalan harus diikuti pemisah');
});

// =============================================================================
// API (butuh DB uji — bukan port 3306)
// =============================================================================
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    const { jalankanMigrasi } = await import('../src/db/migrate.js');
    if (!(await queryOne("SELECT id FROM pengguna WHERE username = 'admin'"))) dbOk = false;
    if (dbOk) await jalankanMigrasi();
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };
let server;
const T = Date.now().toString(36).slice(-6);
const bersihPengguna = [];

after(async () => {
  try {
    if (dbOk) {
      await query("DELETE FROM format_dokumen WHERE kode IN ('resume', 'kwitansi', 'pasien', '_semua', 'label-spesimen')");
      if (bersihPengguna.length) {
        await query('DELETE FROM sesi WHERE pengguna_id IN (?)', [bersihPengguna]).catch(() => {});
        await query('DELETE FROM pengguna WHERE id IN (?)', [bersihPengguna]);
      }
    }
  } finally {
    server?.close();
    await pool.end();
  }
});

async function klien(username) {
  const { createApp } = await import('../src/app.js');
  server ??= createApp().listen(0);
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE username = ?', [username]);
  const cookie = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  return async (method, p, body, raw = false) => {
    const r = await fetch(`${base}${p}`, { method, headers: { 'X-Requested-With': 'simrs', Cookie: cookie, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (raw) return r;
    return { status: r.status, json: await r.json() };
  };
}

test('API: izin, simpan + versi (409), efektif, reset, audit', opts, async () => {
  const admin = await klien('admin');
  await query("DELETE FROM format_dokumen WHERE kode IN ('resume', 'kwitansi')");

  // Pengguna tanpa izin: boleh baca efektif, tidak boleh mengelola.
  const peran = await queryOne("SELECT id FROM peran WHERE kode = 'KASIR'");
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'QA Kasir Format', 'x', ?)", [`qa.fmt.${T}`, peran.id]);
  bersihPengguna.push(r.insertId);
  const kasir = await klien(`qa.fmt.${T}`);
  assert.equal((await kasir('GET', '/format-dokumen')).status, 403);
  assert.equal((await kasir('PUT', '/format-dokumen/dokumen/kwitansi', { nilai: { judul: 'X' } })).status, 403);
  const efKasir = await kasir('GET', '/format-dokumen/dokumen/efektif?rute=/cetak/kwitansi/5');
  assert.equal(efKasir.status, 200);
  assert.equal(efKasir.json.data.kode, 'kwitansi');
  assert.equal((await kasir('GET', '/format-dokumen/dokumen/efektif?rute=/cetak/tidak-ada/1')).json.data, null);

  // Admin RS memegang izin baru (migrasi 560 / seed).
  const izinAdmin = (await queryOne("SELECT izin FROM peran WHERE kode = 'ADMIN'")).izin;
  assert.ok(izinAdmin.includes('pengaturan.format_dokumen') || izinAdmin.includes('*'));

  const daftar = await admin('GET', '/format-dokumen');
  assert.equal(daftar.status, 200);
  assert.ok(daftar.json.data.dokumen.length >= 55);
  assert.ok(daftar.json.data.ekspor.some((e) => e.kode === '_semua'));

  const salah = await admin('PUT', '/format-dokumen/dokumen/resume', { nilai: { kertas: 'A3' }, versi: 0 });
  assert.equal(salah.status, 422, JSON.stringify(salah.json));

  const s1 = await admin('PUT', '/format-dokumen/dokumen/resume', { nilai: { watermark: 'SALINAN', judul: 'RESUME MEDIS PASIEN', bagian: { penunjang: false } }, versi: 0 });
  assert.equal(s1.status, 200, JSON.stringify(s1.json));
  assert.equal(s1.json.data.versi, 1);
  assert.equal(s1.json.data.efektif.watermark, 'SALINAN');

  const basi = await admin('PUT', '/format-dokumen/dokumen/resume', { nilai: { watermark: 'ASLI' }, versi: 0 });
  assert.equal(basi.status, 409, 'versi basi ditolak');

  const ef = await kasir('GET', '/format-dokumen/dokumen/efektif?kode=resume');
  assert.equal(ef.json.data.judul, 'RESUME MEDIS PASIEN', 'cache dibersihkan setelah simpan');
  assert.equal(ef.json.data.bagian.penunjang, false);

  const aud = await queryOne("SELECT aksi, data FROM audit_log WHERE entitas = 'format_dokumen' AND entitas_id = 'DOKUMEN:resume' ORDER BY id DESC LIMIT 1");
  assert.equal(aud.aksi, 'UPDATE');

  const reset = await admin('DELETE', '/format-dokumen/dokumen/resume');
  assert.equal(reset.status, 200);
  assert.equal(reset.json.data.versi, 0);
  assert.equal(reset.json.data.efektif.watermark, '');
});

test('API: profil JSON ekspor → impor (gabung / ganti), kode asing dilewati', opts, async () => {
  const admin = await klien('admin');
  await admin('PUT', '/format-dokumen/dokumen/kwitansi', { nilai: { salinan: 3, bagian: { terbilang: false } } });
  const prof = await admin('GET', '/format-dokumen/profil');
  assert.equal(prof.status, 200);
  assert.equal(prof.json.data.jenis, 'simrs-format-dokumen');
  assert.deepEqual(prof.json.data.dokumen.kwitansi, { salinan: 3, bagian: { terbilang: false } });

  await admin('DELETE', '/format-dokumen/dokumen/kwitansi');
  const profil = { ...prof.json.data, dokumen: { ...prof.json.data.dokumen, 'dokumen-rs-lain': { judul: 'x' } } };
  const imp = await admin('POST', '/format-dokumen/profil', { profil, mode: 'gabung' });
  assert.equal(imp.status, 200, JSON.stringify(imp.json));
  assert.deepEqual(imp.json.data.dilewati, ['dokumen:dokumen-rs-lain']);
  assert.equal((await admin('GET', '/format-dokumen/dokumen/efektif?kode=kwitansi')).json.data.salinan, 3);

  const rusak = await admin('POST', '/format-dokumen/profil', { profil: { ...profil, dokumen: { kwitansi: { kertas: 'A0' } } } });
  assert.equal(rusak.status, 422);
  assert.equal((await admin('POST', '/format-dokumen/profil', { profil: { jenis: 'lain', versi_format: 1 } })).status, 422);
});

test('Ekspor server memakai format RS: nama berkas, judul, kolom, pemisah CSV', opts, async () => {
  const admin = await klien('admin');
  await admin('PUT', '/format-dokumen/ekspor/_semua', { nilai: { pemisah_csv: ';' } });
  const s = await admin('PUT', '/format-dokumen/ekspor/pasien', {
    nilai: { nama_berkas: 'MPI_{tanggal}', judul: 'Daftar Pasien Uji', judul_sheet: 'Pasien', header_dicetak: false, kolom: [{ key: 'nama', label: 'Nama Pasien', tampil: true }, { key: 'no_rm', label: 'RM', tampil: true }], kolom_lain: 'sembunyi' },
  });
  assert.equal(s.status, 200, JSON.stringify(s.json));

  const csv = await admin('GET', '/ekspor/pasien?format=csv', undefined, true);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-disposition'), /MPI_\d{4}-\d{2}-\d{2}\.csv/);
  const teks = (await csv.text()).replace(/^﻿/, '');
  assert.equal(teks.split('\r\n')[0], 'Nama Pasien;RM', 'kolom tersusun & pemisah dari profil _semua');

  const x = await admin('GET', '/ekspor/pasien?format=xlsx', undefined, true);
  assert.equal(x.status, 200);
  const rows = readXlsx(Buffer.from(await x.arrayBuffer()));
  assert.deepEqual(rows[0], ['DAFTAR PASIEN UJI']);
  const iHeader = rows.findIndex((r) => r[0] === 'Nama Pasien');
  assert.ok(iHeader > 0, 'judul kolom tersusun ulang');
  assert.deepEqual(rows[iHeader], ['Nama Pasien', 'RM']);
  assert.ok(!rows.slice(0, iHeader).some((r) => /Diekspor/.test(r[0] ?? '')), 'baris "dicetak oleh" dimatikan');

  const ef = await admin('GET', '/format-dokumen/ekspor/efektif?berkas=rekap-kasir-2026-11-04');
  assert.equal(ef.json.data.kode, 'rekap-kasir');
  assert.equal(ef.json.data.efektif.pemisah_csv, ';');
  const kol = await admin('GET', '/format-dokumen/ekspor/master-unit/kolom');
  assert.equal(kol.status, 200);
  assert.ok(kol.json.data.some((c) => c.key === 'nama'), 'kolom otomatis dataset master');
});
