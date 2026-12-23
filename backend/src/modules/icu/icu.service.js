/**
 * ICU / HCU FLOWSHEET — logika bisnis (migrasi 640).
 *
 * Satu baris observasi intensif = satu baris `tanda_vital` (TTV + NEWS2, sumber tunggal yang juga
 * dibaca tab TTV RME, lembar observasi & SATUSEHAT) + satu baris `icu_observasi` (parameter khusus
 * intensif: MAP invasif, CVP, irama, RASS, CPOT, pupil, dukungan napas, ventilator).
 *
 * Balans cairan:
 *   MASUK  = entri icu_cairan (oral, enteral, parenteral/kolf, transfusi, obat bolus, lain)
 *            + VOLUME INFUS KONTINU yang dihitung dari jejak titrasi (laju mL/jam × waktu).
 *   KELUAR = entri icu_cairan (urin, drain, NGT, muntah, feses, perdarahan, ultrafiltrasi, lain).
 *   Hari flowsheet = jam_mulai (bawaan 07.00) s.d. jam yang sama esok hari (24 kolom per jam).
 *   IWL (insensible water loss) hanya ESTIMASI terpisah (bawaan 15 mL/kgBB/hari) — tidak
 *   dicampur ke balans terukur.
 */
import { query, queryOne } from '../../db/pool.js';
import { BadRequest } from '../../core/errors.js';
import { formatDate, formatDateTime } from '../../utils/date.js';
import { hitungMap, fraksiFiO2 } from './skor.js';

/** Jenis unit yang dianggap perawatan intensif (HCU/NICU/PICU/ICCU dipakai bila enum unit diperluas — P2-02). */
export const JENIS_INTENSIF = ['ICU', 'HCU', 'NICU', 'PICU', 'ICCU'];

export const JENIS_CAIRAN = {
  MASUK: ['ORAL', 'ENTERAL', 'PARENTERAL', 'TRANSFUSI', 'OBAT', 'LAIN'],
  KELUAR: ['URIN', 'DRAIN', 'NGT', 'MUNTAH', 'FESES', 'PERDARAHAN', 'ULTRAFILTRASI', 'LAIN'],
};

const JAM_MS = 3_600_000;
const toMs = (s) => (s instanceof Date ? s.getTime() : new Date(String(s).replace(' ', 'T')).getTime());
const r1 = (x) => Math.round(x * 10) / 10;

// =============================================================================
// FUNGSI MURNI
// =============================================================================

/** Jendela hari flowsheet: tanggal YYYY-MM-DD + jam mulai (0–23) → { dari, sampai } (ms & string). */
export function jendelaHari(tanggal, jamMulai = 7) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) throw BadRequest('Tanggal tidak valid');
  const j = Number(jamMulai);
  if (!Number.isInteger(j) || j < 0 || j > 23) throw BadRequest('Jam mulai 0–23');
  const dari = new Date(`${tanggal}T${String(j).padStart(2, '0')}:00:00`);
  const sampai = new Date(dari.getTime() + 24 * JAM_MS);
  return { dariMs: dari.getTime(), sampaiMs: sampai.getTime(), dari: formatDateTime(dari), sampai: formatDateTime(sampai) };
}

/**
 * Volume infus kontinu per jam (mL) dari jejak titrasi.
 * @param {{waktu:string, laju_ml_jam:number}[]} titrasi  urut waktu naik; laju berlaku sampai titrasi berikutnya
 * @param {string|null} selesai  waktu infus dihentikan (null = masih berjalan → dibatasi `sekarangMs`)
 * @param {number} dariMs  awal kolom pertama
 * @param {number} jumlahJam
 */
export function volumeInfusPerJam(titrasi, selesai, dariMs, jumlahJam = 24, sekarangMs = Date.now()) {
  const out = Array(jumlahJam).fill(0);
  const akhirInfus = selesai ? toMs(selesai) : sekarangMs;
  const seg = (titrasi ?? []).map((t, i, arr) => ({
    a: toMs(t.waktu),
    b: Math.min(i + 1 < arr.length ? toMs(arr[i + 1].waktu) : akhirInfus, akhirInfus),
    laju: Number(t.laju_ml_jam) || 0,
  }));
  for (let h = 0; h < jumlahJam; h++) {
    const ja = dariMs + h * JAM_MS;
    const jb = ja + JAM_MS;
    let v = 0;
    for (const s of seg) {
      const a = Math.max(s.a, ja);
      const b = Math.min(s.b, jb);
      if (b > a) v += (s.laju * (b - a)) / JAM_MS;
    }
    out[h] = r1(v);
  }
  return out;
}

/** Total volume infus kontinu (mL) dalam rentang [dariMs, sampaiMs). */
export function volumeInfusRentang(titrasi, selesai, dariMs, sampaiMs, sekarangMs = Date.now()) {
  const akhirInfus = Math.min(selesai ? toMs(selesai) : sekarangMs, sampaiMs);
  let v = 0;
  (titrasi ?? []).forEach((t, i, arr) => {
    const a = Math.max(toMs(t.waktu), dariMs);
    const b = Math.min(i + 1 < arr.length ? toMs(arr[i + 1].waktu) : akhirInfus, akhirInfus);
    if (b > a) v += ((Number(t.laju_ml_jam) || 0) * (b - a)) / JAM_MS;
  });
  return r1(v);
}

