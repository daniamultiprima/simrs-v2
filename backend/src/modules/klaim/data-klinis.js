/**
 * DATA KLINIS E-KLAIM 5.10.6 (N1-08) — diisi otomatis dari data klinis SIMRS, bisa dikoreksi koder.
 *
 *  Elemen set_claim_data        Sumber otomatis
 *  ───────────────────────────  ─────────────────────────────────────────────────────────────────────
 *  icu_indikator / icu_los      kunjungan_bed di unit ICU / kelas ICU-ICCU-NICU-PICU (hari kalender)
 *  ventilator{start,stop}       icu_observasi.dukungan_napas = VENTILATOR (flowsheet ICU, migrasi 640)
 *  ventilator_hour              jumlah jam penuh episode ventilator (dibulatkan ke bawah)
 *  persalinan{…, delivery[]}    kia_kelahiran (kunjungan persalinan ibu, migrasi 633) + G/P/A & usia
 *                               kehamilan dari asesmen CATATAN_KEBIDANAN + SHK dari kia_neonatal
 *  apgar{menit_1, menit_5}      kia_kelahiran.apgar_1/apgar_5 (kunjungan BAYI). SIMRS hanya menyimpan
 *                               SKOR TOTAL; komponen (appearance…respiration) baru terisi otomatis bila
 *                               total 10 (semua 2) atau 0 (semua 0) — selebihnya koder mengisi komponen.
 *  kantong_darah                darah_transfusi yang diserahkan (bank darah, migrasi 275), kecuali dikembalikan
 *  alteplase_ind                resep berisi barang "alteplase" (tidak batal) → saran 1
 *  dializer_single_use          tidak ada sumber → diisi koder (khusus hemodialisa N-3-15-0)
 *  nomor klaim ibu (payor 73)   SEP / nomor klaim kunjungan persalinan ibu (kia_kelahiran.bayi_kunjungan_id)
 *
 * Koreksi koder disimpan di klaim.data_eklaim: setiap kunci yang ADA di koreksi menggantikan seluruh
 * kelompok otomatis (null = "tidak ada"); kunci yang tidak ada = pakai otomatis.
 */
import { query, queryOne } from '../../db/pool.js';
import { jamVentilator } from '../bpjs/bpjs.payload.js';

export const KUNCI_KOREKSI = ['icu_los', 'ventilator', 'persalinan', 'apgar', 'kantong_darah', 'alteplase_ind', 'dializer_single_use', 'bayi_lahir_status_cd', 'nomor_klaim_ibu'];
const KELAS_ICU = ['ICU', 'ICCU', 'NICU', 'PICU'];

const ms = (v) => (v instanceof Date ? v.getTime() : new Date(String(v).replace(' ', 'T')).getTime());
const tglStr = (v) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v).replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const hariTgl = (v) => Date.parse(`${tglStr(v).slice(0, 10)}T00:00:00Z`);

/** Komponen APGAR dari skor total (hanya bila tidak ambigu). */
export function komponenApgar(total) {
  if (total === null || total === undefined || total === '') return null;
  const n = Number(total);
  if (n === 10) return { appearance: 2, pulse: 2, grimace: 2, activity: 2, respiration: 2 };
  if (n === 0) return { appearance: 0, pulse: 0, grimace: 0, activity: 0, respiration: 0 };
  return null;
}

/**
 * Episode ventilator dari observasi ICU berurutan: mulai = observasi VENTILATOR pertama,
 * selesai = observasi pertama SESUDAHNYA yang bukan ventilator (atau observasi ventilator terakhir).
 * @param {{waktu:any, dukungan_napas:string|null}[]} obs urut waktu naik
 * @returns {{ start_dttm:string, stop_dttm:string, jam:number }|null}  jam = Σ jam penuh semua episode
 */
export function episodeVentilator(obs) {
  const episode = [];
  let mulai = null;
  let akhir = null;
  for (const o of obs ?? []) {
    if (o.dukungan_napas === 'VENTILATOR') {
      if (!mulai) mulai = o.waktu;
      akhir = o.waktu;
    } else if (mulai && o.dukungan_napas) {
      episode.push([mulai, o.waktu]);
      mulai = null;
      akhir = null;
    }
  }
  if (mulai) episode.push([mulai, akhir]);
  if (!episode.length) return null;
  const jam = episode.reduce((a, [x, y]) => a + jamVentilator(tglStr(x), tglStr(y)), 0);
  return { start_dttm: tglStr(episode[0][0]), stop_dttm: tglStr(episode[episode.length - 1][1]), jam, episode: episode.length };
}

/** Hari rawat ICU (hari kalender per penempatan, minimal 1, tidak tumpang tindih). */
export function hariIcu(bed, waktuSelesai) {
  let total = 0;
  for (const b of bed) {
    const keluar = b.keluar_at ?? waktuSelesai ?? new Date();
    total += Math.max(1, Math.round((hariTgl(keluar) - hariTgl(b.masuk_at)) / 86_400_000));
  }
  return total;
}

