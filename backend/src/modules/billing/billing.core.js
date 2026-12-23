/**
 * INTI BILLING — dipakai oleh modul lain untuk menambah/menghapus item tagihan.
 *
 * Prinsip: tagihan terbentuk OTOMATIS dari aktivitas pelayanan.
 *   - Pendaftaran      → biaya administrasi
 *   - Tindakan dicatat → item TINDAKAN
 *   - Order lab/rad    → item LAB / RADIOLOGI
 *   - Obat diserahkan  → item OBAT
 *   - Pasien pulang RI → item KAMAR (lama rawat × tarif)
 * Kasir tinggal memeriksa & menerima pembayaran — tidak perlu input ulang
 * (sumber kesalahan & kebocoran pendapatan di sistem lama).
 *
 * SEMUA fungsi di sini WAJIB dipanggil di dalam transaksi (parameter `conn`),
 * bersama dengan perubahan data pelayanannya, agar tidak ada tindakan yang
 * tercatat tapi tagihannya tidak terbentuk (atau sebaliknya).
 */
import { query, queryOne } from '../../db/pool.js';
import { nextDailyNo } from '../../core/numbering.js';
import { Conflict } from '../../core/errors.js';
import { formatDateTime } from '../../utils/date.js';
import { emitEvent, onCommit } from '../../core/events.js';
import { emitTo } from '../../realtime/socket.js';
import { hargaJualPenjamin } from '../kontrak/kontrak.service.js';

/**
 * Ambil tagihan kunjungan; buat baru jika belum ada.
 * @returns {Promise<{ id:number, status:string }>}
 */
export async function ensureTagihanKunjungan(conn, kunjunganId) {
  const existing = await queryOne('SELECT id, status FROM tagihan WHERE kunjungan_id = ? FOR UPDATE', [kunjunganId], conn);
  if (existing) return existing;

  const k = await queryOne('SELECT penjamin_id FROM kunjungan WHERE id = ?', [kunjunganId], conn);
  const no = await nextDailyNo(conn, 'INV');
  const r = await query('INSERT INTO tagihan (no_tagihan, kunjungan_id, penjamin_id) VALUES (?, ?, ?)', [no, kunjunganId, k.penjamin_id], conn);
  return { id: r.insertId, status: 'TERBUKA' };
}

/** Pastikan tagihan masih bisa diubah. */
function assertEditable(tagihan) {
  if (tagihan.status !== 'TERBUKA') {
    throw Conflict('Tagihan sudah difinalkan/dibayar. Minta kasir membuka kembali tagihan untuk menambah/mengubah item.');
  }
}

/**
 * Tambah item tagihan.
 * @param {*} conn
 * @param {{ kunjunganId:number, sumber:string, refTipe?:string, refId?:number, deskripsi:string, unitId?:number|null,
 *           qty?:number, harga:number, waktu?:string }} item
 */
