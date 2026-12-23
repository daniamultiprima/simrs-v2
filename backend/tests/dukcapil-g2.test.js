/**
 * Uji N3-12 — DUKCAPIL BIOMETRIK WAJAH, PEMBACA KTP-el (agen lokal) & QR IKD (migrasi 746).
 *
 *  Murni : urai QR IKD (JSON / kunci-nilai / token / rusak), normalisasi KTP-el → form pasien,
 *          tanda tangan HMAC agen (+ kedaluwarsa), tafsir skor wajah (skala, ambang, keputusan
 *          layanan, tidak ditemukan), dekode foto (magic bytes, ukuran).
 *  API   : integrasi nonaktif → 503; izin → 403; verifikasi wajah lewat layanan tiruan (COCOK /
 *          TIDAK_COCOK / TIDAK_DITEMUKAN), foto TIDAK tersimpan bawaan & tidak dikirim ke log;
 *          simpan foto hanya bila dikonfigurasi + dasar pemrosesan, lihat/hapus foto, retensi otomatis;
 *          verifikasi via NIK (sebelum pasien disimpan) tertaut ke riwayat pasien lewat HMAC NIK;
 *          KTP-el lewat agen WebSocket tiruan (tanda tangan sah / dipalsukan / tanpa chip);
 *          QR IKD mode LOKAL & LAYANAN; konfigurasi klien tanpa rahasia.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/dukcapil-g2.test.js
 * Dilewati bila DB tidak terjangkau atau DB_PORT=3306.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const I = await import('../src/modules/dukcapil/identitas.js');
const W = await import('../src/modules/dukcapil/wajah.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM dukcapil_verifikasi_wajah LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 746 tidak tersedia' };

const T = Date.now().toString(36).slice(-6).toUpperCase();
const ids = { peran: [], pengguna: [], pasien: [] };
const cookies = {};
const KODE = ['DUKCAPIL_FACE', 'EKTP_PEMBACA', 'DUKCAPIL_IKD'];
const lama = {};
let server;
let base;
let siap = null;
let layanan;
let agen;
let nikPasien;
let nikBaru;

/** JPEG palsu tapi bermagic sah (FFD8FF) sebesar n byte. */
const jpeg = (n = 4096) => {
  const b = Buffer.alloc(n, 7);
  b[0] = 0xff;
  b[1] = 0xd8;
  b[2] = 0xff;
  return `data:image/jpeg;base64,${b.toString('base64')}`;
};
const nikAcak = () => `317401410190${String(1000 + Math.floor(Math.random() * 8999))}`;

// =============================================================================
// MURNI
// =============================================================================
test('QR IKD: JSON, kunci-nilai, token, dan isi tidak dikenali', () => {
  const j = I.uraiQrIkd(JSON.stringify({ data: { NIK: '3174014101900001', NAMA_LGKP: 'SITI', TGL_LHR: '01-01-1990' } }));
  assert.equal(j.jenis, 'DATA');
  assert.equal(j.kanonik.nik, '3174014101900001');
  assert.equal(j.kanonik.nama, 'SITI');
  const kv = I.uraiQrIkd('NIK: 3174014101900001\nNama: Siti\nTanggal Lahir: 01-01-1990\nJenis Kelamin: PEREMPUAN');
  assert.equal(kv.jenis, 'DATA');
  assert.equal(kv.kanonik.tanggal_lahir, '01-01-1990');
  assert.equal(I.uraiQrIkd('eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl').jenis, 'TOKEN');
  assert.equal(I.uraiQrIkd('{rusak').jenis, 'TIDAK_DIKENALI');
  assert.equal(I.uraiQrIkd(JSON.stringify({ nama: 'tanpa nik' })).jenis, 'TIDAK_DIKENALI');
  assert.equal(I.uraiQrIkd('halo dunia').jenis, 'TIDAK_DIKENALI');
  assert.equal(I.uraiQrIkd('x'.repeat(5000)).jenis, 'TIDAK_DIKENALI');
});

