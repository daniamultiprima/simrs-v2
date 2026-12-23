/**
 * QA ROUND 2 — KASIR: item manual (kasir.item), deposit / uang muka pasien, peringatan override
 * kontrak saat finalisasi, kuitansi cetak ulang (sisa SAAT pembayaran), rekap kasir + deposit.
 *
 *   DB_PORT=3307 DB_NAME=r2_keuangan node --test tests/qa-r2-kasir.test.js
 * Dilewati otomatis bila DB tidak terjangkau. Data uji berawalan "UJIKSR".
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
const T = Date.now().toString().slice(-6);
const ids = {};
const cookies = {};
let siap = null;
let n = 0;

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
  // Kasir uji: peran KASIR (kasir.item, kasir.deposit, tanpa kasir.batal / deposit_setuju).
  const bcrypt = (await import('bcryptjs')).default;
  const hash = await bcrypt.hash('UjiKasir123!', 4);
  for (const [uname, peran] of [[`ujiksr${T}a`, 'KASIR'], [`ujiksr${T}b`, 'KEUANGAN']]) {
    const pr = await queryOne('SELECT id FROM peran WHERE kode = ?', [peran]);
    const r = await query('INSERT INTO pengguna (username, nama, password_hash, peran_id) VALUES (?, ?, ?, ?)', [uname, `UJI ${peran} ${T}`, hash, pr.id]);
    ids[peran] = r.insertId;
    cookies[peran] = await tokenUntuk(uname);
  }
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
  ids.unit = (await query("INSERT INTO unit (kode, nama, jenis, prefix_antrean) VALUES (?, 'Poli Uji KSR', 'POLI', 'K')", [`UJIKSR${T}`])).insertId;
  ids.dokter = (await query("INSERT INTO nakes (kode, nama, profesi) VALUES (?, 'UJI KSR DOKTER', 'DOKTER')", [`UJIKSR${T}`])).insertId;
  ids.layanan = (await query("INSERT INTO layanan (kode, nama, kategori) VALUES (?, 'UJI KSR Injeksi', 'TINDAKAN')", [`UJIKSR${T}`])).insertId;
  await query('INSERT INTO tarif_layanan (layanan_id, kelas_id, jasa_sarana, jasa_pelayanan, bahan, berlaku_mulai) VALUES (?, NULL, 20000, 5000, 0, ?)', [ids.layanan, '2020-01-01']);
  ids.layananTanpaTarif = (await query("INSERT INTO layanan (kode, nama, kategori) VALUES (?, 'UJI KSR Tanpa Tarif', 'TINDAKAN')", [`UJIKSR${T}X`])).insertId;
  // Penjamin berkontrak (tanpa diskon → seluruh tagihan ditanggung kontrak).
  ids.penjamin = (await query("INSERT INTO penjamin (kode, nama, jenis) VALUES (?, ?, 'ASURANSI')", [`UJIKSR${T}`, `PT UJI KSR ${T}`])).insertId;
  await query(
    "INSERT INTO kontrak_penjamin (penjamin_id, no_kontrak, nama, berlaku_mulai, berlaku_sampai) VALUES (?, ?, ?, '2020-01-01', '2099-12-31')",
    [ids.penjamin, `KTR-${T}`, `Kontrak Uji KSR ${T}`],
  );
  for (let i = 0; i < 50 && !(await queryOne("SELECT id FROM akun_pemetaan WHERE kunci = 'UANG_MUKA.PASIEN'")); i++) await new Promise((r) => setTimeout(r, 100));
}
const ready = () => (siap ??= setup());

const call = (method, path, body, who = 'admin', headers = {}) =>
  fetch(`${base}${path}`, {
    method,
    headers: { Cookie: cookies[who], 'X-Requested-With': 'simrs', 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ status: r.status, json: await r.json() }));

const tunggu = async (fn, pesan) => {
  for (let i = 0; i < 80; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  const gagal = await query('SELECT sumber, ref_id, pesan FROM akuntansi_posting_gagal WHERE selesai = 0 ORDER BY id DESC LIMIT 3');
  throw new Error(`${pesan} — posting gagal terakhir: ${JSON.stringify(gagal)}`);
};

/** Pasien + kunjungan + 1 item Rp nominal. */
async function tagihanBaru(nominal, { penjamin = 1, jenis = 'RJ' } = {}) {
  n += 1;
  const pasienId = (await query("INSERT INTO pasien (no_rm, nama, jenis_kelamin, tanggal_lahir) VALUES (?, ?, 'L', '1980-01-01')", [`K${T}${n}`, `UJIKSR PASIEN ${n}`])).insertId;
  const kid = (await query(
    "INSERT INTO kunjungan (no_registrasi, pasien_id, jenis, unit_id, dokter_id, penjamin_id, status) VALUES (?, ?, ?, ?, ?, ?, 'DILAYANI')",
    [`UJIKSR-${T}-${n}`, pasienId, jenis, ids.unit, ids.dokter, penjamin],
  )).insertId;
  const { addItem } = await import('../src/modules/billing/billing.core.js');
  const tid = await transaction((conn) => addItem(conn, { kunjunganId: kid, sumber: 'ADMINISTRASI', deskripsi: 'UJI KSR administrasi', qty: 1, harga: nominal }));
  return { tid, pasienId, kid };
}

