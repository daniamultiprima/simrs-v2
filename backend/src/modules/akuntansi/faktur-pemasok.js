/**
 * VERIFIKASI FAKTUR PEMASOK — PENCOCOKAN 3 ARAH (PO ↔ penerimaan ↔ faktur) & PPN MASUKAN (migrasi 831).
 *
 *  Faktur pemasok (faktur_pemasok) terbentuk saat barang PO diterima, bernilai qty diterima × harga PO. Tagihan asli
 *  pemasok bisa berbeda (harga naik, diskon tidak diberikan, sebagian belum ditagih, pembulatan PPN). Petugas utang
 *  (hutang.kelola) memasukkan tagihan per baris; sistem mencocokkan:
 *    - qty ditagih > qty diterima          → DITOLAK (minta faktur pengganti — RS tidak membayar barang yang tidak datang)
 *    - qty ditagih < qty diterima          → temuan (sisanya mungkin ditagih susulan / bonus)
 *    - harga ≠ harga PO di luar toleransi  → temuan
 *    - selisih total di luar toleransi Rp  → temuan
 *  Tanpa temuan → COCOK (selisih pembulatan kecil langsung dibukukan). Ada temuan → SELISIH, wajib disetujui pengguna
 *  LAIN ber-izin akuntansi.setujui. Selisih yang dibukukan: Dr/Cr Selisih Harga Pembelian (bagian PPN → PPN Masukan bila
 *  penerimaan itu mengkreditkan PPN) ↔ Cr/Dr Utang usaha; nilai utang & faktur mengikuti tagihan.
 *  Pengaturan `pembelian.wajib_cocok_sebelum_bayar` → utang penerimaan PO baru bisa dibayar setelah COCOK/DISETUJUI.
 *
 *   GET  /akuntansi/faktur-pemasok                 daftar (status_cocok, q, pemasok_id)
 *   GET  /akuntansi/faktur-pemasok/ppn-masukan     laporan PPN masukan per masa (dari, sampai)
 *   GET  /akuntansi/faktur-pemasok/:id             detail: baris penerimaan + tagihan + utang
 *   POST /akuntansi/faktur-pemasok/:id/verifikasi  catat tagihan & cocokkan (hutang.kelola)
 *   POST /akuntansi/faktur-pemasok/:id/setujui     setujui selisih (akuntansi.setujui, bukan pemverifikasi)
 *   POST /akuntansi/faktur-pemasok/:id/batal       batalkan verifikasi (jurnal selisih dibalik)
 *   PATCH /akuntansi/faktur-pemasok/:id/faktur-pajak  no. & tanggal faktur pajak (bisa menyusul)
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, queryOne, transaction } from '../../db/pool.js';
import { ok, paramId, parsePaging, pageMeta, likeParam } from '../../core/http.js';
import { audit } from '../../core/audit.js';
import { zx } from '../../core/crud.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { validate } from '../../middlewares/validate.js';
import { requirePermission } from '../../middlewares/auth.js';
import { hasPermission } from '../../config/permissions.js';
import { formatDate } from '../../utils/date.js';
import { createJurnal, cr, dr, resolveAkun, reverseJurnal } from './jurnal.service.js';
import { toSen, fromSen } from './money.js';
import { getPengaturanAkt } from './coa.js';
import { cadanganGiro } from './giro.core.js';

export const fakturPemasokRouter = Router();

const rupiah = (sen) => `Rp ${fromSen(sen).toLocaleString('id-ID')}`;
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const SIAP_BAYAR = ['COCOK', 'DISETUJUI'];

/**
 * Penjaga pembayaran: bila `pembelian.wajib_cocok_sebelum_bayar` aktif, utang dari penerimaan PO hanya boleh dibayar
 * (tunai, kolektif, giro, potong uang muka) setelah fakturnya COCOK / DISETUJUI.
 */
