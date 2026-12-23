/**
 * Penghapusan / potongan piutang (akuntansi/piutang-hapus.js, migrasi 823).
 *   - ≤ batas → langsung POSTED (Dr 4-1903 / Cr piutang); kartu piutang & invoice penjamin (penyelesaian) ikut;
 *   - > batas → DIAJUKAN; pengaju tidak boleh menyetujui sendiri; penyetuju lain → POSTED; tolak; batal;
 *   - HAPUS_BUKU ke cadangan ditolak bila saldo CKPN kurang; ke beban → Dr 5-2401;
 *   - potongan bersama penerimaan piutang → piutang LUNAS & invoice DIBAYAR; batal jurnal → kartu pulih;
 *   - porsi pasien tagihan kasir & piutang BPJS ditolak; pemetaan KAS.SELISIH_* ke beban/pendapatan diterima.
 *
 *   DB_PORT=3307 DB_PASSWORD= DB_NAME=simrs_uji node --test tests/piutang-hapus.test.js
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');

let dbOk = true;
try {
  await pingDatabase();
} catch {
  dbOk = false;
}
const opts = { skip: !dbOk && 'DB uji tidak tersedia' };

let server;
let base;
const T = Date.now().toString().slice(-6);
const ids = {};
const cookies = {};
let siap = null;
let n = 0;
let setelanAwal;
const hariIni = new Date().toISOString().slice(0, 10);

async function tokenUntuk(username) {
  const { env } = await import('../src/config/env.js');
  const u = await queryOne('SELECT id, token_versi FROM pengguna WHERE username = ?', [username]);
  return `simrs_at=${jwt.sign({ sub: String(u.id), ver: u.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
}

async function setup() {
  const { createApp } = await import('../src/app.js');
  const { env } = await import('../src/config/env.js');
  assert.notEqual(env.DB_PORT, 3306, 'JANGAN jalankan uji ini terhadap database kerja (3306)');
  cookies.admin = await tokenUntuk('admin');
  const bcrypt = (await import('bcryptjs')).default;
  const pr = await queryOne("SELECT id FROM peran WHERE kode = 'KEUANGAN'");
  const uname = `ujiphp${T}keu`;
  ids.keu = (await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, `UJI PHP KEU ${T}`, await bcrypt.hash('UjiPhp123!', 4), pr.id])).insertId;
  cookies.keu = await tokenUntuk(uname);
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.penjamin = (await query("INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, 'ASURANSI')", [`UJIPHP${T}`, `PT UJI PHP ${T}`])).insertId;
  ids.akunPiutang = (await queryOne("SELECT id FROM akun WHERE kode = '1-1220'")).id;
  ids.bank = (await queryOne("SELECT id FROM rekening_kas WHERE kode = 'BANK-1'")).id;
  setelanAwal = await queryOne("SELECT nilai FROM akuntansi_pengaturan WHERE kunci = 'piutang'");
  await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'piutang'"); // bawaan: batas 500.000
}
const ready = () => (siap ??= setup());
const call = (who, method, path, body) =>
  fetch(`${base}${path}`, {
    method,
    headers: { Cookie: cookies[who], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json() }));

/** Tagihan FINAL + piutang porsi penjamin (asuransi) + opsional invoice DIKIRIM berisi tagihan itu. */
async function piutangPenjamin(nominal, { invoice = false, porsi = 'PENJAMIN', penjaminId = ids.penjamin } = {}) {
  n += 1;
  const tid = (await query("INSERT INTO tagihan (no_tagihan, penjamin_id, status, total, ditanggung) VALUES (?, ?, 'FINAL', ?, ?)", [`UJIPHP-${T}-${n}`, penjaminId, nominal, nominal])).insertId;
  const pid = (await query(
    "INSERT INTO piutang (tagihan_id, porsi, penjamin_id, akun_id, tanggal, nominal) VALUES (?, ?, ?, ?, ?, ?)",
    [tid, porsi, porsi === 'PENJAMIN' ? penjaminId : null, ids.akunPiutang, hariIni, nominal],
  )).insertId;
  let invId = null;
  if (invoice) {
    invId = (await query(
      "INSERT INTO invoice_penjamin (no_invoice, penjamin_id, periode_dari, periode_sampai, total, status, dikirim_at) VALUES (?, ?, ?, ?, ?, 'DIKIRIM', NOW())",
      [`UJIPHP-INV-${T}-${n}`, penjaminId, hariIni, hariIni, nominal],
    )).insertId;
    await query('INSERT INTO invoice_penjamin_item (invoice_id, tagihan_id, penjamin_id, nominal) VALUES (?, ?, ?, ?)', [invId, tid, penjaminId, nominal]);
  }
  return { tid, pid, invId };
}

