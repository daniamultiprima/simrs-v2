/**
 * KLAIM JKN LANJUTAN — ANALISIS-GAP-2026-NOV N1-01, N1-06, N1-07, N1-08, N2-01, N2-02, N2-07.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/klaim-jkn-lanjut.test.js
 *
 * 1. Fungsi murni: klasifikasi aging (kedaluwarsa 6 bulan & H-30), hari kerja O(1), hasil grouper
 *    stage 1/2, validasi special CMG, elemen set_claim_data 5.10.6, episode ventilator, APGAR, denda
 *    keterlambatan, z-proporsi severity.
 * 2. E2E (DB uji + server tiruan E-Klaim sebagai proses anak; dilewati bila DB tidak terjangkau / 3306):
 *    aging memuat klaim > 6 bulan; klaim TB → koreksi data klinis → siap → grouping (special CMG,
 *    SITB otomatis INVALID) → stage 2 → final diblokir SITB → validasi SITB → final → kirim →
 *    PENDING (kasus sengketa, lampiran, kirim ulang) → DISPUTE → eskalasi TKMKB → LAYAK; impor massal
 *    hasil verifikasi (periksa/proses/lewati galat); BA kelengkapan & denda; payor bayi baru lahir +
 *    generate_claim_number; register kasus fraud + analitik + laporan; izin 403; format permintaan
 *    ke E-Klaim tiruan tanpa pelanggaran.
 * Data uji berawalan UJA1 dan dibersihkan di akhir (sebisanya; jurnal akuntansi otomatis dari status
 * klaim FINAL/LAYAK ikut dihapus bila tidak terkunci).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.NODE_ENV = 'test';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PL = await import('../src/modules/bpjs/bpjs.payload.js');
const KS = await import('../src/modules/klaim/klaim.service.js');
const DK = await import('../src/modules/klaim/data-klinis.js');
const DN = await import('../src/modules/klaim/denda.js');
const FR = await import('../src/modules/klaim/fraud.js');
const PG = await import('../src/modules/klaim/pengaturan-lanjut.js');

// =============================================================================
// 1. Fungsi murni
// =============================================================================
test('N1-01 aging: klaim > 6 bulan KEDALUWARSA, ≤ 30 hari sebelum batas HAMPIR, PENDING tidak dinilai', () => {
  const pg = { batas_kirim_hari_kerja: 10, peringatan_hari_kerja: 3 };
  const lj = { kedaluwarsa_bulan: 6, peringatan_kedaluwarsa_hari: 30 };
  const k = (tgl, status = 'DRAFT') => KS.klasifikasiAging({ waktu_selesai: `${tgl} 10:00:00`, status }, '2026-11-17', pg, lj);
  assert.equal(k('2026-05-16').status_kedaluwarsa, 'KEDALUWARSA');
  assert.equal(k('2026-05-16').tgl_kedaluwarsa, '2026-11-16');
  assert.equal(k('2026-05-17').status_kedaluwarsa, 'HAMPIR_KEDALUWARSA', 'hari terakhir masih bisa diajukan');
  assert.equal(k('2026-06-17').status_kedaluwarsa, 'HAMPIR_KEDALUWARSA');
  assert.equal(k('2026-06-18').status_kedaluwarsa, null, 'H-31');
  assert.equal(k('2025-01-01').status_kedaluwarsa, 'KEDALUWARSA', 'tidak lagi disaring 180 hari');
  assert.equal(k('2025-01-01', 'PENDING').status_kedaluwarsa, null);
  assert.equal(k('2026-11-10').kategori, 'AMAN');
  assert.equal(k('2026-10-01').kategori, 'TERLAMBAT');
  // 31 Agustus + 6 bulan → akhir Februari.
  assert.equal(PG.tambahBulan('2026-08-31', 6), '2027-02-28');
  assert.equal(KS.hariKerja('2026-11-02', '2026-11-09'), 5);
  assert.equal(KS.hariKerja('2026-11-06', '2026-11-09'), 1);
  assert.equal(KS.hariKerja('2026-01-01', '2027-01-01'), 261);
});

test('N1-07 hasil grouper stage 1/2 & validasi special CMG', () => {
  const s1 = {
    metadata: { code: 200 },
    response_inacbg: { cbg: { code: 'M-1-04-I', description: 'PROSEDUR SENDI' }, base_tariff: '31713400', tariff: '31713400' },
    special_cmg_option: [{ code: 'RR04Hip', description: 'Hip Implant', type: 'Special Prosthesis' }, { code: 'RR04Knee', description: 'Knee', type: 'Special Prosthesis' }, { code: 'YY01', description: 'Hip Repl', type: 'Special Procedure' }],
  };
  const h1 = PL.hasilGrouperInacbg(s1);
  assert.equal(h1.tarif, 31713400);
  assert.equal(h1.specialCmgOption.length, 3);
  assert.equal(h1.error, false);
  const s2 = { response_inacbg: { cbg: { code: 'M-1-04-I' }, base_tariff: '31713400', tariff: '62812400', special_cmg: [{ code: 'YY-01-II', tariff: 13099000, type: 'Special Procedure' }, { code: 'RR-04-III-Hip', tariff: 18000000, type: 'Special Prosthesis' }] } };
  const h2 = PL.hasilGrouperInacbg(s2);
  assert.deepEqual([h2.tarif, h2.tarifDasar, h2.tarifSpecialCmg], [62812400, 31713400, 31099000]);
  // Format 5.8 (response.cbg.tariff tanpa tariff total): tarif = CBG + Σ special CMG.
  assert.equal(PL.hasilGrouperInacbg({ response: { cbg: { code: 'A-1-01-I', tariff: '1000' }, special_cmg: [{ code: 'DD01', tariff: 500 }] } }).tarif, 1500);
  assert.equal(PL.hasilGrouperInacbg({ response_inacbg: { cbg: { code: 'X-0-13-X' } } }).error, true);
  assert.deepEqual(PL.validasiSpecialCmg(['RR04Hip', 'YY01'], h1.specialCmgOption), { ok: true, nilai: 'RR04Hip#YY01' });
  assert.equal(PL.validasiSpecialCmg(['RR04Hip', 'RR04Knee'], h1.specialCmgOption).ok, false, 'dua prosthesis');
  assert.equal(PL.validasiSpecialCmg(['ZZ99'], h1.specialCmgOption).ok, false, 'kode di luar opsi');
  assert.equal(PL.validasiSpecialCmg(['YY01', 'YY01'], h1.specialCmgOption).ok, false, 'ganda');
  assert.equal(PL.validasiSpecialCmg([], h1.specialCmgOption).ok, false);
});

test('N1-08 elemen set_claim_data 5.10.6: hanya dikirim bila ada, nama & tipe field sesuai manual', () => {
  assert.deepEqual(PL.eklaimClaimDataTambahan({}), {});
  assert.deepEqual(PL.eklaimClaimDataTambahan({ ventilator: null, apgar: { total_1: 8, menit_1: null, menit_5: null }, kantong_darah: 0 }), {});
  const d = PL.eklaimClaimDataTambahan(
    {
      ventilator: { use_ind: true, start_dttm: '2026-11-01 08:30:00', stop_dttm: '2026-11-03 10:10:00', jam: 30 },
      persalinan: {
        usia_kehamilan: 38, gravida: 2, partus: 1, abortus: 0, onset_kontraksi: 'spontan',
        delivery: [{ delivery_sequence: 1, delivery_method: 'vaginal', delivery_dttm: '2026-11-02 04:05', letak_janin: 'kepala', kondisi: 'livebirth', use_manual: false, use_forcep: false, use_vacuum: true, shk_spesimen_ambil: 'ya', shk_lokasi: 'tumit', shk_spesimen_dttm: '2026-11-04 08:00' }],
      },
      apgar: { menit_1: { appearance: 1, pulse: 2, grimace: 1, activity: 1, respiration: 1 }, menit_5: { appearance: 2, pulse: 2, grimace: 2, activity: 2, respiration: 2 } },
      dializer_single_use: true,
      kantong_darah: 3,
      alteplase_ind: false,
    },
    { payor_id: '73', payor_cd: 'BBL', bayi: true, nomor_klaim_ibu: '0301R0011126V000001', bayi_lahir_status_cd: 2 },
  );
  assert.deepEqual(d.ventilator, { use_ind: '1', start_dttm: '2026-11-01 08:30:00', stop_dttm: '2026-11-03 10:10:00' });
  assert.equal(d.ventilator_hour, '30', 'Σ episode (≤ rentang 49 jam)');
  assert.equal(d.persalinan.usia_kehamilan, '38');
  assert.deepEqual(d.persalinan.delivery[0], { delivery_sequence: '1', delivery_method: 'vaginal', delivery_dttm: '2026-11-02 04:05:00', letak_janin: 'kepala', kondisi: 'livebirth', use_manual: '0', use_forcep: '0', use_vacuum: '1', shk_spesimen_ambil: 'ya', shk_lokasi: 'tumit', shk_spesimen_dttm: '2026-11-04 08:00:00' });
  assert.equal(d.apgar.menit_1.pulse, 2);
  assert.deepEqual([d.dializer_single_use, d.kantong_darah, d.alteplase_ind], [1, 3, 0]);
  assert.deepEqual([d.payor_id, d.payor_cd, d.nomor_kartu, d.nomor_kartu_t, d.bayi_lahir_status_cd], ['73', 'BBL', '0301R0011126V000001', 'klaim_ibu', 2]);
  // SHK tidak diambil → alasan, tanpa lokasi/waktu.
  const t = PL.eklaimClaimDataTambahan({ persalinan: { usia_kehamilan: 39, delivery: [{ delivery_method: 'sc', delivery_dttm: '2026-11-02 04:05:00', shk_spesimen_ambil: 'tidak', shk_alasan: 'akses-sulit' }] } });
  assert.equal(t.persalinan.delivery[0].shk_alasan, 'akses-sulit');
  assert.equal('shk_lokasi' in t.persalinan.delivery[0], false);
  assert.equal(PL.jamVentilator('2026-11-01 08:30:00', '2026-11-01 10:29:59'), 1, 'jam penuh, dibulatkan ke bawah');
});

test('N1-08 data klinis otomatis: episode ventilator, komponen APGAR, gabung koreksi', () => {
  const e = DK.episodeVentilator([
    { waktu: '2026-11-01 08:00:00', dukungan_napas: 'NASAL' },
    { waktu: '2026-11-01 10:00:00', dukungan_napas: 'VENTILATOR' },
    { waktu: '2026-11-01 20:00:00', dukungan_napas: 'VENTILATOR' },
    { waktu: '2026-11-02 06:30:00', dukungan_napas: 'HFNC' },
    { waktu: '2026-11-03 06:00:00', dukungan_napas: 'VENTILATOR' },
    { waktu: '2026-11-03 09:00:00', dukungan_napas: 'VENTILATOR' },
  ]);
  assert.deepEqual([e.start_dttm, e.stop_dttm, e.jam, e.episode], ['2026-11-01 10:00:00', '2026-11-03 09:00:00', 20 + 3, 2]);
  assert.equal(DK.episodeVentilator([{ waktu: '2026-11-01 08:00:00', dukungan_napas: 'NASAL' }]), null);
  assert.deepEqual(DK.komponenApgar(10), { appearance: 2, pulse: 2, grimace: 2, activity: 2, respiration: 2 });
  assert.equal(DK.komponenApgar(8), null, 'skor total 8 ambigu → koder mengisi komponen');
  const ef = DK.efektifkan({ ventilator: { use_ind: true }, kantong_darah: 2, apgar: { total_1: 8, menit_1: null, menit_5: null } }, { ventilator: null, kantong_darah: 4 });
  assert.equal(ef.ventilator, null, 'koreksi null = tidak ada');
  assert.equal(ef.kantong_darah, 4);
  assert.equal(ef.apgar.lengkap, false);
  assert.ok(DK.peringatanDataKlinis(ef).some((w) => /APGAR/.test(w)));
});

test('N2-02 denda keterlambatan: prorata / bulan penuh / setiap bulan dimulai; jatuh tempo hari kerja', () => {
  const dasar = { jatuhTempo: '2026-10-01', hariIni: '2026-11-15', nominal: 10_000_000, persen: 1 };
  assert.deepEqual(DN.hitungDenda({ ...dasar, metode: 'PRORATA' }), { hari_terlambat: 45, bulan: 1.5, denda: 150_000 });
  assert.equal(DN.hitungDenda({ ...dasar, metode: 'BULAN_PENUH' }).denda, 100_000);
  assert.equal(DN.hitungDenda({ ...dasar, metode: 'BULAN_MULAI' }).denda, 200_000);
  assert.equal(DN.hitungDenda({ ...dasar, tglBayar: '2026-09-30', metode: 'PRORATA' }).denda, 0, 'dibayar sebelum jatuh tempo');
  assert.equal(DN.hitungDenda({ ...dasar, tglBayar: '2026-10-31', metode: 'PRORATA' }).hari_terlambat, 30);
  // Jumat 6 Nov 2026 + 15 hari kerja (tanpa libur) = Jumat 27 Nov; dengan libur 10 Nov → Senin 30 Nov.
  assert.equal(PG.tambahHariKerja('2026-11-06', 15), '2026-11-27');
  assert.equal(PG.tambahHariKerja('2026-11-06', 15, new Set(['2026-11-10'])), '2026-11-30');
});

test('N2-07 z-proporsi severity III: kelompok menonjol hanya bila n ≥ minimal & z ≥ ambang', () => {
  const r = FR.nilaiKelompok(
    [
      { id: 1, nama: 'A', n: 40, sev3: 20 },
      { id: 2, nama: 'B', n: 200, sev3: 20 },
      { id: 3, nama: 'C', n: 4, sev3: 4 },
    ],
    { min_klaim: 10, ambang_z: 2 },
  );
  const a = r.rows.find((x) => x.id === 1);
  assert.equal(a.menonjol, true);
  assert.equal(r.rows.find((x) => x.id === 3).menonjol, false, 'n < minimal');
  assert.equal(r.rows.find((x) => x.id === 2).menonjol, false);
  assert.equal(r.rows[0].id, 1);
  assert.equal(FR.zProporsi(5, 10, 0), 0);
});

// =============================================================================
// 2. E2E
// =============================================================================
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await query('SELECT 1 FROM klaim_sengketa LIMIT 1');
    await query('SELECT 1 FROM klaim_fraud_kasus LIMIT 1');
    await query('SELECT 1 FROM klaim_berkas LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const e2e = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 670–674 tidak tersedia' };

const T = Date.now().toString().slice(-6);
const P = `UJA1${T}`;
const KODES = ['EKLAIM'];
let mock;
let mockBase;
let server;
let base;
const cookies = {};
const cadangan = { integrasi: [], pengaturan: [] };
const ids = { unit: [], pasien: [], kunjungan: [], peran: [], pengguna: [], lampiran: [], ba: [], kasus: [], icd: [] };

before(async () => {
  if (!dbOk) return;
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
  cadangan.pengaturan = await query("SELECT kunci, nilai FROM pengaturan WHERE kunci IN ('klaim_lanjut','klaim_elektronik')");
  const { encryptSecret } = await import('../src/core/vault.js');
  await query('REPLACE INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, 1, ?, ?, ?)', [
    'EKLAIM', 'DEV', JSON.stringify({ base_url: `${mockBase}/E-Klaim/ws.php`, coder_nik: '3171011705800001', kode_tarif: 'CS', idrg: false }),
    encryptSecret({ encryption_key: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90' }),
  ]);
  (await import('../src/core/integrasi.js')).invalidateIntegrasi();
  await query("DELETE FROM pengaturan WHERE kunci IN ('klaim_lanjut','klaim_elektronik')");

  const jwt = (await import('jsonwebtoken')).default;
  const tok = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi ?? 0, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '30m' })}`;
  cookies.admin = tok(await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'"));
  for (const [nama, izin] of [['koder', ['klaim.lihat', 'klaim.koding']], ['lab', ['lab.lihat']], ['pk', ['klaim.lihat', 'klaim.fraud']]]) {
    const pr = (await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, 40, ?)', [`${P}_${nama}`.toUpperCase(), `Uji A1 ${nama} ${T}`, JSON.stringify(izin)])).insertId;
    ids.peran.push(pr);
    const u = (await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`uja1.${nama}.${T}`, `Uji A1 ${nama}`, pr])).insertId;
    ids.pengguna.push(u);
    cookies[nama] = tok({ id: u, token_versi: 0 });
  }
  for (const [kode, nama] of [['A15.0', 'Tuberculosis of lung, confirmed by sputum microscopy']]) {
    const r = await query('INSERT IGNORE INTO icd10 (kode, nama) VALUES (?, ?)', [kode, nama]);
    if (r.affectedRows) ids.icd.push(kode);
  }
  const { createApp } = await import('../src/app.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(async () => {
  try {
    if (dbOk && mock) {
      const kids = ids.kunjungan;
      const klaimIds = kids.length ? (await query('SELECT id FROM klaim WHERE kunjungan_id IN (?)', [kids])).map((r) => r.id) : [];
      const hapus = async (sql, p) => {
        try {
          await query(sql, p);
        } catch (err) {
          console.warn(`[bersih] ${sql.slice(0, 60)}: ${err.message}`);
        }
      };
      if (ids.kasus.length) await hapus('DELETE FROM klaim_fraud_kasus WHERE id IN (?)', [ids.kasus]);
      if (klaimIds.length) {
        await hapus('DELETE FROM klaim_sengketa WHERE klaim_id IN (?)', [klaimIds]);
        await hapus('UPDATE klaim SET ba_id = NULL WHERE id IN (?)', [klaimIds]);
      }
      if (ids.ba.length) await hapus('DELETE FROM klaim_ba WHERE id IN (?)', [ids.ba]);
      await hapus("DELETE FROM klaim_verifikasi_impor WHERE nama_berkas LIKE ?", [`${P}%`]);
      const lamp = ids.lampiran.length ? await query('SELECT path FROM lampiran WHERE id IN (?)', [ids.lampiran]) : [];
      for (const l of lamp) await fs.rm(path.resolve(env.UPLOAD_DIR, 'private', l.path), { force: true });
      if (ids.lampiran.length) await hapus('DELETE FROM lampiran WHERE id IN (?)', [ids.lampiran]);
      if (kids.length) {
        // Jurnal otomatis dari status klaim/tagihan (pendengar event akuntansi, asinkron) — tunggu sebentar lalu hapus.
        await new Promise((r) => setTimeout(r, 1500));
        const tg = (await query('SELECT id FROM tagihan WHERE kunjungan_id IN (?)', [kids])).map((r) => r.id);
        if (klaimIds.length) {
          await hapus("DELETE FROM jurnal WHERE sumber = 'KLAIM' AND ref_tipe LIKE 'klaim:%' AND ref_id IN (?)", [klaimIds]);
          await hapus("DELETE FROM akuntansi_posting_gagal WHERE ref_tipe = 'klaim' AND ref_id IN (?)", [klaimIds]);
        }
        if (tg.length) {
          await hapus("DELETE FROM jurnal WHERE ref_tipe = 'tagihan' AND ref_id IN (?)", [tg]);
          await hapus("DELETE FROM akuntansi_posting_gagal WHERE ref_tipe = 'tagihan' AND ref_id IN (?)", [tg]);
        }
        if (klaimIds.length) await hapus('DELETE FROM klaim_riwayat WHERE klaim_id IN (?)', [klaimIds]);
        await hapus('DELETE FROM klaim WHERE kunjungan_id IN (?)', [kids]);
        if (tg.length) {
          await hapus('DELETE FROM piutang WHERE tagihan_id IN (?)', [tg]);
          await hapus('DELETE FROM tagihan_item WHERE tagihan_id IN (?)', [tg]);
          await hapus('DELETE FROM tagihan WHERE id IN (?)', [tg]);
        }
        await hapus('DELETE FROM diagnosa WHERE kunjungan_id IN (?)', [kids]);
        await hapus('DELETE FROM akses_rm_log WHERE kunjungan_id IN (?)', [kids]);
        await hapus('DELETE FROM kunjungan WHERE id IN (?)', [kids]);
      }
      if (ids.pasien.length) {
        await hapus('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', [ids.pasien]);
        await hapus('DELETE FROM pasien WHERE id IN (?)', [ids.pasien]);
      }
      if (ids.unit.length) await hapus('DELETE FROM unit WHERE id IN (?)', [ids.unit]);
      if (ids.pengguna.length) await hapus('DELETE FROM pengguna WHERE id IN (?)', [ids.pengguna]);
      if (ids.peran.length) await hapus('DELETE FROM peran WHERE id IN (?)', [ids.peran]);
      if (ids.icd.length) await hapus('DELETE FROM icd10 WHERE kode IN (?)', [ids.icd]);
      await query('DELETE FROM integrasi WHERE kode IN (?)', [KODES]);
      for (const r of cadangan.integrasi) await query('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [r.kode, r.aktif, r.mode, JSON.stringify(r.konfigurasi ?? {}), r.rahasia]);
      await query("DELETE FROM pengaturan WHERE kunci IN ('klaim_lanjut','klaim_elektronik')");
      for (const r of cadangan.pengaturan) await query('INSERT INTO pengaturan (kunci, nilai, is_publik) VALUES (?, ?, 0)', [r.kunci, JSON.stringify(r.nilai)]);
      (await import('../src/core/integrasi.js')).invalidateIntegrasi();
    }
  } finally {
    server?.close();
    mock?.kill();
    await pool.end().catch(() => {});
  }
});

const panggil = async (siapa, method, p, body) => {
  const multipart = body instanceof FormData;
  const r = await fetch(`${base}${p}`, {
    method,
    headers: { Cookie: cookies[siapa], 'X-Requested-With': 'simrs', ...(body && !multipart ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? (multipart ? body : JSON.stringify(body)) : undefined,
  });
  const ct = r.headers.get('content-type') ?? '';
  return { status: r.status, ct, json: ct.includes('json') ? await r.json() : null, teks: ct.includes('json') ? null : await r.text() };
};
const api = (...a) => panggil('admin', ...a);
const rekam = async () => (await (await fetch(`${mockBase}/__log?dari=0`)).json());
const atur = (b) => fetch(`${mockBase}/__atur`, { method: 'POST', body: JSON.stringify(b) });
const hariIni = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
const tglLalu = (n) => new Date(Date.now() + 7 * 3600_000 - n * 86_400_000).toISOString().slice(0, 10);

let seq = 0;
/** Kunjungan JKN selesai (RJ) di unit uji baru; diagnosis utama `dx`. */
async function kunjunganJkn({ dx = 'A09', hariLalu = 1, sep = true, noBpjs = true } = {}) {
  seq++;
  const unit = (await query("INSERT INTO unit (kode, nama, jenis) VALUES (?, ?, 'POLI')", [`${P}${seq}`, `Poli Uji A1 ${seq}`])).insertId;
  ids.unit.push(unit);
  const pj = await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' ORDER BY id LIMIT 1");
  const noka = `9${T}${String(seq).padStart(6, '0')}`.slice(0, 13);
  const pasien = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir, no_bpjs) VALUES (?, ?, 'P', '1985-03-10', ?)", [`${P}${seq}`.slice(0, 20), `UJA1 PASIEN ${seq}`, noBpjs ? noka : null])).insertId;
  ids.pasien.push(pasien);
  const noSep = sep ? `${P}SEP${seq}` : null;
  const kid = (
    await query(
      `INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, no_kartu, no_sep, status, waktu_daftar, waktu_mulai, waktu_selesai, cara_pulang)
       VALUES (?, ?, 'RJ', ?, ?, ?, ?, 'SELESAI', ? , ?, ?, 'ATAS_PERSETUJUAN')`,
      [`RJ-${P}-${seq}`, pasien, unit, pj.id, noBpjs ? noka : null, noSep, `${tglLalu(hariLalu)} 08:00:00`, `${tglLalu(hariLalu)} 08:10:00`, `${tglLalu(hariLalu)} 09:00:00`],
    )
  ).insertId;
  ids.kunjungan.push(kid);
  await query("INSERT INTO diagnosa (kunjungan_id, icd10_kode, tipe) VALUES (?, ?, 'PRIMER')", [kid, dx]);
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'TINDAKAN', deskripsi: `${P} Konsultasi spesialis`, qty: 1, harga: 250000 }));
  return { kid, noSep, noka, pasien };
}

