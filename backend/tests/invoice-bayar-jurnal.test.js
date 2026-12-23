/**
 * Uji JURNAL OTOMATIS PEMBAYARAN INVOICE PENJAMIN (akuntansi/posting-invoice.js) dan
 * integrasi dengan Akuntansi → Piutang → Penerimaan (penerimaan tidak tercatat dua kali).
 *
 *   DB_PORT=3307 DB_NAME=fitur_baru node --test tests/invoice-bayar-jurnal.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIINV".
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
const { formatDate } = await import('../src/utils/date.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

let server;
let base;
let cookie;
const T = Date.now().toString().slice(-6);
const ids = {};
let siap = null;
let n = 0;
const HARI = formatDate();

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  for (let i = 0; i < 50 && !(await queryOne("SELECT id FROM rekening_kas WHERE kode = 'BANK-1'")); i++) await new Promise((r) => setTimeout(r, 100));
  // Penjamin perusahaan baru TANPA kontrak → tanggungan diatur manual oleh kasir.
  ids.penjamin = (await query("INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, 'PERUSAHAAN')", [`UJIINV${T}`, `PT UJI INVOICE ${T}`])).insertId;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'Poli Uji INV', 'POLI', 'V')", [`UJIINV${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'UJI INV DOKTER', 'DOKTER')", [`UJIINV${T}`])).insertId;
  ids.bank = (await queryOne("SELECT id, akun_id FROM rekening_kas WHERE kode = 'BANK-1'"));
}
const ready = () => (siap ??= setup());

const call = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));

const tunggu = async (fn, pesan) => {
  for (let i = 0; i < 80; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  const gagal = await query('SELECT sumber, ref_id, pesan FROM akuntansi_posting_gagal WHERE selesai = 0 ORDER BY id DESC LIMIT 3');
  throw new Error(`${pesan} — posting gagal terakhir: ${JSON.stringify(gagal)}`);
};

/** Tagihan FINAL ditanggung penuh oleh penjamin uji → piutang PENJAMIN terbentuk. */
async function tagihanDitanggung(nominal) {
  n += 1;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'P', '1985-05-05')", [`V${T}${n}`, `UJIINV PASIEN ${n}`])).insertId;
  const kid = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status) VALUES (?, ?, 'RJ', ?, ?, ?, 'SELESAI')",
    [`UJIINV-${T}-${n}`, pasienId, ids.unit, ids.dokter, ids.penjamin],
  )).insertId;
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'UJI INV layanan', qty: 1, harga: nominal }));
  const d = await call('PATCH', `/billing/tagihan/${tid}/penjamin`, { ditanggung: nominal });
  assert.equal(d.status, 200, JSON.stringify(d.json));
  const f = await call('POST', `/billing/tagihan/${tid}/final`);
  assert.equal(f.status, 200, JSON.stringify(f.json));
  const p = await tunggu(() => queryOne("SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = 'PENJAMIN'", [tid]), 'piutang penjamin tidak terbentuk');
  return { tid, piutang: p };
}

async function invoiceDikirim() {
  const g = await call('POST', '/kontrak/invoice', { penjamin_id: ids.penjamin, dari: HARI, sampai: HARI });
  assert.equal(g.status, 201, JSON.stringify(g.json));
  const k = await call('POST', `/kontrak/invoice/${g.json.data.id}/kirim`);
  assert.equal(k.status, 200, JSON.stringify(k.json));
  return g.json.data;
}

