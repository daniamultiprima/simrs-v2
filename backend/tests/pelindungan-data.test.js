/**
 * Uji PELINDUNGAN DATA PRIBADI (P1-05), MODE DOWNTIME (P1-06), ASESMEN KEAMANAN (P1-14).
 *   - Fungsi murni: SLA 3×24 jam & eskalasi, otorisasi pemohon, retensi vs penghapusan, matriks risiko DPIA,
 *     biaya salinan, enkripsi snapshot (server & frasa sandi), header input susulan, skor asesmen.
 *   - E2E dalam proses (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI:
 *     izin ditolak, ROPA/prosesor/DPIA (pemisahan tugas DPO), tiket salinan RM (verifikasi → siapkan →
 *     setujui oleh orang lain → serah → selesai), penghapusan dibatasi retensi, insiden + notifikasi,
 *     portal pasien, kejadian downtime + checklist, input susulan via header, snapshot terenkripsi,
 *     asesmen ASVS + temuan pentest.
 *
 *   DB_HOST=127.0.0.1 DB_PORT=3307 DB_NAME=gap_c_test node --test tests/pelindungan-data.test.js
 * Bagian E2E dilewati bila DB tidak terjangkau, memakai port 3306 (DB kerja), atau migrasi 620–623 belum ada.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const pdp = await import('../src/modules/pelindungan-data/pdp.service.js');
const snap = await import('../src/modules/downtime/snapshot.js');
const sus = await import('../src/modules/downtime/susulan.js');
const cek = await import('../src/modules/asesmen-keamanan/cek-otomatis.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ssa_kontrol'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 620–623 tidak tersedia' };

// =============================================================================
// FUNGSI MURNI
// =============================================================================
test('statusSla: tahap verifikasi lalu layanan; level mendekati & lewat', () => {
  const base = { status: 'BARU', diterima_at: '2026-11-01 08:00:00', tenggat_verifikasi_at: '2026-11-02 08:00:00', terverifikasi_at: null, tenggat_at: null };
  let s = pdp.statusSla(base, new Date('2026-11-01T10:00:00'));
  assert.equal(s.tahap, 'VERIFIKASI');
  assert.equal(s.level, 0);
  assert.equal(pdp.statusSla(base, new Date('2026-11-02T01:00:00')).level, 1); // 71% terpakai
  assert.equal(pdp.statusSla(base, new Date('2026-11-02T08:00:01')).level, 2);
  const v = { ...base, status: 'DIVERIFIKASI', terverifikasi_at: '2026-11-01 09:00:00', tenggat_at: '2026-11-04 09:00:00' };
  s = pdp.statusSla(v, new Date('2026-11-01T10:00:00'));
  assert.equal(s.tahap, 'LAYANAN');
  assert.equal(s.tenggat, '2026-11-04 09:00:00');
  assert.equal(pdp.statusSla({ ...v, status: 'SELESAI' }), null);
  assert.equal(pdp.tambahJam('2026-11-01 09:00:00', 72), '2026-11-04 09:00:00');
});

test('cekOtorisasi: pemohon pihak lain wajib otorisasi sah; wali pasien anak cukup verifikasi hubungan', () => {
  assert.equal(pdp.cekOtorisasi({ hubungan: 'DIRI_SENDIRI', otorisasi: 'TIDAK_PERLU' }), null);
  assert.match(pdp.cekOtorisasi({ hubungan: 'KUASA', otorisasi: 'TIDAK_PERLU' }), /tidak sah/);
  assert.equal(pdp.cekOtorisasi({ hubungan: 'KUASA', otorisasi: 'SURAT_KUASA' }), null);
  assert.match(pdp.cekOtorisasi({ hubungan: 'PENEGAK_HUKUM', otorisasi: 'SURAT_KUASA' }), /tidak sah/);
  assert.equal(pdp.cekOtorisasi({ hubungan: 'PENEGAK_HUKUM', otorisasi: 'PERMINTAAN_RESMI_APH' }), null);
  assert.equal(pdp.cekOtorisasi({ hubungan: 'ORANG_TUA_WALI', otorisasi: 'TIDAK_PERLU', umurPasien: 7 }), null);
  assert.match(pdp.cekOtorisasi({ hubungan: 'ORANG_TUA_WALI', otorisasi: 'TIDAK_PERLU', umurPasien: 30 }), /tidak sah/);
  assert.throws(() => pdp.assertTransisi('SELESAI', 'DIPROSES'), /tidak dapat/);
});

test('cekRetensiPenghapusan: RM dalam masa retensi tidak boleh dihapus; pelestarian; jatuh tempo', () => {
  const aturan = { masa_aktif_tahun: 5, masa_inaktif_tahun: 20 };
  let r = pdp.cekRetensiPenghapusan({ terakhir: '2025-06-01', aturan, pelestarian: null, hariIni: '2026-11-06' });
  assert.equal(r.boleh_hapus_rm, false);
  assert.equal(r.tanggal_boleh, '2050-06-01');
  assert.match(r.alasan, /Permenkes 24\/2022/);
  r = pdp.cekRetensiPenghapusan({ terakhir: '1990-01-01', aturan, pelestarian: null, hariIni: '2026-11-06' });
  assert.equal(r.boleh_hapus_rm, true);
  r = pdp.cekRetensiPenghapusan({ terakhir: '1990-01-01', aturan, pelestarian: { alasan: 'KASUS_HUKUM', sampai: null }, hariIni: '2026-11-06' });
  assert.equal(r.boleh_hapus_rm, false);
  assert.equal(pdp.cekRetensiPenghapusan({ terakhir: null, aturan, pelestarian: null }).boleh_hapus_rm, true);
});

test('DPIA: skor residu tertinggi & tingkat; biaya salinan dibatasi maksimum', () => {
  assert.deepEqual(pdp.evaluasiDpia([]), { skor_tertinggi: null, tingkat: null });
  const e = pdp.evaluasiDpia([{ kemungkinan: 5, dampak: 5, kemungkinan_residu: 2, dampak_residu: 3 }, { kemungkinan: 3, dampak: 4 }]);
  assert.equal(e.skor_tertinggi, 12);
  assert.equal(e.tingkat, 'TINGGI');
  assert.equal(pdp.tingkatRisiko(4), 'RENDAH');
  assert.equal(pdp.tingkatRisiko(16), 'SANGAT_TINGGI');
  const cfg = { biaya_salinan_aktif: true, biaya_salinan_per_dokumen: 15000, biaya_salinan_maks: 50000 };
  assert.equal(pdp.hitungBiayaSalinan(2, cfg), 30000);
  assert.equal(pdp.hitungBiayaSalinan(10, cfg), 50000);
  assert.equal(pdp.hitungBiayaSalinan(10, { ...cfg, biaya_salinan_aktif: false }), 0);
});

test('Snapshot: enkripsi server & frasa sandi bolak-balik; tag GCM menolak manipulasi; aturan frasa', async () => {
  const key = crypto.randomBytes(32);
  const c = snap.enkripsiServer(Buffer.from('rahasia pasien'), key);
  assert.equal(snap.dekripsiServer(c, key).toString(), 'rahasia pasien');
  c[c.length - 1] ^= 1;
  assert.throws(() => snap.dekripsiServer(c, key));
  const paket = await snap.enkripsiFrasa(Buffer.from('{"a":1}'), 'frasa-sandi-panjang-1', 1000);
  assert.equal((await snap.dekripsiFrasa(paket, 'frasa-sandi-panjang-1')).toString(), '{"a":1}');
  await assert.rejects(() => snap.dekripsiFrasa(paket, 'frasa-sandi-salah-xx'));
  assert.match(snap.cekFrasa('pendek'), /12/);
  assert.match(snap.cekFrasa('aaaaaaaaaaaaaa'), /mudah/);
  assert.match(snap.cekFrasa('budi.santoso-2026', 'budi.santoso'), /nama pengguna/);
  assert.equal(snap.cekFrasa('Kopi-Pagi-Ruang-Melati-7'), null);
  assert.equal(snap.perluSnapshot({ snapshot_aktif: false, interval_menit: 60 }, null), false);
  assert.equal(snap.perluSnapshot({ snapshot_aktif: true, interval_menit: 60 }, null), true);
  assert.equal(snap.perluSnapshot({ snapshot_aktif: true, interval_menit: 60 }, '2026-11-06 08:00:00', new Date('2026-11-06T08:30:00')), false);
  assert.equal(snap.perluSnapshot({ snapshot_aktif: true, interval_menit: 60 }, '2026-11-06 08:00:00', new Date('2026-11-06T09:00:00')), true);
});

test('HTML luring: data hanya terenkripsi, CSP berhash cocok dengan skrip, tidak ada injeksi', async () => {
  const paket = await snap.enkripsiFrasa(Buffer.from(JSON.stringify({ nama: 'SITI AMINAH' })), 'frasa-sandi-panjang-1', 1000);
  const html = snap.htmlLuring(paket, { judul: 'Snapshot <script>alert(1)</script>', diunduhOleh: 'Ns. Dewi', diunduhAt: '2026-11-06 10:00:00' });
  assert.ok(!html.includes('SITI AMINAH'));
  assert.ok(!html.includes('<script>alert(1)'));
  const skrip = html.match(/<script>([\s\S]*)<\/script><\/body>/)[1];
  const hash = crypto.createHash('sha256').update(skrip, 'utf8').digest('base64');
  assert.ok(html.includes(`'sha256-${hash}'`), 'hash CSP harus cocok dengan skrip');
  assert.ok(!/innerHTML/.test(skrip), 'render wajib textContent');
});

test('Input susulan: urai header, masa berlaku kejadian, di luar periode', () => {
  const h = sus.uraiHeader(`k=12; w=2026-11-06T08:15; a=${encodeURIComponent('SIMRS mati, data dari formulir kertas')}`);
  assert.deepEqual(h, { kejadianId: 12, waktuAsli: '2026-11-06 08:15:00', alasan: 'SIMRS mati, data dari formulir kertas' });
  assert.equal(sus.uraiHeader('k=abc; a=alasan panjang'), null);
  assert.equal(sus.uraiHeader('k=1; a=abc'), null); // alasan terlalu pendek
  assert.equal(sus.uraiHeader('k=1; w=kemarin; a=alasan panjang'), null);
  assert.equal(sus.uraiHeader('k=1; a=%E0%A4%A'), null); // URI rusak
  const now = new Date('2026-11-10T10:00:00');
  assert.equal(sus.bolehSusulan({ status: 'PULIH' }, now), true);
  assert.equal(sus.bolehSusulan({ status: 'DITUTUP', ditutup_at: '2026-11-05 10:00:00' }, now), true);
  assert.equal(sus.bolehSusulan({ status: 'DITUTUP', ditutup_at: '2026-11-01 10:00:00' }, now), false);
  const k = { mulai_at: '2026-11-06 07:00:00', selesai_at: '2026-11-06 11:00:00' };
  assert.equal(sus.diLuarPeriode(k, '2026-11-06 08:00:00'), false);
  assert.equal(sus.diLuarPeriode(k, '2026-11-06 06:30:00'), false); // toleransi 1 jam
  assert.equal(sus.diLuarPeriode(k, '2026-11-06 12:00:00'), true);
});

test('Asesmen: skor (sebagian = 0,5; tidak berlaku dikeluarkan) & evaluasi cek otomatis', () => {
  assert.equal(cek.hitungSkor(['MEMENUHI', 'SEBAGIAN', 'TIDAK_MEMENUHI', 'TIDAK_BERLAKU']), 50);
  assert.equal(cek.hitungSkor(['TIDAK_BERLAKU']), null);
  assert.equal(cek.evaluasi.password_min(12).status, 'MEMENUHI');
  assert.equal(cek.evaluasi.password_min(8).status, 'SEBAGIAN');
  assert.equal(cek.evaluasi.admin_2fa({ wajib: 80, tanpa: 0 }).status, 'MEMENUHI');
  assert.equal(cek.evaluasi.admin_2fa({ wajib: 0, tanpa: 2 }).status, 'TIDAK_MEMENUHI');
  assert.equal(cek.evaluasi.backup(null).status, 'TIDAK_MEMENUHI');
  assert.equal(cek.evaluasi.backup(3).status, 'MEMENUHI');
  assert.equal(cek.evaluasi.pks({ aktif: 2, tanpaKlausul: 0, kedaluwarsa: 0 }).status, 'MEMENUHI');
  assert.equal(cek.TENGGAT_HARI.KRITIS, 7);
});

// =============================================================================
// E2E
// =============================================================================
let server;
let base;
const cookies = {};
const T = `TPDP${Date.now().toString().slice(-6)}`;
const ids = { pasien: [], kunjungan: [], pengguna: [], peran: [], permintaan: [], ropa: [], prosesor: [], dpia: [], insiden: [], kejadian: [], snapshot: [], asesmen: [], pentest: [], temuan: [], portalSesi: [] };

after(async () => {
  if (dbOk) {
    const del = async (sql, v) => (v.length ? query(sql, [v]).catch((e) => console.error('[bersih pdp]', e.message)) : null);
    await del('DELETE s FROM pdp_rilis_serah s JOIN pdp_rilis r ON r.id = s.rilis_id WHERE r.permintaan_id IN (?)', ids.permintaan);
    await del('DELETE FROM pdp_rilis WHERE permintaan_id IN (?)', ids.permintaan);
    await del('DELETE FROM pdp_permintaan_log WHERE permintaan_id IN (?)', ids.permintaan);
    await del('DELETE FROM pdp_permintaan WHERE id IN (?)', ids.permintaan);
    await del('DELETE FROM pdp_dpia WHERE id IN (?)', ids.dpia);
    await del('DELETE FROM pdp_ropa_prosesor WHERE ropa_id IN (?)', ids.ropa);
    await del('DELETE FROM pdp_ropa WHERE id IN (?)', ids.ropa);
    await del('DELETE FROM pdp_insiden WHERE id IN (?)', ids.insiden);
    await del('DELETE FROM pdp_prosesor WHERE id IN (?)', ids.prosesor);
    await del('DELETE FROM input_susulan WHERE kejadian_id IN (?)', ids.kejadian);
    await del('DELETE FROM downtime_kejadian WHERE id IN (?)', ids.kejadian);
    if (ids.snapshot.length) {
      for (const s of await query('SELECT berkas FROM downtime_snapshot WHERE id IN (?)', [ids.snapshot])) fs.rmSync(path.join(snap.DIR, s.berkas), { force: true });
    }
    await del('DELETE FROM downtime_snapshot_unduh WHERE snapshot_id IN (?)', ids.snapshot);
    await del('DELETE FROM downtime_snapshot WHERE id IN (?)', ids.snapshot);
    await del('DELETE FROM keamanan_temuan WHERE id IN (?)', ids.temuan);
    await del('DELETE FROM keamanan_pentest WHERE id IN (?)', ids.pentest);
    await del('DELETE FROM ssa_hasil WHERE asesmen_id IN (?)', ids.asesmen);
    await del('DELETE FROM ssa_asesmen WHERE id IN (?)', ids.asesmen);
    await query("DELETE FROM pengaturan WHERE kunci IN ('downtime', 'pdp')").catch(() => {});
    await del('DELETE FROM portal_sesi WHERE id IN (?)', ids.portalSesi);
    await del('DELETE FROM pasien_notifikasi WHERE pasien_id IN (?)', ids.pasien);
    await del('DELETE FROM emar WHERE kunjungan_id IN (?)', ids.kunjungan);
    await del('DELETE FROM akses_rm_log WHERE pasien_id IN (?)', ids.pasien);
    await del('DELETE FROM kunjungan WHERE id IN (?)', ids.kunjungan);
    await del('DELETE FROM pasien WHERE id IN (?)', ids.pasien);
    await del('DELETE FROM pengguna WHERE id IN (?)', ids.pengguna);
    await del('DELETE FROM peran WHERE id IN (?)', ids.peran);
  }
  server?.close();
  await pool.end();
});

const tokenUntuk = (u) => `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi ?? 0, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
async function akun(label, level, izin) {
  const peran = await query('INSERT INTO peran (kode, nama, level, izin) VALUES (?, ?, ?, ?)', [`${T}_${label}`.slice(0, 30), `${label} uji`, level, JSON.stringify(izin)]);
  ids.peran.push(peran.insertId);
  const u = await query("INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, 'x', ?)", [`${T}.${label}`.toLowerCase(), `${label} Uji`, peran.insertId]);
  ids.pengguna.push(u.insertId);
  cookies[label] = tokenUntuk({ id: u.insertId, token_versi: 0 });
  return u.insertId;
}

async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  cookies.admin = tokenUntuk(await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'"));
  await akun('staf', 40, ['dashboard.lihat', 'pdp.lihat', 'permintaan_data.lihat', 'permintaan_data.kelola', 'permintaan_data.serahkan', 'downtime.lihat', 'asesmen_keamanan.kelola']);
  await akun('kepala', 60, ['dashboard.lihat', 'pdp.lihat', 'pdp.kelola', 'pdp.dpo', 'pdp.insiden', 'permintaan_data.lihat', 'permintaan_data.setujui', 'downtime.lihat', 'downtime.kelola', 'downtime.snapshot', 'asesmen_keamanan.kelola']);
  await akun('lain', 40, ['dashboard.lihat']);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const api = (siapa, method, p, body, headers = {}) =>
  fetch(`${base}${p}`, { method, headers: { Cookie: cookies[siapa] ?? '', 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => {
    const ct = r.headers.get('content-type') ?? '';
    return { status: r.status, json: ct.includes('json') ? await r.json() : null, text: ct.includes('json') ? null : await r.text(), headers: r.headers };
  });
const jelas = (r) => JSON.stringify(r.json ?? r.text).slice(0, 400);

async function pasien(label, { lahir = '1980-05-05', kunjungan = '2026-10-01 09:00:00', jenis = 'RJ', status = 'SELESAI' } = {}) {
  const p = await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'P', ?)", [`${T.slice(-6)}${ids.pasien.length}`.slice(-12), `${T} ${label}`, lahir]);
  ids.pasien.push(p.insertId);
  if (kunjungan) {
    const unit = await queryOne(jenis === 'RI' ? "SELECT id FROM unit WHERE jenis = 'RAWAT_INAP' AND deleted_at IS NULL ORDER BY id LIMIT 1" : 'SELECT id FROM unit WHERE aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1');
    const pj = await queryOne("SELECT id FROM penjamin WHERE kode = 'UMUM'");
    const k = await query('INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, penjamin_id, status, waktu_daftar) VALUES (?, ?, ?, ?, ?, ?, ?)', [`${T}-${ids.kunjungan.length}`, p.insertId, jenis, unit.id, pj.id, status, kunjungan]);
    ids.kunjungan.push(k.insertId);
    return { id: p.insertId, kunjunganId: k.insertId };
  }
  return { id: p.insertId };
}

test('E2E izin: pengguna tanpa izin ditolak di semua modul baru', opts, async () => {
  await siapkan();
  for (const [m, p, b] of [
    ['GET', '/pelindungan-data/ropa'], ['GET', '/pelindungan-data/permintaan'], ['GET', '/pelindungan-data/insiden'], ['POST', '/pelindungan-data/permintaan', { jenis: 'AKSES', pemohon_nama: 'X', uraian: 'X' }],
    ['GET', '/downtime/kejadian'], ['POST', '/downtime/snapshot'], ['GET', '/asesmen-keamanan/temuan'], ['POST', '/asesmen-keamanan/asesmen', { judul: 'x', periode: 'x' }],
  ]) {
    const r = await api('lain', m, p, b);
    assert.equal(r.status, 403, `${m} ${p} → ${r.status}`);
  }
  // Staf (tanpa pdp.insiden / pdp.kelola) tidak boleh membuka register insiden / mengubah ROPA.
  assert.equal((await api('staf', 'GET', '/pelindungan-data/insiden')).status, 403);
  assert.equal((await api('staf', 'POST', '/pelindungan-data/ropa', {})).status, 403);
  assert.equal((await api('staf', 'POST', '/downtime/snapshot/1/unduh', { frasa: 'x', alasan: 'x' })).status, 403);
  // Status downtime ringan boleh semua staf login.
  assert.equal((await api('lain', 'GET', '/downtime/status')).status, 200);
});

test('E2E ROPA, prosesor/PKS & DPIA (DPO bukan penyusun, versi revisi)', opts, async () => {
  await siapkan();
  let r = await api('admin', 'POST', '/pelindungan-data/prosesor', { nama: `${T} WA Gateway`, jenis: 'PESAN_WA_SMS_EMAIL', layanan: 'Kirim notifikasi WA', kode_integrasi: 'TIDAK_ADA' });
  assert.equal(r.status, 400, jelas(r));
  r = await api('admin', 'POST', '/pelindungan-data/prosesor', { nama: `${T} WA Gateway`, jenis: 'PESAN_WA_SMS_EMAIL', layanan: 'Kirim notifikasi WA', lokasi_data: 'LUAR_NEGERI' });
  assert.equal(r.status, 422, jelas(r)); // negara wajib
  r = await api('admin', 'POST', '/pelindungan-data/prosesor', { nama: `${T} WA Gateway`, jenis: 'PESAN_WA_SMS_EMAIL', layanan: 'Kirim notifikasi WA', no_pks: 'PKS/01/2026', tanggal_pks: '2026-01-01', berlaku_sampai: '2027-12-31', klausul_pdp: true, kategori_data: ['No. HP'] });
  assert.equal(r.status, 201, jelas(r));
  const prsId = r.json.data.id;
  ids.prosesor.push(prsId);

  r = await api('kepala', 'POST', '/pelindungan-data/ropa', { kode: `${T}-R1`.toUpperCase(), nama: 'Notifikasi WA', tujuan: 'Pengingat kontrol', dasar_pemrosesan: 'PERSETUJUAN' });
  assert.equal(r.status, 422, jelas(r));
  assert.ok(r.json.error.details.consent_template_kode);
  r = await api('kepala', 'POST', '/pelindungan-data/ropa', { kode: `${T}-R1`.toUpperCase(), nama: 'Notifikasi WA', tujuan: 'Pengingat kontrol', dasar_pemrosesan: 'PERSETUJUAN', consent_template_kode: 'GENERAL', kategori_data: ['No. HP', 'Jadwal kontrol'], prosesor_ids: [prsId], perlu_dpia: true, status: 'AKTIF' });
  assert.equal(r.status, 201, jelas(r));
  const ropaId = r.json.data.id;
  ids.ropa.push(ropaId);
  assert.equal(r.json.data.prosesor.length, 1);
  assert.equal((await api('admin', 'DELETE', `/pelindungan-data/prosesor/${prsId}`)).status, 409); // masih tertaut

  r = await api('kepala', 'POST', '/pelindungan-data/dpia', { judul: 'DPIA notifikasi WA', ropa_id: ropaId, pemicu: ['DATA_SPESIFIK'], deskripsi: 'Pengiriman pengingat via WA', risiko: [{ risiko: 'Salah kirim nomor', kemungkinan: 3, dampak: 4 }] });
  assert.equal(r.status, 201, jelas(r));
  const dpiaId = r.json.data.id;
  ids.dpia.push(dpiaId);
  assert.equal(r.json.data.tingkat, 'TINGGI');
  r = await api('kepala', 'POST', `/pelindungan-data/dpia/${dpiaId}/ajukan`);
  assert.equal(r.status, 400, jelas(r)); // mitigasi wajib
  await api('kepala', 'PATCH', `/pelindungan-data/dpia/${dpiaId}`, { risiko: [{ risiko: 'Salah kirim nomor', kemungkinan: 3, dampak: 4, mitigasi: 'Verifikasi nomor OTP', kemungkinan_residu: 1, dampak_residu: 4 }] });
  r = await api('kepala', 'POST', `/pelindungan-data/dpia/${dpiaId}/ajukan`);
  assert.equal(r.status, 200, jelas(r));
  assert.equal(r.json.data.tingkat, 'RENDAH');
  r = await api('kepala', 'POST', `/pelindungan-data/dpia/${dpiaId}/putuskan`, { setuju: true, saran_dpo: 'OK' });
  assert.equal(r.status, 403, jelas(r)); // penyusun sendiri
  r = await api('admin', 'POST', `/pelindungan-data/dpia/${dpiaId}/putuskan`, { setuju: true, saran_dpo: 'Mitigasi memadai' });
  assert.equal(r.status, 200, jelas(r));
  r = await api('kepala', 'POST', `/pelindungan-data/dpia/${dpiaId}/revisi`);
  assert.equal(r.status, 201, jelas(r));
  const v2 = r.json.data.id;
  ids.dpia.push(v2);
  assert.equal(r.json.data.versi, 2);
  await api('kepala', 'POST', `/pelindungan-data/dpia/${v2}/ajukan`);
  r = await api('admin', 'POST', `/pelindungan-data/dpia/${v2}/putuskan`, { setuju: true, saran_dpo: 'Versi 2 disetujui' });
  assert.equal(r.status, 200, jelas(r));
  assert.equal((await queryOne('SELECT status FROM pdp_dpia WHERE id = ?', [dpiaId])).status, 'DIGANTI');
});

test('E2E salinan RM: verifikasi → siapkan → setujui (orang lain) → serah → selesai; SLA 3×24 jam', opts, async () => {
  await siapkan();
  const p = await pasien('SALINAN');
  let r = await api('staf', 'POST', '/pelindungan-data/permintaan', { jenis: 'SALINAN_RM', pemohon_nama: 'Kuasa Pasien', pemohon_hubungan: 'KUASA', uraian: 'Minta salinan resume' });
  assert.equal(r.status, 422, jelas(r)); // pasien wajib
  r = await api('staf', 'POST', '/pelindungan-data/permintaan', { jenis: 'SALINAN_RM', pasien_id: p.id, pemohon_nama: 'Hendra Wijaya', pemohon_hubungan: 'KUASA', pemohon_hp: '081234567890', uraian: 'Minta salinan resume medis untuk asuransi' });
  assert.equal(r.status, 201, jelas(r));
  const id = r.json.data.id;
  ids.permintaan.push(id);
  assert.equal(r.json.data.sla.tahap, 'VERIFIKASI');
  assert.match(r.json.data.pemohon_hp, /•/); // disamarkan untuk staf tanpa akses.lihat_lengkap

  assert.equal((await api('staf', 'PUT', `/pelindungan-data/permintaan/${id}/rilis`, { dokumen: [{ jenis: 'RESUME_MEDIS' }] })).status, 409); // belum verifikasi
  r = await api('staf', 'POST', `/pelindungan-data/permintaan/${id}/verifikasi`, { metode_verifikasi: 'KTP asli dicocokkan', otorisasi: 'TIDAK_PERLU' });
  assert.equal(r.status, 422, jelas(r));
  r = await api('staf', 'POST', `/pelindungan-data/permintaan/${id}/verifikasi`, { metode_verifikasi: 'KTP & surat kuasa bermeterai', otorisasi: 'SURAT_KUASA', pemohon_identitas_jenis: 'KTP', pemohon_identitas_no: '3201010101800001' });
  assert.equal(r.status, 200, jelas(r));
  assert.equal(r.json.data.status, 'DIVERIFIKASI');
  assert.equal(r.json.data.sla.tahap, 'LAYANAN');
  const row = await queryOne('SELECT TIMESTAMPDIFF(HOUR, terverifikasi_at, tenggat_at) AS jam FROM pdp_permintaan WHERE id = ?', [id]);
  assert.equal(Number(row.jam), 72);

  // Kunjungan pasien lain tidak boleh dicantumkan (IDOR).
  const lain = await pasien('LAIN');
  r = await api('staf', 'PUT', `/pelindungan-data/permintaan/${id}/rilis`, { dokumen: [{ jenis: 'RESUME_MEDIS', kunjungan_id: lain.kunjunganId }] });
  assert.equal(r.status, 422, jelas(r));
  r = await api('staf', 'PUT', `/pelindungan-data/permintaan/${id}/rilis`, { dokumen: [{ jenis: 'RESUME_MEDIS', kunjungan_id: p.kunjunganId }, { jenis: 'HASIL_LAB', kunjungan_id: p.kunjunganId }], redaksi: 'Catatan psikolog disamarkan', watermark: 'SALINAN UNTUK ASURANSI' });
  assert.equal(r.status, 200, jelas(r));
  assert.equal(r.json.data.status, 'DIPROSES');
  assert.equal((await api('staf', 'POST', `/pelindungan-data/permintaan/${id}/serah`, { metode: 'AMBIL_LANGSUNG', penerima_nama: 'Hendra', penerima_identitas_no: '3201' })).status, 409); // belum disetujui
  assert.equal((await api('staf', 'POST', `/pelindungan-data/permintaan/${id}/rilis/setujui`, {})).status, 403); // tanpa izin setujui
  r = await api('kepala', 'POST', `/pelindungan-data/permintaan/${id}/rilis/setujui`, { catatan: 'Sesuai kuasa' });
  assert.equal(r.status, 200, jelas(r));
  r = await api('staf', 'POST', `/pelindungan-data/permintaan/${id}/serah`, { metode: 'AMBIL_LANGSUNG', penerima_nama: 'Hendra Wijaya' });
  assert.equal(r.status, 422, jelas(r)); // identitas penerima wajib
  r = await api('staf', 'POST', `/pelindungan-data/permintaan/${id}/serah`, { metode: 'AMBIL_LANGSUNG', penerima_nama: 'Hendra Wijaya', penerima_identitas_no: '3201010101800001', hash_berkas: 'a'.repeat(64) });
  assert.equal(r.status, 200, jelas(r));
  r = await api('staf', 'POST', `/pelindungan-data/permintaan/${id}/selesaikan`, { keputusan: 'DIPENUHI', hasil: 'Salinan resume & hasil lab diserahkan' });
  assert.equal(r.status, 200, jelas(r));
  assert.equal(r.json.data.status, 'SELESAI');
  assert.ok(r.json.data.log.some((l) => l.aksi === 'DISERAHKAN'));
  assert.equal(r.json.data.sla, null);
});

test('E2E penghapusan dibatasi retensi RM; data non-RM dihapus; eskalasi tenggat', opts, async () => {
  await siapkan();
  const p = await pasien('HAPUS', { kunjungan: '2025-03-01 09:00:00' });
  await query('INSERT INTO pasien_notifikasi (pasien_id, izin_wa, izin_email) VALUES (?, 1, 1)', [p.id]);
  let r = await api('staf', 'POST', '/pelindungan-data/permintaan', { jenis: 'PENGHAPUSAN', pasien_id: p.id, pemohon_nama: `${T} HAPUS`, uraian: 'Hapus semua data saya' });
  const id = r.json.data.id;
  ids.permintaan.push(id);
  await api('staf', 'POST', `/pelindungan-data/permintaan/${id}/verifikasi`, { metode_verifikasi: 'KTP asli', otorisasi: 'TIDAK_PERLU' });
  r = await api('staf', 'GET', `/pelindungan-data/permintaan/${id}/retensi`);
  assert.equal(r.json.data.boleh_hapus_rm, false);
  assert.equal(r.json.data.tanggal_boleh, '2050-03-01');
  r = await api('staf', 'POST', `/pelindungan-data/permintaan/${id}/selesaikan`, { keputusan: 'DIPENUHI', hasil: 'Dihapus' });
  assert.equal(r.status, 409, jelas(r));
  r = await api('staf', 'POST', `/pelindungan-data/permintaan/${id}/selesaikan`, { keputusan: 'DIPENUHI_SEBAGIAN', hasil: 'Data kontak & persetujuan notifikasi dihapus; RM disimpan sesuai retensi', hapus_data_non_rm: true });
  assert.equal(r.status, 200, jelas(r));
  const n = await queryOne('SELECT izin_wa, izin_email FROM pasien_notifikasi WHERE pasien_id = ?', [p.id]);
  assert.deepEqual([Number(n.izin_wa), Number(n.izin_email)], [0, 0]);

  // Eskalasi: tiket yang belum diverifikasi melewati tenggat verifikasi → level 2 + log.
  r = await api('staf', 'POST', '/pelindungan-data/permintaan', { jenis: 'AKSES', pemohon_nama: `${T} AKSES`, uraian: 'Siapa yang membuka data saya?', diterima_at: '2026-01-01 08:00:00' });
  assert.equal(r.status, 201, jelas(r));
  ids.permintaan.push(r.json.data.id);
  const naik = await pdp.jalankanEskalasi();
  assert.ok(naik.some((x) => x.id === r.json.data.id && x.level === 2));
  r = await api('staf', 'GET', '/pelindungan-data/permintaan?lewat=1');
  assert.ok(r.json.data.some((x) => x.id === ids.permintaan.at(-1)));
});

test('E2E insiden: pastikan → tenggat 3×24 jam → notifikasi wajib sebelum tutup', opts, async () => {
  await siapkan();
  let r = await api('kepala', 'POST', '/pelindungan-data/insiden', { judul: `${T} Laptop hilang`, jenis: 'KEHILANGAN_PERANGKAT', waktu_diketahui: '2026-11-05 10:00:00', kronologi: 'Laptop berisi ekspor data pasien hilang', jumlah_subjek: 120, data_spesifik: true, tingkat: 'TINGGI' });
  assert.equal(r.status, 201, jelas(r));
  const id = r.json.data.id;
  ids.insiden.push(id);
  assert.equal((await api('kepala', 'POST', `/pelindungan-data/insiden/${id}/tutup`, { pelajaran: 'x' })).status, 409);
  // PATCH sebagian tidak boleh me-reset kolom berdefault (Zod 4 .partial() tetap menerapkan .default()).
  r = await api('kepala', 'PATCH', `/pelindungan-data/insiden/${id}`, { penahanan: 'Akun pengguna laptop dinonaktifkan' });
  assert.equal(r.status, 200, jelas(r));
  assert.deepEqual([r.json.data.tingkat, Number(r.json.data.data_spesifik), Number(r.json.data.wajib_notifikasi)], ['TINGGI', 1, 1]);
  r = await api('kepala', 'POST', `/pelindungan-data/insiden/${id}/pastikan`, { insiden: true, waktu_dipastikan: '2026-11-05 12:00:00' });
  assert.equal(r.status, 200, jelas(r));
  assert.equal(r.json.data.tenggat_notifikasi_at, '2026-11-08 12:00:00');
  assert.equal((await api('kepala', 'POST', `/pelindungan-data/insiden/${id}/tutup`, { pelajaran: 'Enkripsi disk wajib' })).status, 409);
  await api('kepala', 'POST', `/pelindungan-data/insiden/${id}/notifikasi`, { tujuan: 'SUBJEK', waktu: '2026-11-06 09:00:00', cara: 'Surat & WA' });
  await api('kepala', 'POST', `/pelindungan-data/insiden/${id}/notifikasi`, { tujuan: 'LEMBAGA', waktu: '2026-11-06 10:00:00', referensi: 'LAP-001' });
  r = await api('kepala', 'POST', `/pelindungan-data/insiden/${id}/tutup`, { pelajaran: 'Enkripsi disk wajib' });
  assert.equal(r.status, 200, jelas(r));
  assert.equal(r.json.data.status, 'DITUTUP');
});

test('E2E portal: publik kontak DPO; pasien mengajukan permintaan (maks 5 terbuka)', opts, async () => {
  await siapkan();
  let r = await api('admin', 'PUT', '/pengaturan/pdp', { dpo_nama: 'dr. Rina Kusumawati', dpo_email: 'dpo@rs.example.id' });
  assert.equal(r.status, 200, jelas(r));
  r = await fetch(`${base}/portal/pdp/publik`).then((x) => x.json());
  assert.equal(r.data.dpo.nama, 'dr. Rina Kusumawati');
  assert.equal((await fetch(`${base}/portal/pdp/permintaan`).then((x) => x.status)), 401);
  const p = await pasien('PORTAL');
  const token = crypto.randomBytes(24).toString('hex');
  const s = await query('INSERT INTO portal_sesi (pasien_id, token_hash, idle_sampai, maks_sampai) VALUES (?, ?, NOW() + INTERVAL 30 MINUTE, NOW() + INTERVAL 1 DAY)', [p.id, crypto.createHash('sha256').update(token).digest('hex')]);
  ids.portalSesi.push(s.insertId);
  const portal = (m, u, b) => fetch(`${base}/portal/pdp${u}`, { method: m, headers: { Cookie: `portal_session=${token}`, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }).then(async (x) => ({ status: x.status, json: await x.json() }));
  r = await portal('POST', '/permintaan', { jenis: 'SALINAN_RM', uraian: 'Saya minta salinan hasil lab bulan lalu' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  ids.permintaan.push(r.json.data.id);
  const row = await queryOne('SELECT sumber, pemohon_hubungan, pasien_id FROM pdp_permintaan WHERE id = ?', [r.json.data.id]);
  assert.deepEqual([row.sumber, row.pemohon_hubungan, Number(row.pasien_id)], ['PORTAL', 'DIRI_SENDIRI', p.id]);
  r = await portal('GET', '/permintaan');
  assert.equal(r.json.data.length, 1);
  assert.ok(!('pic_nama' in r.json.data[0]));
});

test('E2E downtime: kejadian + checklist pemulihan; input susulan via header; snapshot terenkripsi', opts, async () => {
  await siapkan();
  const depan = new Date(Date.now() + 3 * 3_600_000).toISOString();
  let r = await api('kepala', 'POST', '/downtime/kejadian', { jenis: 'TIDAK_TERENCANA', cakupan: 'SERVER_DATABASE', mulai_at: depan });
  assert.equal(r.status, 422, jelas(r));
  r = await api('kepala', 'POST', '/downtime/kejadian', { jenis: 'TIDAK_TERENCANA', cakupan: 'SERVER_DATABASE', mulai_at: '2026-11-06 07:00:00', sebab: 'Disk server penuh', tiket_provider: 'VND-123' });
  assert.equal(r.status, 201, jelas(r));
  const kid = r.json.data.id;
  ids.kejadian.push(kid);
  assert.ok(r.json.data.checklist.length >= 5);
  r = await api('lain', 'GET', '/downtime/status');
  assert.ok(r.json.data.berlangsung.some((k) => k.id === kid));
  assert.equal((await api('kepala', 'POST', `/downtime/kejadian/${kid}/tutup`, {})).status, 409); // belum pulih
  r = await api('kepala', 'POST', `/downtime/kejadian/${kid}/pulih`, { selesai_at: '2026-11-06 09:30:00' });
  assert.equal(r.status, 200, jelas(r));
  r = await api('kepala', 'PUT', `/downtime/kejadian/${kid}/checklist/1`, { selesai: true });
  assert.equal(r.json.data.checklist[0].selesai, true);

  // Input susulan: request ber-header ditandai otomatis (lewat jejak audit); header rusak diabaikan.
  const header = { 'X-Input-Susulan': `k=${kid}; w=2026-11-06T08:15; a=${encodeURIComponent('Formulir kertas saat server mati')}` };
  r = await api('kepala', 'POST', '/pelindungan-data/ropa', { kode: `${T}-SUS`.toUpperCase(), nama: 'Uji susulan', tujuan: 'Uji', dasar_pemrosesan: 'KEWAJIBAN_HUKUM' }, header);
  assert.equal(r.status, 201, jelas(r));
  ids.ropa.push(r.json.data.id);
  r = await api('kepala', 'POST', '/pelindungan-data/ropa', { kode: `${T}-SU2`.toUpperCase(), nama: 'Uji susulan 2', tujuan: 'Uji', dasar_pemrosesan: 'KEWAJIBAN_HUKUM' }, { 'X-Input-Susulan': 'k=abc' });
  assert.equal(r.status, 201, jelas(r));
  ids.ropa.push(r.json.data.id);
  await new Promise((res) => setTimeout(res, 300));
  const tanda = await query('SELECT entitas, entitas_id, waktu_asli, alasan, di_luar_periode FROM input_susulan WHERE kejadian_id = ?', [kid]);
  assert.equal(tanda.length, 1, JSON.stringify(tanda));
  assert.equal(tanda[0].entitas, 'pdp_ropa');
  assert.equal(tanda[0].waktu_asli, '2026-11-06 08:15:00');
  assert.equal(Number(tanda[0].di_luar_periode), 0);
  r = await api('staf', 'GET', `/downtime/susulan/cek?entitas=pdp_ropa&entitas_id=${ids.ropa.at(-2)}`);
  assert.equal(r.json.data.length, 1);
  r = await api('staf', 'POST', '/downtime/susulan', { kejadian_id: kid, entitas: 'cppt', entitas_id: '999999', waktu_asli: '2026-11-06 12:00:00', alasan: 'Diinput tanpa mode susulan' });
  assert.equal(r.status, 201, jelas(r));
  assert.equal(Number((await queryOne('SELECT di_luar_periode FROM input_susulan WHERE id = ?', [r.json.data.id])).di_luar_periode), 1);

  r = await api('kepala', 'POST', `/downtime/kejadian/${kid}/tutup`, {});
  assert.equal(r.status, 422, jelas(r)); // checklist belum lengkap → alasan wajib
  r = await api('kepala', 'POST', `/downtime/kejadian/${kid}/tutup`, { catatan_tutup: 'Sisa butir dikerjakan unit masing-masing' });
  assert.equal(r.status, 200, jelas(r));

  // Snapshot: pasien rawat inap aktif + obat eMAR.
  const ri = await pasien('RAWAT INAP', { jenis: 'RI', status: 'DILAYANI', kunjungan: '2026-11-05 10:00:00' });
  await query("UPDATE pasien SET alergi = 'Amoksisilin' WHERE id = ?", [ri.id]);
  await query("INSERT INTO emar (kunjungan_id, barang_id, nama_obat, dosis, rute, signa, waktu_jadwal, status, is_high_alert) VALUES (?, (SELECT id FROM barang ORDER BY id LIMIT 1), 'Insulin aspart', '6 unit', 'SC', '3x sehari', NOW() + INTERVAL 2 HOUR, 'DIJADWALKAN', 1)", [ri.kunjunganId]);
  r = await api('kepala', 'POST', '/downtime/snapshot');
  assert.equal(r.status, 201, jelas(r));
  const sid = r.json.data.id;
  ids.snapshot.push(sid);
  assert.ok(r.json.data.ringkasan.rawat_inap >= 1);
  const berkas = (await queryOne('SELECT berkas FROM downtime_snapshot WHERE id = ?', [sid])).berkas;
  assert.ok(!fs.readFileSync(path.join(snap.DIR, berkas)).toString('latin1').includes(`${T} RAWAT INAP`), 'berkas di disk harus terenkripsi');
  r = await api('kepala', 'POST', `/downtime/snapshot/${sid}/unduh`, { frasa: 'pendek', alasan: 'Persiapan downtime terencana malam ini' });
  assert.equal(r.status, 422, jelas(r));
  const frasa = 'Ruang-Melati-Shift-Malam-7';
  r = await api('kepala', 'POST', `/downtime/snapshot/${sid}/unduh`, { frasa, alasan: 'Persiapan downtime terencana malam ini' });
  assert.equal(r.status, 200, jelas(r));
  assert.match(r.headers.get('content-disposition'), /attachment/);
  assert.ok(!r.text.includes(`${T} RAWAT INAP`));
  const paket = JSON.parse(r.text.match(/<script type="application\/json" id="paket">([\s\S]*?)<\/script>/)[1]);
  const data = JSON.parse((await snap.dekripsiFrasa(paket, frasa)).toString());
  const baris = data.rawat_inap.find((x) => x.nama === `${T} RAWAT INAP`);
  assert.ok(baris, 'pasien rawat inap ada di snapshot');
  assert.equal(baris.alergi, 'Amoksisilin');
  assert.ok(baris.obat.some((o) => o.nama_obat === 'Insulin aspart' && o.high_alert === 1));
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS n FROM downtime_snapshot_unduh WHERE snapshot_id = ?', [sid])).n), 1);

  // Pengaturan job: interval < 15 menit ditolak.
  r = await api('admin', 'PUT', '/pengaturan/downtime', { snapshot_aktif: true, interval_menit: 5 });
  assert.equal(r.status, 422, jelas(r));
  r = await api('kepala', 'PUT', '/pengaturan/downtime', { snapshot_aktif: true, interval_menit: 30 });
  assert.equal(r.status, 200, jelas(r));
});

test('E2E asesmen keamanan: butir ASVS + bukti, skor, temuan pentest dengan verifikasi oleh orang lain', opts, async () => {
  await siapkan();
  await query("UPDATE ssa_asesmen SET status = 'BATAL' WHERE status = 'BERJALAN'");
  let r = await api('staf', 'POST', '/asesmen-keamanan/asesmen', { judul: 'SSA Semester II', periode: 'Semester II 2026' });
  assert.equal(r.status, 201, jelas(r));
  const aid = r.json.data.id;
  ids.asesmen.push(aid);
  assert.ok(r.json.data.hasil.length >= 40);
  assert.ok(r.json.data.hasil.some((h) => h.cek_otomatis === 'password_min' && h.hasil_otomatis));
  assert.equal((await api('staf', 'POST', '/asesmen-keamanan/asesmen', { judul: 'x', periode: 'x' })).status, 409);
  const butir = r.json.data.hasil.find((h) => h.kode === 'V5.3.4');
  r = await api('staf', 'PUT', `/asesmen-keamanan/asesmen/${aid}/hasil/${butir.kontrol_id}`, { status: 'MEMENUHI' });
  assert.equal(r.status, 422, jelas(r)); // bukti wajib
  r = await api('staf', 'PUT', `/asesmen-keamanan/asesmen/${aid}/hasil/${butir.kontrol_id}`, { status: 'MEMENUHI', bukti: 'Semua kueri memakai placeholder ? (mysql2 prepared)' });
  assert.equal(r.status, 200, jelas(r));
  assert.equal((await api('staf', 'POST', `/asesmen-keamanan/asesmen/${aid}/selesai`, { ringkasan: 'x' })).status, 409);
  await query("UPDATE ssa_hasil SET status = 'TIDAK_BERLAKU' WHERE asesmen_id = ? AND status = 'BELUM'", [aid]);
  await query("UPDATE ssa_hasil h JOIN ssa_kontrol k ON k.id = h.kontrol_id SET h.status = 'SEBAGIAN' WHERE h.asesmen_id = ? AND k.kode = 'V2.1.1'", [aid]);
  r = await api('staf', 'POST', `/asesmen-keamanan/asesmen/${aid}/selesai`, { ringkasan: 'Perlu menaikkan panjang password' });
  assert.equal(r.status, 200, jelas(r));
  assert.equal(Number(r.json.data.skor), 75);

  r = await api('staf', 'POST', '/asesmen-keamanan/pentest', { jenis: 'PENTEST_EKSTERNAL', pelaksana: 'PT Uji Keamanan Nusantara', lingkup: 'Portal & API', jadwal_mulai: '2026-10-01', status: 'SELESAI' });
  assert.equal(r.status, 422, jelas(r)); // tanggal laporan wajib
  r = await api('staf', 'POST', '/asesmen-keamanan/pentest', { jenis: 'PENTEST_EKSTERNAL', pelaksana: 'PT Uji Keamanan Nusantara', lingkup: 'Portal & API', jadwal_mulai: '2026-10-01', jadwal_selesai: '2026-10-10', status: 'LAPORAN_DITERIMA', laporan_diterima_at: '2026-10-15' });
  assert.equal(r.status, 201, jelas(r));
  const pid = r.json.data.id;
  ids.pentest.push(pid);
  // PATCH ringkasan saja: status & independensi tetap (tidak kembali ke default TERJADWAL / independen).
  r = await api('staf', 'PATCH', `/asesmen-keamanan/pentest/${pid}`, { ringkasan: '2 temuan kritis' });
  assert.equal(r.status, 200, jelas(r));
  assert.equal(r.json.data.status, 'LAPORAN_DITERIMA');
  r = await api('staf', 'POST', '/asesmen-keamanan/temuan', { pentest_id: pid, judul: 'Rate limit OTP portal lemah', tingkat: 'KRITIS', cvss: 9.1, referensi: 'ASVS V2.2.1' });
  assert.equal(r.status, 201, jelas(r));
  const tid = r.json.data.id;
  ids.temuan.push(tid);
  const harapan = new Date();
  harapan.setDate(harapan.getDate() + 7);
  assert.equal(r.json.data.target_selesai, `${harapan.getFullYear()}-${String(harapan.getMonth() + 1).padStart(2, '0')}-${String(harapan.getDate()).padStart(2, '0')}`);
  assert.equal((await api('staf', 'POST', `/asesmen-keamanan/temuan/${tid}/status`, { status: 'DITERIMA_RISIKO', catatan: 'Biaya' })).status, 403);
  assert.equal((await api('staf', 'POST', `/asesmen-keamanan/temuan/${tid}/status`, { status: 'DIVERIFIKASI' })).status, 409);
  r = await api('staf', 'POST', `/asesmen-keamanan/temuan/${tid}/status`, { status: 'SELESAI_DIPERBAIKI', catatan: 'Limit 5/menit per IP & nomor' });
  assert.equal(r.status, 200, jelas(r));
  assert.equal((await api('staf', 'POST', `/asesmen-keamanan/temuan/${tid}/status`, { status: 'DIVERIFIKASI' })).status, 403);
  r = await api('kepala', 'POST', `/asesmen-keamanan/temuan/${tid}/status`, { status: 'DIVERIFIKASI', catatan: 'Uji ulang lolos' });
  assert.equal(r.status, 200, jelas(r));
  r = await api('kepala', 'GET', '/asesmen-keamanan/cek-otomatis');
  assert.equal(r.json.data.pentest_12_bulan.status, 'MEMENUHI');
});
