/**
 * KPI AGREGAT LOKAL UNTUK KONSOLIDASI GRUP (N3-04) — dihitung di RS SUMBER, ditarik hub.
 *
 * HANYA angka agregat per bulan kalender — tidak ada baris/identitas pasien:
 *   kunjungan RJ/IGD/RI & pasien baru, indikator RI (BOR/ALOS/TOI/BTO/NDR/GDR — rumus RL SIRS
 *   lewat data mart modules/bi), keuangan (pendapatan & penerimaan — HANYA bila diminta hub DAN
 *   diizinkan anggota), klaim JKN per status (pending/dispute/…; nilai rupiah hanya bila keuangan),
 *   INM (PMK 30/2022 — capaian tingkat RS bulan itu), kepatuhan 5 modul SATUSEHAT (SE 971/2026).
 * Skema zod `kpiSchema` dipakai hub untuk memvalidasi & MEMBUANG field asing dari respons anggota.
 */
import { z } from 'zod';
import { query } from '../../db/pool.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { BadRequest } from '../../core/errors.js';
import { ringkasan } from '../bi/bi.service.js';
import { indikatorRuang } from '../pelaporan/rl.service.js';

export const PERIODE_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Rentang tanggal sebuah bulan (sampai = hari ini bila bulan berjalan). */
export function rentangPeriode(periode, hariIni = formatDate()) {
  if (!PERIODE_RE.test(String(periode))) throw BadRequest('Periode harus berformat YYYY-MM');
  const [y, m] = periode.split('-').map(Number);
  const dari = `${periode}-01`;
  const akhir = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  if (dari > hariIni) throw BadRequest('Periode belum berjalan');
  return { dari, sampai: akhir < hariIni ? akhir : hariIni };
}

/** Periode bulan ke-n mundur dari bulan `periode` (0 = bulan itu sendiri). */
export function periodeMundur(periode, n) {
  const [y, m] = periode.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 - n, 1));
  return d.toISOString().slice(0, 7);
}

const n = (v) => Number(v ?? 0);
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const persen = (a, b) => (b ? r2((a / b) * 100) : null);

const BELUM_DIAJUKAN = ['DRAFT', 'KODING', 'SIAP', 'GROUPED', 'FINAL'];

async function kpiKlaim({ dari, sampai, keuangan }) {
  const rows = await query(
    `SELECT kl.status, COUNT(*) AS jml, SUM(kl.tarif_klaim) AS tarif_klaim, SUM(kl.nominal_dibayar) AS dibayar
       FROM klaim kl JOIN kunjungan k ON k.id = kl.kunjungan_id
      WHERE k.waktu_selesai >= ? AND k.waktu_selesai < DATE_ADD(?, INTERVAL 1 DAY)
      GROUP BY kl.status`,
    [dari, sampai],
  );
  const per = Object.fromEntries(rows.map((r) => [r.status, r]));
  const jml = (...st) => st.reduce((a, s) => a + n(per[s]?.jml), 0);
  const nilai = (kolom, ...st) => st.reduce((a, s) => a + n(per[s]?.[kolom]), 0);
  const total = rows.reduce((a, r) => a + n(r.jml), 0);
  const diajukan = jml('TERKIRIM', 'LAYAK', 'PENDING', 'DISPUTE', 'TIDAK_LAYAK', 'DIBAYAR');
  return {
    total,
    belum_diajukan: jml(...BELUM_DIAJUKAN),
    diajukan,
    pending: jml('PENDING'),
    dispute: jml('DISPUTE'),
    tidak_layak: jml('TIDAK_LAYAK'),
    layak: jml('LAYAK'),
    dibayar: jml('DIBAYAR'),
    persen_pending: persen(jml('PENDING', 'DISPUTE'), diajukan),
    nilai: keuangan
      ? {
          tarif_klaim: r2(nilai('tarif_klaim', ...Object.keys(per))),
          pending: r2(nilai('tarif_klaim', 'PENDING', 'DISPUTE')),
          dibayar: r2(nilai('dibayar', 'DIBAYAR')),
        }
      : null,
  };
}

async function kpiMutu(periode) {
  const rows = await query(
    `SELECT i.kode, i.nama, i.satuan, i.arah, i.target, c.nilai
       FROM mutu_indikator i
       LEFT JOIN mutu_capaian c ON c.indikator_id = i.id AND c.unit_id = 0 AND c.periode = ?
      WHERE i.kategori = 'INM' AND i.aktif = 1
      ORDER BY i.urutan, i.kode`,
    [periode],
  );
  const rincian = rows.map((r) => {
    const nilai = r.nilai == null ? null : Number(r.nilai);
    const target = Number(r.target);
    const memenuhi = nilai == null ? null : r.arah === 'TURUN' ? nilai <= target : nilai >= target;
    return { kode: r.kode, nama: r.nama, satuan: r.satuan, arah: r.arah, target, nilai, memenuhi };
  });
  const terisi = rincian.filter((r) => r.nilai != null).length;
  const memenuhi = rincian.filter((r) => r.memenuhi === true).length;
  return { indikator: rincian.length, terisi, memenuhi_target: memenuhi, persen_memenuhi: persen(memenuhi, terisi), rincian };
}

