/**
 * INTI PERSEDIAAN (STOK) FARMASI.
 *
 * Aturan yang dijaga di sini:
 *  1. FEFO (First Expired First Out): barang dengan kedaluwarsa terdekat keluar
 *     lebih dulu; batch yang SUDAH kedaluwarsa tidak boleh diberikan ke pasien.
 *  2. Setiap perubahan stok mengunci baris stok (SELECT ... FOR UPDATE) di dalam
 *     transaksi → dua petugas yang menyerahkan obat bersamaan tidak bisa membuat
 *     stok minus / terpotong ganda.
 *  3. Setiap perubahan tercatat di kartu stok (stok_mutasi) beserta saldo batch.
 *  4. Stok tidak pernah negatif (dijaga kode + CHECK constraint di database).
 *
 * SEMUA fungsi WAJIB dipanggil dengan `conn` dari transaction().
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict } from '../../core/errors.js';
import { emitEvent, onCommit } from '../../core/events.js';

/** Angka format Indonesia untuk pesan galat (1.395,5). */
const fmtId = (n) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(Number(n));

/** Bulatkan ke 2 desimal (kolom DECIMAL(12,2)) untuk menghindari galat float. */
export const r2 = (n) => Math.round(Number(n) * 100) / 100;

/**
 * Catat satu baris kartu stok.
 * Semua id kartu stok dalam satu transaksi dikumpulkan lalu dikirim SEKALI lewat event
 * `stok.mutasi` setelah commit → modul akuntansi menjurnal pemakaian/pemusnahan/opname/transfer
 * (lihat akuntansi/posting-stok.js). Rollback → tidak ada event.
 */
