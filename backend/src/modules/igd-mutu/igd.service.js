/**
 * IGD — WAKTU TANGGAP, LAMA TINGGAL (LOS) & BOARDING (P2-05, migrasi 641).
 *
 * Titik waktu per kunjungan IGD:
 *   tiba      = kunjungan.waktu_tiba (fallback waktu_daftar untuk data lama)
 *   triase    = MIN(triase.waktu)
 *   dokter    = kunjungan.waktu_dokter_at (kontak pertama dokter; fallback waktu_mulai "Mulai Layani")
 *   keputusan = kunjungan.keputusan_rawat_at (keputusan rawat inap)
 *   admisi    = kunjungan RI.waktu_daftar dengan kunjungan_asal_id = IGD (masuk ruang rawat)
 *   keluar    = kunjungan.waktu_selesai IGD (pulang / dirawat / dirujuk / meninggal)
 *
 * Metrik:
 *   door-to-triage  = triase − tiba
 *   door-to-doctor  = dokter − tiba         (SPM: ≤ 5 menit, Kepmenkes 129/Menkes/SK/II/2008)
 *   LOS IGD         = keluar − tiba         (ambang bawaan 6 jam = kebijakan RS, dapat diubah)
 *   boarding        = admisi − keputusan    (ambang bawaan 2 jam = kebijakan RS, dapat diubah)
 */
import { query } from '../../db/pool.js';

const toMs = (s) => (s ? new Date(String(s).replace(' ', 'T')).getTime() : null);
const menit = (a, b) => (a !== null && b !== null && b >= a ? Math.round((b - a) / 6000) / 10 : null);

/** Persentil (0–100) dengan interpolasi linear. */
export function persentil(arr, p) {
  const a = arr.filter((x) => x !== null && x !== undefined && Number.isFinite(Number(x))).map(Number).sort((x, y) => x - y);
  if (!a.length) return null;
  const pos = ((a.length - 1) * p) / 100;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return Math.round((a[lo] + (a[hi] - a[lo]) * (pos - lo)) * 10) / 10;
}

/** Hitung durasi per kunjungan (fungsi murni). */
export function hitungDurasi(r) {
  const tiba = toMs(r.waktu_tiba ?? r.waktu_daftar);
  const dokter = toMs(r.waktu_dokter_at ?? r.waktu_mulai);
  return {
    door_to_triage: menit(tiba, toMs(r.triase_at)),
    door_to_doctor: menit(tiba, dokter),
    sumber_dokter: r.waktu_dokter_at ? 'DOKTER' : r.waktu_mulai ? 'MULAI_LAYANI' : null,
    los: r.status === 'SELESAI' ? menit(tiba, toMs(r.waktu_selesai)) : null,
    los_berjalan: r.status !== 'SELESAI' && r.status !== 'BATAL' ? menit(tiba, Date.now()) : null,
    boarding: menit(toMs(r.keputusan_rawat_at), toMs(r.admisi_ri_at)),
    boarding_berjalan: r.keputusan_rawat_at && !r.admisi_ri_at && r.status !== 'BATAL' && r.status !== 'SELESAI' ? menit(toMs(r.keputusan_rawat_at), Date.now()) : null,
  };
}

/** Ringkasan statistik satu kelompok baris (fungsi murni). */
export function ringkas(rows, { ambangDokter = 5, ambangLosJam = 6, ambangBoardingJam = 2 } = {}) {
  const ambil = (k) => rows.map((r) => r[k]).filter((x) => x !== null && x !== undefined);
  const d2t = ambil('door_to_triage');
  const d2d = ambil('door_to_doctor');
  const los = ambil('los');
  const brd = ambil('boarding');
  const pct = (arr, f) => (arr.length ? Math.round((arr.filter(f).length / arr.length) * 1000) / 10 : null);
  return {
    jumlah: rows.length,
    door_to_triage: { n: d2t.length, median: persentil(d2t, 50), p90: persentil(d2t, 90) },
    door_to_doctor: { n: d2d.length, median: persentil(d2d, 50), p90: persentil(d2d, 90), persen_patuh: pct(d2d, (x) => x <= ambangDokter) },
    los: { n: los.length, median: persentil(los, 50), p90: persentil(los, 90), persen_patuh: pct(los, (x) => x <= ambangLosJam * 60), lebih_ambang: los.filter((x) => x > ambangLosJam * 60).length },
    boarding: { n: brd.length, median: persentil(brd, 50), p90: persentil(brd, 90), persen_patuh: pct(brd, (x) => x <= ambangBoardingJam * 60) },
    dirawat: rows.filter((r) => r.admisi_ri_at).length,
    meninggal: rows.filter((r) => String(r.keadaan_pulang ?? '').startsWith('MENINGGAL')).length,
    doa: rows.filter((r) => r.doa).length,
  };
}

