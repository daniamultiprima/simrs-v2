/**
 * KLAIM ELEKTRONIK JKN (Analisis Gap 2026 — P1-01 berkas E-Klaim, P1-02 TTE resume, P1-12 gerbang
 * biometrik SEP, P2-06 selisih naik kelas).
 *
 *   DB_PORT=3307 DB_NAME=gap_a_test UPLOAD_DIR=<folder uji> node --test tests/klaim-elektronik.test.js
 *
 * 1. Fungsi murni: PDF server (struktur xref valid, multi halaman, WinAnsi), hitung selisih naik kelas
 *    (PMK 3/2023), tarif_alt / add_payment_amt, payload set_claim_data naik kelas (5 parameter, E2064),
 *    validator server tiruan (file_upload base64, file_class), aturan gerbang biometrik.
 * 2. E2E (DB uji + server tiruan sebagai proses anak; dilewati bila DB tidak terjangkau):
 *    SEP RI diblokir tanpa biometrik → terbit dengan pengecualian beralasan → laporan kepatuhan;
 *    naik kelas VIP → grouping E-Klaim (add_payment_amt) → terapkan ke tagihan; bangkitkan berkas
 *    (resume, ruang rawat, tagihan, identitas, SEP) → file_upload (1 gagal E2037 → antrean ulang
 *    file_delete + unggah ulang) → file_get → get_claim_status; gerbang claim_final (TTE & berkas
 *    WAJIB) → TTE resume satu klik DPJP (passphrase salah lalu benar; tidak pernah tercatat) → resume
 *    ber-TTE menggantikan berkas lama (file_delete) → unggah → final → claim_print. Izin ditolak (403),
 *    validasi (400), dan semua permintaan ke server tiruan tanpa pelanggaran format.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

process.env.NODE_ENV = 'test';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { PdfSederhana, keWinAnsi, pecahBaris } = await import('../src/core/pdf-sederhana.js');
const NK = await import('../src/modules/klaim-elektronik/naik-kelas.js');
const BIO = await import('../src/modules/sep-biometrik/biometrik.service.js');
const PL = await import('../src/modules/bpjs/bpjs.payload.js');
const V = await import('../scripts/mock-integrasi/validasi.js');

// =============================================================================
// 1. Fungsi murni
// =============================================================================
test('PDF server: struktur valid (startxref → xref, offset objek tepat), multi halaman, escape WinAnsi', () => {
  const p = new PdfSederhana({ kop: { nama: 'RS Uji', alamat: 'Jl. (Uji) \\ No. 1' }, judul: 'RESUME MEDIS', nomor: 'RI-1', kaki: 'uji' });
  p.kv([['Nama', 'BUDI — SANTOSO'], ['Suhu', '38 °C ≥ normal']], { kolom: 2 });
  p.tabel({ kolom: [{ judul: 'A', lebar: 2 }, { judul: 'B', lebar: 1, rata: 'kanan' }], baris: Array.from({ length: 80 }, (_, i) => [`baris ${i}`, String(i)]) });
  const buf = p.selesai();
  const s = buf.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
  const sx = Number(/startxref\n(\d+)\n%%EOF/.exec(s)[1]);
  assert.equal(s.slice(sx, sx + 4), 'xref');
  const offs = [...s.slice(sx).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offs.forEach((o, i) => assert.equal(s.slice(o, o + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`, `offset objek ${i + 1}`));
  assert.ok(Number(/\/Count (\d+)/.exec(s)[1]) >= 2, 'tabel panjang pindah halaman');
  // Isi halaman 1 (FlateDecode) memuat em dash sebagai \227 dan kurung di-escape.
  const m = /stream\n([\s\S]*?)\nendstream/.exec(s);
  const isi = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
  assert.match(isi, /BUDI \\227 SANTOSO/);
  assert.match(isi, /Jl\. \\\(Uji\\\) \\\\ No\. 1/);
  assert.deepEqual(keWinAnsi('≥€'), [62, 61, 0x80]);
  assert.ok(pecahBaris('kata '.repeat(60), 200, 9).length > 3);
});

test('Naik kelas (PMK 3/2023 Ps. 48): rumus per hak kelas, batas 75%, hak kelas 3 ditolak', () => {
  const tarif = { kelas_1: 4_731_300, kelas_2: 4_055_400, kelas_3: 3_379_500 };
  assert.deepEqual(NK.hitungSelisihRi({ hak: '2', naik: 'kelas_1', tarif }).selisih, 675_900);
  assert.equal(NK.hitungSelisihRi({ hak: '1', naik: 'vip', tarif, pct: 75 }).selisih, Math.round(0.75 * 4_731_300));
  assert.equal(NK.hitungSelisihRi({ hak: '2', naik: 'vip', tarif, pct: 50 }).selisih, 675_900 + Math.round(0.5 * 4_731_300));
  assert.equal(NK.hitungSelisihRi({ hak: '1', naik: 'vip', tarif, pct: 90 }).selisih, Math.round(0.75 * 4_731_300), 'dipotong ke 75%');
  const k3 = NK.hitungSelisihRi({ hak: '3', naik: 'kelas_2', tarif });
  assert.equal(k3.boleh, false);
  assert.match(k3.alasan, /kelas 3/);
  assert.equal(NK.hitungSelisihRi({ hak: '1', naik: 'kelas_2', tarif }).boleh, false, 'bukan naik kelas');
  assert.equal(NK.hitungSelisihRi({ hak: '2', naik: 'vip', tarif: null }).selisih, null, 'menunggu grouping');
  // tarif_alt & add_payment_amt sesuai contoh Manual E-Klaim 5.8.
  const g = { response: { cbg: { code: 'M-1-04-II' }, add_payment_amt: 18792000 }, tarif_alt: [{ kelas: 'kelas_1', tarif_inacbg: '47119400', tarif_sp: 13099000, tarif_sr: 26197900 }, { kelas: 'kelas_2', tarif_inacbg: '40388100' }] };
  assert.deepEqual(NK.tarifPerKelas(g), { kelas_1: 47119400 + 13099000 + 26197900, kelas_2: 40388100 });
  assert.equal(NK.addPaymentAmt(g), 18792000);
  assert.equal(NK.NAIK_DARI_SEP['2'], 'vip');
});

test('set_claim_data naik kelas: kelima parameter dikirim bersamaan & lolos validator server tiruan', () => {
  const k = { no_sep: 'S1', no_kartu: '0001234567890', waktu_daftar: '2026-11-01 08:00:00', waktu_selesai: '2026-11-04 10:00:00', jenis: 'RI', kelas_bpjs: '2', dokter_nama: 'dr. A' };
  const tanpa = PL.eklaimClaimData(k, { diagnosa: [{ kode: 'A09', tipe: 'PRIMER' }], prosedur: [] }, {}, {});
  assert.equal(tanpa.upgrade_class_ind, '0');
  assert.deepEqual(V.cekEklaim('set_claim_data', {}, tanpa), []);
  const naik = PL.eklaimClaimData({ ...k, naik_kelas: 'vip', naik_kelas_los: 3, naik_kelas_payor: 'peserta', naik_kelas_pct: 50 }, { diagnosa: [{ kode: 'A09', tipe: 'PRIMER' }], prosedur: [] }, {}, {});
  assert.equal(naik.upgrade_class_ind, '1');
  assert.equal(naik.upgrade_class_payor, 'peserta');
  assert.equal(naik.add_payment_pct, '50');
  assert.deepEqual(V.cekEklaim('set_claim_data', {}, naik), []);
  const k1 = PL.eklaimClaimData({ ...k, naik_kelas: 'kelas_1', naik_kelas_los: 2, naik_kelas_pct: 40 }, { diagnosa: [], prosedur: [] }, {}, {});
  assert.equal(k1.add_payment_pct, '0', '% hanya untuk VIP/VVIP');
  assert.ok(V.cekEklaim('set_claim_data', {}, { ...naik, upgrade_class_payor: '' }).some((m) => /E2064/.test(m)));
});

test('Validator E-Klaim: file_upload (metadata + base64 PDF), file_delete file_id string, file_class dikenal', () => {
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64');
  assert.deepEqual(V.cekEklaim('file_upload', { method: 'file_upload', nomor_sep: 'S1', file_class: 'resume_medis', file_name: 'resume.pdf' }, pdf), []);
  assert.ok(V.cekEklaim('file_upload', { nomor_sep: 'S1', file_class: 'resumse_medis', file_name: 'a.pdf' }, pdf).some((m) => /file_class/.test(m)));
  assert.ok(V.cekEklaim('file_upload', { nomor_sep: 'S1', file_class: 'tagihan', file_name: 'a.pdf' }, { isi: pdf }).some((m) => /base64/.test(m)));
  assert.ok(V.cekEklaim('file_upload', { nomor_sep: 'S1', file_class: 'tagihan', file_name: 'a.pdf' }, Buffer.from('halo').toString('base64')).some((m) => /bukan PDF/.test(m)));
  assert.ok(V.cekEklaim('file_delete', {}, { nomor_sep: 'S1', file_id: 3 }).some((m) => /string/.test(m)));
  assert.deepEqual(V.cekEklaim('get_claim_status', {}, { nomor_sep: 'S1' }), []);
});

test('Gerbang biometrik: cakupan RI/RJ/poli/umur, keputusan per mode, alasan pengecualian', () => {
  const pg = { ...BIO.DEFAULT, mode: 'BLOKIR', wajib_rj: true, poli_rj: ['MAT'] };
  assert.equal(BIO.wajibBiometrik(pg, { jns: '1', umur: 30 }), true);
  assert.equal(BIO.wajibBiometrik(pg, { jns: '1', umur: 10 }), false, 'di bawah umur minimum');
  assert.equal(BIO.wajibBiometrik(pg, { jns: '2', poli: 'MAT', umur: 40 }), true);
  assert.equal(BIO.wajibBiometrik(pg, { jns: '2', poli: 'INT', umur: 40 }), false, 'poli di luar daftar');
  assert.equal(BIO.wajibBiometrik(pg, { jns: '2', poli: 'IGD', umur: 40 }), false, 'IGD dikecualikan');
  assert.equal(BIO.wajibBiometrik({ ...pg, mode: 'NONAKTIF' }, { jns: '1', umur: 40 }), false);
  assert.equal(BIO.putuskan(pg, { wajib: true, status: 'VALID' }), 'LOLOS');
  assert.equal(BIO.putuskan(pg, { wajib: true, status: 'BELUM' }), 'DIBLOKIR');
  assert.equal(BIO.putuskan({ ...pg, mode: 'PERINGATAN' }, { wajib: true, status: 'GAGAL_CEK' }), 'PERINGATAN');
  assert.equal(BIO.putuskan(pg, { wajib: true, status: 'BELUM', pengecualian: { alasan_kode: 'TIDAK_SADAR' } }), 'PENGECUALIAN');
  assert.throws(() => BIO.cekPengecualian({ alasan_kode: 'LAINNYA', alasan_teks: 'pendek' }), /minimal 10/);
  assert.throws(() => BIO.cekPengecualian({ alasan_kode: 'NGARANG' }), /tidak dikenal/);
});

// =============================================================================
// 2. E2E
// =============================================================================
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
let dbOk = true;
try {
  await pingDatabase();
  await query('SELECT 1 FROM klaim_berkas LIMIT 1');
  await query('SELECT 1 FROM sep_biometrik LIMIT 1');
} catch {
  dbOk = false;
}
const e2e = { skip: dbOk ? false : 'DB uji dengan migrasi 600–602 tidak tersedia' };
const KODES = ['BPJS_VCLAIM', 'EKLAIM', 'TTE'];
const PASS = 'passphrase-UJI-klaim-77';
const T = Date.now().toString().slice(-6);
let mock;
let mockBase;
let server;
let base;
let cookieAdmin;
let cookieLain;
const cadangan = { integrasi: [], pengaturan: [], adminNakes: undefined, signer: null };
const lampiranUji = [];
let adminId;

before(async () => {
  if (!dbOk) return;
  const { env } = await import('../src/config/env.js');
  assert.notEqual(Number(env.DB_PORT), 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  mock = spawn(process.execPath, ['scripts/mock-integrasi/server.js', '--port', '0', '--smtp', '0'], { cwd: ROOT, env: { ...process.env, MOCK_LOG: '' } });
  const port = await new Promise((resolve, reject) => {
    let buf = '';
    const t = setTimeout(() => reject(new Error('server tiruan tidak siap')), 15_000);
    mock.stdout.on('data', (c) => {
      buf += c;
      const m = /SIAP http=(\d+)/.exec(buf);
      if (m) {
        clearTimeout(t);
        resolve(Number(m[1]));
      }
    });
  });
  mockBase = `http://127.0.0.1:${port}`;
  cadangan.integrasi = await query('SELECT kode, aktif, mode, konfigurasi, rahasia FROM integrasi WHERE kode IN (?)', [KODES]);
  cadangan.pengaturan = await query("SELECT kunci, nilai FROM pengaturan WHERE kunci IN ('klaim_elektronik','sep_biometrik')");
  const { encryptSecret } = await import('../src/core/vault.js');
  const simpan = (kode, konf, rah) => query('REPLACE INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, 1, ?, ?, ?)', [kode, 'DEV', JSON.stringify(konf), encryptSecret(rah)]);
  await simpan('BPJS_VCLAIM', { base_url: `${mockBase}/vclaim-rest`, kode_ppk: '0301R001', cons_id: '90001' }, { secret_key: 'tiruan-rahasia-bpjs', user_key: 'tiruan-uk-vclaim' });
  await simpan('EKLAIM', { base_url: `${mockBase}/E-Klaim/ws.php`, coder_nik: '3171011705800001', kode_tarif: 'CS', idrg: false }, { encryption_key: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90' });
  await simpan('TTE', { provider: 'BSRE', base_url: `${mockBase}/tte`, username: 'esign', tampilan: 'invisible' }, { password: 'tiruan-tte' });
  (await import('../src/core/integrasi.js')).invalidateIntegrasi();
  await query("DELETE FROM pengaturan WHERE kunci IN ('klaim_elektronik','sep_biometrik')");

  const jwt = (await import('jsonwebtoken')).default;
  const admin = await queryOne("SELECT id, token_versi, nakes_id FROM pengguna WHERE username = 'admin'");
  adminId = admin.id;
  cadangan.adminNakes = admin.nakes_id;
  cadangan.signer = await queryOne('SELECT * FROM tte_penanda_tangan WHERE pengguna_id = ?', [adminId]);
  cookieAdmin = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  const peranLab = await queryOne("SELECT id FROM peran WHERE kode = 'LAB'");
  const lain = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, 'UJIKE Analis', 'x', ?)", [`ujike${T}`, peranLab.id]);
  cookieLain = `simrs_at=${jwt.sign({ sub: String(lain.insertId), ver: 0, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(async () => {
  try {
    if (dbOk && mock) {
      for (const k of KODES) await query('DELETE FROM integrasi WHERE kode = ?', [k]);
      for (const r of cadangan.integrasi) await query('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [r.kode, r.aktif, r.mode, JSON.stringify(r.konfigurasi ?? {}), r.rahasia]);
      await query("DELETE FROM pengaturan WHERE kunci IN ('klaim_elektronik','sep_biometrik')");
      for (const r of cadangan.pengaturan) await query('INSERT INTO pengaturan (kunci, nilai, is_publik) VALUES (?, ?, 0)', [r.kunci, JSON.stringify(r.nilai)]);
      if (adminId) {
        await query('UPDATE pengguna SET nakes_id = ? WHERE id = ?', [cadangan.adminNakes ?? null, adminId]);
        await query('DELETE FROM tte_penanda_tangan WHERE pengguna_id = ?', [adminId]);
        if (cadangan.signer) await query('INSERT INTO tte_penanda_tangan (pengguna_id, nik, provider, aktif) VALUES (?, ?, ?, ?)', [adminId, cadangan.signer.nik, cadangan.signer.provider, cadangan.signer.aktif]);
      }
      // Berkas fisik uji (PDF berkas klaim & TTE) dihapus dari folder unggahan.
      const { env } = await import('../src/config/env.js');
      const rows = lampiranUji.length ? await query('SELECT path FROM lampiran WHERE id IN (?)', [lampiranUji]) : [];
      for (const l of rows) await fs.rm(path.resolve(env.UPLOAD_DIR, 'private', l.path), { force: true });
      (await import('../src/core/integrasi.js')).invalidateIntegrasi();
    }
  } finally {
    server?.close();
    mock?.kill();
    await pool.end().catch(() => {});
  }
});

const panggil = (cookie) => async (method, p, body) => {
  const r = await fetch(`${base}${p}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') ?? '';
  return { status: r.status, ct, json: ct.includes('json') ? await r.json() : null, buf: ct.includes('json') ? null : Buffer.from(await r.arrayBuffer()) };
};
const api = (...a) => panggil(cookieAdmin)(...a);
const apiLain = (...a) => panggil(cookieLain)(...a);
const rekam = async () => (await (await fetch(`${mockBase}/__log?dari=0`)).json());
const atur = (b) => fetch(`${mockBase}/__atur`, { method: 'POST', body: JSON.stringify(b) });
const tunggu = async (fn, pesan) => {
  for (let i = 0; i < 100; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(pesan);
};
const hariIni = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

/** Data uji: RI JKN hak kelas 2 dirawat di VIP 3 hari, DPJP = akun admin, resume & tagihan. */
async function dataRi() {
  const kelas = Object.fromEntries((await query("SELECT kode, id FROM kelas WHERE kode IN ('VIP','KELAS2','KELAS1')")).map((r) => [r.kode, r.id]));
  const unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'UJIKE Ruang Melati', 'RAWAT_INAP', 'K')", [`UJIKE${T}`])).insertId;
  const kamar = (await query('INSERT INTO kamar (unit_id, kelas_id, kode, nama, tarif_harian) VALUES (?, ?, ?, ?, 750000)', [unit, kelas.VIP, `UJK${T}`, 'Melati VIP'])).insertId;
  const tt = (await query('INSERT INTO tempat_tidur (kamar_id, kode) VALUES (?, ?)', [kamar, 'MLT-1'])).insertId;
  const dokter = (await query("INSERT INTO nakes (kode, nama, profesi, gelar_depan, gelar_belakang) VALUES (?, 'Ratna Kusumawati', 'DOKTER_SPESIALIS', 'dr.', 'Sp.PD')", [`UJIKE${T}`])).insertId;
  await query('UPDATE pengguna SET nakes_id = ? WHERE id = ?', [dokter, adminId]);
  const pj = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' ORDER BY id LIMIT 1");
  const noka = `000${T}${String(Date.now()).slice(-4)}`;
  const pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, nik, no_bpjs, alamat) VALUES (?, 'UJIKE SITI AMINAH', 'P', '1978-04-12', ?, ?, 'Jl. Melati No. 9')", [`K${T}`, `3171015204780${T.slice(-3)}`, noka])).insertId;
  const kid = (
    await query(
      `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, kelas_id, kelas_hak_id, tempat_tidur_id, no_kartu, status, waktu_daftar, waktu_mulai, waktu_selesai, cara_pulang)
       VALUES (?, ?, 'RI', ?, ?, ?, ?, ?, ?, ?, 'SELESAI', NOW() - INTERVAL 3 DAY, NOW() - INTERVAL 3 DAY, NOW() - INTERVAL 1 HOUR, 'ATAS_PERSETUJUAN')`,
      [`RI-UJIKE-${T}`, pasien, unit, dokter, pj.id, kelas.VIP, kelas.KELAS2, tt, noka],
    )
  ).insertId;
  await query('INSERT INTO kunjungan_bed (kunjungan_id, tempat_tidur_id, kelas_id, tarif_harian, masuk_at, keluar_at) VALUES (?, ?, ?, 750000, NOW() - INTERVAL 3 DAY, NOW() - INTERVAL 1 HOUR)', [kid, tt, kelas.VIP]);
  await query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe) VALUES (?, 'A09', 'PRIMER')", [kid]);
  const tpl = await queryOne("SELECT id, versi FROM form_template WHERE kode = 'RESUME_MEDIS'");
  await query('INSERT INTO asesmen (kunjungan_id, template_id, template_versi, waktu, data) VALUES (?, ?, ?, NOW(), ?)', [
    kid, tpl.id, tpl.versi, JSON.stringify({ indikasi_rawat: 'Diare akut dengan dehidrasi sedang', kondisi_pulang: 'Baik, tanda vital stabil', instruksi_pulang: 'Oralit, diet lunak, kontrol 1 minggu' }),
  ]);
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const tid = await transaction(async (conn) => {
    await addItem(conn, { kunjunganId: kid, sumber: 'KAMAR', deskripsi: 'UJIKE Kamar VIP 3 hari', qty: 3, harga: 1500000 });
    return addItem(conn, { kunjunganId: kid, sumber: 'TINDAKAN', deskripsi: 'UJIKE Visite dokter spesialis', qty: 3, harga: 150000 });
  });
  return { kid, noka, tid };
}

