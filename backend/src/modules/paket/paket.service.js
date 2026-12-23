/**
 * PAKET LAYANAN (bundle) — sekumpulan layanan yang biasa dipesan bersama,
 * mis. "Paket Lab Rutin", "MCU Dasar Karyawan".
 *
 * Mode penagihan (diatur per paket):
 *   PER_ITEM : setiap layanan ditagih sesuai tarifnya (paket hanya mempercepat order)
 *   PAKET    : satu baris tagihan "Paket ..." seharga harga_paket (atau harga
 *              kontrak MCU); layanan di dalamnya tetap dicatat sebagai tindakan /
 *              order penunjang (rekam medis lengkap) tetapi bertarif 0.
 *
 * Penerapan paket ke kunjungan dicatat di `paket_penerapan` sehingga bisa
 * dibatalkan bersih (order yang belum selesai dibatalkan, tagihan dihapus).
 */
import { query, queryOne, transaction } from '../../db/pool.js';
import { BadRequest, Conflict, NotFound } from '../../core/errors.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { addItem, removeItemByRef } from '../billing/billing.core.js';
import { getTarif } from '../master/tarif.service.js';
import { assertKunjunganAktif } from '../kunjungan/kunjungan.helpers.js';
import { createOrderTx, batalOrderTx, JENIS } from '../penunjang/penunjang.service.js';

/** Kategori layanan yang dikerjakan lewat order penunjang (jenis order = kategori). */
const KATEGORI_ORDER = new Set(Object.values(JENIS).map((j) => j.kategori));
const ORDER_BY_KATEGORI = Object.fromEntries(Object.entries(JENIS).map(([jenis, c]) => [c.kategori, jenis]));

/** "Paket Lab Rutin" tetap "Paket Lab Rutin" (bukan "Paket Paket Lab Rutin"); "MCU Dasar" → "Paket MCU Dasar". */
export const labelPaket = (nama) => (/^paket\b/i.test(String(nama ?? '').trim()) ? String(nama).trim() : `Paket ${nama}`);

/** Sumber tagihan untuk layanan non-order (selaras dengan modul RME tindakan). */
const sumberTindakan = (kategori) => (kategori === 'ADMINISTRASI' ? 'ADMINISTRASI' : 'TINDAKAN');

/** Paket + item (dengan tarif umum saat ini & total) — untuk detail & editor. */
export async function getPaket(id, conn) {
  const p = await queryOne('SELECT * FROM paket_layanan WHERE id = ? AND deleted_at IS NULL', [id], conn);
  if (!p) throw NotFound('Paket layanan');
  p.items = await query(
    `SELECT pi.id, pi.layanan_id, pi.qty, pi.urutan, l.kode, l.nama, l.kategori, l.aktif,
            (SELECT tl.total FROM tarif_layanan tl WHERE tl.layanan_id = l.id AND tl.kelas_id IS NULL AND tl.berlaku_mulai <= CURDATE()
              ORDER BY tl.berlaku_mulai DESC LIMIT 1) AS tarif
       FROM paket_layanan_item pi JOIN layanan l ON l.id = pi.layanan_id
      WHERE pi.paket_id = ? ORDER BY pi.urutan, pi.id`,
    [id],
    conn,
  );
  p.total_item = p.items.reduce((a, i) => a + Number(i.tarif ?? 0) * Number(i.qty), 0);
  return p;
}

/** Simpan item paket (ganti utuh) di dalam transaksi. */
export async function simpanItems(conn, paketId, items) {
  const ids = items.map((i) => i.layanan_id);
  if (new Set(ids).size !== ids.length) throw BadRequest('Ada layanan ganda dalam paket');
  if (ids.length) {
    const ada = await query('SELECT id, nama, kategori FROM layanan WHERE id IN (?) AND deleted_at IS NULL', [ids], conn);
    if (ada.length !== ids.length) throw BadRequest('Ada layanan yang tidak ditemukan');
    // Pemeriksaan penunjang diorder sekali per order (tidak ada qty) → qty > 1 akan membuat
    // total tarif paket berbeda dengan yang ditagih. Tolak sejak penyusunan paket.
    const byId = new Map(ada.map((l) => [l.id, l]));
    const salah = items.filter((i) => KATEGORI_ORDER.has(byId.get(i.layanan_id)?.kategori) && Number(i.qty ?? 1) !== 1);
    if (salah.length) throw BadRequest(`Jumlah pemeriksaan penunjang dalam paket harus 1: ${salah.map((i) => byId.get(i.layanan_id).nama).join(', ')}`);
  }
  await query('DELETE FROM paket_layanan_item WHERE paket_id = ?', [paketId], conn);
  for (const [idx, it] of items.entries()) {
    await query('INSERT INTO paket_layanan_item (paket_id, layanan_id, qty, urutan) VALUES (?, ?, ?, ?)', [paketId, it.layanan_id, it.qty ?? 1, idx], conn);
  }
}

