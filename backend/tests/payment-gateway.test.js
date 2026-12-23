/**
 * Uji unit PEMBAYARAN ONLINE (tanpa database, tanpa jaringan — fetch ditiru):
 *  - verifikasi tanda tangan / token webhook Midtrans, Xendit, Stripe
 *  - adapter: URL & header yang dikirim, parsing QR / status, penolakan host asing
 *  - putuskan(): idempotensi (webhook ganda), nominal tidak cocok, tagihan sudah lunas
 *  - pembersih data (tanda tangan tidak tersimpan) & perbandingan constant-time
 *
 *   node --test tests/payment-gateway.test.js
 *
 * Semua kunci di bawah adalah nilai PALSU khusus pengujian.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { midtrans, hitungSignature, petaStatus as petaMidtrans } from '../src/modules/payment-gateway/providers/midtrans.js';
import { xendit } from '../src/modules/payment-gateway/providers/xendit.js';
import { stripe, verifikasiSignature, STRIPE_VERSION } from '../src/modules/payment-gateway/providers/stripe.js';
import { bersihkan, samaAman } from '../src/modules/payment-gateway/providers/http.js';
import { putuskan, buatOrderId, POLA_ORDER, masaBerlaku } from '../src/modules/payment-gateway/pg.core.js';

const MT_KEY = 'SB-Mid-server-UJI-palsu-123';
const cfgMt = { mode: 'DEV', konfigurasi: { metode_qris: true, metode_link: true }, rahasia: { server_key: MT_KEY } };
const cfgXd = { mode: 'DEV', konfigurasi: { metode_qris: true }, rahasia: { secret_key: 'xnd_development_UJIpalsu', webhook_token: 'token-webhook-uji-palsu-abcdef' } };
const WHSEC = 'whsec_uji_palsu_0123456789';
const cfgSt = { mode: 'DEV', konfigurasi: { metode_link: true, url_publik: 'https://simrs.contoh.id' }, rahasia: { secret_key: 'sk_test_UJIpalsu', webhook_secret: WHSEC } };

/** Ganti globalThis.fetch sementara; kembalikan daftar panggilan. */
function tiruFetch(handler) {
  const calls = [];
  const asli = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const { status = 200, json, headers = {}, body } = await handler(String(url), init);
    return new Response(body ?? JSON.stringify(json ?? {}), { status, headers: { 'content-type': 'application/json', ...headers } });
  };
  return { calls, pulihkan: () => (globalThis.fetch = asli) };
}

// =============================================================================
// MIDTRANS
// =============================================================================
const notifMidtrans = (over = {}) => {
  const b = { order_id: 'SIMRS-1-ABCD-0123456789AB', status_code: '200', gross_amount: '150000.00', transaction_status: 'settlement', transaction_id: 'trx-1', ...over };
  b.signature_key = over.signature_key ?? hitungSignature(b.order_id, b.status_code, b.gross_amount, MT_KEY);
  return b;
};

test('Midtrans: signature SHA512(order_id+status_code+gross_amount+ServerKey) sah diterima', () => {
  const b = notifMidtrans();
  const expected = crypto.createHash('sha512').update(`${b.order_id}${b.status_code}${b.gross_amount}${MT_KEY}`).digest('hex');
  assert.equal(b.signature_key, expected);
  const v = midtrans.verifyWebhook(cfgMt, { rawBody: Buffer.from(JSON.stringify(b)), headers: {} });
  assert.equal(v.orderId, b.order_id);
  assert.equal(v.refProvider, 'trx-1');
});

test('Midtrans: nominal diubah / signature salah / key lain → 401', () => {
  const b = notifMidtrans();
  const diubah = { ...b, gross_amount: '1.00' };
  assert.throws(() => midtrans.verifyWebhook(cfgMt, { rawBody: Buffer.from(JSON.stringify(diubah)), headers: {} }), (e) => e.status === 401);
  const kunciLain = notifMidtrans({ signature_key: hitungSignature(b.order_id, '200', '150000.00', 'SB-Mid-server-LAIN') });
  assert.throws(() => midtrans.verifyWebhook(cfgMt, { rawBody: Buffer.from(JSON.stringify(kunciLain)), headers: {} }), (e) => e.status === 401);
  const tanpa = { ...b };
  delete tanpa.signature_key;
  assert.throws(() => midtrans.verifyWebhook(cfgMt, { rawBody: Buffer.from(JSON.stringify(tanpa)), headers: {} }), (e) => e.status === 401);
  assert.throws(() => midtrans.verifyWebhook(cfgMt, { rawBody: Buffer.from('bukan json'), headers: {} }), (e) => e.status === 401);
});