const kartu = (pid) => queryOne('SELECT nominal, terbayar, dihapus, sisa, status FROM piutang WHERE id = ?', [pid]);
const invoice = (id) => queryOne('SELECT total, dibayar, penyelesaian, status FROM invoice_penjamin WHERE id = ?', [id]);
async function barisJurnal(jurnalId) {
  return query('SELECT a.kode, d.debit, d.kredit FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id WHERE d.jurnal_id = ? ORDER BY d.id', [jurnalId]);
}

after(async () => {
  if (dbOk && siap) {
    await query('UPDATE pengguna SET aktif = 0 WHERE id = ?', [ids.keu]).catch(() => {});
    await query('UPDATE penjamin SET aktif = 0 WHERE id = ?', [ids.penjamin]).catch(() => {});
    if (setelanAwal) await query("REPLACE INTO akuntansi_pengaturan (kunci, nilai) VALUES ('piutang', ?)", [JSON.stringify(setelanAwal.nilai)]).catch(() => {});
    else await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'piutang'").catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Potongan penjamin ≤ batas → langsung diposting, kartu piutang & invoice ikut; batal → pulih', opts, async () => {
  await ready();
  const { pid, invId } = await piutangPenjamin(1_000_000, { invoice: true });
  const r = await call('keu', 'POST', '/akuntansi/piutang/penghapusan', { piutang_id: pid, tanggal: hariIni, jumlah: 150_000, jenis: 'SELISIH_PENJAMIN', dibebankan: 'POTONGAN', alasan: 'Tarif kamar melebihi plafon polis', referensi: 'EOB-01' });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'POSTED');
  const b = await barisJurnal(r.json.data.jurnal.id);
  assert.deepEqual(b.map((x) => [x.kode, Number(x.debit), Number(x.kredit)]), [['4-1903', 150000, 0], ['1-1220', 0, 150000]]);
  let k = await kartu(pid);
  assert.equal(Number(k.dihapus), 150000);
  assert.equal(Number(k.sisa), 850000);
  let inv = await invoice(invId);
  assert.equal(Number(inv.penyelesaian), 150000);
  assert.equal(inv.status, 'SEBAGIAN');
  // Detail invoice: sisa = total − dibayar − penyelesaian.
  const d = await call('admin', 'GET', `/kontrak/invoice/${invId}`);
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.equal(Number(d.json.data.sisa), 850000);
  assert.equal(Number(d.json.data.penyelesaian), 150000);

  // Melebihi sisa → ditolak.
  const lebih = await call('keu', 'POST', '/akuntansi/piutang/penghapusan', { piutang_id: pid, tanggal: hariIni, jumlah: 900_000, jenis: 'SELISIH_PENJAMIN', dibebankan: 'POTONGAN', alasan: 'x' });
  assert.equal(lebih.status, 409);

  // KEUANGAN tidak berizin akuntansi.setujui → tidak bisa membatalkan yang sudah POSTED.
  assert.equal((await call('keu', 'POST', `/akuntansi/piutang/penghapusan/${r.json.data.id}/batal`, { alasan: 'salah' })).status, 403);
  const bt = await call('admin', 'POST', `/akuntansi/piutang/penghapusan/${r.json.data.id}/batal`, { alasan: 'salah input' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  assert.ok(bt.json.data.jurnal_pembalik);
  k = await kartu(pid);
  assert.equal(Number(k.dihapus), 0);
  assert.equal(k.status, 'TERBUKA');
  inv = await invoice(invId);
  assert.equal(Number(inv.penyelesaian), 0);
  assert.equal(inv.status, 'DIKIRIM');
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [r.json.data.jurnal.id])).status, 'DIBATALKAN');
});