async function kpiSatusehat({ dari, sampai }) {
  try {
    const { ringkasanKepatuhan } = await import('../satusehat/kepatuhan.service.js');
    const r = await ringkasanKepatuhan({ dari, sampai });
    return { total_kunjungan: n(r.total_kunjungan), modul: r.ringkasan.map((m) => ({ modul: m.modul, wajib: n(m.wajib), terpenuhi: n(m.terpenuhi), persen: m.persen ?? null })) };
  } catch (err) {
    // Modul/tabel SATUSEHAT belum terpasang di instalasi ini → indikator tidak tersedia (bukan galat).
    if (err?.code === 'ER_NO_SUCH_TABLE' || err?.code === 'ER_BAD_FIELD_ERROR' || err?.code === 'ERR_MODULE_NOT_FOUND') return null;
    throw err;
  }
}

/**
 * Hitung KPI agregat RS ini untuk satu bulan.
 * @param {{ periode:string, keuangan:boolean }} o  keuangan = hub meminta DAN anggota mengizinkan
 */
export async function hitungKpiLokal({ periode, keuangan }) {
  const { dari, sampai } = rentangPeriode(periode);
  const [rk, klaim, mutu, satusehat] = await Promise.all([
    ringkasan({ dari, sampai, uang: keuangan }),
    kpiKlaim({ dari, sampai, keuangan }),
    kpiMutu(periode),
    kpiSatusehat({ dari, sampai }),
  ]);
  const ri = rk.rawat_inap;
  return {
    versi: 1,
    periode,
    dari,
    sampai,
    kunjungan: { rj: n(rk.kunjungan.RJ), igd: n(rk.kunjungan.IGD), ri: n(rk.kunjungan.RI), total: n(rk.kunjungan.total), pasien_baru: n(rk.kunjungan.pasien_baru) },
    rawat_inap: {
      bor: ri.bor ?? null,
      alos: ri.alos ?? null,
      toi: ri.toi ?? null,
      bto: ri.bto ?? null,
      ndr: ri.ndr ?? null,
      gdr: ri.gdr ?? null,
      pasien_keluar: n(ri.pasien_keluar),
      hari_perawatan: n(ri.hari_perawatan),
      lama_dirawat: n(ri.lama_dirawat),
      mati: n(ri.mati),
      mati48: n(ri.mati48),
      tt_rerata: n(ri.tt_rerata),
      hari_terhitung: n(ri.hari_terhitung),
    },
    keuangan: keuangan && rk.keuangan ? { pendapatan: n(rk.keuangan.pendapatan), penerimaan: n(rk.keuangan.penerimaan) } : null,
    klaim,
    mutu,
    satusehat,
    data_mart_dihitung_at: rk.data_mart?.dihitung_at ?? null,
    dihitung_at: formatDateTime(),
  };
}

// ---- Validasi respons anggota (di hub) -------------------------------------------------------
const angka = z.number().finite();
const angkaNull = angka.nullable();
const tglWaktu = z.string().max(30).nullable();

export const kpiSchema = z.object({
  versi: z.literal(1),
  periode: z.string().regex(PERIODE_RE),
  dari: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sampai: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  kunjungan: z.object({ rj: angka, igd: angka, ri: angka, total: angka, pasien_baru: angka }),
  rawat_inap: z.object({
    bor: angkaNull, alos: angkaNull, toi: angkaNull, bto: angkaNull, ndr: angkaNull, gdr: angkaNull,
    pasien_keluar: angka, hari_perawatan: angka, lama_dirawat: angka, mati: angka, mati48: angka, tt_rerata: angka, hari_terhitung: angka,
  }),
  keuangan: z.object({ pendapatan: angka, penerimaan: angka }).nullable(),
  klaim: z.object({
    total: angka, belum_diajukan: angka, diajukan: angka, pending: angka, dispute: angka, tidak_layak: angka, layak: angka, dibayar: angka,
    persen_pending: angkaNull,
    nilai: z.object({ tarif_klaim: angkaNull, pending: angkaNull, dibayar: angkaNull }).nullable(),
  }),
  mutu: z.object({
    indikator: angka, terisi: angka, memenuhi_target: angka, persen_memenuhi: angkaNull,
    rincian: z.array(z.object({ kode: z.string().max(30), nama: z.string().max(200), satuan: z.string().max(10), arah: z.enum(['NAIK', 'TURUN']), target: angka, nilai: angkaNull, memenuhi: z.boolean().nullable() })).max(100),
  }),
  satusehat: z.object({ total_kunjungan: angka, modul: z.array(z.object({ modul: z.string().max(20), wajib: angka, terpenuhi: angka, persen: angkaNull })).max(10) }).nullable(),
  data_mart_dihitung_at: tglWaktu,
  dihitung_at: tglWaktu,
});