test('Midtrans: peta status (settlement/capture/pending/expire/deny/refund)', () => {
  assert.equal(petaMidtrans('settlement'), 'DIBAYAR');
  assert.equal(petaMidtrans('capture', 'accept'), 'DIBAYAR');
  assert.equal(petaMidtrans('capture', 'challenge'), 'MENUNGGU');
  assert.equal(petaMidtrans('settlement', 'deny'), 'GAGAL');
  assert.equal(petaMidtrans('pending'), 'MENUNGGU');
  assert.equal(petaMidtrans('expire'), 'KEDALUWARSA');
  assert.equal(petaMidtrans('cancel'), 'DIBATALKAN');
  assert.equal(petaMidtrans('deny'), 'GAGAL');
  assert.equal(petaMidtrans('refund'), 'REFUND');
});

test('Midtrans: charge QRIS ke sandbox dengan Basic auth & custom_expiry; host QR asing ditolak', async () => {
  const f = tiruFetch(() => ({
    status: 201,
    json: {
      status_code: '201', transaction_id: 'trx-9', transaction_status: 'pending',
      actions: [{ name: 'generate-qr-code', method: 'GET', url: 'https://api.sandbox.midtrans.com/v2/qris/trx-9/qr-code' }],
    },
  }));
  try {
    const r = await midtrans.createPayment(cfgMt, { orderId: 'SIMRS-1-AB-0123456789AB', jumlah: 150000, metode: 'QRIS', menit: 15, kedaluwarsa: new Date(), noTagihan: 'INV-1', deskripsi: 'Tagihan INV-1' });
    assert.equal(f.calls[0].url, 'https://api.sandbox.midtrans.com/v2/charge');
    assert.equal(f.calls[0].init.headers.Authorization, `Basic ${Buffer.from(`${MT_KEY}:`).toString('base64')}`);
    const body = JSON.parse(f.calls[0].init.body);
    assert.equal(body.payment_type, 'qris');
    assert.equal(body.transaction_details.gross_amount, 150000);
    assert.equal(body.custom_expiry.unit, 'minute');
    assert.match(body.custom_expiry.order_time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \+0700$/);
    assert.equal(r.refProvider, 'trx-9');
    assert.equal(r.qrUrl, 'https://api.sandbox.midtrans.com/v2/qris/trx-9/qr-code');
  } finally {
    f.pulihkan();
  }
  const g = tiruFetch(() => ({ status: 201, json: { status_code: '201', transaction_id: 'x', actions: [{ name: 'generate-qr-code', url: 'https://jahat.example.com/qr.png' }] } }));
  try {
    await assert.rejects(midtrans.createPayment(cfgMt, { orderId: 'SIMRS-1-AB-0123456789AB', jumlah: 1000, metode: 'QRIS', menit: 15, kedaluwarsa: new Date(), noTagihan: 'INV', deskripsi: 'x' }), /tidak berisi QR/);
  } finally {
    g.pulihkan();
  }
});

test('Midtrans: produksi memakai api.midtrans.com; getStatus membaca nominal & status', async () => {
  const f = tiruFetch(() => ({ json: { status_code: '200', order_id: 'SIMRS-1-AB-0123456789AB', transaction_status: 'settlement', gross_amount: '150000.00', currency: 'IDR', payment_type: 'qris', transaction_id: 't', signature_key: 'x' } }));
  try {
    const h = await midtrans.getStatus({ ...cfgMt, mode: 'PROD', rahasia: { server_key: 'Mid-server-palsu' } }, { order_id: 'SIMRS-1-AB-0123456789AB' });
    assert.equal(f.calls[0].url, 'https://api.midtrans.com/v2/SIMRS-1-AB-0123456789AB/status');
    assert.deepEqual([h.status, h.jumlah, h.mataUang, h.saluran], ['DIBAYAR', 150000, 'IDR', 'qris']);
  } finally {
    f.pulihkan();
  }
});