/** Konsentrasi dalam µg/mL, mg/mL, atau unit/mL. */
function konsentrasiDalam(infus, target) {
  const c = Number(infus.konsentrasi);
  if (!c || c <= 0 || !infus.konsentrasi_satuan) return null;
  const s = infus.konsentrasi_satuan;
  if (target === 'UNIT') return s === 'UNIT_ML' ? c : null;
  if (s === 'UNIT_ML') return null;
  const mg = s === 'MG_ML' ? c : c / 1000;
  return target === 'MG' ? mg : mg * 1000;
}

/**
 * Laju pompa (mL/jam) dari dosis. null bila tidak bisa dihitung (konsentrasi/BB tidak ada).
 * Rumus: µg/kg/menit → mL/jam = dosis × BB × 60 / (µg/mL) ; mg/jam → mL/jam = dosis / (mg/mL) ; dst.
 */
export function lajuDariDosis(infus, dosis) {
  const d = Number(dosis);
  if (!Number.isFinite(d) || d < 0) return null;
  const bb = Number(infus.berat_badan) || null;
  switch (infus.satuan_dosis) {
    case 'ML_JAM':
      return d;
    case 'MCG_KG_MENIT': {
      const c = konsentrasiDalam(infus, 'MCG');
      return c && bb ? (d * bb * 60) / c : null;
    }
    case 'MCG_MENIT': {
      const c = konsentrasiDalam(infus, 'MCG');
      return c ? (d * 60) / c : null;
    }
    case 'MG_JAM': {
      const c = konsentrasiDalam(infus, 'MG');
      return c ? d / c : null;
    }
    case 'MG_KG_JAM': {
      const c = konsentrasiDalam(infus, 'MG');
      return c && bb ? (d * bb) / c : null;
    }
    case 'UNIT_JAM': {
      const c = konsentrasiDalam(infus, 'UNIT');
      return c ? d / c : null;
    }
    default:
      return null;
  }
}

/** Dosis dari laju pompa (kebalikan lajuDariDosis). */
export function dosisDariLaju(infus, laju) {
  const satuLaju = lajuDariDosis(infus, 1);
  if (!satuLaju) return null;
  return Number(laju) / satuLaju;
}

/**
 * Normalisasi & periksa konsistensi titrasi.
 * - Hanya dosis → laju dihitung (bila konsentrasi diketahui).
 * - Hanya laju → dosis dihitung.
 * - Keduanya diisi & selisih > 5 % → DITOLAK (kemungkinan salah program pompa).
 */
export function selaraskanTitrasi(infus, { dosis, laju_ml_jam }) {
  const adaD = dosis !== null && dosis !== undefined && dosis !== '';
  const adaL = laju_ml_jam !== null && laju_ml_jam !== undefined && laju_ml_jam !== '';
  if (!adaD && !adaL) throw BadRequest('Isi dosis atau laju (mL/jam)');
  const lajuHitung = adaD ? lajuDariDosis(infus, dosis) : null;
  if (adaD && adaL && lajuHitung !== null) {
    const l = Number(laju_ml_jam);
    const selisih = Math.abs(l - lajuHitung) / Math.max(lajuHitung, 0.01);
    if (selisih > 0.05 && Math.abs(l - lajuHitung) > 0.05) {
      throw BadRequest(`Laju ${l} mL/jam tidak sesuai dosis ${dosis} (seharusnya ±${r2(lajuHitung)} mL/jam pada konsentrasi & BB tercatat). Periksa ulang program pompa.`);
    }
  }
  if (adaL) return { dosis: adaD ? Number(dosis) : (() => { const x = dosisDariLaju(infus, laju_ml_jam); return x === null ? null : r3(x); })(), laju_ml_jam: r2(Number(laju_ml_jam)) };
  if (lajuHitung === null) throw BadRequest('Laju (mL/jam) wajib diisi — konsentrasi / berat badan dosis belum lengkap untuk menghitungnya');
  return { dosis: Number(dosis), laju_ml_jam: r2(lajuHitung) };
}
const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;

/** Dosis vasoaktif dalam µg/kg/menit (untuk SOFA) dari satu titrasi. */
export function dosisMcgKgMenit(infus, titrasi) {
  const bb = Number(infus.berat_badan) || null;
  const d = titrasi.dosis !== null && titrasi.dosis !== undefined ? Number(titrasi.dosis) : null;
  if (infus.satuan_dosis === 'MCG_KG_MENIT' && d !== null) return d;
  if (infus.satuan_dosis === 'MCG_MENIT' && d !== null && bb) return d / bb;
  const c = konsentrasiDalam(infus, 'MCG');
  if (c && bb) return (Number(titrasi.laju_ml_jam) * c) / 60 / bb;
  return null;
}

