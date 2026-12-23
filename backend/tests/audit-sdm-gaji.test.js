/**
 * Uji audit SDM & penggajian:
 *   - Fungsi murni: payload posting gaji (bruto = neto + Σ potongan, kontrak postGaji),
 *     pemetaan scan presensi ke tanggal jadwal (shift malam).
 *   - E2E dalam proses (createApp().listen(0) + cookie JWT) terhadap DATABASE UJI:
 *     klaim lembur per periode (tidak dibayar dobel / tidak "hilang" saat kunci),
 *     jurnal gaji terposting seimbang termasuk potongan TETAP pegawai,
 *     pembatalan lembur yang sudah dihitung mengembalikan periode ke DRAFT,
 *     ubah % jasa pelayanan setelah dihitung → DRAFT, pemisahan tugas setelah input manual.
 *
 *   DB_PORT=3307 DB_NAME=<db uji> node --test tests/audit-sdm-gaji.test.js
 * Bagian E2E dilewati bila DB tidak terjangkau atau memakai port 3306 (DB kerja).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.NODE_ENV = 'test';
const { payloadPosting } = await import('../src/modules/penggajian/periode.js');
const { tanggalJadwalScan } = await import('../src/modules/sdm/presensi.js');
const { intervalShift } = await import('../src/modules/sdm/jadwal.logic.js');
const { pool, query, queryOne, pingDatabase } = await import('../src/db/pool.js');
const { env } = await import('../src/config/env.js');

let dbOk = Number(env.DB_PORT) !== 3306;
if (dbOk) {
  try {
    await pingDatabase();
    dbOk = Boolean(await queryOne("SELECT 1 AS ada FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'gaji_periode'"));
  } catch {
    dbOk = false;
  }
}
const opts = { skip: dbOk ? false : 'DB uji (bukan 3306) tidak tersedia' };

// ---------------------------------------------------------------------------
// Fungsi murni
// ---------------------------------------------------------------------------
test('payload gaji.diposting memenuhi kontrak postGaji: bruto = neto + Σ potongan (termasuk potongan tetap & PPh negatif)', () => {
  // 2 slip: potongan = PPh + BPJS Kes + JHT/JP + koperasi (komponen TETAP, bukan input manual)
  const t = { bruto: 18_000_000, neto: 16_741_000, pph21: -59_000, potongan: 1_259_000, kes_peg: 180_000, tk_peg: 538_000, kes_pr: 720_000, tk_pr: 1_000_000 };
  const p = payloadPosting(7, { tahun: 2026, bulan: 12, tanggal_bayar: '2026-12-25' }, t);
  const sen = (v) => Math.round(v * 100);
  assert.equal(sen(p.total_bruto), sen(p.neto) + sen(p.potongan.pph21) + sen(p.potongan.bpjs_kes) + sen(p.potongan.bpjs_tk) + sen(p.potongan.lain));
  assert.equal(p.potongan.lain, 1_259_000 + 59_000 - 180_000 - 538_000);
  assert.deepEqual(p.iuran_perusahaan, { bpjs_kes: 720_000, bpjs_tk: 1_000_000 });
  assert.equal(p.tanggal, '2026-12-25');
  assert.equal(p.label, 'Desember 2026');
  // nama lama tetap ada (kompatibilitas)
  assert.equal(p.total_neto, p.neto);
  assert.equal(p.potongan.bpjs_kes_pegawai, 180_000);
});

test('scan presensi dipetakan ke shift dengan batas terdekat (pulang shift malam tidak jatuh ke shift pagi)', () => {
  const iv = new Map([
    ['2026-11-04', intervalShift({ tanggal: '2026-11-04', jam_mulai: '21:00', jam_selesai: '07:00', is_libur: 0 })],
    ['2026-11-05', intervalShift({ tanggal: '2026-11-05', jam_mulai: '14:00', jam_selesai: '21:00', is_libur: 0 })],
  ]);
  // Pulang shift malam 07:20 → juga di jendela shift siang (mulai 14:00 − 3 jam? tidak) — tetap 04
  assert.equal(tanggalJadwalScan(new Date(2026, 10, 5, 7, 20), iv), '2026-11-04');
  // Masuk shift siang 13:50 → di jendela malam (s.d. 13:00)? tidak; → 05
  assert.equal(tanggalJadwalScan(new Date(2026, 10, 5, 13, 50), iv), '2026-11-05');
  // 12:30 masuk jendela keduanya (malam s.d. 13:00, siang dari 11:00) → yang batasnya terdekat = siang (14:00)
  assert.equal(tanggalJadwalScan(new Date(2026, 10, 5, 12, 30), iv), '2026-11-05');
  // Di luar semua jendela → null
  assert.equal(tanggalJadwalScan(new Date(2026, 10, 6, 9, 0), iv), null);
});

// ---------------------------------------------------------------------------
// E2E
// ---------------------------------------------------------------------------
let server;
let base;
let cookie;
const T = `TSG${Date.now().toString().slice(-6)}`;
const TAHUN = 2090 + (Date.now() % 9);
const ids = { pegawai: [], periode: [], lembur: [] };

after(async () => {
  if (dbOk) {
    try {
      const per = ids.periode.length ? ids.periode : [0];
      const jur = (await query("SELECT id FROM jurnal WHERE sumber = 'GAJI' AND ref_tipe = 'gaji_periode' AND ref_id IN (?)", [per])).map((r) => r.id);
      if (jur.length) {
        await query('DELETE FROM jurnal_detail WHERE jurnal_id IN (?)', [jur]);
        await query('DELETE FROM jurnal WHERE id IN (?)', [jur]);
      }
      await query("DELETE FROM akuntansi_posting_gagal WHERE sumber = 'GAJI' AND ref_id IN (?)", [per]);
      await query('UPDATE sdm_lembur SET periode_id = NULL WHERE periode_id IN (?)', [per]);
      if (ids.lembur.length) await query('DELETE FROM sdm_lembur WHERE id IN (?)', [ids.lembur]);
      await query('DELETE FROM gaji_periode WHERE id IN (?)', [per]);
      if (ids.pegawai.length) {
        await query('DELETE FROM gaji_komponen_pegawai WHERE pegawai_id IN (?)', [ids.pegawai]);
        await query('DELETE FROM sdm_pegawai WHERE id IN (?)', [ids.pegawai]);
      }
    } catch (err) {
      console.error('[bersih audit-sdm-gaji]', err.message);
    }
  }
  server?.close();
  await pool.end();
});

async function siapkan() {
  if (server) return;
  const { createApp } = await import('../src/app.js');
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

async function pegawaiUji() {
  const r = await query("INSERT INTO sdm_pegawai (nip, nama, jenis_kelamin, ptkp, tanggal_masuk) VALUES (?, 'PEGAWAI UJI GAJI', 'L', 'TK/0', '2020-01-01')", [`${T}-${ids.pegawai.length}`]);
  ids.pegawai.push(r.insertId);
  const k = Object.fromEntries((await query("SELECT kode, id FROM gaji_komponen WHERE kode IN ('GAPOK','POT_KOPERASI')")).map((x) => [x.kode, x.id]));
  await query('INSERT INTO gaji_komponen_pegawai (pegawai_id, komponen_id, nominal) VALUES (?, ?, 8000000), (?, ?, 150000)', [r.insertId, k.GAPOK, r.insertId, k.POT_KOPERASI]);
  return r.insertId;
}
async function lemburDisetujui(pegawaiId, tanggal, upah) {
  const r = await query(
    `INSERT INTO sdm_lembur (pegawai_id, tanggal, jam_mulai, jam_selesai, durasi_menit, jenis_hari, alasan, status, upah, pemohon_user_id, disetujui_at)
     VALUES (?, ?, CONCAT(?, ' 15:00:00'), CONCAT(?, ' 17:00:00'), 120, 'KERJA', 'uji', 'DISETUJUI', ?, 1, NOW())`,
    [pegawaiId, tanggal, tanggal, tanggal, upah],
  );
  ids.lembur.push(r.insertId);
  return r.insertId;
}
async function periodeBaru(bulan) {
  const r = okData(await api('POST', '/penggajian/periode', { tahun: TAHUN, bulan, tanggal_bayar: `${TAHUN}-${String(bulan).padStart(2, '0')}-25` }));
  ids.periode.push(r.id);
  return r.id;
}
const slipPegawai = (periodeId, pegawaiId) => queryOne('SELECT * FROM gaji_slip WHERE periode_id = ? AND pegawai_id = ?', [periodeId, pegawaiId]);
const itemLembur = (slipId) => queryOne("SELECT nominal FROM gaji_slip_item WHERE slip_id = ? AND komponen_kode = 'LEMBUR'", [slipId]);

test('E2E: lembur diklaim periode yang menghitungnya — tidak dobel di periode lain, tidak hilang saat kunci', opts, async () => {
  await siapkan();
  const peg = await pegawaiUji();
  const l1 = await lemburDisetujui(peg, `${TAHUN}-03-10`, 100000);
  const mar = await periodeBaru(3);
  okData(await api('POST', `/penggajian/periode/${mar}/hitung`));
  const sMar = await slipPegawai(mar, peg);
  assert.equal(Number((await itemLembur(sMar.id))?.nominal), 100000, 'lembur Maret masuk slip Maret');
  assert.equal((await queryOne('SELECT periode_id FROM sdm_lembur WHERE id = ?', [l1])).periode_id, mar, 'lembur diklaim periode Maret');

  // Periode April dihitung SEBELUM Maret dikunci → lembur Maret tidak boleh ikut lagi.
  const apr = await periodeBaru(4);
  okData(await api('POST', `/penggajian/periode/${apr}/hitung`));
  assert.equal(await itemLembur((await slipPegawai(apr, peg)).id), null, 'lembur Maret tidak dibayar dobel di April');

  // Lembur disetujui SETELAH Maret dihitung → tidak boleh ikut ditandai terbayar saat Maret dikunci.
  const l2 = await lemburDisetujui(peg, `${TAHUN}-03-20`, 50000);
  okData(await api('POST', `/penggajian/periode/${mar}/setujui`));
  const kunci = okData(await api('POST', `/penggajian/periode/${mar}/kunci`));
  assert.equal((await queryOne('SELECT periode_id FROM sdm_lembur WHERE id = ?', [l2])).periode_id, null, 'lembur susulan tetap belum dibayar');
  // Kontrak payload: bruto = neto + Σ potongan
  const p = kunci.posting;
  const sen = (v) => Math.round(Number(v) * 100);
  assert.equal(sen(p.total_bruto), sen(p.neto) + sen(p.potongan.pph21) + sen(p.potongan.bpjs_kes) + sen(p.potongan.bpjs_tk) + sen(p.potongan.lain));
  assert.ok(p.potongan.lain >= 150000, 'potongan koperasi (komponen tetap) ikut sebagai potongan lain');

  // Jurnal beban gaji terposting & seimbang (sebelumnya gagal TIDAK_SEIMBANG karena nama field berbeda).
  let j = null;
  for (let i = 0; i < 60 && !j; i++) {
    await new Promise((r) => setTimeout(r, 50));
    j = await queryOne("SELECT * FROM jurnal WHERE sumber = 'GAJI' AND ref_tipe = 'gaji_periode' AND ref_id = ? AND status = 'POSTED'", [mar]);
  }
  const gagal = await queryOne("SELECT pesan FROM akuntansi_posting_gagal WHERE sumber = 'GAJI' AND ref_id = ? AND selesai = 0", [mar]);
  assert.ok(j, `jurnal gaji terbentuk${gagal ? ` (gagal: ${gagal.pesan})` : ''}`);
  const sum = await queryOne('SELECT SUM(debit) AS d, SUM(kredit) AS k FROM jurnal_detail WHERE jurnal_id = ?', [j.id]);
  assert.equal(sen(sum.d), sen(sum.k), 'jurnal seimbang');
  const per = await queryOne('SELECT total_bruto FROM gaji_periode WHERE id = ?', [mar]);
  const beban = await queryOne("SELECT SUM(d.debit) AS n FROM jurnal_detail d JOIN akun a ON a.id = d.akun_id JOIN akun_pemetaan m ON m.akun_id = a.id AND m.kunci = 'GAJI.BEBAN' WHERE d.jurnal_id = ?", [j.id]);
  assert.equal(sen(beban.n), sen(per.total_bruto), 'beban gaji = total bruto periode');

  // April dihitung ulang → lembur susulan (Maret, belum dibayar) masuk April.
  okData(await api('POST', `/penggajian/periode/${apr}/hitung`));
  const sApr = await slipPegawai(apr, peg);
  assert.equal(Number((await itemLembur(sApr.id))?.nominal), 50000, 'lembur susulan dibayar di April');

  // Batalkan lembur yang sudah masuk April (DIHITUNG) → April kembali DRAFT & klaim dilepas.
  okData(await api('POST', `/sdm/lembur/${l2}/batal`));
  assert.equal((await queryOne('SELECT status FROM gaji_periode WHERE id = ?', [apr])).status, 'DRAFT');
  const l2row = await queryOne('SELECT status, periode_id FROM sdm_lembur WHERE id = ?', [l2]);
  assert.equal(l2row.status, 'BATAL');
  assert.equal(l2row.periode_id, null);
  // Lembur periode yang sudah dikunci tidak bisa dibatalkan.
  const r = await api('POST', `/sdm/lembur/${l1}/batal`);
  assert.equal(r.status, 409);
});

test('E2E: ubah % jasa pelayanan setelah dihitung → periode kembali DRAFT (wajib hitung ulang)', opts, async () => {
  await siapkan();
  await pegawaiUji();
  const mei = await periodeBaru(5);
  okData(await api('POST', `/penggajian/periode/${mei}/hitung`));
  okData(await api('PATCH', `/penggajian/periode/${mei}`, { catatan: 'tanpa perubahan nilai' }));
  assert.equal((await queryOne('SELECT status FROM gaji_periode WHERE id = ?', [mei])).status, 'DIHITUNG');
  okData(await api('PATCH', `/penggajian/periode/${mei}`, { jasa_pelayanan_persen: 10 }));
  assert.equal((await queryOne('SELECT status FROM gaji_periode WHERE id = ?', [mei])).status, 'DRAFT');
  const r = await api('POST', `/penggajian/periode/${mei}/setujui`);
  assert.equal(r.status, 409, 'periode DRAFT tidak bisa disetujui');
});

test('E2E: input manual slip menjadikan pengubah sebagai penghitung (pemisahan tugas)', opts, async () => {
  await siapkan();
  const peg = await pegawaiUji();
  const jun = await periodeBaru(6);
  await query('UPDATE gaji_periode SET dihitung_by = NULL WHERE id = ?', [jun]);
  okData(await api('POST', `/penggajian/periode/${jun}/hitung`));
  await query('UPDATE gaji_periode SET dihitung_by = NULL WHERE id = ?', [jun]); // seolah dihitung orang lain
  const slip = await slipPegawai(jun, peg);
  okData(await api('POST', `/penggajian/periode/${jun}/slip/${slip.id}/item`, { komponen_kode: 'INSENTIF', nominal: 250000 }));
  const admin = await queryOne("SELECT id FROM pengguna WHERE username = 'admin'");
  assert.equal((await queryOne('SELECT dihitung_by FROM gaji_periode WHERE id = ?', [jun])).dihitung_by, admin.id);
});