export async function assertFakturSiapBayar(conn, hutangRows) {
  const rows = hutangRows.filter((h) => h?.ref_tipe === 'logistik_penerimaan');
  if (!rows.length) return;
  const set = await getPengaturanAkt('pembelian', conn);
  if (!set.wajib_cocok_sebelum_bayar) return;
  const f = await query('SELECT penerimaan_id, no_faktur, status_cocok FROM faktur_pemasok WHERE penerimaan_id IN (?)', [rows.map((h) => h.ref_id)], conn);
  for (const h of rows) {
    const x = f.find((r) => Number(r.penerimaan_id) === Number(h.ref_id));
    if (x && !SIAP_BAYAR.includes(x.status_cocok)) {
      throw Conflict(`Faktur ${x.no_faktur} (${h.no_hutang}) belum ${x.status_cocok === 'SELISIH' ? 'disetujui selisihnya' : 'diverifikasi'} — selesaikan di Akuntansi → Verifikasi Faktur Pemasok sebelum dibayar`);
    }
  }
}

/** No. faktur pajak: 16 digit (format lama 010.000-24.12345678) atau 17 digit (Coretax). Disimpan tanpa pemisah. */
const nsfpSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[.\-\s]/g, ''))
  .refine((v) => /^\d{16,17}$/.test(v), 'No. faktur pajak harus 16–17 digit');

async function kunciFaktur(conn, id) {
  const f = await queryOne(
    `SELECT f.*, g.no_penerimaan, g.tanggal AS tanggal_terima, g.ppn_dikreditkan, po.ppn_persen, po.no_po, p.nama AS pemasok_nama
       FROM faktur_pemasok f JOIN logistik_penerimaan g ON g.id = f.penerimaan_id JOIN logistik_po po ON po.id = g.po_id JOIN pemasok p ON p.id = f.pemasok_id
      WHERE f.id = ? FOR UPDATE`,
    [id],
    conn,
  );
  if (!f) throw NotFound('Faktur pemasok');
  return f;
}

async function kunciHutang(conn, f) {
  const h = await queryOne("SELECT * FROM hutang WHERE ref_tipe = 'logistik_penerimaan' AND ref_id = ? FOR UPDATE", [f.penerimaan_id], conn);
  if (!h) throw Conflict(`Utang penerimaan ${f.no_penerimaan} belum terbentuk (jurnal penerimaan belum terposting) — posting ulang dari Tutup Buku & Posting`);
  if (h.status === 'BATAL') throw Conflict(`Utang ${h.no_hutang} sudah dibatalkan`);
  return h;
}

/**
 * Ubah nilai utang & faktur sebesar `deltaSen` (+ = tagihan lebih besar) dan bukukan jurnalnya.
 * Bagian PPN (`deltaPpnSen`) masuk PPN Masukan bila penerimaan itu mengkreditkan PPN; sisanya Selisih Harga Pembelian.
 * Nilai utang baru tidak boleh di bawah yang sudah dibayar + diretur + dicadangkan giro.
 */
async function bukukanSelisih(conn, f, h, { deltaSen, deltaPpnSen, keterangan, userId }) {
  if (!deltaSen) return null;
  const giro = (await cadanganGiro(conn, 'hutang', [h.id])).get(Number(h.id)) ?? 0;
  const minimal = toSen(h.terbayar) + toSen(h.retur) + giro;
  if (toSen(h.nominal) + deltaSen < minimal) {
    throw Conflict(`Nilai utang menjadi ${rupiah(toSen(h.nominal) + deltaSen)}, lebih kecil dari yang sudah dibayar/diretur/dicadangkan giro (${rupiah(minimal)}) — selesaikan lewat nota kredit / pengembalian dana`);
  }
  const ppnSen = Number(f.ppn_dikreditkan) ? deltaPpnSen : 0;
  const hargaSen = deltaSen - ppnSen;
  const lines = [];
  const sisi = (akun, sen, ket) => (sen > 0 ? dr(akun, fromSen(sen), { keterangan: ket }) : cr(akun, fromSen(-sen), { keterangan: ket }));
  if (hargaSen) lines.push(sisi(await resolveAkun(conn, ['PEMBELIAN.SELISIH_HARGA']), hargaSen, `Selisih tagihan ${f.no_faktur}`));
  if (ppnSen) lines.push(sisi(await resolveAkun(conn, ['PAJAK.PPN_MASUKAN']), ppnSen, `Selisih PPN masukan ${f.no_faktur}`));
  lines.push(sisi(h.akun_id, -deltaSen, f.pemasok_nama));
  const j = await createJurnal(conn, {
    tanggal: formatDate(),
    sumber: 'SELISIH_FAKTUR',
    refTipe: 'faktur_pemasok',
    refId: f.id,
    keterangan,
    lines,
    userId,
  });
  await query("UPDATE hutang SET nominal = nominal + ?, status = IF(nominal <= terbayar + retur, 'LUNAS', 'TERBUKA') WHERE id = ?", [fromSen(deltaSen), h.id], conn);
  return j;
}