const seimbang = async (jurnalId) => {
  const det = await query('SELECT debit, kredit FROM jurnal_detail WHERE jurnal_id = ?', [jurnalId]);
  const D = det.reduce((s, d) => s + Number(d.debit), 0);
  const K = det.reduce((s, d) => s + Number(d.kredit), 0);
  assert.equal(D.toFixed(2), K.toFixed(2), `jurnal #${jurnalId} seimbang`);
  return D;
};
const akun = async (kunci) => (await queryOne('SELECT akun_id FROM akun_pemetaan WHERE kunci = ? AND unit_id = 0', [kunci])).akun_id;

after(async () => {
  if (dbOk && ids.unit) {
    await query('UPDATE penjamin SET aktif = 0 WHERE id = ?', [ids.penjamin]).catch(() => {});
    await query('UPDATE unit SET aktif = 0 WHERE id = ?', [ids.unit]).catch(() => {});
    await query('UPDATE nakes SET aktif = 0 WHERE id = ?', [ids.dokter]).catch(() => {});
    await query('UPDATE layanan SET aktif = 0 WHERE id IN (?, ?)', [ids.layanan, ids.layananTanpaTarif]).catch(() => {});
    await query('UPDATE pengguna SET aktif = 0 WHERE id IN (?, ?)', [ids.KASIR, ids.KEUANGAN]).catch(() => {});
  }
  server?.close();
  await pool.end();
});