test('N1-01 aging E2E: klaim yang pulang > 6 bulan tetap tampil sebagai KEDALUWARSA', e2e, async () => {
  const a = await kunjunganJkn({ hariLalu: 200 });
  const b = await kunjunganJkn({ hariLalu: 170 });
  const r = await api('GET', '/klaim/aging');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.data.ringkas.KEDALUWARSA >= 1);
  assert.ok(r.json.data.ringkas.HAMPIR_KEDALUWARSA >= 1);
  assert.equal(r.json.data.pengaturan.kedaluwarsa_bulan, 6);
  const semua = await KS.aging();
  // aging() hanya mengirim 200 baris teratas; klasifikasi diuji langsung terhadap baris DB.
  const rowA = await queryOne('SELECT waktu_selesai FROM kunjungan WHERE id = ?', [a.kid]);
  assert.equal(KS.klasifikasiAging({ ...rowA, status: 'DRAFT' }, hariIni(), semua.pengaturan, semua.pengaturan).status_kedaluwarsa, 'KEDALUWARSA');
  const rowB = await queryOne('SELECT waktu_selesai FROM kunjungan WHERE id = ?', [b.kid]);
  assert.equal(KS.klasifikasiAging({ ...rowB, status: 'DRAFT' }, hariIni(), semua.pengaturan, semua.pengaturan).status_kedaluwarsa, 'HAMPIR_KEDALUWARSA');
  assert.equal((await panggil('lab', 'GET', '/klaim/aging')).status, 403);
});

