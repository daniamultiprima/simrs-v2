/**
 * HUTANG LANJUT — pembayaran kolektif, pembatalan pembayaran, uang muka pemasok.
 *
 *   GET  /akuntansi/hutang-pemasok/options?q=        nama pemasok (utang terbuka / uang muka terbuka) untuk combobox
 *   POST /akuntansi/hutang/bayar-kolektif            satu transfer melunasi banyak utang SATU pemasok (satu jurnal)
 *   POST /akuntansi/hutang/pembayaran/:id/batal      batalkan SATU VOUCHER (semua baris dengan jurnal yang sama):
 *                                                    jurnal dibalik, kartu utang & faktur pemasok dipulihkan,
 *                                                    uang muka yang terpakai dikembalikan, giro cair → BATAL
 *   GET  /akuntansi/uang-muka-pemasok                daftar uang muka (status, pemasok, q)
 *   GET  /akuntansi/uang-muka-pemasok/:id            detail + mutasi
 *   POST /akuntansi/uang-muka-pemasok                bayar uang muka (Dr Uang Muka Pembelian / Cr kas-bank) — persetujuan nilai
 *   POST /akuntansi/uang-muka-pemasok/:id/pakai      lunasi utang dengan uang muka (Dr utang / Cr uang muka)
 *   POST /akuntansi/uang-muka-pemasok/:id/kembali    pemasok mengembalikan sisa uang muka (Dr kas-bank / Cr uang muka)
 *   POST /akuntansi/uang-muka-pemasok/:id/batal      batalkan uang muka yang belum dipakai/dikembalikan (jurnal pembalik)
 *   POST /akuntansi/uang-muka-pemasok/mutasi/:id/batal  batalkan satu pemakaian / pengembalian
 *
 * Semua pembayaran ke pemasok (tunggal, kolektif, uang muka, giro keluar) memakai jenis persetujuan BAYAR_HUTANG;
 * pelaksananya (persetujuan/module.js) membedakan dari `data.tipe`.
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, created, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { nextDailyNo } from '../../core/numbering.js';
import { mintaPersetujuanBila } from '../persetujuan/persetujuan.core.js';
import { assertPeriodeBuka, createJurnal, cr, dr, resolveAkun, reverseJurnal } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { syncFakturPemasok } from './hutang.js';
import { cadanganGiro, tandaiGiroJurnalBatal } from './giro.core.js';
import { assertFakturSiapBayar } from './faktur-pemasok.js';

export const hutangLanjutRouter = Router();

const rupiah = (sen) => `Rp ${fromSen(sen).toLocaleString('id-ID')}`;
/** Nama pemasok di kartu utang berupa teks bebas → bandingkan tanpa beda huruf besar/spasi. */
export const samaPemasok = (a, b) => String(a ?? '').trim().replace(/\s+/g, ' ').toUpperCase() === String(b ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
const tanggalDari = (s) => new Date(`${String(s).slice(0, 10)}T00:00:00`);
const tgl = (v) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v ?? '').slice(0, 10));

async function rekeningAktif(conn, id) {
  const rek = await queryOne('SELECT * FROM rekening_kas WHERE id = ? AND aktif = 1', [id], conn);
  if (!rek) throw NotFound('Rekening');
  return rek;
}

/**
 * Kunci & validasi utang yang akan dilunasi bersama (satu pemasok). Jumlah per utang ≤ sisa − cadangan giro lain.
 * @returns {{ items: {h: object, sen: number}[], total: number, pemasok: string }}
 */
