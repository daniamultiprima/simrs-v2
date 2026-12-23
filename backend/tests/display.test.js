/**
 * Uji LAYAR INFORMASI PUBLIK (TV):
 *  - fungsi murni (status jadwal dokter, URL video aman, inisial, filter slide)
 *  - endpoint publik lewat HTTP (bila database uji terjangkau): tanpa login,
 *    tanpa data pribadi, parameter divalidasi; endpoint admin wajib login.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji_tv node --test tests/display.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.APP_KEY ??= 'x'.repeat(40);
process.env.JWT_ACCESS_SECRET ??= 'a'.repeat(40);
process.env.JWT_REFRESH_SECRET ??= 'b'.repeat(40);

const svc = await import('../src/modules/display/display.service.js');

test('status jadwal dokter: cuti, selesai, penuh, praktik, belum hadir, belum mulai', () => {
  const base = { jamMulai: '08:00', jamSelesai: '12:00', sisa: 5 };
  assert.equal(svc.statusJadwal({ ...base, kehadiran: 'CUTI', sekarang: '09:00' }), 'CUTI');
  assert.equal(svc.statusJadwal({ ...base, kehadiran: 'DINAS_LUAR', sekarang: '09:00' }), 'CUTI');
  assert.equal(svc.statusJadwal({ ...base, kehadiran: 'TIDAK_PRAKTIK', sekarang: '09:00' }), 'TIDAK_PRAKTIK');
  assert.equal(svc.statusJadwal({ ...base, kehadiran: 'HADIR', sekarang: '12:00' }), 'SELESAI');
  assert.equal(svc.statusJadwal({ ...base, kehadiran: 'HADIR', sekarang: '09:00', sisa: 0 }), 'PENUH');
  assert.equal(svc.statusJadwal({ ...base, kehadiran: 'TERLAMBAT', sekarang: '09:00' }), 'PRAKTIK');
  assert.equal(svc.statusJadwal({ ...base, kehadiran: null, sekarang: '09:00' }), 'BELUM_HADIR');
  assert.equal(svc.statusJadwal({ ...base, kehadiran: null, sekarang: '07:30' }), 'BELUM_MULAI');
});

test('URL video: YouTube → embed youtube-nocookie, berkas https diterima, selain itu ditolak', () => {
  const yt = svc.normalisasiVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10');
  assert.equal(yt.tipe, 'youtube');
  assert.match(yt.src, /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/);
  assert.equal(svc.normalisasiVideo('https://youtu.be/dQw4w9WgXcQ').tipe, 'youtube');
  assert.equal(svc.normalisasiVideo('https://youtube.com/shorts/dQw4w9WgXcQ').tipe, 'youtube');
  assert.deepEqual(svc.normalisasiVideo('https://cdn.contoh.id/promkes.mp4'), { tipe: 'file', src: 'https://cdn.contoh.id/promkes.mp4' });
  for (const bad of ['http://cdn.contoh.id/a.mp4', 'javascript:alert(1)', 'https://user:pw@cdn.contoh.id/a.mp4', 'https://contoh.id/halaman.html', 'https://youtu.be/<script>', 'bukan url', '']) {
    assert.equal(svc.normalisasiVideo(bad), null, bad);
  }
});

test('inisial pasien hanya huruf depan, maks 3 kata', () => {
  assert.equal(svc.inisial('budi santoso'), 'B.S.');
  assert.equal(svc.inisial('Ny. Siti Aminah Lubis Br. Ginting'), 'N.S.A.');
  assert.equal(svc.inisial(''), '');
  assert.equal(svc.inisial(null), '');
});

test('parseIds membuang nilai tidak valid & membatasi 30 id', () => {
  assert.deepEqual(svc.parseIds('1,2,x,-3,2,0, 4'), [1, 2, 4]);
  assert.equal(svc.parseIds(Array.from({ length: 50 }, (_, i) => i + 1).join(',')).length, 30);
  assert.deepEqual(svc.parseIds(undefined), []);
});

test('slide tampil sesuai jadwal tayang & layar tujuan', () => {
  const s = { aktif: 1, deleted_at: null, mulai: '2026-11-01 00:00:00', selesai: '2026-11-30 23:59:59', layar: ['informasi'] };
  assert.equal(svc.slideTampil(s, { layar: 'informasi', sekarang: '2026-11-04 10:00:00' }), true);
  assert.equal(svc.slideTampil(s, { layar: 'antrean', sekarang: '2026-11-04 10:00:00' }), false);
  assert.equal(svc.slideTampil(s, { layar: 'informasi', sekarang: '2026-12-01 10:00:00' }), false);
  assert.equal(svc.slideTampil({ ...s, aktif: 0 }, { layar: 'informasi', sekarang: '2026-11-04 10:00:00' }), false);
  assert.equal(svc.slideTampil({ ...s, layar: null }, { layar: 'kamar', sekarang: '2026-11-04 10:00:00' }), true);
});

test('slide publik: gambar hanya dari folder unggahan aman, tarif digabung', () => {
  const harga = new Map([[7, { nama: 'Konsultasi Dokter Umum', harga: 75000 }]]);
  const out = svc.slidePublik(
    { id: 1, judul: 'Tarif', jenis: 'TARIF', isi: null, gambar_url: 'https://evil.example/x.png', video_url: null, data: { layanan_ids: [7, 99], baris: [{ nama: 'Kartu', harga: 10000 }] }, warna: 'BRAND', durasi_detik: 15 },
    harga,
  );
  assert.equal(out.gambar_url, null);
  assert.deepEqual(out.tarif.map((t) => t.nama), ['Konsultasi Dokter Umum', 'Kartu']);
  assert.equal(svc.GAMBAR_URL_RE.test('/files/public/layar/0123456789abcdef01234567.png'), true);
  assert.equal(svc.GAMBAR_URL_RE.test('/files/public/layar/../../private/x.png'), false);
});

test('opsi profil layar divalidasi (panel, skala, unit)', () => {
  assert.equal(svc.OPSI_SCHEMA.safeParse({ panel: ['antrean', 'kamar'], skala: 1.2 }).success, true);
  assert.equal(svc.OPSI_SCHEMA.safeParse({ panel: ['rahasia'] }).success, false);
  assert.equal(svc.OPSI_SCHEMA.safeParse({ skala: 5 }).success, false);
  assert.equal(svc.KODE_PROFIL_RE.test('lobi-utama'), true);
  assert.equal(svc.KODE_PROFIL_RE.test('../etc'), false);
});

// ---- HTTP (butuh database uji) ------------------------------------------------
const { pingDatabase, pool } = await import('../src/db/pool.js');
let dbOk = true;
try {
  await pingDatabase();
  await pool.query('SELECT 1 FROM layar_slide LIMIT 1');
} catch {
  dbOk = false;
}

let server = null;
let base = '';
async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1/display`;
}
after(async () => {
  server?.close();
  await pool.end().catch(() => {});
});

const PII = /"(nama_pasien|pasien_nama|no_rm|nik|alamat|no_hp|tanggal_lahir|_nama|keterangan_kehadiran)"/;

test('endpoint publik dapat diakses tanpa login & tidak memuat data pribadi', { skip: !dbOk && 'database uji tidak tersedia' }, async () => {
  await siapkan();
  for (const p of ['/publik/info?layar=informasi', '/publik/kamar', '/publik/jadwal', '/publik/jadwal?rentang=minggu', '/publik/farmasi', '/publik/igd']) {
    const res = await fetch(`${base}${p}`);
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.get('cache-control'), 'no-cache', p);
    const text = await res.text();
    assert.doesNotMatch(text, PII, p);
    assert.equal(JSON.parse(text).success, true, p);
  }
});

test('parameter publik divalidasi & endpoint admin wajib login', { skip: !dbOk && 'database uji tidak tersedia' }, async () => {
  await siapkan();
  assert.equal((await fetch(`${base}/publik/jadwal?rentang=tahun`)).status, 422);
  assert.equal((await fetch(`${base}/publik/info?layar=rahasia`)).status, 422);
  assert.equal((await fetch(`${base}/publik/profil/..%2Fx`)).status, 404);
  const adm = await fetch(`${base}/admin/slide`, { headers: { 'X-Requested-With': 'simrs' } });
  assert.equal(adm.status, 401);
});
