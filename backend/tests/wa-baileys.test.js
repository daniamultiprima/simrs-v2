/**
 * Uji WHATSAPP SCAN QR (Baileys) — MURNI, tanpa jaringan & tanpa database.
 *   node --test tests/wa-baileys.test.js
 * DB diarahkan ke port 1 (tidak ada server) agar tidak pernah menyentuh database kerja; logIntegrasi
 * gagal diam-diam (memang tidak pernah melempar). Soket WhatsApp ditiru lewat _ujiPasangSoket().
 * Memastikan: JID dari berbagai format nomor, urutan pengirim (Cloud → Baileys → gateway), galat
 * SEMENTARA bila belum terhubung (antrean mencoba lagi), nomor tidak terdaftar = galat PERMANEN,
 * pembatas laju (jeda & maks/menit), penyaringan pesan masuk (grup/status/diri sendiri/@lid).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.DB_HOST = '127.0.0.1';
process.env.DB_PORT = '1';
delete process.env.WA_BAILEYS_DIR;
delete process.env.WA_BAILEYS;

const wa = await import('../src/modules/notifikasi/wa-baileys.js');
const svc = await import('../src/modules/notifikasi/notifikasi.service.js');
const { pool } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

const errorAsli = console.error;
console.error = () => {}; // logIntegrasi → "[integrasi_log] gagal" (DB sengaja tidak ada)
after(async () => {
  console.error = errorAsli;
  wa._ujiPasangSoket(null);
  await pool.end().catch(() => {});
});

const cfg = (aktif, konfigurasi = {}) => ({ aktif, mode: 'DEV', konfigurasi, rahasia: {} });
const stubIntegrasi = (m) => async (kode) => m[kode] ?? cfg(false);

test('JID personal dari berbagai format nomor', () => {
  assert.equal(wa.jidDariTelepon('0812-3456-7890'), '6281234567890@s.whatsapp.net');
  assert.equal(wa.jidDariTelepon('+62 812 3456 7890'), '6281234567890@s.whatsapp.net');
  assert.equal(wa.jidDariTelepon('6281234567890'), '6281234567890@s.whatsapp.net');
  assert.equal(wa.jidDariTelepon('+60 12-345 6789'), '60123456789@s.whatsapp.net');
  assert.equal(wa.jidDariTelepon(''), null);
  assert.equal(wa.jidDariTelepon('bukan nomor'), null);
  assert.equal(wa.jidDariTelepon(null), null);
  assert.equal(wa.samarkanJid('6281234567890:12@s.whatsapp.net'), '+62812****890');
  assert.equal(wa.samarkanJid(undefined), null);
});

test('Folder sesi: bawaan <UPLOAD_DIR>/../wa-baileys, dapat diganti WA_BAILEYS_DIR', () => {
  assert.equal(wa.folderSesi(), path.resolve(env.UPLOAD_DIR, '..', 'wa-baileys'));
  process.env.WA_BAILEYS_DIR = path.join(os.tmpdir(), 'sesi-wa-uji');
  try {
    assert.equal(wa.folderSesi(), path.resolve(os.tmpdir(), 'sesi-wa-uji'));
  } finally {
    delete process.env.WA_BAILEYS_DIR;
  }
});

test('Urutan pengirim WA: Cloud → Baileys (terhubung) → gateway', () => {
  const p = svc.pilihPengirimWa;
  assert.equal(p({ cloud: true, baileys: true, baileysTerhubung: true, gateway: true }), 'CLOUD');
  assert.equal(p({ cloud: false, baileys: true, baileysTerhubung: true, gateway: true }), 'BAILEYS');
  assert.equal(p({ cloud: false, baileys: true, baileysTerhubung: false, gateway: true }), 'GATEWAY');
  assert.equal(p({ cloud: false, baileys: true, baileysTerhubung: false, gateway: false }), 'BAILEYS_BELUM_TERHUBUNG');
  assert.equal(p({ cloud: false, baileys: false, baileysTerhubung: true, gateway: false }), 'NONAKTIF');
  assert.equal(p({ cloud: false, baileys: false, baileysTerhubung: false, gateway: true }), 'GATEWAY');
});

test('kirimWa: Baileys aktif tapi belum terhubung → galat SEMENTARA (antrean mencoba lagi)', async () => {
  wa._ujiPasangSoket(null);
  assert.equal(wa.status().status, 'NONAKTIF');
  const integrasi = stubIntegrasi({ WHATSAPP_BAILEYS: cfg(true) });
  await assert.rejects(svc.kirimWa('081234567890', 'halo', {}, { integrasi }), (e) => {
    assert.equal(e.message, wa.PESAN_BELUM_TERHUBUNG);
    assert.equal(e.permanen, false);
    return true;
  });
  // Nomor tidak valid tetap gagal PERMANEN (tidak perlu dicoba ulang).
  await assert.rejects(svc.kirimWa('12', 'halo', {}, { integrasi }), (e) => e.permanen === true);
  // Langsung ke adapter pun sama.
  await assert.rejects(wa.kirimTeks('081234567890', 'halo'), (e) => e.permanen === false && /belum terhubung/.test(e.message));
});

test('kirimWa: Baileys belum terhubung + gateway generik aktif → jatuh ke gateway', async () => {
  wa._ujiPasangSoket(null);
  const fetchAsli = globalThis.fetch;
  const panggilan = [];
  globalThis.fetch = async (url, init) => {
    panggilan.push({ url, body: JSON.parse(init.body) });
    return new Response('{}', { status: 200 });
  };
  try {
    const integrasi = stubIntegrasi({ WHATSAPP_BAILEYS: cfg(true), WHATSAPP: { ...cfg(true, { url: 'https://gw.contoh.id/kirim' }), rahasia: { token: 't' } } });
    const r = await svc.kirimWa('0812-3456-7890', 'halo', {}, { integrasi });
    assert.equal(r.provider, 'WA_GATEWAY');
    assert.equal(panggilan.length, 1);
    assert.equal(panggilan[0].body.to, '6281234567890');
  } finally {
    globalThis.fetch = fetchAsli;
  }
});

test('kirimWa: Baileys terhubung → kirim lewat soket, msgId & provider WA_BAILEYS; nomor tak terdaftar = PERMANEN', async () => {
  const terkirim = [];
  const soket = {
    onWhatsApp: async (jid) => (jid.startsWith('62899') ? [] : [{ jid, exists: true, lid: null }]),
    sendMessage: async (jid, isi) => {
      terkirim.push({ jid, isi });
      return { key: { id: `MSG${terkirim.length}` }, message: { conversation: isi.text } };
    },
  };
  wa._ujiPasangSoket(soket);
  try {
    assert.equal(wa.terhubung(), true);
    const integrasi = stubIntegrasi({ WHATSAPP_BAILEYS: cfg(true, { jeda_kirim_ms: 0 }), WHATSAPP: cfg(true, { url: 'https://gw.contoh.id' }) });
    const r = await svc.kirimWa('0812-3456-7890', 'Pengingat kontrol', {}, { integrasi });
    assert.deepEqual(r, { ok: true, provider: 'WA_BAILEYS', msgId: 'MSG1' });
    assert.deepEqual(terkirim[0], { jid: '6281234567890@s.whatsapp.net', isi: { text: 'Pengingat kontrol' } });

    // Cloud API aktif tetap diutamakan (tidak menyentuh soket Baileys).
    const sebelum = terkirim.length;
    // (Jalur Cloud membaca wa_percakapan → gagal karena DB uji sengaja tidak ada; yang diuji: soket tak tersentuh.)
    await assert.rejects(svc.kirimWa('0812-3456-7890', 'x', {}, { integrasi: stubIntegrasi({ WHATSAPP_CLOUD: cfg(true), WHATSAPP_BAILEYS: cfg(true) }) }));
    assert.equal(terkirim.length, sebelum);

    await assert.rejects(svc.kirimWa('0899-1111-2222', 'x', {}, { integrasi }), (e) => {
      assert.equal(e.message, 'Nomor tidak terdaftar di WhatsApp');
      assert.equal(e.permanen, true);
      return true;
    });

    // Pemeriksaan onWhatsApp gagal (bukan "tidak terdaftar") → tetap dikirim.
    soket.onWhatsApp = async () => {
      throw new Error('usync timeout');
    };
    const r2 = await wa.kirimTeks('+6281300000001', 'x', { konfigurasi: { jeda_kirim_ms: 0 } });
    assert.equal(r2.provider, 'WA_BAILEYS');

    // Gagal kirim di soket → galat SEMENTARA.
    soket.sendMessage = async () => {
      throw new Error('Connection Closed');
    };
    await assert.rejects(wa.kirimTeks('+6281300000002', 'x', { konfigurasi: { jeda_kirim_ms: 0 } }), (e) => e.permanen === false && /gagal mengirim/.test(e.message));
  } finally {
    wa._ujiPasangSoket(null);
  }
});

test('Pembatas laju: berurutan, jeda minimum & maksimum per menit (jam tiruan)', async () => {
  let t = 1_000_000;
  const tidurLog = [];
  const tidur = async (ms) => {
    tidurLog.push(ms);
    t += ms;
  };
  const p = wa.buatPembatas({ now: () => t, tidur });
  const mulai = [];
  const kerja = (i) => async () => {
    mulai.push({ i, t });
    return i;
  };
  const hasil = await Promise.all([0, 1, 2].map((i) => p.jadwalkan(kerja(i), { jedaMs: 3000, maksPerMenit: 20 })));
  assert.deepEqual(hasil, [0, 1, 2]);
  assert.deepEqual(mulai.map((m) => m.t - 1_000_000), [0, 3000, 6000]);

  // Batas per menit: 2/menit tanpa jeda → pesan ke-3 menunggu sampai pesan pertama keluar jendela 60 dtk.
  const q = wa.buatPembatas({ now: () => t, tidur });
  const awal = t;
  const ts = [];
  await Promise.all([0, 1, 2].map(() => q.jadwalkan(async () => ts.push(t - awal), { jedaMs: 0, maksPerMenit: 2 })));
  assert.deepEqual(ts, [0, 0, 60_000]);

  // Satu pekerjaan gagal tidak menghentikan antrean berikutnya.
  const r = wa.buatPembatas({ now: () => t, tidur });
  const a = r.jadwalkan(async () => {
    throw new Error('gagal');
  }, { jedaMs: 0, maksPerMenit: 20 });
  const b = r.jadwalkan(async () => 'lanjut', { jedaMs: 0, maksPerMenit: 20 });
  await assert.rejects(a, /gagal/);
  assert.equal(await b, 'lanjut');

  // Antrean penuh → galat sementara (dicoba lagi oleh pekerja antrean).
  const penuh = wa.buatPembatas({ now: () => t, tidur: () => new Promise(() => {}), maksMenunggu: 2 });
  penuh.jadwalkan(async () => 1, { jedaMs: 0, maksPerMenit: 0 });
  penuh.jadwalkan(async () => 2, { jedaMs: 1000, maksPerMenit: 0 });
  await assert.rejects(penuh.jadwalkan(async () => 3, { jedaMs: 0, maksPerMenit: 0 }), (e) => e.permanen === false && /penuh/.test(e.message));
});

test('Konfigurasi laju: bawaan 3000 ms & 20/menit, dijepit ke rentang aman', () => {
  assert.deepEqual(wa.konfigLaju({}), { jedaMs: 3000, maksPerMenit: 20 });
  assert.deepEqual(wa.konfigLaju({ jeda_kirim_ms: '', maks_per_menit: null }), { jedaMs: 3000, maksPerMenit: 20 });
  assert.deepEqual(wa.konfigLaju({ jeda_kirim_ms: 500, maks_per_menit: 10 }), { jedaMs: 500, maksPerMenit: 10 });
  assert.deepEqual(wa.konfigLaju({ jeda_kirim_ms: -5, maks_per_menit: 9999 }), { jedaMs: 0, maksPerMenit: 120 });
  assert.deepEqual(wa.konfigLaju({ jeda_kirim_ms: 999_999, maks_per_menit: 0 }), { jedaMs: 60_000, maksPerMenit: 20 });
});

test('Pesan masuk: hanya 1:1 dari orang lain; grup/status/siaran/diri sendiri diabaikan', () => {
  const dasar = (key, message, extra = {}) => ({ key: { id: 'ABC123', fromMe: false, ...key }, message, messageTimestamp: 1_700_000_000, pushName: 'Budi', ...extra });
  const m = wa.uraiPesanMasuk(dasar({ remoteJid: '6281234567890@s.whatsapp.net' }, { conversation: 'MENU' }));
  assert.deepEqual({ ...m, waktu: m.waktu.toISOString() }, {
    waId: '6281234567890', nama: 'Budi', wamid: 'bl:ABC123', waktu: new Date(1_700_000_000_000).toISOString(), tipe: 'text', teks: 'MENU', pilihanId: null,
  });
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '6281234567890@s.whatsapp.net' }, { extendedTextMessage: { text: '1' } })).teks, '1');
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '6281234567890@s.whatsapp.net' }, { ephemeralMessage: { message: { conversation: 'STOP' } } })).teks, 'STOP');
  const gbr = wa.uraiPesanMasuk(dasar({ remoteJid: '6281234567890@s.whatsapp.net' }, { imageMessage: { caption: 'hasil lab' } }));
  assert.equal(gbr.tipe, 'image');
  assert.equal(gbr.teks, 'hasil lab');
  // @lid (ID tersamar WhatsApp) → nomor dari senderPn; tanpa senderPn diabaikan.
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '1234567890123@lid', senderPn: '6281234567890@s.whatsapp.net' }, { conversation: 'hai' })).waId, '6281234567890');
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '1234567890123@lid' }, { conversation: 'hai' })), null);
  // Diabaikan.
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '6281234567890@s.whatsapp.net', fromMe: true }, { conversation: 'x' })), null);
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '120363000000000000@g.us', participant: '6281234567890@s.whatsapp.net' }, { conversation: 'x' })), null);
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: 'status@broadcast', participant: '6281234567890@s.whatsapp.net' }, { conversation: 'x' })), null);
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '1234@broadcast' }, { conversation: 'x' })), null);
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '120363000000000000@newsletter' }, { conversation: 'x' })), null);
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '6281234567890@s.whatsapp.net' }, { reactionMessage: { text: '👍' } })), null);
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '6281234567890@s.whatsapp.net' }, { protocolMessage: { type: 0 } })), null);
  assert.equal(wa.uraiPesanMasuk(dasar({ remoteJid: '6281234567890@s.whatsapp.net' }, null)), null);
});

test('Keputusan saat koneksi tertutup & status kirim', () => {
  assert.equal(wa.keputusanTutup(401, { terdaftar: true }).aksi, 'HAPUS_SESI');
  assert.equal(wa.keputusanTutup(500, { terdaftar: true }).aksi, 'HAPUS_SESI');
  assert.equal(wa.keputusanTutup(515, { terdaftar: true }).aksi, 'ULANG_SEGERA');
  assert.equal(wa.keputusanTutup(440, { terdaftar: true }).aksi, 'BERHENTI');
  assert.equal(wa.keputusanTutup(403, { terdaftar: true }).aksi, 'BERHENTI');
  assert.equal(wa.keputusanTutup(428, { terdaftar: true }).aksi, 'ULANG');
  assert.equal(wa.keputusanTutup(408, { terdaftar: true }).aksi, 'ULANG');
  assert.match(wa.keputusanTutup(408, { terdaftar: false, qrDitampilkan: true }).pesan, /QR kedaluwarsa/);
  assert.match(wa.keputusanTutup(null, { terdaftar: false, qrDitampilkan: false }).pesan, /Tidak dapat terhubung/);
  assert.equal(wa.jedaUlang(0, () => 0), 2000);
  assert.equal(wa.jedaUlang(3, () => 0), 16_000);
  assert.equal(wa.jedaUlang(50, () => 0), 300_000);
  assert.equal(wa.statusPenyedia(2), 'SENT');
  assert.equal(wa.statusPenyedia(3), 'DELIVERED');
  assert.equal(wa.statusPenyedia(4), 'READ');
  assert.equal(wa.statusPenyedia(0), 'FAILED');
  assert.equal(wa.statusPenyedia(1), null);
});

test('WA_BAILEYS=0 mematikan Baileys di instans ini', async () => {
  process.env.WA_BAILEYS = '0';
  try {
    assert.equal(wa.diizinkanInstans(), false);
    assert.equal(wa.status().diizinkan, false);
    await assert.rejects(wa.start(), /WA_BAILEYS=0/);
    assert.equal(wa.status().status, 'NONAKTIF');
  } finally {
    delete process.env.WA_BAILEYS;
  }
});

test('Paket Baileys dapat dimuat (ESM) tanpa membuka koneksi', async () => {
  const B = await import('@whiskeysockets/baileys');
  for (const k of ['useMultiFileAuthState', 'makeCacheableSignalKeyStore', 'fetchLatestBaileysVersion', 'Browsers', 'DisconnectReason']) assert.ok(B[k], `ekspor ${k}`);
  assert.equal(typeof (B.makeWASocket ?? B.default), 'function');
  assert.equal(B.DisconnectReason.loggedOut, 401);
  assert.equal(B.DisconnectReason.restartRequired, 515);
});