export async function kunciUtangAlokasi(conn, alokasi, { kecualiGiroId = null, pemasok = null } = {}) {
  const ids = alokasi.map((a) => Number(a.hutang_id));
  if (new Set(ids).size !== ids.length) throw BadRequest('Satu utang hanya boleh muncul sekali dalam alokasi');
  const rows = await query('SELECT * FROM hutang WHERE id IN (?) ORDER BY id FOR UPDATE', [ids], conn);
  const cad = await cadanganGiro(conn, 'hutang', ids, { kecualiGiroId });
  const items = [];
  let total = 0;
  let nama = pemasok;
  for (const a of alokasi) {
    const h = rows.find((r) => Number(r.id) === Number(a.hutang_id));
    if (!h) throw NotFound(`Utang #${a.hutang_id}`);
    if (h.status !== 'TERBUKA') throw Conflict(`Utang ${h.no_hutang} berstatus ${h.status}`);
    // Pencairan giro (kecualiGiroId) sudah diperiksa saat giro diterbitkan — giro yang sudah diserahkan tetap bisa cair.
    if (kecualiGiroId == null) await assertFakturSiapBayar(conn, [h]);
    nama ??= h.pemasok;
    if (!samaPemasok(h.pemasok, nama)) throw Conflict(`Utang ${h.no_hutang} milik pemasok lain (${h.pemasok}) — satu pembayaran hanya untuk satu pemasok`);
    const sen = toSen(a.jumlah);
    if (!(sen > 0)) throw BadRequest(`Jumlah untuk ${h.no_hutang} harus > 0`);
    const giro = cad.get(Number(h.id)) ?? 0;
    const maks = toSen(h.sisa) - giro;
    if (sen > maks) {
      throw Conflict(`Pembayaran ${h.no_hutang} melebihi sisa ${rupiah(Math.max(0, maks))}${giro ? ` (${rupiah(giro)} sedang dibayar dengan giro/cek yang belum cair)` : ''}`);
    }
    items.push({ h, sen });
    total += sen;
  }
  return { items, total, pemasok: items[0]?.h.pemasok ?? nama };
}

/** Tulis baris kartu utang untuk satu voucher (jurnal) & perbarui utang + faktur pemasok. */
async function catatBarisPembayaran(conn, items, { tanggal, rekeningId = null, jurnalId, referensi = null, kolektifId = null, uangMukaId = null, userId }) {
  const ids = [];
  for (const { h, sen } of items) {
    const jumlah = fromSen(sen);
    const r = await query(
      'INSERT INTO hutang_pembayaran (hutang_id, tanggal, jumlah, rekening_id, jurnal_id, referensi, kolektif_id, uang_muka_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [h.id, tanggal, jumlah, rekeningId, jurnalId, referensi, kolektifId, uangMukaId, userId],
      conn,
    );
    ids.push(r.insertId);
    await query("UPDATE hutang SET terbayar = terbayar + ?, status = IF(nominal <= terbayar + retur, 'LUNAS', 'TERBUKA') WHERE id = ?", [jumlah, h.id], conn);
    if (h.ref_tipe === 'logistik_penerimaan') await syncFakturPemasok(conn, h.ref_id, jumlah);
  }
  return ids;
}

// =============================================================================================
// PEMBAYARAN KOLEKTIF
// =============================================================================================
/**
 * b: { tanggal, rekening_id, referensi?, keterangan?, alokasi: [{ hutang_id, jumlah }] }
 * `giroId`: dipanggil dari pencairan giro keluar (cadangan giro itu sendiri tidak dihitung, tanpa persetujuan lagi).
 */
