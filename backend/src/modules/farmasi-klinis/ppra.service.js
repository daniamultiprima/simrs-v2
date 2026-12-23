/**
 * LAPORAN PPRA (PROGNAS 6 — Permenkes 28/2021; WHO AWaRe 2023; WHO ATC/DDD methodology).
 *
 * Kuantitas: DDD per 100 hari rawat (rawat inap) — obat diserahkan dari resep RAWAT_INAP berstatus
 * DISERAHKAN pada periode (qty_diberikan sudah dikurangi retur), dibagi hari rawat (sensus tengah malam:
 * jumlah malam pasien RI dalam periode).
 * Kualitas: distribusi kategori Gyssens; proporsi penggunaan kelompok Access (target WHO ≥ 60%).
 */
import { query, queryOne } from '../../db/pool.js';
import { dddPer100, hitungDdd } from './farmasi-klinis.rules.js';

/** Hari rawat (patient-days) RI dalam periode [dari, sampai]. */
export async function hariRawat({ dari, sampai, unitId = null }) {
  const r = await queryOne(
    `SELECT COALESCE(SUM(GREATEST(0, DATEDIFF(
              LEAST(DATE(COALESCE(k.waktu_selesai, NOW())), DATE_ADD(?, INTERVAL 1 DAY)),
              GREATEST(DATE(COALESCE(k.waktu_mulai, k.waktu_daftar)), ?)))), 0) AS hari
       FROM kunjungan k
      WHERE k.jenis = 'RI' AND k.status <> 'BATAL'
        AND COALESCE(k.waktu_mulai, k.waktu_daftar) < DATE_ADD(?, INTERVAL 1 DAY)
        AND (k.waktu_selesai IS NULL OR k.waktu_selesai >= ?)
        ${unitId ? 'AND k.unit_id = ?' : ''}`,
    [sampai, dari, sampai, dari, ...(unitId ? [unitId] : [])],
  );
  return Number(r.hari ?? 0);
}

export async function laporanPpra({ dari, sampai, unitId = null }) {
  const [hari, pemakaian, permintaan, gyssens, pasienAb] = await Promise.all([
    hariRawat({ dari, sampai, unitId }),
    query(
      `SELECT b.id AS barang_id, b.kode, b.nama, b.kekuatan, b.satuan, b.atc_kode, b.aware, b.ddd_nilai, b.ddd_satuan, b.ddd_rute, b.kandungan_ddd,
              SUM(COALESCE(ri.qty_diberikan, ri.qty)) AS qty, COUNT(DISTINCT r.kunjungan_id) AS pasien
         FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
         JOIN kunjungan k ON k.id = r.kunjungan_id
        WHERE r.jenis = 'RAWAT_INAP' AND r.status = 'DISERAHKAN' AND r.waktu_serah >= ? AND r.waktu_serah < DATE_ADD(?, INTERVAL 1 DAY)
          AND (b.aware IS NOT NULL OR b.atc_kode LIKE 'J01%')
          ${unitId ? 'AND k.unit_id = ?' : ''}
        GROUP BY b.id ORDER BY b.atc_kode, b.nama`,
      [dari, sampai, ...(unitId ? [unitId] : [])],
    ),
    query('SELECT status, aware, COUNT(*) AS n, SUM(darurat) AS darurat FROM ppra_permintaan WHERE created_at >= ? AND created_at < DATE_ADD(?, INTERVAL 1 DAY) GROUP BY status, aware', [dari, sampai]),
    query('SELECT kategori, COUNT(*) AS n FROM ppra_evaluasi WHERE tanggal BETWEEN ? AND ? GROUP BY kategori', [dari, sampai]),
    queryOne(
      `SELECT COUNT(DISTINCT r.kunjungan_id) AS n FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
         JOIN kunjungan k ON k.id = r.kunjungan_id
        WHERE r.jenis = 'RAWAT_INAP' AND r.status = 'DISERAHKAN' AND r.waktu_serah >= ? AND r.waktu_serah < DATE_ADD(?, INTERVAL 1 DAY)
          AND (b.aware IS NOT NULL OR b.atc_kode LIKE 'J01%') ${unitId ? 'AND k.unit_id = ?' : ''}`,
      [dari, sampai, ...(unitId ? [unitId] : [])],
    ),
  ]);

  const items = [];
  const tidakLengkap = [];
  const perAware = { ACCESS: 0, WATCH: 0, RESERVE: 0, TANPA_KATEGORI: 0 };
  let totalDdd = 0;
  for (const p of pemakaian) {
    const ddd = hitungDdd({ qty: Number(p.qty), kandungan_ddd: p.kandungan_ddd, kekuatan: p.kekuatan, ddd_nilai: p.ddd_nilai, ddd_satuan: p.ddd_satuan });
    if (ddd == null || !p.aware) tidakLengkap.push({ barang_id: p.barang_id, nama: p.nama, kurang: [ddd == null ? 'DDD/kandungan' : null, p.aware ? null : 'kategori AWaRe'].filter(Boolean) });
    if (ddd != null) {
      totalDdd += ddd;
      perAware[p.aware ?? 'TANPA_KATEGORI'] += ddd;
    }
    items.push({
      barang_id: p.barang_id, kode: p.kode, nama: p.nama, kekuatan: p.kekuatan, satuan: p.satuan, atc_kode: p.atc_kode, aware: p.aware,
      ddd_who: p.ddd_nilai != null ? `${Number(p.ddd_nilai)} ${p.ddd_satuan} ${p.ddd_rute ?? ''}`.trim() : null,
      qty: Number(p.qty), pasien: Number(p.pasien), jumlah_ddd: ddd, ddd_per_100: ddd == null ? null : dddPer100(ddd, hari),
    });
  }
  const totalDddBulat = Math.round(totalDdd * 100) / 100;
  const persen = (v) => (totalDdd > 0 ? Math.round((v / totalDdd) * 1000) / 10 : null);
  const ringkasPermintaan = { MENUNGGU: 0, DISETUJUI: 0, DITOLAK: 0, DIBATALKAN: 0, darurat: 0 };
  for (const r of permintaan) {
    ringkasPermintaan[r.status] += Number(r.n);
    ringkasPermintaan.darurat += Number(r.darurat ?? 0);
  }
  const totalGyssens = gyssens.reduce((s, g) => s + Number(g.n), 0);
  return {
    periode: { dari, sampai, unit_id: unitId },
    hari_rawat: hari,
    pasien_antibiotik: Number(pasienAb?.n ?? 0),
    total_ddd: totalDddBulat,
    ddd_per_100: dddPer100(totalDdd, hari),
    aware: Object.fromEntries(Object.entries(perAware).map(([k, v]) => [k, { ddd: Math.round(v * 100) / 100, persen: persen(v) }])),
    target_access_persen: 60,
    items,
    tidak_lengkap: tidakLengkap,
    permintaan: ringkasPermintaan,
    gyssens: { total: totalGyssens, per_kategori: Object.fromEntries(gyssens.map((g) => [g.kategori, Number(g.n)])), persen_tepat: totalGyssens ? Math.round((Number(gyssens.find((g) => g.kategori === '0')?.n ?? 0) / totalGyssens) * 1000) / 10 : null },
  };
}