after(async () => {
  if (dbOk && ids.penjamin) {
    await query('UPDATE penjamin SET aktif = 0 WHERE id = ?', [ids.penjamin]).catch(() => {});
    await query('UPDATE unit SET aktif = 0 WHERE id = ?', [ids.unit]).catch(() => {});
    await query('UPDATE nakes SET aktif = 0 WHERE id = ?', [ids.dokter]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Alokasi FIFO (fungsi murni)', opts, async () => {
  const { alokasiFifo } = await import('../src/modules/akuntansi/posting-invoice.js');
  const r = alokasiFifo([{ id: 1, sisa: 100 }, { id: 2, sisa: 50 }, { id: 3, sisa: 0 }], 12000);
  assert.deepEqual(r.alokasi.map((a) => [a.piutang.id, a.sen]), [[1, 10000], [2, 2000]]);
  assert.equal(r.kurang, 0);
  assert.equal(alokasiFifo([{ id: 1, sisa: 10 }], 2000).kurang, 1000);
});

test('Bayar invoice wajib rekening → jurnal Dr Bank / Cr Piutang penjamin (seimbang); sisa via Piutang → Penerimaan tertaut otomatis', opts, async () => {
  await ready();
  const a = await tagihanDitanggung(100000);
  const inv = await invoiceDikirim();
  assert.equal(Number(inv.total), 100000);

  const tanpaRek = await call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: 40000, referensi: 'TRF-1' });
  assert.equal(tanpaRek.status, 422);
  assert.ok(tanpaRek.json.error.details.rekening_id);

  const b1 = await call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: 40000, referensi: `TRF-${T}`, rekening_id: ids.bank.id, tanggal: HARI });
  assert.equal(b1.status, 200, JSON.stringify(b1.json));
  const bayarId = b1.json.data.id;
  const ib = await tunggu(async () => {
    const r = await queryOne('SELECT * FROM invoice_penjamin_bayar WHERE id = ?', [bayarId]);
    return r?.jurnal_id ? r : null;
  }, 'jurnal pembayaran invoice tidak terbentuk');
  const det = await query('SELECT * FROM jurnal_detail WHERE jurnal_id = ? ORDER BY urutan', [ib.jurnal_id]);
  const D = det.reduce((s, d) => s + Number(d.debit), 0);
  const K = det.reduce((s, d) => s + Number(d.kredit), 0);
  assert.equal(D, K, 'jurnal seimbang');
  assert.equal(D, 40000);
  assert.ok(det.some((d) => d.akun_id === ids.bank.akun_id && Number(d.debit) === 40000), 'Dr rekening penerima');
  assert.ok(det.some((d) => d.akun_id === a.piutang.akun_id && Number(d.kredit) === 40000), 'Cr piutang penjamin');
  const p1 = await queryOne('SELECT * FROM piutang WHERE id = ?', [a.piutang.id]);
  assert.equal(Number(p1.terbayar), 40000);
  assert.equal(Number((await queryOne('SELECT COUNT(*) AS n FROM piutang_pembayaran WHERE invoice_bayar_id = ?', [bayarId])).n), 1);
  // Idempoten.
  const { postInvoiceBayar } = await import('../src/modules/akuntansi/posting-invoice.js');
  assert.equal(await postInvoiceBayar(bayarId), 'SKIP');

  // Sisa 60.000 diterima lewat Akuntansi → Piutang → Penerimaan → otomatis tercatat di invoice.
  const pn = await call('POST', '/akuntansi/piutang/penerimaan', { tanggal: HARI, rekening_id: ids.bank.id, referensi: `TRF2-${T}`, alokasi: [{ piutang_id: a.piutang.id, jumlah: 60000 }] });
  assert.equal(pn.status, 200, JSON.stringify(pn.json));
  assert.equal(pn.json.data.invoice.length, 1);
  const invAkhir = await queryOne('SELECT * FROM invoice_penjamin WHERE id = ?', [inv.id]);
  assert.equal(invAkhir.status, 'DIBAYAR');
  assert.equal(Number(invAkhir.dibayar), 100000);
  const baris = await query('SELECT * FROM invoice_penjamin_bayar WHERE invoice_id = ? ORDER BY id', [inv.id]);
  assert.deepEqual(baris.map((x) => x.sumber), ['INVOICE', 'PENERIMAAN_PIUTANG']);
  assert.equal(baris[1].jurnal_id, pn.json.data.jurnal.id, 'tertaut ke jurnal penerimaan (tanpa jurnal baru)');
  assert.equal((await queryOne('SELECT status FROM piutang WHERE id = ?', [a.piutang.id])).status, 'LUNAS');
  // Tidak bisa dicatat lagi di menu invoice.
  const lagi = await call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: 1000, rekening_id: ids.bank.id });
  assert.equal(lagi.status, 409);
});