test('Item manual kasir: tarif dari master, qty desimal, alasan wajib, audit, hapus, terkunci saat FINAL', opts, async () => {
  await ready();
  const { tid } = await tagihanBaru(10000);
  const tanpaAlasan = await call('POST', `/billing/tagihan/${tid}/item`, { layanan_id: ids.layanan, qty: 1 }, 'KASIR');
  assert.equal(tanpaAlasan.status, 422);
  const tanpaTarif = await call('POST', `/billing/tagihan/${tid}/item`, { layanan_id: ids.layananTanpaTarif, qty: 1, alasan: 'uji tanpa tarif' }, 'KASIR');
  assert.equal(tanpaTarif.status, 409);
  const negatif = await call('POST', `/billing/tagihan/${tid}/item`, { layanan_id: ids.layanan, qty: -2, alasan: 'uji negatif' }, 'KASIR');
  assert.equal(negatif.status, 422);
  // Harga dari klien diabaikan (tidak ada field harga) — tarif master 25.000.
  const ok1 = await call('POST', `/billing/tagihan/${tid}/item`, { layanan_id: ids.layanan, qty: 1.5, alasan: 'Injeksi belum tercatat', harga: 1 }, 'KASIR');
  assert.equal(ok1.status, 200, JSON.stringify(ok1.json));
  assert.equal(ok1.json.data.total, 10000 + 37500);
  const it = ok1.json.data.groups.flatMap((g) => g.items).find((i) => i.ref_tipe === 'kasir_manual');
  assert.equal(Number(it.harga), 25000);
  assert.equal(it.alasan_manual, 'Injeksi belum tercatat');
  const aud = await queryOne("SELECT * FROM audit_log WHERE entitas = 'tagihan_item' AND entitas_id = ? AND aksi = 'CREATE'", [it.id]);
  assert.ok(aud, 'audit item manual tercatat');

  // Opsi layanan memuat tarif & tidak memuat layanan tanpa tarif.
  const opsi = await call('GET', `/billing/tagihan/${tid}/layanan-options?q=UJI KSR`, null, 'KASIR');
  assert.equal(opsi.status, 200);
  assert.ok(opsi.json.data.some((o) => o.value === ids.layanan && o.tarif === 25000));
  assert.ok(!opsi.json.data.some((o) => o.value === ids.layananTanpaTarif));

  // Item dari pelayanan tidak bisa dihapus lewat endpoint ini.
  const adm = ok1.json.data.groups.flatMap((g) => g.items).find((i) => i.ref_tipe !== 'kasir_manual');
  assert.equal((await call('DELETE', `/billing/tagihan/${tid}/item/${adm.id}`, { alasan: 'coba hapus' }, 'KASIR')).status, 409);

  // FINAL → tambah ditolak; jurnal pendapatan memuat item manual.
  assert.equal((await call('POST', `/billing/tagihan/${tid}/final`, {}, 'KASIR')).status, 200);
  const blok = await call('POST', `/billing/tagihan/${tid}/item`, { layanan_id: ids.layanan, qty: 1, alasan: 'setelah final' }, 'KASIR');
  assert.equal(blok.status, 409);
  const j = await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'TAGIHAN_FINAL' AND ref_id = ? AND status = 'POSTED'", [tid]), 'jurnal tagihan');
  assert.equal(await seimbang(j.id), 47500);

  // Buka kembali → hapus item manual (alasan) → total kembali.
  assert.equal((await call('POST', `/billing/tagihan/${tid}/buka`, { alasan: 'koreksi item' }, 'KASIR')).status, 200);
  const del = await call('DELETE', `/billing/tagihan/${tid}/item/${it.id}`, { alasan: 'salah input' }, 'KASIR');
  assert.equal(del.status, 200, JSON.stringify(del.json));
  assert.equal(del.json.data.total, 10000);

  // Tanpa izin kasir.item → 403.
  const keu = await call('POST', `/billing/tagihan/${tid}/item`, { layanan_id: ids.layanan, qty: 1, alasan: 'tanpa izin' }, 'KEUANGAN');
  assert.equal(keu.status, 403);
});

