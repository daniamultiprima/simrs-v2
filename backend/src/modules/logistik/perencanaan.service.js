/**
 * PERENCANAAN KEBUTUHAN — metode konsumsi + analisis ABC & VEN.
 *
 * Rumus (per barang, per gudang/depo):
 *   pemakaian_harian  = total keluar (pemakaian + distribusi) selama periode ÷ jumlah hari periode
 *   safety_stock      = pemakaian_harian × hari pengaman
 *   reorder_point     = pemakaian_harian × lead time + safety_stock
 *   stok_maksimum     = pemakaian_harian × (lead time + periode tinjau) + safety_stock
 *   saran_pesan       = bila (stok + dalam pesanan) ≤ reorder_point  →  ceil(stok_maksimum − stok − dalam pesanan), selain itu 0
 *
 * Analisis ABC (berdasarkan nilai pemakaian setahun = pemakaian_harian × 365 × harga):
 *   urutkan nilai terbesar → kumulatif ≤ 80% = A, ≤ 95% = B, sisanya C.
 * Kelas VEN (Vital/Esensial/Non-esensial) diisi manual di data barang.
 * Prioritas pengadaan lazimnya: AV/BV/CV > AE/BE/CE > AN/BN/CN.
 */
import { query } from '../../db/pool.js';
import { r2 } from './logistik.common.js';

/**
 * Hitung saran pemesanan untuk satu barang (fungsi murni — mudah diuji).
 */
export function hitungSaran({ keluar, hariPeriode, leadTime, safetyHari, reviewHari, stok, dalamPesanan }) {
  const harian = hariPeriode > 0 ? Number(keluar) / hariPeriode : 0;
  const safety = harian * safetyHari;
  const rop = harian * leadTime + safety;
  const maks = harian * (leadTime + reviewHari) + safety;
  const posisi = Number(stok) + Number(dalamPesanan);
  const saran = harian > 0 && posisi <= rop ? Math.max(0, Math.ceil(maks - posisi - 1e-9)) : 0;
  return {
    pemakaian_harian: r2(harian),
    pemakaian_bulanan: r2(harian * 30),
    safety_stock: Math.ceil(safety - 1e-9),
    reorder_point: Math.ceil(rop - 1e-9),
    stok_maksimum: Math.ceil(maks - 1e-9),
    hari_tersisa: harian > 0 ? Math.floor(Number(stok) / harian) : null,
    saran_pesan: saran,
  };
}

/** Beri kelas ABC berdasarkan nilai (fungsi murni). Mengembalikan Map id → kelas. */
export function klasifikasiABC(items) {
  const sorted = [...items].sort((a, b) => b.nilai - a.nilai);
  const total = sorted.reduce((s, i) => s + i.nilai, 0);
  const out = new Map();
  let kum = 0;
  for (const it of sorted) {
    if (total <= 0 || it.nilai <= 0) {
      out.set(it.id, 'C');
      continue;
    }
    // Kelas ditentukan oleh posisi kumulatif SEBELUM item ini masuk, agar item
    // terbesar yang sendirian > 80% tetap kelas A.
    const sebelum = kum / total;
    kum += it.nilai;
    out.set(it.id, sebelum < 0.8 ? 'A' : sebelum < 0.95 ? 'B' : 'C');
  }
  return out;
}

/**
 * Laporan perencanaan untuk satu gudang/depo.
 * @param {{ gudangId:number, bulan:number, safetyHari:number, reviewHari:number, hanyaSaran:boolean, q?:string }} p
 */
export async function laporanPerencanaan({ gudangId, bulan = 3, safetyHari = 7, reviewHari = 30, hanyaSaran = false, q }) {
  const params = [gudangId, bulan, gudangId, gudangId, gudangId, gudangId, bulan];
  let search = '';
  if (q) {
    search = 'AND (b.nama LIKE ? OR b.kode LIKE ?)';
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    params.push(like, like);
  }
  const rows = await query(
    `SELECT b.id, b.kode, b.nama, b.satuan, b.jenis, b.kelas_ven, b.lead_time_hari, b.harga_beli, b.stok_minimum,
            -- Konsumsi bersih: keluar + distribusi, dikurangi barang yang dikembalikan unit (selisih terima permintaan unit).
            COALESCE((SELECT -SUM(CASE WHEN m.jenis IN ('KELUAR','TRANSFER_KELUAR') THEN m.qty
                                       WHEN m.jenis = 'TRANSFER_MASUK' AND m.ref_tipe = 'PERMINTAAN_UNIT' THEN m.qty ELSE 0 END)
                        FROM stok_mutasi m
                       WHERE m.barang_id = b.id AND m.unit_id = ? AND m.created_at >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)), 0) AS keluar,
            COALESCE((SELECT SUM(s.qty) FROM stok s WHERE s.barang_id = b.id AND s.unit_id = ?
                         AND (s.expired_at IS NULL OR s.expired_at >= CURDATE())), 0) AS stok,
            COALESCE((SELECT SUM(pi.qty - pi.qty_diterima) FROM logistik_po_item pi JOIN logistik_po p ON p.id = pi.po_id
                       WHERE pi.barang_id = b.id AND p.gudang_id = ? AND p.status IN ('DITERBITKAN','SEBAGIAN')), 0) AS dalam_pesanan
       FROM barang b
      WHERE b.deleted_at IS NULL AND b.aktif = 1
        AND (EXISTS (SELECT 1 FROM stok s2 WHERE s2.barang_id = b.id AND s2.unit_id = ?)
             OR EXISTS (SELECT 1 FROM stok_mutasi m2 WHERE m2.barang_id = b.id AND m2.unit_id = ? AND m2.created_at >= DATE_SUB(CURDATE(), INTERVAL ? MONTH)))
        ${search}
      ORDER BY b.nama
      LIMIT 2000`,
    params,
  );
  // Jumlah hari periode yang sebenarnya (mis. 3 bulan terakhir = 90–92 hari).
  const now = new Date();
  const awal = new Date(now.getFullYear(), now.getMonth() - bulan, now.getDate());
  const hariPeriode = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - awal) / 86_400_000);

  const hasil = rows.map((r) => {
    const s = hitungSaran({ keluar: r.keluar, hariPeriode, leadTime: r.lead_time_hari, safetyHari, reviewHari, stok: r.stok, dalamPesanan: r.dalam_pesanan });
    return { ...r, keluar: Number(r.keluar), stok: Number(r.stok), dalam_pesanan: Number(r.dalam_pesanan), ...s, nilai_tahunan: Math.round(s.pemakaian_harian * 365 * Number(r.harga_beli)), estimasi_biaya: Math.round(s.saran_pesan * Number(r.harga_beli)) };
  });
  const abc = klasifikasiABC(hasil.map((h) => ({ id: h.id, nilai: h.nilai_tahunan })));
  for (const h of hasil) h.kelas_abc = abc.get(h.id);
  const data = hanyaSaran ? hasil.filter((h) => h.saran_pesan > 0) : hasil;
  return {
    parameter: { gudang_id: gudangId, bulan, hari_periode: hariPeriode, safety_hari: safetyHari, review_hari: reviewHari },
    ringkasan: {
      jumlah_barang: hasil.length,
      perlu_pesan: hasil.filter((h) => h.saran_pesan > 0).length,
      estimasi_biaya: hasil.reduce((s, h) => s + h.estimasi_biaya, 0),
      abc: { A: hasil.filter((h) => h.kelas_abc === 'A').length, B: hasil.filter((h) => h.kelas_abc === 'B').length, C: hasil.filter((h) => h.kelas_abc === 'C').length },
    },
    data,
  };
}