test('Di atas batas → DIAJUKAN; maker–checker; tolak; setujui; hapus buku cadangan vs beban', opts, async () => {
  await ready();
  const { pid } = await piutangPenjamin(2_000_000);
  const aj = await call('admin', 'POST', '/akuntansi/piutang/penghapusan', { piutang_id: pid, tanggal: hariIni, jumlah: 1_200_000, jenis: 'HAPUS_BUKU', dibebankan: 'BEBAN', alasan: 'Perusahaan pailit' });
  assert.equal(aj.status, 201, JSON.stringify(aj.json));
  assert.equal(aj.json.data.status, 'DIAJUKAN');
  assert.equal(aj.json.data.jurnal, null);
  assert.equal(Number((await kartu(pid)).dihapus), 0, 'belum mengurangi piutang');
  // Pengajuan menunggu mencadangkan sisa: 2.000.000 − 1.200.000 = 800.000 tersedia.
  const dobel = await call('keu', 'POST', '/akuntansi/piutang/penghapusan', { piutang_id: pid, tanggal: hariIni, jumlah: 900_000, jenis: 'HAPUS_BUKU', dibebankan: 'BEBAN', alasan: 'dobel' });
  assert.equal(dobel.status, 409, JSON.stringify(dobel.json));
  assert.match(dobel.json.error.message, /diajukan/);
  // Pengaju sendiri tidak boleh menyetujui; KEUANGAN tanpa akuntansi.setujui → 403.
  assert.equal((await call('admin', 'POST', `/akuntansi/piutang/penghapusan/${aj.json.data.id}/setujui`, {})).status, 403);
  assert.equal((await call('keu', 'POST', `/akuntansi/piutang/penghapusan/${aj.json.data.id}/setujui`, {})).status, 403);
  // Tolak (admin = penyetuju; menolak boleh oleh siapa pun yang berizin) → tidak ada jurnal.
  const tl = await call('admin', 'POST', `/akuntansi/piutang/penghapusan/${aj.json.data.id}/tolak`, { catatan: 'lengkapi berita acara' });
  assert.equal(tl.status, 200);
  assert.equal((await queryOne('SELECT status FROM piutang_penghapusan WHERE id = ?', [aj.json.data.id])).status, 'DITOLAK');

  // Diajukan KEUANGAN, disetujui admin.
  const aj2 = await call('keu', 'POST', '/akuntansi/piutang/penghapusan', { piutang_id: pid, tanggal: hariIni, jumlah: 1_200_000, jenis: 'HAPUS_BUKU', dibebankan: 'BEBAN', alasan: 'Perusahaan pailit — BA terlampir', referensi: 'BA-77' });
  assert.equal(aj2.json.data.status, 'DIAJUKAN');
  const st = await call('admin', 'POST', `/akuntansi/piutang/penghapusan/${aj2.json.data.id}/setujui`, { catatan: 'ok' });
  assert.equal(st.status, 200, JSON.stringify(st.json));
  const b = await barisJurnal(st.json.data.jurnal.id);
  assert.deepEqual(b.map((x) => [x.kode, Number(x.debit), Number(x.kredit)]), [['5-2401', 1200000, 0], ['1-1220', 0, 1200000]]);
  const j = await queryOne('SELECT dibuat_oleh, disetujui_oleh, sumber FROM jurnal WHERE id = ?', [st.json.data.jurnal.id]);
  assert.equal(Number(j.dibuat_oleh), ids.keu);
  assert.equal(j.sumber, 'PENGHAPUSAN_PIUTANG');
  assert.equal(Number((await kartu(pid)).sisa), 800000);

  // Cadangan: saldo CKPN uji bisa berapa pun → minta melebihi saldo pasti ditolak (atur batas besar agar langsung).
  assert.equal((await call('admin', 'PUT', '/akuntansi/pengaturan/piutang', { batas_hapus_tanpa_persetujuan: 999_999_999_999 })).status, 200);
  const akunCad = (await queryOne("SELECT id FROM akun WHERE kode = '1-1290'")).id;
  const cad = Number((await queryOne("SELECT COALESCE(SUM(d.kredit) - SUM(d.debit), 0) AS s FROM jurnal_detail d JOIN jurnal j ON j.id = d.jurnal_id WHERE d.akun_id = ? AND j.status IN ('POSTED','DIBATALKAN')", [akunCad])).s);
  if (cad < 800_000) {
    const c = await call('keu', 'POST', '/akuntansi/piutang/penghapusan', { piutang_id: pid, tanggal: hariIni, jumlah: 800_000, jenis: 'HAPUS_BUKU', dibebankan: 'CADANGAN', alasan: 'cadangan' });
    assert.equal(c.status, 409, JSON.stringify(c.json));
    assert.match(c.json.error.message, /cadangan/i);
  }
  // Jenis tidak cocok → 422.
  assert.equal((await call('keu', 'POST', '/akuntansi/piutang/penghapusan', { piutang_id: pid, tanggal: hariIni, jumlah: 1000, jenis: 'HAPUS_BUKU', dibebankan: 'POTONGAN', alasan: 'x' })).status, 422);
  await query("DELETE FROM akuntansi_pengaturan WHERE kunci = 'piutang'");
});