export async function bayarHutangKolektif(conn, b, userId, { kecuali = false, giroId = null } = {}) {
  await assertPeriodeBuka(conn, b.tanggal);
  const rek = await rekeningAktif(conn, b.rekening_id);
  const { items, total, pemasok } = await kunciUtangAlokasi(conn, b.alokasi, { kecualiGiroId: giroId });
  const p = await mintaPersetujuanBila(conn, {
    jenis: 'BAYAR_HUTANG',
    nominal: fromSen(total),
    refTipe: 'hutang_kolektif',
    refId: null,
    ringkasan: `Bayar kolektif ${items.length} utang — ${pemasok} dari ${rek.nama}`,
    data: { ...b, tipe: 'KOLEKTIF' },
    userId,
    kecuali,
  });
  if (p) return p;
  const no = await nextDailyNo(conn, 'BHK', tanggalDari(b.tanggal));
  const ins = await query(
    'INSERT INTO hutang_bayar_kolektif (no_bukti, tanggal, pemasok, rekening_id, total, referensi, keterangan, giro_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [no, b.tanggal, pemasok, rek.id, fromSen(total), b.referensi ?? null, b.keterangan ?? null, giroId, userId],
    conn,
  );
  const j = await createJurnal(conn, {
    tanggal: b.tanggal,
    sumber: 'BAYAR_HUTANG',
    refTipe: 'hutang_bayar_kolektif',
    refId: ins.insertId,
    keterangan: (b.keterangan || `Pembayaran kolektif ${no} — ${pemasok} (${items.length} utang)${b.referensi ? ` (${b.referensi})` : ''}`).slice(0, 255),
    lines: [
      ...items.map(({ h, sen }) => dr(h.akun_id, fromSen(sen), { keterangan: `${h.no_hutang}${h.no_faktur ? ` faktur ${h.no_faktur}` : ''}`.slice(0, 255) })),
      cr(rek.akun_id, fromSen(total)),
    ],
    userId,
  });
  await query('UPDATE hutang_bayar_kolektif SET jurnal_id = ? WHERE id = ?', [j.id, ins.insertId], conn);
  const pembayaranIds = await catatBarisPembayaran(conn, items, { tanggal: b.tanggal, rekeningId: rek.id, jurnalId: j.id, referensi: b.referensi ?? null, kolektifId: ins.insertId, userId });
  return { id: ins.insertId, no_bukti: no, pemasok, jurnal: j, total: fromSen(total), jumlah_utang: items.length, pembayaran_id: pembayaranIds[0] };
}

const alokasiUtangSchema = z.array(z.object({ hutang_id: zx.id(), jumlah: zx.num(z.number().positive('Jumlah harus > 0').max(999_999_999_999)) }).strict()).min(1, 'Pilih minimal satu utang').max(200);
const kolektifSchema = z
  .object({
    tanggal: zx.date(),
    rekening_id: zx.id('Rekening wajib dipilih'),
    referensi: zx.optStr(80),
    keterangan: zx.optStr(255),
    alokasi: alokasiUtangSchema,
  })
  .strict();

hutangLanjutRouter.post('/hutang/bayar-kolektif', requirePermission('hutang.kelola'), validate({ body: kolektifSchema }), async (req, res) => {
  const b = req.body;
  const hasil = await transaction((conn) => bayarHutangKolektif(conn, b, req.user.id));
  if (hasil.menunggu_persetujuan) {
    await audit(req, { aksi: 'CREATE', entitas: 'persetujuan_nilai', entitasId: hasil.pengajuan_id, data: { jenis: 'BAYAR_HUTANG', tipe: 'KOLEKTIF', ...b } });
    return res.status(202).json({ success: true, data: hasil });
  }
  await audit(req, { aksi: 'CREATE', entitas: 'hutang_bayar_kolektif', entitasId: hasil.id, data: b });
  return created(res, hasil);
});

hutangLanjutRouter.get('/hutang-pemasok/options', requirePermission('hutang.lihat', 'hutang.kelola', 'akuntansi.lihat'), async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const rows = await query(
    `SELECT pemasok, SUM(sisa) AS sisa, COUNT(*) AS n FROM (
        SELECT pemasok, sisa FROM hutang WHERE status = 'TERBUKA'
        UNION ALL SELECT pemasok, 0 FROM uang_muka_pemasok WHERE status = 'TERBUKA'
      ) x ${q ? 'WHERE pemasok LIKE ?' : ''} GROUP BY pemasok ORDER BY pemasok LIMIT 50`,
    q ? [likeParam(q)] : [],
  );
  return ok(res, rows.map((r) => ({ value: r.pemasok, label: r.pemasok, description: Number(r.sisa) > 0 ? `Sisa utang Rp ${Number(r.sisa).toLocaleString('id-ID')}` : 'Ada uang muka terbuka' })));
});