/** Status lunas faktur dari nilai terkini (dipakai setelah total berubah). */
const SQL_STATUS_FAKTUR = "status = IF(dibayar >= total - retur_total, 'LUNAS', IF(dibayar > 0, 'SEBAGIAN', 'BELUM_LUNAS'))";

// ---- Daftar -----------------------------------------------------------------------------------------------------
fakturPemasokRouter.get('/faktur-pemasok', requirePermission('hutang.lihat', 'hutang.kelola', 'akuntansi.lihat'), async (req, res) => {
  const paging = parsePaging(req.query, { sortable: { tanggal: 'f.tanggal_faktur', jatuh_tempo: 'f.jatuh_tempo' }, defaultSort: 'f.id', defaultDir: 'DESC' });
  const where = ['1=1'];
  const params = [];
  if (req.query.status_cocok) {
    where.push('f.status_cocok IN (?)');
    params.push(String(req.query.status_cocok).split(','));
  }
  if (req.query.pemasok_id) {
    where.push('f.pemasok_id = ?');
    params.push(Number(req.query.pemasok_id));
  }
  if (req.query.belum_lunas === '1') where.push("f.status <> 'LUNAS'");
  if (paging.search) {
    const l = likeParam(paging.search);
    where.push('(f.no_faktur LIKE ? OR p.nama LIKE ? OR g.no_penerimaan LIKE ? OR po.no_po LIKE ? OR f.no_faktur_pajak LIKE ?)');
    params.push(l, l, l, l, l);
  }
  const base = `FROM faktur_pemasok f JOIN pemasok p ON p.id = f.pemasok_id JOIN logistik_penerimaan g ON g.id = f.penerimaan_id JOIN logistik_po po ON po.id = g.po_id
                LEFT JOIN hutang h ON h.ref_tipe = 'logistik_penerimaan' AND h.ref_id = f.penerimaan_id WHERE ${where.join(' AND ')}`;
  const [rows, c, rekap] = await Promise.all([
    query(
      `SELECT f.id, f.no_faktur, f.tanggal_faktur, f.jatuh_tempo, f.dpp, f.ppn, f.total, f.total_grn, f.total_tagih, f.penyesuaian, f.retur_total, f.dibayar, f.status,
              f.status_cocok, f.no_faktur_pajak, g.ppn_dikreditkan, p.nama AS pemasok_nama, g.no_penerimaan, g.tanggal AS tanggal_terima, po.no_po,
              h.no_hutang, h.sisa AS sisa_hutang, DATEDIFF(f.jatuh_tempo, CURDATE()) AS hari_ke_jatuh_tempo
         ${base} ${paging.orderSql}, f.id DESC LIMIT ? OFFSET ?`,
      [...params, paging.limit, paging.offset],
    ),
    queryOne(`SELECT COUNT(*) AS total ${base}`, params),
    query("SELECT status_cocok, COUNT(*) AS n, SUM(total - retur_total - dibayar) AS sisa FROM faktur_pemasok WHERE status <> 'LUNAS' GROUP BY status_cocok"),
  ]);
  const set = await getPengaturanAkt('pembelian');
  return ok(res, rows, { ...pageMeta(paging, c.total), rekap, pengaturan: set });
});

