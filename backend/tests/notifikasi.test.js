/**
 * Uji NOTIFIKASI (WhatsApp / Email) — fungsi murni + pekerja antrean terhadap DB uji
 * dengan gateway WA DITIRU lewat globalThis.fetch (tanpa jaringan keluar).
 *   DB_PORT=3307 DB_NAME=simrs_uji_int node --test tests/notifikasi.test.js
 * Memastikan: nomor E.164 (+62…) dikirim ke gateway sebagai 62…, pengalihan (redirect) tidak
 * diikuti, penolakan 4xx tidak dicoba ulang (anti badai retry), 5xx dicoba ulang dengan backoff,
 * OTP dikenali dari ref_tipe (bukan hanya kode template), host SMTP metadata cloud ditolak.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { normalisasiHp, pesanOtp, render, rupiah, samarkan } from '../src/modules/notifikasi/notifikasi.service.js';
import { resolveHostAman } from '../src/modules/notifikasi/smtp.js';

process.env.NODE_ENV = 'test';

test('Format nomor WA, samaran, placeholder & rupiah', () => {
  assert.equal(normalisasiHp('+6281234567890'), '6281234567890');
  assert.equal(normalisasiHp('081234567890'), '6281234567890');
  assert.equal(normalisasiHp('81234567890'), '6281234567890');
  assert.equal(normalisasiHp(''), null);
  assert.equal(samarkan('+6281234567890'), '+628****890');
  assert.equal(samarkan('budi@rs.id'), 'bu***@rs.id');
  assert.equal(render('Yth. {nama}, tagihan {no_tagihan} {total} {tidak_ada}', { nama: 'Budi', no_tagihan: 'INV-1', total: rupiah('150000.00') }), 'Yth. Budi, tagihan INV-1 Rp150.000 ');
});

test('Pesan OTP dikenali dari ref_tipe walau template kustom / tanpa template', () => {
  assert.equal(pesanOtp({ template_kode: 'OTP_PORTAL_WA', ref_tipe: 'portal_otp' }), true);
  assert.equal(pesanOtp({ template_kode: null, ref_tipe: 'portal_otp' }), true);
  assert.equal(pesanOtp({ template_kode: 'KODE_MASUK_RS', ref_tipe: 'portal_otp' }), true);
  assert.equal(pesanOtp({ template_kode: 'HASIL_SIAP_WA', ref_tipe: 'order_penunjang' }), false);
});

test('SMTP: host metadata cloud / link-local ditolak, relay lokal boleh', async () => {
  await assert.rejects(resolveHostAman('169.254.169.254'), /tidak diizinkan/);
  await assert.rejects(resolveHostAman('0.0.0.0'), /tidak diizinkan/);
  await assert.rejects(resolveHostAman('mail.rs.id/evil'), /tidak valid/);
  assert.equal(await resolveHostAman('127.0.0.1'), '127.0.0.1');
  assert.equal(await resolveHostAman('10.1.2.3'), '10.1.2.3');
});

// ---- Pekerja antrean (DB uji) ----------------------------------------------------------
let dbOk = false;
let mods;
try {
  mods = { ...(await import('../src/db/pool.js')) };
  const { env } = await import('../src/config/env.js');
  if (Number(env.DB_PORT) !== 3306) {
    await mods.pingDatabase();
    await mods.query('SELECT 1 FROM notifikasi_antrian LIMIT 1');
    dbOk = true;
  }
} catch {
  dbOk = false;
}
const e2e = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };
const fetchAsli = globalThis.fetch;
let backupWa = null;
const idsPesan = [];

after(async () => {
  globalThis.fetch = fetchAsli;
  if (dbOk) {
    const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
    if (idsPesan.length) await mods.query('DELETE FROM notifikasi_antrian WHERE id IN (?)', [idsPesan]);
    await mods.query("DELETE FROM integrasi WHERE kode = 'WHATSAPP'");
    if (backupWa) {
      await mods.query('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', [
        'WHATSAPP', backupWa.aktif, backupWa.mode, JSON.stringify(backupWa.konfigurasi), backupWa.rahasia,
      ]);
    }
    invalidateIntegrasi();
  }
  await mods?.pool?.end();
});

test('Pekerja WA: 62…, tanpa redirect; 4xx → GAGAL sekali coba; 5xx → dicoba ulang; OTP maks 2×', e2e, async () => {
  const { query, queryOne } = mods;
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const { prosesAntrian } = await import('../src/modules/notifikasi/notifikasi.service.js');
  backupWa = await queryOne("SELECT * FROM integrasi WHERE kode = 'WHATSAPP'");
  await query("DELETE FROM integrasi WHERE kode = 'WHATSAPP'");
  await query("INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('WHATSAPP', 1, 'DEV', ?, ?)", [
    JSON.stringify({ url: 'https://wa.uji.local/send', pengirim: '628111' }),
    encryptSecret({ token: 'token-wa-uji' }),
  ]);
  invalidateIntegrasi('WHATSAPP');
  // Antrean lain di DB uji tidak boleh ikut terkirim/terganggu: tunda sementara.
  // Ditunda ke BESOK (bukan +1 hari dari nilai lama: sisa data uji lama bisa jatuh tempo berhari-hari lalu), dipulihkan di akhir.
  const lainRows = await query("SELECT id, kirim_setelah FROM notifikasi_antrian WHERE status = 'PENDING' AND kirim_setelah <= NOW()");
  const lain = lainRows.map((r) => r.id);
  if (lain.length) await query('UPDATE notifikasi_antrian SET kirim_setelah = NOW() + INTERVAL 1 DAY WHERE id IN (?)', [lain]);

  const kiriman = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://wa.uji.local')) return fetchAsli(url, init);
    const body = JSON.parse(init.body);
    kiriman.push({ url: u, init, body });
    if (body.message.includes('[TOLAK]')) return new Response('{"error":"invalid number"}', { status: 400 });
    if (body.message.includes('[SIBUK]')) return new Response('{"error":"busy"}', { status: 503 });
    return new Response('{"status":"sent"}', { status: 200 });
  };
  const masuk = async (isi, refTipe = null) => {
    const r = await query("INSERT INTO notifikasi_antrian (kanal, tujuan, isi, kirim_setelah, ref_tipe) VALUES ('WA', '+6281200000001', ?, NOW() - INTERVAL 1 SECOND, ?)", [isi, refTipe]);
    idsPesan.push(r.insertId);
    return r.insertId;
  };
  const ok = await masuk('UJINOTIF pesan biasa');
  const tolak = await masuk('UJINOTIF [TOLAK]');
  const sibuk = await masuk('UJINOTIF [SIBUK]');
  const otp = await masuk('UJINOTIF [SIBUK] kode 123456', 'portal_otp');
  try {
    await prosesAntrian(20);
    const st = async (id) => queryOne('SELECT status, percobaan, kirim_setelah > NOW() AS ditunda FROM notifikasi_antrian WHERE id = ?', [id]);
    assert.equal((await st(ok)).status, 'TERKIRIM');
    const k0 = kiriman.find((k) => k.body.message === 'UJINOTIF pesan biasa');
    assert.equal(k0.body.to, '6281200000001', 'gateway menerima 62…, bukan +62…');
    assert.equal(k0.init.redirect, 'error');
    assert.equal(k0.init.headers.Authorization, 'Bearer token-wa-uji');
    const t = await st(tolak);
    assert.equal(t.status, 'GAGAL', '4xx tidak dicoba ulang');
    assert.equal(Number(t.percobaan), 1);
    const s = await st(sibuk);
    assert.equal(s.status, 'PENDING', '5xx dicoba ulang');
    assert.equal(Number(s.ditunda), 1);
    // OTP: percobaan ke-2 gagal → GAGAL (kode sudah/akan kedaluwarsa).
    await query('UPDATE notifikasi_antrian SET kirim_setelah = NOW() - INTERVAL 1 SECOND WHERE id = ?', [otp]);
    await prosesAntrian(20);
    assert.equal((await st(otp)).status, 'GAGAL');
    // Log integrasi tidak memuat isi pesan / nomor utuh.
    const log = await queryOne("SELECT COUNT(*) AS n FROM integrasi_log WHERE kode = 'WHATSAPP' AND (pesan LIKE '%6281200000001%' OR pesan LIKE '%UJINOTIF%' OR request LIKE '%UJINOTIF%')");
    assert.equal(Number(log.n), 0);
  } finally {
    for (const r of lainRows) await query('UPDATE notifikasi_antrian SET kirim_setelah = ? WHERE id = ?', [r.kirim_setelah, r.id]);
  }
});
