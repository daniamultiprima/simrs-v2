/**
 * PEMBATALAN TAGIHAN YANG KONSISTEN DENGAN AKUNTANSI — dipakai setiap jalur yang menjadikan tagihan BATAL
 * (kunjungan batal, MCU batal, resep bebas batal / retur penuh, sesi HD batal).
 *
 * Masalah yang diperbaiki: tagihan yang pernah FINAL sudah dijurnal (Dr Piutang / Cr Pendapatan) dan punya kartu
 * piutang. Dulu status cukup diubah ke BATAL → pendapatan & piutang tetap tercatat (piutang hantu, pendapatan
 * fiktif). Kasus yang sama terjadi pada tagihan yang sempat FINAL lalu dibuka kembali (jurnalnya tetap aktif
 * sampai difinalkan ulang).
 *
 * Aturan (dalam transaksi pemanggil, baris tagihan dikunci di sini):
 *  - ada pembayaran / pembayaran online MENUNGGU / masuk invoice penjamin / piutang sudah diterima atau dihapus
 *    → DITOLAK (selesaikan dulu di kasir / piutang);
 *  - jurnal TAGIHAN_FINAL aktif → dibalik (jurnal pembalik, periode tutup jatuh ke periode buka);
 *  - kartu piutang → nominal 0, status BATAL;
 *  - item tagihan → dihapus lunak ([BATAL]) & total dihitung ulang; status BATAL.
 */
import { query, queryOne } from '../../db/pool.js';
import { Conflict } from '../../core/errors.js';
import { findActive, reverseJurnal } from '../akuntansi/jurnal.service.js';
import { toSen } from '../akuntansi/money.js';
import { recalc } from './billing.core.js';

/**
 * @param {import('mysql2/promise').PoolConnection} conn
 * @param {number} tagihanId
 * @param {{ alasan: string, userId?: number|null, hanyaStatus?: string[], lewatiBilaTerkunci?: boolean }} opsi
 *   hanyaStatus: lewati (tanpa error) bila status lain; lewatiBilaTerkunci: kembalikan false (bukan error) bila ada
 *   pembayaran / QRIS menunggu / invoice / penerimaan piutang — untuk jalur pembatalan yang dulu memang melewati
 *   tagihan semacam itu (MCU, resep bebas, sesi HD).
 * @returns {Promise<boolean>} true bila tagihan dibatalkan
 */
export async function batalkanTagihan(conn, tagihanId, { alasan, userId = null, hanyaStatus = ['TERBUKA', 'FINAL'], lewatiBilaTerkunci = false } = {}) {
  const tolak = (pesan) => {
    if (lewatiBilaTerkunci) return false;
    throw Conflict(pesan);
  };
  const t = await queryOne('SELECT id, no_tagihan, status, dibayar FROM tagihan WHERE id = ? FOR UPDATE', [tagihanId], conn);
  if (!t || t.status === 'BATAL') return false;
  if (!hanyaStatus.includes(t.status)) return false;
  if (t.status === 'LUNAS' || toSen(t.dibayar) > 0) return tolak(`Tagihan ${t.no_tagihan} sudah memiliki pembayaran. Batalkan pembayaran di kasir terlebih dahulu.`);
  const online = await queryOne("SELECT order_id FROM pembayaran_online WHERE tagihan_id = ? AND status = 'MENUNGGU' LIMIT 1", [tagihanId], conn);
  if (online) return tolak(`Tagihan ${t.no_tagihan} masih punya pembayaran online/QRIS yang menunggu (${online.order_id}). Batalkan dulu.`);
  const inv = await queryOne(
    "SELECT i.no_invoice FROM invoice_penjamin_item it JOIN invoice_penjamin i ON i.id = it.invoice_id WHERE it.tagihan_id = ? AND i.status <> 'BATAL' LIMIT 1",
    [tagihanId],
    conn,
  );
  if (inv) return tolak(`Tagihan ${t.no_tagihan} sudah masuk invoice penjamin ${inv.no_invoice} — batalkan invoice tersebut terlebih dahulu.`);
  const pt = await queryOne('SELECT COUNT(*) AS n FROM piutang WHERE tagihan_id = ? AND (terbayar > 0 OR dihapus > 0) FOR UPDATE', [tagihanId], conn);
  if (Number(pt.n)) return tolak(`Piutang tagihan ${t.no_tagihan} sudah memiliki penerimaan/penghapusan — selesaikan di Akuntansi → Piutang.`);

  const j = await findActive(conn, 'TAGIHAN_FINAL', 'tagihan', tagihanId);
  if (j?.status === 'POSTED') await reverseJurnal(conn, j.id, { alasan: `Tagihan ${t.no_tagihan} dibatalkan: ${alasan}`.slice(0, 255), userId });
  await query("UPDATE piutang SET nominal = 0, status = 'BATAL' WHERE tagihan_id = ?", [tagihanId], conn);
  await query(
    "UPDATE tagihan_item SET deleted_at = NOW(), ref_tipe = NULL, ref_id = NULL, deskripsi = LEFT(CONCAT('[BATAL] ', deskripsi), 255) WHERE tagihan_id = ? AND deleted_at IS NULL",
    [tagihanId],
    conn,
  );
  await recalc(conn, tagihanId);
  await query("UPDATE tagihan SET status = 'BATAL' WHERE id = ?", [tagihanId], conn);
  return true;
}