// =============================================================================================
// PEMBATALAN PEMBAYARAN (per voucher / jurnal)
// =============================================================================================
export async function batalPembayaranHutang(conn, pembayaranId, { alasan, userId }) {
  const p = await queryOne('SELECT * FROM hutang_pembayaran WHERE id = ? FOR UPDATE', [pembayaranId], conn);
  if (!p) throw NotFound('Pembayaran utang');
  if (p.batal) throw Conflict('Pembayaran ini sudah dibatalkan');
  if (!p.jurnal_id) throw Conflict('Pembayaran tanpa jurnal tidak dapat dibatalkan dari sini — koreksi dengan jurnal penyesuaian');
  const rows = await query('SELECT * FROM hutang_pembayaran WHERE jurnal_id = ? AND batal = 0 ORDER BY id FOR UPDATE', [p.jurnal_id], conn);
  const ket = String(alasan).slice(0, 200);
  const rev = await reverseJurnal(conn, p.jurnal_id, { alasan: `Pembayaran utang dibatalkan: ${ket}`, userId });
  let total = 0;
  for (const r of rows) {
    const h = await queryOne('SELECT id, ref_tipe, ref_id FROM hutang WHERE id = ? FOR UPDATE', [r.hutang_id], conn);
    await query('UPDATE hutang_pembayaran SET batal = 1, batal_tanggal = ?, batal_at = NOW(), batal_oleh = ?, alasan_batal = ? WHERE id = ?', [rev.tanggal, userId, ket, r.id], conn);
    await query(
      "UPDATE hutang SET terbayar = terbayar - ?, status = IF(status = 'BATAL', 'BATAL', IF(nominal <= terbayar + retur, 'LUNAS', 'TERBUKA')) WHERE id = ?",
      [r.jumlah, r.hutang_id],
      conn,
    );
    if (h?.ref_tipe === 'logistik_penerimaan') await syncFakturPemasok(conn, h.ref_id, -Number(r.jumlah));
    total += toSen(r.jumlah);
  }
  const kolektifIds = [...new Set(rows.map((r) => r.kolektif_id).filter(Boolean))];
  if (kolektifIds.length) {
    await query("UPDATE hutang_bayar_kolektif SET status = 'BATAL', batal_at = NOW(), batal_oleh = ?, alasan_batal = ? WHERE id IN (?)", [userId, ket, kolektifIds], conn);
  }
  // Pemakaian uang muka → saldo uang muka pulih.
  const perUm = new Map();
  for (const r of rows.filter((x) => x.uang_muka_id)) perUm.set(Number(r.uang_muka_id), (perUm.get(Number(r.uang_muka_id)) ?? 0) + toSen(r.jumlah));
  for (const [umId, sen] of perUm) {
    await query(
      "UPDATE uang_muka_pemasok SET terpakai = terpakai - ?, status = IF(status = 'BATAL', 'BATAL', IF(nominal <= terpakai + dikembalikan, 'HABIS', 'TERBUKA')) WHERE id = ?",
      [fromSen(sen), umId],
      conn,
    );
  }
  if (perUm.size) {
    await query("UPDATE uang_muka_pemasok_mutasi SET batal = 1, batal_at = NOW(), batal_oleh = ?, alasan_batal = ? WHERE jurnal_id = ? AND jenis = 'PAKAI' AND batal = 0", [userId, ket, p.jurnal_id], conn);
  }
  await tandaiGiroJurnalBatal(conn, p.jurnal_id, ket, userId);
  return { jurnal_pembalik: rev, jumlah_baris: rows.length, total: fromSen(total) };
}

const alasanSchema = z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict();

hutangLanjutRouter.post('/hutang/pembayaran/:id/batal', requirePermission('akuntansi.setujui'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction((conn) => batalPembayaranHutang(conn, id, { alasan: req.body.alasan, userId: req.user.id }));
  await audit(req, { aksi: 'DELETE', entitas: 'hutang_pembayaran', entitasId: id, data: { ...req.body, total: hasil.total, baris: hasil.jumlah_baris } });
  return ok(res, hasil);
});

