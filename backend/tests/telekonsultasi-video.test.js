/**
 * Uji PANGGILAN VIDEO BAWAAN (WebRTC) telekonsultasi — TANPA database:
 *  - kredensial REST coturn (vektor HMAC-SHA1 diketahui, dihitung terpisah dengan openssl),
 *  - token bergabung namespace /tele (terbit, verifikasi, kedaluwarsa, dipalsukan, kunci lain),
 *  - pemilihan penyedia (BAWAAN bawaan bila integrasi nonaktif; JITSI/URL_TEMPLATE tetap),
 *  - ICE servers: STUN bawaan, COTURN, CLOUDFLARE (fetch tiruan; sukses / gagal → STUN saja),
 *  - namespace /tele dengan dua klien socket.io-client sungguhan (paket dari frontend/node_modules):
 *    penolakan autentikasi, relai offer/answer/ice/state hanya ke peserta lain, peer-joined/left,
 *    penggantian koneksi peran sama, validasi pesan, batas laju, status & tutup ruang.
 *
 *   node --test tests/telekonsultasi-video.test.js
 * Bagian socket dilewati bila socket.io-client tidak ditemukan.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

// Uji ini tidak memerlukan DB; logIntegrasi (tidak pernah melempar) jangan sampai menyentuh DB kerja 3306.
process.env.NODE_ENV = 'test';
if (!process.env.DB_PORT || process.env.DB_PORT === '3306') process.env.DB_PORT = '3307';

const { env } = await import('../src/config/env.js');
const { pool } = await import('../src/db/pool.js');
const V = await import('../src/modules/telekonsultasi/video.js');
const T = await import('../src/modules/telekonsultasi/sinyal.js');
const R = await import('../src/realtime/tele.js');
const { Server } = await import('socket.io');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let ioc = null;
try {
  ioc = createRequire(path.resolve(__dirname, '../../frontend/package.json'))('socket.io-client').io;
} catch {
  ioc = null;
}
const optsSocket = { skip: ioc ? false : 'socket.io-client tidak tersedia (frontend/node_modules)' };

after(async () => {
  await pool.end().catch(() => {});
});

// =============================================================================
// coturn REST credentials
// =============================================================================
test('kredensial coturn: username = exp:label, credential = base64(HMAC-SHA1) — vektor diketahui', () => {
  // printf '%s' '1700007200:TK2611260001' | openssl dgst -sha1 -hmac 'north-star-coturn-secret' -binary | base64
  const k = V.kredensialCoturn('north-star-coturn-secret', 'TK2611260001', { ttlDetik: 7200, kiniMs: 1_700_000_000_000 });
  assert.equal(k.username, '1700007200:TK2611260001');
  assert.equal(k.credential, 'U6eDJLCQlJxbTv/bY5azbZfvwAc=');
  assert.equal(k.kedaluwarsa, 1_700_007_200);
  // Label dibersihkan (tanpa ":" yang mengacaukan format username coturn).
  assert.match(V.kredensialCoturn('s', 'TK:1 2/3', { kiniMs: 0 }).username, /^7200:TK123$/);
});

// =============================================================================
// Token bergabung
// =============================================================================
test('token tele: terbit & verifikasi, terikat ruang, kedaluwarsa, dipalsukan, kunci lain', () => {
  const tok = T.terbitkanTokenTele({ sesiId: 42, peran: 'DOKTER', nama: 'dr. Uji', ruang: 'rs-tele-abc', penggunaId: 7 });
  const p = T.verifikasiTokenTele(tok);
  assert.equal(p.sid, 42);
  assert.equal(p.peran, 'DOKTER');
  assert.equal(p.nama, 'dr. Uji');
  assert.equal(p.uid, 7);
  assert.equal(p.rh, T.sidikRuang('rs-tele-abc'));
  assert.notEqual(p.rh, T.sidikRuang('rs-tele-abd'));
  assert.ok(p.exp - Math.floor(Date.now() / 1000) <= T.MASA_TOKEN_DETIK + 2);
  assert.ok(p.exp - Math.floor(Date.now() / 1000) > T.MASA_TOKEN_DETIK - 60);

  assert.throws(() => T.verifikasiTokenTele(''), (e) => e.kode === 'TOKEN_KOSONG');
  assert.throws(() => T.verifikasiTokenTele(undefined), (e) => e.kode === 'TOKEN_KOSONG');
  const [h, b, s] = tok.split('.');
  const bPalsu = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(b, 'base64url').toString()), peran: 'PASIEN', sid: 43 })).toString('base64url');
  assert.throws(() => T.verifikasiTokenTele(`${h}.${bPalsu}.${s}`), (e) => e.kode === 'TOKEN_TIDAK_SAH');
  // Token login (JWT_ACCESS_SECRET) atau kunci lain tidak diterima.
  const lain = jwt.sign({ typ: 'tele', sid: 42, peran: 'DOKTER', nama: 'x', rh: p.rh }, env.JWT_ACCESS_SECRET, { audience: T.AUD_TELE, expiresIn: 60 });
  assert.throws(() => T.verifikasiTokenTele(lain), (e) => e.kode === 'TOKEN_TIDAK_SAH');
  // Kedaluwarsa.
  const lama = T.terbitkanTokenTele({ sesiId: 42, peran: 'PASIEN', nama: 'P', ruang: 'r', masaDetik: 60 });
  const klaim = jwt.decode(lama);
  assert.equal(klaim.exp - klaim.iat, 60);
  assert.throws(() => T.terbitkanTokenTele({ sesiId: 42, peran: 'ADMIN', nama: 'x', ruang: 'r' }));
  assert.throws(() => T.terbitkanTokenTele({ sesiId: 0, peran: 'DOKTER', nama: 'x', ruang: 'r' }));
});

test('token tele kedaluwarsa ditolak dengan kode TOKEN_KEDALUWARSA', async () => {
  const tok = T.terbitkanTokenTele({ sesiId: 5, peran: 'PASIEN', nama: 'P', ruang: 'r', masaDetik: 60 });
  const asli = Date.now;
  Date.now = () => asli() + 2 * 3600_000; // jsonwebtoken memakai Date.now untuk clockTimestamp
  try {
    assert.throws(() => T.verifikasiTokenTele(tok), (e) => e.kode === 'TOKEN_KEDALUWARSA');
  } finally {
    Date.now = asli;
  }
});

// =============================================================================
// Penyedia & ICE
// =============================================================================
test('penyedia: nonaktif → BAWAAN; aktif mengikuti konfigurasi; lama tanpa penyedia + base_url → JITSI', () => {
  assert.equal(V.penyediaVideo(null), 'BAWAAN');
  assert.equal(V.penyediaVideo({ aktif: false, konfigurasi: { penyedia: 'JITSI', base_url: 'https://meet.jit.si' } }), 'BAWAAN');
  assert.equal(V.penyediaVideo({ aktif: true, konfigurasi: { penyedia: 'jitsi' } }), 'JITSI');
  assert.equal(V.penyediaVideo({ aktif: true, konfigurasi: { penyedia: 'URL_TEMPLATE' } }), 'URL_TEMPLATE');
  assert.equal(V.penyediaVideo({ aktif: true, konfigurasi: { penyedia: 'BAWAAN' } }), 'BAWAAN');
  assert.equal(V.penyediaVideo({ aktif: true, konfigurasi: { base_url: 'https://meet.rs.id' } }), 'JITSI');
  assert.equal(V.penyediaVideo({ aktif: true, konfigurasi: {} }), 'BAWAAN');
  assert.throws(() => V.penyediaVideo({ aktif: true, konfigurasi: { penyedia: 'ZOOM' } }), (e) => e.code === 'INTEGRASI_KONFIGURASI');
});

test('INTEGRASI_DEF TELEMEDIS_VIDEO memuat field BAWAAN/TURN; rahasia ditandai', async () => {
  const { INTEGRASI_DEF } = await import('../src/core/integrasi.js');
  const fields = Object.fromEntries(INTEGRASI_DEF[V.KODE_VIDEO].fields.map((x) => [x.key, x]));
  for (const k of ['penyedia', 'stun_urls', 'turn_mode', 'turn_urls', 'turn_secret', 'cloudflare_turn_key_id', 'cloudflare_turn_api_token']) assert.ok(fields[k], k);
  assert.equal(fields.turn_secret.rahasia, true);
  assert.equal(fields.cloudflare_turn_api_token.rahasia, true);
  assert.ok(!fields.cloudflare_turn_key_id.rahasia);
  assert.match(fields.stun_urls.placeholder, /stun\.l\.google\.com:19302/);
});

test('ICE: STUN bawaan; konfigurasi diabaikan bila integrasi nonaktif; COTURN', async () => {
  const d = await V.iceServersUntuk({ aktif: false, konfigurasi: { turn_mode: 'COTURN', turn_urls: 'turn:1.2.3.4:40000' }, rahasia: { turn_secret: 'x' } });
  assert.deepEqual(d.iceServers, [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }]);
  assert.equal(d.turn, 'NONE');

  const cfg = {
    aktif: true,
    konfigurasi: { penyedia: 'BAWAAN', stun_urls: 'stun:stun.rs.id:3478, http://bukan-stun', turn_mode: 'coturn', turn_urls: 'turn:185.205.222.202:40000?transport=udp,turn:185.205.222.202:40000?transport=tcp' },
    rahasia: { turn_secret: 'north-star-coturn-secret' },
  };
  const c = await V.iceServersUntuk(cfg, { label: 'TK2611260001' });
  assert.equal(c.turn, 'COTURN');
  assert.deepEqual(c.iceServers[0], { urls: ['stun:stun.rs.id:3478'] });
  const turn = c.iceServers[1];
  assert.deepEqual(turn.urls, ['turn:185.205.222.202:40000?transport=udp', 'turn:185.205.222.202:40000?transport=tcp']);
  const [exp, label] = turn.username.split(':');
  assert.equal(label, 'TK2611260001');
  assert.ok(Number(exp) > Date.now() / 1000 + 7000);
  assert.equal(turn.credential, V.kredensialCoturn('north-star-coturn-secret', 'TK2611260001', { kiniMs: (Number(exp) - 7200) * 1000 }).credential);

  // COTURN tanpa secret → STUN saja + galat dijelaskan.
  const tanpa = await V.iceServersUntuk({ ...cfg, rahasia: {} });
  assert.equal(tanpa.turn, 'NONE');
  assert.equal(tanpa.iceServers.length, 1);
  assert.match(tanpa.galatTurn, /secret/);
});

test('ICE: CLOUDFLARE — kredensial dari API (port 53 disaring); gagal → STUN saja', async () => {
  const cfg = { aktif: true, konfigurasi: { penyedia: 'BAWAAN', turn_mode: 'CLOUDFLARE', cloudflare_turn_key_id: 'abcdef0123456789abcdef' }, rahasia: { cloudflare_turn_api_token: 'tok-rahasia' } };
  let diminta = null;
  const fetchOk = async (url, init) => {
    diminta = { url, init };
    return new Response(
      JSON.stringify({
        iceServers: [
          { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
          { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u1', credential: 'c1' },
        ],
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } },
    );
  };
  const r = await V.iceServersUntuk(cfg, { fetchFn: fetchOk });
  assert.equal(r.turn, 'CLOUDFLARE');
  assert.equal(diminta.url, 'https://rtc.live.cloudflare.com/v1/turn/keys/abcdef0123456789abcdef/credentials/generate-ice-servers');
  assert.equal(diminta.init.method, 'POST');
  assert.equal(diminta.init.headers.Authorization, 'Bearer tok-rahasia');
  assert.deepEqual(JSON.parse(diminta.init.body), { ttl: 7200 });
  const t = r.iceServers.find((s) => s.username === 'u1');
  assert.deepEqual(t.urls, ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp']);
  assert.ok(!JSON.stringify(r.iceServers).includes(':53'));

  // API lama (objek tunggal) tetap dikenali.
  assert.deepEqual(V.normalisasiIceCloudflare({ iceServers: { urls: ['turn:a:3478'], username: 'u', credential: 'c' } }), [{ urls: ['turn:a:3478'], username: 'u', credential: 'c' }]);

  const peringatan = console.warn;
  console.warn = () => {};
  try {
    const gagal = await V.iceServersUntuk(cfg, { fetchFn: async () => new Response('{"success":false}', { status: 401 }) });
    assert.equal(gagal.turn, 'NONE');
    assert.equal(gagal.iceServers.length, 1);
    assert.match(gagal.galatTurn, /401/);
    const putus = await V.iceServersUntuk(cfg, { fetchFn: async () => { throw new Error('ECONNRESET'); } });
    assert.equal(putus.turn, 'NONE');
    const tanpaKunci = await V.iceServersUntuk({ ...cfg, rahasia: {} }, { fetchFn: fetchOk });
    assert.equal(tanpaKunci.turn, 'NONE');
  } finally {
    console.warn = peringatan;
  }
});

// =============================================================================
// Validasi pesan & batas laju (fungsi murni)
// =============================================================================
test('validasi pesan relai & token bucket', () => {
  assert.deepEqual(R.validasiPesan('offer', { type: 'offer', sdp: 'v=0', extra: 1 }), { type: 'offer', sdp: 'v=0' });
  assert.equal(R.validasiPesan('offer', { type: 'answer', sdp: 'v=0' }), undefined);
  assert.equal(R.validasiPesan('answer', { type: 'answer', sdp: 'x'.repeat(40_001) }), undefined);
  assert.equal(R.validasiPesan('ice', null), null);
  assert.deepEqual(R.validasiPesan('ice', { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0 }), { candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0 });
  assert.equal(R.validasiPesan('ice', { candidate: 5 }), undefined);
  assert.equal(R.validasiPesan('ice', { candidate: 'c', sdpMLineIndex: 999 }), undefined);
  assert.deepEqual(R.validasiPesan('state', { mic: false, kamera: 'ya', lain: 1 }), { mic: false });
  assert.deepEqual(R.validasiPesan('hangup', 'apa saja'), {});
  assert.equal(R.validasiPesan('eval', {}), undefined);

  let kini = 0;
  const b = R.buatPembatas({ kapasitas: 3, isiPerDetik: 1, kini: () => kini });
  assert.equal(b.ambil(), true);
  assert.equal(b.ambil(), true);
  assert.equal(b.ambil(), true);
  assert.equal(b.ambil(), false);
  kini = 1000;
  assert.equal(b.ambil(), true);
  assert.equal(b.ambil(), false);
});

// =============================================================================
// Namespace /tele dengan klien sungguhan
// =============================================================================
async function serverUji(deps) {
  const srv = http.createServer();
  const io = new Server(srv, { path: '/socket.io' });
  R.pasangTele(io, deps);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/tele`;
  return {
    url,
    async tutup() {
      io.close();
      await new Promise((r) => srv.close(() => r()));
    },
  };
}
const tunggu = (sock, ev, ms = 4000) =>
  new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout menunggu ${ev}`)), ms);
    sock.once(ev, (d) => {
      clearTimeout(t);
      res(d);
    });
  });
const sambung = (url, token) => ioc(url, { path: '/socket.io', transports: ['websocket'], auth: { token }, reconnection: false, forceNew: true });
const ditolak = (sock) =>
  new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('tidak ditolak')), 4000);
    sock.once('connect', () => {
      clearTimeout(t);
      rej(new Error('seharusnya ditolak'));
    });
    sock.once('connect_error', (e) => {
      clearTimeout(t);
      res(e);
    });
  });

test('namespace /tele: autentikasi, relai antar peserta, penggantian koneksi, batas laju, tutup ruang', optsSocket, async () => {
  const sesi = new Map([
    [1, { id: 1, no_sesi: 'TK0001', status: 'DIBUKA', ruang: 'rs-tele-satu' }],
    [2, { id: 2, no_sesi: 'TK0002', status: 'SELESAI', ruang: null }],
    [3, { id: 3, no_sesi: 'TK0003', status: 'TERJADWAL', ruang: null }],
  ]);
  const log = [];
  const srv = await serverUji({
    ambilSesi: async (id) => sesi.get(id) ?? null,
    catat: async (id, peristiwa, o) => void log.push({ id, peristiwa, pelaku: o.pelaku }),
    iceServers: async () => [{ urls: ['stun:stun.uji:3478'] }],
    pembatas: () => R.buatPembatas({ kapasitas: 20, isiPerDetik: 0.0001 }),
  });
  const klien = [];
  const buka = (token) => {
    const s = sambung(srv.url, token);
    klien.push(s);
    return s;
  };
  try {
    // ---- Penolakan autentikasi ----
    assert.equal((await ditolak(buka(undefined))).data?.kode, 'TOKEN_KOSONG');
    assert.equal((await ditolak(buka('bukan.token.sah'))).data?.kode, 'TOKEN_TIDAK_SAH');
    const tokSelesai = T.terbitkanTokenTele({ sesiId: 2, peran: 'DOKTER', nama: 'dr', ruang: 'apa' });
    assert.equal((await ditolak(buka(tokSelesai))).data?.kode, 'SESI_TIDAK_AKTIF');
    assert.equal((await ditolak(buka(T.terbitkanTokenTele({ sesiId: 3, peran: 'PASIEN', nama: 'p', ruang: 'x' })))).data?.kode, 'SESI_TIDAK_AKTIF');
    assert.equal((await ditolak(buka(T.terbitkanTokenTele({ sesiId: 999, peran: 'PASIEN', nama: 'p', ruang: 'x' })))).data?.kode, 'SESI_TIDAK_AKTIF');
    // Token untuk pembukaan ruang sebelumnya (nama ruang berbeda) ditolak.
    assert.equal((await ditolak(buka(T.terbitkanTokenTele({ sesiId: 1, peran: 'PASIEN', nama: 'p', ruang: 'rs-tele-lama' })))).data?.kode, 'SESI_TIDAK_AKTIF');

    // ---- Dokter masuk dulu, lalu pasien ----
    const tokDokter = T.terbitkanTokenTele({ sesiId: 1, peran: 'DOKTER', nama: 'dr. Sinta', ruang: 'rs-tele-satu', penggunaId: 9 });
    const tokPasien = T.terbitkanTokenTele({ sesiId: 1, peran: 'PASIEN', nama: 'Budi', ruang: 'rs-tele-satu', pelaku: 'PASIEN' });
    const dok = buka(tokDokter);
    const siapDok = await tunggu(dok, 'tele:siap');
    assert.deepEqual(siapDok.peers, []);
    assert.equal(siapDok.polite, false);
    assert.equal(siapDok.status, 'DIBUKA');

    const pas = buka(tokPasien);
    const [siapPas, joined] = await Promise.all([tunggu(pas, 'tele:siap'), tunggu(dok, 'tele:peer-joined')]);
    assert.equal(siapPas.polite, true);
    assert.deepEqual(siapPas.peers, [{ peran: 'DOKTER', nama: 'dr. Sinta' }]);
    assert.deepEqual(joined, { peran: 'PASIEN', nama: 'Budi' });

    // ---- Relai dua arah; pengirim tidak menerima pesannya sendiri ----
    let gema = 0;
    dok.on('offer', () => gema++);
    const offer = tunggu(pas, 'offer');
    dok.emit('offer', { type: 'offer', sdp: 'v=0 dokter', bocor: 'x' });
    assert.deepEqual(await offer, { type: 'offer', sdp: 'v=0 dokter' });
    const answer = tunggu(dok, 'answer');
    pas.emit('answer', { type: 'answer', sdp: 'v=0 pasien' });
    assert.deepEqual(await answer, { type: 'answer', sdp: 'v=0 pasien' });
    const ice = tunggu(pas, 'ice');
    dok.emit('ice', { candidate: 'candidate:1 1 udp 2122260223 10.0.0.2 50000 typ host', sdpMid: '0', sdpMLineIndex: 0 });
    assert.equal((await ice).sdpMid, '0');
    const st = tunggu(dok, 'state');
    pas.emit('state', { mic: false, kamera: true });
    assert.deepEqual(await st, { mic: false, kamera: true });
    // Pesan cacat tidak direlai.
    let cacat = 0;
    pas.on('answer', () => cacat++);
    dok.emit('answer', { type: 'offer', sdp: 'salah' });
    // ICE servers segar lewat ack.
    const ack = await new Promise((r) => pas.emit('tele:ice-servers', r));
    assert.deepEqual(ack, { ok: true, iceServers: [{ urls: ['stun:stun.uji:3478'] }] });
    const ack2 = await new Promise((r) => pas.emit('tele:ice-servers', r));
    assert.equal(ack2.kode, 'BATAS_LAJU');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(gema, 0);
    assert.equal(cacat, 0);

    // ---- Status sesi disiarkan ----
    const status = tunggu(pas, 'tele:status');
    R.kabarStatusTele(1, 'BERLANGSUNG');
    assert.deepEqual(await status, { status: 'BERLANGSUNG' });

    // ---- Penggantian: tab dokter kedua menggantikan yang lama; pasien tidak menerima peer-left ----
    let peerLeftPasien = 0;
    pas.on('tele:peer-left', () => peerLeftPasien++);
    const diganti = tunggu(dok, 'tele:diganti');
    const dok2 = buka(tokDokter);
    const [siapDok2, joined2] = await Promise.all([tunggu(dok2, 'tele:siap'), tunggu(pas, 'tele:peer-joined'), diganti]);
    assert.deepEqual(siapDok2.peers, [{ peran: 'PASIEN', nama: 'Budi' }]);
    assert.equal(joined2.peran, 'DOKTER');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(dok.connected, false);
    assert.equal(peerLeftPasien, 0);
    const offer2 = tunggu(pas, 'offer');
    dok2.emit('offer', { type: 'offer', sdp: 'v=0 tab baru' });
    assert.equal((await offer2).sdp, 'v=0 tab baru');

    // ---- Batas laju: kapasitas 20 tanpa pengisian → pesan ke-21 dst. dibuang + tele:galat ----
    let diterima = 0;
    pas.on('state', () => diterima++);
    const galatLaju = tunggu(dok2, 'tele:galat');
    for (let i = 0; i < 40; i++) dok2.emit('state', { mic: true, kamera: true });
    assert.deepEqual(await galatLaju, { kode: 'BATAS_LAJU' });
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(diterima <= 19, `diterima ${diterima}`); // 1 offer sudah memakai 1 token

    // ---- hangup → peer-left beralasan hangup ----
    const kiri = tunggu(dok2, 'tele:peer-left');
    pas.emit('hangup');
    pas.disconnect();
    assert.deepEqual(await kiri, { peran: 'PASIEN', alasan: 'hangup' });

    // ---- Sesi selesai → tele:berakhir lalu semua koneksi diputus; token yang sama ditolak ----
    const pas2 = buka(tokPasien);
    await tunggu(pas2, 'tele:siap');
    const berakhir = Promise.all([tunggu(dok2, 'tele:berakhir'), tunggu(pas2, 'tele:berakhir')]);
    const putus = Promise.all([tunggu(dok2, 'disconnect', 5000), tunggu(pas2, 'disconnect', 5000)]);
    sesi.set(1, { id: 1, no_sesi: 'TK0001', status: 'SELESAI', ruang: null });
    R.tutupRuangTele(1, 'SELESAI');
    assert.deepEqual((await berakhir)[0], { status: 'SELESAI' });
    const [alasan1] = await putus;
    assert.equal(alasan1, 'io server disconnect');
    assert.equal((await ditolak(buka(tokPasien))).data?.kode, 'SESI_TIDAK_AKTIF');

    // Jejak sesi: masuk/keluar tercatat (tanpa media).
    await new Promise((r) => setTimeout(r, 100));
    const peristiwa = log.filter((l) => l.id === 1).map((l) => l.peristiwa);
    assert.ok(peristiwa.includes('VIDEO_MASUK_DOKTER'));
    assert.ok(peristiwa.includes('VIDEO_MASUK_PASIEN'));
    assert.ok(peristiwa.includes('VIDEO_KELUAR_PASIEN'));
    assert.ok(log.some((l) => l.peristiwa === 'VIDEO_MASUK_PASIEN' && l.pelaku === 'PASIEN'));
    assert.ok(log.some((l) => l.peristiwa === 'VIDEO_MASUK_DOKTER' && l.pelaku === 'PETUGAS'));
  } finally {
    for (const k of klien) k.close();
    await srv.tutup();
  }
});
