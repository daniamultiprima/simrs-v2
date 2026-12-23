/**
 * Uji TANDA TANGAN ELEKTRONIK (adapter BSrE, ditiru lewat globalThis.fetch) & fungsi murni
 * verifikasi NIK Dukcapil.
 *   DB_PORT=3307 DB_NAME=simrs_uji_int node --test tests/tte.test.js
 * Memastikan: field multipart & Basic auth sesuai API Esign Client Service, passphrase salah →
 * GAGAL dengan pesan PSrE, PDF asli tidak ditimpa, hash PDF bertanda tangan bisa diverifikasi,
 * passphrase TIDAK PERNAH muncul di integrasi_log / audit_log.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { normalVerifikasiBsre, pesanGalatBsre, getAdapter, BSRE, GENERIK } from '../src/modules/tte/tte.adapters.js';
import { bandingkan, normNama, normTanggal } from '../src/modules/dukcapil/module.js';

process.env.NODE_ENV = 'test';
const PASS = 'passphrase-uji-RAHASIA-77';

test('BSrE: normalisasi respons verifikasi & pesan galat', () => {
  const v = normalVerifikasiBsre({
    nama_dokumen: 'x.pdf',
    jumlah_signature: 1,
    summary: 'VALID',
    details: [{ info_signer: { signer_name: 'dr. Uji', issuer_dn: 'CN=OSD BSrE', cert_user_certified: true }, signature_document: { document_integrity: true, signed_in: '2026-11-04 10:00:00', reason: 'Resume medis' } }],
  });
  assert.equal(v.valid, true);
  assert.equal(v.jumlah, 1);
  assert.equal(v.penandatangan[0].nama, 'dr. Uji');
  const kosong = normalVerifikasiBsre({ jumlah_signature: 0 });
  assert.equal(kosong.valid, false);
  assert.match(kosong.ringkasan, /belum ditandatangani/);
  assert.equal(pesanGalatBsre({ error: 'Passphrase anda salah', status_code: 2031 }, 400), 'Passphrase anda salah (kode 2031)');
  assert.equal(getAdapter('bsre'), BSRE);
  assert.equal(getAdapter('PRIVY'), GENERIK);
});

test('Dukcapil: pembandingan data (tanpa menyimpan data balikan)', () => {
  const pasien = { nik: '3201010101900001', nama: 'Budi  Santoso, S.Kom', tanggal_lahir: '1990-01-01', jenis_kelamin: 'L' };
  assert.equal(normNama('budi santoso s kom'), 'BUDI SANTOSO S KOM');
  assert.equal(normTanggal('01-01-1990'), '1990-01-01');
  const cocok = bandingkan({ content: [{ NIK: '3201010101900001', NAMA_LGKP: 'BUDI SANTOSO S KOM', TGL_LHR: '01-01-1990', JENIS_KLMIN: 'LAKI-LAKI' }] }, pasien);
  assert.equal(cocok.hasil, 'SESUAI');
  const beda = bandingkan({ content: [{ NIK: '3201010101900001', NAMA_LGKP: 'BUDI SANTOSA', TGL_LHR: '01-01-1990' }] }, pasien);
  assert.equal(beda.hasil, 'TIDAK_SESUAI');
  assert.equal(beda.rincian.nama, false);
  assert.equal(bandingkan({ content: [{ RESPON: 'Data Tidak Ditemukan' }] }, pasien).hasil, 'TIDAK_DITEMUKAN');
  assert.equal(bandingkan({ content: [] }, pasien).hasil, 'TIDAK_DITEMUKAN');
  // Respons bukan JSON / galat layanan ≠ NIK tidak ditemukan.
  assert.equal(bandingkan(null, pasien).hasil, 'GAGAL');
  assert.equal(bandingkan({ content: [{ RESPON: 'Kuota akses hari ini telah habis' }] }, pasien).hasil, 'GAGAL');
  assert.equal(bandingkan({ content: { RESPON: 'User ID tidak terdaftar' } }, pasien).hasil, 'GAGAL');
  assert.equal(bandingkan({ content: { RESPON: 'Data tidak ditemukan' } }, pasien).hasil, 'TIDAK_DITEMUKAN');
});

// ---- E2E ------------------------------------------------------------------------------
let dbOk = false;
let mods;
try {
  mods = { ...(await import('../src/db/pool.js')) };
  const { env } = await import('../src/config/env.js');
  if (Number(env.DB_PORT) !== 3306) {
    await mods.pingDatabase();
    await mods.query('SELECT 1 FROM tte_dokumen LIMIT 1');
    dbOk = true;
  }
} catch {
  dbOk = false;
}
const e2e = { skip: dbOk ? false : 'DB uji (bukan 3306) dengan migrasi 272 tidak tersedia' };
const fetchAsli = globalThis.fetch;
const panggilan = [];
let jedaSign = 0;
let statusRusak = false;
let server;
let base;
let cookie;
let adminId;
let backupTte = null;
let backupSigner = null;
let setupP = null;
const ready = () => (setupP ??= setup());
const PDF_ASLI = Buffer.from('%PDF-1.4\n% resume medis uji\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PDF_TTD = Buffer.from('%PDF-1.4\n% resume medis uji (DITANDATANGANI BSrE)\n%%EOF\n');

async function setup() {
  const { query, queryOne } = mods;
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://esign.uji.local')) return fetchAsli(url, init);
    const fd = init.body instanceof FormData ? init.body : null;
    panggilan.push({ url: u, auth: init.headers?.Authorization, fields: fd ? Object.fromEntries([...fd.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : `<file ${v.size}>`])) : null });
    const json = (status, b) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    if (u.endsWith('/api/sign/pdf')) {
      if (jedaSign) await new Promise((r) => setTimeout(r, jedaSign));
      if (fd.get('passphrase') !== PASS) return json(400, { error: 'Passphrase anda salah', status_code: 2031 });
      return new Response(PDF_TTD, { status: 200, headers: { 'content-type': 'application/pdf', id_dokumen: 'DOC-UJI-1' } });
    }
    if (u.endsWith('/api/sign/verify')) {
      return json(200, { jumlah_signature: 1, summary: 'VALID', details: [{ info_signer: { signer_name: 'Administrator' }, signature_document: { document_integrity: true, signed_in: '2026-11-04 10:00:00' } }] });
    }
    if (u.includes('/api/user/status/')) {
      if (statusRusak) return new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } });
      return json(200, { status_code: 1111, message: 'ISSUE' });
    }
    return json(404, { error: 'tidak dikenal' });
  };
  backupTte = await queryOne("SELECT * FROM integrasi WHERE kode = 'TTE'");
  await query("DELETE FROM integrasi WHERE kode = 'TTE'");
  (await import('../src/core/integrasi.js')).invalidateIntegrasi();
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  adminId = admin.id;
  backupSigner = await queryOne('SELECT * FROM tte_penanda_tangan WHERE pengguna_id = ?', [adminId]);
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

const headers = () => ({ Cookie: cookie, 'X-Requested-With': 'simrs' });
const api = (method, p, body) =>
  fetchAsli(`${base}${p}`, { method, headers: { ...headers(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));
const unggah = (p, buf, fields = {}) => {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: 'application/pdf' }), 'resume.pdf');
  for (const [k, v] of Object.entries(fields)) fd.append(k, String(v));
  return fetchAsli(`${base}${p}`, { method: 'POST', headers: headers(), body: fd }).then(async (r) => ({ status: r.status, json: await r.json() }));
};

after(async () => {
  globalThis.fetch = fetchAsli;
  server?.close();
  if (dbOk && setupP) {
    const { query } = mods;
    const { env } = await import('../src/config/env.js');
    const docs = await query("SELECT id, lampiran_asli_id, lampiran_ttd_id FROM tte_dokumen WHERE judul LIKE 'UJITTE%'");
    const lampIds = docs.flatMap((d) => [d.lampiran_asli_id, d.lampiran_ttd_id]).filter(Boolean);
    await query("DELETE FROM tte_dokumen WHERE judul LIKE 'UJITTE%'");
    if (lampIds.length) {
      for (const l of await query('SELECT path FROM lampiran WHERE id IN (?)', [lampIds])) await fs.rm(path.resolve(env.UPLOAD_DIR, 'private', l.path), { force: true });
      await query('DELETE FROM lampiran WHERE id IN (?)', [lampIds]);
    }
    await query('DELETE FROM tte_penanda_tangan WHERE pengguna_id = ?', [adminId]);
    if (backupSigner) await query('INSERT INTO tte_penanda_tangan (pengguna_id, nik, provider, aktif) VALUES (?, ?, ?, ?)', [adminId, backupSigner.nik, backupSigner.provider, backupSigner.aktif]);
    await query("DELETE FROM integrasi WHERE kode = 'TTE'");
    if (backupTte) await query('INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES (?, ?, ?, ?, ?)', ['TTE', backupTte.aktif, backupTte.mode, JSON.stringify(backupTte.konfigurasi), backupTte.rahasia]);
    (await import('../src/core/integrasi.js')).invalidateIntegrasi();
  }
  await mods?.pool?.end();
});

test('E2E: unggah → tanda tangan BSrE (passphrase salah lalu benar) → unduh → verifikasi', e2e, async () => {
  await ready();
  // Penanda tangan belum terdaftar → unggah ditolak.
  let r = await unggah('/tte/dokumen', PDF_ASLI, { jenis: 'RESUME_MEDIS', judul: 'UJITTE Resume', penandatangan_id: adminId });
  assert.equal(r.status, 400);
  assert.match(r.json.error.message, /NIK sertifikat/);

  r = await api('PUT', '/tte/penanda-tangan', { pengguna_id: adminId, nik: '3201010101900009', provider: 'BSRE' });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await unggah('/tte/dokumen', Buffer.from('bukan pdf sama sekali'), { jenis: 'RESUME_MEDIS', judul: 'UJITTE Palsu', penandatangan_id: adminId });
  assert.equal(r.status, 400, 'isi bukan PDF ditolak (magic bytes)');
  r = await unggah('/tte/dokumen', PDF_ASLI, { jenis: 'RESUME_MEDIS', judul: 'UJITTE Resume', penandatangan_id: adminId });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const doc = r.json.data;
  assert.equal(doc.status, 'MENUNGGU');
  assert.equal(doc.hash_asli.length, 64);

  r = await api('POST', `/tte/dokumen/${doc.id}/tandatangani`, { passphrase: PASS });
  assert.equal(r.status, 503, 'integrasi TTE belum aktif');

  const { encryptSecret } = await import('../src/core/vault.js');
  await mods.query("INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('TTE', 1, 'DEV', ?, ?)", [
    JSON.stringify({ provider: 'BSRE', base_url: 'https://esign.uji.local', username: 'esign-rs', tampilan: 'invisible' }),
    encryptSecret({ password: 'pw-client-uji' }),
  ]);
  (await import('../src/core/integrasi.js')).invalidateIntegrasi('TTE');

  r = await api('POST', `/tte/dokumen/${doc.id}/tandatangani`, { passphrase: 'salah' });
  assert.equal(r.status, 502);
  assert.match(r.json.error.message, /Passphrase anda salah/);
  r = await api('GET', `/tte/dokumen/${doc.id}`);
  assert.equal(r.json.data.status, 'GAGAL');

  r = await api('POST', `/tte/dokumen/${doc.id}/tandatangani`, { passphrase: PASS });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'DITANDATANGANI');
  assert.equal(r.json.data.id_dokumen_psre, 'DOC-UJI-1');
  assert.equal(r.json.data.provider, 'BSRE');
  const sign = panggilan.filter((p) => p.url.endsWith('/api/sign/pdf')).at(-1);
  assert.equal(sign.auth, `Basic ${Buffer.from('esign-rs:pw-client-uji').toString('base64')}`);
  assert.equal(sign.fields.nik, '3201010101900009');
  assert.equal(sign.fields.tampilan, 'invisible');
  assert.match(sign.fields.file, /^<file \d+>$/);

  // Unduh: PDF bertanda tangan = respons PSrE; versi asli tetap utuh.
  let res = await fetchAsli(`${base}/tte/dokumen/${doc.id}/berkas?versi=ttd`, { headers: headers() });
  assert.equal(res.status, 200);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), PDF_TTD);
  res = await fetchAsli(`${base}/tte/dokumen/${doc.id}/berkas?versi=asli`, { headers: headers() });
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), PDF_ASLI);

  // Tidak bisa ditandatangani ulang / dibatalkan.
  r = await api('POST', `/tte/dokumen/${doc.id}/batal`, { alasan: 'uji' });
  assert.equal(r.status, 409);

  // Verifikasi: hash cocok dengan dokumen terbitan RS + hasil PSrE.
  r = await unggah('/tte/verifikasi', PDF_TTD);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.terdaftar, true);
  assert.equal(r.json.data.dokumen.id, doc.id);
  assert.equal(r.json.data.psre.valid, true);
  r = await unggah('/tte/verifikasi', PDF_ASLI);
  assert.equal(r.json.data.terdaftar, false, 'PDF asli (belum ditandatangani) bukan dokumen bertanda tangan');

  r = await api('POST', `/tte/penanda-tangan/${adminId}/cek`);
  assert.equal(r.json.data.aktif, true);

  // Passphrase tidak pernah tersimpan di log integrasi maupun audit.
  const bocorLog = await mods.queryOne('SELECT COUNT(*) AS n FROM integrasi_log WHERE request LIKE ? OR response LIKE ?', [`%${PASS}%`, `%${PASS}%`]);
  const bocorAudit = await mods.queryOne('SELECT COUNT(*) AS n FROM audit_log WHERE CAST(data AS CHAR) LIKE ?', [`%${PASS}%`]);
  assert.equal(Number(bocorLog.n), 0);
  assert.equal(Number(bocorAudit.n), 0);
});

test('E2E: tanda tangan ganda serentak → hanya SATU panggilan PSrE (klaim PROSES); uji koneksi', e2e, async () => {
  await ready();
  const r = await unggah('/tte/dokumen', Buffer.concat([PDF_ASLI, Buffer.from('% ganda\n')]), { jenis: 'SURAT', judul: 'UJITTE Ganda', penandatangan_id: adminId });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  const svc = await import('../src/modules/tte/tte.service.js');
  const user = { id: adminId };
  const sebelum = panggilan.filter((p) => p.url.endsWith('/api/sign/pdf')).length;
  jedaSign = 150;
  const hasil = await Promise.allSettled([svc.tandaTangani(r.json.data.id, PASS, user), svc.tandaTangani(r.json.data.id, PASS, user)]);
  jedaSign = 0;
  assert.equal(hasil.filter((h) => h.status === 'fulfilled').length, 1);
  assert.equal(hasil.find((h) => h.status === 'rejected').reason.status, 409);
  assert.equal(panggilan.filter((p) => p.url.endsWith('/api/sign/pdf')).length - sebelum, 1, 'PSrE hanya dipanggil sekali');
  assert.equal((await svc.get(r.json.data.id)).status, 'DITANDATANGANI');

  // Uji koneksi: server Esign balas 502 HTML → GAGAL (bukan "terhubung"); adapter generik → belum tersedia.
  const { getTester, getIntegrasi } = await import('../src/core/integrasi.js');
  const cfg = await getIntegrasi('TTE');
  statusRusak = true;
  await assert.rejects(getTester('TTE')(cfg), /Cek status sertifikat gagal/);
  statusRusak = false;
  assert.equal((await getTester('TTE')(cfg)).ok, true);
  assert.equal((await getTester('TTE')({ ...cfg, konfigurasi: { ...cfg.konfigurasi, provider: 'PRIVY' } })).ok, false);
});