/** Data klinis otomatis untuk satu kunjungan. */
export async function dataKlinisOtomatis(kunjunganId) {
  const k = await queryOne('SELECT id, jenis, waktu_daftar, waktu_selesai FROM kunjungan WHERE id = ?', [kunjunganId]);
  if (!k) return null;
  const aman = async (fn, cadangan) => {
    try {
      return await fn();
    } catch (err) {
      if (err?.code === 'ER_NO_SUCH_TABLE') return cadangan; // modul terkait belum dimigrasi
      throw err;
    }
  };
  const [bedIcu, obs, lahir, lahirBayi, kantong, alteplase, kebidanan] = await Promise.all([
    k.jenis === 'RI'
      ? query(
          `SELECT kb.masuk_at, kb.keluar_at FROM kunjungan_bed kb JOIN tempat_tidur tt ON tt.id = kb.tempat_tidur_id JOIN kamar km ON km.id = tt.kamar_id
             JOIN unit u ON u.id = km.unit_id JOIN kelas kl ON kl.id = kb.kelas_id
            WHERE kb.kunjungan_id = ? AND (u.jenis = 'ICU' OR kl.kode IN (?)) ORDER BY kb.masuk_at`,
          [kunjunganId, KELAS_ICU],
        )
      : [],
    aman(() => query('SELECT waktu, dukungan_napas FROM icu_observasi WHERE kunjungan_id = ? AND deleted_at IS NULL ORDER BY waktu, id', [kunjunganId]), []),
    aman(
      () =>
        query(
          `SELECT kk.urutan, kk.waktu_lahir, kk.status_lahir, kk.usia_gestasi_minggu, kk.cara_lahir, kk.apgar_1, kk.apgar_5,
                  (SELECT JSON_CONTAINS(n.kegiatan, '"shk"') FROM kia_neonatal n WHERE n.id = kk.kia_neonatal_id) AS shk
             FROM kia_kelahiran kk WHERE kk.kunjungan_id = ? ORDER BY kk.urutan`,
          [kunjunganId],
        ),
      [],
    ),
    aman(
      () =>
        queryOne(
          `SELECT kk.apgar_1, kk.apgar_5, kk.kunjungan_id AS ibu_kunjungan_id, ki.no_sep AS ibu_no_sep, kli.nomor_klaim AS ibu_nomor_klaim
             FROM kia_kelahiran kk JOIN kunjungan ki ON ki.id = kk.kunjungan_id LEFT JOIN klaim kli ON kli.kunjungan_id = ki.id
            WHERE kk.bayi_kunjungan_id = ? ORDER BY kk.id DESC LIMIT 1`,
          [kunjunganId],
        ),
      null,
    ),
    aman(
      () =>
        queryOne(
          `SELECT COUNT(*) AS n FROM darah_transfusi t JOIN darah_permintaan p ON p.id = t.permintaan_id
            WHERE p.kunjungan_id = ? AND t.status <> 'DIKEMBALIKAN'`,
          [kunjunganId],
        ),
      { n: 0 },
    ),
    queryOne(
      `SELECT COUNT(*) AS n FROM resep r JOIN resep_item ri ON ri.resep_id = r.id JOIN barang b ON b.id = ri.barang_id
        WHERE r.kunjungan_id = ? AND r.status <> 'BATAL' AND LOWER(b.nama) LIKE '%alteplase%'`,
      [kunjunganId],
    ),
    lahirKebidanan(kunjunganId),
  ]);

  const vent = episodeVentilator(obs);
  const persalinan = lahir.length
    ? {
        usia_kehamilan: kebidanan?.usia_kehamilan ?? (lahir.reduce((m, r) => Math.max(m, Number(r.usia_gestasi_minggu) || 0), 0) || null),
        gravida: kebidanan?.gravida ?? null,
        partus: kebidanan?.partus ?? null,
        abortus: kebidanan?.abortus ?? null,
        onset_kontraksi: null,
        delivery: lahir.map((r) => ({
          delivery_sequence: Number(r.urutan) || 1,
          delivery_method: r.cara_lahir === 'SC' ? 'sc' : 'vaginal',
          delivery_dttm: tglStr(r.waktu_lahir),
          letak_janin: null,
          kondisi: r.status_lahir === 'HIDUP' ? 'livebirth' : 'stillbirth',
          use_manual: false,
          use_forcep: r.cara_lahir === 'FORSEP',
          use_vacuum: r.cara_lahir === 'VAKUM',
          shk_spesimen_ambil: Number(r.shk) === 1 ? 'ya' : null,
          shk_lokasi: null,
          shk_alasan: null,
          shk_spesimen_dttm: null,
        })),
      }
    : null;
  const apgar = lahirBayi && (lahirBayi.apgar_1 != null || lahirBayi.apgar_5 != null)
    ? {
        total_1: lahirBayi.apgar_1 == null ? null : Number(lahirBayi.apgar_1),
        total_5: lahirBayi.apgar_5 == null ? null : Number(lahirBayi.apgar_5),
        menit_1: komponenApgar(lahirBayi.apgar_1),
        menit_5: komponenApgar(lahirBayi.apgar_5),
      }
    : null;
  return {
    icu_los: bedIcu.length ? hariIcu(bedIcu, k.waktu_selesai) : 0,
    ventilator: vent ? { use_ind: true, start_dttm: vent.start_dttm, stop_dttm: vent.stop_dttm, jam: vent.jam, episode: vent.episode } : null,
    persalinan,
    apgar,
    kantong_darah: Number(kantong?.n ?? 0),
    alteplase_ind: Number(alteplase?.n ?? 0) > 0 ? true : null,
    dializer_single_use: null,
    bayi_lahir_status_cd: null,
    nomor_klaim_ibu: lahirBayi ? (lahirBayi.ibu_nomor_klaim ?? lahirBayi.ibu_no_sep ?? null) : null,
    ibu: lahirBayi ? { kunjungan_id: lahirBayi.ibu_kunjungan_id, no_sep: lahirBayi.ibu_no_sep, nomor_klaim: lahirBayi.ibu_nomor_klaim } : null,
  };
}

