/**
 * ACSN (Accession Number) item order radiologi — dipanggil DI DALAM transaksi pembuatan order
 * (penunjang.service.js#createOrderTx) sehingga setiap item radiologi langsung punya ACSN unik
 * ≤ 16 karakter dan baris pemantauan ImagingStudy (imaging_pantau, migrasi 611/680).
 *
 * Berkas ini sengaja kecil (hanya pool DB & builder murni) agar penunjang.service.js tidak
 * mengimpor seluruh modul SATUSEHAT.
 */
import { query } from '../../db/pool.js';
import { buatAcsn } from './builders/imaging.js';

/**
 * Isi ACSN item radiologi yang belum punya & buat baris pemantauan (idempoten).
 * @param {import('mysql2/promise').PoolConnection|null|undefined} conn transaksi aktif (null/undefined = pool)
 * @param {number} orderId
 * @returns {Promise<{ itemId:number, acsn:string }[]>}
 */
export async function siapkanAcsnTx(conn, orderId) {
  conn = conn ?? undefined; // null → koneksi pool bawaan (query() memakai default param)
  const items = await query(
    `SELECT oi.id, oi.acsn, oi.status, o.kunjungan_id, o.jenis, DATE_FORMAT(o.waktu_order, '%Y-%m-%d') AS tanggal, l.dicom_modalitas
       FROM order_penunjang_item oi JOIN order_penunjang o ON o.id = oi.order_id JOIN layanan l ON l.id = oi.layanan_id
      WHERE oi.order_id = ? ORDER BY oi.id`,
    [orderId],
    conn,
  );
  const out = [];
  for (const it of items) {
    if (it.jenis !== 'RADIOLOGI') continue;
    let acsn = it.acsn;
    if (!acsn) {
      acsn = buatAcsn(it.id, it.tanggal);
      await query('UPDATE order_penunjang_item SET acsn = ? WHERE id = ? AND acsn IS NULL', [acsn, it.id], conn);
    }
    if (it.status !== 'BATAL') {
      await query(
        'INSERT IGNORE INTO imaging_pantau (order_item_id, order_id, kunjungan_id, acsn, modalitas) VALUES (?, ?, ?, ?, ?)',
        [it.id, orderId, it.kunjungan_id, acsn, it.dicom_modalitas ?? null],
        conn,
      );
    }
    out.push({ itemId: it.id, acsn });
  }
  return out;
}