// =============================================================================================
// UANG MUKA PEMASOK
// =============================================================================================
/** b: { tanggal, pemasok, rekening_id, nominal, referensi?, keterangan? } */
export async function catatUangMukaPemasok(conn, b, userId, { kecuali = false } = {}) {
  await assertPeriodeBuka(conn, b.tanggal);
  const rek = await rekeningAktif(conn, b.rekening_id);
  const akun = await resolveAkun(conn, ['UANG_MUKA.PEMBELIAN']);
  const pemasok = String(b.pemasok).trim().replace(/\s+/g, ' ');
  const p = await mintaPersetujuanBila(conn, {
    jenis: 'BAYAR_HUTANG',
    nominal: b.nominal,
    refTipe: 'uang_muka_pemasok',
    refId: null,
    ringkasan: `Uang muka ke ${pemasok} dari ${rek.nama}`,
    data: { ...b, tipe: 'UANG_MUKA' },
    userId,
    kecuali,
  });
  if (p) return p;
  const no = await nextDailyNo(conn, 'UMP', tanggalDari(b.tanggal));
  const ins = await query(
    'INSERT INTO uang_muka_pemasok (no_uang_muka, tanggal, pemasok, rekening_id, akun_id, nominal, referensi, keterangan, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [no, b.tanggal, pemasok, rek.id, akun, b.nominal, b.referensi ?? null, b.keterangan ?? null, userId],
    conn,
  );
  const j = await createJurnal(conn, {
    tanggal: b.tanggal,
    sumber: 'UANG_MUKA_PEMASOK',
    refTipe: 'uang_muka_pemasok',
    refId: ins.insertId,
    keterangan: `Uang muka ${no} — ${pemasok}${b.referensi ? ` (${b.referensi})` : ''}${b.keterangan ? `: ${b.keterangan}` : ''}`.slice(0, 255),
    lines: [dr(akun, b.nominal), cr(rek.akun_id, b.nominal)],
    userId,
  });
  await query('UPDATE uang_muka_pemasok SET jurnal_id = ? WHERE id = ?', [j.id, ins.insertId], conn);
  return { id: ins.insertId, no_uang_muka: no, jurnal: j, nominal: Number(b.nominal) };
}

async function kunciUangMuka(conn, id) {
  const um = await queryOne('SELECT * FROM uang_muka_pemasok WHERE id = ? FOR UPDATE', [id], conn);
  if (!um) throw NotFound('Uang muka pemasok');
  return um;
}

/** b: { tanggal, alokasi: [{ hutang_id, jumlah }] } → Dr utang / Cr uang muka (tanpa kas keluar, tanpa persetujuan). */
export async function pakaiUangMuka(conn, id, b, userId) {
  await assertPeriodeBuka(conn, b.tanggal);
  const um = await kunciUangMuka(conn, id);
  if (um.status !== 'TERBUKA') throw Conflict(`Uang muka ${um.no_uang_muka} berstatus ${um.status}`);
  if (b.tanggal < tgl(um.tanggal)) throw BadRequest('Tanggal pemakaian tidak boleh sebelum tanggal uang muka');
  const { items, total } = await kunciUtangAlokasi(conn, b.alokasi, { pemasok: um.pemasok });
  if (total > toSen(um.sisa)) throw Conflict(`Total pemakaian ${rupiah(total)} melebihi sisa uang muka ${rupiah(toSen(um.sisa))}`);
  const m = await query(
    "INSERT INTO uang_muka_pemasok_mutasi (uang_muka_id, jenis, tanggal, jumlah, referensi, created_by) VALUES (?, 'PAKAI', ?, ?, ?, ?)",
    [um.id, b.tanggal, fromSen(total), um.no_uang_muka, userId],
    conn,
  );
  const j = await createJurnal(conn, {
    tanggal: b.tanggal,
    sumber: 'PAKAI_UANG_MUKA',
    refTipe: 'uang_muka_pemasok_mutasi',
    refId: m.insertId,
    keterangan: `Pelunasan utang dengan uang muka ${um.no_uang_muka} — ${um.pemasok} (${items.length} utang)`.slice(0, 255),
    lines: [
      ...items.map(({ h, sen }) => dr(h.akun_id, fromSen(sen), { keterangan: `${h.no_hutang}${h.no_faktur ? ` faktur ${h.no_faktur}` : ''}`.slice(0, 255) })),
      cr(um.akun_id, fromSen(total)),
    ],
    userId,
  });
  await query('UPDATE uang_muka_pemasok_mutasi SET jurnal_id = ? WHERE id = ?', [j.id, m.insertId], conn);
  await catatBarisPembayaran(conn, items, { tanggal: b.tanggal, jurnalId: j.id, referensi: um.no_uang_muka, uangMukaId: um.id, userId });
  await query("UPDATE uang_muka_pemasok SET terpakai = terpakai + ?, status = IF(nominal <= terpakai + dikembalikan, 'HABIS', 'TERBUKA') WHERE id = ?", [fromSen(total), um.id], conn);
  return { mutasi_id: m.insertId, jurnal: j, total: fromSen(total), sisa: fromSen(toSen(um.sisa) - total) };
}

