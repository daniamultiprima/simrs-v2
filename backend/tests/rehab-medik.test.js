/**
 * Uji modul REHABILITASI MEDIK (KFR).
 *  - Fungsi murni: progres program, evaluasi jatuh tempo, susun jadwal berulang, hambatan sesi.
 *  - E2E dalam proses (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI:
 *    asesmen → program → jadwal → sesi selesai (+tagihan) → evaluasi wajib → tambah sesi → selesai.
 *
 *   DB_PORT=3307 DB_NAME=simrs_uji_xxx node --test tests/rehab-medik.test.js
 * Bagian E2E dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIKFR".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { hitungProgres, susunJadwal, hambatanSesi } from '../src/modules/rehab-medik/rehab.service.js';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

// ---------------------------------------------------------------------------------
test('Progres: sisa, persen, evaluasi jatuh tempo setiap N sesi', () => {
  const p = hitungProgres({ sesiSelesai: 3, rencana: 8, evaluasiTiap: 4, sesiEvaluasiTerakhir: 0 });
  assert.equal(p.sisa, 5);
  assert.equal(p.persen, 38);
  assert.equal(p.sesi_berikutnya, 4);
  assert.equal(p.evaluasi_jatuh_tempo, false);
  assert.equal(hitungProgres({ sesiSelesai: 4, rencana: 8, evaluasiTiap: 4 }).evaluasi_jatuh_tempo, true);
  // Setelah evaluasi di sesi 4, hitungan mulai ulang.
  assert.equal(hitungProgres({ sesiSelesai: 6, rencana: 8, evaluasiTiap: 4, sesiEvaluasiTerakhir: 4 }).evaluasi_jatuh_tempo, false);
  assert.equal(hitungProgres({ sesiSelesai: 8, rencana: 8, evaluasiTiap: 0 }).kuota_habis, true);
  assert.equal(hitungProgres({ sesiSelesai: 8, rencana: 8, evaluasiTiap: 0 }).evaluasi_jatuh_tempo, false, 'evaluasiTiap 0 = tidak wajib');
});

test('Hambatan sesi: program nonaktif, evaluasi tertunda, kuota habis', () => {
  const aktif = { status: 'AKTIF' };
  assert.equal(hambatanSesi(aktif, hitungProgres({ sesiSelesai: 1, rencana: 8, evaluasiTiap: 4 })), null);
  assert.match(hambatanSesi({ status: 'SELESAI' }, hitungProgres({ sesiSelesai: 1, rencana: 8 })), /SELESAI/);
  assert.match(hambatanSesi(aktif, hitungProgres({ sesiSelesai: 4, rencana: 8, evaluasiTiap: 4 })), /Evaluasi ulang/);
  assert.match(hambatanSesi(aktif, hitungProgres({ sesiSelesai: 8, rencana: 8, evaluasiTiap: 10 })), /rencana sudah tercapai/);
});

test('Susun jadwal: hanya hari terpilih, lewati tanggal terpakai, batas jumlah', () => {
  // 2026-11-02 = Senin. Senin & Kamis, 4 sesi.
  assert.deepEqual(susunJadwal('2026-11-02', [1, 4], 4), ['2026-11-02', '2026-11-05', '2026-11-09', '2026-11-12']);
  assert.deepEqual(susunJadwal('2026-11-02', [1, 4], 2, ['2026-11-02']), ['2026-11-05', '2026-11-09']);
  assert.deepEqual(susunJadwal('2026-11-02', [], 3), []);
  assert.equal(susunJadwal('2026-11-02', [7], 100).length <= 26, true, 'dibatasi 180 hari');
});

// ---------------------------------------------------------------------------------
let server;
let base;
let cookie;
const ids = {};
const T = Date.now().toString().slice(-7);
let siap = null;

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;

  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, 'Poli KFR Uji', 'POLI')", [`UJIKFR${T}`])).insertId;
  ids.penjamin = (await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'")).id;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi, spesialisasi) VALUES (?, 'Dokter KFR Uji', 'DOKTER_SPESIALIS', 'Sp.KFR')", [`UJIKFR-D${T}`])).insertId;
  ids.terapis = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'Fisioterapis Uji', 'FISIOTERAPIS')", [`UJIKFR-T${T}`])).insertId;
  ids.pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN KFR UJI', 'P', '1970-01-01')", [`K${T}`])).insertId;
  ids.pasienLain = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, 'PASIEN LAIN UJI', 'L', '1980-01-01')", [`L${T}`])).insertId;
  ids.layanan = (await query("INSERT INTO layanan (kode, nama, kategori) VALUES (?, 'Fisioterapi Uji', 'TINDAKAN')", [`UJIKFR-L${T}`])).insertId;
  await query("INSERT INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, jasa_pelayanan, berlaku_mulai) VALUES (?, NULL, 50000, 25000, '2020-01-01')", [ids.layanan]);
  const kunj = async (pasienId) =>
    (await query(
      "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, 'RJ', ?, ?, ?, 'DILAYANI', NOW())",
      [`UJIKFR-${T}-${Math.random().toString(36).slice(2, 7)}`, pasienId, ids.unit, ids.dokter, ids.penjamin],
    )).insertId;
  ids.kunjungan = await kunj(ids.pasien);
  ids.kunjunganLain = await kunj(ids.pasienLain);
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

after(async () => {
  if (dbOk && ids.pasien) {
    const kids = [ids.kunjungan, ids.kunjunganLain].filter(Boolean);
    const pr = await query('SELECT id FROM kfr_program WHERE pasien_id IN (?, ?)', [ids.pasien, ids.pasienLain]);
    if (pr.length) {
      const pids = pr.map((p) => p.id);
      await query('DELETE FROM kfr_evaluasi WHERE program_id IN (?)', [pids]);
      await query('DELETE FROM kfr_sesi WHERE program_id IN (?)', [pids]);
      await query('DELETE FROM kfr_program WHERE id IN (?)', [pids]);
    }
    await query('DELETE ti FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id IN (?)', [kids]);
    await query('DELETE FROM tagihan WHERE kunjungan_id IN (?)', [kids]);
    await query('DELETE FROM tindakan WHERE kunjungan_id IN (?)', [kids]);
    await query('DELETE FROM akses_rm_log WHERE pasien_id IN (?, ?)', [ids.pasien, ids.pasienLain]);
    await query('DELETE FROM kunjungan WHERE id IN (?)', [kids]);
    await query('DELETE FROM pasien WHERE id IN (?, ?)', [ids.pasien, ids.pasienLain]);
    await query('DELETE FROM layanan WHERE id = ?', [ids.layanan]);
    await query('DELETE FROM nakes WHERE id IN (?, ?)', [ids.dokter, ids.terapis]);
    await query('DELETE FROM unit WHERE id = ?', [ids.unit]);
  }
  server?.close();
  await pool.end();
});

test('E2E: asesmen → jadwal → sesi (+tagihan) → evaluasi wajib → selesai', opts, async () => {
  await ready();
  // Validasi: program terapi wajib.
  const bad = await call('POST', '/rehab-medik/program', { kunjungan_id: ids.kunjungan, diagnosis_fungsi: 'x', tujuan_jangka_pendek: 'y', program_terapi: [] });
  assert.equal(bad.status, 422, JSON.stringify(bad.json));

  const c = await call('POST', '/rehab-medik/program', {
    kunjungan_id: ids.kunjungan,
    dokter_id: ids.dokter,
    anamnesis: 'Nyeri punggung bawah 3 bulan',
    diagnosis_medis: 'Low back pain',
    diagnosis_fungsi: 'Nyeri & keterbatasan LGS lumbal (b280, b710)',
    tujuan_jangka_pendek: 'Nyeri berkurang, LGS meningkat',
    program_terapi: [{ jenis: 'FISIOTERAPI', modalitas: 'TENS + latihan William flexion', dosis: '20 menit', layanan_id: ids.layanan }],
    tata_laksana_icd9: '93.39, 93.11',
    jumlah_sesi_rencana: 3,
    evaluasi_tiap_sesi: 2,
    frekuensi_per_minggu: 2,
  });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const prog = c.json.data;
  assert.match(prog.no_program, /^KFR-\d{8}-\d{4}$/);
  assert.equal(prog.status, 'AKTIF');
  assert.equal(prog.progres.sisa, 3);

  // Jadwal Senin & Kamis mulai besok → dibatasi jumlah rencana (3).
  const besok = new Date(Date.now() + 86_400_000);
  const tgl = `${besok.getFullYear()}-${String(besok.getMonth() + 1).padStart(2, '0')}-${String(besok.getDate()).padStart(2, '0')}`;
  const j = await call('POST', `/rehab-medik/program/${prog.id}/jadwal`, { tanggal_mulai: tgl, hari: [1, 2, 3, 4, 5, 6, 7], jumlah: 10 });
  assert.equal(j.status, 200, JSON.stringify(j.json));
  assert.equal(j.json.data.dibuat, 3);
  assert.equal(j.json.data.dibatasi, true);

  const detail = (await call('GET', `/rehab-medik/program/${prog.id}`)).json.data;
  assert.equal(detail.program_terapi[0].layanan_nama, 'Fisioterapi Uji');
  const opsiKunjungan = await call('GET', `/rehab-medik/pasien/${ids.pasien}/kunjungan`);
  assert.ok(opsiKunjungan.json.data.some((o) => o.value === ids.kunjungan));
  const [s1, s2, s3] = detail.sesi;
  const sesiBody = { kunjungan_id: ids.kunjungan, terapis_id: ids.terapis, tindakan: [{ jenis: 'FISIOTERAPI', modalitas: 'TENS', durasi_menit: 20 }], durasi_menit: 30, nyeri_sebelum: 7, nyeri_sesudah: 4, respon: 'MEMBAIK' };

  // Kunjungan pasien lain ditolak.
  const salah = await call('POST', `/rehab-medik/sesi/${s1.id}/selesai`, { ...sesiBody, kunjungan_id: ids.kunjunganLain });
  assert.equal(salah.status, 400, JSON.stringify(salah.json));

  const r1 = await call('POST', `/rehab-medik/sesi/${s1.id}/selesai`, sesiBody);
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  assert.equal(r1.json.data.sesi.find((s) => s.id === s1.id).sesi_ke, 1);
  // Tagihan terbentuk dengan tarif 75.000.
  const item = await queryOne("SELECT ti.harga FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id = ? AND ti.sumber = 'TINDAKAN' AND ti.deleted_at IS NULL", [ids.kunjungan]);
  assert.equal(Number(item.harga), 75000);

  const r2 = await call('POST', `/rehab-medik/sesi/${s2.id}/selesai`, sesiBody);
  assert.equal(r2.status, 200);
  assert.equal(r2.json.data.progres.evaluasi_jatuh_tempo, true);

  // Sesi ke-3 diblokir sampai evaluasi.
  const blok = await call('POST', `/rehab-medik/sesi/${s3.id}/selesai`, sesiBody);
  assert.equal(blok.status, 409, JSON.stringify(blok.json));
  assert.match(blok.json.error.message, /Evaluasi ulang/);

  const ev = await call('POST', `/rehab-medik/program/${prog.id}/evaluasi`, { hasil: 'NRS 7→4, LGS fleksi membaik', capaian_tujuan: 'SEBAGIAN', keputusan: 'LANJUT', tambahan_sesi: 2 });
  assert.equal(ev.status, 201, JSON.stringify(ev.json));
  assert.equal(ev.json.data.jumlah_sesi_rencana, 4, 'rencana = 2 selesai + 2 tambahan');

  const r3 = await call('POST', `/rehab-medik/sesi/${s3.id}/selesai`, sesiBody);
  assert.equal(r3.status, 200, JSON.stringify(r3.json));
  // Sesi langsung (tanpa jadwal) → sesi ke-4.
  const r4 = await call('POST', `/rehab-medik/program/${prog.id}/sesi`, sesiBody);
  assert.equal(r4.status, 201, JSON.stringify(r4.json));
  assert.equal(r4.json.data.progres.selesai, 4);
  assert.equal(r4.json.data.progres.kuota_habis, true);
  const nTagihan = await queryOne("SELECT COUNT(*) AS n FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id WHERE t.kunjungan_id = ? AND ti.deleted_at IS NULL AND ti.ref_tipe = 'tindakan'", [ids.kunjungan]);
  assert.equal(Number(nTagihan.n), 4);

  // Kuota habis → harus evaluasi; keputusan SELESAI menutup program.
  const habis = await call('POST', `/rehab-medik/program/${prog.id}/sesi`, sesiBody);
  assert.equal(habis.status, 409);
  const tutup = await call('POST', `/rehab-medik/program/${prog.id}/evaluasi`, { hasil: 'Tujuan tercapai', capaian_tujuan: 'TERCAPAI', keputusan: 'SELESAI' });
  assert.equal(tutup.status, 201);
  assert.equal(tutup.json.data.status, 'SELESAI');

  // Daftar & panel pasien.
  const list = await call('GET', '/rehab-medik/program?q=PASIEN%20KFR%20UJI');
  assert.equal(list.status, 200);
  assert.ok(list.json.data.some((p) => p.id === prog.id));
  const pas = await call('GET', `/rehab-medik/pasien/${ids.pasien}/program`);
  assert.equal(pas.json.data[0].progres.selesai, 4);
  const rek = await call('GET', `/rehab-medik/rekap?dari=2020-01-01&sampai=2099-12-31`);
  assert.equal(rek.status, 200);
});

test('E2E: hentikan program membatalkan sesi terjadwal; program nonaktif tidak bisa diubah', opts, async () => {
  await ready();
  const c = await call('POST', '/rehab-medik/program', {
    kunjungan_id: ids.kunjungan,
    diagnosis_fungsi: 'Gangguan menelan',
    tujuan_jangka_pendek: 'Menelan aman',
    program_terapi: [{ jenis: 'WICARA', modalitas: 'Latihan oral motor' }],
    jumlah_sesi_rencana: 4,
  });
  assert.equal(c.status, 201, JSON.stringify(c.json));
  const id = c.json.data.id;
  const besok = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await call('POST', `/rehab-medik/program/${id}/jadwal`, { tanggal_mulai: besok, hari: [1, 2, 3, 4, 5, 6, 7], jumlah: 2 });
  // Tanpa layanan (program & input) → ditolak jelas.
  const s = (await call('GET', `/rehab-medik/program/${id}`)).json.data.sesi[0];
  const tanpa = await call('POST', `/rehab-medik/sesi/${s.id}/selesai`, { kunjungan_id: ids.kunjungan, tindakan: [{ jenis: 'WICARA', modalitas: 'Oral motor' }] });
  // 422 + error per kolom agar form sesi menandai kolom "Layanan / tarif sesi" (bukan toast umum).
  assert.equal(tanpa.status, 422, JSON.stringify(tanpa.json));
  assert.match(tanpa.json.error.details.layanan_id, /layanan/i);
  const h = await call('POST', `/rehab-medik/program/${id}/hentikan`, { alasan: 'Pasien dirujuk ke RS lain' });
  assert.equal(h.status, 200);
  assert.equal(h.json.data.status, 'DIHENTIKAN');
  assert.ok(h.json.data.sesi.every((x) => x.status === 'BATAL'));
  const u = await call('PATCH', `/rehab-medik/program/${id}`, { edukasi: 'x' });
  assert.equal(u.status, 409);
});
