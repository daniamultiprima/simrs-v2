/**
 * LAPORAN KASIR — penerimaan pembayaran per metode / kasir / tanggal.
 * Kategori 'kasir' (izin laporan.kasir): tersedia untuk Kasir tanpa membuka laporan
 * pendapatan/keuangan/klinis. Bentuk keluaran sama dengan laporan.service.js.
 */
import { query } from '../../db/pool.js';
import { BadRequest } from '../../core/errors.js';
import { parseRange, rp } from '../billing/billing.service.js';

const RANGE = (col) => `${col} >= ? AND ${col} < DATE_ADD(?, INTERVAL 1 DAY)`;
const GROUP = {
  metode: { expr: 'b.metode', label: 'Metode bayar', type: 'text', dep: "CONCAT(IF(d.jenis = 'REFUND', 'PENGEMBALIAN DEPOSIT ', 'DEPOSIT MASUK '), d.metode)" },
  kasir: { expr: 'u.nama', label: 'Kasir', type: 'text', dep: 'u.nama' },
  tanggal: { expr: 'DATE(b.waktu)', label: 'Tanggal', type: 'date', dep: "DATE(IF(d.jenis = 'REFUND', d.disetujui_at, d.waktu))" },
};

export async function pembayaran(q) {
  const periode = parseRange(q.dari, q.sampai);
  const g = GROUP[q.group ?? 'metode'];
  if (!g) throw BadRequest('Pengelompokan tidak valid');
  // Uang yang benar-benar masuk/keluar di kasir: pembayaran tagihan (TANPA pemakaian deposit —
  // uangnya sudah diterima saat deposit) + deposit masuk − pengembalian deposit yang disetujui.
  const rows = await query(
    `SELECT grup, SUM(transaksi) AS transaksi, SUM(jumlah) AS jumlah, SUM(batal) AS batal FROM (
       SELECT ${g.expr} AS grup,
              SUM(b.dibatalkan_at IS NULL) AS transaksi,
              ROUND(SUM(IF(b.dibatalkan_at IS NULL, b.jumlah, 0))) AS jumlah,
              SUM(b.dibatalkan_at IS NOT NULL) AS batal
         FROM pembayaran b JOIN pengguna u ON u.id = b.kasir_id
        WHERE ${RANGE('b.waktu')} AND b.metode <> 'DEPOSIT'
        GROUP BY grup
       UNION ALL
       SELECT ${g.dep} AS grup,
              SUM(d.status = 'SAH') AS transaksi,
              ROUND(SUM(IF(d.status = 'SAH', IF(d.jenis = 'REFUND', -d.jumlah, d.jumlah), 0))) AS jumlah,
              SUM(d.status = 'BATAL') AS batal
         FROM deposit_pasien d JOIN pengguna u ON u.id = d.dibuat_oleh
        WHERE d.jenis IN ('TERIMA','REFUND') AND d.status IN ('SAH','BATAL')
          AND ${RANGE("IF(d.jenis = 'REFUND', COALESCE(d.disetujui_at, d.waktu), d.waktu)")}
        GROUP BY grup
     ) x GROUP BY grup ORDER BY ${q.group === 'tanggal' ? 'grup ASC' : 'jumlah DESC'}`,
    [periode.dari, periode.sampai, periode.dari, periode.sampai],
  );
  const total = rows.reduce((a, r) => a + rp(r.jumlah), 0);
  return {
    judul: `Laporan Penerimaan Kasir per ${g.label}`,
    periode,
    columns: [
      { key: 'grup', label: g.label, type: g.type },
      { key: 'transaksi', label: 'Transaksi', type: 'number' },
      { key: 'batal', label: 'Dibatalkan', type: 'number' },
      { key: 'jumlah', label: 'Jumlah diterima', type: 'money' },
    ],
    rows: rows.map((r) => ({ grup: r.grup, transaksi: Number(r.transaksi ?? 0), batal: Number(r.batal ?? 0), jumlah: rp(r.jumlah) })),
    summary: { total, transaksi: rows.reduce((a, r) => a + Number(r.transaksi ?? 0), 0) },
    chart: { type: q.group === 'tanggal' ? 'line' : 'hbar', x: 'grup', y: 'jumlah' },
  };
}

export const REPORTS_KASIR = { pembayaran };
