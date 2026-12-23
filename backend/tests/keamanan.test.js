/**
 * Uji unit KEAMANAN: TOTP (vektor resmi RFC 6238), kode pemulihan, penyamaran
 * data pribadi, rantai hash audit (deteksi manipulasi), penjaga URL (SSRF).
 * Tidak memerlukan database.
 *
 *   node --test tests/keamanan.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { hotp, verifyTotp, base32Encode, base32Decode, generateSecret, generateRecoveryCodes, hashRecovery, otpauthUri, currentStep } from '../src/core/totp.js';
import { maskDigits, maskEmail, maskPribadi } from '../src/core/mask.js';
import { hashRow, canonicalJson, verifyRows } from '../src/core/audit.js';
import { ipKind, assertUrlAman } from '../src/core/url-guard.js';

// ---- TOTP ----------------------------------------------------------------------
test('TOTP: vektor uji RFC 6238 (SHA1, 8 digit, secret "12345678901234567890")', () => {
  const secret = Buffer.from('12345678901234567890', 'ascii');
  const vektor = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ];
  for (const [t, kode] of vektor) assert.equal(hotp(secret, Math.floor(t / 30), 8), kode, `T=${t}`);
});

test('TOTP: base32 bolak-balik & secret 160-bit', () => {
  const buf = Buffer.from('12345678901234567890', 'ascii');
  assert.equal(base32Encode(buf), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'), buf);
  const s = generateSecret();
  assert.equal(s.length, 32);
  assert.equal(base32Decode(s).length, 20);
});

test('TOTP: verifikasi ±1 langkah, tolak kode salah & replay', () => {
  const secret = generateSecret();
  const now = Date.now();
  const step = currentStep(now);
  const kode = hotp(base32Decode(secret), step);
  assert.equal(verifyTotp(secret, kode, { nowMs: now }), step);
  // jam HP terlambat 1 langkah masih diterima
  const kodeLama = hotp(base32Decode(secret), step - 1);
  assert.equal(verifyTotp(secret, kodeLama, { nowMs: now }), step - 1);
  // 2 langkah → ditolak
  assert.equal(verifyTotp(secret, hotp(base32Decode(secret), step - 3), { nowMs: now }), null);
  // replay: langkah yang sudah dipakai tidak boleh dipakai lagi
  assert.equal(verifyTotp(secret, kode, { nowMs: now, langkahTerakhir: step }), null);
  // format tidak valid
  assert.equal(verifyTotp(secret, '12ab56', { nowMs: now }), null);
  assert.equal(verifyTotp(secret, '', { nowMs: now }), null);
});

test('TOTP: URI otpauth & kode pemulihan', () => {
  const uri = otpauthUri({ secret: 'ABC', akun: 'budi', penerbit: 'SIMRS RS A' });
  assert.match(uri, /^otpauth:\/\/totp\/SIMRS%20RS%20A%3Abudi\?secret=ABC&issuer=SIMRS%20RS%20A/);
  const codes = generateRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const c of codes) assert.match(c, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  // hash tidak peka huruf besar/kecil & tanda strip
  assert.equal(hashRecovery(codes[0]), hashRecovery(codes[0].toLowerCase().replace('-', '')));
});

// ---- Masking -------------------------------------------------------------------
test('Masking: NIK, HP, email, & izin lihat lengkap', () => {
  assert.equal(maskDigits('1207231008960004'), '1207••••••••0004');
  assert.equal(maskEmail('budi.santoso@gmail.com'), 'b•••@gmail.com');
  const row = { nama: 'BUDI', nik: '1207231008960004', no_hp: '081234567890', alamat: 'Jl. Melati No. 10 RT 01', no_bpjs: '0001234567890' };
  const staf = { izin: ['pasien.lihat'] };
  const m = maskPribadi([row], staf)[0];
  assert.equal(m.nama, 'BUDI');
  assert.equal(m.nik, '1207••••••••0004');
  assert.equal(m.no_hp, '0812•••••890');
  assert.equal(m.no_bpjs, '000•••••••890');
  assert.ok(m.alamat.endsWith('…'));
  assert.equal(row.nik, '1207231008960004', 'objek asli tidak boleh diubah');
  assert.deepEqual(maskPribadi(row, { izin: ['akses.lihat_lengkap'] }), row);
  assert.deepEqual(maskPribadi(row, { izin: ['*'] }), row);
});

// ---- Rantai hash audit -------------------------------------------------------------
function buatRantai(n) {
  const rows = [];
  let prev = '0'.repeat(64);
  for (let i = 1; i <= n; i++) {
    const r = { id: 100 + i, seq: i, pengguna_id: 1, aksi: 'UPDATE', entitas: 'pasien', entitas_id: String(i), data: { b: 2, a: [1, { y: 1, x: 2 }] }, ip: '10.0.0.1', created_at: '2026-11-04 10:00:0' + (i % 10), request_id: `req-${i}` };
    r.prev_hash = prev;
    r.hash = hashRow(prev, i, r);
    prev = r.hash;
    rows.push(r);
  }
  return rows;
}

test('Audit: JSON kanonik tidak bergantung urutan kunci', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
});

test('Audit: rantai utuh lolos verifikasi', () => {
  const v = verifyRows(buatRantai(5));
  assert.equal(v.rusak, undefined);
  assert.equal(v.diperiksa, 5);
});

test('Audit: perubahan isi, penghapusan baris, & pemalsuan hash terdeteksi', () => {
  const ubah = buatRantai(5);
  ubah[2].data = { b: 3, a: [] }; // isi diubah diam-diam
  assert.equal(verifyRows(ubah).rusak.seq, 3);

  const hapus = buatRantai(5);
  hapus.splice(1, 1); // baris seq 2 dihapus
  assert.match(verifyRows(hapus).rusak.alasan, /hilang/);

  const palsu = buatRantai(5);
  palsu[3].aksi = 'DELETE';
  palsu[3].hash = hashRow(palsu[3].prev_hash, 4, palsu[3]); // hash dihitung ulang...
  // ...tetapi baris sesudahnya masih menunjuk hash lama → tetap terdeteksi
  assert.equal(verifyRows(palsu).rusak.seq, 5);
});

// ---- SSRF ----------------------------------------------------------------------
test('URL guard: penggolongan IP', () => {
  assert.equal(ipKind('8.8.8.8'), 'publik');
  assert.equal(ipKind('10.1.2.3'), 'privat');
  assert.equal(ipKind('192.168.1.10'), 'privat');
  assert.equal(ipKind('172.20.0.1'), 'privat');
  assert.equal(ipKind('127.0.0.1'), 'privat');
  assert.equal(ipKind('169.254.169.254'), 'terlarang'); // metadata cloud
  assert.equal(ipKind('0.0.0.0'), 'terlarang');
  assert.equal(ipKind('::1'), 'privat');
  assert.equal(ipKind('::ffff:169.254.169.254'), 'terlarang');
});

test('URL guard: aturan DEV/PROD', async () => {
  await assert.rejects(assertUrlAman('ftp://x.example', { label: 'URL', mode: 'DEV' }), /http/);
  await assert.rejects(assertUrlAman('http://user:pass@1.1.1.1', { label: 'URL', mode: 'DEV' }), /username/);
  await assert.rejects(assertUrlAman('http://169.254.169.254/latest', { label: 'URL', mode: 'DEV' }), /tidak diizinkan/);
  await assertUrlAman('http://127.0.0.1:9999', { label: 'URL', mode: 'DEV' }); // server tiruan saat uji
  await assert.rejects(assertUrlAman('https://127.0.0.1', { label: 'URL', mode: 'PROD' }), /jaringan lokal/);
  await assert.rejects(assertUrlAman('http://8.8.8.8', { label: 'URL', mode: 'PROD' }), /https/);
  await assertUrlAman('http://192.168.1.5/E-Klaim/ws.php', { label: 'URL', mode: 'PROD', izinkanPrivat: true }); // E-Klaim lokal
  await assertUrlAman('https://8.8.8.8', { label: 'URL', mode: 'PROD' });
});