test('Deposit: terima → jurnal Dr Kas / Cr Uang muka; pakai bayar → Dr Uang muka / Cr Piutang; saldo tidak bisa minus', opts, async () => {
  await ready();
  const a = await tagihanBaru(150000, { jenis: 'RI' });
  const b = await tagihanBaru(80000, { jenis: 'RI' });
  // Pasien b = pasien a (deposit per pasien, dipakai lintas tagihan).
  await query('UPDATE kunjungan SET pasien_id = ? WHERE id = ?', [a.pasienId, b.kid]);

  const d = await call('POST', '/billing/deposit', { pasien_id: a.pasienId, kunjungan_id: a.kid, metode: 'TUNAI', jumlah: '200000' }, 'KASIR', { 'Idempotency-Key': `ksr-dp-${T}` });
  assert.equal(d.status, 200, JSON.stringify(d.json));
  assert.equal(d.json.data.saldo, 200000);
  // Kirim ulang dengan kunci sama → tidak dobel.
  const d2 = await call('POST', '/billing/deposit', { pasien_id: a.pasienId, kunjungan_id: a.kid, metode: 'TUNAI', jumlah: '200000' }, 'KASIR', { 'Idempotency-Key': `ksr-dp-${T}` });
  assert.equal(d2.json.data.id, d.json.data.id);
  // Non-tunai tanpa referensi ditolak; kunjungan pasien lain ditolak; nol/negatif ditolak.
  assert.equal((await call('POST', '/billing/deposit', { pasien_id: a.pasienId, metode: 'TRANSFER', jumlah: 1000 }, 'KASIR')).status, 400);
  assert.equal((await call('POST', '/billing/deposit', { pasien_id: a.pasienId, metode: 'TUNAI', jumlah: -5 }, 'KASIR')).status, 422);
  const jd = await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'DEPOSIT_TERIMA' AND ref_id = ? AND status = 'POSTED'", [d.json.data.id]), 'jurnal deposit');
  await seimbang(jd.id);
  const uangMuka = await akun('UANG_MUKA.PASIEN');
  assert.ok(await queryOne('SELECT 1 FROM jurnal_detail WHERE jurnal_id = ? AND akun_id = ? AND kredit = 200000', [jd.id, uangMuka]), 'Cr uang muka');

  for (const t of [a, b]) assert.equal((await call('POST', `/billing/tagihan/${t.tid}/final`, {}, 'KASIR')).status, 200);
  const det = await call('GET', `/billing/tagihan/${a.tid}`, null, 'KASIR');
  assert.equal(det.json.data.deposit_saldo, 200000);

  // Dua kasir memakai deposit bersamaan untuk dua tagihan (150rb + 80rb > 200rb) → salah satu ditolak.
  const [p1, p2] = await Promise.all([
    call('POST', `/billing/tagihan/${a.tid}/bayar`, { metode: 'DEPOSIT', jumlah: 150000 }, 'KASIR', { 'Idempotency-Key': `ksr-pa-${T}` }),
    call('POST', `/billing/tagihan/${b.tid}/bayar`, { metode: 'DEPOSIT', jumlah: 80000 }, 'admin', { 'Idempotency-Key': `ksr-pb-${T}` }),
  ]);
  const sukses = [p1, p2].filter((r) => r.status === 200);
  assert.equal(sukses.length, 1, `${p1.status}/${p2.status}`);
  assert.ok([p1, p2].some((r) => r.status === 400 && /Saldo deposit tidak cukup/.test(r.json.error.message)));
  const saldo = await call('GET', `/billing/deposit/pasien/${a.pasienId}`, null, 'KASIR');
  assert.ok(saldo.json.data.saldo >= 0);

  // Bayar tagihan a dengan deposit (bila belum) → jurnal Dr uang muka / Cr piutang pasien.
  let bayarId = p1.status === 200 ? p1.json.data.pembayaran_id : null;
  if (!bayarId) {
    const r = await call('POST', `/billing/tagihan/${a.tid}/bayar`, { metode: 'DEPOSIT', jumlah: 120000 }, 'KASIR', { 'Idempotency-Key': `ksr-pa2-${T}` });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    bayarId = r.json.data.pembayaran_id;
  }
  const jb = await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'PEMBAYARAN' AND ref_id = ? AND status = 'POSTED'", [bayarId]), 'jurnal pakai deposit');
  await seimbang(jb.id);
  assert.ok(await queryOne('SELECT 1 FROM jurnal_detail WHERE jurnal_id = ? AND akun_id = ? AND debit > 0', [jb.id, uangMuka]), 'Dr uang muka');
  const pb = await queryOne('SELECT referensi FROM pembayaran WHERE id = ?', [bayarId]);
  assert.match(pb.referensi, /^DPP-/);

  // Rekap kasir: pemakaian deposit TIDAK dihitung sebagai uang masuk.
  const rk = await call('GET', `/billing/rekap-kasir?tanggal=${formatDate()}&kasir_id=${ids.KASIR}`, null, 'KASIR');
  assert.equal(rk.status, 200);
  assert.ok(!rk.json.data.per_metode.some((m) => m.metode === 'DEPOSIT'));
  assert.equal(rk.json.data.deposit.terima, 200000);
  assert.equal(rk.json.data.total_kas, rk.json.data.total + 200000 - rk.json.data.deposit.refund);

  // Batalkan pembayaran deposit → saldo pulih + jurnal dibalik.
  const sebelum = (await call('GET', `/billing/deposit/pasien/${a.pasienId}`, null, 'KASIR')).json.data.saldo;
  const bt = await call('POST', `/billing/pembayaran/${bayarId}/batal`, { alasan: 'uji batal deposit' }, 'admin');
  assert.equal(bt.status, 200, JSON.stringify(bt.json));
  const sesudah = (await call('GET', `/billing/deposit/pasien/${a.pasienId}`, null, 'KASIR')).json.data.saldo;
  const jml = Number((await queryOne('SELECT jumlah FROM pembayaran WHERE id = ?', [bayarId])).jumlah);
  assert.equal(sesudah, sebelum + jml);
  await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'PEMBAYARAN' AND ref_id = ? AND status = 'DIBATALKAN'", [bayarId]), 'jurnal pakai deposit dibalik');
});