/** b: { tanggal, rekening_id, jumlah, referensi? } → Dr kas-bank / Cr uang muka. */
export async function kembaliUangMuka(conn, id, b, userId) {
  await assertPeriodeBuka(conn, b.tanggal);
  const um = await kunciUangMuka(conn, id);
  if (um.status !== 'TERBUKA') throw Conflict(`Uang muka ${um.no_uang_muka} berstatus ${um.status}`);
  if (b.tanggal < tgl(um.tanggal)) throw BadRequest('Tanggal pengembalian tidak boleh sebelum tanggal uang muka');
  const sen = toSen(b.jumlah);
  if (sen > toSen(um.sisa)) throw Conflict(`Pengembalian melebihi sisa uang muka ${rupiah(toSen(um.sisa))}`);
  const rek = await rekeningAktif(conn, b.rekening_id);
  const m = await query(
    "INSERT INTO uang_muka_pemasok_mutasi (uang_muka_id, jenis, tanggal, jumlah, rekening_id, referensi, created_by) VALUES (?, 'KEMBALI', ?, ?, ?, ?, ?)",
    [um.id, b.tanggal, b.jumlah, rek.id, b.referensi ?? null, userId],
    conn,
  );
  const j = await createJurnal(conn, {
    tanggal: b.tanggal,
    sumber: 'KEMBALI_UANG_MUKA',
    refTipe: 'uang_muka_pemasok_mutasi',
    refId: m.insertId,
    keterangan: `Pengembalian uang muka ${um.no_uang_muka} — ${um.pemasok}${b.referensi ? ` (${b.referensi})` : ''}`.slice(0, 255),
    lines: [dr(rek.akun_id, b.jumlah), cr(um.akun_id, b.jumlah)],
    userId,
  });
  await query('UPDATE uang_muka_pemasok_mutasi SET jurnal_id = ? WHERE id = ?', [j.id, m.insertId], conn);
  await query("UPDATE uang_muka_pemasok SET dikembalikan = dikembalikan + ?, status = IF(nominal <= terpakai + dikembalikan, 'HABIS', 'TERBUKA') WHERE id = ?", [b.jumlah, um.id], conn);
  return { mutasi_id: m.insertId, jurnal: j, sisa: fromSen(toSen(um.sisa) - sen) };
}

export async function batalUangMuka(conn, id, { alasan, userId }) {
  const um = await kunciUangMuka(conn, id);
  if (um.status === 'BATAL') throw Conflict('Uang muka sudah dibatalkan');
  if (toSen(um.terpakai) > 0 || toSen(um.dikembalikan) > 0) throw Conflict('Uang muka sudah dipakai / dikembalikan — batalkan dulu pemakaian & pengembaliannya');
  const ket = String(alasan).slice(0, 200);
  const rev = um.jurnal_id ? await reverseJurnal(conn, um.jurnal_id, { alasan: `Uang muka ${um.no_uang_muka} dibatalkan: ${ket}`, userId }) : null;
  await query("UPDATE uang_muka_pemasok SET status = 'BATAL', batal_at = NOW(), batal_oleh = ?, alasan_batal = ? WHERE id = ?", [userId, ket, um.id], conn);
  return { id: um.id, status: 'BATAL', jurnal_pembalik: rev };
}

