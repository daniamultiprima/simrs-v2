/**
 * Uji audit KEUANGAN (billing ↔ akuntansi) — invarian jurnal & buku pembantu:
 *   - porsi pasien di jurnal = nilai yang ditagih kasir (pembulatan rupiah) → piutang tepat LUNAS
 *   - diskon / tanggungan diubah SETELAH final → jurnal pendapatan & piutang disusun ulang
 *   - jurnal pembayaran dibatalkan manual lalu diposting ulang → kartu piutang tidak dobel;
 *     pembayaran dibatalkan setelahnya → piutang dipulihkan
 *   - tagihan yang bagian penjaminnya sudah di-invoice → tanggungan tidak bisa diubah
 *   - pelunasan klaim BPJS memakai tanggal bayar; selisih tarif ke akun selisih klaim
 *   - penyusutan yang jurnalnya dibatalkan bisa diposting ulang
 *   - setiap jurnal yang dibuat seimbang (Σ debit = Σ kredit)
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/audit-keuangan.test.js
 * Dilewati bila DB tidak terjangkau / memakai port 3306 (DB kerja).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { pool, query, queryOne, transaction, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');
const { parseTanggal } = await import('../src/modules/akuntansi/kasbank.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'jurnal'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

test('parseTanggal menolak tanggal mustahil (31/02, bulan 13)', () => {
  assert.equal(parseTanggal('29/02/2028'), '2028-02-29');
  assert.throws(() => parseTanggal('31/02/2026'));
  assert.throws(() => parseTanggal('2026-13-01'));
});

// ---------------------------------------------------------------------------
let server;
let base;
let cookie;
const T = `TKEU${Date.now().toString().slice(-6)}`;
const ids = { kunjungan: [], tagihan: [], aset: [], jurnalExtra: [], invoice: [] };

async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
  // Modul akuntansi (pendengar event) ikut termuat oleh createApp.
  const admin = await queryOne("SELECT id, token_versi FROM pengguna WHERE username = 'admin'");
  cookie = `simrs_at=${jwt.sign({ sub: String(admin.id), ver: admin.token_versi, mfa: 1 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: '10m' })}`;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}

const api = (method, path, body) =>
  fetch(`${base}${path}`, { method, headers: { Cookie: cookie, 'X-Requested-With': 'simrs', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({
    status: r.status,
    json: await r.json(),
  }));
const okData = (r) => {
  assert.ok(r.json?.success, JSON.stringify(r.json?.error ?? r.json).slice(0, 300));
  return r.json.data;
};
const tunggu = async (fn, ms = 4000) => {
  const akhir = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > akhir) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
};
const sen = (v) => Math.round(Number(v) * 100);

/** Kunjungan + tagihan dengan item (qty boleh pecahan). */
async function tagihanUji(jenisPenjamin, items) {
  const pj = await queryOne('SELECT id FROM penjamin WHERE jenis = ? ORDER BY id LIMIT 1', [jenisPenjamin]);
  const pasien = await queryOne('SELECT id FROM pasien ORDER BY id LIMIT 1');
  const unit = await queryOne("SELECT id FROM unit WHERE jenis IN ('POLI','RJ') ORDER BY id LIMIT 1") ?? (await queryOne('SELECT id FROM unit ORDER BY id LIMIT 1'));
  const k = await query("INSERT INTO kunjungan (jenis, no_registrasi, pasien_id, penjamin_id, unit_id, waktu_daftar) VALUES ('RJ', ?, ?, ?, ?, NOW())", [`${T}-${ids.kunjungan.length}`, pasien.id, pj.id, unit.id]);
  ids.kunjungan.push(k.insertId);
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  let tagihanId;
  await transaction(async (conn) => {
    for (const it of items) tagihanId = await addItem(conn, { kunjunganId: k.insertId, sumber: 'LAINNYA', deskripsi: `UJI ${T}`, unitId: unit.id, ...it });
  });
  ids.tagihan.push(tagihanId);
  return tagihanId;
}

const jurnalAktif = (sumber, refTipe, refId) => queryOne("SELECT * FROM jurnal WHERE sumber = ? AND ref_tipe = ? AND ref_id = ? AND status = 'POSTED'", [sumber, refTipe, refId]);
async function assertSeimbang(jurnalId) {
  const s = await queryOne('SELECT SUM(debit) AS d, SUM(kredit) AS k FROM jurnal_detail WHERE jurnal_id = ?', [jurnalId]);
  assert.equal(sen(s.d), sen(s.k), `jurnal #${jurnalId} tidak seimbang`);
  assert.ok(sen(s.d) > 0);
}
const piutang = (tagihanId, porsi) => queryOne('SELECT * FROM piutang WHERE tagihan_id = ? AND porsi = ?', [tagihanId, porsi]);

