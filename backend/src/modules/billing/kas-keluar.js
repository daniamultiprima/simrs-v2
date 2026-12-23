/**
 * KAS KELUAR KASIR untuk rekap kas harian (tutup shift) — paket F1.
 *
 * Pengembalian biaya obat JKN yang dibeli pasien di luar karena kosong (farmasi/kekosongan.service.js,
 * status DIBAYAR, event `penggantian_obat.dibayar`) diserahkan oleh KASIR → mengurangi kas yang
 * disetor. Dijurnal di akuntansi/posting-f1.js (Dr Beban penggantian obat / Cr KAS.<metode>) dengan
 * tanggal (bayar_at) & nominal (nominal_disetujui) yang SAMA dengan rekap ini.
 */
import { query } from '../../db/pool.js';

const rp = (n) => Math.round(Number(n ?? 0));

/** @param {{ tanggal:string, kasirId?:number|string|null }} p */
export async function rekapPenggantianObat({ tanggal, kasirId }) {
  const where = ["k.penggantian_status = 'DIBAYAR'", 'k.bayar_at >= ?', 'k.bayar_at < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [tanggal, tanggal];
  if (kasirId) {
    where.push('k.bayar_oleh = ?');
    params.push(Number(kasirId));
  }
  const rows = await query(
    `SELECT k.id, k.bayar_no_bukti AS no_bukti, k.bayar_metode AS metode, k.nominal_disetujui AS jumlah, k.bayar_referensi AS referensi,
            k.bayar_penerima AS penerima, k.bayar_at AS waktu, b.nama AS barang_nama, p.nama AS pasien_nama, p.no_rm, u.nama AS kasir_nama
       FROM resep_kekosongan k JOIN barang b ON b.id = k.barang_id LEFT JOIN pasien p ON p.id = k.pasien_id LEFT JOIN pengguna u ON u.id = k.bayar_oleh
      WHERE ${where.join(' AND ')} ORDER BY k.bayar_at`,
    params,
  );
  const sum = (m) => rows.filter((r) => !m || r.metode === m).reduce((a, r) => a + rp(r.jumlah), 0);
  return { total: sum(), tunai: sum('TUNAI'), transfer: sum('TRANSFER'), transaksi: rows.map((r) => ({ ...r, jumlah: rp(r.jumlah) })) };
}