// ---- Laporan PPN masukan ----------------------------------------------------------------------------------------
fakturPemasokRouter.get('/faktur-pemasok/ppn-masukan', requirePermission('hutang.lihat', 'akuntansi.lihat', 'akuntansi.laporan'), async (req, res) => {
  const dari = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dari ?? '')) ? String(req.query.dari) : `${formatDate().slice(0, 8)}01`;
  const sampai = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.sampai ?? '')) ? String(req.query.sampai) : formatDate();
  if (sampai < dari) throw BadRequest('Rentang tanggal terbalik');
  // Masa pajak mengikuti tanggal faktur pajak; yang belum ada faktur pajaknya memakai tanggal faktur (ditandai).
  const rows = await query(
    `SELECT f.id, f.no_faktur, f.tanggal_faktur, f.no_faktur_pajak, f.tgl_faktur_pajak, COALESCE(f.tgl_faktur_pajak, f.tanggal_faktur) AS tanggal_masa,
            COALESCE(f.dpp_tagih, f.dpp) AS dpp, COALESCE(f.ppn_tagih, f.ppn) AS ppn, f.status_cocok, g.no_penerimaan, g.ppn_dikreditkan,
            p.nama AS pemasok_nama, p.npwp, COALESCE((SELECT SUM(r.ppn) FROM logistik_retur r WHERE r.penerimaan_id = g.id), 0) AS ppn_retur
       FROM faktur_pemasok f JOIN logistik_penerimaan g ON g.id = f.penerimaan_id JOIN pemasok p ON p.id = f.pemasok_id
      WHERE COALESCE(f.tgl_faktur_pajak, f.tanggal_faktur) BETWEEN ? AND ? AND COALESCE(f.ppn_tagih, f.ppn) > 0
      ORDER BY tanggal_masa, f.id`,
    [dari, sampai],
  );
  const jumlah = (arr, k) => fromSen(arr.reduce((a, r) => a + toSen(r[k]), 0));
  const kredit = rows.filter((r) => Number(r.ppn_dikreditkan));
  return ok(res, rows, {
    dari,
    sampai,
    total_dpp: jumlah(rows, 'dpp'),
    total_ppn: jumlah(rows, 'ppn'),
    ppn_dikreditkan: jumlah(kredit, 'ppn'),
    ppn_retur_dikreditkan: jumlah(kredit, 'ppn_retur'),
    ppn_dikapitalisasi: jumlah(rows.filter((r) => !Number(r.ppn_dikreditkan)), 'ppn'),
    tanpa_faktur_pajak: kredit.filter((r) => !r.no_faktur_pajak).length,
    pengaturan: await getPengaturanAkt('pembelian'),
  });
});

// ---- Detail -----------------------------------------------------------------------------------------------------
async function detail(id, conn) {
  const f = await queryOne(
    `SELECT f.*, g.no_penerimaan, g.tanggal AS tanggal_terima, g.ppn_dikreditkan, g.no_surat_jalan, po.no_po, po.ppn_persen, po.termin_hari,
            p.nama AS pemasok_nama, p.npwp, uv.nama AS diverifikasi_nama, ud.nama AS diputus_nama, j.no_jurnal AS no_jurnal_selisih, j.status AS jurnal_selisih_status,
            h.id AS hutang_id, h.no_hutang, h.nominal AS hutang_nominal, h.terbayar AS hutang_terbayar, h.retur AS hutang_retur, h.sisa AS hutang_sisa, h.status AS hutang_status
       FROM faktur_pemasok f JOIN logistik_penerimaan g ON g.id = f.penerimaan_id JOIN logistik_po po ON po.id = g.po_id JOIN pemasok p ON p.id = f.pemasok_id
       LEFT JOIN pengguna uv ON uv.id = f.diverifikasi_oleh LEFT JOIN pengguna ud ON ud.id = f.diputus_oleh LEFT JOIN jurnal j ON j.id = f.jurnal_selisih_id
       LEFT JOIN hutang h ON h.ref_tipe = 'logistik_penerimaan' AND h.ref_id = f.penerimaan_id
      WHERE f.id = ?`,
    [id],
    conn,
  );
  if (!f) throw NotFound('Faktur pemasok');
  f.items = await query(
    `SELECT gi.id AS penerimaan_item_id, gi.barang_id, b.kode, b.nama, b.satuan, gi.no_batch, gi.qty AS qty_terima, gi.qty_retur, gi.harga_net AS harga_po,
            pi.qty AS qty_po, pi.harga AS harga_po_bruto, pi.diskon_persen, fi.qty_tagih, fi.harga_tagih, fi.subtotal_tagih, fi.temuan
       FROM logistik_penerimaan_item gi JOIN barang b ON b.id = gi.barang_id JOIN logistik_po_item pi ON pi.id = gi.po_item_id
       LEFT JOIN faktur_pemasok_item fi ON fi.faktur_id = ? AND fi.penerimaan_item_id = gi.id
      WHERE gi.penerimaan_id = ? ORDER BY gi.id`,
    [f.id, f.penerimaan_id],
    conn,
  );
  f.retur = await query('SELECT id, no_retur, tanggal, total FROM logistik_retur WHERE penerimaan_id = ? ORDER BY id', [f.penerimaan_id], conn);
  return f;
}

