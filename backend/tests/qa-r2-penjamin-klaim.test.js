/**
 * QA RONDE 2 — PENJAMIN (invoice, kontrak, plafon JKN) & KLAIM JKN.
 *
 *   DB_PORT=3307 DB_NAME=r2_keuangan node --test tests/qa-r2-penjamin-klaim.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "QR2PK".
 *
 * Regresi yang dijaga:
 *  - Tanggal terima pembayaran invoice / bayar & verifikasi klaim di MASA DEPAN ditolak
 *    (sebelumnya jurnal masuk periode yang belum terjadi).
 *  - Pembayaran invoice yang salah catat dapat DIBATALKAN: jurnal dibalik, kartu piutang &
 *    invoice dipulihkan; tautan penerimaan piutang dapat dilepas. Membatalkan jurnalnya langsung
 *    dari menu Jurnal ditolak (dulu: buku besar terbuka lagi, invoice & kartu piutang tetap lunas).
 *  - Pembayaran klaim BPJS melebihi nominal disetujui ditolak (salah ketik → "selisih klaim" fiktif).
 *  - Klaim tidak bisa difinalkan selama tagihan RS belum final / bagian BPJS Rp0
 *    (dulu: semua jurnal klaim gagal, dana klaim tidak pernah masuk buku besar).
 *  - Status klaim tanpa efek akuntansi (SIAP/KODING/GROUPED) tidak lagi mengisi antrean posting gagal.
 *  - Detail kontrak membawa `sedang_berlaku` (layar detail selalu "Belum mulai").
 *  - Plafon JKN ganda (layanan + kelas sama) ditolak.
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
const BESOK = (() => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return formatDate(d);
})();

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
  ids.penjamin = (await query("INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, 'PERUSAHAAN')", [`QR2PK${T}`, `PT QR2PK ${T}`])).insertId;
  ids.bpjs = (await queryOne("SELECT id FROM penjamin WHERE jenis = 'BPJS' ORDER BY id LIMIT 1")).id;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'Poli Uji QR2PK', 'POLI', 'Q')", [`QR2PK${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'QR2PK DOKTER', 'DOKTER')", [`QR2PK${T}`])).insertId;
  ids.bank = await queryOne("SELECT id, akun_id FROM rekening_kas WHERE kode = 'BANK-1'");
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
  throw new Error(pesan);
};

async function kunjungan(penjaminId, status = 'SELESAI') {
  n += 1;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1980-01-01')", [`Q${T}${n}`, `QR2PK PASIEN ${n}`])).insertId;
  return (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status, waktu_selesai) VALUES (?, ?, 'RJ', ?, ?, ?, ?, NOW())",
    [`QR2PK-${T}-${n}`, pasienId, ids.unit, ids.dokter, penjaminId, status],
  )).insertId;
}

/** Tagihan FINAL ditanggung penuh penjamin uji → piutang PENJAMIN terbentuk. */
async function tagihanDitanggung(nominal) {
  const kid = await kunjungan(ids.penjamin);
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'QR2PK layanan', qty: 1, harga: nominal }));
  assert.equal((await call('PATCH', `/billing/tagihan/${tid}/penjamin`, { ditanggung: nominal })).status, 200);
  assert.equal((await call('POST', `/billing/tagihan/${tid}/final`)).status, 200);
  const p = await tunggu(() => queryOne("SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = 'PENJAMIN'", [tid]), 'piutang penjamin tidak terbentuk');
  return { tid, piutang: p };
}

