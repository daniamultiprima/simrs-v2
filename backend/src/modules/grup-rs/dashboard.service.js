/**
 * DASHBOARD GRUP (HUB, N3-04): perbandingan KPI antar-RS per bulan, total grup, drill-down per RS,
 * status sinkron & umur data. Angka rupiah dibuang untuk pembaca tanpa laporan.keuangan.
 */
import { query, queryOne } from '../../db/pool.js';
import { NotFound } from '../../core/errors.js';
import { wajibPeran } from './konfigurasi.js';
import { snapshotPeriode, tanpaKeuangan, totalGrup } from './kpi.js';

export const KPI_INTERVAL_MENIT = (() => {
  const n = Number(process.env.GRUP_RS_KPI_MENIT);
  return Number.isInteger(n) && n >= 5 && n <= 1440 ? n : 60;
})();
/** Data dianggap basi bila lebih tua dari 2× interval tarik + 10 menit. */
const BATAS_BASI_MENIT = KPI_INTERVAL_MENIT * 2 + 10;

const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const tampil = (data, uang) => (data ? (uang ? data : tanpaKeuangan(data)) : null);

export async function dashboard(periode, { uang }) {
  const konf = await wajibPeran('HUB');
  const [anggota, snaps] = await Promise.all([
    query(
      `SELECT id, kode, nama, status, url_web IS NOT NULL AS ada_web, izin_keuangan, kpi_terakhir_tarik_at, kpi_terakhir_sukses_at, kpi_galat, kpi_gagal_beruntun, terakhir_kontak_at
         FROM grup_anggota WHERE status <> 'DICABUT' ORDER BY kode`,
    ),
    snapshotPeriode(periode),
  ]);
  const peta = new Map(snaps.map((s) => [s.rs_kode, s]));
  const baris = (s) => ({
    data: tampil(s ? parse(s.data) : null, uang),
    ditarik_at: s?.ditarik_at ?? null,
    umur_menit: s?.umur_menit == null ? null : Number(s.umur_menit),
    basi: s ? Number(s.umur_menit) > BATAS_BASI_MENIT : true,
  });
  const rs = anggota.map((a) => ({
    kode: a.kode,
    nama: a.nama,
    anggota_id: a.id,
    sumber: 'ANGGOTA',
    status: a.status,
    ada_web: Boolean(a.ada_web),
    izin_keuangan: Boolean(a.izin_keuangan),
    sinkron: {
      terakhir_tarik_at: a.kpi_terakhir_tarik_at,
      terakhir_sukses_at: a.kpi_terakhir_sukses_at,
      galat: a.kpi_galat,
      gagal_beruntun: Number(a.kpi_gagal_beruntun),
      terakhir_kontak_at: a.terakhir_kontak_at,
    },
    ...baris(peta.get(a.kode)),
  }));
  if (konf.ikut_layanan && konf.kode_rs) {
    rs.unshift({ kode: konf.kode_rs, nama: konf.nama_rs, anggota_id: null, sumber: 'HUB', status: 'AKTIF', ada_web: false, izin_keuangan: true, sinkron: null, ...baris(peta.get(konf.kode_rs)) });
  }
  return { periode, interval_menit: KPI_INTERVAL_MENIT, batas_basi_menit: BATAS_BASI_MENIT, rs, total: totalGrup(rs.map((r) => r.data), { uang }) };
}

export async function drilldown(kode, { bulan, uang }) {
  const konf = await wajibPeran('HUB');
  const a = await queryOne('SELECT id, kode, nama, status, url_web IS NOT NULL AS ada_web, aktivasi_at, terakhir_kontak_at, versi_aplikasi, kpi_terakhir_tarik_at, kpi_terakhir_sukses_at, kpi_galat FROM grup_anggota WHERE kode = ?', [kode]);
  if (!a && kode !== konf.kode_rs) throw NotFound('RS grup');
  const rows = await query(
    'SELECT periode, data, dihitung_at, ditarik_at, TIMESTAMPDIFF(MINUTE, ditarik_at, NOW()) AS umur_menit FROM grup_kpi_snapshot WHERE rs_kode = ? ORDER BY periode DESC LIMIT ?',
    [kode, bulan],
  );
  return {
    rs: a ? { ...a, ada_web: Boolean(a.ada_web), sumber: 'ANGGOTA' } : { kode: konf.kode_rs, nama: konf.nama_rs, status: 'AKTIF', sumber: 'HUB' },
    riwayat: rows.map((r) => ({ periode: r.periode, data: tampil(parse(r.data), uang), dihitung_at: r.dihitung_at, ditarik_at: r.ditarik_at, umur_menit: Number(r.umur_menit) })),
  };
}

export async function logM2M({ arah, mitra, limit, offset }) {
  const where = ['1=1'];
  const params = [];
  if (arah) {
    where.push('arah = ?');
    params.push(arah);
  }
  if (mitra) {
    where.push('mitra_kode = ?');
    params.push(mitra);
  }
  const w = where.join(' AND ');
  const [rows, total] = await Promise.all([
    query(`SELECT * FROM grup_m2m_log WHERE ${w} ORDER BY id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]),
    queryOne(`SELECT COUNT(*) AS n FROM grup_m2m_log WHERE ${w}`, params),
  ]);
  return { rows, total: Number(total.n) };
}