/** Buang angka rupiah (untuk pembaca dashboard tanpa laporan.keuangan). */
export function tanpaKeuangan(data) {
  if (!data) return data;
  return { ...data, keuangan: null, klaim: data.klaim ? { ...data.klaim, nilai: null } : data.klaim };
}

/**
 * Total grup dari beberapa potret KPI. Indikator RI dihitung ulang dari komponennya (BUKAN rerata
 * persentase): A = Σ TT rerata, t = hari terhitung terpanjang, HP/D/LD/mati dijumlah.
 */
export function totalGrup(daftar, { uang }) {
  const ada = daftar.filter(Boolean);
  const jumlah = (f) => ada.reduce((a, d) => a + n(f(d)), 0);
  const t = Math.max(0, ...ada.map((d) => n(d.rawat_inap?.hari_terhitung)));
  const A = jumlah((d) => d.rawat_inap?.tt_rerata);
  const ri = indikatorRuang({ A, t, HP: jumlah((d) => d.rawat_inap?.hari_perawatan), D: jumlah((d) => d.rawat_inap?.pasien_keluar), LD: jumlah((d) => d.rawat_inap?.lama_dirawat), mati: jumlah((d) => d.rawat_inap?.mati), mati48: jumlah((d) => d.rawat_inap?.mati48) });
  const keu = ada.filter((d) => d.keuangan);
  const diajukan = jumlah((d) => d.klaim?.diajukan);
  const ss = ada.filter((d) => d.satusehat);
  const modul = ['ENCOUNTER', 'CONDITION', 'MEDICATION', 'SPECIMEN', 'IMAGINGSTUDY'].map((m) => {
    const wajib = ss.reduce((a, d) => a + n(d.satusehat.modul.find((x) => x.modul === m)?.wajib), 0);
    const terpenuhi = ss.reduce((a, d) => a + n(d.satusehat.modul.find((x) => x.modul === m)?.terpenuhi), 0);
    return { modul: m, wajib, terpenuhi, persen: persen(terpenuhi, wajib) };
  });
  const terisi = jumlah((d) => d.mutu?.terisi);
  return {
    jumlah_rs: ada.length,
    kunjungan: { rj: jumlah((d) => d.kunjungan?.rj), igd: jumlah((d) => d.kunjungan?.igd), ri: jumlah((d) => d.kunjungan?.ri), total: jumlah((d) => d.kunjungan?.total), pasien_baru: jumlah((d) => d.kunjungan?.pasien_baru) },
    rawat_inap: { ...ri, pasien_keluar: jumlah((d) => d.rawat_inap?.pasien_keluar), hari_perawatan: jumlah((d) => d.rawat_inap?.hari_perawatan), tt_rerata: r2(A) },
    keuangan: uang && keu.length ? { pendapatan: r2(keu.reduce((a, d) => a + n(d.keuangan.pendapatan), 0)), penerimaan: r2(keu.reduce((a, d) => a + n(d.keuangan.penerimaan), 0)), jumlah_rs: keu.length } : null,
    klaim: { total: jumlah((d) => d.klaim?.total), diajukan, pending: jumlah((d) => d.klaim?.pending), dispute: jumlah((d) => d.klaim?.dispute), persen_pending: persen(jumlah((d) => d.klaim?.pending) + jumlah((d) => d.klaim?.dispute), diajukan) },
    mutu: { terisi, memenuhi_target: jumlah((d) => d.mutu?.memenuhi_target), persen_memenuhi: persen(jumlah((d) => d.mutu?.memenuhi_target), terisi) },
    satusehat: ss.length ? { modul } : null,
  };
}

/** Potret KPI tersimpan (hub) untuk satu periode. */
export async function snapshotPeriode(periode) {
  return query('SELECT rs_kode, anggota_id, periode, data, dihitung_at, ditarik_at, TIMESTAMPDIFF(MINUTE, ditarik_at, NOW()) AS umur_menit FROM grup_kpi_snapshot WHERE periode = ?', [periode]);
}

/** Simpan/ganti potret KPI satu RS satu periode. */
export async function simpanSnapshot({ rsKode, anggotaId, data }) {
  await query(
    `INSERT INTO grup_kpi_snapshot (rs_kode, anggota_id, periode, dari, sampai, data, dihitung_at, ditarik_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE anggota_id = VALUES(anggota_id), dari = VALUES(dari), sampai = VALUES(sampai), data = VALUES(data),
                             dihitung_at = VALUES(dihitung_at), ditarik_at = NOW()`,
    [rsKode, anggotaId, data.periode, data.dari, data.sampai, JSON.stringify(data), data.data_mart_dihitung_at ?? null],
  );
}