test('E2E klaim elektronik: biometrik SEP → naik kelas → berkas E-Klaim → gerbang TTE/berkas → final → cetak', e2e, async () => {
  const d = await dataRi();
  const { kid, noka, tid } = d;

  // ---- P1-12: gerbang biometrik SEP (mode BLOKIR, RI wajib) -------------------------------
  let r = await api('PUT', '/sep-biometrik/pengaturan', { mode: 'BLOKIR', wajib_ri: true, wajib_rj: false, poli_rj: [], umur_min: 17, kecuali_igd: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await apiLain('PUT', '/sep-biometrik/pengaturan', { mode: 'NONAKTIF', wajib_ri: false, wajib_rj: false, poli_rj: [], umur_min: 17, kecuali_igd: true })).status, 403);
  r = await api('GET', `/sep-biometrik/cek?kunjungan_id=${kid}&noka=${noka}&tgl=${hariIni()}&jns=1`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.wajib, true);
  assert.equal(r.json.data.status, 'BELUM');
  const sep = {
    kunjungan_id: kid, noKartu: noka, tglSep: hariIni(), jnsPelayanan: '1',
    klsRawat: { klsRawatHak: '2', klsRawatNaik: '2', pembiayaan: '1', penanggungJawab: 'Pribadi' },
    noMR: `K${T}`, rujukan: { asalRujukan: '2', tglRujukan: hariIni(), noRujukan: `0301R001${T}SPRI`, ppkRujukan: '0301R001' },
    catatan: '', diagAwal: 'A09', poli: { tujuan: '', eksekutif: '0' }, skdp: { noSurat: `0301R001${T}SPRI`, kodeDPJP: '77001' }, dpjpLayan: '', noTelp: '081234567890',
  };
  r = await api('POST', '/bpjs/sep', sep);
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.equal(r.json.error.code, 'BIOMETRIK_BELUM');
  r = await api('POST', '/bpjs/sep', { ...sep, biometrik: { alasan_kode: 'LAINNYA', alasan_teks: 'x' } });
  assert.equal(r.status, 400, 'alasan LAINNYA tanpa penjelasan ditolak');
  r = await api('POST', '/bpjs/sep', { ...sep, biometrik: { alasan_kode: 'TIDAK_SADAR', alasan_teks: 'GCS 8 saat admisi' } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.biometrik.keputusan, 'PENGECUALIAN');
  const noSep = r.json.data.noSep;
  const logBio = await query('SELECT keputusan, no_sep, alasan_kode FROM sep_biometrik WHERE kunjungan_id = ? ORDER BY id', [kid]);
  assert.deepEqual(logBio.map((x) => x.keputusan), ['DIBLOKIR', 'PENGECUALIAN']);
  assert.equal(logBio[1].no_sep, noSep);
  await assert.rejects(query('DELETE FROM sep_biometrik WHERE kunjungan_id = ?', [kid]), /tidak boleh dihapus/);
  await atur({ biometrik: { [noka]: '1' } });
  r = await api('GET', `/sep-biometrik/cek?kunjungan_id=${kid}&noka=${noka}&tgl=${hariIni()}&jns=1`);
  assert.equal(r.json.data.status, 'VALID');
  r = await api('GET', `/sep-biometrik/laporan?dari=${hariIni()}&sampai=${hariIni()}`);
  assert.equal(r.status, 200);
  assert.ok(r.json.data.ringkas.diblokir >= 1 && r.json.data.ringkas.pengecualian >= 1);
  assert.ok(r.json.data.per_alasan.some((a) => a.alasan_kode === 'TIDAK_SADAR'));
  r = await api('GET', `/sep-biometrik/daftar?dari=${hariIni()}&sampai=${hariIni()}&keputusan=PENGECUALIAN`);
  assert.ok(r.json.data.some((x) => x.no_sep === noSep && /\*/.test(x.no_kartu)), 'No. kartu disamarkan');
  assert.equal((await apiLain('GET', '/sep-biometrik/laporan')).status, 403);

  // Tanggal pulang SEP (audit klaim RI) lewat VClaim tiruan.
  r = await api('PUT', `/bpjs/sep/${noSep}/tgl-pulang`, { statusPulang: '1', tglPulang: hariIni() });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  // ---- P2-06: naik kelas VIP (hak kelas 2) ------------------------------------------------
  r = await api('GET', `/klaim-elektronik/${kid}/naik-kelas`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.berlaku, true);
  assert.equal(r.json.data.hak_kelas, '2');
  assert.equal(r.json.data.saran.naik_kelas, 'vip', 'terdeteksi dari SEP klsRawatNaik=2 / bed VIP');
  assert.equal(r.json.data.saran.payor, 'peserta');
  assert.equal((await api('PUT', `/klaim-elektronik/${kid}/naik-kelas`, { naik_kelas: 'vip', los: 3, payor: 'peserta', pct: 90 })).status, 422, 'pct > 75% ditolak');
  assert.equal((await api('PUT', `/klaim-elektronik/${kid}/naik-kelas`, { naik_kelas: 'vip', los: 3, payor: 'peserta', pct: 50 })).status, 422, 'tanpa persetujuan tertulis ditolak');
  r = await api('PUT', `/klaim-elektronik/${kid}/naik-kelas`, { naik_kelas: 'vip', los: 3, payor: 'peserta', pct: 50, persetujuan_nama: 'Keluarga Uji' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.selisih, null, 'menunggu grouping');
  assert.equal((await apiLain('PUT', `/klaim-elektronik/${kid}/naik-kelas`, { naik_kelas: null })).status, 403);

  // ---- Klaim: siap → grouping (E-Klaim tiruan: tarif_alt & add_payment_amt) --------------------
  r = await api('POST', `/klaim/${kid}/siap`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('POST', `/klaim/${kid}/grouping`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('GET', `/klaim-elektronik/${kid}/naik-kelas`);
  const selisih = 4_731_300 - 4_055_400 + Math.round(0.5 * 4_731_300);
  assert.equal(r.json.data.hitung.selisih, selisih);
  assert.equal(r.json.data.hitung.sumber, 'EKLAIM');
  assert.deepEqual(r.json.data.tarif_per_kelas, { kelas_1: 4_731_300, kelas_2: 4_055_400, kelas_3: 3_379_500 });
  r = await api('POST', `/klaim-elektronik/${kid}/naik-kelas/terapkan`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const tg = await queryOne('SELECT total, ditanggung FROM tagihan WHERE id = ?', [tid]);
  assert.equal(Number(tg.ditanggung), Number(tg.total) - selisih, 'pasien membayar selisih naik kelas');
  assert.equal((await apiLain('POST', `/klaim-elektronik/${kid}/naik-kelas/terapkan`)).status, 403);

  // ---- P1-01: berkas klaim elektronik ---------------------------------------------------
  assert.equal((await apiLain('GET', `/klaim-elektronik/${kid}/berkas`)).status, 403);
  r = await api('POST', `/klaim-elektronik/${kid}/berkas/bangkitkan`, { jenis: ['NGARANG'] });
  assert.equal(r.status, 422);
  r = await api('POST', `/klaim-elektronik/${kid}/berkas/bangkitkan`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const hasil = Object.fromEntries(r.json.data.map((x) => [x.jenis, x.hasil]));
  assert.deepEqual(
    { RESUME_MEDIS: hasil.RESUME_MEDIS, RUANG_RAWAT: hasil.RUANG_RAWAT, RINCIAN_TAGIHAN: hasil.RINCIAN_TAGIHAN, IDENTITAS: hasil.IDENTITAS, SEP: hasil.SEP, HASIL_LAB: hasil.HASIL_LAB },
    { RESUME_MEDIS: 'BARU', RUANG_RAWAT: 'BARU', RINCIAN_TAGIHAN: 'BARU', IDENTITAS: 'BARU', SEP: 'BARU', HASIL_LAB: 'TIDAK_ADA_DATA' },
  );
  r = await api('POST', `/klaim-elektronik/${kid}/berkas/bangkitkan`, {});
  assert.ok(r.json.data.filter((x) => x.hasil !== 'TIDAK_ADA_DATA').every((x) => x.hasil === 'SAMA'), 'data sumber tidak berubah → tidak dibangkitkan ulang');
  let daftar = (await api('GET', `/klaim-elektronik/${kid}/berkas`)).json.data;
  lampiranUji.push(...(await query('SELECT lampiran_id FROM klaim_berkas WHERE kunjungan_id = ?', [kid])).map((x) => x.lampiran_id));
  assert.equal(daftar.boleh_unggah, true);
  const resumeLama = daftar.berkas.find((b) => b.jenis === 'RESUME_MEDIS');
  r = await api('GET', `/klaim-elektronik/berkas/${resumeLama.id}/unduh`);
  assert.equal(r.status, 200);
  assert.equal(r.buf.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.equal((await apiLain('GET', `/klaim-elektronik/berkas/${resumeLama.id}/unduh`)).status, 403);

  // Unggahan manual (scan kartu identitas, PNG) lalu dihapus.
  const fd = new FormData();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
  fd.append('file', new Blob([png], { type: 'image/png' }), 'ktp.png');
  fd.append('file_class', 'kartu_identitas');
  let u = await fetch(`${base}/klaim-elektronik/${kid}/berkas/unggah`, { method: 'POST', headers: { Cookie: cookieAdmin, 'X-Requested-With': 'simrs' }, body: fd });
  const unggahan = (await u.json()).data;
  assert.equal(u.status, 200);
  lampiranUji.push(unggahan.lampiran_id);
  const fd2 = new FormData();
  fd2.append('file', new Blob([png], { type: 'image/png' }), 'ktp.png');
  fd2.append('file_class', 'resumse_medis');
  u = await fetch(`${base}/klaim-elektronik/${kid}/berkas/unggah`, { method: 'POST', headers: { Cookie: cookieAdmin, 'X-Requested-With': 'simrs' }, body: fd2 });
  assert.equal(u.status, 422, 'file_class tidak dikenal');
  r = await api('DELETE', `/klaim-elektronik/berkas/${unggahan.id}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));

  // file_upload: satu gagal E2037 → antrean coba-ulang (file_delete sisa lalu unggah ulang).
  await atur({ eklaimUploadGagal: 1 });
  r = await api('POST', `/klaim-elektronik/${kid}/berkas/kirim`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.berhasil, r.json.data.jumlah - 1);
  const gagal = await queryOne("SELECT * FROM klaim_berkas WHERE kunjungan_id = ? AND status = 'GAGAL'", [kid]);
  assert.ok(gagal?.eklaim_file_id, 'file_id dari respons E2037 disimpan');
  assert.ok(gagal.coba_lagi_at, 'dijadwalkan coba-ulang');
  assert.match(gagal.pesan, /BPJS: Berkas tidak dapat dikirim/);
  await query('UPDATE klaim_berkas SET coba_lagi_at = NOW() - INTERVAL 1 MINUTE WHERE id = ?', [gagal.id]);
  const B = await import('../src/modules/klaim-elektronik/berkas.service.js');
  const ulang = await B.prosesAntreanUlang();
  assert.ok(ulang.berhasil >= 1, JSON.stringify(ulang));
  assert.equal((await queryOne('SELECT status FROM klaim_berkas WHERE id = ?', [gagal.id])).status, 'TERUNGGAH');
  let log = await rekam();
  assert.ok(log.some((x) => x.path === 'ws.php#file_delete' && String(x.body?.data?.file_id) === String(gagal.eklaim_file_id)), 'sisa unggahan gagal dihapus dulu');
  r = await api('POST', `/klaim-elektronik/${kid}/berkas/sinkron`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.eklaim.length, 5);
  assert.ok(r.json.data.eklaim.every((f) => f.dikenal));
  r = await api('POST', `/klaim-elektronik/${kid}/status-bpjs`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.kode, '40');

  // ---- Gerbang claim_final: TTE resume & berkas WAJIB ----------------------------------------
  r = await api('PUT', '/klaim-elektronik/pengaturan', { gerbang_tte_resume: 'WAJIB', gerbang_berkas: 'WAJIB', berkas_wajib: ['resume_medis', 'tagihan', 'ruang_rawat'], unggah_otomatis: false, sertakan_sep: true, naik_kelas_pct_vip: 80 });
  assert.equal(r.status, 422, '% VIP > 75 ditolak');
  r = await api('PUT', '/klaim-elektronik/pengaturan', { gerbang_tte_resume: 'WAJIB', gerbang_berkas: 'WAJIB', berkas_wajib: ['resume_medis', 'tagihan', 'ruang_rawat'], unggah_otomatis: false, sertakan_sep: true, naik_kelas_pct_vip: 75 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await apiLain('PUT', '/klaim-elektronik/pengaturan', r.json.data)).status, 403);
  r = await api('POST', `/billing/tagihan/${tid}/final`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('POST', `/klaim/${kid}/final`);
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.match(r.json.error.message, /ditandatangani elektronik/);

  // TTE satu klik oleh DPJP (akun admin ditautkan ke nakes DPJP).
  r = await api('GET', `/klaim-elektronik/${kid}/tte-resume`);
  assert.equal(r.json.data.saya_dpjp, true);
  r = await api('PUT', '/tte/penanda-tangan', { pengguna_id: adminId, nik: '3201010101900009', provider: 'BSRE' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('GET', `/klaim-elektronik/${kid}/tte-resume/pratinjau`);
  assert.equal(r.status, 200);
  assert.equal(r.buf.subarray(0, 5).toString('latin1'), '%PDF-');
  r = await api('POST', `/klaim-elektronik/${kid}/tte-resume/tandatangani`, { passphrase: 'salah' });
  assert.equal(r.status, 502, JSON.stringify(r.json));
  r = await api('POST', `/klaim-elektronik/${kid}/tte-resume/tandatangani`, { passphrase: PASS });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'DITANDATANGANI');
  assert.equal((await query("SELECT id FROM tte_dokumen WHERE kunjungan_id = ? AND ref_tabel = 'klaim_resume'", [kid])).length, 1, 'passphrase salah lalu ulang memakai dokumen yang sama');
  lampiranUji.push(r.json.data.lampiran_asli_id, r.json.data.lampiran_ttd_id);
  // Event tte.ditandatangani → berkas resume_medis diganti versi ber-TTE (lama dihapus di E-Klaim).
  const resumeTte = await tunggu(() => queryOne("SELECT * FROM klaim_berkas WHERE kunjungan_id = ? AND jenis = 'RESUME_MEDIS' AND sumber = 'TTE' AND status = 'SIAP'", [kid]), 'resume ber-TTE tidak menjadi berkas');
  lampiranUji.push(resumeTte.lampiran_id);
  assert.equal((await queryOne('SELECT status FROM klaim_berkas WHERE id = ?', [resumeLama.id])).status, 'DIGANTI');
  log = await rekam();
  const fileIdLama = (await queryOne('SELECT eklaim_file_id FROM klaim_berkas WHERE id = ?', [resumeLama.id])).eklaim_file_id;
  assert.ok(fileIdLama && log.some((x) => x.path === 'ws.php#file_delete' && String(x.body?.data?.file_id) === String(fileIdLama)), 'resume lama dihapus di E-Klaim');
  r = await api('POST', `/klaim/${kid}/final`);
  assert.equal(r.status, 409, 'resume ber-TTE belum terunggah');
  assert.match(r.json.error.message, /belum terunggah ke E-Klaim: resume_medis/);
  r = await api('POST', `/klaim-elektronik/berkas/${resumeTte.id}/kirim`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('POST', `/klaim/${kid}/final`);
  assert.equal(r.status, 200, JSON.stringify(r.json));

  // Setelah final: berkas terkunci; claim_print tersedia.
  assert.equal((await api('POST', `/klaim-elektronik/${kid}/berkas/bangkitkan`, {})).status, 409);
  r = await api('GET', `/klaim-elektronik/${kid}/cetak-klaim`);
  assert.equal(r.status, 200);
  assert.equal(r.buf.subarray(0, 5).toString('latin1'), '%PDF-');
  r = await api('GET', `/klaim-elektronik/worklist?q=${encodeURIComponent('UJIKE SITI')}`);
  assert.equal(r.json.data[0].jml_terunggah >= 5, true);
  r = await api('GET', `/klaim-elektronik/ringkas?ids=${kid}`);
  assert.equal(r.json.data[kid].tte, 'DITANDATANGANI');

  // Passphrase tidak pernah tercatat; semua permintaan E-Klaim/TTE/VClaim sesuai spesifikasi.
  const bocor = await queryOne("SELECT COUNT(*) AS n FROM integrasi_log WHERE CAST(request AS CHAR) LIKE ? OR CAST(response AS CHAR) LIKE ?", [`%${PASS}%`, `%${PASS}%`]);
  assert.equal(Number(bocor.n), 0);
  const bocorAudit = await queryOne('SELECT COUNT(*) AS n FROM audit_log WHERE CAST(data AS CHAR) LIKE ?', [`%${PASS}%`]);
  assert.equal(Number(bocorAudit.n), 0);
  log = await rekam();
  const eklaim = log.filter((x) => x.layanan === 'EKLAIM');
  for (const m of ['new_claim', 'set_claim_data', 'grouper', 'file_upload', 'file_delete', 'file_get', 'get_claim_status', 'claim_final', 'claim_print']) assert.ok(eklaim.some((x) => x.path === `ws.php#${m}`), `metode ${m} terpanggil`);
  const masalah = log.filter((x) => ['EKLAIM', 'TTE'].includes(x.layanan) || /FingerPrint|SEP\/2\.0/.test(x.path ?? '')).flatMap((x) => (x.masalah ?? []).map((mm) => `${x.path}: ${mm}`));
  assert.deepEqual(masalah, []);
  const setData = eklaim.find((x) => x.path === 'ws.php#set_claim_data').body.data;
  assert.equal(setData.upgrade_class_class, 'vip');
  assert.equal(setData.kelas_rawat, '2', 'kelas_rawat = hak kelas saat naik kelas');
});