fakturPemasokRouter.get('/faktur-pemasok/:id', requirePermission('hutang.lihat', 'hutang.kelola', 'akuntansi.lihat'), async (req, res) => {
  const f = await detail(paramId(req));
  f.pengaturan = await getPengaturanAkt('pembelian');
  return ok(res, f);
});

// ---- Verifikasi -------------------------------------------------------------------------------------------------
const verifikasiSchema = z
  .object({
    items: z
      .array(
        z.object({
          penerimaan_item_id: zx.id(),
          qty_tagih: zx.num(z.number().min(0, 'Tidak boleh negatif').max(10_000_000)),
          harga_tagih: zx.num(z.number().min(0, 'Tidak boleh negatif').max(999_999_999)),
        }).strict(),
      )
      .min(1)
      .max(500),
    ppn_tagih: zx.num(z.number().min(0).max(999_999_999_999)),
    no_faktur_pajak: nsfpSchema.nullable().optional(),
    tgl_faktur_pajak: zx.date().nullable().optional(),
    catatan: zx.optStr(255),
  })
  .strict();

/** Cocokkan tagihan dengan penerimaan & PO. Murni (tanpa DB) agar bisa diuji. */
export function cocokkanTagihan({ grn, input, ppnTagih, ppnPersen, totalGrn, toleransiPersen, toleransiRupiah }) {
  const per = new Map(input.map((i) => [Number(i.penerimaan_item_id), i]));
  if (per.size !== input.length) throw BadRequest('Satu baris penerimaan hanya boleh muncul sekali');
  const baris = [];
  const temuan = [];
  let dppSen = 0;
  for (const g of grn) {
    const i = per.get(Number(g.id));
    if (!i) throw BadRequest(`Baris ${g.nama} belum diisi — isi 0 bila tidak ditagih`);
    per.delete(Number(g.id));
    const qt = r2(i.qty_tagih);
    const ht = r2(i.harga_tagih);
    const qr = Number(g.qty);
    const hp = Number(g.harga_net);
    if (qt > qr) throw Conflict(`${g.nama}: ditagih ${qt} melebihi yang diterima ${qr} — minta faktur pengganti dari pemasok`);
    const catat = [];
    if (qt < qr) catat.push(`ditagih ${qt} dari ${qr} diterima`);
    if (ht !== hp) {
      const pct = hp > 0 ? (Math.abs(ht - hp) / hp) * 100 : 100;
      const luar = pct > Number(toleransiPersen) + 1e-9;
      catat.push(`harga ${ht > hp ? 'naik' : 'turun'} ${rupiah(Math.abs(toSen(ht) - toSen(hp)))} (${pct.toFixed(2)}%)${luar ? '' : ' — dalam toleransi'}`);
      if (luar) temuan.push(`${g.nama}: harga beda ${pct.toFixed(2)}%`);
    }
    if (qt < qr) temuan.push(`${g.nama}: ditagih kurang dari yang diterima`);
    const sub = toSen(r2(qt * ht));
    dppSen += sub;
    baris.push({ penerimaan_item_id: g.id, qty_terima: qr, harga_po: hp, qty_tagih: qt, harga_tagih: ht, subtotal_tagih: fromSen(sub), temuan: catat.join('; ') || null });
  }
  if (per.size) throw BadRequest('Ada baris yang bukan bagian penerimaan ini');
  const ppnSen = toSen(ppnTagih);
  const ppnHitung = Math.round((dppSen * Number(ppnPersen)) / 100 / 100) * 100; // PPN dibulatkan ke rupiah penuh
  const tolSen = toSen(toleransiRupiah);
  if (Math.abs(ppnSen - ppnHitung) > tolSen) temuan.push(`PPN faktur ${rupiah(ppnSen)} ≠ ${Number(ppnPersen)}% × DPP (${rupiah(ppnHitung)})`);
  const totalSen = dppSen + ppnSen;
  const deltaSen = totalSen - toSen(totalGrn);
  // Selisih total = Σ selisih baris (sudah dinilai per baris) + selisih PPN (dinilai di atas) — tidak perlu aturan terpisah.
  return { baris, temuan, dpp: fromSen(dppSen), ppn: fromSen(ppnSen), total: fromSen(totalSen), deltaSen, status: temuan.length ? 'SELISIH' : 'COCOK' };
}

