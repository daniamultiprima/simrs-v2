/**
 * WAKTU TUNGGU PELAYANAN OBAT (N2-25) — dipisah RACIKAN & NON-RACIKAN.
 *
 * Standar Pelayanan Minimal RS (Kepmenkes 129/Menkes/SK/II/2008, farmasi):
 *   - waktu tunggu pelayanan obat jadi (non-racikan) ≤ 30 menit
 *   - waktu tunggu pelayanan obat racikan ≤ 60 menit
 *   Definisi: tenggang waktu mulai pasien menyerahkan resep sampai menerima obat.
 *   (Penjelasan Ditjen Keslan: https://keslan.kemkes.go.id/view_artikel/4229/)
 *
 * Penerapan di SIMRS (resep elektronik):
 *   MULAI   = saat resep "diserahkan" ke farmasi:
 *             - resep RME rawat jalan: yang LEBIH AKHIR dari waktu resep ditulis & selesai layanan poli
 *               (TaskID 5) — pasien baru menunggu di farmasi setelah keluar ruang periksa;
 *             - resep luar / penjualan bebas / lainnya: waktu resep diterima di depo.
 *   SELESAI = waktu obat diserahkan (resep.waktu_serah).
 *   Jenis   = resep.racikan (penanda per resep; otomatis dari item racikan, dapat dikoreksi apoteker).
 * Rincian tahap: tunggu telaah (mulai → telaah), penyiapan (telaah → siap), tunggu diambil (siap → serah).
 */
import { query } from '../../db/pool.js';
import { BadRequest } from '../../core/errors.js';
import { parseRange } from '../billing/billing.service.js';

export const STANDAR_MENIT = { non_racikan: 30, racikan: 60 };
const JENIS = ['RAWAT_JALAN', 'IGD', 'RAWAT_INAP', 'PULANG', 'BEBAS'];

/** Ekspresi SQL waktu mulai tunggu (alias r = resep, kw5 = kunjungan_waktu task 5). */
const MULAI = 'GREATEST(r.waktu_resep, COALESCE(kw5.waktu, r.waktu_resep))';
const MENIT = (a, b) => `TIMESTAMPDIFF(SECOND, ${a}, ${b}) / 60`;

const GRUP = {
  depo: { expr: 'd.nama', label: 'Depo' },
  tanggal: { expr: "DATE_FORMAT(r.waktu_serah, '%Y-%m-%d')", label: 'Tanggal' },
  bulan: { expr: "DATE_FORMAT(r.waktu_serah, '%Y-%m')", label: 'Bulan' },
};

/**
 * Bangun klausa filter bersama.
 * @param {{ dari:string, sampai:string, jenis?:string, depo_id?:number|string, depoIds?:number[]|null }} f
 */