after(async () => {
  if (dbOk) {
    try {
      for (const id of ids.invoice) await api('POST', `/kontrak/invoice/${id}/batal`).catch(() => {});
      const tg = ids.tagihan.length ? ids.tagihan : [0];
      const bayar = (await query('SELECT id FROM pembayaran WHERE tagihan_id IN (?)', [tg])).map((r) => r.id);
      const by = bayar.length ? bayar : [0];
      const asetIds = ids.aset.length ? ids.aset : [0];
      const pen = (await query('SELECT DISTINCT jurnal_id FROM aset_penyusutan WHERE aset_id IN (?) AND jurnal_id IS NOT NULL', [asetIds])).map((r) => r.jurnal_id);
      const asal = (await query(
        `SELECT id FROM jurnal WHERE (sumber = 'TAGIHAN_FINAL' AND ref_id IN (?)) OR (sumber = 'PEMBAYARAN' AND ref_id IN (?))
            OR (sumber = 'KLAIM' AND ref_id IN (?)) OR (sumber IN ('ASET_PEROLEHAN') AND ref_id IN (?)) OR id IN (?)`,
        [tg, by, ids.jurnalExtra.length ? ids.jurnalExtra : [0], asetIds, pen.length ? pen : [0]],
      )).map((r) => r.id);
      const semua = asal.length ? (await query('SELECT id FROM jurnal WHERE id IN (?) OR jurnal_asal_id IN (?)', [asal, asal])).map((r) => r.id) : [];
      await query('DELETE FROM piutang_pembayaran WHERE pembayaran_id IN (?) OR piutang_id IN (SELECT id FROM piutang WHERE tagihan_id IN (?))', [by, tg]);
      await query('DELETE FROM piutang WHERE tagihan_id IN (?)', [tg]);
      // Posting penyusutan per BULAN membuat baris untuk SEMUA aset aktif (bukan hanya aset uji) → hapus juga
      // baris aset lain yang menunjuk jurnal uji; dulu tertinggal yatim & menabrak run berikutnya (uq_penyusutan).
      await query('DELETE FROM aset_penyusutan WHERE aset_id IN (?) OR jurnal_id IN (?)', [asetIds, semua.length ? semua : [0]]);
      if (semua.length) {
        await query('UPDATE jurnal SET jurnal_asal_id = NULL WHERE id IN (?)', [semua]);
        await query('UPDATE aset_tetap SET jurnal_perolehan_id = NULL WHERE id IN (?)', [asetIds]);
        await query('DELETE FROM jurnal_detail WHERE jurnal_id IN (?)', [semua]);
        await query('DELETE FROM jurnal WHERE id IN (?)', [semua]);
      }
      await query("DELETE FROM akuntansi_posting_gagal WHERE (sumber IN ('TAGIHAN_FINAL') AND ref_id IN (?)) OR (sumber LIKE 'PEMBAYARAN%' AND ref_id IN (?))", [tg, by]);
      await query('DELETE FROM aset_tetap WHERE id IN (?)', [asetIds]);
      await query('DELETE FROM invoice_penjamin_item WHERE tagihan_id IN (?)', [tg]);
      await query('DELETE FROM pembayaran WHERE tagihan_id IN (?)', [tg]);
      await query('DELETE FROM tagihan_kontrak WHERE tagihan_id IN (?)', [tg]);
      await query('DELETE FROM tagihan_item WHERE tagihan_id IN (?)', [tg]);
      await query('DELETE FROM tagihan WHERE id IN (?)', [tg]);
      if (ids.kunjungan.length) await query('DELETE FROM kunjungan WHERE id IN (?)', [ids.kunjungan]);
    } catch (err) {
      console.error('[bersih audit-keuangan]', err.message);
    }
  }
  server?.close();
  await pool.end();
});