test('Penerimaan lama (sebelum ditautkan) terdeteksi; ditautkan tanpa jurnal baru; pembayaran ganda ditolak', opts, async () => {
  await ready();
  const a = await tagihanDitanggung(75000);
  // Penerimaan dicatat di menu Piutang SEBELUM invoice dibuat (tidak ada invoice untuk ditautkan).
  const pn = await call('POST', '/akuntansi/piutang/penerimaan', { tanggal: HARI, rekening_id: ids.bank.id, referensi: `LAMA-${T}`, alokasi: [{ piutang_id: a.piutang.id, jumlah: 75000 }] });
  assert.equal(pn.status, 200, JSON.stringify(pn.json));
  assert.equal(pn.json.data.invoice.length, 0);
  const inv = await invoiceDikirim();

  const jurnalSebelum = Number((await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE sumber = 'INVOICE_BAYAR'")).n);
  const b = await call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: 75000, rekening_id: ids.bank.id });
  assert.equal(b.status, 409);
  assert.equal(b.json.error.code, 'PENERIMAAN_BELUM_TERTAUT');
  // Walau dikonfirmasi "bukan duplikat", sisa piutang sudah nol → tetap ditolak.
  const b2 = await call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: 75000, rekening_id: ids.bank.id, konfirmasi_bukan_duplikat: true });
  assert.equal(b2.status, 409);
  assert.equal(b2.json.error.code, 'MELEBIHI_SISA_PIUTANG');

  const terkait = await call('GET', `/kontrak/invoice/${inv.id}/penerimaan-terkait`);
  assert.equal(terkait.status, 200);
  assert.equal(terkait.json.data.length, 1);
  assert.equal(Number(terkait.json.data[0].jumlah), 75000);
  const t = await call('POST', `/kontrak/invoice/${inv.id}/tautkan-penerimaan`, { jurnal_id: terkait.json.data[0].jurnal_id });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  assert.equal(t.json.data.invoice.status, 'DIBAYAR');
  assert.equal(t.json.data.invoice.pembayaran[0].sumber, 'PENERIMAAN_PIUTANG');
  assert.equal(t.json.data.invoice.pembayaran[0].rekening_id, ids.bank.id, 'rekening diambil dari jurnal penerimaan');
  const kosong = await call('GET', `/kontrak/invoice/${inv.id}/penerimaan-terkait`);
  assert.equal(kosong.json.data.length, 0);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(Number((await queryOne("SELECT COUNT(*) AS n FROM jurnal WHERE sumber = 'INVOICE_BAYAR'")).n), jurnalSebelum, 'tidak ada jurnal ganda');
});

test('Penerimaan piutang untuk invoice DRAFT ditolak (catat lewat invoice setelah dikirim)', opts, async () => {
  await ready();
  const a = await tagihanDitanggung(50000);
  const g = await call('POST', '/kontrak/invoice', { penjamin_id: ids.penjamin, dari: HARI, sampai: HARI });
  assert.equal(g.status, 201, JSON.stringify(g.json));
  const pn = await call('POST', '/akuntansi/piutang/penerimaan', { tanggal: HARI, rekening_id: ids.bank.id, alokasi: [{ piutang_id: a.piutang.id, jumlah: 50000 }] });
  assert.equal(pn.status, 409);
  assert.equal(Number((await queryOne('SELECT terbayar FROM piutang WHERE id = ?', [a.piutang.id])).terbayar), 0, 'rollback');
});