/** G/P/A & usia kehamilan dari asesmen Catatan Kebidanan terakhir pada kunjungan. */
async function lahirKebidanan(kunjunganId) {
  const r = await queryOne(
    `SELECT a.data FROM asesmen a JOIN form_template t ON t.id = a.template_id
      WHERE a.kunjungan_id = ? AND t.kode = 'CATATAN_KEBIDANAN' AND a.deleted_at IS NULL ORDER BY a.waktu DESC, a.id DESC LIMIT 1`,
    [kunjunganId],
  );
  if (!r) return null;
  const d = typeof r.data === 'string' ? JSON.parse(r.data) : r.data ?? {};
  const n = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Math.trunc(Number(v)));
  return { gravida: n(d.gravida), partus: n(d.para), abortus: n(d.abortus), usia_kehamilan: n(d.usia_kehamilan) };
}

/** Gabung otomatis + koreksi koder. */
export function efektifkan(otomatis, koreksi) {
  const out = { ...(otomatis ?? {}) };
  const kr = koreksi && typeof koreksi === 'object' ? koreksi : {};
  for (const kunci of KUNCI_KOREKSI) if (Object.hasOwn(kr, kunci)) out[kunci] = kr[kunci];
  // Komponen APGAR otomatis tidak lengkap → tidak dikirim.
  if (out.apgar && (!out.apgar.menit_1 || !out.apgar.menit_5)) out.apgar = { ...out.apgar, lengkap: false };
  return out;
}

/** Peringatan kelengkapan data klinis sebelum dikirim (tidak memblokir). */
export function peringatanDataKlinis(d, { ri, payor } = {}) {
  const w = [];
  if (d.ventilator?.use_ind && (!d.ventilator.start_dttm || !d.ventilator.stop_dttm)) w.push('Waktu mulai/selesai ventilator belum lengkap');
  if (d.ventilator?.use_ind && d.ventilator.start_dttm && d.ventilator.stop_dttm && ms(d.ventilator.stop_dttm) <= ms(d.ventilator.start_dttm)) w.push('Waktu selesai ventilator harus setelah waktu mulai');
  if (d.icu_los > 0 && !ri) w.push('Hari rawat ICU hanya untuk rawat inap');
  if (d.persalinan) {
    if (!d.persalinan.onset_kontraksi) w.push('Persalinan: onset kontraksi belum diisi');
    if (d.persalinan.gravida == null) w.push('Persalinan: gravida/partus/abortus belum diisi');
    (d.persalinan.delivery ?? []).forEach((x, i) => {
      if (!x.letak_janin) w.push(`Persalinan bayi ke-${i + 1}: letak janin belum diisi`);
      if (!x.shk_spesimen_ambil) w.push(`Persalinan bayi ke-${i + 1}: status pengambilan spesimen SHK belum diisi`);
      else if (x.shk_spesimen_ambil === 'ya' && (!x.shk_lokasi || !x.shk_spesimen_dttm)) w.push(`Persalinan bayi ke-${i + 1}: lokasi & waktu spesimen SHK belum diisi`);
      else if (x.shk_spesimen_ambil === 'tidak' && !x.shk_alasan) w.push(`Persalinan bayi ke-${i + 1}: alasan SHK tidak diambil belum diisi`);
    });
  }
  if (d.apgar && d.apgar.lengkap === false) w.push('APGAR: SIMRS hanya mencatat skor total — isi komponen (appearance, pulse, grimace, activity, respiration) menit 1 & 5');
  if (payor?.bayi && !d.nomor_klaim_ibu) w.push('Jaminan bayi baru lahir: nomor klaim/SEP ibu belum diisi');
  if (payor?.bayi && !d.bayi_lahir_status_cd) w.push('Jaminan bayi baru lahir: status lahir (tanpa/dengan kelainan) belum dipilih — bawaan "tanpa kelainan"');
  return w;
}