test('Normalisasi KTP-el → form pasien (kode referensi, RT/RW, tanggal, NIK tidak sah)', () => {
  const h = I.keFormPasien(I.kanonik({ NIK: '3174014101900001', NAMA_LGKP: 'SITI', TGL_LHR: '01-01-1990', JENIS_KLMIN: 'PEREMPUAN', AGAMA: 'KATHOLIK', STATUS_KAWIN: 'KAWIN TERCATAT', JENIS_PKRJN: 'BELUM/TIDAK BEKERJA', GOL_DARAH: 'AB-', NO_RT: '5', NO_RW: '12' }));
  assert.deepEqual(h.galat, {});
  assert.equal(h.data.tanggal_lahir, '1990-01-01');
  assert.equal(h.data.jenis_kelamin, 'P');
  assert.equal(h.data.agama, 'KATOLIK');
  assert.equal(h.data.status_kawin, 'KAWIN');
  assert.equal(h.data.pekerjaan, 'TIDAK_BEKERJA');
  assert.equal(h.data.golongan_darah, 'AB');
  assert.equal(h.data.rhesus, '-');
  assert.equal(h.data.rt, '005');
  assert.equal(h.data.rw, '012');
  assert.deepEqual(h.peringatan, []);
  // JK tidak sesuai NIK (digit tanggal > 40 = perempuan) → peringatan, bukan galat.
  const beda = I.keFormPasien({ nik: '3174014101900001', jenis_kelamin: 'LAKI-LAKI' });
  assert.ok(beda.peringatan.some((p) => /Jenis kelamin/.test(p)));
  assert.ok(I.keFormPasien({ nik: '1234' }).galat.nik);
  assert.ok(I.keFormPasien({ nama: 'X' }).galat.nik);
  assert.equal(I.tanggalIso('31-02-1990'), null);
  assert.equal(I.tanggalIso('01-01-2999'), null);
  assert.equal(I.normWilayah('KOTA ADM. JAKARTA SELATAN'), I.normWilayah('Kota Administrasi Jakarta Selatan'));
});

test('Tanda tangan agen KTP-el: sah, dipalsukan, kedaluwarsa, tanpa tanda tangan', () => {
  const data = { nik: '3174014101900001', nama: 'SITI' };
  const waktu = Date.now();
  const ttd = I.tandaTanganAgen('kunci', { waktu, verifikasi_chip: true, data: { nama: 'SITI', nik: '3174014101900001' } });
  assert.equal(I.periksaTandaTangan('kunci', { waktu, verifikasi_chip: true, data, tanda_tangan: ttd }), null, 'urutan kunci tidak berpengaruh');
  assert.match(I.periksaTandaTangan('kunci', { waktu, verifikasi_chip: true, data: { ...data, nama: 'BUDI' }, tanda_tangan: ttd }), /tidak cocok/);
  assert.match(I.periksaTandaTangan('kunci', { waktu, verifikasi_chip: false, data, tanda_tangan: ttd }), /tidak cocok/);
  assert.match(I.periksaTandaTangan('kunci', { waktu: waktu - 300_000, verifikasi_chip: true, data, tanda_tangan: ttd }), /kedaluwarsa/);
  assert.match(I.periksaTandaTangan('kunci', { waktu, verifikasi_chip: true, data, tanda_tangan: undefined }), /tidak bertanda tangan/);
});