async function nsfpUnik(conn, nsfp, fakturId) {
  if (!nsfp) return;
  const dup = await queryOne('SELECT f.no_faktur, p.nama FROM faktur_pemasok f JOIN pemasok p ON p.id = f.pemasok_id WHERE f.no_faktur_pajak = ? AND f.id <> ?', [nsfp, fakturId], conn);
  if (dup) throw Conflict(`No. faktur pajak sudah dipakai faktur ${dup.no_faktur} (${dup.nama})`);
}

fakturPemasokRouter.post('/faktur-pemasok/:id/verifikasi', requirePermission('hutang.kelola'), validate({ body: verifikasiSchema }), async (req, res) => {
  const id = paramId(req);
  const b = req.body;
  const hasil = await transaction(async (conn) => {
    const f = await kunciFaktur(conn, id);
    if (f.status_cocok !== 'BELUM') throw Conflict(`Faktur sudah diverifikasi (${f.status_cocok}) — batalkan verifikasinya dulu untuk mengulang`);
    const h = await kunciHutang(conn, f);
    const grn = await query(
      'SELECT gi.id, gi.qty, gi.harga_net, b.nama FROM logistik_penerimaan_item gi JOIN barang b ON b.id = gi.barang_id WHERE gi.penerimaan_id = ? ORDER BY gi.id',
      [f.penerimaan_id],
      conn,
    );
    const set = await getPengaturanAkt('pembelian', conn);
    const totalGrn = f.total_grn ?? f.total;
    const c = cocokkanTagihan({ grn, input: b.items, ppnTagih: b.ppn_tagih, ppnPersen: f.ppn_persen, totalGrn, toleransiPersen: set.toleransi_harga_persen, toleransiRupiah: set.toleransi_rupiah });
    if (b.tgl_faktur_pajak && !b.no_faktur_pajak) throw BadRequest('Isi no. faktur pajak bersama tanggalnya');
    if (b.no_faktur_pajak && !b.tgl_faktur_pajak) throw BadRequest('Tanggal faktur pajak wajib diisi');
    await nsfpUnik(conn, b.no_faktur_pajak ?? null, f.id);
    for (const r of c.baris) {
      await query(
        'INSERT INTO faktur_pemasok_item (faktur_id, penerimaan_item_id, qty_terima, harga_po, qty_tagih, harga_tagih, subtotal_tagih, temuan) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [f.id, r.penerimaan_item_id, r.qty_terima, r.harga_po, r.qty_tagih, r.harga_tagih, r.subtotal_tagih, r.temuan],
        conn,
      );
    }
    await query(
      `UPDATE faktur_pemasok SET status_cocok = ?, dpp_grn = COALESCE(dpp_grn, dpp), ppn_grn = COALESCE(ppn_grn, ppn), total_grn = COALESCE(total_grn, total),
              dpp_tagih = ?, ppn_tagih = ?, total_tagih = ?, ringkasan_cocok = ?, no_faktur_pajak = COALESCE(?, no_faktur_pajak), tgl_faktur_pajak = COALESCE(?, tgl_faktur_pajak), catatan_cocok = ?,
              diverifikasi_oleh = ?, diverifikasi_at = NOW(), diputus_oleh = NULL, diputus_at = NULL WHERE id = ?`,
      [c.status, c.dpp, c.ppn, c.total, JSON.stringify(c.temuan), b.no_faktur_pajak ?? null, b.tgl_faktur_pajak ?? null, b.catatan ?? null, req.user.id, f.id],
      conn,
    );
    // COCOK → selisih pembulatan (≤ toleransi) langsung dibukukan; SELISIH menunggu persetujuan.
    let jurnal = null;
    if (c.status === 'COCOK' && c.deltaSen) {
      jurnal = await bukukanSelisih(conn, f, h, {
        deltaSen: c.deltaSen,
        deltaPpnSen: toSen(c.ppn) - toSen(f.ppn_grn ?? f.ppn),
        keterangan: `Penyesuaian tagihan ${f.no_faktur} — ${f.pemasok_nama} (dalam toleransi)`,
        userId: req.user.id,
      });
      await query(`UPDATE faktur_pemasok SET dpp = ?, ppn = ?, total = ?, penyesuaian = ?, jurnal_selisih_id = ?, ${SQL_STATUS_FAKTUR} WHERE id = ?`, [c.dpp, c.ppn, c.total, fromSen(c.deltaSen), jurnal.id, f.id], conn);
    }
    return { id: f.id, status_cocok: c.status, temuan: c.temuan, total_tagih: c.total, total_grn: Number(totalGrn), selisih: fromSen(c.deltaSen), no_jurnal: jurnal?.no_jurnal ?? null };
  });
  await audit(req, { aksi: 'VERIFIKASI', entitas: 'faktur_pemasok', entitasId: id, data: { ...hasil, items: b.items.length } });
  return ok(res, hasil);
});

