/**
 * Uji unit logika murni:
 *  - status gizi anak Permenkes 2/2020 & kriteria gizi buruk Kemenkes 2019 (register SIGIZI, migrasi 653)
 *  - rekap SIGIZI per anak (pengukuran terakhir; gizi buruk/stunting bila pernah pada periode)
 *  - sinkron teks alergi: ringkasan turunan yang dikirim ulang form pasien tidak membuat baris palsu
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { klasifikasiGiziAnak, rekapSigizi, statusBbTb, statusBbU, statusTbU, umurBulan } from '../src/modules/gizi/gizi-anak.rules.js';
import { ringkasanAlergi, zatBaruDariTeks } from '../src/modules/alergi/alergi.rules.js';

test('Umur bulan penuh pada tanggal ukur', () => {
  assert.equal(umurBulan('2022-05-20', '2026-11-17'), 53);
  assert.equal(umurBulan('2026-01-31', '2026-02-28'), 0);
  assert.equal(umurBulan('2026-01-15', '2026-02-15'), 1);
  assert.equal(umurBulan('2026-03-01', '2026-02-01'), null, 'tanggal ukur sebelum lahir');
});

test('Ambang z-skor Permenkes 2/2020 per indeks', () => {
  assert.equal(statusBbTb(-3.01), 'GIZI_BURUK');
  assert.equal(statusBbTb(-3), 'GIZI_KURANG');
  assert.equal(statusBbTb(-2), 'GIZI_BAIK');
  assert.equal(statusBbTb(1), 'GIZI_BAIK');
  assert.equal(statusBbTb(1.5), 'RISIKO_GIZI_LEBIH');
  assert.equal(statusBbTb(3), 'GIZI_LEBIH');
  assert.equal(statusBbTb(3.1), 'OBESITAS');
  assert.equal(statusTbU(-3.2), 'SANGAT_PENDEK');
  assert.equal(statusTbU(-2.5), 'PENDEK');
  assert.equal(statusTbU(3), 'NORMAL');
  assert.equal(statusTbU(3.2), 'TINGGI');
  assert.equal(statusBbU(-2.1), 'KURANG');
  assert.equal(statusBbU(1.1), 'RISIKO_LEBIH');
  assert.equal(statusBbTb(null), null);
  assert.equal(statusBbTb(''), null);
});

test('Gizi buruk: BB/TB < −3 SD, LiLA < 11,5 cm (6–59 bln), atau edema bilateral', () => {
  assert.deepEqual(klasifikasiGiziAnak({ umur_bulan: 30, zs_bb_tb: -3.2 }).kriteria_gizi_buruk, ['BB/TB < −3 SD']);
  assert.equal(klasifikasiGiziAnak({ umur_bulan: 30, zs_bb_tb: -2.5, lila_cm: 11.4 }).gizi_buruk, true);
  assert.equal(klasifikasiGiziAnak({ umur_bulan: 4, zs_bb_tb: -2.5, lila_cm: 11 }).gizi_buruk, false, 'LiLA tidak berlaku < 6 bulan');
  assert.equal(klasifikasiGiziAnak({ umur_bulan: 30, zs_bb_tb: -1, edema: '+' }).gizi_buruk, true);
  assert.equal(klasifikasiGiziAnak({ umur_bulan: 30, zs_bb_tb: -2.5, edema: 'TIDAK' }).gizi_buruk, false);
  const s = klasifikasiGiziAnak({ umur_bulan: 30, zs_tb_u: -2.1 });
  assert.equal(s.stunting, true);
  assert.equal(s.gizi_buruk, false);
  assert.match(klasifikasiGiziAnak({ umur_bulan: 12, cara_ukur: 'BERDIRI', zs_tb_u: 0 }).peringatan[0], /panjang badan/);
  assert.match(klasifikasiGiziAnak({ umur_bulan: 30, zs_bb_tb: -7 }).peringatan.join(), /di luar rentang/);
});

test('Rekap SIGIZI dihitung per anak, bukan per pengukuran', () => {
  const rows = [
    { id: 1, pasien_id: 10, jenis_kelamin: 'L', tanggal_ukur: '2026-11-01', umur_bulan: 20, gizi_buruk: 1, komplikasi: 1, stunting: 0, status_bb_tb: 'GIZI_BURUK', status_tb_u: 'NORMAL', tatalaksana: 'RAWAT_INAP', keluaran: 'DALAM_PERAWATAN' },
    { id: 2, pasien_id: 10, jenis_kelamin: 'L', tanggal_ukur: '2026-11-14', umur_bulan: 20, gizi_buruk: 0, komplikasi: 0, stunting: 0, status_bb_tb: 'GIZI_KURANG', status_tb_u: 'NORMAL', tatalaksana: 'RAWAT_JALAN', keluaran: 'PERBAIKAN' },
    { id: 3, pasien_id: 11, jenis_kelamin: 'P', tanggal_ukur: '2026-11-05', umur_bulan: 40, gizi_buruk: 0, komplikasi: 0, stunting: 1, status_bb_tb: 'GIZI_KURANG', status_tb_u: 'SANGAT_PENDEK', tatalaksana: 'RAWAT_JALAN', keluaran: 'DALAM_PERAWATAN' },
  ];
  const r = rekapSigizi(rows);
  assert.equal(r.total.balita, 2);
  assert.equal(r.total.gizi_buruk, 1);
  assert.equal(r.total.gizi_buruk_komplikasi, 1);
  assert.equal(r.total.gizi_kurang, 1, 'anak yang pernah gizi buruk tidak dihitung lagi sebagai gizi kurang');
  assert.equal(r.total.stunting, 1);
  assert.equal(r.total.sangat_pendek, 1);
  assert.equal(r.total.rawat_inap, 1);
  assert.equal(r.total.rawat_jalan, 1);
  assert.equal(r.keluaran.PERBAIKAN, 1, 'keluaran dari pengukuran terakhir');
  assert.equal(r.per_umur.find((g) => g.key === '12_23').balita, 1);
  assert.equal(r.per_umur.find((g) => g.key === '24_59').balita, 1);
  assert.equal(r.pengukuran, 3);
});

test('Sinkron teks alergi: ringkasan dikirim ulang → tidak ada baris baru palsu', () => {
  const ada = ['Amoksisilin/Klavulanat', 'Kotrimoksazol, sirup', 'Seafood'];
  const ringkas = ringkasanAlergi(ada.map((n) => ({ nama_zat: n, status_klinis: 'AKTIF', status_verifikasi: 'BELUM_TERKONFIRMASI' })));
  assert.deepEqual(zatBaruDariTeks(ringkas, ada), []);
  assert.deepEqual(zatBaruDariTeks(`${ringkas}, Ibuprofen`, ada), ['Ibuprofen']);
  assert.deepEqual(zatBaruDariTeks('seafood; telur', ada), ['telur']);
  // Ringkasan terpotong pada 255 karakter → potongan terakhir hanya awalan nama yang ada.
  const panjang = Array.from({ length: 30 }, (_, i) => `Obat Uji Nomor ${i}`);
  const rows = panjang.map((n) => ({ nama_zat: n, status_klinis: 'AKTIF', status_verifikasi: 'TERKONFIRMASI' }));
  const t = ringkasanAlergi(rows);
  assert.ok(t.endsWith(', …'));
  assert.deepEqual(zatBaruDariTeks(t, panjang), []);
  // Teks baru biasa tetap ditambahkan.
  assert.deepEqual(zatBaruDariTeks('Amoxicillin, seafood', []), ['Amoxicillin', 'seafood']);
});