async function catatMutasi(conn, m) {
  const r = await query(
    `INSERT INTO stok_mutasi (barang_id, unit_id, no_batch, jenis, qty, saldo_akhir, ref_tipe, ref_id, keterangan, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [m.barangId, m.unitId, m.noBatch, m.jenis, r2(m.qty), r2(m.saldo), m.refTipe ?? null, m.refId ?? null, m.keterangan?.slice(0, 255) ?? null, m.userId ?? null],
    conn,
  );
  kumpulkanMutasi(conn, r.insertId);
  return r.insertId;
}

function kumpulkanMutasi(conn, id) {
  const antrean = conn?.__afterCommit;
  if (!Array.isArray(antrean)) {
    onCommit(conn, () => emitEvent('stok.mutasi', { mutasiIds: [id] }));
    return;
  }
  // Disimpan pada array antrean after-commit milik transaksi ini (dibuat baru setiap transaksi).
  if (!antrean.stokMutasiIds) {
    const ids = [];
    Object.defineProperty(antrean, 'stokMutasiIds', { value: ids, enumerable: false });
    antrean.push(() => emitEvent('stok.mutasi', { mutasiIds: ids }));
  }
  antrean.stokMutasiIds.push(id);
}

/**
 * Kurangi stok dengan urutan FEFO.
 * Jika stok layak (belum kedaluwarsa) tidak cukup, TIDAK ada yang dipotong dan
 * fungsi mengembalikan { kurang > 0 } — pemanggil yang memutuskan (biasanya
 * mengumpulkan semua kekurangan lalu melempar Conflict → transaksi di-rollback).
 *
 * @returns {Promise<{ alokasi: {stokId:number,noBatch:string,expiredAt:string|null,hargaBeli:number,qty:number}[], tersedia:number, kurang:number }>}
 */
export async function keluarFEFO(conn, { barangId, unitId, qty, jenis = 'KELUAR', refTipe, refId, keterangan, userId }) {
  const butuh = r2(qty);
  const rows = await query(
    `SELECT id, no_batch, expired_at, qty, harga_beli FROM stok
      WHERE barang_id = ? AND unit_id = ? AND qty > 0 AND (expired_at IS NULL OR expired_at >= CURDATE())
      ORDER BY expired_at IS NULL, expired_at, id
      FOR UPDATE`,
    [barangId, unitId],
    conn,
  );
  const tersedia = r2(rows.reduce((s, r) => s + Number(r.qty), 0));
  if (tersedia < butuh) return { alokasi: [], tersedia, kurang: r2(butuh - tersedia) };

  const alokasi = [];
  let sisa = butuh;
  for (const row of rows) {
    if (sisa <= 0) break;
    const ambil = r2(Math.min(sisa, Number(row.qty)));
    const saldo = r2(Number(row.qty) - ambil);
    await query('UPDATE stok SET qty = ? WHERE id = ?', [saldo, row.id], conn);
    await catatMutasi(conn, { barangId, unitId, noBatch: row.no_batch, jenis, qty: -ambil, saldo, refTipe, refId, keterangan, userId });
    alokasi.push({ stokId: row.id, noBatch: row.no_batch, expiredAt: row.expired_at, hargaBeli: Number(row.harga_beli), qty: ambil });
    sisa = r2(sisa - ambil);
  }
  return { alokasi, tersedia, kurang: 0 };
}

/**
 * Satu no. batch = satu tanggal kedaluwarsa. Penerimaan (farmasi / logistik GRN) yang memuat
 * batch sama dengan ED berbeda — di dalam satu dokumen, atau berbeda dari batch yang sudah
 * tercatat di depo/gudang — ditolak. Dulu ED batch tertimpa diam-diam oleh baris terakhir
 * sehingga FEFO & pemantauan kedaluwarsa memakai tanggal yang salah.
 * @param {{ barang_id:number, no_batch?:string|null, expired_at?:string|null }[]} items
 */
export async function assertEdBatchKonsisten(conn, unitId, items) {
  const perBatch = new Map();
  for (const it of items) {
    if (!it.expired_at) continue;
    const k = `${it.barang_id}|${String(it.no_batch ?? '-').trim() || '-'}`;
    const ada = perBatch.get(k);
    if (ada && ada !== it.expired_at) {
      const brg = await queryOne('SELECT nama FROM barang WHERE id = ?', [it.barang_id], conn);
      throw Conflict(`${brg?.nama ?? 'Barang'} batch ${k.split('|')[1]}: tanggal kedaluwarsa berbeda (${ada} vs ${it.expired_at}) dalam satu penerimaan — satu no. batch hanya punya satu tanggal kedaluwarsa`);
    }
    perBatch.set(k, it.expired_at);
  }
  for (const [k, ed] of perBatch) {
    const [barangId, noBatch] = k.split('|');
    const row = await queryOne(
      'SELECT s.expired_at, b.nama FROM stok s JOIN barang b ON b.id = s.barang_id WHERE s.barang_id = ? AND s.unit_id = ? AND s.no_batch = ? AND s.expired_at IS NOT NULL',
      [Number(barangId), unitId, noBatch],
      conn,
    );
    if (row && String(row.expired_at).slice(0, 10) !== ed) {
      throw Conflict(`${row.nama} batch ${noBatch} sudah tercatat dengan kedaluwarsa ${String(row.expired_at).slice(0, 10)}, bukan ${ed}. Periksa kembali no. batch / tanggal kedaluwarsa pada kemasan & faktur.`);
    }
  }
}

/**
 * Tambah stok ke batch tertentu (dibuat jika belum ada).
 * Memakai INSERT ... ON DUPLICATE KEY UPDATE yang atomik + mengunci baris.
 * Harga beli batch = RATA-RATA TERTIMBANG (stok lama × harga lama + masuk × harga masuk) agar nilai
 * persediaan di kartu stok sama dengan yang dijurnal saat penerimaan (dulu harga tertimpa harga
 * baris terakhir → HPP/opname/pemusnahan berikutnya dinilai salah). Masuk tanpa harga (retur
 * resep) tidak mengubah harga. Catatan: MySQL mengevaluasi SET dari kiri → harga_beli dihitung
 * SEBELUM qty diperbarui.
 */
export async function masukBatch(conn, { barangId, unitId, noBatch = '-', expiredAt = null, qty, hargaBeli = 0, jenis = 'MASUK', refTipe, refId, keterangan, userId }) {
  const tambah = r2(qty);
  await query(
    `INSERT INTO stok (barang_id, unit_id, no_batch, expired_at, qty, harga_beli) VALUES (?, ?, ?, ?, ?, ?) AS baru
     ON DUPLICATE KEY UPDATE harga_beli = CASE
                               WHEN baru.harga_beli <= 0 THEN stok.harga_beli
                               WHEN stok.qty <= 0 OR stok.harga_beli <= 0 THEN baru.harga_beli
                               ELSE ROUND((stok.qty * stok.harga_beli + baru.qty * baru.harga_beli) / (stok.qty + baru.qty), 2)
                             END,
                             qty = stok.qty + baru.qty,
                             expired_at = COALESCE(baru.expired_at, stok.expired_at)`,
    [barangId, unitId, noBatch, expiredAt, tambah, hargaBeli],
    conn,
  );
  const row = await queryOne('SELECT id, qty FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ? FOR UPDATE', [barangId, unitId, noBatch], conn);
  await catatMutasi(conn, { barangId, unitId, noBatch, jenis, qty: tambah, saldo: row.qty, refTipe, refId, keterangan, userId });
  return { stokId: row.id, saldo: Number(row.qty) };
}

/** Kurangi satu batch spesifik (rusak / kedaluwarsa dimusnahkan). Boleh batch kedaluwarsa. */
export async function kurangiBatch(conn, { barangId, unitId, noBatch, qty, jenis = 'RUSAK_EXPIRED', refTipe, refId, keterangan, userId }) {
  const row = await queryOne('SELECT id, qty FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ? FOR UPDATE', [barangId, unitId, noBatch], conn);
  if (!row) throw Conflict(`Batch ${noBatch} tidak ditemukan di depo ini`);
  const kurang = r2(qty);
  if (Number(row.qty) < kurang) throw Conflict(`Stok batch ${noBatch} hanya ${fmtId(row.qty)}, tidak cukup untuk dikurangi ${fmtId(kurang)}`);
  const saldo = r2(Number(row.qty) - kurang);
  await query('UPDATE stok SET qty = ? WHERE id = ?', [saldo, row.id], conn);
  const mutasiId = await catatMutasi(conn, { barangId, unitId, noBatch, jenis, qty: -kurang, saldo, refTipe, refId, keterangan, userId });
  return { saldo, mutasiId };
}

/**
 * Stock opname: set stok batch = hasil hitung fisik. Selisih dicatat sebagai PENYESUAIAN.
 * @returns {{ sebelum:number, sesudah:number, selisih:number }}
 */
export async function setFisik(conn, { barangId, unitId, noBatch, expiredAt = null, qtyFisik, keterangan, userId }) {
  const fisik = r2(qtyFisik);
  const row = await queryOne('SELECT id, qty FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ? FOR UPDATE', [barangId, unitId, noBatch], conn);
  const sebelum = row ? Number(row.qty) : 0;
  const selisih = r2(fisik - sebelum);
  if (selisih === 0) return { sebelum, sesudah: fisik, selisih };

  if (row) await query('UPDATE stok SET qty = ? WHERE id = ?', [fisik, row.id], conn);
  else await query('INSERT INTO stok (barang_id, unit_id, no_batch, expired_at, qty) VALUES (?, ?, ?, ?, ?)', [barangId, unitId, noBatch, expiredAt, fisik], conn);
  await catatMutasi(conn, { barangId, unitId, noBatch, jenis: 'PENYESUAIAN', qty: selisih, saldo: fisik, refTipe: 'OPNAME', keterangan, userId });
  return { sebelum, sesudah: fisik, selisih };
}

/**
 * Terapkan SELISIH opname (fisik − buku saat snapshot) ke stok batch BERJALAN — mutasi sesudah snapshot tetap utuh.
 * Batch belum ada (ditemukan saat hitung) dibuat dengan harga snapshot agar jurnal selisih lebih bernilai.
 * @returns {{ sebelum:number, sesudah:number, mutasiId:number|null }}
 */
export async function terapkanSelisihOpname(conn, { barangId, unitId, noBatch, expiredAt = null, harga = 0, delta, refId = null, keterangan, userId }) {
  const d = r2(delta);
  const row = await queryOne('SELECT id, qty FROM stok WHERE barang_id = ? AND unit_id = ? AND no_batch = ? FOR UPDATE', [barangId, unitId, noBatch], conn);
  const sebelum = row ? Number(row.qty) : 0;
  if (!d) return { sebelum, sesudah: sebelum, mutasiId: null };
  const sesudah = r2(sebelum + d);
  if (sesudah < 0) {
    throw Conflict(`Batch ${noBatch}: stok berjalan ${fmtId(sebelum)} tidak cukup untuk selisih ${fmtId(d)} (barang sudah keluar sesudah snapshot) — hitung ulang batch ini`);
  }
  if (row) await query('UPDATE stok SET qty = ? WHERE id = ?', [sesudah, row.id], conn);
  else await query('INSERT INTO stok (barang_id, unit_id, no_batch, expired_at, qty, harga_beli) VALUES (?, ?, ?, ?, ?, ?)', [barangId, unitId, noBatch, expiredAt, sesudah, harga], conn);
  const mutasiId = await catatMutasi(conn, { barangId, unitId, noBatch, jenis: 'PENYESUAIAN', qty: d, saldo: sesudah, refTipe: 'OPNAME', refId, keterangan, userId });
  return { sebelum, sesudah, mutasiId };
}

/** Stok layak pakai (belum kedaluwarsa) sebuah barang di depo — tanpa mengunci. */
export async function stokTersedia(barangId, unitId, conn) {
  const row = await queryOne(
    `SELECT COALESCE(SUM(qty), 0) AS qty FROM stok
      WHERE barang_id = ? AND unit_id = ? AND (expired_at IS NULL OR expired_at >= CURDATE())`,
    [barangId, unitId],
    conn,
  );
  return Number(row.qty);
}