test('Potongan bersama penerimaan → piutang LUNAS & invoice DIBAYAR; batal jurnal penerimaan → pulih', opts, async () => {
  await ready();
  const { pid } = await piutangPenjamin(1_000_000);
  const r = await call('keu', 'POST', '/akuntansi/piutang/penerimaan', { tanggal: hariIni, rekening_id: ids.bank, referensi: `TRF-${T}`, alokasi: [{ piutang_id: pid, jumlah: 900_000, potongan: 100_000 }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.potongan, 100000);
  const b = await barisJurnal(r.json.data.jurnal.id);
  const per = Object.fromEntries(b.map((x) => [x.kode, [Number(x.debit), Number(x.kredit)]]));
  assert.deepEqual(per['4-1903'], [100000, 0]);
  assert.deepEqual(per['1-1220'], [0, 1000000]);
  let k = await kartu(pid);
  assert.equal(k.status, 'LUNAS');
  assert.equal(Number(k.terbayar), 900000);
  assert.equal(Number(k.dihapus), 100000);
  // Potongan > batas lewat penerimaan → ditolak.
  const p2 = await piutangPenjamin(2_000_000);
  const besar = await call('keu', 'POST', '/akuntansi/piutang/penerimaan', { tanggal: hariIni, rekening_id: ids.bank, alokasi: [{ piutang_id: p2.pid, jumlah: 1_000_000, potongan: 600_000 }] });
  assert.equal(besar.status, 409);
  assert.match(besar.json.error.message, /persetujuan/);
  // Batal jurnal penerimaan dari menu Jurnal → pembayaran & potongan pulih.
  const bt = await call('admin', 'POST', `/akuntansi/jurnal/${r.json.data.jurnal.id}/batal`, { alasan: 'salah rekening' });
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  k = await kartu(pid);
  assert.equal(k.status, 'TERBUKA');
  assert.equal(Number(k.terbayar), 0);
  assert.equal(Number(k.dihapus), 0);
  assert.equal((await queryOne('SELECT status FROM piutang_penghapusan WHERE jurnal_id = ?', [r.json.data.jurnal.id])).status, 'DIBATALKAN');
  // Potongan bagian penerimaan tidak bisa dibatalkan sendiri.
});

test('Potongan menutup sisa invoice yang sudah dibayar sebagian → invoice DIBAYAR', opts, async () => {
  await ready();
  const { pid, invId } = await piutangPenjamin(500_000, { invoice: true });
  const r = await call('keu', 'POST', '/akuntansi/piutang/penerimaan', { tanggal: hariIni, rekening_id: ids.bank, alokasi: [{ piutang_id: pid, jumlah: 450_000, potongan: 50_000 }] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const inv = await invoice(invId);
  assert.equal(Number(inv.dibayar), 450000);
  assert.equal(Number(inv.penyelesaian), 50000);
  assert.equal(inv.status, 'DIBAYAR');
  assert.equal((await kartu(pid)).status, 'LUNAS');
});

test('Ditolak: porsi pasien tagihan kasir & piutang BPJS', opts, async () => {
  await ready();
  const ps = await piutangPenjamin(100_000, { porsi: 'PASIEN' });
  const a = await call('keu', 'POST', '/akuntansi/piutang/penghapusan', { piutang_id: ps.pid, tanggal: hariIni, jumlah: 1000, jenis: 'HAPUS_BUKU', dibebankan: 'BEBAN', alasan: 'x' });
  assert.equal(a.status, 409);
  assert.match(a.json.error.message, /Kasir/);
  const bp = await piutangPenjamin(100_000, { penjaminId: 2 });
  const b = await call('keu', 'POST', '/akuntansi/piutang/penghapusan', { piutang_id: bp.pid, tanggal: hariIni, jumlah: 1000, jenis: 'SELISIH_PENJAMIN', dibebankan: 'POTONGAN', alasan: 'x' });
  assert.equal(b.status, 409);
  assert.match(b.json.error.message, /BPJS/);
  // Daftar & filter.
  const l = await call('keu', 'GET', `/akuntansi/piutang/penghapusan?q=${encodeURIComponent(`UJIPHP-${T}`)}`);
  assert.equal(l.status, 200, JSON.stringify(l.json));
  assert.ok(l.json.data.length >= 3);
  assert.equal(l.json.meta.batas, 500000);
});

test('Pemetaan KAS.SELISIH_KURANG/LEBIH & POTONGAN.PENJAMIN ke akun beban/pendapatan bisa disimpan', opts, async () => {
  await ready();
  const akun = async (kode) => (await queryOne('SELECT id FROM akun WHERE kode = ?', [kode])).id;
  const r = await call('admin', 'PUT', '/akuntansi/pemetaan', {
    items: [
      { kunci: 'KAS.SELISIH_KURANG', unit_id: 0, akun_id: await akun('5-3106') },
      { kunci: 'KAS.SELISIH_LEBIH', unit_id: 0, akun_id: await akun('4-2104') },
      { kunci: 'POTONGAN.PENJAMIN', unit_id: 0, akun_id: await akun('4-1903') },
    ],
  });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  // KAS.TUNAI tetap wajib aset.
  const salah = await call('admin', 'PUT', '/akuntansi/pemetaan', { items: [{ kunci: 'KAS.TUNAI', unit_id: 0, akun_id: await akun('5-3106') }] });
  assert.equal(salah.status, 400);
});