/** Ringkas cairan & infus ke kolom per jam + total. */
export function rekapCairan({ cairan, infus, dariMs, jumlahJam = 24, beratBadan = null, iwlMlKgHari = 15, sekarangMs = Date.now() }) {
  const perJam = Array.from({ length: jumlahJam }, () => ({ masuk: {}, keluar: {}, total_masuk: 0, total_keluar: 0 }));
  const total = { masuk: {}, keluar: {}, total_masuk: 0, total_keluar: 0 };
  const tambah = (obj, k, v) => {
    obj[k] = r1((obj[k] ?? 0) + v);
  };
  for (const c of cairan ?? []) {
    const h = Math.floor((toMs(c.waktu) - dariMs) / JAM_MS);
    if (h < 0 || h >= jumlahJam) continue;
    const v = Number(c.volume_ml);
    const sisi = c.arah === 'MASUK' ? 'masuk' : 'keluar';
    tambah(perJam[h][sisi], c.jenis, v);
    tambah(total[sisi], c.jenis, v);
  }
  for (const inf of infus ?? []) {
    const vol = inf.volume_per_jam ?? volumeInfusPerJam(inf.titrasi, inf.selesai_at, dariMs, jumlahJam, sekarangMs);
    vol.forEach((v, h) => {
      if (v > 0) {
        tambah(perJam[h].masuk, 'INFUS_KONTINU', v);
        tambah(total.masuk, 'INFUS_KONTINU', v);
      }
    });
  }
  let kumulatif = 0;
  for (const p of perJam) {
    p.total_masuk = r1(Object.values(p.masuk).reduce((a, b) => a + b, 0));
    p.total_keluar = r1(Object.values(p.keluar).reduce((a, b) => a + b, 0));
    p.balans = r1(p.total_masuk - p.total_keluar);
    kumulatif = r1(kumulatif + p.balans);
    p.balans_kumulatif = kumulatif;
    p.urin_ml_kg_jam = beratBadan && p.keluar.URIN !== undefined ? r2(p.keluar.URIN / beratBadan) : null;
  }
  total.total_masuk = r1(Object.values(total.masuk).reduce((a, b) => a + b, 0));
  total.total_keluar = r1(Object.values(total.keluar).reduce((a, b) => a + b, 0));
  total.balans = r1(total.total_masuk - total.total_keluar);
  const urin = total.keluar.URIN ?? 0;
  total.urin_ml = urin;
  total.urin_ml_kg_jam = beratBadan ? r2(urin / beratBadan / jumlahJam) : null;
  total.iwl_estimasi = beratBadan ? r1((iwlMlKgHari * beratBadan * jumlahJam) / 24) : null;
  total.balans_dengan_iwl = total.iwl_estimasi !== null ? r1(total.balans - total.iwl_estimasi) : null;
  return { per_jam: perJam, total };
}

// =============================================================================
// QUERY
// =============================================================================

const OBS_SELECT = `
  SELECT o.id, o.kunjungan_id, o.tanda_vital_id, o.waktu, o.map_invasif, o.cvp, o.irama, o.rass, o.cpot,
         o.pupil_kiri, o.pupil_kanan, o.refleks_kiri, o.refleks_kanan, o.dukungan_napas, o.o2_lpm, o.fio2,
         o.vent_mode, o.peep, o.tidal_volume, o.rr_set, o.pressure_support, o.pip, o.plateau, o.etco2, o.catatan,
         o.created_by, o.created_at,
         t.sistolik, t.diastolik, t.nadi, t.respirasi, t.suhu, t.spo2, t.oksigen_tambahan, t.kesadaran,
         t.gcs_e, t.gcs_v, t.gcs_m, t.skala_nyeri, t.gula_darah, t.skor_ews, t.berat_badan,
         g.nama AS petugas_nama
    FROM icu_observasi o
    JOIN tanda_vital t ON t.id = o.tanda_vital_id
    LEFT JOIN pengguna g ON g.id = o.created_by`;

export function dekorasiObservasi(o) {
  const gcs = o.gcs_e && o.gcs_v && o.gcs_m ? Number(o.gcs_e) + Number(o.gcs_v) + Number(o.gcs_m) : null;
  return { ...o, gcs_total: gcs, map: o.map_invasif ?? hitungMap(o.sistolik, o.diastolik), map_sumber: o.map_invasif != null ? 'INVASIF' : 'NIBP' };
}

export async function listObservasi(kid, dari, sampai) {
  const rows = await query(`${OBS_SELECT} WHERE o.kunjungan_id = ? AND o.deleted_at IS NULL AND o.waktu >= ? AND o.waktu < ? ORDER BY o.waktu, o.id`, [kid, dari, sampai]);
  return rows.map(dekorasiObservasi);
}

export async function getObservasi(id) {
  const o = await queryOne(`${OBS_SELECT} WHERE o.id = ? AND o.deleted_at IS NULL`, [id]);
  return o ? dekorasiObservasi(o) : null;
}

/** Infus kunjungan yang aktif dalam rentang, lengkap dengan jejak titrasi. */
export async function listInfus(kid, dari, sampai) {
  const infus = await query(
    `SELECT i.*, g.nama AS dibuat_nama FROM icu_infus i LEFT JOIN pengguna g ON g.id = i.created_by
      WHERE i.kunjungan_id = ? AND i.mulai_at < ? AND (i.selesai_at IS NULL OR i.selesai_at >= ?)
      ORDER BY i.mulai_at, i.id`,
    [kid, sampai, dari],
  );
  if (!infus.length) return [];
  const tit = await query(
    `SELECT t.*, g.nama AS petugas_nama FROM icu_infus_titrasi t LEFT JOIN pengguna g ON g.id = t.created_by
      WHERE t.infus_id IN (?) ORDER BY t.infus_id, t.waktu, t.id`,
    [infus.map((i) => i.id)],
  );
  return infus.map((i) => ({ ...i, titrasi: tit.filter((t) => t.infus_id === i.id) }));
}