// ---- Setujui selisih --------------------------------------------------------------------------------------------
fakturPemasokRouter.post('/faktur-pemasok/:id/setujui', requirePermission('akuntansi.setujui'), validate({ body: z.object({ catatan: zx.optStr(255) }).strict() }), async (req, res) => {
  const id = paramId(req);
  const hasil = await transaction(async (conn) => {
    const f = await kunciFaktur(conn, id);
    if (f.status_cocok !== 'SELISIH') throw Conflict(`Hanya faktur berstatus SELISIH yang perlu disetujui (status ${f.status_cocok})`);
    if (Number(f.diverifikasi_oleh) === Number(req.user.id)) throw Forbidden('Selisih faktur harus disetujui pengguna lain (bukan pemverifikasi)');
    const h = await kunciHutang(conn, f);
    const deltaSen = toSen(f.total_tagih) - toSen(f.total);
    const j = await bukukanSelisih(conn, f, h, {
      deltaSen,
      deltaPpnSen: toSen(f.ppn_tagih) - toSen(f.ppn),
      keterangan: `Selisih tagihan ${f.no_faktur} — ${f.pemasok_nama} (disetujui)`,
      userId: req.user.id,
    });
    await query(
      `UPDATE faktur_pemasok SET status_cocok = 'DISETUJUI', dpp = dpp_tagih, ppn = ppn_tagih, total = total_tagih, penyesuaian = ?, jurnal_selisih_id = ?,
              diputus_oleh = ?, diputus_at = NOW(), catatan_cocok = COALESCE(?, catatan_cocok), ${SQL_STATUS_FAKTUR} WHERE id = ?`,
      [fromSen(deltaSen), j?.id ?? null, req.user.id, req.body.catatan ?? null, f.id],
      conn,
    );
    return { id: f.id, selisih: fromSen(deltaSen), no_jurnal: j?.no_jurnal ?? null };
  });
  await audit(req, { aksi: 'APPROVE', entitas: 'faktur_pemasok', entitasId: id, data: hasil });
  return ok(res, hasil);
});