async function invoiceDikirim() {
  const g = await call('POST', '/kontrak/invoice', { penjamin_id: ids.penjamin, dari: HARI, sampai: HARI });
  assert.equal(g.status, 201, JSON.stringify(g.json));
  assert.equal((await call('POST', `/kontrak/invoice/${g.json.data.id}/kirim`)).status, 200);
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

test('Invoice: tanggal terima masa depan ditolak; invoice lunas memberi pesan jelas', opts, async () => {
  await ready();
  await tagihanDitanggung(30000);
  const inv = await invoiceDikirim();
  const depan = await call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: 1000, rekening_id: ids.bank.id, tanggal: BESOK });
  assert.equal(depan.status, 422, JSON.stringify(depan.json));
  assert.ok(depan.json.error.details.tanggal);
  const lunas = await call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: 30000, rekening_id: ids.bank.id, tanggal: HARI });
  assert.equal(lunas.status, 200, JSON.stringify(lunas.json));
  const lagi = await call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: 1, rekening_id: ids.bank.id });
  assert.equal(lagi.status, 409);
  assert.match(lagi.json.error.message, /sudah lunas/);
});

test('Batalkan pembayaran invoice: jurnal dibalik, piutang & invoice pulih; jurnal tidak bisa dibatalkan dari menu Jurnal', opts, async () => {
  await ready();
  const a = await tagihanDitanggung(100000);
  const inv = await invoiceDikirim();
  const b = await call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: 500, rekening_id: ids.bank.id, tanggal: HARI, referensi: 'SALAH KETIK' });
  assert.equal(b.status, 200, JSON.stringify(b.json));
  const bayarId = b.json.data.id;
  const ib = await tunggu(async () => {
    const r = await queryOne('SELECT * FROM invoice_penjamin_bayar WHERE id = ?', [bayarId]);
    return r?.jurnal_id ? r : null;
  }, 'jurnal pembayaran invoice tidak terbentuk');
  assert.equal(Number((await queryOne('SELECT terbayar FROM piutang WHERE id = ?', [a.piutang.id])).terbayar), 500);

  // Menu Jurnal → Batal ditolak untuk jurnal yang tercatat di invoice.
  const jb = await call('POST', `/akuntansi/jurnal/${ib.jurnal_id}/batal`, { alasan: 'coba batal langsung' });
  assert.equal(jb.status, 409, JSON.stringify(jb.json));
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [ib.jurnal_id])).status, 'POSTED');

  const tanpaAlasan = await call('POST', `/kontrak/invoice/${inv.id}/bayar/${bayarId}/batal`, {});
  assert.equal(tanpaAlasan.status, 422);
  const bt = await call('POST', `/kontrak/invoice/${inv.id}/bayar/${bayarId}/batal`, { alasan: 'nominal salah ketik' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  assert.equal(bt.json.data.invoice.status, 'DIKIRIM');
  assert.equal(Number(bt.json.data.invoice.dibayar), 0);
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [ib.jurnal_id])).status, 'DIBATALKAN');
  const rev = await queryOne("SELECT id FROM jurnal WHERE sumber = 'PEMBALIK' AND ref_id = ? AND status = 'POSTED'", [ib.jurnal_id]);
  assert.ok(rev, 'jurnal pembalik dibuat');
  const p = await queryOne('SELECT terbayar, status FROM piutang WHERE id = ?', [a.piutang.id]);
  assert.equal(Number(p.terbayar), 0);
  assert.equal(p.status, 'TERBUKA');
  // Saldo buku besar piutang penjamin tagihan ini = nominal piutang (subledger = GL).
  const gl = await queryOne(
    `SELECT COALESCE(SUM(d.debit - d.kredit), 0) AS s FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id
      WHERE d.akun_id = ? AND d.penjamin_id = ? AND j.status IN ('POSTED','DIBATALKAN')`,
    [a.piutang.akun_id, ids.penjamin],
  );
  const sub = await queryOne("SELECT COALESCE(SUM(nominal - terbayar - dihapus), 0) AS s FROM piutang p JOIN tagihan t ON t.id = p.tagihan_id WHERE p.porsi = 'PENJAMIN' AND t.penjamin_id = ? AND p.status <> 'BATAL'", [ids.penjamin]);
  assert.equal(Math.round(Number(gl.s)), Math.round(Number(sub.s)), 'buku besar = kartu piutang');
  const dua = await call('POST', `/kontrak/invoice/${inv.id}/bayar/${bayarId}/batal`, { alasan: 'lagi' });
  assert.equal(dua.status, 409);
  // Pembayaran yang benar tetap bisa dicatat setelahnya.
  const ok = await call('POST', `/kontrak/invoice/${inv.id}/bayar`, { jumlah: 100000, rekening_id: ids.bank.id, tanggal: HARI });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.data.status, 'DIBAYAR');
});