export async function addItem(conn, item) {
  const tagihan = await ensureTagihanKunjungan(conn, item.kunjunganId);
  assertEditable(tagihan);
  await query(
    `INSERT INTO tagihan_item (tagihan_id, sumber, ref_tipe, ref_id, deskripsi, unit_id, qty, harga, waktu)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [tagihan.id, item.sumber, item.refTipe ?? null, item.refId ?? null, item.deskripsi.slice(0, 255), item.unitId ?? null,
      item.qty ?? 1, item.harga, item.waktu ?? formatDateTime()],
    conn,
  );
  await recalc(conn, tagihan.id);
  return tagihan.id;
}

/**
 * Ubah qty/harga item berdasarkan referensinya (mis. lama rawat bertambah).
 * Jika item belum ada → dibuat.
 */
export async function upsertItemByRef(conn, item) {
  const tagihan = await ensureTagihanKunjungan(conn, item.kunjunganId);
  assertEditable(tagihan);
  const row = await queryOne('SELECT id FROM tagihan_item WHERE ref_tipe = ? AND ref_id = ? AND deleted_at IS NULL', [item.refTipe, item.refId], conn);
  if (row) {
    await query('UPDATE tagihan_item SET qty = ?, harga = ?, deskripsi = ? WHERE id = ?', [item.qty ?? 1, item.harga, item.deskripsi.slice(0, 255), row.id], conn);
    await recalc(conn, tagihan.id);
    return tagihan.id;
  }
  return addItem(conn, item);
}

/** Hapus item tagihan berdasarkan referensi (mis. tindakan dibatalkan). */
export async function removeItemByRef(conn, refTipe, refId) {
  const row = await queryOne(
    `SELECT ti.id, ti.tagihan_id, t.status FROM tagihan_item ti JOIN tagihan t ON t.id = ti.tagihan_id
      WHERE ti.ref_tipe = ? AND ti.ref_id = ? AND ti.deleted_at IS NULL`,
    [refTipe, refId],
    conn,
  );
  if (!row) return;
  assertEditable(row);
  // Soft delete + kosongkan ref agar unique (ref_tipe, ref_id) tidak menghalangi item baru.
  await query('UPDATE tagihan_item SET deleted_at = NOW(), ref_tipe = NULL, ref_id = NULL, deskripsi = CONCAT(\'[BATAL] \', deskripsi) WHERE id = ?', [row.id], conn);
  await recalc(conn, row.tagihan_id);
}

/**
 * Hitung ulang total tagihan dari item yang masih aktif.
 * Setelah commit: event `tagihan.item` (monitoring biaya JKN → ambang 75/90/100%) dan socket
 * `tagihan:item` ke room kunjungan (chip "biaya JKN" & panel tagihan memuat ulang seketika —
 * tindakan, obat/BMHP, lab/radiologi, kamar). Tagihan resep bebas (tanpa kunjungan) dilewati.
 */
export async function recalc(conn, tagihanId) {
  await query(
    `UPDATE tagihan t
        SET t.total = (SELECT COALESCE(SUM(ti.subtotal), 0) FROM tagihan_item ti WHERE ti.tagihan_id = t.id AND ti.deleted_at IS NULL)
      WHERE t.id = ?`,
    [tagihanId],
    conn,
  );
  const t = await queryOne('SELECT kunjungan_id, total FROM tagihan WHERE id = ?', [tagihanId], conn);
  if (t?.kunjungan_id) {
    const kunjunganId = Number(t.kunjungan_id);
    onCommit(conn, () => {
      emitTo(`kunjungan:${kunjunganId}`, 'tagihan:item', { tagihanId, kunjunganId, total: Number(t.total) });
      emitEvent('tagihan.item', { tagihanId, kunjunganId });
    });
  }
}

/**
 * HITUNG ULANG HARGA TAGIHAN TERBUKA setelah penjamin kunjungan diubah.
 *  - Obat dari resep (ref resep_item) memakai harga per JENIS PENJAMIN yang baru
 *    (modules/kontrak → hargaJualPenjamin); snapshot harga di resep_item ikut disesuaikan
 *    agar retur obat memakai harga yang sama dengan yang ditagihkan.
 *  - Bagian "ditanggung" penjamin lama dinolkan (dihitung ulang saat finalisasi / kontrak).
 * WAJIB dipanggil di dalam transaksi dengan tagihan TERBUKA (dicek di sini).
 * @returns {Promise<{ total_lama:number, total_baru:number, ditanggung_lama:number, item_berubah:Array<{id:number, deskripsi:string, harga_lama:number, harga_baru:number}> }>}
 */
export async function hargaUlangPenjamin(conn, tagihanId, penjaminJenis) {
  const t = await queryOne('SELECT id, status, total, ditanggung, diskon FROM tagihan WHERE id = ? FOR UPDATE', [tagihanId], conn);
  if (!t) return null;
  assertEditable(t);
  const items = await query(
    `SELECT ti.id, ti.deskripsi, ti.harga, ri.id AS resep_item_id, ri.barang_id
       FROM tagihan_item ti JOIN resep_item ri ON ri.id = ti.ref_id
      WHERE ti.tagihan_id = ? AND ti.ref_tipe = 'resep_item' AND ti.deleted_at IS NULL`,
    [tagihanId],
    conn,
  );
  const harga = await hargaJualPenjamin(conn, items.map((i) => i.barang_id), penjaminJenis ?? 'UMUM');
  const berubah = [];
  for (const it of items) {
    const baru = harga.get(Number(it.barang_id));
    if (baru == null || Math.round(Number(baru) * 100) === Math.round(Number(it.harga) * 100)) continue;
    await query('UPDATE tagihan_item SET harga = ? WHERE id = ?', [baru, it.id], conn);
    await query('UPDATE resep_item SET harga = ? WHERE id = ?', [baru, it.resep_item_id], conn);
    berubah.push({ id: it.id, deskripsi: it.deskripsi, harga_lama: Number(it.harga), harga_baru: Number(baru) });
  }
  await query('UPDATE tagihan SET ditanggung = 0 WHERE id = ?', [tagihanId], conn);
  // Porsi multi-penjamin lama ikut dibuang (Σ porsi harus = ditanggung; dihitung ulang saat finalisasi).
  await query('DELETE FROM tagihan_porsi_penjamin WHERE tagihan_id = ?', [tagihanId], conn);
  await recalc(conn, tagihanId);
  const sesudah = await queryOne('SELECT total, diskon FROM tagihan WHERE id = ?', [tagihanId], conn);
  // Diskon tidak boleh melebihi total baru.
  if (Number(sesudah.diskon) > Number(sesudah.total)) await query('UPDATE tagihan SET diskon = total WHERE id = ?', [tagihanId], conn);
  return { total_lama: Number(t.total), total_baru: Number(sesudah.total), ditanggung_lama: Number(t.ditanggung), item_berubah: berubah };
}