// ---- Batalkan verifikasi ----------------------------------------------------------------------------------------
fakturPemasokRouter.post(
  '/faktur-pemasok/:id/batal',
  requirePermission('hutang.kelola', 'akuntansi.setujui'),
  validate({ body: z.object({ alasan: zx.str(255, 'Alasan wajib diisi').refine((v) => v.length >= 3, 'Minimal 3 karakter') }).strict() }),
  async (req, res) => {
    const id = paramId(req);
    const hasil = await transaction(async (conn) => {
      const f = await kunciFaktur(conn, id);
      if (f.status_cocok === 'BELUM') throw Conflict('Faktur belum diverifikasi');
      // Verifikasi yang sudah mengubah nilai utang hanya bisa dibatalkan penyetuju akuntansi (jurnalnya dibalik).
      if (f.jurnal_selisih_id && !hasPermission(req.user.izin, 'akuntansi.setujui')) throw Forbidden('Penyesuaian yang sudah dibukukan hanya bisa dibatalkan pengguna ber-izin akuntansi.setujui');
      let balik = null;
      if (f.jurnal_selisih_id) {
        const h = await kunciHutang(conn, f);
        const deltaSen = toSen(f.penyesuaian);
        const giro = (await cadanganGiro(conn, 'hutang', [h.id])).get(Number(h.id)) ?? 0;
        if (toSen(h.nominal) - deltaSen < toSen(h.terbayar) + toSen(h.retur) + giro) {
          throw Conflict('Utang faktur ini sudah dibayar melebihi nilai penerimaan semula — pembatalan verifikasi akan membuat utang negatif');
        }
        const j = await queryOne('SELECT id, status FROM jurnal WHERE id = ?', [f.jurnal_selisih_id], conn);
        if (j?.status === 'POSTED') balik = await reverseJurnal(conn, j.id, { alasan: `Batal verifikasi faktur ${f.no_faktur}: ${req.body.alasan}`, userId: req.user.id });
        await query("UPDATE hutang SET nominal = nominal - ?, status = IF(nominal <= terbayar + retur, 'LUNAS', 'TERBUKA') WHERE id = ?", [fromSen(deltaSen), h.id], conn);
      }
      await query('DELETE FROM faktur_pemasok_item WHERE faktur_id = ?', [f.id], conn);
      await query(
        `UPDATE faktur_pemasok SET status_cocok = 'BELUM', dpp = COALESCE(dpp_grn, dpp), ppn = COALESCE(ppn_grn, ppn), total = COALESCE(total_grn, total), penyesuaian = 0,
                dpp_tagih = NULL, ppn_tagih = NULL, total_tagih = NULL, ringkasan_cocok = NULL, jurnal_selisih_id = NULL, diverifikasi_oleh = NULL, diverifikasi_at = NULL,
                diputus_oleh = ?, diputus_at = NOW(), catatan_cocok = ? WHERE id = ?`,
        [req.user.id, `Verifikasi dibatalkan: ${req.body.alasan}`.slice(0, 255), f.id],
        conn,
      );
      await query(`UPDATE faktur_pemasok SET ${SQL_STATUS_FAKTUR} WHERE id = ?`, [f.id], conn);
      return { id: f.id, jurnal_balik: balik?.no_jurnal ?? null };
    });
    await audit(req, { aksi: 'CANCEL', entitas: 'faktur_pemasok', entitasId: id, data: { ...hasil, alasan: req.body.alasan } });
    return ok(res, hasil);
  },
);

// ---- Faktur pajak menyusul --------------------------------------------------------------------------------------
fakturPemasokRouter.patch(
  '/faktur-pemasok/:id/faktur-pajak',
  requirePermission('hutang.kelola'),
  validate({ body: z.object({ no_faktur_pajak: nsfpSchema.nullable(), tgl_faktur_pajak: zx.date().nullable() }).strict() }),
  async (req, res) => {
    const id = paramId(req);
    const b = req.body;
    if (Boolean(b.no_faktur_pajak) !== Boolean(b.tgl_faktur_pajak)) throw BadRequest('No. dan tanggal faktur pajak diisi bersamaan (atau dikosongkan bersamaan)');
    await transaction(async (conn) => {
      const f = await kunciFaktur(conn, id);
      await nsfpUnik(conn, b.no_faktur_pajak, f.id);
      await query('UPDATE faktur_pemasok SET no_faktur_pajak = ?, tgl_faktur_pajak = ? WHERE id = ?', [b.no_faktur_pajak, b.tgl_faktur_pajak, f.id], conn);
    });
    await audit(req, { aksi: 'UPDATE', entitas: 'faktur_pemasok', entitasId: id, data: b });
    return ok(res, { id, ...b });
  },
);