export const SELECT_IGD = `
  SELECT k.id, k.no_registrasi, k.status, k.unit_id, k.waktu_daftar, k.waktu_tiba, k.waktu_mulai, k.waktu_dokter_at, k.keputusan_rawat_at,
         k.waktu_selesai, k.cara_pulang, k.keadaan_pulang, k.dokter_pertama_id,
         p.no_rm, p.nama AS pasien_nama, p.is_rahasia, u.nama AS unit_nama,
         TRIM(CONCAT_WS(' ', dn.gelar_depan, dn.nama, dn.gelar_belakang)) AS dokter_pertama_nama,
         (SELECT MIN(t.waktu) FROM triase t WHERE t.kunjungan_id = k.id) AS triase_at,
         (SELECT t.level FROM triase t WHERE t.kunjungan_id = k.id ORDER BY t.waktu, t.id LIMIT 1) AS triase_level,
         (SELECT JSON_UNQUOTE(JSON_EXTRACT(t.data, '$.doa')) FROM triase t WHERE t.kunjungan_id = k.id ORDER BY t.waktu, t.id LIMIT 1) AS doa_raw,
         (SELECT MIN(ri.waktu_daftar) FROM kunjungan ri WHERE ri.kunjungan_asal_id = k.id AND ri.jenis = 'RI' AND ri.status <> 'BATAL') AS admisi_ri_at
    FROM kunjungan k
    JOIN pasien p ON p.id = k.pasien_id
    JOIN unit u ON u.id = k.unit_id
    LEFT JOIN nakes dn ON dn.id = k.dokter_pertama_id`;

const doa = (v) => ['true', '1', 'ya', 'YA', 'Ya'].includes(String(v ?? ''));

/** Data kinerja IGD dalam periode (berdasarkan waktu tiba). */
export async function kinerja({ dari, sampai, unitIds = null, ambangDokter, ambangLosJam, ambangBoardingJam }) {
  const p = [dari, sampai];
  let f = '';
  if (unitIds) {
    f = ' AND k.unit_id IN (?)';
    p.push(unitIds.length ? unitIds : [0]);
  }
  const rows = (
    await query(
      `${SELECT_IGD}
        WHERE k.jenis = 'IGD' AND k.status <> 'BATAL'
          AND COALESCE(k.waktu_tiba, k.waktu_daftar) >= ? AND COALESCE(k.waktu_tiba, k.waktu_daftar) < DATE_ADD(?, INTERVAL 1 DAY)${f}
        ORDER BY COALESCE(k.waktu_tiba, k.waktu_daftar)
        LIMIT 5000`,
      p,
    )
  ).map((r) => ({ ...r, doa: doa(r.doa_raw), ...hitungDurasi(r) }));
  const opsi = { ambangDokter, ambangLosJam, ambangBoardingJam };
  const perTriase = [1, 2, 3, 4, 5, null].map((lv) => ({ level: lv, ...ringkas(rows.filter((r) => (r.triase_level ?? null) === lv), opsi) })).filter((x) => x.jumlah);
  const perHari = {};
  for (const r of rows) {
    const h = String(r.waktu_tiba ?? r.waktu_daftar).slice(0, 10);
    (perHari[h] ??= []).push(r);
  }
  const perJam = Array.from({ length: 24 }, (_, j) => rows.filter((r) => Number(String(r.waktu_tiba ?? r.waktu_daftar).slice(11, 13)) === j).length);
  return {
    periode: { dari, sampai },
    ambang: { dokter_menit: ambangDokter, los_jam: ambangLosJam, boarding_jam: ambangBoardingJam },
    ringkasan: ringkas(rows, opsi),
    per_triase: perTriase,
    per_hari: Object.entries(perHari).map(([tanggal, rs]) => ({ tanggal, ...ringkas(rs, opsi) })),
    kedatangan_per_jam: perJam,
    daftar: rows.map(({ doa_raw: _d, ...r }) => r),
  };
}