// =============================================================================
// XENDIT
// =============================================================================
const bodyXendit = Buffer.from(JSON.stringify({ event: 'payment.capture', data: { reference_id: 'SIMRS-2-AB-0123456789AB', payment_request_id: 'pr-1', status: 'SUCCEEDED', request_amount: 50000 } }));

test('Xendit: x-callback-token cocok diterima, salah/kosong ditolak', () => {
  const v = xendit.verifyWebhook(cfgXd, { rawBody: bodyXendit, headers: { 'x-callback-token': cfgXd.rahasia.webhook_token } });
  assert.equal(v.orderId, 'SIMRS-2-AB-0123456789AB');
  assert.equal(v.refProvider, 'pr-1');
  assert.throws(() => xendit.verifyWebhook(cfgXd, { rawBody: bodyXendit, headers: { 'x-callback-token': 'token-webhook-uji-palsu-abcdeX' } }), (e) => e.status === 401);
  assert.throws(() => xendit.verifyWebhook(cfgXd, { rawBody: bodyXendit, headers: {} }), (e) => e.status === 401);
  assert.throws(() => xendit.verifyWebhook({ ...cfgXd, rahasia: { secret_key: 'xnd_development_x' } }, { rawBody: bodyXendit, headers: { 'x-callback-token': '' } }), (e) => e.status === 503);
});

test('Xendit: payment_session.completed memakai payment_session_id sebagai ref', () => {
  const raw = Buffer.from(JSON.stringify({ event: 'payment_session.completed', data: { reference_id: 'SIMRS-2-AB-0123456789AB', payment_session_id: 'ps-1', status: 'COMPLETED', amount: 50000 } }));
  const v = xendit.verifyWebhook(cfgXd, { rawBody: raw, headers: { 'x-callback-token': cfgXd.rahasia.webhook_token } });
  assert.equal(v.refProvider, 'ps-1');
});

test('Xendit: QRIS via /v3/payment_requests (api-version 2024-11-11) membaca QR_STRING', async () => {
  const f = tiruFetch(() => ({
    status: 201,
    json: { payment_request_id: 'pr-9', status: 'REQUIRES_ACTION', actions: [{ type: 'PRESENT_TO_CUSTOMER', descriptor: 'QR_STRING', value: '00020101021226...6304ABCD' }] },
  }));
  try {
    const r = await xendit.createPayment(cfgXd, { orderId: 'SIMRS-2-AB-0123456789AB', jumlah: 50000, metode: 'QRIS', menit: 15, kedaluwarsa: new Date(Date.now() + 900_000), noTagihan: 'INV-2', deskripsi: 'Tagihan INV-2' });
    assert.equal(f.calls[0].url, 'https://api.xendit.co/v3/payment_requests');
    assert.equal(f.calls[0].init.headers['api-version'], '2024-11-11');
    // Idempotensi: kirim ulang setelah timeout tidak membuat QR ganda.
    assert.equal(f.calls[0].init.headers['idempotency-key'], 'SIMRS-2-AB-0123456789AB-pr');
    assert.equal(f.calls[0].init.redirect, 'error');
    const body = JSON.parse(f.calls[0].init.body);
    assert.deepEqual([body.type, body.channel_code, body.currency, body.country, body.request_amount], ['PAY', 'QRIS', 'IDR', 'ID', 50000]);
    assert.ok(body.channel_properties.expires_at);
    assert.equal(r.qrString, '00020101021226...6304ABCD');
    assert.equal(r.refProvider, 'pr-9');
  } finally {
    f.pulihkan();
  }
});

