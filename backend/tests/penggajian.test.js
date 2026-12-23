/**
 * Uji perhitungan penggajian (PPh 21 TER & Pasal 17, BPJS, lembur) dan
 * pemeriksaan jadwal dinas. Tabel TER dibaca langsung dari migrasi 090_sdm.sql
 * sehingga yang diuji adalah data yang benar-benar dipakai aplikasi.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tarifTER, pph21TER, pasal17, pph21MasaTerakhir, iuranBpjs, upahLembur, hitungSlip } from '../src/modules/penggajian/kalkulasi.js';
import { periksaJadwal } from '../src/modules/sdm/jadwal.logic.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const sql = fs.readFileSync(path.join(dir, '../database/migrations/090_sdm.sql'), 'utf8');
const TER = [...sql.matchAll(/\('([ABC])',([\d.]+),([\d.]+|NULL),([\d.]+)\)/g)].map((m) => ({
  kategori: m[1],
  batas_bawah: Number(m[2]),
  batas_atas: m[3] === 'NULL' ? null : Number(m[3]),
  tarif_persen: Number(m[4]),
}));
const PARAM = Object.fromEntries([...sql.matchAll(/\('([A-Z_]+)',\s+([\d.]+), '/g)].map((m) => [m[1], Number(m[2])]));

test('tabel TER lengkap 3 kategori (44 + 40 + 41 baris)', () => {
  assert.equal(TER.filter((r) => r.kategori === 'A').length, 44);
  assert.equal(TER.filter((r) => r.kategori === 'B').length, 40);
  assert.equal(TER.filter((r) => r.kategori === 'C').length, 41);
  for (const k of ['A', 'B', 'C']) assert.equal(TER.filter((r) => r.kategori === k && r.batas_atas === null).length, 1);
});

test('tarif TER per kategori & batas', () => {
  assert.equal(tarifTER(TER, 'A', 5_400_000), 0);
  assert.equal(tarifTER(TER, 'A', 5_400_001), 0.25);
  assert.equal(tarifTER(TER, 'A', 10_484_000), 2.5);
  assert.equal(tarifTER(TER, 'B', 10_484_000), 1.5);
  assert.equal(tarifTER(TER, 'C', 10_484_000), 1.5);
  assert.equal(tarifTER(TER, 'A', 2_000_000_000), 34);
  assert.equal(pph21TER(TER, 'A', 10_484_000).pph, 262_100);
});

test('bulan dengan bonus/THR naik ke lapisan TER lebih tinggi', () => {
  const normal = pph21TER(TER, 'A', 10_484_000);
  const thr = pph21TER(TER, 'A', 20_484_000);
  assert.equal(thr.tarif, 9);
  assert.equal(thr.pph, 1_843_560);
  assert.ok(thr.pph > normal.pph * 2);
});

test('Pasal 17 progresif', () => {
  assert.equal(pasal17(60_000_000), 3_000_000);
  assert.equal(pasal17(62_208_000), 3_331_200);
  assert.equal(pasal17(250_000_000), 3_000_000 + 28_500_000);
  assert.equal(pasal17(0), 0);
  assert.equal(pasal17(-5), 0);
});

test('BPJS dengan batas upah Kesehatan & JP', () => {
  const b = iuranBpjs(15_000_000, PARAM);
  assert.equal(b.bpjs_kes_perusahaan, 480_000);
  assert.equal(b.bpjs_kes_pegawai, 120_000);
  assert.equal(b.jp_perusahaan, 210_948);
  assert.equal(b.jp_pegawai, 105_474);
  assert.equal(b.jht_perusahaan, 555_000);
  assert.equal(b.jht_pegawai, 300_000);
  const tanpaJp = iuranBpjs(15_000_000, PARAM, { jp: false });
  assert.equal(tanpaJp.jp_pegawai, 0);
  assert.equal(tanpaJp.jht_pegawai, 300_000);
});

test('Lembur: hari kerja & hari libur (pola 6 & 5 hari)', () => {
  assert.equal(upahLembur({ upahSebulan: 3_460_000, menit: 180, jenisHari: 'KERJA' }).upah, 110_000);
  assert.equal(upahLembur({ upahSebulan: 3_460_000, menit: 30, jenisHari: 'KERJA' }).upah, 15_000);
  assert.equal(upahLembur({ upahSebulan: 3_460_000, menit: 540, jenisHari: 'LIBUR', hariKerjaSeminggu: 6 }).upah, 420_000);
  assert.equal(upahLembur({ upahSebulan: 3_460_000, menit: 540, jenisHari: 'LIBUR', hariKerjaSeminggu: 5 }).upah, 380_000);
});

test('Simulasi 12 bulan: total PPh setahun = Pasal 17 atas PKP (TK/0, gaji 10 juta)', () => {
  const items = [{ kode: 'GAPOK', nama: 'Gaji pokok', jenis: 'PENDAPATAN', kena_pajak: true, dasar_bpjs: true, nominal: 10_000_000 }];
  const base = { items, param: PARAM, ter: TER, kategori: 'A', ikut: { kes: true, tk: true, jp: true } };
  let bruto = 0;
  let iuran = 0;
  let pph = 0;
  for (let bln = 1; bln <= 11; bln++) {
    const s = hitungSlip(base);
    assert.equal(s.bruto_pajak, 10_484_000);
    assert.equal(s.pph21, 262_100);
    bruto += s.bruto_pajak;
    iuran += s.jht_pegawai + s.jp_pegawai;
    pph += s.pph21;
  }
  const des = hitungSlip({ ...base, masaTerakhir: { brutoSebelumnya: bruto, iuranSebelumnya: iuran, pphSebelumnya: pph, jumlahBulan: 12, ptkp: 54_000_000 } });
  assert.equal(des.metode_pph, 'PASAL17');
  assert.equal(des.detail.pkp, 62_208_000);
  assert.equal(des.pph21, 448_100);
  assert.equal(pph + des.pph21, 3_331_200);
});

test('Masa terakhir dapat menghasilkan pengembalian (PPh negatif)', () => {
  const r = pph21MasaTerakhir({ brutoSetahun: 60_000_000, iuranPensiunSetahun: 1_800_000, jumlahBulan: 12, ptkp: 54_000_000, pphSudahDipotong: 500_000, biayaJabatanPersen: 5, biayaJabatanMaksBulan: 500_000 });
  assert.equal(r.pkp, 1_200_000);
  assert.equal(r.pphSetahun, 60_000);
  assert.equal(r.pphMasaIni, -440_000);
});

test('Jadwal: tumpang tindih = error, jeda pendek & jam berlebih = peringatan', () => {
  const S = (tanggal, kode, mulai, selesai) => ({ tanggal, kode, jam_mulai: mulai, jam_selesai: selesai, is_libur: 0 });
  const tabrak = periksaJadwal([S('2026-11-02', 'P', '07:00', '14:00'), S('2026-11-02', 'N', '08:00', '16:00')]);
  assert.equal(tabrak.errors.length, 1);
  const jeda = periksaJadwal([S('2026-11-02', 'M', '21:00', '07:00'), S('2026-11-03', 'S', '14:00', '21:00')]);
  assert.equal(jeda.errors.length, 0);
  assert.equal(jeda.warnings.length, 1); // selesai 07:00, mulai 14:00 → jeda 7 jam < 8 jam
  const jeda2 = periksaJadwal([S('2026-11-02', 'S', '14:00', '21:00'), S('2026-11-03', 'P', '04:00', '11:00')]);
  assert.equal(jeda2.warnings.length, 1);
  const banyak = periksaJadwal(['02', '03', '04', '05', '06', '07'].map((d) => S(`2026-11-${d}`, 'N', '07:00', '15:00')));
  assert.equal(banyak.warnings.length, 1);
});