function filter(f) {
  const where = ["r.status = 'DISERAHKAN'", 'r.waktu_serah >= ? AND r.waktu_serah < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [f.dari, f.sampai];
  const jenis = String(f.jenis ?? 'RAWAT_JALAN');
  if (jenis !== 'SEMUA') {
    const list = jenis.split(',').filter(Boolean);
    if (!list.length || list.some((j) => !JENIS.includes(j))) throw BadRequest('Jenis resep tidak valid');
    where.push('r.jenis IN (?)');
    params.push(list);
  }
  if (f.depo_id) {
    if (!/^[1-9]\d{0,15}$/.test(String(f.depo_id))) throw BadRequest('Depo tidak valid');
    where.push('r.depo_id = ?');
    params.push(Number(f.depo_id));
  }
  if (Array.isArray(f.depoIds)) {
    where.push(f.depoIds.length ? 'r.depo_id IN (?)' : '0 = 1');
    if (f.depoIds.length) params.push(f.depoIds);
  }
  return { sql: where.join(' AND '), params };
}

const FROM = `resep r
  JOIN unit d ON d.id = r.depo_id
  LEFT JOIN kunjungan_waktu kw5 ON kw5.kunjungan_id = r.kunjungan_id AND kw5.task_id = 5`;

const angka = (v, d = 1) => (v === null || v === undefined ? null : Math.round(Number(v) * 10 ** d) / 10 ** d);
const blok = (row, standar) => {
  const n = Number(row?.n ?? 0);
  const memenuhi = Number(row?.memenuhi ?? 0);
  return {
    standar_menit: standar,
    jumlah: n,
    rata_menit: n ? angka(row.rata) : null,
    maks_menit: n ? angka(row.maks) : null,
    memenuhi: n ? memenuhi : 0,
    persen_memenuhi: n ? angka((memenuhi / n) * 100, 2) : null,
    rata_tunggu_telaah: n ? angka(row.t_telaah) : null,
    rata_penyiapan: n ? angka(row.t_siap) : null,
    rata_tunggu_ambil: n ? angka(row.t_ambil) : null,
  };
};

const AGG = `COUNT(*) AS n,
  AVG(m) AS rata, MAX(m) AS maks,
  SUM(m <= IF(racikan = 1, ${STANDAR_MENIT.racikan}, ${STANDAR_MENIT.non_racikan})) AS memenuhi,
  AVG(t_telaah) AS t_telaah, AVG(t_siap) AS t_siap, AVG(t_ambil) AS t_ambil`;

/** Subkueri per resep (menit tunggu & tahap), sudah difilter. */
function basis(f, grupExpr = "''") {
  const { sql, params } = filter(f);
  return {
    sql: `SELECT r.id, r.racikan, ${grupExpr} AS grup,
                 ${MENIT(MULAI, 'r.waktu_serah')} AS m,
                 IF(r.waktu_telaah IS NULL, NULL, GREATEST(0, ${MENIT(MULAI, 'r.waktu_telaah')})) AS t_telaah,
                 IF(r.waktu_telaah IS NULL OR r.waktu_siap IS NULL, NULL, GREATEST(0, ${MENIT('r.waktu_telaah', 'r.waktu_siap')})) AS t_siap,
                 IF(r.waktu_siap IS NULL, NULL, GREATEST(0, ${MENIT('r.waktu_siap', 'r.waktu_serah')})) AS t_ambil
            FROM ${FROM}
           WHERE ${sql} AND r.waktu_serah >= ${MULAI}`,
    params,
  };
}

/**
 * Capaian waktu tunggu obat untuk halaman farmasi.
 * @param {{ dari?:string, sampai?:string, jenis?:string, depo_id?:any, group?:string, depoIds?:number[]|null }} q
 */
export async function capaianWaktuTunggu(q) {
  const periode = parseRange(q.dari, q.sampai, { defaultDays: 30 });
  const g = GRUP[q.group ?? 'depo'];
  if (!g) throw BadRequest('Pengelompokan tidak valid');
  const f = { ...q, dari: periode.dari, sampai: periode.sampai };
  const b0 = basis(f);
  const bg = basis(f, g.expr);
  const [ringkas, perGrup, terlama] = await Promise.all([
    query(`SELECT racikan, ${AGG} FROM (${b0.sql}) x GROUP BY racikan`, b0.params),
    query(`SELECT grup, racikan, ${AGG} FROM (${bg.sql}) x GROUP BY grup, racikan ORDER BY grup`, bg.params),
    (async () => {
      const { sql, params } = filter(f);
      return query(
        `SELECT r.id, r.no_resep, r.jenis, r.racikan, d.nama AS depo_nama, r.waktu_resep, r.waktu_serah,
                ROUND(${MENIT(MULAI, 'r.waktu_serah')}, 1) AS menit
           FROM ${FROM}
          WHERE ${sql} AND r.waktu_serah >= ${MULAI}
            AND ${MENIT(MULAI, 'r.waktu_serah')} > IF(r.racikan = 1, ${STANDAR_MENIT.racikan}, ${STANDAR_MENIT.non_racikan})
          ORDER BY menit DESC LIMIT 20`,
        params,
      );
    })(),
  ]);
  const byR = (rows, rac) => rows.find((r) => Number(r.racikan) === rac);
  const total = ringkas.reduce(
    (acc, r) => ({ n: acc.n + Number(r.n), memenuhi: acc.memenuhi + Number(r.memenuhi) }),
    { n: 0, memenuhi: 0 },
  );
  const grupMap = new Map();
  for (const r of perGrup) {
    if (!grupMap.has(r.grup)) grupMap.set(r.grup, { grup: r.grup, non_racikan: blok(null, STANDAR_MENIT.non_racikan), racikan: blok(null, STANDAR_MENIT.racikan) });
    grupMap.get(r.grup)[Number(r.racikan) === 1 ? 'racikan' : 'non_racikan'] = blok(r, Number(r.racikan) === 1 ? STANDAR_MENIT.racikan : STANDAR_MENIT.non_racikan);
  }
  return {
    periode,
    jenis: q.jenis ?? 'RAWAT_JALAN',
    group: q.group ?? 'depo',
    standar: STANDAR_MENIT,
    dasar: 'Kepmenkes 129/Menkes/SK/II/2008 (SPM RS — farmasi)',
    non_racikan: blok(byR(ringkas, 0), STANDAR_MENIT.non_racikan),
    racikan: blok(byR(ringkas, 1), STANDAR_MENIT.racikan),
    total: { jumlah: total.n, memenuhi: total.memenuhi, persen_memenuhi: total.n ? angka((total.memenuhi / total.n) * 100, 2) : null },
    per_grup: [...grupMap.values()],
    melebihi_standar: terlama.map((t) => ({ ...t, racikan: Number(t.racikan), menit: Number(t.menit) })),
  };
}

/** Bentuk laporan generik (modul Laporan, ekspor CSV): satu baris per grup × jenis resep. */
export async function laporanWaktuTungguObat(q) {
  const d = await capaianWaktuTunggu(q);
  const rows = [];
  for (const g of d.per_grup) {
    for (const [key, label] of [['non_racikan', 'Non-racikan'], ['racikan', 'Racikan']]) {
      const b = g[key];
      if (!b.jumlah) continue;
      rows.push({ grup: g.grup, jenis: label, standar: b.standar_menit, jumlah: b.jumlah, rata: b.rata_menit, maks: b.maks_menit, memenuhi: b.memenuhi, persen: b.persen_memenuhi, telaah: b.rata_tunggu_telaah, siap: b.rata_penyiapan, ambil: b.rata_tunggu_ambil });
    }
  }
  return {
    judul: 'Waktu Tunggu Pelayanan Obat — Racikan (≤ 60 menit) & Non-racikan (≤ 30 menit)',
    periode: d.periode,
    columns: [
      { key: 'grup', label: GRUP[d.group].label, type: 'text' },
      { key: 'jenis', label: 'Jenis resep', type: 'text' },
      { key: 'standar', label: 'Standar (menit)', type: 'number' },
      { key: 'jumlah', label: 'Jumlah resep', type: 'number' },
      { key: 'rata', label: 'Rata-rata (menit)', type: 'number' },
      { key: 'maks', label: 'Terlama (menit)', type: 'number' },
      { key: 'memenuhi', label: 'Memenuhi standar', type: 'number' },
      { key: 'persen', label: '% memenuhi', type: 'percent' },
      { key: 'telaah', label: 'Tunggu telaah', type: 'number' },
      { key: 'siap', label: 'Penyiapan', type: 'number' },
      { key: 'ambil', label: 'Tunggu diambil', type: 'number' },
    ],
    rows,
    summary: {
      non_racikan_persen: d.non_racikan.persen_memenuhi,
      racikan_persen: d.racikan.persen_memenuhi,
      non_racikan_rata: d.non_racikan.rata_menit,
      racikan_rata: d.racikan.rata_menit,
    },
  };
}