test('Xendit: kunci LIVE di mode DEV (dan sebaliknya) ditolak sebelum memanggil API', async () => {
  const f = tiruFetch(() => ({ json: {} }));
  try {
    await assert.rejects(xendit.createPayment({ ...cfgXd, rahasia: { ...cfgXd.rahasia, secret_key: 'xnd_production_x' } }, { orderId: 'o', jumlah: 1, metode: 'QRIS', kedaluwarsa: new Date(), noTagihan: 'n', deskripsi: 'd' }), (e) => e.code === 'KUNCI_SALAH_MODE');
    await assert.rejects(xendit.createPayment({ ...cfgXd, mode: 'PROD' }, { orderId: 'o', jumlah: 1, metode: 'QRIS', kedaluwarsa: new Date(), noTagihan: 'n', deskripsi: 'd' }), (e) => e.code === 'KUNCI_SALAH_MODE');
    assert.equal(f.calls.length, 0);
  } finally {
    f.pulihkan();
  }
});

test('Xendit: getStatus menjumlah capture & menolak reference_id berbeda', async () => {
  const f = tiruFetch(() => ({ json: { payment_request_id: 'pr-1', reference_id: 'SIMRS-2-AB-0123456789AB', status: 'SUCCEEDED', currency: 'IDR', request_amount: 50000, captures: [{ capture_amount: 50000 }], channel_code: 'QRIS' } }));
  try {
    const h = await xendit.getStatus(cfgXd, { order_id: 'SIMRS-2-AB-0123456789AB', ref_provider: 'pr-1' });
    assert.deepEqual([h.status, h.jumlah, h.saluran], ['DIBAYAR', 50000, 'QRIS']);
    await assert.rejects(xendit.getStatus(cfgXd, { order_id: 'SIMRS-LAIN', ref_provider: 'pr-1' }), /tidak cocok/);
  } finally {
    f.pulihkan();
  }
});

// =============================================================================
// STRIPE
// =============================================================================
const tandaStripe = (raw, t, secret = WHSEC) => crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');

test('Stripe: Stripe-Signature v1 atas body MENTAH + toleransi 5 menit', () => {
  const raw = Buffer.from('{"id":"evt_1","type":"checkout.session.completed","data":{"object":{"id":"cs_1","client_reference_id":"SIMRS-3-AB-0123456789AB"}}}');
  const now = 1_800_000_000;
  const sig = tandaStripe(raw, now);
  assert.equal(verifikasiSignature(raw, `t=${now},v1=${sig}`, WHSEC, now), true);
  // Beberapa v1 (rotasi secret) — salah satu cocok sudah cukup.
  assert.equal(verifikasiSignature(raw, `t=${now},v1=${'0'.repeat(64)},v1=${sig}`, WHSEC, now), true);
  // Body diubah satu karakter (mis. spasi) → gagal (itulah sebabnya wajib body mentah, bukan JSON.stringify ulang).
  assert.equal(verifikasiSignature(Buffer.from(`${raw.toString()} `), `t=${now},v1=${sig}`, WHSEC, now), false);
  assert.equal(verifikasiSignature(raw, `t=${now},v1=${tandaStripe(raw, now, 'whsec_lain')}`, WHSEC, now), false);
  // Replay: timestamp lebih dari 5 menit.
  assert.equal(verifikasiSignature(raw, `t=${now - 301},v1=${tandaStripe(raw, now - 301)}`, WHSEC, now), false);
  // Skema v0 (uji) diabaikan — anti downgrade.
  assert.equal(verifikasiSignature(raw, `t=${now},v0=${sig}`, WHSEC, now), false);
  assert.equal(verifikasiSignature(raw, '', WHSEC, now), false);
});

test('Stripe: verifyWebhook memakai header & membaca client_reference_id', () => {
  const raw = Buffer.from(JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: 'cs_1', client_reference_id: 'SIMRS-3-AB-0123456789AB' } } }));
  const t = Math.floor(Date.now() / 1000);
  const v = stripe.verifyWebhook(cfgSt, { rawBody: raw, headers: { 'stripe-signature': `t=${t},v1=${tandaStripe(raw, t)}` } });
  assert.deepEqual([v.orderId, v.refProvider], ['SIMRS-3-AB-0123456789AB', 'cs_1']);
  assert.throws(() => stripe.verifyWebhook(cfgSt, { rawBody: raw, headers: { 'stripe-signature': `t=${t},v1=${'a'.repeat(64)}` } }), (e) => e.status === 401);
});