test('E2E: pembulatan rupiah + diskon setelah final → jurnal & piutang disusun ulang, bayar → piutang LUNAS; batal manual & batal bayar konsisten', opts, async () => {
  await siapkan();
  // 10.000 + 0,5 × 1.001 = 10.500,50 → kasir menagih Rp10.501
  const id = await tagihanUji('UMUM', [{ qty: 1, harga: 10000 }, { qty: 0.5, harga: 1001 }]);
  okData(await api('POST', `/billing/tagihan/${id}/final`));
  const j1 = await tunggu(() => jurnalAktif('TAGIHAN_FINAL', 'tagihan', id));
  assert.ok(j1, 'jurnal tagihan final terbentuk');
  await assertSeimbang(j1.id);
  assert.equal(sen((await piutang(id, 'PASIEN')).nominal), sen(10501), 'piutang pasien = nilai yang ditagih kasir');

  // Diskon diubah setelah final → jurnal lama dibalik, jurnal baru dibuat, piutang ikut berubah.
  okData(await api('PATCH', `/billing/tagihan/${id}/diskon`, { diskon: 501, alasan: 'uji audit' }));
  const j2 = await tunggu(async () => {
    const j = await jurnalAktif('TAGIHAN_FINAL', 'tagihan', id);
    return j && j.id !== j1.id ? j : null;
  });
  assert.ok(j2, 'jurnal tagihan disusun ulang setelah diskon berubah');
  await assertSeimbang(j2.id);
  assert.equal((await queryOne('SELECT status FROM jurnal WHERE id = ?', [j1.id])).status, 'DIBATALKAN');
  const pemb = await queryOne("SELECT id FROM jurnal WHERE sumber = 'PEMBALIK' AND ref_id = ?", [j1.id]);
  assert.ok(pemb, 'jurnal pembalik dibuat');
  await assertSeimbang(pemb.id);
  assert.equal(sen((await piutang(id, 'PASIEN')).nominal), sen(10000));

  const t = okData(await api('GET', `/billing/tagihan/${id}`));
  assert.equal(t.sisa, 10000);
  const b = okData(await api('POST', `/billing/tagihan/${id}/bayar`, { metode: 'TUNAI', jumlah: 10000, uang_diterima: 10000 }));
  assert.equal(b.status, 'LUNAS');
  const jb = await tunggu(() => jurnalAktif('PEMBAYARAN', 'pembayaran', b.pembayaran_id));
  assert.ok(jb);
  await assertSeimbang(jb.id);
  const p1 = await tunggu(async () => {
    const p = await piutang(id, 'PASIEN');
    return p.status === 'LUNAS' ? p : null;
  });
  assert.ok(p1, 'piutang pasien LUNAS tepat (tanpa sisa pecahan)');
  assert.equal(sen(p1.sisa), 0);

  // Jurnal pembayaran dibatalkan manual lalu diposting ulang → kartu piutang tidak dobel.
  okData(await api('POST', `/akuntansi/jurnal/${jb.id}/batal`, { alasan: 'uji posting ulang' }));
  const { postPembayaran } = await import('../src/modules/akuntansi/posting.js');
  assert.equal(await postPembayaran(b.pembayaran_id), 'POSTED');
  const p2 = await piutang(id, 'PASIEN');
  assert.equal(sen(p2.terbayar), sen(10000), 'terbayar tidak dobel');
  assert.equal((await query('SELECT id FROM piutang_pembayaran WHERE pembayaran_id = ?', [b.pembayaran_id])).length, 1);

  // Pembayaran dibatalkan kasir → jurnal pembayaran dibalik & piutang dipulihkan.
  okData(await api('POST', `/billing/pembayaran/${b.pembayaran_id}/batal`, { alasan: 'uji batal' }));
  const p3 = await tunggu(async () => {
    const p = await piutang(id, 'PASIEN');
    return sen(p.terbayar) === 0 ? p : null;
  });
  assert.ok(p3, 'piutang dipulihkan setelah pembayaran batal');
  assert.equal(p3.status, 'TERBUKA');
  assert.equal(await jurnalAktif('PEMBAYARAN', 'pembayaran', b.pembayaran_id), null);
});

test('E2E: tanggungan penjamin terkunci bila sudah masuk invoice; invoice memakai kontrak penjamin', opts, async () => {
  await siapkan();
  const id = await tagihanUji('ASURANSI', [{ qty: 1, harga: 50000 }]);
  const tg = await queryOne('SELECT penjamin_id FROM tagihan WHERE id = ?', [id]);
  okData(await api('POST', `/billing/tagihan/${id}/final`));
  const t = okData(await api('GET', `/billing/tagihan/${id}`));
  if (t.ditanggung === 0) okData(await api('PATCH', `/billing/tagihan/${id}/penjamin`, { ditanggung: 30000 }));
  const hariIni = (await queryOne('SELECT DATE_FORMAT(CURDATE(), "%Y-%m-%d") AS d')).d;
  const inv = okData(await api('POST', '/kontrak/invoice', { penjamin_id: tg.penjamin_id, dari: hariIni, sampai: hariIni }));
  ids.invoice.push(inv.id);
  assert.ok(inv.items.some((it) => it.tagihan_id === id));
  const k = await queryOne(
    'SELECT id FROM kontrak_penjamin WHERE penjamin_id = ? AND deleted_at IS NULL AND CURDATE() BETWEEN berlaku_mulai AND berlaku_sampai ORDER BY aktif DESC, berlaku_mulai DESC LIMIT 1',
    [tg.penjamin_id],
  );
  assert.equal(inv.kontrak_id ?? null, k?.id ?? null, 'invoice terhubung ke kontrak penjamin yang berlaku');
  const r = await api('PATCH', `/billing/tagihan/${id}/penjamin`, { ditanggung: 1000 });
  assert.equal(r.status, 409, 'tanggungan tidak bisa diubah setelah di-invoice');
  const rb = await api('POST', `/billing/tagihan/${id}/buka`, { alasan: 'uji buka' });
  assert.equal(rb.status, 409, 'tagihan ter-invoice tidak bisa dibuka kembali');
  okData(await api('POST', `/kontrak/invoice/${inv.id}/batal`));
  ids.invoice = ids.invoice.filter((x) => x !== inv.id);
});