export async function listCairan(kid, dari, sampai) {
  return query(
    `SELECT c.*, g.nama AS petugas_nama FROM icu_cairan c LEFT JOIN pengguna g ON g.id = c.created_by
      WHERE c.kunjungan_id = ? AND c.deleted_at IS NULL AND c.waktu >= ? AND c.waktu < ? ORDER BY c.waktu, c.id`,
    [kid, dari, sampai],
  );
}

/** Berat badan terakhir (kg) dari tanda_vital kunjungan ini / kunjungan asal. */
export async function beratBadanTerakhir(kid) {
  const r = await queryOne(
    `SELECT t.berat_badan FROM tanda_vital t JOIN kunjungan k ON k.id = ?
      WHERE t.kunjungan_id IN (k.id, COALESCE(k.kunjungan_asal_id, 0)) AND t.deleted_at IS NULL AND t.berat_badan IS NOT NULL
      ORDER BY t.waktu DESC LIMIT 1`,
    [kid],
  );
  return r?.berat_badan ? Number(r.berat_badan) : null;
}

/** Kepala pasien untuk flowsheet & cetak. */
export async function kepalaPasien(kid) {
  return queryOne(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.waktu_selesai, k.kunjungan_asal_id,
            p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
            u.nama AS unit_nama, u.jenis AS unit_jenis, tt.kode AS bed_kode, km.nama AS kamar_nama,
            TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS dpjp_nama,
            (SELECT CONCAT(d.icd10_kode, ' ', COALESCE(i.nama, '')) FROM diagnosa d LEFT JOIN icd10 i ON i.kode = d.icd10_kode
              WHERE d.kunjungan_id = k.id AND d.tipe = 'PRIMER' ORDER BY d.id DESC LIMIT 1) AS diagnosa_utama
       FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id JOIN unit u ON u.id = k.unit_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id LEFT JOIN kamar km ON km.id = tt.kamar_id
       LEFT JOIN nakes n ON n.id = k.dokter_id
      WHERE k.id = ?`,
    [kid],
  );
}

/** Data lengkap satu hari flowsheet. */
export async function flowsheet(kid, tanggal, jamMulai = 7, { iwlMlKgHari = 15 } = {}) {
  const w = jendelaHari(tanggal, jamMulai);
  const [pasien, observasi, cairan, infusRaw, bb, skor] = await Promise.all([
    kepalaPasien(kid),
    listObservasi(kid, w.dari, w.sampai),
    listCairan(kid, w.dari, w.sampai),
    listInfus(kid, w.dari, w.sampai),
    beratBadanTerakhir(kid),
    skorTerakhir(kid),
  ]);
  const sekarang = Date.now();
  const infus = infusRaw.map((i) => {
    const vol = volumeInfusPerJam(i.titrasi, i.selesai_at, w.dariMs, 24, sekarang);
    // Dosis/laju yang berlaku di akhir setiap jam (untuk grid titrasi).
    const perJam = Array.from({ length: 24 }, (_, h) => {
      const akhir = w.dariMs + (h + 1) * JAM_MS;
      if (toMs(i.mulai_at) >= akhir) return null;
      if (i.selesai_at && toMs(i.selesai_at) < w.dariMs + h * JAM_MS) return null;
      const t = [...i.titrasi].reverse().find((x) => toMs(x.waktu) < akhir);
      return t ? { dosis: t.dosis === null ? null : Number(t.dosis), laju: Number(t.laju_ml_jam) } : null;
    });
    return { ...i, volume_per_jam: vol, dosis_per_jam: perJam, volume_total: r1(vol.reduce((a, b) => a + b, 0)) };
  });
  const rekap = rekapCairan({ cairan, infus, dariMs: w.dariMs, beratBadan: bb, iwlMlKgHari, sekarangMs: sekarang });
  const kum = await balansKumulatif(kid, w.sampai, sekarang);
  return {
    pasien: pasien && { ...pasien, berat_badan: bb },
    periode: { tanggal, jam_mulai: Number(jamMulai), dari: w.dari, sampai: w.sampai, jam: Array.from({ length: 24 }, (_, h) => String((Number(jamMulai) + h) % 24).padStart(2, '0') + ':00') },
    observasi,
    cairan,
    infus,
    per_jam: rekap.per_jam,
    total: { ...rekap.total, iwl_ml_kg_hari: iwlMlKgHari },
    balans_kumulatif_rawat: kum,
    skor_terakhir: skor,
  };
}

/** Balans kumulatif sejak awal perawatan (semua entri cairan + infus) sampai `sampai`. */
export async function balansKumulatif(kid, sampai, sekarangMs = Date.now()) {
  const c = await queryOne(
    `SELECT COALESCE(SUM(CASE WHEN arah = 'MASUK' THEN volume_ml ELSE 0 END), 0) AS masuk,
            COALESCE(SUM(CASE WHEN arah = 'KELUAR' THEN volume_ml ELSE 0 END), 0) AS keluar
       FROM icu_cairan WHERE kunjungan_id = ? AND deleted_at IS NULL AND waktu < ?`,
    [kid, sampai],
  );
  const infus = await listInfus(kid, '1970-01-01 00:00:00', sampai);
  const vInfus = infus.reduce((a, i) => a + volumeInfusRentang(i.titrasi, i.selesai_at, 0, toMs(sampai), sekarangMs), 0);
  const masuk = r1(Number(c.masuk) + vInfus);
  return { masuk, keluar: r1(Number(c.keluar)), balans: r1(masuk - Number(c.keluar)) };
}

export async function skorTerakhir(kid) {
  const rows = await query(
    `SELECT s.* FROM icu_skor s
      JOIN (SELECT jenis, MAX(waktu) AS w FROM icu_skor WHERE kunjungan_id = ? AND deleted_at IS NULL GROUP BY jenis) x
        ON x.jenis = s.jenis AND x.w = s.waktu
      WHERE s.kunjungan_id = ? AND s.deleted_at IS NULL`,
    [kid, kid],
  );
  return Object.fromEntries(rows.map((r) => [r.jenis, { id: r.id, skor: r.skor, waktu: r.waktu, prediksi_mortalitas: r.prediksi_mortalitas }]));
}

/** Tren beberapa hari: TTV (per observasi), balans per hari, skor. */
export async function tren(kid, hari = 3, jamMulai = 7) {
  const n = Math.min(Math.max(Number(hari) || 3, 1), 14);
  const akhir = jendelaHari(formatDate(), jamMulai);
  // Hari flowsheet berjalan: bila sekarang sebelum jam mulai, hari flowsheet = kemarin.
  const kiniMs = Date.now();
  const sampaiMs = kiniMs < akhir.dariMs ? akhir.dariMs : akhir.sampaiMs;
  const dariMs = sampaiMs - n * 24 * JAM_MS;
  const dari = formatDateTime(new Date(dariMs));
  const sampai = formatDateTime(new Date(sampaiMs));
  const [obsIcu, ttv, cairan, infus, skor, bb] = await Promise.all([
    listObservasi(kid, dari, sampai),
    query(
      `SELECT id, waktu, sistolik, diastolik, nadi, respirasi, suhu, spo2, skor_ews, gcs_e, gcs_v, gcs_m FROM tanda_vital
        WHERE kunjungan_id = ? AND deleted_at IS NULL AND waktu >= ? AND waktu < ? ORDER BY waktu`,
      [kid, dari, sampai],
    ),
    listCairan(kid, dari, sampai),
    listInfus(kid, dari, sampai),
    query('SELECT id, jenis, waktu, skor, prediksi_mortalitas FROM icu_skor WHERE kunjungan_id = ? AND deleted_at IS NULL AND waktu >= ? AND waktu < ? ORDER BY waktu', [kid, dari, sampai]),
    beratBadanTerakhir(kid),
  ]);
  const icuPerTtv = new Map(obsIcu.map((o) => [o.tanda_vital_id, o]));
  const titik = ttv.map((t) => {
    const o = icuPerTtv.get(t.id);
    return {
      waktu: t.waktu, sistolik: t.sistolik, diastolik: t.diastolik, nadi: t.nadi, respirasi: t.respirasi, suhu: t.suhu === null ? null : Number(t.suhu), spo2: t.spo2,
      map: o?.map_invasif ?? hitungMap(t.sistolik, t.diastolik), cvp: o?.cvp === undefined || o?.cvp === null ? null : Number(o.cvp), news2: t.skor_ews,
      gcs: t.gcs_e && t.gcs_v && t.gcs_m ? t.gcs_e + t.gcs_v + t.gcs_m : null, fio2: o?.fio2 ?? null, peep: o?.peep === undefined || o?.peep === null ? null : Number(o.peep),
    };
  });
  const harian = Array.from({ length: n }, (_, d) => {
    const a = dariMs + d * 24 * JAM_MS;
    const rek = rekapCairan({ cairan, infus, dariMs: a, jumlahJam: 24, beratBadan: bb, sekarangMs: kiniMs });
    return { tanggal: formatDate(new Date(a)), masuk: rek.total.total_masuk, keluar: rek.total.total_keluar, balans: rek.total.balans, urin_ml_kg_jam: rek.total.urin_ml_kg_jam };
  });
  return { dari, sampai, titik, harian, skor };
}

// =============================================================================
// PREFILL SKOR dari data terekam (nilai terburuk 24 jam)
// =============================================================================

/** Parameter lab → LOINC & kode lokal alternatif. */
const LAB = {
  trombosit: { loinc: ['777-3', '26515-7'], kode: ['TRO', 'PLT', 'TROMBOSIT'] },
  bilirubin: { loinc: ['1975-2', '42719-5'], kode: ['BIL', 'BILT', 'TBIL', 'BILIRUBIN_TOTAL'] },
  kreatinin: { loinc: ['2160-0', '38483-4'], kode: ['CREA', 'KREA', 'KREATININ'] },
  pao2: { loinc: ['2703-7'], kode: ['PO2', 'PAO2'] },
  paco2: { loinc: ['2019-8'], kode: ['PCO2', 'PACO2'] },
  ph: { loinc: ['2744-1', '11558-4'], kode: ['PH'] },
  hco3: { loinc: ['1959-6', '1963-8', '2028-9'], kode: ['HCO3', 'BIKARBONAT'] },
  natrium: { loinc: ['2951-2', '2947-0'], kode: ['NA', 'NATRIUM'] },
  kalium: { loinc: ['2823-3', '6298-4'], kode: ['K', 'KALIUM'] },
  hematokrit: { loinc: ['4544-3'], kode: ['HT', 'HCT', 'HEMATOKRIT'] },
  leukosit: { loinc: ['6690-2', '26464-8'], kode: ['LEU', 'WBC', 'LEUKOSIT'] },
};

/** Konversi satuan lab ke satuan tabel skor. */
export function normalisasiLab(param, nilai, satuan) {
  const v = Number(String(nilai).replace(',', '.'));
  if (!Number.isFinite(v)) return null;
  const s = String(satuan ?? '').toLowerCase();
  if (param === 'kreatinin' && /mol/.test(s)) return r2(v / 88.4);
  if (param === 'bilirubin' && /mol/.test(s)) return r2(v / 17.1);
  if ((param === 'pao2' || param === 'paco2') && /kpa/.test(s)) return r1(v * 7.50062);
  if ((param === 'trombosit' || param === 'leukosit') && v > 2000) return r1(v / 1000); // dilaporkan per µL
  if (param === 'hematokrit' && v > 0 && v <= 1) return r1(v * 100); // fraksi L/L
  return v;
}

async function labDalamRentang(kid, dari, sampai) {
  const rows = await query(
    `SELECT lp.loinc, lp.kode, COALESCE(h.satuan, lp.satuan) AS satuan, h.nilai, COALESCE(o.waktu_sampel, o.waktu_order) AS waktu
       FROM hasil_lab h
       JOIN order_penunjang_item i ON i.id = h.order_item_id
       JOIN order_penunjang o ON o.id = i.order_id
       JOIN lab_parameter lp ON lp.id = h.parameter_id
       JOIN kunjungan k ON k.id = ?
      WHERE o.kunjungan_id IN (k.id, COALESCE(k.kunjungan_asal_id, 0)) AND o.status <> 'BATAL'
        AND COALESCE(o.waktu_sampel, o.waktu_order) >= ? AND COALESCE(o.waktu_sampel, o.waktu_order) < ?
      ORDER BY waktu`,
    [kid, dari, sampai],
  );
  const out = Object.fromEntries(Object.keys(LAB).map((k) => [k, []]));
  for (const r of rows) {
    for (const [param, def] of Object.entries(LAB)) {
      if ((r.loinc && def.loinc.includes(r.loinc)) || def.kode.includes(String(r.kode ?? '').toUpperCase())) {
        const v = normalisasiLab(param, r.nilai, r.satuan);
        if (v !== null) out[param].push({ nilai: v, waktu: r.waktu });
      }
    }
  }
  return out;
}

const minNilai = (arr) => (arr.length ? Math.min(...arr.map((x) => x.nilai)) : null);
const maxNilai = (arr) => (arr.length ? Math.max(...arr.map((x) => x.nilai)) : null);

/**
 * Nilai terburuk 24 jam terakhir (berakhir `sampai`) untuk SOFA / APACHE II / qSOFA.
 * Mengembalikan { input, sumber } — sumber menjelaskan asal setiap nilai untuk ditinjau klinisi.
 */
export async function prefillSkor(kid, jenis, sampai = formatDateTime()) {
  const sampaiMs = toMs(sampai);
  const dari = formatDateTime(new Date(sampaiMs - 24 * JAM_MS));
  const [obs, ttv, lab, infus, cairanUrin, pasien, operasi] = await Promise.all([
    listObservasi(kid, dari, sampai),
    query(
      `SELECT waktu, sistolik, diastolik, nadi, respirasi, suhu, gcs_e, gcs_v, gcs_m FROM tanda_vital
        WHERE kunjungan_id = ? AND deleted_at IS NULL AND waktu >= ? AND waktu < ? ORDER BY waktu`,
      [kid, dari, sampai],
    ),
    labDalamRentang(kid, dari, sampai),
    listInfus(kid, dari, sampai),
    queryOne("SELECT COALESCE(SUM(volume_ml), 0) AS ml, MIN(waktu) AS awal FROM icu_cairan WHERE kunjungan_id = ? AND deleted_at IS NULL AND arah = 'KELUAR' AND jenis = 'URIN' AND waktu >= ? AND waktu < ?", [kid, dari, sampai]),
    queryOne('SELECT p.tanggal_lahir, k.waktu_daftar FROM kunjungan k JOIN pasien p ON p.id = k.pasien_id WHERE k.id = ?', [kid]),
    queryOne("SELECT prioritas, selesai_at FROM jadwal_operasi WHERE kunjungan_id IN (SELECT id FROM kunjungan WHERE id = ? UNION SELECT kunjungan_asal_id FROM kunjungan WHERE id = ?) AND status = 'SELESAI' AND selesai_at >= ? ORDER BY selesai_at DESC LIMIT 1", [kid, kid, formatDateTime(new Date(sampaiMs - 48 * JAM_MS))]),
  ]);
  const sumber = {};
  const input = {};
  const set = (k, v, ket) => {
    if (v === null || v === undefined || Number.isNaN(v)) return;
    input[k] = v;
    sumber[k] = ket;
  };
  const gcsList = ttv.filter((t) => t.gcs_e && t.gcs_v && t.gcs_m).map((t) => t.gcs_e + t.gcs_v + t.gcs_m);
  const mapList = [
    ...obs.map((o) => o.map).filter((m) => m !== null && m !== undefined),
    ...ttv.map((t) => hitungMap(t.sistolik, t.diastolik)).filter((m) => m !== null),
  ];

  // FiO2 terakhir sebelum waktu PaO2 terburuk (rasio terendah).
  const fio2Pada = (waktu) => {
    const o = [...obs].reverse().find((x) => toMs(x.waktu) <= toMs(waktu) && x.fio2);
    if (o) return Number(o.fio2) / 100;
    const s = [...obs].reverse().find((x) => toMs(x.waktu) <= toMs(waktu) && x.dukungan_napas === 'SPONTAN');
    return s ? 0.21 : null;
  };
  let terburukPf = null;
  for (const p of lab.pao2) {
    const f = fio2Pada(p.waktu);
    if (!f) continue;
    const rasio = p.nilai / f;
    if (!terburukPf || rasio < terburukPf.rasio) terburukPf = { rasio, pao2: p.nilai, fio2: f, waktu: p.waktu };
  }
  const dukung = obs.some((o) => o.dukungan_napas === 'VENTILATOR' || o.dukungan_napas === 'NIV');

  if (jenis === 'SOFA') {
    if (terburukPf) {
      set('pao2', terburukPf.pao2, `AGD ${terburukPf.waktu}`);
      set('fio2', terburukPf.fio2, 'FiO2 observasi saat AGD');
    } else if (lab.pao2.length) set('pao2', minNilai(lab.pao2), 'AGD (FiO2 belum tercatat — isi manual)');
    set('dukungan_napas', dukung, dukung ? 'Observasi: ventilator/NIV dalam 24 jam' : 'Tanpa ventilator/NIV tercatat');
    set('trombosit', minNilai(lab.trombosit), 'Lab terendah 24 jam');
    set('bilirubin', maxNilai(lab.bilirubin), 'Lab tertinggi 24 jam');
    set('kreatinin', maxNilai(lab.kreatinin), 'Lab tertinggi 24 jam');
    set('map', mapList.length ? Math.min(...mapList) : null, 'MAP terendah 24 jam');
    set('gcs', gcsList.length ? Math.min(...gcsList) : null, 'GCS terendah 24 jam (gunakan perkiraan GCS tanpa sedasi bila tersedasi)');
    const vaso = {};
    for (const inf of infus) {
      if (!inf.vasoaktif) continue;
      const k = { NOREPINEFRIN: 'norepinefrin', EPINEFRIN: 'epinefrin', DOPAMIN: 'dopamin', DOBUTAMIN: 'dobutamin' }[inf.vasoaktif];
      if (!k) continue;
      for (const t of inf.titrasi) {
        if (toMs(t.waktu) >= sampaiMs) continue;
        const d = dosisMcgKgMenit(inf, t);
        if (d !== null && d > (vaso[k] ?? 0)) vaso[k] = Math.round(d * 1000) / 1000;
      }
    }
    for (const [k, v] of Object.entries(vaso)) set(k, v, 'Dosis tertinggi infus kontinu 24 jam (µg/kg/menit)');
    const jamUrin = cairanUrin?.awal ? (sampaiMs - toMs(cairanUrin.awal)) / JAM_MS : 0;
    if (Number(cairanUrin?.ml) > 0 && jamUrin >= 20) set('urin_ml_24j', Number(cairanUrin.ml), 'Jumlah urin 24 jam (icu_cairan)');
  } else if (jenis === 'APACHE_II') {
    const { hitungApache2 } = await import('./skor.js');
    // Ambil nilai dengan poin APS tertinggi untuk variabel dua arah.
    const terburuk = (k, nilai) => {
      let best = null;
      for (const v of nilai.filter((x) => x !== null && x !== undefined)) {
        const p = hitungApache2({ [k]: v }).rincian[k]?.skor ?? 0;
        if (!best || p > best.p) best = { v: Number(v), p };
      }
      return best?.v ?? null;
    };
    set('suhu', terburuk('suhu', ttv.map((t) => (t.suhu === null ? null : Number(t.suhu)))), 'TTV 24 jam (poin terburuk). Knaus memakai suhu REKTAL — sesuaikan bila suhu aksila');
    set('map', terburuk('map', mapList), 'MAP 24 jam (poin terburuk)');
    set('nadi', terburuk('nadi', ttv.map((t) => t.nadi)), 'TTV 24 jam (poin terburuk)');
    set('respirasi', terburuk('respirasi', ttv.map((t) => t.respirasi)), 'TTV 24 jam (poin terburuk)');
    if (terburukPf) {
      set('pao2', terburukPf.pao2, `AGD ${terburukPf.waktu}`);
      set('fio2', terburukPf.fio2, 'FiO2 observasi saat AGD');
      const pc = lab.paco2.find((x) => x.waktu === terburukPf.waktu) ?? lab.paco2.at(-1);
      if (pc) set('paco2', pc.nilai, 'AGD');
    }
    set('ph', terburuk('ph', lab.ph.map((x) => x.nilai)), 'AGD 24 jam (poin terburuk)');
    if (!lab.ph.length) set('hco3', terburuk('hco3', lab.hco3.map((x) => x.nilai)), 'HCO3 serum (tanpa AGD)');
    set('natrium', terburuk('natrium', lab.natrium.map((x) => x.nilai)), 'Lab 24 jam (poin terburuk)');
    set('kalium', terburuk('kalium', lab.kalium.map((x) => x.nilai)), 'Lab 24 jam (poin terburuk)');
    set('kreatinin', terburuk('kreatinin', lab.kreatinin.map((x) => x.nilai)), 'Lab 24 jam (poin terburuk)');
    set('hematokrit', terburuk('hematokrit', lab.hematokrit.map((x) => x.nilai)), 'Lab 24 jam (poin terburuk)');
    set('leukosit', terburuk('leukosit', lab.leukosit.map((x) => x.nilai)), 'Lab 24 jam (poin terburuk)');
    set('gcs', gcsList.length ? Math.min(...gcsList) : null, 'GCS terendah 24 jam');
    if (pasien?.tanggal_lahir) {
      const lahir = new Date(`${String(pasien.tanggal_lahir).slice(0, 10)}T00:00:00`);
      const kini = new Date(sampaiMs);
      let u = kini.getFullYear() - lahir.getFullYear();
      if (kini.getMonth() < lahir.getMonth() || (kini.getMonth() === lahir.getMonth() && kini.getDate() < lahir.getDate())) u -= 1;
      set('umur', u, 'Tanggal lahir pasien');
    }
    if (operasi) set('jenis_admisi', operasi.prioritas === 'CITO' ? 'PASCA_BEDAH_DARURAT' : 'PASCA_BEDAH_ELEKTIF', `Operasi selesai ${operasi.selesai_at}`);
    else set('jenis_admisi', 'NON_OPERATIF', 'Tidak ada operasi 48 jam terakhir');
  } else if (jenis === 'QSOFA') {
    const t = ttv.at(-1);
    if (t) {
      set('respirasi', t.respirasi, `TTV ${t.waktu}`);
      set('sistolik', t.sistolik, `TTV ${t.waktu}`);
      if (t.gcs_e && t.gcs_v && t.gcs_m) set('gcs', t.gcs_e + t.gcs_v + t.gcs_m, `TTV ${t.waktu}`);
    }
  }
  return { dari, sampai, input, sumber };
}

/** Daftar pasien intensif aktif + ringkasan. */
export async function daftarPasien(user, { unitId } = {}, { isUnitRestricted }) {
  const params = [JENIS_INTENSIF];
  let filter = '';
  if (unitId) {
    filter += ' AND k.unit_id = ?';
    params.push(unitId);
  }
  if (isUnitRestricted(user)) {
    filter += ' AND k.unit_id IN (?)';
    params.push(user.unitIds.map(Number));
  }
  const rows = await query(
    `SELECT k.id, k.no_registrasi, k.jenis, k.status, k.waktu_daftar, k.unit_id, u.nama AS unit_nama, u.jenis AS unit_jenis,
            p.id AS pasien_id, p.no_rm, p.nama AS pasien_nama, p.jenis_kelamin, p.tanggal_lahir, p.alergi,
            tt.kode AS bed_kode, km.nama AS kamar_nama, TRIM(CONCAT_WS(' ', n.gelar_depan, n.nama, n.gelar_belakang)) AS dpjp_nama,
            (SELECT MAX(o.waktu) FROM icu_observasi o WHERE o.kunjungan_id = k.id AND o.deleted_at IS NULL) AS observasi_terakhir,
            (SELECT o.dukungan_napas FROM icu_observasi o WHERE o.kunjungan_id = k.id AND o.deleted_at IS NULL ORDER BY o.waktu DESC LIMIT 1) AS dukungan_napas,
            (SELECT t.skor_ews FROM tanda_vital t WHERE t.kunjungan_id = k.id AND t.deleted_at IS NULL ORDER BY t.waktu DESC LIMIT 1) AS news2,
            (SELECT COUNT(*) FROM icu_infus i WHERE i.kunjungan_id = k.id AND i.status = 'BERJALAN') AS infus_aktif,
            (SELECT COUNT(*) FROM icu_infus i WHERE i.kunjungan_id = k.id AND i.status = 'BERJALAN' AND i.kategori IN ('VASOPRESOR','INOTROPIK')) AS vasoaktif_aktif,
            (SELECT s.skor FROM icu_skor s WHERE s.kunjungan_id = k.id AND s.jenis = 'SOFA' AND s.deleted_at IS NULL ORDER BY s.waktu DESC LIMIT 1) AS sofa,
            (SELECT s.skor FROM icu_skor s WHERE s.kunjungan_id = k.id AND s.jenis = 'APACHE_II' AND s.deleted_at IS NULL ORDER BY s.waktu DESC LIMIT 1) AS apache2
       FROM kunjungan k
       JOIN unit u ON u.id = k.unit_id
       JOIN pasien p ON p.id = k.pasien_id
       LEFT JOIN tempat_tidur tt ON tt.id = k.tempat_tidur_id
       LEFT JOIN kamar km ON km.id = tt.kamar_id
       LEFT JOIN nakes n ON n.id = k.dokter_id
      WHERE k.status NOT IN ('SELESAI','BATAL')
        AND (u.jenis IN (?) OR EXISTS (SELECT 1 FROM icu_observasi o WHERE o.kunjungan_id = k.id AND o.deleted_at IS NULL AND o.waktu >= NOW() - INTERVAL 1 DAY))
        ${filter}
      ORDER BY u.nama, tt.kode, k.waktu_daftar
      LIMIT 200`,
    params,
  );
  // Balans hari flowsheet berjalan (07.00 → sekarang) per pasien.
  const kini = new Date();
  const tgl = kini.getHours() < 7 ? formatDate(new Date(kini.getTime() - 24 * JAM_MS)) : formatDate(kini);
  const w = jendelaHari(tgl, 7);
  for (const r of rows) {
    const [cairan, infus] = await Promise.all([listCairan(r.id, w.dari, w.sampai), listInfus(r.id, w.dari, w.sampai)]);
    const rek = rekapCairan({ cairan, infus, dariMs: w.dariMs });
    r.balans_hari_ini = rek.total.balans;
    r.urin_hari_ini = rek.total.urin_ml;
  }
  return rows;
}

export { fraksiFiO2 };