/**
 * Terapkan paket ke kunjungan DI DALAM transaksi `conn`.
 * @param {*} conn
 * @param {{ paketId:number, kunjunganId:number, user:object, harga?:number|null,
 *           units?: Record<string, number>, prioritas?: 'RUTIN'|'CITO', catatan?: string }} opts
 *   harga  → menimpa harga_paket (mis. harga kontrak MCU perusahaan)
 *   mode   → menimpa mode_tagih paket (kontrak MCU selalu 'PAKET' = satu harga)
 *   units  → unit tujuan per jenis order, mis. { LAB: 12, RADIOLOGI: 13 }; default unit aktif pertama
 * @returns {Promise<{ id:number, orders:{id:number,no_order:string,jenis:string}[], tindakan:number }>}
 */
export async function terapkanPaketTx(conn, { paketId, kunjunganId, user, harga = null, mode: modeOverride = null, units = {}, prioritas = 'RUTIN', catatan = null }) {
  const paket = await getPaket(paketId, conn);
  if (!paket.aktif) throw Conflict('Paket tidak aktif');
  if (!paket.items.length) throw Conflict('Paket belum memiliki isi layanan');
  const nonaktif = paket.items.filter((i) => !i.aktif);
  if (nonaktif.length) throw Conflict(`Layanan dalam paket tidak aktif: ${nonaktif.map((i) => i.nama).join(', ')}`);

  const k = await assertKunjunganAktif(kunjunganId, conn);
  const mode = modeOverride ?? paket.mode_tagih;
  const hargaPaket = harga ?? paket.harga_paket;
  if (mode === 'PAKET' && (hargaPaket == null || Number(hargaPaket) < 0)) throw Conflict('Paket bertarif tunggal belum memiliki harga paket');

  const r = await query(
    'INSERT INTO paket_penerapan (paket_id, kunjungan_id, mode_tagih, harga, created_by) VALUES (?, ?, ?, ?, ?)',
    [paket.id, k.id, mode, mode === 'PAKET' ? hargaPaket : 0, user.id],
    conn,
  );
  const penerapanId = r.insertId;
  const ditagih = mode === 'PER_ITEM';
  const waktu = formatDateTime();
  const tanggal = formatDate();

  // 1) Layanan penunjang → satu order per jenis.
  const perJenis = new Map();
  for (const it of paket.items) {
    if (!KATEGORI_ORDER.has(it.kategori)) continue;
    const jenis = ORDER_BY_KATEGORI[it.kategori];
    if (!perJenis.has(jenis)) perJenis.set(jenis, []);
    perJenis.get(jenis).push(it.layanan_id);
  }
  const orders = [];
  for (const [jenis, layananIds] of perJenis) {
    let unitId = units[jenis];
    if (!unitId) {
      const u = await queryOne('SELECT id FROM unit WHERE jenis = ? AND aktif = 1 AND deleted_at IS NULL ORDER BY id LIMIT 1', [JENIS[jenis].unit], conn);
      if (!u) throw BadRequest(`Belum ada unit ${JENIS[jenis].label} yang aktif untuk paket ini`);
      unitId = u.id;
    }
    const o = await createOrderTx(
      conn,
      { kunjungan_id: k.id, jenis, unit_tujuan_id: unitId, prioritas, catatan: `${labelPaket(paket.nama)}${catatan ? ` — ${catatan}` : ''}`, items: layananIds },
      user,
      { paketPenerapanId: penerapanId, ditagih },
    );
    orders.push({ id: o.id, no_order: o.no_order, jenis });
  }

  // 2) Layanan lain (konsultasi, tindakan, MCU, dll.) → tindakan langsung.
  let jumlahTindakan = 0;
  for (const it of paket.items) {
    if (KATEGORI_ORDER.has(it.kategori)) continue;
    const { tarif } = await getTarif(it.layanan_id, k.kelas_id, tanggal, conn);
    const t = await query(
      `INSERT INTO tindakan (kunjungan_id, layanan_id, unit_id, waktu, qty, tarif, catatan, paket_penerapan_id, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [k.id, it.layanan_id, k.unit_id, waktu, it.qty, ditagih ? tarif : 0, `${labelPaket(paket.nama)}${ditagih ? '' : ' (termasuk paket)'}`, penerapanId, user.id],
      conn,
    );
    jumlahTindakan += 1;
    if (ditagih) {
      await addItem(conn, { kunjunganId: k.id, sumber: sumberTindakan(it.kategori), refTipe: 'tindakan', refId: t.insertId, deskripsi: it.nama, unitId: k.unit_id, qty: it.qty, harga: tarif, waktu });
    }
  }

  // 3) Mode PAKET → satu baris tagihan.
  if (mode === 'PAKET') {
    await addItem(conn, { kunjunganId: k.id, sumber: 'TINDAKAN', refTipe: 'paket_penerapan', refId: penerapanId, deskripsi: `${labelPaket(paket.nama)}`, unitId: k.unit_id, qty: 1, harga: Number(hargaPaket), waktu });
  }
  return { id: penerapanId, orders, tindakan: jumlahTindakan };
}

export function terapkanPaket(opts) {
  return transaction((conn) => terapkanPaketTx(conn, opts));
}

/** Daftar penerapan paket sebuah kunjungan. */
export function penerapanKunjungan(kunjunganId) {
  return query(
    `SELECT pp.*, p.kode, p.nama,
            (SELECT COUNT(*) FROM order_penunjang o WHERE o.paket_penerapan_id = pp.id) AS jumlah_order,
            (SELECT COUNT(*) FROM tindakan t WHERE t.paket_penerapan_id = pp.id AND t.deleted_at IS NULL) AS jumlah_tindakan
       FROM paket_penerapan pp JOIN paket_layanan p ON p.id = pp.paket_id
      WHERE pp.kunjungan_id = ? ORDER BY pp.id DESC`,
    [kunjunganId],
  );
}

/**
 * Batalkan penerapan paket: order yang belum SELESAI dibatalkan, tindakan non-order
 * & baris tagihannya dihapus. Gagal bila ada hasil yang sudah divalidasi (rekam
 * medis tidak boleh dihapus) — batalkan per order secara manual bila perlu.
 */
export async function batalPenerapan(id, alasan) {
  return transaction(async (conn) => {
    const pp = await queryOne('SELECT * FROM paket_penerapan WHERE id = ? FOR UPDATE', [id], conn);
    if (!pp) throw NotFound('Penerapan paket');
    if (pp.batal_at) throw Conflict('Penerapan paket sudah dibatalkan');
    const orders = await query('SELECT id, status, no_order FROM order_penunjang WHERE paket_penerapan_id = ? FOR UPDATE', [id], conn);
    const selesai = orders.filter((o) => o.status === 'SELESAI');
    if (selesai.length) throw Conflict(`Tidak bisa dibatalkan: hasil sudah divalidasi pada ${selesai.map((o) => o.no_order).join(', ')}`);
    for (const o of orders) if (o.status !== 'BATAL') await batalOrderTx(conn, o.id, `Paket dibatalkan: ${alasan}`);

    // Tindakan non-order dari paket (order penunjang sudah ditangani batalOrderTx).
    const tindakan = await query(
      `SELECT t.id FROM tindakan t WHERE t.paket_penerapan_id = ? AND t.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM order_penunjang_item oi WHERE oi.tindakan_id = t.id)`,
      [id],
      conn,
    );
    for (const t of tindakan) {
      await removeItemByRef(conn, 'tindakan', t.id);
      await query('UPDATE tindakan SET deleted_at = NOW() WHERE id = ?', [t.id], conn);
    }
    await removeItemByRef(conn, 'paket_penerapan', id);
    await query('UPDATE paket_penerapan SET batal_at = NOW(), alasan_batal = ? WHERE id = ?', [String(alasan).slice(0, 255), id], conn);
    return { id, order_dibatalkan: orders.length, tindakan_dibatalkan: tindakan.length };
  });
}
