/**
 * LAPORAN FARMASI PAKET D1 (kategori 'operasional', lihat laporan.akses.js):
 *   waktu-tunggu-obat  capaian waktu tunggu obat racikan (≤ 60') & non-racikan (≤ 30') per depo/tanggal/bulan
 *                      — Kepmenkes 129/2008 (N2-25); ?group=depo|tanggal|bulan &unit_id= (depo) &jenis=
 *   kekosongan-obat    obat yang tidak/sebagian terlayani karena ketersediaan, tindak lanjut (diganti /
 *                      beli di luar) & penggantian biaya pasien JKN (N2-26); ?unit_id= (depo)
 */
import { query } from '../../db/pool.js';
import { BadRequest } from '../../core/errors.js';
import { parseRange } from '../billing/billing.service.js';
import { laporanWaktuTungguObat } from '../farmasi/waktu-tunggu.service.js';

const RANGE = (col) => `${col} >= ? AND ${col} < DATE_ADD(?, INTERVAL 1 DAY)`;

async function waktuTungguObat(q) {
  // Filter "jenis" modul Laporan memakai RJ/IGD/RI; kosong = rawat jalan (cakupan SPM farmasi).
  const PETA = { RJ: 'RAWAT_JALAN', IGD: 'IGD', RI: 'RAWAT_INAP' };
  const jenis = typeof q.jenis === 'string' && q.jenis ? (PETA[q.jenis] ?? q.jenis) : 'RAWAT_JALAN';
  return laporanWaktuTungguObat({ dari: q.dari, sampai: q.sampai, group: q.group || 'depo', depo_id: q.unit_id || undefined, jenis });
}

async function kekosonganObat(q) {
  const periode = parseRange(q.dari, q.sampai);
  const params = [periode.dari, periode.sampai];
  let unit = '';
  if (q.unit_id) {
    if (!/^[1-9]\d{0,15}$/.test(String(q.unit_id))) throw BadRequest('Unit tidak valid');
    unit = ' AND k.depo_id = ?';
    params.push(Number(q.unit_id));
  }
  const rows = await query(
    `SELECT b.kode, b.nama, b.kekuatan, b.satuan, IF(b.is_fornas = 1, 'Ya', 'Tidak') AS fornas,
            COUNT(*) AS kejadian, COUNT(DISTINCT k.resep_id) AS resep, SUM(k.qty_kurang) AS qty_kurang,
            SUM(k.tindak_lanjut = 'DIGANTI') AS diganti, SUM(k.tindak_lanjut = 'BELI_LUAR') AS beli_luar,
            SUM(k.penjamin_jenis = 'BPJS') AS pasien_jkn, SUM(k.hak_penggantian = 1) AS hak_ganti,
            COALESCE(SUM(CASE WHEN k.penggantian_status = 'DIBAYAR' THEN k.nominal_disetujui END), 0) AS nilai_penggantian,
            DATE_FORMAT(MAX(k.created_at), '%Y-%m-%d') AS terakhir
       FROM resep_kekosongan k JOIN barang b ON b.id = k.barang_id
      WHERE k.kekosongan = 1 AND ${RANGE('k.created_at')}${unit}
      GROUP BY b.id, b.kode, b.nama, b.kekuatan, b.satuan, b.is_fornas
      ORDER BY kejadian DESC, qty_kurang DESC`,
    params,
  );
  const n = (v) => Number(v ?? 0);
  const data = rows.map((r) => ({ ...r, nama: `${r.nama}${r.kekuatan ? ` ${r.kekuatan}` : ''}`, kejadian: n(r.kejadian), resep: n(r.resep), qty_kurang: n(r.qty_kurang), diganti: n(r.diganti), beli_luar: n(r.beli_luar), pasien_jkn: n(r.pasien_jkn), hak_ganti: n(r.hak_ganti), nilai_penggantian: n(r.nilai_penggantian) }));
  return {
    judul: 'Laporan Kekosongan Obat (tidak/sebagian terlayani karena ketersediaan)',
    periode,
    columns: [
      { key: 'kode', label: 'Kode', type: 'text' },
      { key: 'nama', label: 'Obat', type: 'text' },
      { key: 'fornas', label: 'FORNAS', type: 'text' },
      { key: 'kejadian', label: 'Kejadian', type: 'number' },
      { key: 'resep', label: 'Resep', type: 'number' },
      { key: 'qty_kurang', label: 'Jumlah kurang', type: 'number' },
      { key: 'satuan', label: 'Satuan', type: 'text' },
      { key: 'diganti', label: 'Diganti', type: 'number' },
      { key: 'beli_luar', label: 'Beli di luar', type: 'number' },
      { key: 'pasien_jkn', label: 'Pasien JKN', type: 'number' },
      { key: 'hak_ganti', label: 'Hak penggantian', type: 'number' },
      { key: 'nilai_penggantian', label: 'Penggantian dibayar', type: 'money' },
      { key: 'terakhir', label: 'Terakhir', type: 'date' },
    ],
    rows: data,
    summary: {
      obat: data.length,
      kejadian: data.reduce((s, r) => s + r.kejadian, 0),
      beli_luar: data.reduce((s, r) => s + r.beli_luar, 0),
      nilai_penggantian: data.reduce((s, r) => s + r.nilai_penggantian, 0),
    },
  };
}

export const REPORTS_OBAT_D1 = {
  'waktu-tunggu-obat': waktuTungguObat,
  'kekosongan-obat': kekosonganObat,
};