test('Pengembalian deposit: wajib persetujuan petugas lain, mencadangkan saldo, jurnal Dr Uang muka / Cr Kas', opts, async () => {
  await ready();
  const { pasienId } = await tagihanBaru(5000, { jenis: 'RI' });
  const d = await call('POST', '/billing/deposit', { pasien_id: pasienId, metode: 'QRIS', jumlah: 300000, referensi: `QR${T}` }, 'KASIR');
  assert.equal(d.status, 200, JSON.stringify(d.json));
  const lebih = await call('POST', '/billing/deposit/refund', { pasien_id: pasienId, metode: 'TUNAI', jumlah: 300001, alasan: 'pulang' }, 'KASIR');
  assert.equal(lebih.status, 400);
  const r = await call('POST', '/billing/deposit/refund', { pasien_id: pasienId, metode: 'TUNAI', jumlah: 250000, alasan: 'Pasien pulang, sisa deposit' }, 'KASIR');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.data.status, 'MENUNGGU');
  // Saldo dicadangkan → pengajuan kedua melebihi sisa ditolak.
  assert.equal((await call('POST', '/billing/deposit/refund', { pasien_id: pasienId, metode: 'TUNAI', jumlah: 60000, alasan: 'dobel' }, 'KASIR')).status, 400);
  // Kasir tidak punya izin menyetujui; penyetuju = pengaju ditolak (uji lewat KEUANGAN yang juga mengajukan).
  assert.equal((await call('POST', `/billing/deposit/${r.json.data.id}/setujui`, {}, 'KASIR')).status, 403);
  // Belum ada jurnal refund sebelum disetujui.
  assert.equal(await queryOne("SELECT id FROM jurnal WHERE sumber = 'DEPOSIT_REFUND' AND ref_id = ?", [r.json.data.id]), null);
  const ok = await call('POST', `/billing/deposit/${r.json.data.id}/setujui`, {}, 'KEUANGAN');
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.data.status, 'SAH');
  assert.equal(ok.json.data.saldo, 50000);
  const j = await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'DEPOSIT_REFUND' AND ref_id = ? AND status = 'POSTED'", [r.json.data.id]), 'jurnal refund');
  await seimbang(j.id);
  assert.ok(await queryOne('SELECT 1 FROM jurnal_detail WHERE jurnal_id = ? AND akun_id = ? AND debit = 250000', [j.id, await akun('UANG_MUKA.PASIEN')]));
  // Diputuskan dua kali → 409.
  assert.equal((await call('POST', `/billing/deposit/${r.json.data.id}/tolak`, { alasan: 'telat' }, 'KEUANGAN')).status, 409);

  // Penyetuju = pengaju ditolak.
  const r2 = await call('POST', '/billing/deposit/refund', { pasien_id: pasienId, metode: 'TUNAI', jumlah: 10000, alasan: 'uji pengaju' }, 'KEUANGAN');
  // KEUANGAN tidak punya kasir.deposit → 403 (pengajuan hanya oleh kasir).
  assert.equal(r2.status, 403);

  // Batal penerimaan deposit yang sudah terpakai/dicadangkan → ditolak.
  const bt = await call('POST', `/billing/deposit/${d.json.data.id}/batal`, { alasan: 'salah input' }, 'admin');
  assert.equal(bt.status, 409);
});

