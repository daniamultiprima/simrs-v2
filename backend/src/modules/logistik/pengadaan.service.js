/**
 * PENGADAAN UMUM: Permintaan Pembelian (PR) → Purchase Order (PO) →
 * Penerimaan Barang (GRN) + Faktur pemasok (hutang) → Retur pemasok.
 *
 * Status PR : DRAFT → DIAJUKAN → DISETUJUI / DITOLAK → DIPROSES (sebagian di-PO) → SELESAI
 * Status PO : DRAFT → DITERBITKAN → SEBAGIAN (diterima sebagian) → SELESAI ; BATAL (sebelum ada penerimaan)
 *
 * Semua perubahan stok & status dijalankan dalam transaksi dengan baris yang
 * dikunci (FOR UPDATE) sehingga dua petugas tidak bisa menerima barang yang
 * sama dua kali (over-receipt) atau me-PO-kan PR melebihi jumlahnya.
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { BadRequest, Conflict, Forbidden, NotFound } from '../../core/errors.js';
import { assertCanApprove } from '../../core/hierarki.js';
import { mintaPersetujuanBila } from '../persetujuan/persetujuan.core.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { formatDate } from '../../utils/date.js';
import { masukBatch, kurangiBatch, assertEdBatchKonsisten } from '../farmasi/stok.service.js';
import { assertDepoBilaFarmasi } from '../farmasi/akses-depo.js';
import { getPengaturanAkt } from '../akuntansi/coa.js';
import { r2, hargaNet, hitungTotal, rincianPersediaan, PPN_DIIZINKAN, assertGudang, assertUnit, assertPemasok, getBarang, BUTUH_BATCH, BUTUH_ED, tambahHari } from './logistik.common.js';

/** Angka format Indonesia untuk pesan galat (1.395,5). */
const fmtId = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n));

// =============================================================================
// PERMINTAAN PEMBELIAN (PR)
// =============================================================================

export async function getPR(id, conn) {
  const pr = await queryOne(
    `SELECT pr.*, u.nama AS unit_nama, g.nama AS gudang_nama, c.nama AS pemohon_nama, d.nama AS pemutus_nama
       FROM logistik_pr pr JOIN unit u ON u.id = pr.unit_id JOIN unit g ON g.id = pr.gudang_id
       JOIN pengguna c ON c.id = pr.created_by LEFT JOIN pengguna d ON d.id = pr.diputus_by
      WHERE pr.id = ?`,
    [id],
    conn,
  );
  if (!pr) throw NotFound('Permintaan pembelian');
  pr.items = await query(
    `SELECT i.*, b.kode, b.nama, b.satuan, b.jenis FROM logistik_pr_item i JOIN barang b ON b.id = i.barang_id WHERE i.pr_id = ? ORDER BY i.id`,
    [id],
    conn,
  );
  pr.estimasi_total = r2(pr.items.reduce((s, i) => s + Number(i.qty) * Number(i.harga_perkiraan), 0));
  pr.po = await query('SELECT id, no_po, status, total FROM logistik_po WHERE pr_id = ? ORDER BY id', [id], conn);
  return pr;
}

async function simpanItemPR(conn, prId, items) {
  const seen = new Set();
  for (const it of items) {
    if (seen.has(it.barang_id)) throw BadRequest('Barang yang sama tidak boleh muncul dua kali dalam satu PR');
    seen.add(it.barang_id);
    await getBarang(it.barang_id, conn);
    await query('INSERT INTO logistik_pr_item (pr_id, barang_id, qty, harga_perkiraan, catatan) VALUES (?, ?, ?, ?, ?)', [prId, it.barang_id, r2(it.qty), r2(it.harga_perkiraan ?? 0), it.catatan ?? null], conn);
  }
}

export async function buatPR(b, user) {
  return transaction(async (conn) => {
    await assertUnit(b.unit_id, conn);
    await assertGudang(b.gudang_id, conn);
    const no = await nextDailyNo(conn, 'PR');
    const r = await query(
      'INSERT INTO logistik_pr (no_pr, unit_id, gudang_id, tanggal, dibutuhkan_tgl, justifikasi, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [no, b.unit_id, b.gudang_id, formatDate(), b.dibutuhkan_tgl ?? null, b.justifikasi, user.id],
      conn,
    );
    await simpanItemPR(conn, r.insertId, b.items);
    return { id: r.insertId, no_pr: no };
  });
}