test('Stripe: Checkout Session IDR (×100), Stripe-Version dipatok, status paid → DIBAYAR', async () => {
  const f = tiruFetch((url) =>
    url.endsWith('/v1/checkout/sessions')
      ? { json: { id: 'cs_9', url: 'https://checkout.stripe.com/c/pay/cs_9', status: 'open' } }
      : { json: { id: 'cs_9', client_reference_id: 'SIMRS-3-AB-0123456789AB', status: 'complete', payment_status: 'paid', amount_total: 7_500_000, currency: 'idr', payment_intent: 'pi_1' } },
  );
  try {
    const r = await stripe.createPayment(cfgSt, { orderId: 'SIMRS-3-AB-0123456789AB', jumlah: 75000, metode: 'LINK', kedaluwarsa: new Date(), noTagihan: 'INV-3', deskripsi: 'Tagihan INV-3', returnUrl: 'https://simrs.contoh.id/portal/pembayaran-selesai' });
    assert.equal(r.redirectUrl, 'https://checkout.stripe.com/c/pay/cs_9');
    assert.equal(f.calls[0].init.headers['Stripe-Version'], STRIPE_VERSION);
    const form = new URLSearchParams(f.calls[0].init.body);
    assert.equal(form.get('line_items[0][price_data][currency]'), 'idr');
    assert.equal(form.get('line_items[0][price_data][unit_amount]'), '7500000');
    assert.equal(form.get('client_reference_id'), 'SIMRS-3-AB-0123456789AB');
    // expires_at dipaksa ≥ 30 menit (aturan Stripe).
    assert.ok(Number(form.get('expires_at')) - Date.now() / 1000 >= 30 * 60);
    const h = await stripe.getStatus(cfgSt, { order_id: 'SIMRS-3-AB-0123456789AB', ref_provider: 'cs_9' });
    assert.deepEqual([h.status, h.jumlah, h.mataUang, h.refProvider2], ['DIBAYAR', 75000, 'IDR', 'pi_1']);
  } finally {
    f.pulihkan();
  }
});

test('Stripe: kunci live di mode DEV ditolak; QRIS langsung tidak didukung', async () => {
  await assert.rejects(stripe.createPayment({ ...cfgSt, rahasia: { secret_key: 'sk_live_x' } }, { metode: 'LINK', returnUrl: 'https://x', kedaluwarsa: new Date(), jumlah: 1, orderId: 'o', deskripsi: 'd' }), (e) => e.code === 'KUNCI_SALAH_MODE');
  await assert.rejects(stripe.createPayment(cfgSt, { metode: 'QRIS', kedaluwarsa: new Date(), jumlah: 1, orderId: 'o', deskripsi: 'd' }), (e) => e.status === 400);
});

// =============================================================================
// KEPUTUSAN PELUNASAN (idempotensi & nominal)
// =============================================================================
const trxMenunggu = { status: 'MENUNGGU', jumlah: '150000.00', pembayaran_id: null };
const tagihanFinal = { status: 'FINAL', sisa: 150000 };
const lunas = { status: 'DIBAYAR', jumlah: 150000, mataUang: 'IDR' };

test('putuskan: pembayaran sah → CATAT', () => {
  assert.deepEqual(putuskan(trxMenunggu, lunas, tagihanFinal), { aksi: 'CATAT' });
});

test('putuskan: webhook ganda setelah tercatat → ABAIKAN (tidak dicatat dua kali)', () => {
  const sudah = { ...trxMenunggu, status: 'DIBAYAR', pembayaran_id: 77 };
  assert.equal(putuskan(sudah, lunas, { status: 'LUNAS', sisa: 0 }).aksi, 'ABAIKAN');
  assert.equal(putuskan(sudah, lunas, tagihanFinal).aksi, 'ABAIKAN');
  // Simulasi 5 webhook berurutan: hanya yang pertama mencatat.
  let trx = { ...trxMenunggu };
  let catat = 0;
  for (let i = 0; i < 5; i++) {
    if (putuskan(trx, lunas, tagihanFinal).aksi === 'CATAT') {
      catat += 1;
      trx = { ...trx, status: 'DIBAYAR', pembayaran_id: 1 };
    }
  }
  assert.equal(catat, 1);
});