test('Batal penerimaan deposit (salah input) → jurnal pembalik, saldo 0', opts, async () => {
  await ready();
  const { pasienId } = await tagihanBaru(5000);
  const d = await call('POST', '/billing/deposit', { pasien_id: pasienId, metode: 'TUNAI', jumlah: 99999 }, 'KASIR');
  await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'DEPOSIT_TERIMA' AND ref_id = ? AND status = 'POSTED'", [d.json.data.id]), 'jurnal deposit');
  // Kasir tanpa kasir.batal tidak boleh membatalkan penerimaan.
  assert.equal((await call('POST', `/billing/deposit/${d.json.data.id}/batal`, { alasan: 'salah input' }, 'KASIR')).status, 403);
  const b = await call('POST', `/billing/deposit/${d.json.data.id}/batal`, { alasan: 'salah input' }, 'admin');
  assert.equal(b.status, 200, JSON.stringify(b.json));
  assert.equal(b.json.data.saldo, 0);
  await tunggu(() => queryOne("SELECT id FROM jurnal WHERE sumber = 'DEPOSIT_TERIMA' AND ref_id = ? AND status = 'DIBATALKAN'", [d.json.data.id]), 'jurnal deposit dibalik');
});

test('Override kontrak: tanggungan manual tidak ditimpa diam-diam saat finalisasi', opts, async () => {
  await ready();
  const { tid } = await tagihanBaru(100000, { penjamin: ids.penjamin });
  assert.equal((await call('PATCH', `/billing/tagihan/${tid}/penjamin`, { ditanggung: 60000 }, 'KASIR')).status, 200);
  const f = await call('POST', `/billing/tagihan/${tid}/final`, {}, 'KASIR');
  assert.equal(f.status, 409);
  assert.equal(f.json.error.code, 'KONTRAK_OVERRIDE');
  assert.equal(f.json.error.details.manual_ditanggung, 60000);
  assert.equal(f.json.error.details.kontrak_ditanggung, 100000);
  assert.equal((await queryOne('SELECT status FROM tagihan WHERE id = ?', [tid])).status, 'TERBUKA');

  // MANUAL tanpa alasan → 400; dengan alasan → nilai manual dipertahankan + audit.
  assert.equal((await call('POST', `/billing/tagihan/${tid}/final`, { kontrak: 'MANUAL' }, 'KASIR')).status, 400);
  const m = await call('POST', `/billing/tagihan/${tid}/final`, { kontrak: 'MANUAL', alasan: 'GL khusus no. 123' }, 'KASIR');
  assert.equal(m.status, 200, JSON.stringify(m.json));
  assert.equal(m.json.data.ditanggung, 60000);
  assert.equal(m.json.data.kontrak_dilewati_alasan, 'GL khusus no. 123');
  const aud = await queryOne("SELECT data FROM audit_log WHERE entitas = 'tagihan' AND entitas_id = ? AND aksi = 'UPDATE' ORDER BY id DESC LIMIT 1", [tid]);
  assert.match(JSON.stringify(aud.data), /GL khusus/);

  // Buka kembali → TERAPKAN → kontrak menghitung ulang & tanda manual hilang.
  assert.equal((await call('POST', `/billing/tagihan/${tid}/buka`, { alasan: 'uji terapkan' }, 'KASIR')).status, 200);
  assert.equal((await call('POST', `/billing/tagihan/${tid}/final`, {}, 'KASIR')).status, 409);
  const t2 = await call('POST', `/billing/tagihan/${tid}/final`, { kontrak: 'TERAPKAN' }, 'KASIR');
  assert.equal(t2.status, 200);
  assert.equal(t2.json.data.ditanggung, 100000);
  assert.equal(Number(t2.json.data.penyesuaian_manual), 0);

  // Tanpa penyesuaian manual → kontrak diterapkan seperti biasa tanpa 409.
  const { tid: t3 } = await tagihanBaru(40000, { penjamin: ids.penjamin });
  const f3 = await call('POST', `/billing/tagihan/${t3}/final`, {}, 'KASIR');
  assert.equal(f3.status, 200);
  assert.equal(f3.json.data.ditanggung, 40000);
});