/** Ubah PR (hanya DRAFT, oleh pembuatnya). Item diganti seluruhnya. */
export async function ubahPR(id, b, user) {
  return transaction(async (conn) => {
    const pr = await queryOne('SELECT * FROM logistik_pr WHERE id = ? FOR UPDATE', [id], conn);
    if (!pr) throw NotFound('Permintaan pembelian');
    if (pr.status !== 'DRAFT') throw Conflict('Hanya PR berstatus DRAFT yang bisa diubah');
    if (pr.created_by !== user.id) throw Forbidden('Hanya pembuat PR yang dapat mengubahnya');
    if (b.unit_id) await assertUnit(b.unit_id, conn);
    if (b.gudang_id) await assertGudang(b.gudang_id, conn);
    await query(
      'UPDATE logistik_pr SET unit_id = COALESCE(?, unit_id), gudang_id = COALESCE(?, gudang_id), dibutuhkan_tgl = ?, justifikasi = COALESCE(?, justifikasi) WHERE id = ?',
      [b.unit_id ?? null, b.gudang_id ?? null, b.dibutuhkan_tgl ?? pr.dibutuhkan_tgl, b.justifikasi ?? null, id],
      conn,
    );
    if (b.items) {
      await query('DELETE FROM logistik_pr_item WHERE pr_id = ?', [id], conn);
      await simpanItemPR(conn, id, b.items);
    }
  });
}

export async function ajukanPR(id, user) {
  return transaction(async (conn) => {
    const pr = await queryOne('SELECT * FROM logistik_pr WHERE id = ? FOR UPDATE', [id], conn);
    if (!pr) throw NotFound('Permintaan pembelian');
    if (pr.created_by !== user.id) throw Forbidden('Hanya pembuat PR yang dapat mengajukannya');
    if (pr.status !== 'DRAFT') throw Conflict(`PR berstatus ${pr.status}, tidak bisa diajukan`);
    const n = await queryOne('SELECT COUNT(*) AS n FROM logistik_pr_item WHERE pr_id = ?', [id], conn);
    if (!n.n) throw BadRequest('PR belum memiliki barang');
    await query("UPDATE logistik_pr SET status = 'DIAJUKAN', diajukan_at = NOW() WHERE id = ?", [id], conn);
  });
}

/** Setujui / tolak PR — hanya atasan pemohon atau pejabat berwenang (berjenjang). */
export async function putuskanPR(id, { setuju, catatan }, user) {
  return transaction(async (conn) => {
    const pr = await queryOne('SELECT * FROM logistik_pr WHERE id = ? FOR UPDATE', [id], conn);
    if (!pr) throw NotFound('Permintaan pembelian');
    if (pr.status !== 'DIAJUKAN') throw Conflict(`PR berstatus ${pr.status}, tidak menunggu persetujuan`);
    await assertCanApprove(user, pr.created_by, 'logistik.setujui');
    if (!setuju && !catatan) throw BadRequest('Alasan penolakan wajib diisi');
    await query('UPDATE logistik_pr SET status = ?, diputus_by = ?, diputus_at = NOW(), catatan_putusan = ? WHERE id = ?', [setuju ? 'DISETUJUI' : 'DITOLAK', user.id, catatan ?? null, id], conn);
  });
}

export async function batalPR(id, user) {
  return transaction(async (conn) => {
    const pr = await queryOne('SELECT * FROM logistik_pr WHERE id = ? FOR UPDATE', [id], conn);
    if (!pr) throw NotFound('Permintaan pembelian');
    if (!['DRAFT', 'DIAJUKAN', 'DISETUJUI'].includes(pr.status)) throw Conflict(`PR berstatus ${pr.status}, tidak bisa dibatalkan`);
    if (pr.created_by !== user.id && !user.izin.includes('*')) throw Forbidden('Hanya pembuat PR yang dapat membatalkannya');
    const po = await queryOne("SELECT COUNT(*) AS n FROM logistik_po WHERE pr_id = ? AND status <> 'BATAL'", [id], conn);
    if (po.n) throw Conflict('PR sudah dibuatkan PO');
    await query("UPDATE logistik_pr SET status = 'BATAL' WHERE id = ?", [id], conn);
  });
}