test('E2E: pelunasan klaim BPJS memakai tanggal bayar & mencatat selisih klaim', opts, async () => {
  await siapkan();
  const id = await tagihanUji('BPJS', [{ qty: 1, harga: 200000 }]);
  okData(await api('POST', `/billing/tagihan/${id}/final`));
  okData(await api('PATCH', `/billing/tagihan/${id}/penjamin`, { ditanggung: 200000 }));
  const pt = await tunggu(async () => {
    const p = await piutang(id, 'PENJAMIN');
    return p && sen(p.nominal) === sen(200000) ? p : null;
  });
  assert.ok(pt, 'piutang BPJS terbentuk setelah tanggungan diisi pada tagihan FINAL');
  const klaimId = 900_000_000 + Number(T.slice(-6));
  ids.jurnalExtra.push(klaimId);
  const { postKlaimStatus } = await import('../src/modules/akuntansi/posting.js');
  const tanggal = (await queryOne("SELECT DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 1 DAY), '%Y-%m-%d') AS d")).d;
  assert.equal(await postKlaimStatus({ klaimId, status: 'DIBAYAR', nominal: 180000, tagihanId: id, tanggal }), 'POSTED');
  const j = await queryOne("SELECT * FROM jurnal WHERE sumber = 'KLAIM' AND ref_tipe = 'klaim:DIBAYAR' AND ref_id = ?", [klaimId]);
  assert.equal(String(j.tanggal).slice(0, 10), tanggal, 'jurnal pelunasan bertanggal bayar');
  await assertSeimbang(j.id);
  const p = await piutang(id, 'PENJAMIN');
  assert.equal(p.status, 'LUNAS');
  assert.equal(sen(p.terbayar), sen(180000));
  assert.equal(sen(p.dihapus), sen(20000));
});

test('E2E: penyusutan yang jurnalnya dibatalkan dapat diposting ulang', opts, async () => {
  await siapkan();
  const tahun = 2080 + (Date.now() % 9);
  const a = okData(await api('POST', '/akuntansi/aset', { kode: `${T}-A`, nama: 'ALAT UJI AUDIT', kelompok: 'ALAT_MEDIS', tanggal_perolehan: `${tahun}-01-10`, harga_perolehan: 1_200_000, umur_bulan: 12 }));
  ids.aset.push(a.id);
  const r1 = okData(await api('POST', '/akuntansi/aset/penyusutan', { tahun, bulan: 1 }));
  assert.ok(r1.jurnal, 'penyusutan Januari diposting');
  await assertSeimbang(r1.jurnal.id);
  ids.jurnalExtra.push(r1.jurnal.id);
  okData(await api('POST', `/akuntansi/jurnal/${r1.jurnal.id}/batal`, { alasan: 'uji ulang penyusutan' }));
  const prev = okData(await api('GET', `/akuntansi/aset/penyusutan?tahun=${tahun}&bulan=1`));
  assert.ok(prev.baris.some((b) => b.aset_id === a.id && !b.sudah), 'setelah jurnal dibatalkan → belum diposting');
  const r2 = okData(await api('POST', '/akuntansi/aset/penyusutan', { tahun, bulan: 1 }));
  assert.ok(r2.jurnal && r2.jurnal.id !== r1.jurnal.id, 'diposting ulang dengan jurnal baru');
  ids.jurnalExtra.push(r2.jurnal.id);
  await assertSeimbang(r2.jurnal.id);
  const rows = await query('SELECT * FROM aset_penyusutan WHERE aset_id = ?', [a.id]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].jurnal_id, r2.jurnal.id);
});

test('E2E: hapus via DELETE tanpa body & rekonsiliasi tanpa rekening → 4xx jelas, bukan 500', opts, async () => {
  await siapkan();
  const r = await api('GET', '/akuntansi/rekonsiliasi');
  assert.equal(r.status, 400);
  const d = await fetch(`${base}/akuntansi/pemetaan/999999999`, { method: 'DELETE', headers: { Cookie: cookie, 'X-Requested-With': 'simrs' } });
  assert.equal(d.status, 404);
});
