/**
 * Uji E2E PEMBAYARAN ONLINE terhadap DATABASE UJI (bukan database kerja!) dengan API
 * provider (Xendit) DITIRU di dalam proses — tidak ada panggilan jaringan keluar.
 *
 *   DB_PORT=3307 DB_NAME=simrs_pg_uji PG_E2E=1 node --test tests/payment-gateway-e2e.test.js
 *
 * Membuat tagihan uji, mengisi kredensial PALSU integrasi PG_XENDIT, lalu menguji:
 * buat QRIS (nominal dari server), pakai ulang transaksi aktif, webhook token salah ditolak,
 * webhook sah → pembayaran GATEWAY + kuitansi + tagihan LUNAS, webhook ganda/bersamaan
 * tidak mencatat dobel, nominal tidak cocok → PERLU_TINJAU.
 * Dilewati otomatis bila PG_E2E tidak diisi.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

const skip = !process.env.PG_E2E;
const opts = { skip: skip ? 'Set PG_E2E=1 + DB uji (DB_PORT/DB_NAME) untuk menjalankan' : false };

let server;
let base;
let cookie;
let pool;
let query;
let queryOne;
const TOKEN = 'token-webhook-e2e-palsu-0123456789';
// Status Payment Request tiruan per id.
const prov = new Map();
let seq = 0;
const RUN = Date.now().toString(36);

async function siapkan() {
  if (server) return;
  ({ pool, query, queryOne } = await import('../src/db/pool.js'));
  const { createApp } = await import('../src/app.js');
  const { encryptSecret } = await import('../src/core/vault.js');
  const { invalidateIntegrasi } = await import('../src/core/integrasi.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');

  await query(
    `INSERT INTO integrasi (kode, aktif, mode, konfigurasi, rahasia) VALUES ('PG_XENDIT', 1, 'DEV', ?, ?)
     ON DUPLICATE KEY UPDATE aktif = 1, mode = 'DEV', konfigurasi = VALUES(konfigurasi), rahasia = VALUES(rahasia)`,
    [JSON.stringify({ metode_qris: true, masa_berlaku_menit: 15 }), encryptSecret({ secret_key: 'xnd_development_e2e_palsu', webhook_token: TOKEN })],
  );
  invalidateIntegrasi();

  // Tiru API Xendit; panggilan lain (localhost) diteruskan ke fetch asli.
  const asli = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://api.xendit.co')) return asli(url, init);
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (init.method === 'POST' && u.endsWith('/v3/payment_requests')) {
      const b = JSON.parse(init.body);
      const id = `pr-e2e-${RUN}-${++seq}`;
      prov.set(id, { payment_request_id: id, reference_id: b.reference_id, status: 'REQUIRES_ACTION', currency: 'IDR', request_amount: b.request_amount, channel_code: 'QRIS' });
      return json(201, { ...prov.get(id), actions: [{ type: 'PRESENT_TO_CUSTOMER', descriptor: 'QR_STRING', value: `000201QRIS-UJI-${id}` }] });
    }
    const m = /\/v3\/payment_requests\/([^/]+)(\/cancel)?$/.exec(u);
    if (m && prov.has(m[1])) {
      if (m[2]) prov.get(m[1]).status = 'CANCELED';
      return json(200, prov.get(m[1]));
    }
    return json(404, { error_code: 'DATA_NOT_FOUND' });
  };

  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  const { env: e } = await import('../src/config/env.js');
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, e.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

after(async () => {
  server?.close();
  await pool?.end();
});

async function tagihanUji(total) {
  const pj = await queryOne("SELECT id FROM penjamin ORDER BY id LIMIT 1");
  const r = await query("INSERT INTO tagihan (no_tagihan, penjamin_id, status, total) VALUES (?, ?, 'FINAL', ?)", [`UJI-PG-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, pj.id, total]);
  await query("INSERT INTO tagihan_item (tagihan_id, sumber, deskripsi, qty, harga, waktu) VALUES (?, 'ADMINISTRASI', 'Uji pembayaran online', 1, ?, NOW())", [r.insertId, total]);
  return r.insertId;
}

const kasir = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, json: await r.json() }));

const webhook = (body, token = TOKEN) =>
  fetch(`${base}/payment-gateway/webhook/xendit`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-callback-token': token }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));

test('QRIS Xendit: buat → webhook → LUNAS sekali saja (idempoten)', opts, async () => {
  await siapkan();
  const tid = await tagihanUji(150000);

  // Nominal dari klien diabaikan — server memakai sisa tagihan.
  const c = await kasir('POST', `/payment-gateway/tagihan/${tid}`, { provider: 'XENDIT', metode: 'QRIS', jumlah: 1 });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  const trx = c.json.data;
  assert.equal(trx.jumlah, 150000);
  assert.match(trx.qr_string, /^000201QRIS-UJI-/);
  assert.equal(trx.status, 'MENUNGGU');

  // Buka ulang → transaksi yang sama, bukan transaksi baru di provider.
  const c2 = await kasir('POST', `/payment-gateway/tagihan/${tid}`, { provider: 'XENDIT', metode: 'QRIS' });
  assert.equal(c2.json.data.id, trx.id);
  assert.equal(seq, 1);

  const pr = trx.ref_provider;
  const evt = { event: 'payment.capture', data: { reference_id: trx.order_id, payment_request_id: pr, status: 'SUCCEEDED', request_amount: 150000 } };

  // Token salah → 401, tidak ada perubahan.
  assert.equal((await webhook(evt, 'token-salah')).status, 401);
  // Webhook "SUCCEEDED" palsu-tapi-bertoken sementara provider masih REQUIRES_ACTION → tidak dicatat
  // (status resmi diambil ulang dari API provider).
  assert.equal((await webhook(evt)).status, 200);
  assert.equal((await queryOne('SELECT status FROM pembayaran_online WHERE id = ?', [trx.id])).status, 'MENUNGGU');

  // Provider benar-benar lunas → 4 webhook bersamaan (retry/duplikat) → hanya 1 pembayaran.
  prov.get(pr).status = 'SUCCEEDED';
  prov.get(pr).captures = [{ capture_amount: 150000 }];
  const hasil = await Promise.all([webhook(evt), webhook(evt), webhook(evt), webhook(evt)]);
  for (const h of hasil) assert.ok([200, 409, 503].includes(h.status), JSON.stringify(h.json));
  await webhook(evt); // satu lagi setelah semuanya selesai

  const bayar = await query("SELECT * FROM pembayaran WHERE tagihan_id = ? AND dibatalkan_at IS NULL", [tid]);
  assert.equal(bayar.length, 1);
  assert.equal(bayar[0].metode, 'GATEWAY');
  assert.equal(Number(bayar[0].jumlah), 150000);
  assert.match(bayar[0].referensi, /^XENDIT:pr-e2e-/);
  const t = await queryOne('SELECT status, dibayar FROM tagihan WHERE id = ?', [tid]);
  assert.deepEqual([t.status, Number(t.dibayar)], ['LUNAS', 150000]);

  const s = await kasir('GET', `/payment-gateway/transaksi/${trx.id}`);
  assert.equal(s.json.data.status, 'DIBAYAR');
  assert.ok(s.json.data.no_kwitansi);
  assert.equal(s.json.data.qr_string, null);
  const row = await queryOne('SELECT webhook_terakhir FROM pembayaran_online WHERE id = ?', [trx.id]);
  assert.ok(row.webhook_terakhir?.event, 'webhook terakhir tersimpan');

  // Jurnal otomatis (event pembayaran.dibuat → modul akuntansi): Dr Kas Transit Payment Gateway.
  let baris = [];
  for (let i = 0; i < 30 && !baris.length; i++) {
    await new Promise((r) => setTimeout(r, 100));
    baris = await query(
      `SELECT a.kode, d.debit FROM jurnal j JOIN jurnal_detail d ON d.jurnal_id = j.id JOIN akun a ON a.id = d.akun_id
        WHERE j.sumber = 'PEMBAYARAN' AND j.ref_id = ? AND d.debit > 0`,
      [bayar[0].id],
    );
  }
  assert.deepEqual(baris.map((b) => [b.kode, Number(b.debit)]), [['1-1121', 150000]]);
});

test('Nominal provider tidak cocok → PERLU_TINJAU tanpa pembayaran', opts, async () => {
  await siapkan();
  const tid = await tagihanUji(80000);
  const trx = (await kasir('POST', `/payment-gateway/tagihan/${tid}`, { provider: 'XENDIT', metode: 'QRIS' })).json.data;
  Object.assign(prov.get(trx.ref_provider), { status: 'SUCCEEDED', request_amount: 1000, captures: [{ capture_amount: 1000 }] });
  const r = await webhook({ event: 'payment.capture', data: { reference_id: trx.order_id, payment_request_id: trx.ref_provider } });
  assert.equal(r.status, 200);
  const po = await queryOne('SELECT status, pembayaran_id, catatan FROM pembayaran_online WHERE id = ?', [trx.id]);
  assert.equal(po.status, 'PERLU_TINJAU');
  assert.equal(po.pembayaran_id, null);
  assert.match(po.catatan, /Nominal/);
  assert.equal((await query('SELECT id FROM pembayaran WHERE tagihan_id = ?', [tid])).length, 0);
});

test('Dimulai pasien (portal) → dicatat atas nama akun sistem yang tidak bisa login', opts, async () => {
  await siapkan();
  const svc = await import('../src/modules/payment-gateway/pg.service.js');
  const tid = await tagihanUji(42000);
  const trx = await svc.buatTransaksi({ tagihanId: tid, provider: 'XENDIT', metode: 'QRIS', sumber: 'PORTAL', pasienId: null });
  Object.assign(prov.get(trx.ref_provider), { status: 'SUCCEEDED' });
  assert.equal((await webhook({ event: 'payment.capture', data: { reference_id: trx.order_id, payment_request_id: trx.ref_provider } })).status, 200);
  const b = await queryOne('SELECT u.username, u.aktif, r.izin FROM pembayaran p JOIN pengguna u ON u.id = p.kasir_id JOIN peran r ON r.id = u.peran_id WHERE p.tagihan_id = ?', [tid]);
  assert.equal(b.username, 'sistem.pembayaran-online');
  assert.equal(b.aktif, 0);
  assert.deepEqual(b.izin, []);
});

test('Batal oleh kasir & webhook tanpa transaksi SIMRS diakui (200) tanpa efek', opts, async () => {
  await siapkan();
  const tid = await tagihanUji(25000);
  const trx = (await kasir('POST', `/payment-gateway/tagihan/${tid}`, { provider: 'XENDIT', metode: 'QRIS' })).json.data;
  const b = await kasir('POST', `/payment-gateway/transaksi/${trx.id}/batal`, {});
  assert.equal(b.json.data.status, 'DIBATALKAN');
  const lain = await webhook({ event: 'payment.capture', data: { reference_id: 'ORDER-APLIKASI-LAIN', payment_request_id: 'pr-lain' } });
  assert.equal(lain.status, 200);
  // Endpoint kasir tanpa login ditolak; webhook tidak butuh header CSRF tetapi endpoint kasir butuh.
  const anon = await fetch(`${base}/payment-gateway/tagihan/${tid}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'simrs' }, body: '{}' });
  assert.equal(anon.status, 401);
  const tanpaCsrf = await fetch(`${base}/payment-gateway/tagihan/${tid}`, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(tanpaCsrf.status, 403);
});