test('putuskan: nominal provider berbeda / mata uang lain → PERLU TINJAU, tidak dicatat', () => {
  assert.equal(putuskan(trxMenunggu, { ...lunas, jumlah: 149999 }, tagihanFinal).aksi, 'TINJAU');
  assert.equal(putuskan(trxMenunggu, { ...lunas, jumlah: 1500000 }, tagihanFinal).aksi, 'TINJAU');
  assert.equal(putuskan(trxMenunggu, { ...lunas, jumlah: null }, tagihanFinal).aksi, 'TINJAU');
  assert.equal(putuskan(trxMenunggu, { ...lunas, mataUang: 'USD' }, tagihanFinal).aksi, 'TINJAU');
});

test('putuskan: tagihan sudah dibayar cara lain / dibuka kembali → PERLU TINJAU (refund manual)', () => {
  assert.equal(putuskan(trxMenunggu, lunas, { status: 'LUNAS', sisa: 0 }).aksi, 'TINJAU');
  assert.equal(putuskan(trxMenunggu, lunas, { status: 'FINAL', sisa: 50000 }).aksi, 'TINJAU');
  assert.equal(putuskan(trxMenunggu, lunas, { status: 'TERBUKA', sisa: 150000 }).aksi, 'TINJAU');
  assert.equal(putuskan(trxMenunggu, lunas, null).aksi, 'TINJAU');
});

test('putuskan: dana masuk setelah transaksi dibatalkan/kedaluwarsa lokal tetap dicatat bila tagihan masih terbuka', () => {
  assert.equal(putuskan({ ...trxMenunggu, status: 'DIBATALKAN' }, lunas, tagihanFinal).aksi, 'CATAT');
  assert.equal(putuskan({ ...trxMenunggu, status: 'KEDALUWARSA' }, lunas, tagihanFinal).aksi, 'CATAT');
  assert.equal(putuskan({ ...trxMenunggu, status: 'PERLU_TINJAU' }, lunas, tagihanFinal).aksi, 'ABAIKAN');
});

test('putuskan: status non-bayar & refund', () => {
  assert.deepEqual(putuskan(trxMenunggu, { status: 'KEDALUWARSA' }, tagihanFinal), { aksi: 'UBAH_STATUS', status: 'KEDALUWARSA' });
  assert.equal(putuskan(trxMenunggu, { status: 'MENUNGGU' }, tagihanFinal).aksi, 'ABAIKAN');
  assert.equal(putuskan({ ...trxMenunggu, status: 'DIBATALKAN' }, { status: 'KEDALUWARSA' }, tagihanFinal).aksi, 'ABAIKAN');
  assert.equal(putuskan({ ...trxMenunggu, status: 'DIBAYAR', pembayaran_id: 1 }, { status: 'REFUND' }, tagihanFinal).aksi, 'TINJAU');
});

// =============================================================================
// UTILITAS
// =============================================================================
test('order id unik, cocok pola & tanpa data pasien; masa berlaku dibatasi', () => {
  const a = buatOrderId(42);
  const b = buatOrderId(42);
  assert.notEqual(a, b);
  assert.ok(POLA_ORDER.test(a) && a.length <= 50, a);
  assert.equal(POLA_ORDER.test('ORDER-LAIN-123'), false);
  assert.equal(masaBerlaku({ konfigurasi: {} }), 15);
  assert.equal(masaBerlaku({ konfigurasi: { masa_berlaku_menit: 1 } }), 5);
  assert.equal(masaBerlaku({ konfigurasi: { masa_berlaku_menit: 99999 } }), 1440);
});

test('bersihkan() membuang signature/token sebelum disimpan; samaAman constant-time', () => {
  const b = bersihkan({ order_id: 'x', signature_key: 'rahasia', nested: { token: 't', ok: 1 }, list: [{ secret_key: 's', a: 2 }] });
  assert.deepEqual(b, { order_id: 'x', nested: { ok: 1 }, list: [{ a: 2 }] });
  assert.equal(samaAman('abc', 'abc'), true);
  assert.equal(samaAman('abc', 'abd'), false);
  assert.equal(samaAman('abc', 'abcd'), false);
  assert.equal(samaAman('', ''), false);
  assert.equal(samaAman(undefined, 'x'), false);
});