export async function batalMutasiUangMuka(conn, mutasiId, { alasan, userId }) {
  const m = await queryOne('SELECT * FROM uang_muka_pemasok_mutasi WHERE id = ? FOR UPDATE', [mutasiId], conn);
  if (!m) throw NotFound('Mutasi uang muka');
  if (m.batal) throw Conflict('Mutasi ini sudah dibatalkan');
  if (m.jenis === 'PAKAI') {
    // Pemakaian = voucher pembayaran utang → dibatalkan utuh lewat jalur pembatalan pembayaran.
    const hp = await queryOne('SELECT id FROM hutang_pembayaran WHERE jurnal_id = ? AND batal = 0 ORDER BY id LIMIT 1', [m.jurnal_id], conn);
    if (!hp) throw Conflict('Baris pembayaran utang untuk pemakaian ini tidak ditemukan');
    return batalPembayaranHutang(conn, hp.id, { alasan, userId });
  }
  const um = await kunciUangMuka(conn, m.uang_muka_id);
  if (um.status === 'BATAL') throw Conflict('Uang muka sudah dibatalkan');
  const ket = String(alasan).slice(0, 200);
  const rev = m.jurnal_id ? await reverseJurnal(conn, m.jurnal_id, { alasan: `Pengembalian uang muka ${um.no_uang_muka} dibatalkan: ${ket}`, userId }) : null;
  await query('UPDATE uang_muka_pemasok_mutasi SET batal = 1, batal_at = NOW(), batal_oleh = ?, alasan_batal = ? WHERE id = ?', [userId, ket, m.id], conn);
  await query("UPDATE uang_muka_pemasok SET dikembalikan = dikembalikan - ?, status = IF(nominal <= terpakai + dikembalikan, 'HABIS', 'TERBUKA') WHERE id = ?", [m.jumlah, um.id], conn);
  return { jurnal_pembalik: rev, total: Number(m.jumlah) };
}

hutangLanjutRouter.get('/uang-muka-pemasok', requirePermission('hutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 'u.tanggal', sisa: 'u.sisa' }, defaultSort: 'u.tanggal', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  const status = String(req.query.status ?? 'TERBUKA');
  if (status !== 'SEMUA') {
    where.push('u.status = ?');
    params.push(status);
  }
  if (req.query.pemasok) {
    where.push('u.pemasok = ?');
    params.push(String(req.query.pemasok));
  }
  if (paging.search) {
    where.push('(u.pemasok LIKE ? OR u.no_uang_muka LIKE ? OR u.referensi LIKE ?)');
    params.push(likeParam(paging.search), likeParam(paging.search), likeParam(paging.search));
  }
  const w = `WHERE ${where.join(' AND ')}`;
  const [rows, count, sum] = await Promise.all([
    query(
      `SELECT u.*, r.nama AS rekening_nama, j.no_jurnal FROM uang_muka_pemasok u JOIN rekening_kas r ON r.id = u.rekening_id
         LEFT JOIN jurnal j ON j.id = u.jurnal_id ${w} ${paging.orderSql}, u.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total FROM uang_muka_pemasok u ${w}`, params),
    queryOne(`SELECT COALESCE(SUM(u.sisa), 0) AS sisa FROM uang_muka_pemasok u ${w} AND u.status <> 'BATAL'`, params),
  ]);
  return ok(res, rows, { ...pageMeta(paging, count.total), total_sisa: Number(sum.sisa) });
});

hutangLanjutRouter.get('/uang-muka-pemasok/:id', requirePermission('hutang.lihat', 'akuntansi.lihat'), async (req, res) => {
  const um = await queryOne(
    `SELECT u.*, r.nama AS rekening_nama, a.kode AS akun_kode, a.nama AS akun_nama, j.no_jurnal, ub.nama AS batal_nama
       FROM uang_muka_pemasok u JOIN rekening_kas r ON r.id = u.rekening_id JOIN akun a ON a.id = u.akun_id
       LEFT JOIN jurnal j ON j.id = u.jurnal_id LEFT JOIN pengguna ub ON ub.id = u.batal_oleh WHERE u.id = ?`,
    [paramId(req)],
  );
  if (!um) throw NotFound('Uang muka pemasok');
  um.mutasi = await query(
    `SELECT m.*, r.nama AS rekening_nama, j.no_jurnal,
            (SELECT GROUP_CONCAT(h.no_hutang ORDER BY h.id SEPARATOR ', ') FROM hutang_pembayaran hp JOIN hutang h ON h.id = hp.hutang_id
              WHERE hp.jurnal_id = m.jurnal_id AND m.jenis = 'PAKAI') AS utang,
            (SELECT MIN(hp.id) FROM hutang_pembayaran hp WHERE hp.jurnal_id = m.jurnal_id AND m.jenis = 'PAKAI') AS pembayaran_id
       FROM uang_muka_pemasok_mutasi m LEFT JOIN rekening_kas r ON r.id = m.rekening_id LEFT JOIN jurnal j ON j.id = m.jurnal_id
      WHERE m.uang_muka_id = ? ORDER BY m.tanggal, m.id`,
    [um.id],
  );
  return ok(res, um);
});