test('E2E klaim TB: data klinis → grouping + special CMG → stage 2 → SITB → final → pending/dispute → TKMKB → BA & denda', e2e, async () => {
  const { kid } = await kunjunganJkn({ dx: 'A15.0', hariLalu: 3 });

  // ---- Info lanjutan & SITB --------------------------------------------------------------
  let r = await api('GET', `/klaim/${kid}/lanjut`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.sitb.wajib, true);
  assert.deepEqual(r.json.data.sitb.diagnosis_tb, ['A15.0']);
  assert.equal(r.json.data.payor.dipilih, 'JKN');
  assert.equal((await panggil('lab', 'GET', `/klaim/${kid}/lanjut`)).status, 403);
  assert.equal((await api('PUT', `/klaim/${kid}/sitb`, { nomor_register: 'AB C;' })).status, 422);
  r = await api('PUT', `/klaim/${kid}/sitb`, { nomor_register: 'ABC123' });
  assert.equal(r.status, 200, JSON.stringify(r.json));

  // ---- N1-08 koreksi data klinis (validasi + simpan) --------------------------------------
  assert.equal((await api('PUT', `/klaim/${kid}/data-eklaim`, { koreksi: { ventilator: { use_ind: true, start_dttm: '2026-11-02 10:00', stop_dttm: '2026-11-01 10:00' } } })).status, 422, 'selesai sebelum mulai');
  assert.equal((await api('PUT', `/klaim/${kid}/data-eklaim`, { koreksi: { apgar: { menit_1: { appearance: 3, pulse: 2, grimace: 2, activity: 2, respiration: 2 }, menit_5: { appearance: 2, pulse: 2, grimace: 2, activity: 2, respiration: 2 } } } })).status, 422, 'komponen APGAR 0–2');
  assert.equal((await api('PUT', `/klaim/${kid}/data-eklaim`, { koreksi: { tidak_dikenal: 1 } })).status, 422, 'kunci asing ditolak');
  const koreksi = {
    ventilator: { use_ind: true, start_dttm: `${tglLalu(3)} 08:30`, stop_dttm: `${tglLalu(3)} 18:45`, jam: null },
    persalinan: {
      usia_kehamilan: 38, gravida: 2, partus: 1, abortus: 0, onset_kontraksi: 'induksi',
      delivery: [{ delivery_sequence: 1, delivery_method: 'vaginal', delivery_dttm: `${tglLalu(3)} 08:20`, letak_janin: 'kepala', kondisi: 'livebirth', use_manual: false, use_forcep: false, use_vacuum: false, shk_spesimen_ambil: 'tidak', shk_alasan: 'tidak-dapat' }],
    },
    dializer_single_use: true,
    kantong_darah: 2,
  };
  assert.equal((await api('PUT', `/klaim/${kid}/data-eklaim`, { koreksi: { ...koreksi, persalinan: { ...koreksi.persalinan, delivery: [{ ...koreksi.persalinan.delivery[0], shk_spesimen_ambil: 'ya' }] } } })).status, 422, 'SHK diambil tanpa lokasi/waktu');
  r = await api('PUT', `/klaim/${kid}/data-eklaim`, { koreksi });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await panggil('lab', 'PUT', `/klaim/${kid}/data-eklaim`, { koreksi })).status, 403);
  r = await api('GET', `/klaim/${kid}/lanjut`);
  assert.equal(r.json.data.data_klinis.efektif.kantong_darah, 2);
  assert.equal(r.json.data.data_klinis.koreksi.dializer_single_use, true);

  // ---- Siap → grouping (stage 1 dengan opsi special CMG; SITB otomatis → INVALID) ------------
  r = await api('POST', `/klaim/${kid}/siap`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const audit = await api('GET', `/klaim/${kid}/audit`);
  assert.ok(audit.json.data.hasil.some((h) => h.kode === 'SITB' && !h.ok && h.severity === 'peringatan'), 'peringatan SITB di audit');
  await atur({ eklaimSpecialCmg: true });
  r = await api('POST', `/klaim/${kid}/grouping`);
  await atur({ eklaimSpecialCmg: false });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.specialCmgOption.length, 3);
  assert.equal(r.json.data.sitb.status, 'INVALID', 'register bukan 8 digit → INVALID (tiruan)');
  let kl = await queryOne('SELECT * FROM klaim WHERE kunjungan_id = ?', [kid]);
  assert.equal(kl.sitb_status, 'INVALID');
  assert.equal(kl.grouping_stage, 1);
  assert.equal(Number(kl.tarif_klaim), 31713400);

  // ---- N1-07 stage 2 -------------------------------------------------------------------------
  assert.equal((await api('POST', `/klaim/${kid}/grouping-stage2`, { special_cmg: ['RR04Hip', 'RR04Knee'] })).status, 400, 'dua prosthesis ditolak');
  assert.equal((await api('POST', `/klaim/${kid}/grouping-stage2`, { special_cmg: ['ZZ01'] })).status, 400);
  assert.equal((await api('POST', `/klaim/${kid}/grouping-stage2`, { special_cmg: [] })).status, 422);
  assert.equal((await panggil('lab', 'POST', `/klaim/${kid}/grouping-stage2`, { special_cmg: ['YY01'] })).status, 403);
  r = await api('POST', `/klaim/${kid}/grouping-stage2`, { special_cmg: ['RR04Hip', 'YY01'] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.tarif, 31713400 + 18000000 + 13099000);
  kl = await queryOne('SELECT * FROM klaim WHERE kunjungan_id = ?', [kid]);
  assert.deepEqual([Number(kl.tarif_klaim), Number(kl.tarif_dasar), Number(kl.tarif_special_cmg), kl.grouping_stage, kl.special_cmg], [62812400, 31713400, 31099000, 2, 'RR04Hip#YY01']);
  r = await api('GET', `/klaim/${kid}/lanjut`);
  assert.equal(r.json.data.special_cmg.hasil.length, 2);
  assert.deepEqual(r.json.data.special_cmg.dipilih, ['RR04Hip', 'YY01']);

  // ---- N1-06 final diblokir sampai SITB valid ------------------------------------------------
  await query("UPDATE tagihan SET status = 'FINAL', ditanggung = total WHERE kunjungan_id = ?", [kid]);
  r = await api('POST', `/klaim/${kid}/final`);
  assert.equal(r.status, 409, JSON.stringify(r.json));
  assert.match(r.json.error.message, /SITB/);
  r = await api('POST', `/klaim/${kid}/sitb/validasi`, { nomor_register: '00000001' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'VALID');
  assert.equal(r.json.data.data[0].id, '00000001');
  r = await api('POST', `/klaim/${kid}/sitb/batal`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await api('POST', `/klaim/${kid}/final`)).status, 409, 'validasi dibatalkan → final diblokir lagi');
  assert.equal((await api('POST', `/klaim/${kid}/sitb/validasi`, {})).json.data.status, 'VALID');
  r = await api('POST', `/klaim/${kid}/final`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await api('POST', `/klaim/${kid}/sitb/batal`)).status, 409, 'klaim final → tidak bisa batal SITB');
  assert.equal((await api('PUT', `/klaim/${kid}/data-eklaim`, { koreksi: {} })).status, 409, 'klaim final → data klinis terkunci');

  // Bentuk permintaan ke E-Klaim tiruan.
  const log = (await rekam()).filter((x) => x.layanan === 'EKLAIM');
  const setData = log.filter((x) => x.path === 'ws.php#set_claim_data' && x.body?.data?.nomor_sep === kl.no_sep).at(-1).body.data;
  assert.deepEqual(setData.ventilator, { use_ind: '1', start_dttm: `${tglLalu(3)} 08:30:00`, stop_dttm: `${tglLalu(3)} 18:45:00` });
  assert.equal(setData.ventilator_hour, '10');
  assert.equal(setData.persalinan.onset_kontraksi, 'induksi');
  assert.equal(setData.persalinan.delivery[0].shk_alasan, 'tidak-dapat');
  assert.deepEqual([setData.dializer_single_use, setData.kantong_darah, setData.payor_id, setData.payor_cd], [1, 2, '3', 'JKN']);
  assert.ok(!('apgar' in setData) && !('alteplase_ind' in setData), 'elemen tanpa data tidak dikirim');
  const st2 = log.find((x) => x.path === 'ws.php#grouper' && String(x.body?.metadata?.stage) === '2');
  assert.equal(st2.body.data.special_cmg, 'RR04Hip#YY01');
  const sitb = log.filter((x) => x.path === 'ws.php#sitb_validate');
  assert.ok(sitb.some((x) => x.body.data.nomor_register_sitb === '00000001' && x.body.data.nomor_sep === kl.no_sep));
  assert.ok(log.some((x) => x.path === 'ws.php#sitb_invalidate'));
  const masalah = log.flatMap((x) => (x.masalah ?? []).map((m) => `${x.path}: ${m}`));
  assert.deepEqual(masalah, [], 'tanpa pelanggaran format E-Klaim');

  // ---- N2-01 kirim → PENDING (kasus sengketa) -------------------------------------------------
  r = await api('POST', `/klaim/${kid}/kirim`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await api('POST', `/klaim/${kid}/verifikasi`, { status: 'LAYAK', kategori: 'KODING' })).status, 422, 'kategori hanya untuk pending/dispute');
  r = await api('POST', `/klaim/${kid}/verifikasi`, { status: 'PENDING', kategori: 'BUKTI_LAYANAN', catatan: 'Lampirkan laporan operasi', tanggal: hariIni() });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('GET', `/klaim/${kid}/sengketa`);
  assert.equal(r.json.data.length, 1);
  const s1 = r.json.data[0];
  assert.deepEqual([s1.jenis, s1.kategori, s1.status, s1.sumber], ['PENDING', 'BUKTI_LAYANAN', 'TERBUKA', 'MANUAL']);
  assert.equal(String(s1.tenggat).slice(0, 10), PG.tambahHari(hariIni(), 7), 'SLA bawaan 7 hari kalender');
  r = await api('GET', '/klaim/sengketa?status=AKTIF&kategori=BUKTI_LAYANAN');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.data.some((x) => x.id === s1.id));
  assert.ok(r.json.meta.rekap.kategori.some((x) => x.kategori === 'BUKTI_LAYANAN'));
  assert.equal((await panggil('lab', 'GET', '/klaim/sengketa')).status, 403);
  assert.equal((await api('POST', `/klaim/sengketa/${s1.id}/eskalasi`, { catatan: 'Tidak sepakat' })).status, 409, 'eskalasi hanya dispute');
  assert.equal((await api('PATCH', `/klaim/sengketa/${s1.id}`, { tenggat: tglLalu(10) })).status, 400, 'tenggat sebelum tanggal terima');
  r = await api('GET', '/klaim/sengketa/opsi-pic?q=Uji A1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(r.json.data.some((o) => o.value === ids.pengguna[0]), 'koder (klaim.koding) muncul sebagai PIC');
  assert.ok(!r.json.data.some((o) => o.value === ids.pengguna[1]), 'petugas lab tidak');
  r = await api('PATCH', `/klaim/sengketa/${s1.id}`, { kategori: 'KODING', pic_id: ids.pengguna[0] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.sengketa.kategori, 'KODING');
  // Lampiran jawaban (PDF) — magic number diperiksa.
  const fd = new FormData();
  fd.append('file', new Blob([Buffer.from('%PDF-1.4\n% lampiran jawaban uji\n%%EOF\n')], { type: 'application/pdf' }), `${P}-laporan-operasi.pdf`);
  fd.append('keterangan', 'Laporan operasi');
  r = await api('POST', `/klaim/sengketa/${s1.id}/lampiran`, fd);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  ids.lampiran.push(r.json.data.id);
  const palsu = new FormData();
  palsu.append('file', new Blob([Buffer.from('bukan pdf')], { type: 'application/pdf' }), 'x.pdf');
  assert.equal((await api('POST', `/klaim/sengketa/${s1.id}/lampiran`, palsu)).status, 400, 'isi bukan PDF ditolak');
  r = await api('GET', `/klaim/sengketa/${s1.id}/lampiran/${ids.lampiran[0]}`);
  assert.equal(r.status, 200);
  assert.match(r.teks, /^%PDF-/);
  r = await api('POST', `/klaim/sengketa/${s1.id}/jawab`, { jawaban: 'Laporan operasi terlampir' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.sengketa.status, 'DIJAWAB');
  assert.equal(r.json.data.sengketa.lampiran.length, 1);
  r = await api('POST', `/klaim/${kid}/kirim`, { manual: true });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  // DISPUTE → kasus pending ditutup, kasus dispute baru → eskalasi TKMKB → hasil LAYAK
  r = await api('POST', `/klaim/${kid}/verifikasi`, { status: 'DISPUTE', kategori: 'INDIKASI_MEDIS', catatan: 'Indikasi implan dipertanyakan' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('GET', `/klaim/${kid}/sengketa`);
  const lama = r.json.data.find((x) => x.id === s1.id);
  const s2 = r.json.data.find((x) => x.jenis === 'DISPUTE');
  assert.equal(lama.status, 'DITUTUP');
  assert.equal(s2.status, 'TERBUKA');
  assert.equal(String(s2.tenggat).slice(0, 10), PG.tambahHari(hariIni(), 14));
  assert.equal((await panggil('koder', 'POST', `/klaim/sengketa/${s2.id}/eskalasi`, { catatan: 'Ajukan ke TKMKB' })).status, 403, 'eskalasi butuh klaim.kelola');
  r = await api('POST', `/klaim/sengketa/${s2.id}/eskalasi`, { catatan: 'Ajukan ke TKMKB wilayah' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.sengketa.status, 'ESKALASI');
  assert.equal((await api('POST', `/klaim/sengketa/${s2.id}/jawab`, { jawaban: 'jawaban lagi' })).status, 409);
  r = await api('POST', `/klaim/sengketa/${s2.id}/hasil-tkmkb`, { hasil: 'LAYAK', tanggal: hariIni(), catatan: 'Sesuai PNPK', nominal_disetujui: 62812400 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.data.sengketa.status, r.json.data.sengketa.hasil, r.json.data.sengketa.tkmkb_hasil], ['SELESAI', 'LAYAK', 'LAYAK']);
  kl = await queryOne('SELECT status, nominal_disetujui FROM klaim WHERE kunjungan_id = ?', [kid]);
  assert.deepEqual([kl.status, Number(kl.nominal_disetujui)], ['LAYAK', 62812400]);
  assert.equal((await api('POST', `/klaim/sengketa/${s2.id}/lampiran`, fd)).status, 409, 'kasus selesai → lampiran ditolak');

  // ---- N2-02 BA kelengkapan & denda ---------------------------------------------------------
  await query('UPDATE klaim SET tgl_kirim = ? WHERE kunjungan_id = ?', [tglLalu(70), kid]);
  const draft = await kunjunganJkn({ hariLalu: 5 });
  assert.equal((await api('POST', '/klaim/ba', { no_ba: `${P}/BA/1`, tgl_ba: tglLalu(60), jenis_rawat: 'RJ', kunjungan_ids: [draft.kid] })).status, 400, 'klaim belum terkirim ditolak');
  assert.equal((await api('POST', '/klaim/ba', { no_ba: `${P}/BA/1`, tgl_ba: PG.tambahHari(hariIni(), 1), jenis_rawat: 'RJ' })).status, 400, 'tanggal BA di masa depan');
  assert.equal((await api('POST', '/klaim/ba', { no_ba: `${P}/BA/1`, tgl_ba: tglLalu(60), jenis_rawat: 'RI', kunjungan_ids: [kid] })).status, 400, 'BA rawat inap menolak klaim RJ');
  r = await api('POST', '/klaim/ba', { no_ba: `${P}/BA/1`, tgl_ba: tglLalu(60), jenis_rawat: 'RJ', periode: tglLalu(60).slice(0, 7), kunjungan_ids: [kid] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const ba = r.json.data;
  ids.ba.push(ba.id);
  assert.equal(ba.items.length, 1);
  const it = ba.items[0];
  assert.equal(it.dasar_nominal, 62812400);
  assert.ok(it.hari_terlambat > 0 && it.berjalan, 'belum dibayar & lewat jatuh tempo');
  assert.equal(it.denda, DN.hitungDenda({ jatuhTempo: ba.jatuh_tempo, hariIni: hariIni(), nominal: 62812400, persen: 1, metode: 'PRORATA' }).denda);
  assert.equal(ba.rekap.estimasi_denda, it.denda);
  assert.equal((await api('POST', '/klaim/ba', { no_ba: `${P}/BA/1`, tgl_ba: tglLalu(60) })).status, 409, 'nomor BA ganda');
  assert.equal((await api('DELETE', `/klaim/ba/${ba.id}`)).status, 409, 'BA berisi klaim tidak bisa dihapus');
  assert.equal((await api('PATCH', `/klaim/ba/${ba.id}`, { denda_diterima: 100000 })).status, 400, 'nominal tanpa tanggal');
  r = await api('PATCH', `/klaim/ba/${ba.id}`, { denda_diterima: 100000, tgl_denda_diterima: hariIni() });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.rekap.selisih_denda, 100000 - it.denda);
  r = await api('GET', `/klaim/ba?dari=${tglLalu(61)}&format=csv`);
  assert.equal(r.status, 200);
  assert.match(r.ct, /text\/csv/);
  assert.ok(r.teks.includes(`${P}/BA/1`));
  assert.equal((await panggil('lab', 'GET', '/klaim/ba')).status, 403);
  assert.equal((await panggil('koder', 'POST', '/klaim/ba', { no_ba: `${P}/BA/9`, tgl_ba: hariIni() })).status, 403);
  // Pembayaran setelah jatuh tempo → denda berhenti dihitung pada tanggal bayar.
  r = await api('POST', '/klaim/bayar', { tanggal: hariIni(), items: [{ kunjungan_id: kid, nominal: 62812400 }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('GET', `/klaim/ba/${ba.id}`);
  assert.equal(r.json.data.items[0].berjalan, false);
  r = await api('DELETE', `/klaim/ba/${ba.id}/klaim/${kid}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.items.length, 0);
});

test('N2-01 impor massal hasil verifikasi: periksa (pratinjau) → tolak bila bergalat → proses dengan lewati galat', e2e, async () => {
  const k = await kunjunganJkn({ hariLalu: 20 });
  await query("INSERT INTO klaim (kunjungan_id, no_sep, status, tarif_rs, tarif_klaim, tgl_kirim) VALUES (?, ?, 'TERKIRIM', 250000, 215600, ?)", [k.kid, k.noSep, tglLalu(10)]);
  const csv = ['no_sep;status;tanggal;kategori;alasan;nominal_disetujui', `${k.noSep};pending;${tglLalu(1)};Bukti pelayanan / berkas pendukung;Resume belum ditandatangani;`, `${P}TIDAKADA;LAYAK;;;;`, `=HYPERLINK("x");LAYAK;;;;`].join('\n');
  const berkas = () => {
    const fd = new FormData();
    fd.append('berkas', new Blob([csv], { type: 'text/csv' }), `${P}-verifikasi.csv`);
    return fd;
  };
  let r = await api('POST', '/klaim/sengketa/impor/periksa', berkas());
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.data.total, r.json.data.valid, r.json.data.bergalat], [3, 1, 2]);
  assert.equal(r.json.data.baris[0].kategori, 'BUKTI_LAYANAN');
  assert.ok(r.json.data.baris[2].galat.some((g) => /rumus/.test(g)));
  assert.equal((await queryOne('SELECT status FROM klaim WHERE kunjungan_id = ?', [k.kid])).status, 'TERKIRIM', 'periksa tidak menyimpan');
  r = await api('POST', '/klaim/sengketa/impor/proses', berkas());
  assert.equal(r.status, 422, 'ada baris bergalat tanpa lewati_galat');
  assert.equal((await panggil('koder', 'POST', '/klaim/sengketa/impor/periksa', berkas())).status, 403);
  const fd = berkas();
  fd.append('lewati_galat', 'true');
  r = await api('POST', '/klaim/sengketa/impor/proses', fd);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual([r.json.data.diproses, r.json.data.dilewati], [1, 2]);
  const kl = await queryOne('SELECT id, status, tgl_verifikasi FROM klaim WHERE kunjungan_id = ?', [k.kid]);
  assert.equal(kl.status, 'PENDING');
  assert.equal(String(kl.tgl_verifikasi).slice(0, 10), tglLalu(1));
  const s = await queryOne('SELECT * FROM klaim_sengketa WHERE klaim_id = ?', [kl.id]);
  assert.deepEqual([s.sumber, s.kategori, s.jenis], ['IMPOR', 'BUKTI_LAYANAN', 'PENDING']);
  r = await api('GET', '/klaim/sengketa/impor/riwayat');
  assert.ok(r.json.data.some((x) => x.nama_berkas === `${P}-verifikasi.csv` && x.diproses === 1));
  r = await api('GET', '/klaim/sengketa/impor/templat?format=csv');
  assert.equal(r.status, 200);
  assert.match(r.teks, /no_sep,status,tanggal/);
});

test('N1-08 payor bayi baru lahir: generate_claim_number → nomor_sep E-Klaim, payor_cd & klaim ibu wajib', e2e, async () => {
  const k = await kunjunganJkn({ dx: 'P07.1', hariLalu: 2, sep: false }).catch(async () => kunjunganJkn({ dx: 'A09', hariLalu: 2, sep: false }));
  let r = await api('GET', '/klaim/pengaturan-lanjut');
  assert.equal(r.status, 200);
  const pg = r.json.data;
  assert.equal(pg.payor.find((p) => p.kode === 'BAYI_BARU_LAHIR').payor_cd, '', 'payor_cd 73 tidak dikarang');
  assert.equal((await api('PUT', '/klaim/pengaturan-lanjut', { ...pg, payor: pg.payor.filter((p) => p.kode !== 'JKN') })).status, 422, 'payor JKN wajib ada');
  assert.equal((await panggil('koder', 'PUT', '/klaim/pengaturan-lanjut', pg)).status, 403);
  assert.equal((await api('POST', `/klaim/${k.kid}/nomor-klaim`, {})).status, 409, 'payor JKN tidak memakai nomor klaim');
  assert.equal((await api('PUT', `/klaim/${k.kid}/payor`, { payor_kode: 'TIDAKADA' })).status, 400);
  r = await api('PUT', `/klaim/${k.kid}/payor`, { payor_kode: 'BAYI_BARU_LAHIR' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('POST', `/klaim/${k.kid}/nomor-klaim`, {});
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const nomor = r.json.data.nomor_klaim;
  assert.match(nomor, /^0000000ICC26\d{6}$/);
  assert.equal((await api('POST', `/klaim/${k.kid}/nomor-klaim`, {})).status, 409, 'nomor sudah ada');
  assert.equal((await api('PUT', `/klaim/${k.kid}/payor`, { payor_kode: 'JKN' })).status, 409, 'payor terkunci setelah nomor klaim');
  // Audit: SEP digantikan nomor klaim → siap.
  r = await api('POST', `/klaim/${k.kid}/siap`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('POST', `/klaim/${k.kid}/grouping`);
  assert.equal(r.status, 409, 'payor_cd belum diisi');
  assert.match(r.json.error.message, /payor_cd/);
  r = await api('PUT', '/klaim/pengaturan-lanjut', { ...pg, payor: pg.payor.map((p) => (p.kode === 'BAYI_BARU_LAHIR' ? { ...p, payor_cd: 'UJIBBL' } : p)) });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('POST', `/klaim/${k.kid}/grouping`);
  assert.equal(r.status, 409, 'nomor klaim ibu wajib');
  r = await api('PUT', `/klaim/${k.kid}/data-eklaim`, { koreksi: { nomor_klaim_ibu: '0301R0011126V000001', bayi_lahir_status_cd: 2 } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await api('POST', `/klaim/${k.kid}/grouping`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const log = (await rekam()).filter((x) => x.layanan === 'EKLAIM');
  assert.ok(log.some((x) => x.path === 'ws.php#generate_claim_number'));
  const nc = log.filter((x) => x.path === 'ws.php#new_claim' && x.body.data.nomor_sep === nomor);
  assert.equal(nc.length, 1, 'new_claim memakai nomor klaim');
  const sd = log.filter((x) => x.path === 'ws.php#set_claim_data' && x.body.data.nomor_sep === nomor).at(-1).body.data;
  assert.deepEqual([sd.payor_id, sd.payor_cd, sd.nomor_kartu, sd.nomor_kartu_t, sd.bayi_lahir_status_cd], ['73', 'UJIBBL', '0301R0011126V000001', 'klaim_ibu', 2]);
  assert.deepEqual(log.filter((x) => [nomor].includes(x.body?.data?.nomor_sep) || x.path === 'ws.php#generate_claim_number').flatMap((x) => x.masalah ?? []), []);
});

test('N2-07 tim PK: izin khusus, register kasus (transisi & validasi), tindak lanjut, analitik, laporan', e2e, async () => {
  assert.equal((await panggil('koder', 'GET', '/klaim/fraud/analitik')).status, 403, 'koder tanpa klaim.fraud');
  assert.equal((await panggil('koder', 'GET', '/klaim/fraud/kasus')).status, 403);
  let r = await panggil('pk', 'GET', `/klaim/fraud/analitik?dari=${tglLalu(90)}&sampai=${hariIni()}`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  for (const k of ['dpjp', 'koder', 'upcoding', 'readmisi', 'fragmentasi', 'cppt_identik', 'ringkas']) assert.ok(k in r.json.data, k);
  assert.equal((await panggil('pk', 'GET', `/klaim/fraud/analitik?dari=${hariIni()}&sampai=${tglLalu(5)}`)).status, 400);
  assert.equal((await panggil('pk', 'POST', '/klaim/fraud/kasus', { tgl_temuan: hariIni(), sumber: 'ANALITIK', jenis: 'UPCODING', uraian: 'pendek' })).status, 422);
  assert.equal((await panggil('pk', 'POST', '/klaim/fraud/kasus', { tgl_temuan: hariIni(), sumber: 'ANALITIK', jenis: 'UPCODING', terlapor_tipe: 'DPJP', uraian: 'Proporsi severity III jauh di atas rerata RS' })).status, 422, 'DPJP terlapor wajib dipilih');
  r = await panggil('pk', 'POST', '/klaim/fraud/kasus', { tgl_temuan: hariIni(), sumber: 'ANALITIK', jenis: 'UPCODING', terlapor_tipe: 'KODER', terlapor_pengguna_id: ids.pengguna[0], uraian: `${P} Penambahan diagnosis sekunder tanpa dukungan RME`, nilai_potensi: 1500000, indikator: { z: 3.2 } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const kasus = r.json.data;
  ids.kasus.push(kasus.id);
  assert.match(kasus.no_kasus, new RegExp(`^PK-${hariIni().slice(0, 4)}-\\d{4}$`));
  assert.equal((await panggil('pk', 'PATCH', `/klaim/fraud/kasus/${kasus.id}`, { status: 'TERBUKTI' })).status, 409, 'DUGAAN → TERBUKTI harus lewat investigasi');
  assert.equal((await panggil('pk', 'PATCH', `/klaim/fraud/kasus/${kasus.id}`, { status: 'INVESTIGASI' })).status, 200);
  assert.equal((await panggil('pk', 'PATCH', `/klaim/fraud/kasus/${kasus.id}`, { status: 'TERBUKTI' })).status, 400, 'kesimpulan wajib');
  r = await panggil('pk', 'POST', `/klaim/fraud/kasus/${kasus.id}/tindak-lanjut`, { tanggal: hariIni(), tindakan: 'AUDIT_KODING', catatan: 'Audit 20 berkas koder' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await panggil('pk', 'POST', `/klaim/fraud/kasus/${kasus.id}/tindak-lanjut`, { tanggal: tglLalu(3), tindakan: 'AUDIT_KODING', catatan: 'sebelum temuan' })).status, 400);
  r = await panggil('pk', 'PATCH', `/klaim/fraud/kasus/${kasus.id}`, { status: 'TERBUKTI', kesimpulan: '3 dari 20 berkas menambah komorbid tanpa bukti', rekomendasi: 'Pembinaan koder & koreksi klaim', nilai_pengembalian: 900000 });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'TERBUKTI');
  assert.ok(r.json.data.tindak_lanjut.length >= 3);
  r = await panggil('pk', 'PATCH', `/klaim/fraud/kasus/${kasus.id}`, { status: 'DITUTUP' });
  assert.equal(r.status, 200);
  assert.equal((await panggil('pk', 'PATCH', `/klaim/fraud/kasus/${kasus.id}`, { uraian: 'ubah setelah ditutup ......' })).status, 409);
  r = await panggil('pk', 'GET', `/klaim/fraud/laporan?tahun=${hariIni().slice(0, 4)}`);
  assert.equal(r.status, 200);
  assert.ok(r.json.data.per_jenis.some((x) => x.jenis === 'UPCODING' && x.ditutup >= 1));
  r = await panggil('pk', 'GET', `/klaim/fraud/laporan?tahun=${hariIni().slice(0, 4)}&format=csv`);
  assert.match(r.ct, /text\/csv/);
  assert.equal((await panggil('pk', 'GET', '/klaim/fraud/kasus/999999999')).status, 404);
  r = await panggil('pk', 'GET', '/klaim/fraud/opsi/koder?q=Uji A1');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal((await panggil('pk', 'GET', '/klaim/fraud/opsi/pasien')).status, 400);
  assert.equal((await panggil('koder', 'GET', '/klaim/fraud/opsi/dpjp')).status, 403);
});
