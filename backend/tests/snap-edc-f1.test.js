/**
 * Uji PAKET F1 — BANK STANDAR SNAP BI (VA & QRIS) & EDC/ECR KASIR (N3-11).
 *
 *  Murni : minify & hash body, tanda tangan HMAC_SHA512 & SHA256withRSA, toleransi X-TIMESTAMP, nomor VA,
 *          tafsir balasan EDC & penyamaran kartu.
 *  SNAP  : bank tiruan (scripts/mock-integrasi/f1-tiruan.js) memverifikasi token B2B (RSA) + HMAC setiap layanan;
 *          VA dibuat → bank membayar & mengirim notifikasi (token B2B dari SIMRS + HMAC) → status diambil ulang dari
 *          bank → pembayaran GATEWAY + jurnal SEIMBANG; X-EXTERNAL-ID ganda 409; tanda tangan salah 401; QRIS.
 *  EDC   : terminal tiruan HTTP & TCP: DISETUJUI → pembayaran otomatis (approval code) + jurnal seimbang; DITOLAK;
 *          batas waktu → TIDAK_PASTI → konfirmasi manual; host publik ditolak.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/snap-edc-f1.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const K = await import('../src/modules/payment-gateway/providers/snap.crypto.js');
const E = await import('../src/modules/payment-gateway/edc.adapter.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    await queryOne('SELECT 1 FROM edc_transaksi LIMIT 1');
    await queryOne('SELECT va_nomor FROM pembayaran_online LIMIT 1');
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306, migrasi 728) tidak tersedia' };
const T = Date.now().toString(36).slice(-5).toUpperCase();
const cookies = {};
const ids = {};
let server;
let root;
let base;
let siap = null;
let n = 0;
let bank = null;
let edc = null;
let snapLama;

async function cookieUntuk(username) {
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE username = ? AND aktif = 1', [username]);
  if (!u) return null;
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '15m' })}`;
}
async function call(siapa, method, path, body, headers = {}) {
  const res = await fetch(base + path, { method, headers: { 'X-Requested-With': 'simrs', Cookie: cookies[siapa], ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const tunggu = async (fn, pesan, kali = 100) => {
  for (let i = 0; i < kali; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(pesan);
};
async function assertJurnalSeimbang(sumber, refTipe, refId) {
  const j = await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = ? AND ref_tipe = ? AND ref_id = ? AND status = 'POSTED'", [sumber, refTipe, refId]), `jurnal ${sumber} #${refId} tidak terbentuk`);
  const d = await query('SELECT d.debit, d.kredit, a.kode FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id WHERE d.jurnal_id = ?', [j.id]);
  assert.equal(d.reduce((s, x) => s + Math.round(Number(x.debit) * 100), 0), d.reduce((s, x) => s + Math.round(Number(x.kredit) * 100), 0), `jurnal ${sumber} seimbang`);
  return d;
}

function persiapan() {
  siap ??= (async () => {
    const { createApp } = await import('../src/app.js');
    cookies.sa = await cookieUntuk('admin');
    cookies.kasir = (await cookieUntuk('kasir.lina')) ?? cookies.sa;
    server = createApp().listen(0);
    await new Promise((r) => server.once('listening', r));
    root = `http://127.0.0.1:${server.address().port}`;
    base = `${root}/api/v1`;
    ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'Poli Uji F1 SNAP', 'POLI', 'S')", [`UJIF1S${T}`])).insertId;
    ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'UJIF1 DOKTER SNAP', 'DOKTER')", [`UJIF1S${T}`])).insertId;
    ids.umum = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'UMUM' ORDER BY id LIMIT 1")).id;
    snapLama = await queryOne("SELECT * FROM integrasi WHERE kode = 'PG_SNAP_BI'");
  })();
  return siap;
}

async function tagihanFinal(nominal) {
  n += 1;
  const pid = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1980-01-01')", [`S${T}${n}`, `UJIF1 SNAP ${n}`])).insertId;
  const kid = (await query("INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status) VALUES (?, ?, 'RJ', ?, ?, ?, 'SELESAI')", [`UJIF1S-${T}-${n}`, pid, ids.unit, ids.dokter, ids.umum])).insertId;
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'UJIF1 SNAP', qty: 1, harga: nominal }));
  const f = await call('sa', 'POST', `/billing/tagihan/${tid}/final`);
  assert.equal(f.status, 200, JSON.stringify(f.json));
  await tunggu(() => queryOne("SELECT id FROM piutang WHERE tagihan_id = ? AND porsi = 'PASIEN'", [tid]), 'piutang pasien tidak terbentuk');
  return tid;
}

after(async () => {
  if (dbOk && base) {
    const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
    if (snapLama) await query('UPDATE integrasi SET aktif = ?, mode = ?, konfigurasi = ?, rahasia = ? WHERE kode = ?', [snapLama.aktif, snapLama.mode, JSON.stringify(snapLama.konfigurasi ?? {}), snapLama.rahasia, 'PG_SNAP_BI']).catch(() => {});
    else await query("DELETE FROM integrasi WHERE kode = 'PG_SNAP_BI'").catch(() => {});
    invalidateIntegrasi('PG_SNAP_BI');
    if (ids.terminal?.length) await query('UPDATE edc_terminal SET aktif = 0 WHERE id IN (?)', [ids.terminal]).catch(() => {});
    await query('UPDATE unit SET aktif = 0 WHERE id = ?', [ids.unit]).catch(() => {});
    await query('UPDATE nakes SET aktif = 0 WHERE id = ?', [ids.dokter]).catch(() => {});
  }
  await bank?.close();
  await edc?.close();
  server?.close();
  await pool.end();
});

// =============================================================================
// Fungsi murni
// =============================================================================
test('SNAP: minify body, HMAC_SHA512, SHA256withRSA, X-TIMESTAMP, nomor VA', () => {
  assert.equal(K.minifyJson('{ "a" : "x y",\n  "b": [1, 2] }'), '{"a":"x y","b":[1,2]}');
  assert.equal(K.minifyJson('{"s":"a\\" b"}'), '{"s":"a\\" b"}', 'spasi dalam string & escape dipertahankan');
  const p = { method: 'post', path: '/v1.0/transfer-va/status', token: 'TOK', body: '{ "x": 1 }', timestamp: '2026-11-17T10:00:00+07:00' };
  const hash = crypto.createHash('sha256').update('{"x":1}').digest('hex');
  assert.equal(K.stringToSignTransaksi(p), `POST:/v1.0/transfer-va/status:TOK:${hash}:2026-11-17T10:00:00+07:00`);
  assert.equal(K.signSimetris('rahasia', p), crypto.createHmac('sha512', 'rahasia').update(`POST:/v1.0/transfer-va/status:TOK:${hash}:2026-11-17T10:00:00+07:00`).digest('base64'));
  const kp = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const priv = kp.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pub = kp.publicKey.export({ type: 'spki', format: 'pem' });
  const sig = K.signAsimetris(priv.replace(/\n/g, '\\n'), 'CLIENT|2026-11-17T10:00:00+07:00'); // PEM dengan "\n" literal (isian satu baris)
  assert.equal(K.verifyAsimetris(pub, 'CLIENT|2026-11-17T10:00:00+07:00', sig), true);
  const isiSaja = pub.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  assert.equal(K.verifyAsimetris(isiSaja, 'CLIENT|2026-11-17T10:00:00+07:00', sig), true, 'kunci tanpa header PEM');
  assert.equal(K.verifyAsimetris(pub, 'CLIENT|lain', sig), false);
  assert.match(K.waktuSnap(new Date('2026-11-17T03:00:00Z')), /^2026-11-17T10:00:00\+07:00$/);
  assert.equal(K.timestampSah(K.waktuSnap()), true);
  assert.equal(K.timestampSah('2020-01-01T00:00:00+07:00'), false);
  assert.equal(K.timestampSah('bukan'), false);
  assert.equal(K.customerNoDari('SIMRS-1-ABC-0123456789AB', 12).length, 12);
  assert.equal(K.customerNoDari('SIMRS-1-ABC-0123456789AB'), K.customerNoDari('SIMRS-1-ABC-0123456789AB'), 'deterministik');
  assert.equal(K.partnerServiceIdSnap('88899'), '   88899');
  assert.equal(K.nilaiSnap(150000), '150000.00');
  assert.match(K.externalId(), /^\d{20,36}$/);
});

test('EDC: tafsir balasan & penyamaran kartu', () => {
  assert.deepEqual(E.tafsirBalasan({ status: 'APPROVED', approval_code: '123456', rrn: '99', card_no: '5264221234567890' }), { status: 'DISETUJUI', approval_code: '123456', rrn: '99', kartu: '************7890', pesan: null });
  assert.equal(E.tafsirBalasan({ status: 'APPROVED' }).status, 'TIDAK_PASTI');
  assert.equal(E.tafsirBalasan({ status: 'DECLINED', message: 'Saldo' }).status, 'DITOLAK');
  assert.equal(E.tafsirBalasan({ status: '??' }).status, 'TIDAK_PASTI');
  assert.equal(E.samarkanKartu('5264-2212-3456-7890'), '************7890');
  assert.equal(E.samarkanKartu('5264********7890'), '5264********7890');
});

// =============================================================================
// SNAP BI
// =============================================================================
test('SNAP BI: VA dibuat → notifikasi bank terverifikasi → status diambil ulang → pembayaran GATEWAY + jurnal seimbang; replay 409; tanda tangan salah 401; QRIS', opts, async () => {
  await persiapan();
  const { bankSnap } = await import('../scripts/mock-integrasi/f1-tiruan.js');
  bank = await bankSnap({ simrsUrl: root });
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const { resetCacheToken } = await import('../src/modules/payment-gateway/providers/snap-bi.js');
  const k = bank.konfigurasi(root);
  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('PG_SNAP_BI', 1, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = 1, mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [JSON.stringify(k.konfigurasi), encryptSecret(k.rahasia)],
  );
  invalidateIntegrasi('PG_SNAP_BI');
  resetCacheToken();

  const opsi = await call('kasir', 'GET', '/payment-gateway/opsi');
  assert.ok(opsi.json.data.some((o) => o.provider === 'SNAP_BI' && o.metode.includes('VA') && o.metode.includes('QRIS')));

  const tid = await tagihanFinal(250_000);
  const buat = await call('kasir', 'POST', `/payment-gateway/tagihan/${tid}`, { provider: 'SNAP_BI', metode: 'VA' }, { 'Idempotency-Key': crypto.randomUUID() });
  assert.equal(buat.status, 200, JSON.stringify(buat.json));
  const trx = buat.json.data;
  assert.equal(trx.status, 'MENUNGGU');
  assert.match(trx.va_nomor, /^88899\d{12}$/);
  assert.equal(trx.va_bank, 'Bank Tiruan');
  assert.ok(bank.st.log.some((l) => l.path === '/v1.0/access-token/b2b'), 'token B2B diminta dengan tanda tangan RSA');
  const create = bank.st.log.find((l) => l.path === '/v1.0/transfer-va/create-va');
  assert.equal(JSON.parse(create.body).totalAmount.value, '250000.00', 'nominal dari server (sisa tagihan)');

  // Notifikasi bertanda tangan SALAH → 401, tidak ada pembayaran.
  const salah = await bank.bayarVa(trx.order_id, { salahTanda: true });
  assert.equal(salah.status, 401, JSON.stringify(salah.json));
  assert.equal(salah.json.responseCode, '4012500');
  assert.equal((await queryOne('SELECT status FROM pembayaran_online WHERE id = ?', [trx.id])).status, 'MENUNGGU');

  // Notifikasi sah.
  const ext = K.externalId();
  const ok1 = await bank.bayarVa(trx.order_id, { extId: ext });
  assert.equal(ok1.status, 200, JSON.stringify(ok1.json));
  assert.equal(ok1.json.responseCode, '2002500');
  assert.equal(ok1.json.virtualAccountData.paymentFlagStatus, '00');
  const po = await tunggu(async () => {
    const r = await queryOne('SELECT * FROM pembayaran_online WHERE id = ?', [trx.id]);
    return r.status === 'DIBAYAR' ? r : null;
  }, 'transaksi VA tidak tercatat DIBAYAR');
  const b = await queryOne('SELECT * FROM pembayaran WHERE id = ?', [po.pembayaran_id]);
  assert.deepEqual([b.metode, Number(b.jumlah)], ['GATEWAY', 250_000]);
  assert.ok(bank.st.log.some((l) => l.path === '/v1.0/transfer-va/status'), 'status diambil ulang dari bank (defense in depth)');
  await assertJurnalSeimbang('PEMBAYARAN', 'pembayaran', b.id);
  assert.equal((await queryOne('SELECT status FROM tagihan WHERE id = ?', [tid])).status, 'LUNAS');

  // Replay X-EXTERNAL-ID yang sama di hari yang sama → 409; tidak tercatat dobel.
  const replay = await bank.bayarVa(trx.order_id, { extId: ext });
  assert.equal(replay.status, 409);
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS n FROM pembayaran WHERE tagihan_id = ? AND dibatalkan_at IS NULL', [tid])).n), 1);
  // Notifikasi ulang (id baru) → diakui, tetap satu pembayaran (idempoten).
  const ulang = await bank.bayarVa(trx.order_id);
  assert.equal(ulang.status, 200);
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS n FROM pembayaran WHERE tagihan_id = ? AND dibatalkan_at IS NULL', [tid])).n), 1);

  // Token tidak sah → 401; tanpa token → 401.
  const tanpaToken = await fetch(`${base}/payment-gateway/webhook/snap/v1.0/transfer-va/payment`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(tanpaToken.status, 401);
  const tokenPalsu = await fetch(`${base}/payment-gateway/webhook/snap/v1.0/access-token/b2b`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CLIENT-KEY': bank.st.bankClientId, 'X-TIMESTAMP': K.waktuSnap(), 'X-SIGNATURE': 'AAAA' }, body: JSON.stringify({ grantType: 'client_credentials' }),
  });
  assert.equal(tokenPalsu.status, 401);
  assert.equal((await tokenPalsu.json()).responseCode, '4017300');

  // QRIS MPM.
  const tid2 = await tagihanFinal(175_000);
  const q = await call('kasir', 'POST', `/payment-gateway/tagihan/${tid2}`, { provider: 'SNAP_BI', metode: 'QRIS' }, { 'Idempotency-Key': crypto.randomUUID() });
  assert.equal(q.status, 200, JSON.stringify(q.json));
  assert.ok(q.json.data.qr_string.startsWith('000201'));
  const nq = await bank.bayarQr(q.json.data.order_id);
  assert.equal(nq.status, 200, JSON.stringify(nq.json));
  assert.equal(nq.json.responseCode, '2005200');
  const po2 = await tunggu(async () => {
    const r = await queryOne('SELECT * FROM pembayaran_online WHERE id = ?', [q.json.data.id]);
    return r.status === 'DIBAYAR' ? r : null;
  }, 'QRIS tidak tercatat');
  await assertJurnalSeimbang('PEMBAYARAN', 'pembayaran', po2.pembayaran_id);

  // VA dibatalkan kasir → delete-va di bank.
  const tid3 = await tagihanFinal(90_000);
  const v3 = await call('kasir', 'POST', `/payment-gateway/tagihan/${tid3}`, { provider: 'SNAP_BI', metode: 'VA' }, { 'Idempotency-Key': crypto.randomUUID() });
  const bt = await call('kasir', 'POST', `/payment-gateway/transaksi/${v3.json.data.id}/batal`);
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  assert.equal(bt.json.data.status, 'DIBATALKAN');
  assert.ok(bank.st.log.some((l) => l.path === '/v1.0/transfer-va/delete-va' && l.method === 'DELETE'));
});

// =============================================================================
// EDC / ECR
// =============================================================================
test('EDC: approval otomatis → pembayaran + jurnal seimbang; ditolak; batas waktu → TIDAK_PASTI → konfirmasi manual; TCP; host publik ditolak', { ...opts, timeout: 60_000 }, async () => {
  await persiapan();
  const { terminalEdc } = await import('../scripts/mock-integrasi/f1-tiruan.js');
  edc = await terminalEdc({ token: 'TOKEN-ECR' });
  const publik = await call('sa', 'POST', '/payment-gateway/edc/terminal', { kode: `PUB${T}`, nama: 'Publik', host: '8.8.8.8', port: 80 });
  assert.equal(publik.status, 422, 'terminal harus di jaringan lokal');
  if (cookies.kasir !== cookies.sa) assert.equal((await call('kasir', 'POST', '/payment-gateway/edc/terminal', { kode: `K${T}`, nama: 'x', host: '127.0.0.1', port: 1 })).status, 403);
  const th = await call('sa', 'POST', '/payment-gateway/edc/terminal', { kode: `EH${T}`, nama: 'EDC Uji HTTP', bank: 'Bank Tiruan', protokol: 'HTTP_JSON', host: '127.0.0.1', port: edc.portHttp, path: '/ecr', batas_waktu_detik: 10, token: 'TOKEN-ECR' });
  assert.equal(th.status, 201, JSON.stringify(th.json));
  assert.equal(th.json.data.ada_token, true);
  assert.equal(th.json.data.token_enc, undefined, 'token tidak dikirim ke browser');
  const tt = await call('sa', 'POST', '/payment-gateway/edc/terminal', { kode: `ET${T}`, nama: 'EDC Uji TCP', protokol: 'TCP_JSON', host: '127.0.0.1', port: edc.portTcp, batas_waktu_detik: 10 });
  assert.equal(tt.status, 201);
  ids.terminal = [th.json.data.id, tt.json.data.id];
  assert.equal((await call('sa', 'POST', `/payment-gateway/edc/terminal/${th.json.data.id}/uji`)).json.data.ok, true);

  // Disetujui (HTTP).
  const tid = await tagihanFinal(300_000);
  assert.equal((await call('kasir', 'POST', '/payment-gateway/edc/transaksi', { terminal_id: th.json.data.id, tagihan_id: tid, metode: 'DEBIT', jumlah: 400_000 })).status, 422, 'melebihi sisa');
  const s1 = await call('kasir', 'POST', '/payment-gateway/edc/transaksi', { terminal_id: th.json.data.id, tagihan_id: tid, metode: 'DEBIT', jumlah: 200_000 }, { 'Idempotency-Key': crypto.randomUUID() });
  assert.equal(s1.status, 200, JSON.stringify(s1.json));
  assert.deepEqual([s1.json.data.status, s1.json.data.approval_code, s1.json.data.kartu, s1.json.data.sumber_approval], ['DISETUJUI', '654321', '************7890', 'TERMINAL']);
  const b1 = await queryOne('SELECT * FROM pembayaran WHERE id = ?', [s1.json.data.pembayaran_id]);
  assert.deepEqual([b1.metode, Number(b1.jumlah)], ['DEBIT', 200_000]);
  assert.match(b1.referensi, /^EDC:654321/);
  await assertJurnalSeimbang('PEMBAYARAN', 'pembayaran', b1.id);
  assert.equal(edc.st.diterima.at(-1).amount, 200_000);
  assert.equal(edc.st.diterima.at(-1).payment_type, 'DEBIT');

  // Ditolak (TCP).
  edc.st.perilaku = 'DECLINED';
  const s2 = await call('kasir', 'POST', '/payment-gateway/edc/transaksi', { terminal_id: tt.json.data.id, tagihan_id: tid, metode: 'KREDIT', jumlah: 100_000 });
  assert.equal(s2.status, 200);
  assert.equal(s2.json.data.status, 'DITOLAK');
  assert.equal(s2.json.data.pembayaran_id, null);

  // Terminal diam → batas waktu → TIDAK_PASTI → transaksi baru diblokir → konfirmasi manual.
  edc.st.perilaku = 'DIAM';
  const s3 = await call('kasir', 'POST', '/payment-gateway/edc/transaksi', { terminal_id: tt.json.data.id, tagihan_id: tid, metode: 'QRIS', jumlah: 100_000 });
  assert.equal(s3.json.data.status, 'TIDAK_PASTI');
  edc.st.perilaku = 'APPROVED';
  assert.equal((await call('kasir', 'POST', '/payment-gateway/edc/transaksi', { terminal_id: th.json.data.id, tagihan_id: tid, metode: 'DEBIT', jumlah: 100_000 })).status, 409);
  assert.equal((await call('kasir', 'POST', `/payment-gateway/edc/transaksi/${s3.json.data.id}/konfirmasi`, { approval_code: '!' })).status, 422);
  const k3 = await call('kasir', 'POST', `/payment-gateway/edc/transaksi/${s3.json.data.id}/konfirmasi`, { approval_code: 'A1B2C3', rrn: '777' });
  assert.equal(k3.status, 200, JSON.stringify(k3.json));
  assert.deepEqual([k3.json.data.status, k3.json.data.sumber_approval], ['DISETUJUI', 'MANUAL']);
  await assertJurnalSeimbang('PEMBAYARAN', 'pembayaran', k3.json.data.pembayaran_id);
  assert.equal((await queryOne('SELECT status FROM tagihan WHERE id = ?', [tid])).status, 'LUNAS');
  assert.equal((await call('kasir', 'POST', `/payment-gateway/edc/transaksi/${s3.json.data.id}/konfirmasi`, { approval_code: 'A1B2C3' })).status, 409);
  const daftar = await call('kasir', 'GET', `/payment-gateway/edc/transaksi?tagihan_id=${tid}`);
  assert.equal(daftar.json.data.length, 3);
});