test('Pembayaran invoice yang dibatalkan sebelum sempat dijurnal tidak pernah dijurnal', opts, async () => {
  await ready();
  await tagihanDitanggung(20000);
  const inv = await invoiceDikirim();
  const bayarId = (await query(
    "INSERT INTO invoice_penjamin_bayar (invoice_id, tanggal, jumlah, rekening_id, sumber, created_by) VALUES (?, ?, 20000, ?, 'INVOICE', NULL)",
    [inv.id, HARI, ids.bank.id],
  )).insertId;
  await query("UPDATE invoice_penjamin SET dibayar = 20000, status = 'DIBAYAR' WHERE id = ?", [inv.id]);
  const bt = await call('POST', `/kontrak/invoice/${inv.id}/bayar/${bayarId}/batal`, { alasan: 'dibatalkan sebelum posting' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  const { postInvoiceBayar } = await import('../src/modules/akuntansi/posting-invoice.js');
  assert.equal(await postInvoiceBayar(bayarId), 'KOSONG');
  assert.equal((await queryOne('SELECT jurnal_id FROM invoice_penjamin_bayar WHERE id = ?', [bayarId])).jurnal_id, null);
});

test('Lepas tautan penerimaan piutang dari invoice: jurnal penerimaan tetap, penerimaan kembali "belum ditautkan"', opts, async () => {
  await ready();
  const a = await tagihanDitanggung(40000);
  const pn = await call('POST', '/akuntansi/piutang/penerimaan', { tanggal: HARI, rekening_id: ids.bank.id, referensi: `QR2-${T}`, alokasi: [{ piutang_id: a.piutang.id, jumlah: 40000 }] });
  assert.equal(pn.status, 200, JSON.stringify(pn.json));
  const inv = await invoiceDikirim();
  const terkait = await call('GET', `/kontrak/invoice/${inv.id}/penerimaan-terkait`);
  const t = await call('POST', `/kontrak/invoice/${inv.id}/tautkan-penerimaan`, { jurnal_id: terkait.json.data[0].jurnal_id });
  assert.equal(t.status, 200, JSON.stringify(t.json));
  const bayarId = t.json.data.invoice_bayar_id;
  // Jurnal penerimaan yang tertaut ke invoice juga tidak boleh dibatalkan dari menu Jurnal.
  assert.equal((await call('POST', `/akuntansi/jurnal/${pn.json.data.jurnal.id}/batal`, { alasan: 'coba' })).status, 409);
  const bt = await call('POST', `/kontrak/invoice/${inv.id}/bayar/${bayarId}/batal`, { alasan: 'salah tautkan' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  assert.equal(bt.json.data.invoice.status, 'DIKIRIM');
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [pn.json.data.jurnal.id])).status, 'POSTED', 'jurnal penerimaan tidak dibalik');
  assert.equal(Number((await queryOne('SELECT terbayar FROM piutang WHERE id = ?', [a.piutang.id])).terbayar), 40000, 'kartu piutang tetap (uang memang diterima)');
  const lagi = await call('GET', `/kontrak/invoice/${inv.id}/penerimaan-terkait`);
  assert.equal(lagi.json.data.length, 1);
});

test('Kontrak: detail membawa sedang_berlaku; plafon JKN ganda ditolak', opts, async () => {
  await ready();
  const k = await call('POST', '/kontrak', { penjamin_id: ids.penjamin, no_kontrak: `QR2PK-${T}`, nama: 'Kontrak QR2PK', berlaku_mulai: '2020-01-01', berlaku_sampai: '2099-12-31', plafon_kunjungan: '2.500.000' });
  assert.equal(k.status, 201, JSON.stringify(k.json));
  assert.equal(Number(k.json.data.sedang_berlaku), 1);
  const d = await call('GET', `/kontrak/${k.json.data.id}`);
  assert.equal(Number(d.json.data.sedang_berlaku), 1);
  await call('PATCH', `/kontrak/${k.json.data.id}`, { aktif: false });
  const plafonLama = await call('GET', '/kontrak/plafon-jkn');
  const ganda = await call('PUT', '/kontrak/plafon-jkn', { items: [{ jenis: 'RJ', plafon: 200000 }, { jenis: 'RJ', plafon: 300000 }] });
  assert.equal(ganda.status, 400, JSON.stringify(ganda.json));
  assert.deepEqual((await call('GET', '/kontrak/plafon-jkn')).json.data.length, plafonLama.json.data.length, 'plafon lama utuh');
});

test('Klaim: final ditolak bila tagihan belum final; bayar BPJS masa depan / melebihi disetujui / sebelum verifikasi ditolak', opts, async () => {
  await ready();
  const kid = await kunjungan(ids.bpjs);
  await query('UPDATE kunjungan SET no_sep = ? WHERE id = ?', [`QR2PK${T}SEP${n}`, kid]);
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'QR2PK BPJS', qty: 1, harga: 150000 }));
  await query("INSERT INTO klaim (kunjungan_id, no_sep, status, tarif_rs, tarif_klaim, kode_grup) VALUES (?, ?, 'GROUPED', 150000, 120000, 'Q-5-44-0')", [kid, `QR2PK${T}SEP${n}`]);
  const f = await call('POST', `/klaim/${kid}/final`);
  assert.equal(f.status, 409, JSON.stringify(f.json));
  assert.match(f.json.error.message, /Tagihan kunjungan ini belum difinalkan/);

  // Klaim LAYAK (disetujui 120.000, verifikasi hari ini).
  await query("UPDATE klaim SET status = 'LAYAK', nominal_disetujui = 120000, tgl_verifikasi = ? WHERE kunjungan_id = ?", [HARI, kid]);
  const depan = await call('POST', '/klaim/bayar', { tanggal: BESOK, items: [{ kunjungan_id: kid, nominal: 120000 }] });
  assert.equal(depan.status, 400, JSON.stringify(depan.json));
  const lebih = await call('POST', '/klaim/bayar', { tanggal: HARI, items: [{ kunjungan_id: kid, nominal: 1_200_000 }] });
  assert.equal(lebih.status, 400, JSON.stringify(lebih.json));
  assert.match(lebih.json.error.message, /melebihi nominal disetujui/);
  const sebelum = await call('POST', '/klaim/bayar', { tanggal: '2020-01-01', items: [{ kunjungan_id: kid, nominal: 120000 }] });
  assert.equal(sebelum.status, 400, JSON.stringify(sebelum.json));
  assert.equal((await queryOne('SELECT status FROM klaim WHERE kunjungan_id = ?', [kid])).status, 'LAYAK', 'tidak berubah');
  const verifDepan = await call('POST', `/klaim/${kid}/verifikasi`, { status: 'PENDING', tanggal: BESOK });
  assert.equal(verifDepan.status, 400, JSON.stringify(verifDepan.json));
});

test('Status klaim tanpa efek akuntansi tidak mengisi antrean posting gagal', opts, async () => {
  await ready();
  const kid = await kunjungan(ids.bpjs);
  const k = (await query("INSERT INTO klaim (kunjungan_id, status, tarif_rs) VALUES (?, 'SIAP', 0)", [kid])).insertId;
  const { postKlaimStatus } = await import('../src/modules/akuntansi/posting.js');
  for (const status of ['KODING', 'SIAP', 'GROUPED']) assert.equal(await postKlaimStatus({ klaimId: k, kunjunganId: kid, status }), 'KOSONG');
  const gagal = await queryOne("SELECT COUNT(*) AS n FROM akuntansi_posting_gagal WHERE ref_tipe = 'klaim' AND ref_id = ? AND selesai = 0", [k]);
  assert.equal(Number(gagal.n), 0);
});