test('Tafsir skor wajah: skala, ambang, keputusan layanan, tidak ditemukan, galat', () => {
  const cfg = (k = {}) => ({ konfigurasi: { resp_skor: 'content.0.score', resp_galat: 'message', skor_maks: 1, ambang_skor: 75, ...k } });
  assert.deepEqual(W.tafsirkanWajah({ content: [{ score: 0.9 }] }, {}, cfg()), { hasil: 'COCOK', skor: 90, pesan: null });
  assert.equal(W.tafsirkanWajah({ content: [{ score: '0.7' }] }, {}, cfg()).hasil, 'TIDAK_COCOK');
  assert.equal(W.tafsirkanWajah({ content: [{ score: 0.75 }] }, {}, cfg()).hasil, 'COCOK', 'tepat di ambang = cocok');
  // Layanan menyatakan tidak cocok walau skor tinggi → tidak cocok.
  assert.equal(W.tafsirkanWajah({ content: [{ score: 0.99, m: 'NOT MATCH' }] }, {}, cfg({ resp_cocok: 'content.0.m' })).hasil, 'TIDAK_COCOK');
  assert.equal(W.tafsirkanWajah({ message: 'NIK tidak ditemukan' }, {}, cfg()).hasil, 'TIDAK_DITEMUKAN');
  assert.equal(W.tafsirkanWajah({ message: 'Kuota habis' }, {}, cfg()).hasil, 'GAGAL', 'galat layanan BUKAN tidak ditemukan');
  assert.equal(W.tafsirkanWajah({ message: 'x' }, { httpOk: false, httpStatus: 500 }, cfg()).hasil, 'GAGAL');
  assert.equal(W.tafsirkanWajah({ content: [{ score: 150 }] }, {}, cfg({ skor_maks: 100 })).skor, 100, 'skor dibatasi 0–100');
});

test('Dekode foto: magic bytes, ukuran minimum & maksimum', () => {
  assert.equal(W.dekodeFoto(jpeg(), 1024).mime, 'image/jpeg');
  assert.equal(W.dekodeFoto(jpeg().split(',')[1], 1024).mime, 'image/jpeg', 'base64 polos dikenali dari magic');
  const palsu = `data:image/png;base64,${Buffer.alloc(4096, 1).toString('base64')}`;
  assert.throws(() => W.dekodeFoto(palsu, 1024), (e) => e.status === 422);
  assert.throws(() => W.dekodeFoto(jpeg(500), 1024), (e) => e.status === 422 && /kecil/.test(e.details.foto));
  assert.throws(() => W.dekodeFoto(jpeg(60 * 1024), 50), (e) => e.status === 422 && /besar/.test(e.details.foto));
  assert.throws(() => W.dekodeFoto('bukan base64 !!', 1024), (e) => e.status === 422);
});