/** Sinkronkan status PR dari jumlah yang sudah di-PO. */
async function syncStatusPR(conn, prId) {
  const rows = await query('SELECT qty, qty_po FROM logistik_pr_item WHERE pr_id = ?', [prId], conn);
  const penuh = rows.every((r) => Number(r.qty_po) >= Number(r.qty));
  const ada = rows.some((r) => Number(r.qty_po) > 0);
  const status = penuh ? 'SELESAI' : ada ? 'DIPROSES' : 'DISETUJUI';
  await query("UPDATE logistik_pr SET status = ? WHERE id = ? AND status IN ('DISETUJUI','DIPROSES','SELESAI')", [status, prId], conn);
}

// =============================================================================
// PURCHASE ORDER
// =============================================================================

export async function getPO(id, conn) {
  const po = await queryOne(
    `SELECT po.*, p.nama AS pemasok_nama, p.kode AS pemasok_kode, p.alamat AS pemasok_alamat, p.telepon AS pemasok_telepon, p.npwp AS pemasok_npwp,
            g.nama AS gudang_nama, pr.no_pr, c.nama AS pembuat_nama, t.nama AS penerbit_nama
       FROM logistik_po po JOIN pemasok p ON p.id = po.pemasok_id JOIN unit g ON g.id = po.gudang_id
       LEFT JOIN logistik_pr pr ON pr.id = po.pr_id JOIN pengguna c ON c.id = po.created_by LEFT JOIN pengguna t ON t.id = po.diterbitkan_by
      WHERE po.id = ?`,
    [id],
    conn,
  );
  if (!po) throw NotFound('Purchase order');
  po.items = await query(
    `SELECT i.*, b.kode, b.nama, b.satuan, b.jenis, (i.qty - i.qty_diterima) AS qty_sisa
       FROM logistik_po_item i JOIN barang b ON b.id = i.barang_id WHERE i.po_id = ? ORDER BY i.id`,
    [id],
    conn,
  );
  for (const it of po.items) {
    it.harga_net = hargaNet(it.harga, it.diskon_persen);
    it.subtotal = r2(Number(it.qty) * it.harga_net);
  }
  po.penerimaan = await query('SELECT id, no_penerimaan, tanggal, total FROM logistik_penerimaan WHERE po_id = ? ORDER BY id', [id], conn);
  return po;
}

/** Hitung ulang subtotal/PPN/total PO dari itemnya. */
async function recalcPO(conn, poId) {
  const po = await queryOne('SELECT ppn_persen FROM logistik_po WHERE id = ?', [poId], conn);
  const items = await query('SELECT qty, harga, diskon_persen FROM logistik_po_item WHERE po_id = ?', [poId], conn);
  const t = hitungTotal(items.map((i) => ({ qty: i.qty, hargaNet: hargaNet(i.harga, i.diskon_persen) })), po.ppn_persen);
  await query('UPDATE logistik_po SET subtotal = ?, ppn = ?, total = ? WHERE id = ?', [t.subtotal, t.ppn, t.total, poId], conn);
  return t;
}

/**
 * Buat PO (DRAFT). Bila dari PR: PR wajib DISETUJUI/DIPROSES dan jumlah per
 * barang tidak boleh melebihi sisa PR (qty − qty_po).
 */