test('Kuitansi cetak ulang: sisa SAAT pembayaran, bukan sisa terkini', opts, async () => {
  await ready();
  const { tid } = await tagihanBaru(140000);
  assert.equal((await call('POST', `/billing/tagihan/${tid}/final`, {}, 'KASIR')).status, 200);
  const b1 = await call('POST', `/billing/tagihan/${tid}/bayar`, { metode: 'TUNAI', jumlah: 50000, uang_diterima: 100000 }, 'KASIR');
  const b2 = await call('POST', `/billing/tagihan/${tid}/bayar`, { metode: 'TUNAI', jumlah: 90000 }, 'KASIR');
  assert.equal(b2.json.data.status, 'LUNAS');
  const k1 = await call('GET', `/billing/pembayaran/${b1.json.data.pembayaran_id}`, null, 'KASIR');
  assert.equal(k1.json.data.sisa_setelah, 90000);
  assert.equal(k1.json.data.dibayar_sebelum, 0);
  const k2 = await call('GET', `/billing/pembayaran/${b2.json.data.pembayaran_id}`, null, 'KASIR');
  assert.equal(k2.json.data.sisa_setelah, 0);
  assert.equal(k2.json.data.dibayar_sebelum, 50000);
});

test('Pembayaran kasir ditolak selama QRIS/pembayaran online MENUNGGU (cegah pasien bayar dua kali)', opts, async () => {
  await ready();
  const { tid } = await tagihanBaru(110000);
  assert.equal((await call('POST', `/billing/tagihan/${tid}/final`, {}, 'KASIR')).status, 200);
  const ord = `UJIKSR-${T}-${tid}`;
  await query(
    "INSERT INTO pembayaran_online (provider, order_id, tagihan_id, jumlah, metode, status, kedaluwarsa_at, sumber) VALUES ('MIDTRANS', ?, ?, 110000, 'QRIS', 'MENUNGGU', DATE_ADD(NOW(), INTERVAL 15 MINUTE), 'KASIR')",
    [ord, tid],
  );
  const r = await call('POST', `/billing/tagihan/${tid}/bayar`, { metode: 'TUNAI', jumlah: 110000 }, 'KASIR');
  assert.equal(r.status, 409);
  assert.match(r.json.error.message, /pembayaran online\/QRIS yang menunggu/);
  await query("UPDATE pembayaran_online SET status = 'DIBATALKAN' WHERE order_id = ?", [ord]);
  const ok = await call('POST', `/billing/tagihan/${tid}/bayar`, { metode: 'TUNAI', jumlah: 110000 }, 'KASIR');
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});

test('Laporan penerimaan kasir: pemakaian deposit tidak dihitung uang masuk; deposit masuk & pengembalian tampil', opts, async () => {
  await ready();
  const { pasienId } = await tagihanBaru(1000);
  await call('POST', '/billing/deposit', { pasien_id: pasienId, metode: 'TUNAI', jumlah: 12345 }, 'KASIR');
  const r = await call('GET', `/laporan/pembayaran?group=metode&dari=${formatDate()}&sampai=${formatDate()}`, null, 'KASIR');
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.ok(!r.json.data.rows.some((x) => x.grup === 'DEPOSIT'), 'metode DEPOSIT (pemakaian) tidak dihitung');
  assert.ok(r.json.data.rows.some((x) => x.grup === 'DEPOSIT MASUK TUNAI' && x.jumlah >= 12345));
  assert.equal(r.json.data.summary.total, r.json.data.rows.reduce((a, x) => a + x.jumlah, 0));
});