// =============================================================================
// API
// =============================================================================
async function buatPengguna(nama, izin) {
  const p = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`UJDK_${nama}_${T}`.toUpperCase(), `Uji DK ${nama} ${T}`, JSON.stringify(izin)]);
  ids.peran.push(p.insertId);
  const r = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`ujdk.${nama}.${T}`.toLowerCase(), `Uji DK ${nama}`, p.insertId]);
  ids.pengguna.push(r.insertId);
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE id = ?', [r.insertId]);
  cookies[nama] = `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}
async function call(siapa, method, p, body) {
  const res = await fetch(base + p, {
    method,
    headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa], ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const teks = await res.text();
  let json = null;
  try {
    json = JSON.parse(teks);
  } catch {
    json = null;
  }
  return { status: res.status, json, teks, type: res.headers.get('content-type') };
}
async function aturIntegrasi(kode, aktif, konfigurasi = {}, rahasia = {}) {
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = VALUES(aktif), mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [kode, aktif ? 1 : 0, JSON.stringify(konfigurasi), Object.keys(rahasia).length ? encryptSecret(rahasia) : null],
  );
  invalidateIntegrasi(kode);
}

function persiapan() {
  siap ??= (async () => {
    for (const k of KODE) lama[k] = await queryOne('SELECT * FROM integrasi WHERE kode = ?', [k]);
    const { createApp } = await import('../src/app.js');
    await buatPengguna('petugas', ['pasien.lihat', 'pasien.tambah', 'dukcapil.wajah', 'dukcapil.identitas', 'dukcapil.kelola']);
    await buatPengguna('tanpa', ['dashboard.lihat']);
    for (let i = 0; i < 20 && !nikPasien; i++) {
      const n = nikAcak();
      if (!(await queryOne('SELECT id FROM pasien WHERE nik = ?', [n]))) nikPasien = n;
    }
    for (let i = 0; i < 20 && !nikBaru; i++) {
      const n = nikAcak();
      if (n !== nikPasien && !(await queryOne('SELECT id FROM pasien WHERE nik = ?', [n]))) nikBaru = n;
    }
    const p = await query("INSERT INTO pasien (no_rm, nik, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, ?, 'P', '1990-01-01')", [`UJDK${T}`, nikPasien, `Uji Dukcapil ${T}`]);
    ids.pasien.push(p.insertId);
    const { layananDukcapilTiruan } = await import('../scripts/mock-integrasi/g2-dukcapil-tiruan.js');
    layanan = await layananDukcapilTiruan({ skor: { [nikPasien]: 92.5, [nikBaru]: 88 } });
    for (const k of KODE) await query('DELETE FROM integrasi WHERE kode = ?', [k]);
    (await import('../src/core/integrasi.js')).invalidateIntegrasi();
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  })();
  return siap;
}
const cfgWajah = (k = {}) => ({ base_url: layanan.url, path_verifikasi: '/face/verify', auth: 'BEARER', resp_skor: 'score', resp_cocok: 'match', resp_galat: 'message', skor_maks: 100, ambang_skor: 80, ...k });

test('Integrasi nonaktif → 503 INTEGRASI_NONAKTIF; tanpa izin → 403', opts, async () => {
  await persiapan();
  const pid = ids.pasien[0];
  const r = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: true });
  assert.equal(r.status, 503, r.teks);
  assert.equal(r.json.error.code, 'INTEGRASI_NONAKTIF');
  assert.equal((await call('petugas', 'POST', '/dukcapil/identitas/ikd', { qr: '{"nik":"3174014101900001"}' })).status, 503);
  assert.equal((await call('petugas', 'POST', '/dukcapil/identitas/ektp', { data: { nik: '3174014101900001' } })).status, 503);
  assert.equal((await call('tanpa', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: true })).status, 403);
  assert.equal((await call('tanpa', 'GET', `/dukcapil/wajah/riwayat/${pid}`)).status, 403);
  assert.equal((await call('tanpa', 'POST', '/dukcapil/identitas/ikd', { qr: 'x' })).status, 403);
  assert.equal((await call('tanpa', 'GET', '/dukcapil/klien')).status, 403);
  const k = await call('petugas', 'GET', '/dukcapil/klien');
  assert.equal(k.status, 200);
  assert.equal(k.json.data.wajah.aktif, false);
  assert.equal(k.json.data.ektp.agen_url, null);
});

test('Verifikasi wajah: COCOK / TIDAK_COCOK / TIDAK_DITEMUKAN, foto tidak disimpan bawaan, validasi 422', opts, async () => {
  await persiapan();
  const pid = ids.pasien[0];
  await aturIntegrasi('DUKCAPIL_FACE', true, cfgWajah(), { token: 'tiruan-face' });
  const r = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: true, persetujuan_oleh: 'PASIEN' });
  assert.equal(r.status, 200, r.teks);
  assert.equal(r.json.data.hasil, 'COCOK');
  assert.equal(r.json.data.skor, 92.5);
  assert.equal(r.json.data.foto_disimpan, false);
  const row = await queryOne('SELECT * FROM dukcapil_verifikasi_wajah WHERE id = ?', [r.json.data.id]);
  assert.equal(row.foto_disimpan, 0);
  assert.equal(row.lampiran_id, null);
  assert.notEqual(row.nik_hash, nikPasien);
  assert.equal(row.nik_hash.length, 64);
  assert.equal((await queryOne("SELECT COUNT(*) AS n FROM lampiran WHERE entitas = 'dukcapil_wajah' AND entitas_id = ?", [row.id])).n, 0);
  // Foto sampai ke layanan, tetapi log integrasi tidak memuat foto/NIK.
  const rek = layanan.rekaman.at(-1);
  assert.equal(rek.auth, true);
  assert.equal(rek.foto_byte, 4096);
  const log = await queryOne("SELECT request, response FROM integrasi_log WHERE kode = 'DUKCAPIL_FACE' ORDER BY id DESC LIMIT 1");
  assert.ok(!JSON.stringify(log).includes(nikPasien), 'NIK tidak tercatat di log');
  assert.ok(!JSON.stringify(log).includes(jpeg().slice(30, 80)), 'foto tidak tercatat di log');

  layanan.opsi.skor[nikPasien] = 60;
  const tc = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: true });
  assert.equal(tc.json.data.hasil, 'TIDAK_COCOK');
  layanan.opsi.skor[nikPasien] = 92.5;

  // Ambang lebih tinggi dari skor → tidak cocok walau layanan "match".
  await aturIntegrasi('DUKCAPIL_FACE', true, cfgWajah({ ambang_skor: 95 }), { token: 'tiruan-face' });
  assert.equal((await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: true })).json.data.hasil, 'TIDAK_COCOK');
  await aturIntegrasi('DUKCAPIL_FACE', true, cfgWajah(), { token: 'tiruan-face' });

  const nf = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { nik: '3174014101909999', foto: jpeg(), persetujuan: true });
  assert.equal(nf.status, 200, nf.teks);
  assert.equal(nf.json.data.hasil, 'TIDAK_DITEMUKAN');

  // Validasi 422.
  const v1 = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: false });
  assert.equal(v1.status, 422);
  assert.ok(v1.json.error.details.persetujuan);
  const v2 = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: `data:image/png;base64,${Buffer.alloc(4096, 3).toString('base64')}`, persetujuan: true });
  assert.equal(v2.status, 422);
  assert.ok(v2.json.error.details.foto);
  const v3 = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, nik: nikPasien, foto: jpeg(), persetujuan: true });
  assert.equal(v3.status, 422, 'pasien_id DAN nik sekaligus ditolak');
  const v4 = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: true, persetujuan_oleh: 'WALI' });
  assert.ok(v4.json.error.details.nama_wali);
  const v5 = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: true, simpan_foto: true, dasar_penyimpanan: 'Bukti verifikasi klaim' });
  assert.equal(v5.status, 422, 'penyimpanan belum diizinkan konfigurasi');
  assert.ok(v5.json.error.details.simpan_foto);
  await aturIntegrasi('DUKCAPIL_FACE', true, cfgWajah({ maks_kb: 50 }), { token: 'tiruan-face' });
  const v6 = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(60 * 1024), persetujuan: true });
  assert.equal(v6.status, 422);
  assert.match(v6.json.error.details.foto, /besar/);
  assert.equal((await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: 999999999, foto: jpeg(), persetujuan: true })).status, 404);
});

test('Simpan foto hanya bila dikonfigurasi + dasar; lihat, hapus, retensi otomatis; riwayat via HMAC NIK', opts, async () => {
  await persiapan();
  const pid = ids.pasien[0];
  await aturIntegrasi('DUKCAPIL_FACE', true, cfgWajah({ simpan_foto: true, retensi_hari: 7 }), { token: 'tiruan-face' });
  const pendek = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: true, simpan_foto: true, dasar_penyimpanan: 'klaim' });
  assert.equal(pendek.status, 422);
  assert.ok(pendek.json.error.details.dasar_penyimpanan);
  const tanpaPasien = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { nik: nikBaru, foto: jpeg(), persetujuan: true, simpan_foto: true, dasar_penyimpanan: 'Bukti verifikasi identitas klaim' });
  assert.equal(tanpaPasien.status, 422);

  const s = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: true, persetujuan_oleh: 'WALI', nama_wali: 'Ibu Uji', simpan_foto: true, dasar_penyimpanan: 'Bukti verifikasi identitas untuk klaim asuransi' });
  assert.equal(s.status, 200, s.teks);
  assert.equal(s.json.data.foto_disimpan, true);
  assert.ok(s.json.data.retensi_sampai);
  const row = await queryOne('SELECT * FROM dukcapil_verifikasi_wajah WHERE id = ?', [s.json.data.id]);
  const l = await queryOne('SELECT * FROM lampiran WHERE id = ?', [row.lampiran_id]);
  assert.equal(l.entitas, 'dukcapil_wajah');
  const berkas = path.resolve(env.UPLOAD_DIR, 'private', l.path);
  assert.ok(fs.existsSync(berkas));
  // Lampiran umum TIDAK bisa membuka foto biometrik.
  assert.notEqual((await call('petugas', 'GET', `/lampiran/${l.id}`)).status, 200);
  const foto = await call('petugas', 'GET', `/dukcapil/wajah/${row.id}/foto`);
  assert.equal(foto.status, 200);
  assert.equal(foto.type, 'image/jpeg');
  assert.equal((await call('tanpa', 'GET', `/dukcapil/wajah/${row.id}/foto`)).status, 403);
  assert.equal((await call('petugas', 'DELETE', `/dukcapil/wajah/${row.id}/foto`, { alasan: 'x' })).status, 422);
  const hapus = await call('petugas', 'DELETE', `/dukcapil/wajah/${row.id}/foto`, { alasan: 'Permintaan pasien (hak hapus PDP)' });
  assert.equal(hapus.status, 200, hapus.teks);
  assert.ok(!fs.existsSync(berkas), 'berkas fisik terhapus');
  assert.equal((await call('petugas', 'DELETE', `/dukcapil/wajah/${row.id}/foto`, { alasan: 'Permintaan pasien ulang' })).status, 409);
  assert.equal((await call('petugas', 'GET', `/dukcapil/wajah/${row.id}/foto`)).status, 409);

  // Retensi otomatis.
  const s2 = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { pasien_id: pid, foto: jpeg(), persetujuan: true, simpan_foto: true, dasar_penyimpanan: 'Bukti verifikasi identitas untuk klaim asuransi' });
  const row2 = await queryOne('SELECT v.*, l.path FROM dukcapil_verifikasi_wajah v JOIN lampiran l ON l.id = v.lampiran_id WHERE v.id = ?', [s2.json.data.id]);
  await query('UPDATE dukcapil_verifikasi_wajah SET retensi_sampai = DATE_SUB(CURDATE(), INTERVAL 1 DAY) WHERE id = ?', [row2.id]);
  assert.ok((await W.hapusFotoKedaluwarsa()) >= 1);
  assert.ok(!fs.existsSync(path.resolve(env.UPLOAD_DIR, 'private', row2.path)));
  assert.ok((await queryOne('SELECT foto_dihapus_at FROM dukcapil_verifikasi_wajah WHERE id = ?', [row2.id])).foto_dihapus_at);

  // Verifikasi lewat NIK sebelum pasien disimpan → muncul di riwayat pasien ber-NIK sama.
  const pra = await call('petugas', 'POST', '/dukcapil/wajah/verifikasi', { nik: nikBaru, foto: jpeg(), persetujuan: true });
  assert.equal(pra.json.data.hasil, 'COCOK');
  const p2 = await query("INSERT INTO pasien (no_rm, nik, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, ?, 'P', '1990-01-01')", [`UJDK${T}B`, nikBaru, `Uji Dukcapil B ${T}`]);
  ids.pasien.push(p2.insertId);
  const rw = await call('petugas', 'GET', `/dukcapil/wajah/riwayat/${p2.insertId}`);
  assert.equal(rw.status, 200);
  assert.ok(rw.json.data.some((x) => x.id === pra.json.data.id));
  assert.ok(rw.json.data.every((x) => !('foto_hash' in x) && !('nik_hash' in x)));
  const rw1 = await call('petugas', 'GET', `/dukcapil/wajah/riwayat/${pid}`);
  const item = rw1.json.data.find((x) => x.id === row.id);
  assert.equal(item.foto_tersedia, false);
  assert.equal(item.persetujuan_oleh, 'WALI');
});

async function bacaAgen(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const t = setTimeout(() => reject(new Error('agen tidak menjawab')), 5000);
    ws.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.tipe === 'halo') ws.send(JSON.stringify({ tipe: 'baca', id: 'u1' }));
      if (m.tipe === 'hasil' || m.tipe === 'galat') {
        clearTimeout(t);
        ws.close();
        resolve(m);
      }
    };
    ws.onerror = () => reject(new Error('gagal terhubung ke agen'));
  });
}

test('KTP-el lewat agen WebSocket: tanda tangan sah, dipalsukan, tanpa chip; wilayah & referensi terisi', opts, async () => {
  await persiapan();
  const { agenEktpTiruan } = await import('../scripts/mock-integrasi/g2-ektp-agen-tiruan.js');
  agen = await agenEktpTiruan({ kunci: 'kunci-agen-uji' });
  await aturIntegrasi('EKTP_PEMBACA', true, { agen_url: agen.url, wajib_verifikasi_chip: true }, { kunci_agen: 'kunci-agen-uji' });
  const k = await call('petugas', 'GET', '/dukcapil/klien');
  assert.equal(k.json.data.ektp.aktif, true);
  assert.equal(k.json.data.ektp.agen_url, agen.url);
  assert.ok(!/kunci-agen-uji|tiruan-face/.test(k.teks), 'rahasia tidak dikirim ke browser');

  const m = await bacaAgen(agen.url);
  assert.equal(m.tipe, 'hasil');
  const r = await call('petugas', 'POST', '/dukcapil/identitas/ektp', { data: m.data, waktu: m.waktu, verifikasi_chip: m.verifikasi_chip, tanda_tangan: m.tanda_tangan, perangkat: 'Uji' });
  assert.equal(r.status, 200, r.teks);
  assert.equal(r.json.data.data.nik, '3174014101900001');
  assert.equal(r.json.data.data.jenis_kelamin, 'P');
  assert.equal(r.json.data.data.tanggal_lahir, '1990-01-01');
  assert.equal(r.json.data.data.agama, 'ISLAM');
  assert.equal(r.json.data.terverifikasi, true);
  const kel = await queryOne("SELECT w4.kode FROM wilayah w4 JOIN wilayah w3 ON w3.kode = w4.induk_kode WHERE w4.level = 4 AND w4.nama = 'Tebet Timur' AND w3.nama = 'Tebet'");
  if (kel) assert.equal(r.json.data.data.kelurahan_kode, kel.kode, 'kelurahan dari nama wilayah KTP-el');
  const jejak = await queryOne('SELECT * FROM dukcapil_baca_identitas WHERE pengguna_id = ? ORDER BY id DESC LIMIT 1', [ids.pengguna[0]]);
  assert.equal(jejak.hasil, 'BERHASIL');
  assert.equal(jejak.tanda_tangan_valid, 1);
  assert.ok(!JSON.stringify(jejak).includes('SITI'), 'data balikan tidak disimpan');

  const palsu = await call('petugas', 'POST', '/dukcapil/identitas/ektp', { data: { ...m.data, nama: 'ORANG LAIN' }, waktu: m.waktu, verifikasi_chip: true, tanda_tangan: m.tanda_tangan });
  assert.equal(palsu.status, 422);
  assert.ok(palsu.json.error.details.tanda_tangan);
  const tanpaTtd = await call('petugas', 'POST', '/dukcapil/identitas/ektp', { data: m.data, verifikasi_chip: true });
  assert.equal(tanpaTtd.status, 422);

  // Tanpa kunci agen, tetapi wajib chip → data tanpa verifikasi chip ditolak.
  await aturIntegrasi('EKTP_PEMBACA', true, { agen_url: agen.url, wajib_verifikasi_chip: true }, {});
  const tanpaChip = await call('petugas', 'POST', '/dukcapil/identitas/ektp', { data: m.data, verifikasi_chip: false });
  assert.equal(tanpaChip.status, 422);
  assert.ok(tanpaChip.json.error.details.verifikasi_chip);
  const nikSalah = await call('petugas', 'POST', '/dukcapil/identitas/ektp', { data: { ...m.data, nik: '1234567890123456' }, verifikasi_chip: true });
  assert.equal(nikSalah.status, 422);
  assert.ok(nikSalah.json.error.details.nik);
  // URL agen tidak sah (ws:// ke host jaringan) → klien melihat nonaktif + pesan.
  await aturIntegrasi('EKTP_PEMBACA', true, { agen_url: 'ws://10.1.2.3:9733/ektp' }, {});
  const k2 = await call('petugas', 'GET', '/dukcapil/klien');
  assert.equal(k2.json.data.ektp.aktif, false);
  assert.ok(k2.json.data.ektp.pesan);
});

test('QR IKD: mode LOKAL (belum terverifikasi) & LAYANAN (server tiruan)', opts, async () => {
  await persiapan();
  await aturIntegrasi('DUKCAPIL_IKD', true, { mode_ikd: 'LOKAL' }, {});
  const r = await call('petugas', 'POST', '/dukcapil/identitas/ikd', { qr: JSON.stringify({ NIK: '3174014101900001', NAMA_LGKP: 'SITI', TGL_LHR: '01-01-1990', JENIS_KLMIN: 'PEREMPUAN' }) });
  assert.equal(r.status, 200, r.teks);
  assert.equal(r.json.data.terverifikasi, false);
  assert.equal(r.json.data.data.nama, 'SITI');
  const tok = await call('petugas', 'POST', '/dukcapil/identitas/ikd', { qr: 'IKD-TOKEN-TIRUAN-0001' });
  assert.equal(tok.status, 422);
  assert.match(tok.json.error.details.qr, /LAYANAN/);
  assert.equal((await call('petugas', 'POST', '/dukcapil/identitas/ikd', { qr: '' })).status, 422);

  layanan.opsi.ikd['IKD-TOKEN-TIRUAN-0001'] = { NIK: '3174014101900001', NAMA_LGKP: 'SITI LAYANAN', TGL_LHR: '01-01-1990', JENIS_KLMIN: 'PEREMPUAN' };
  await aturIntegrasi('DUKCAPIL_IKD', true, { mode_ikd: 'LAYANAN', base_url: layanan.url, path_verifikasi: '/ikd/verify', auth: 'BEARER', field_qr: 'qr', resp_data: 'data' }, { token: 'tiruan-face' });
  const l = await call('petugas', 'POST', '/dukcapil/identitas/ikd', { qr: 'IKD-TOKEN-TIRUAN-0001' });
  assert.equal(l.status, 200, l.teks);
  assert.equal(l.json.data.terverifikasi, true);
  assert.equal(l.json.data.data.nama, 'SITI LAYANAN');
  const salah = await call('petugas', 'POST', '/dukcapil/identitas/ikd', { qr: 'IKD-TOKEN-TIDAK-ADA-999' });
  assert.equal(salah.status, 422);
  assert.equal(salah.json.error.code, 'IKD_DITOLAK');
});

after(async () => {
  const hapus = async (sql, p) => {
    try {
      await query(sql, p);
    } catch {
      /* data uji yang masih dirujuk dibiarkan */
    }
  };
  if (dbOk && siap) {
    const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
    for (const k of KODE) {
      await hapus('DELETE FROM integrasi WHERE kode = ?', [k]);
      const r = lama[k];
      if (r) await hapus('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [k, r.aktif, r.mode, JSON.stringify(r.konfigurasi ?? {}), r.rahasia]);
      invalidateIntegrasi(k);
    }
    if (ids.pengguna.length) {
      const fotos = await query("SELECT l.id, l.path FROM lampiran l JOIN dukcapil_verifikasi_wajah v ON v.lampiran_id = l.id WHERE v.pengguna_id IN (?)", [ids.pengguna]).catch(() => []);
      for (const f of fotos) fs.rmSync(path.resolve(env.UPLOAD_DIR, 'private', f.path), { force: true });
      await hapus('DELETE FROM dukcapil_verifikasi_wajah WHERE pengguna_id IN (?)', [ids.pengguna]);
      if (fotos.length) await hapus('DELETE FROM lampiran WHERE id IN (?)', [fotos.map((f) => f.id)]);
      await hapus('DELETE FROM dukcapil_baca_identitas WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus("DELETE FROM integrasi_log WHERE kode IN ('DUKCAPIL_FACE','DUKCAPIL_IKD') AND pengguna_id IN (?)", [ids.pengguna]);
      await hapus('DELETE FROM akses_rm_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM audit_log WHERE pengguna_id IN (?)', [ids.pengguna]);
      await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
    }
    if (ids.pasien.length) await hapus('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
    if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
  }
  await agen?.tutup();
  await layanan?.tutup();
  server?.close();
  await pool.end();
});