export async function buatPO(b, user) {
  if (!PPN_DIIZINKAN.includes(Number(b.ppn_persen))) throw BadRequest(`Tarif PPN harus salah satu dari ${PPN_DIIZINKAN.join(', ')}%`);
  return transaction(async (conn) => {
    const pemasok = await assertPemasok(b.pemasok_id, conn);
    await assertGudang(b.gudang_id, conn);

    let prItems = new Map();
    if (b.pr_id) {
      const pr = await queryOne('SELECT id, status, gudang_id FROM logistik_pr WHERE id = ? FOR UPDATE', [b.pr_id], conn);
      if (!pr) throw NotFound('Permintaan pembelian');
      if (!['DISETUJUI', 'DIPROSES'].includes(pr.status)) throw Conflict(`PR berstatus ${pr.status} — hanya PR yang disetujui bisa dibuatkan PO`);
      // Barang PR ditujukan ke gudang tertentu; PO dari PR wajib dikirim ke gudang yang sama.
      if (Number(pr.gudang_id) !== Number(b.gudang_id)) throw BadRequest('Gudang tujuan PO harus sama dengan gudang tujuan PR');
      const rows = await query('SELECT id, barang_id, qty, qty_po FROM logistik_pr_item WHERE pr_id = ? FOR UPDATE', [b.pr_id], conn);
      prItems = new Map(rows.map((r) => [r.barang_id, r]));
    }

    const no = await nextDailyNo(conn, 'PO');
    const r = await query(
      `INSERT INTO logistik_po (no_po, pr_id, pemasok_id, gudang_id, tanggal, tanggal_kirim, termin_hari, ppn_persen, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, b.pr_id ?? null, b.pemasok_id, b.gudang_id, formatDate(), b.tanggal_kirim ?? null, b.termin_hari ?? pemasok.termin_hari, b.ppn_persen, b.catatan ?? null, user.id],
      conn,
    );
    const seen = new Set();
    for (const it of b.items) {
      if (seen.has(it.barang_id)) throw BadRequest('Barang yang sama tidak boleh muncul dua kali dalam satu PO');
      seen.add(it.barang_id);
      await getBarang(it.barang_id, conn);
      let prItemId = null;
      if (b.pr_id) {
        const pri = prItems.get(it.barang_id);
        if (!pri) throw BadRequest('Barang tidak ada di PR yang dirujuk');
        const sisa = r2(Number(pri.qty) - Number(pri.qty_po));
        if (r2(it.qty) > sisa) throw Conflict(`Jumlah PO melebihi sisa PR (sisa ${sisa})`);
        await query('UPDATE logistik_pr_item SET qty_po = qty_po + ? WHERE id = ?', [r2(it.qty), pri.id], conn);
        prItemId = pri.id;
      }
      await query(
        'INSERT INTO logistik_po_item (po_id, pr_item_id, barang_id, qty, harga, diskon_persen) VALUES (?, ?, ?, ?, ?, ?)',
        [r.insertId, prItemId, it.barang_id, r2(it.qty), r2(it.harga), r2(it.diskon_persen ?? 0)],
        conn,
      );
    }
    await recalcPO(conn, r.insertId);
    if (b.pr_id) await syncStatusPR(conn, b.pr_id);
    return { id: r.insertId, no_po: no };
  });
}

/**
 * Terbitkan PO (dalam transaksi pemanggil). Total di atas batas persetujuan (`po_logistik`) → pengajuan; PO tetap
 * DRAFT sampai disetujui pengguna lain berizin logistik.setujui (pelaksana: logistik/module → kecuali=true).
 */
export async function terbitkanPODalam(conn, id, userId, { kecuali = false } = {}) {
  const po = await queryOne('SELECT p.status, p.no_po, p.total, s.nama AS pemasok FROM logistik_po p LEFT JOIN pemasok s ON s.id = p.pemasok_id WHERE p.id = ? FOR UPDATE', [id], conn);
  if (!po) throw NotFound('Purchase order');
  if (po.status !== 'DRAFT') throw Conflict(`PO berstatus ${po.status}, tidak bisa diterbitkan`);
  const p = await mintaPersetujuanBila(conn, {
    jenis: 'PO_LOGISTIK',
    nominal: Number(po.total),
    refTipe: 'logistik_po',
    refId: id,
    ringkasan: `Terbitkan PO ${po.no_po}${po.pemasok ? ` — ${po.pemasok}` : ''}`,
    data: { po_id: id },
    userId,
    kecuali,
  });
  if (p) return p;
  await query("UPDATE logistik_po SET status = 'DITERBITKAN', diterbitkan_by = ?, diterbitkan_at = NOW() WHERE id = ?", [userId, id], conn);
  return { po_id: id, no_po: po.no_po, status: 'DITERBITKAN' };
}

export async function terbitkanPO(id, user) {
  return transaction((conn) => terbitkanPODalam(conn, id, user.id));
}

/** Batalkan PO — hanya bila belum ada barang diterima. Jumlah PR dikembalikan. */
export async function batalPO(id) {
  return transaction(async (conn) => {
    const po = await queryOne('SELECT * FROM logistik_po WHERE id = ? FOR UPDATE', [id], conn);
    if (!po) throw NotFound('Purchase order');
    if (!['DRAFT', 'DITERBITKAN'].includes(po.status)) throw Conflict(`PO berstatus ${po.status}, tidak bisa dibatalkan`);
    const items = await query('SELECT pr_item_id, qty, qty_diterima FROM logistik_po_item WHERE po_id = ? FOR UPDATE', [id], conn);
    if (items.some((i) => Number(i.qty_diterima) > 0)) throw Conflict('Sudah ada barang diterima — PO tidak bisa dibatalkan');
    for (const it of items) {
      if (it.pr_item_id) await query('UPDATE logistik_pr_item SET qty_po = GREATEST(qty_po - ?, 0) WHERE id = ?', [it.qty, it.pr_item_id], conn);
    }
    await query("UPDATE logistik_po SET status = 'BATAL' WHERE id = ?", [id], conn);
    if (po.pr_id) await syncStatusPR(conn, po.pr_id);
  });
}

// =============================================================================
// PENERIMAAN BARANG (GRN) + FAKTUR
// =============================================================================

/**
 * Terima barang sesuai PO (boleh sebagian / bertahap).
 * - qty per baris ≤ sisa PO (qty − qty_diterima) → mencegah over-receipt
 * - barang medis wajib no. batch; obat/BMHP wajib tanggal kedaluwarsa & belum kedaluwarsa
 * - stok masuk ke gudang PO (kartu stok jenis MASUK, ref GRN)
 * - faktur pemasok (hutang) dibuat dengan jatuh tempo = tanggal faktur + termin PO
 * - event 'logistik.penerimaan' dikirim SEKALI setelah commit (untuk jurnal akuntansi)
 *
 * Catatan harga perolehan: RS (jasa kesehatan) umumnya tidak dapat mengkreditkan
 * PPN masukan, sehingga sesuai SAK EP biaya perolehan persediaan TERMASUK PPN.
 * harga_beli barang & batch diisi harga net × (1 + PPN%).
 * Pengecualian: pengaturan akuntansi `pembelian.ppn_masukan_dikreditkan` (RS PKP dengan penyerahan kena pajak)
 * → harga perolehan = harga net (DPP), PPN dijurnal ke PPN Masukan; perlakuan disimpan di penerimaan
 * (ppn_dikreditkan) agar retur memakai perlakuan yang sama walau pengaturan berubah kemudian.
 */
export async function terimaBarang(b, user) {
  const result = await transaction(async (conn) => {
    const po = await queryOne('SELECT * FROM logistik_po WHERE id = ? FOR UPDATE', [b.po_id], conn);
    if (!po) throw NotFound('Purchase order');
    if (!['DITERBITKAN', 'SEBAGIAN'].includes(po.status)) throw Conflict(`PO berstatus ${po.status} — hanya PO terbit yang bisa diterima`);
    await assertDepoBilaFarmasi(user, po.gudang_id, conn); // KEAMANAN: petugas farmasi hanya menerima ke depo penugasannya
    const pemasok = await queryOne('SELECT id, nama FROM pemasok WHERE id = ?', [po.pemasok_id], conn);
    const dup = await queryOne('SELECT id FROM faktur_pemasok WHERE pemasok_id = ? AND no_faktur = ?', [po.pemasok_id, b.no_faktur], conn);
    if (dup) throw Conflict(`No. faktur ${b.no_faktur} dari pemasok ini sudah pernah diterima`);

    const poItems = new Map((await query('SELECT * FROM logistik_po_item WHERE po_id = ? FOR UPDATE', [po.id], conn)).map((i) => [i.id, i]));
    const today = formatDate();
    const lines = [];
    const terimaPerItem = new Map();
    for (const it of b.items) {
      const pi = poItems.get(it.po_item_id);
      if (!pi) throw BadRequest('Baris penerimaan tidak sesuai PO');
      const barang = await getBarang(pi.barang_id, conn);
      const batch = (it.no_batch ?? '').trim() || '-';
      if (BUTUH_BATCH.has(barang.jenis) && batch === '-') throw BadRequest(`${barang.nama}: no. batch wajib diisi untuk barang medis`);
      if (BUTUH_ED.has(barang.jenis) && !it.expired_at) throw BadRequest(`${barang.nama}: tanggal kedaluwarsa wajib diisi`);
      if (it.expired_at && it.expired_at < today) throw Conflict(`${barang.nama}: batch ${batch} sudah kedaluwarsa, tidak boleh diterima`);
      const total = r2((terimaPerItem.get(pi.id) ?? 0) + r2(it.qty));
      const sisa = r2(Number(pi.qty) - Number(pi.qty_diterima));
      if (total > sisa) throw Conflict(`${barang.nama}: jumlah diterima (${fmtId(total)}) melebihi sisa PO (${fmtId(sisa)})`);
      terimaPerItem.set(pi.id, total);
      lines.push({ pi, barang, batch, expiredAt: it.expired_at ?? null, qty: r2(it.qty), hargaNet: hargaNet(pi.harga, pi.diskon_persen) });
    }
    const t = hitungTotal(lines, po.ppn_persen);
    const ppnKredit = Number(t.ppn) > 0 && (await getPengaturanAkt('pembelian', conn)).ppn_masukan_dikreditkan === true;
    // Satu no. batch = satu tanggal kedaluwarsa (dalam GRN ini & terhadap stok gudang yang sudah ada).
    await assertEdBatchKonsisten(conn, po.gudang_id, lines.map((l) => ({ barang_id: l.barang.id, no_batch: l.batch, expired_at: l.expiredAt })));

    const no = await nextDailyNo(conn, 'GRN');
    const h = await query(
      `INSERT INTO logistik_penerimaan (no_penerimaan, po_id, pemasok_id, gudang_id, tanggal, no_surat_jalan, subtotal, ppn, total, ppn_dikreditkan, catatan, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [no, po.id, po.pemasok_id, po.gudang_id, b.tanggal ?? today, b.no_surat_jalan ?? null, t.subtotal, t.ppn, t.total, ppnKredit ? 1 : 0, b.catatan ?? null, user.id],
      conn,
    );
    const faktorPpn = ppnKredit ? 1 : 1 + Number(po.ppn_persen) / 100;
    for (const l of lines) {
      await query(
        'INSERT INTO logistik_penerimaan_item (penerimaan_id, po_item_id, barang_id, no_batch, expired_at, qty, harga_net, subtotal) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [h.insertId, l.pi.id, l.barang.id, l.batch, l.expiredAt, l.qty, l.hargaNet, r2(l.qty * l.hargaNet)],
        conn,
      );
      const hargaPerolehan = r2(l.hargaNet * faktorPpn);
      await masukBatch(conn, {
        barangId: l.barang.id, unitId: po.gudang_id, noBatch: l.batch, expiredAt: l.expiredAt, qty: l.qty, hargaBeli: hargaPerolehan,
        jenis: 'MASUK', refTipe: 'GRN', refId: h.insertId, keterangan: `${no} · ${pemasok.nama}`, userId: user.id,
      });
      // Harga beli terakhir; harga jual ikut naik bila barang memakai margin.
      await query('UPDATE barang SET harga_beli = ?, harga_jual = IF(margin_persen > 0, ROUND(? * (1 + margin_persen / 100)), harga_jual) WHERE id = ?', [hargaPerolehan, hargaPerolehan, l.barang.id], conn);
    }
    for (const [poItemId, qty] of terimaPerItem) await query('UPDATE logistik_po_item SET qty_diterima = qty_diterima + ? WHERE id = ?', [qty, poItemId], conn);

    // Status PO: SELESAI bila semua baris sudah diterima penuh.
    const sisa = await queryOne('SELECT COUNT(*) AS n FROM logistik_po_item WHERE po_id = ? AND qty_diterima < qty', [po.id], conn);
    await query('UPDATE logistik_po SET status = ? WHERE id = ?', [sisa.n ? 'SEBAGIAN' : 'SELESAI', po.id], conn);

    const tglFaktur = b.tanggal_faktur ?? today;
    const jatuhTempo = tambahHari(tglFaktur, po.termin_hari);
    await query(
      'INSERT INTO faktur_pemasok (penerimaan_id, pemasok_id, no_faktur, tanggal_faktur, jatuh_tempo, dpp, ppn, total, dpp_grn, ppn_grn, total_grn) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [h.insertId, po.pemasok_id, b.no_faktur, tglFaktur, jatuhTempo, t.subtotal, t.ppn, t.total, t.subtotal, t.ppn, t.total],
      conn,
    );

    const payload = {
      penerimaanId: h.insertId, noPenerimaan: no, poId: po.id, pemasokId: po.pemasok_id, pemasokNama: pemasok.nama, gudangId: po.gudang_id,
      tanggal: b.tanggal ?? today, noFaktur: b.no_faktur, dpp: t.subtotal, ppn: t.ppn, total: t.total, jatuh_tempo: jatuhTempo,
      // Persediaan dicatat sebesar total (PPN dikapitalisasi) — atau DPP + PPN Masukan bila PPN dikreditkan; lawan: utang usaha.
      akun: 'PERSEDIAAN',
      ppnMasukan: ppnKredit ? t.ppn : 0,
      // Per jenis barang → akun persediaan masing-masing (obat via PO = PERSEDIAAN.OBAT, dst.).
      rincian: rincianPersediaan(lines.map((l) => ({ jenis: l.barang.jenis, qty: l.qty, hargaNet: l.hargaNet })), ppnKredit ? 0 : t.ppn),
    };
    onCommit(conn, () => emitEvent('logistik.penerimaan', payload));
    return { id: h.insertId, no_penerimaan: no, ...t, jatuh_tempo: jatuhTempo, status_po: sisa.n ? 'SEBAGIAN' : 'SELESAI' };
  });
  return result;
}

export async function getPenerimaan(id, conn) {
  const g = await queryOne(
    `SELECT g.*, p.nama AS pemasok_nama, u.nama AS gudang_nama, po.no_po, po.ppn_persen, f.no_faktur, f.tanggal_faktur, f.jatuh_tempo, f.status AS status_faktur, f.retur_total, c.nama AS penerima_nama
       FROM logistik_penerimaan g JOIN pemasok p ON p.id = g.pemasok_id JOIN unit u ON u.id = g.gudang_id JOIN logistik_po po ON po.id = g.po_id
       LEFT JOIN faktur_pemasok f ON f.penerimaan_id = g.id JOIN pengguna c ON c.id = g.created_by WHERE g.id = ?`,
    [id],
    conn,
  );
  if (!g) throw NotFound('Penerimaan barang');
  g.items = await query(
    `SELECT i.*, b.kode, b.nama, b.satuan, (i.qty - i.qty_retur) AS qty_bisa_retur FROM logistik_penerimaan_item i JOIN barang b ON b.id = i.barang_id WHERE i.penerimaan_id = ? ORDER BY i.id`,
    [id],
    conn,
  );
  g.retur = await query('SELECT id, no_retur, tanggal, total FROM logistik_retur WHERE penerimaan_id = ? ORDER BY id', [id], conn);
  return g;
}

// =============================================================================
// RETUR KE PEMASOK
// =============================================================================

/**
 * Kembalikan barang (batch yang diterima) ke pemasok → stok keluar dari gudang
 * (jenis RETUR, batch spesifik) + nota kredit mengurangi utang faktur.
 */
export async function returPemasok(b, user) {
  return transaction(async (conn) => {
    const g = await queryOne('SELECT g.*, po.ppn_persen FROM logistik_penerimaan g JOIN logistik_po po ON po.id = g.po_id WHERE g.id = ? FOR UPDATE', [b.penerimaan_id], conn);
    if (!g) throw NotFound('Penerimaan barang');
    await assertDepoBilaFarmasi(user, g.gudang_id, conn); // stok depo lain tidak boleh dikeluarkan petugas farmasi
    const faktur = await queryOne('SELECT * FROM faktur_pemasok WHERE penerimaan_id = ? FOR UPDATE', [g.id], conn);
    const rows = new Map((await query('SELECT * FROM logistik_penerimaan_item WHERE penerimaan_id = ? FOR UPDATE', [g.id], conn)).map((r) => [r.id, r]));
    const no = await nextDailyNo(conn, 'RTP');
    const lines = [];
    // Baris yang sama boleh muncul >1 kali di permintaan → jumlahkan dulu agar batas
    // "bisa diretur" dicek terhadap total (bukan per baris → lolos lalu gagal CHECK DB / 500).
    const perBaris = new Map();
    for (const it of b.items) {
      const gi = rows.get(it.penerimaan_item_id);
      if (!gi) throw BadRequest('Baris retur tidak sesuai penerimaan');
      perBaris.set(gi.id, r2((perBaris.get(gi.id) ?? 0) + r2(it.qty)));
    }
    for (const [giId, qty] of perBaris) {
      const gi = rows.get(giId);
      const bisa = r2(Number(gi.qty) - Number(gi.qty_retur));
      if (qty > bisa) throw Conflict(`Jumlah retur melebihi jumlah yang bisa diretur (${fmtId(bisa)})`);
      lines.push({ gi, qty, hargaNet: Number(gi.harga_net) });
    }
    const t = hitungTotal(lines, g.ppn_persen);
    if (faktur && r2(Number(faktur.retur_total) + t.total + Number(faktur.dibayar)) > Number(faktur.total)) {
      throw Conflict('Nilai retur melebihi sisa utang faktur — selesaikan lewat modul akuntansi (pengembalian dana)');
    }
    const h = await query(
      'INSERT INTO logistik_retur (no_retur, penerimaan_id, pemasok_id, gudang_id, tanggal, alasan, subtotal, ppn, total, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [no, g.id, g.pemasok_id, g.gudang_id, formatDate(), b.alasan, t.subtotal, t.ppn, t.total, user.id],
      conn,
    );
    for (const l of lines) {
      // Batch spesifik dikeluarkan (boleh sudah kedaluwarsa — retur ED ke PBF lazim).
      await kurangiBatch(conn, { barangId: l.gi.barang_id, unitId: g.gudang_id, noBatch: l.gi.no_batch, qty: l.qty, jenis: 'RETUR', refTipe: 'RETUR_PEMASOK', refId: h.insertId, keterangan: `${no} · ${b.alasan}`, userId: user.id });
      await query('INSERT INTO logistik_retur_item (retur_id, penerimaan_item_id, barang_id, no_batch, qty, harga_net) VALUES (?, ?, ?, ?, ?, ?)', [h.insertId, l.gi.id, l.gi.barang_id, l.gi.no_batch, l.qty, l.hargaNet], conn);
      await query('UPDATE logistik_penerimaan_item SET qty_retur = qty_retur + ? WHERE id = ?', [l.qty, l.gi.id], conn);
      await query('UPDATE logistik_po_item SET qty_retur = qty_retur + ? WHERE id = ?', [l.qty, l.gi.po_item_id], conn);
    }
    if (faktur) {
      const returTotal = r2(Number(faktur.retur_total) + t.total);
      const netto = r2(Number(faktur.total) - returTotal);
      const status = Number(faktur.dibayar) >= netto ? 'LUNAS' : Number(faktur.dibayar) > 0 ? 'SEBAGIAN' : 'BELUM_LUNAS';
      await query('UPDATE faktur_pemasok SET retur_total = ?, status = ? WHERE id = ?', [returTotal, status, faktur.id], conn);
    }
    const jenisBarang = new Map((await query('SELECT id, jenis FROM barang WHERE id IN (?)', [lines.map((l) => l.gi.barang_id)], conn)).map((x) => [x.id, x.jenis]));
    const payload = {
      returId: h.insertId, noRetur: no, penerimaanId: g.id, pemasokId: g.pemasok_id, gudangId: g.gudang_id, tanggal: formatDate(), dpp: t.subtotal, ppn: t.ppn, total: t.total, akun: 'PERSEDIAAN',
      // PPN penerimaan yang dikreditkan → nota retur mengurangi PPN Masukan, persediaan sebesar DPP.
      ppnMasukan: Number(g.ppn_dikreditkan) ? t.ppn : 0,
      rincian: rincianPersediaan(lines.map((l) => ({ jenis: jenisBarang.get(l.gi.barang_id) ?? 'NON_MEDIS', qty: l.qty, hargaNet: l.hargaNet })), Number(g.ppn_dikreditkan) ? 0 : t.ppn),
    };
    onCommit(conn, () => emitEvent('logistik.retur', payload));
    return { id: h.insertId, no_retur: no, ...t };
  });
}