const uangMukaSchema = z
  .object({
    tanggal: zx.date(),
    pemasok: zx.str(150, 'Nama pemasok wajib diisi'),
    rekening_id: zx.id('Rekening wajib dipilih'),
    nominal: zx.num(z.number().positive('Nominal harus > 0').max(999_999_999_999)),
    referensi: zx.optStr(80),
    keterangan: zx.optStr(255),
  })
  .strict();

hutangLanjutRouter.post('/uang-muka-pemasok', requirePermission('hutang.kelola'), validate({ body: uangMukaSchema }), async (req, res) => {
  const b = req.body;
  const hasil = await transaction((conn) => catatUangMukaPemasok(conn, b, req.user.id));
  if (hasil.menunggu_persetujuan) {
    await audit(req, { aksi: 'CREATE', entitas: 'persetujuan_nilai', entitasId: hasil.pengajuan_id, data: { jenis: 'BAYAR_HUTANG', tipe: 'UANG_MUKA', ...b } });
    return res.status(202).json({ success: true, data: hasil });
  }
  await audit(req, { aksi: 'CREATE', entitas: 'uang_muka_pemasok', entitasId: hasil.id, data: b });
  return created(res, hasil);
});

const pakaiSchema = z.object({ tanggal: zx.date(), alokasi: alokasiUtangSchema }).strict();
hutangLanjutRouter.post('/uang-muka-pemasok/:id/pakai', requirePermission('hutang.kelola'), validate({ body: pakaiSchema }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction((conn) => pakaiUangMuka(conn, id, req.body, req.user.id));
  await audit(req, { aksi: 'UPDATE', entitas: 'uang_muka_pemasok', entitasId: id, data: { pakai: req.body } });
  return ok(res, hasil);
});

const kembaliSchema = z
  .object({ tanggal: zx.date(), rekening_id: zx.id('Rekening wajib dipilih'), jumlah: zx.num(z.number().positive('Jumlah harus > 0').max(999_999_999_999)), referensi: zx.optStr(80) })
  .strict();
hutangLanjutRouter.post('/uang-muka-pemasok/:id/kembali', requirePermission('hutang.kelola'), validate({ body: kembaliSchema }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction((conn) => kembaliUangMuka(conn, id, req.body, req.user.id));
  await audit(req, { aksi: 'UPDATE', entitas: 'uang_muka_pemasok', entitasId: id, data: { kembali: req.body } });
  return ok(res, hasil);
});

hutangLanjutRouter.post('/uang-muka-pemasok/:id/batal', requirePermission('akuntansi.setujui'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction((conn) => batalUangMuka(conn, id, { alasan: req.body.alasan, userId: req.user.id }));
  await audit(req, { aksi: 'DELETE', entitas: 'uang_muka_pemasok', entitasId: id, data: req.body });
  return ok(res, hasil);
});

hutangLanjutRouter.post('/uang-muka-pemasok/mutasi/:id/batal', requirePermission('akuntansi.setujui'), validate({ body: alasanSchema }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction((conn) => batalMutasiUangMuka(conn, id, { alasan: req.body.alasan, userId: req.user.id }));
  await audit(req, { aksi: 'DELETE', entitas: 'uang_muka_pemasok_mutasi', entitasId: id, data: req.body });
  return ok(res, hasil);
});
