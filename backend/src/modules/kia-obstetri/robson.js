/**
 * KLASIFIKASI ROBSON (Ten-Group Classification System) & DECISION-TO-INCISION SC — fungsi murni.
 *
 * Sumber: WHO, "Robson Classification: Implementation Manual" (2017). Ini ALAT MUTU WHO untuk
 * memantau & membandingkan angka SC — tidak ada regulasi Indonesia yang mewajibkannya.
 *
 * Enam variabel obstetri dasar: paritas (nulipara/multipara), riwayat SC, awal persalinan
 * (spontan / induksi / SC sebelum persalinan), jumlah janin, presentasi/letak janin, usia gestasi.
 *
 *   1  Nulipara, tunggal, kepala, ≥37 mg, persalinan spontan
 *   2  Nulipara, tunggal, kepala, ≥37 mg, induksi (2a) atau SC sebelum persalinan (2b)
 *   3  Multipara tanpa riwayat SC, tunggal, kepala, ≥37 mg, persalinan spontan
 *   4  Multipara tanpa riwayat SC, tunggal, kepala, ≥37 mg, induksi (4a) atau SC sebelum persalinan (4b)
 *   5  Multipara dengan ≥1 riwayat SC, tunggal, kepala, ≥37 mg
 *   6  Nulipara, tunggal, sungsang
 *   7  Multipara, tunggal, sungsang (termasuk riwayat SC)
 *   8  Kehamilan ganda (termasuk riwayat SC)
 *   9  Tunggal, letak lintang/oblik (termasuk riwayat SC)
 *  10  Tunggal, kepala, <37 mg (termasuk riwayat SC)
 *
 * Decision-to-incision interval (DDI) SC: target ≤ 30 menit untuk SC kategori 1 mengikuti pedoman
 * PONEK (KMK HK.01.07/MENKES/560/2025). Kategori lain tidak diberi target di sini (dapat ditambah RS).
 */

export const ONSET = { SPONTAN: 'Spontan', INDUKSI: 'Induksi', SC_SEBELUM_PERSALINAN: 'SC sebelum persalinan (belum inpartu)' };
export const PRESENTASI = { KEPALA: 'Kepala', SUNGSANG: 'Sungsang', LINTANG: 'Lintang / oblik' };
export const METODE_INDUKSI = { MISOPROSTOL: 'Misoprostol', OKSITOSIN: 'Oksitosin', BALON_KATETER: 'Balon kateter', AMNIOTOMI: 'Amniotomi', LAINNYA: 'Lainnya' };
export const CARA_PERSALINAN = { SPONTAN: 'Spontan (normal)', SPONTAN_PENYULIT: 'Spontan dengan penyulit', VAKUM: 'Ekstraksi vakum', FORSEP: 'Ekstraksi forsep', SC: 'Sectio caesarea' };
export const KATEGORI_SC = {
  1: 'Kategori 1 — ancaman segera terhadap jiwa ibu/janin',
  2: 'Kategori 2 — gangguan ibu/janin, tidak segera mengancam jiwa',
  3: 'Kategori 3 — tanpa gangguan, perlu persalinan dini',
  4: 'Kategori 4 — elektif (waktu sesuai ibu & tim)',
};
/** Target decision-to-incision (menit) per kategori SC. */
export const TARGET_DDI_MENIT = Object.freeze({ 1: 30 });

export const GRUP_ROBSON = [
  { grup: '1', label: 'Nulipara, tunggal, kepala, ≥37 mg, persalinan spontan' },
  { grup: '2', label: 'Nulipara, tunggal, kepala, ≥37 mg, induksi atau SC sebelum persalinan', sub: [{ grup: '2a', label: 'Induksi' }, { grup: '2b', label: 'SC sebelum persalinan' }] },
  { grup: '3', label: 'Multipara tanpa riwayat SC, tunggal, kepala, ≥37 mg, persalinan spontan' },
  { grup: '4', label: 'Multipara tanpa riwayat SC, tunggal, kepala, ≥37 mg, induksi atau SC sebelum persalinan', sub: [{ grup: '4a', label: 'Induksi' }, { grup: '4b', label: 'SC sebelum persalinan' }] },
  { grup: '5', label: 'Multipara dengan ≥1 riwayat SC, tunggal, kepala, ≥37 mg' },
  { grup: '6', label: 'Nulipara, tunggal, sungsang' },
  { grup: '7', label: 'Multipara, tunggal, sungsang (termasuk riwayat SC)' },
  { grup: '8', label: 'Kehamilan ganda (termasuk riwayat SC)' },
  { grup: '9', label: 'Tunggal, letak lintang/oblik (termasuk riwayat SC)' },
  { grup: '10', label: 'Tunggal, kepala, <37 mg (termasuk riwayat SC)' },
];
export const KODE_GRUP = ['1', '2a', '2b', '3', '4a', '4b', '5', '6', '7', '8', '9', '10'];

const kosong = (v) => v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v));

/**
 * Klasifikasi Robson satu persalinan.
 * @param {{ paritas?: number|null, riwayat_sc?: number|null, onset?: string|null, jumlah_janin?: number|null, presentasi?: string|null, usia_gestasi_minggu?: number|null }} d
 * @returns {{ grup: string|null, utama: number|null, kurang: string[], galat: string|null }}
 *   grup  = '1' | '2a' | '2b' | '3' | '4a' | '4b' | '5' … '10'; null bila data kurang / tidak konsisten.
 */
export function klasifikasiRobson(d = {}) {
  const wajib = { paritas: 'paritas', riwayat_sc: 'riwayat SC', onset: 'awal persalinan', jumlah_janin: 'jumlah janin', presentasi: 'presentasi', usia_gestasi_minggu: 'usia gestasi' };
  const kurang = Object.entries(wajib).filter(([k]) => kosong(d[k])).map(([, l]) => l);
  if (kurang.length) return { grup: null, utama: null, kurang, galat: null };
  const paritas = Number(d.paritas);
  const sc = Number(d.riwayat_sc);
  const janin = Number(d.jumlah_janin);
  const gestasi = Number(d.usia_gestasi_minggu);
  const galat = (pesan) => ({ grup: null, utama: null, kurang: [], galat: pesan });
  if (![paritas, sc, janin, gestasi].every((n) => Number.isInteger(n) && n >= 0)) return galat('Paritas, riwayat SC, jumlah janin & usia gestasi harus bilangan bulat ≥ 0');
  if (janin < 1) return galat('Jumlah janin minimal 1');
  if (paritas === 0 && sc > 0) return galat('Nulipara tidak mungkin memiliki riwayat SC — periksa paritas/riwayat SC');
  if (sc > paritas) return galat('Riwayat SC tidak boleh melebihi paritas');
  if (!(d.onset in ONSET)) return galat('Awal persalinan tidak dikenal');
  if (!(d.presentasi in PRESENTASI)) return galat('Presentasi tidak dikenal');

  const hasil = (grup) => ({ grup, utama: Number.parseInt(grup, 10), kurang: [], galat: null });
  if (janin >= 2) return hasil('8');
  if (d.presentasi === 'LINTANG') return hasil('9');
  if (d.presentasi === 'SUNGSANG') return hasil(paritas === 0 ? '6' : '7');
  if (gestasi < 37) return hasil('10');
  if (paritas === 0) return hasil(d.onset === 'SPONTAN' ? '1' : d.onset === 'INDUKSI' ? '2a' : '2b');
  if (sc >= 1) return hasil('5');
  return hasil(d.onset === 'SPONTAN' ? '3' : d.onset === 'INDUKSI' ? '4a' : '4b');
}

const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/**
 * Tabel laporan Robson (format WHO): ukuran grup, angka SC per grup, kontribusi absolut & relatif.
 * @param {{ robson_group: string|null, sc: boolean|number }[]} rows satu baris per persalinan
 */
export function rekapRobson(rows = []) {
  const ter = rows.filter((r) => r.robson_group && KODE_GRUP.includes(String(r.robson_group)));
  const total = ter.length;
  const totalSc = ter.filter((r) => Boolean(Number(r.sc))).length;
  const hitung = (kodes) => {
    const g = ter.filter((r) => kodes.includes(String(r.robson_group)));
    const sc = g.filter((r) => Boolean(Number(r.sc))).length;
    return {
      n: g.length,
      sc: sc,
      ukuran_relatif_pct: pct(g.length, total),
      angka_sc_pct: pct(sc, g.length),
      kontribusi_absolut_pct: pct(sc, total),
      kontribusi_relatif_pct: pct(sc, totalSc),
    };
  };
  const grup = GRUP_ROBSON.map((g) => {
    const kodes = g.sub ? g.sub.map((s) => s.grup) : [g.grup];
    return { grup: g.grup, label: g.label, ...hitung(kodes), sub: g.sub ? g.sub.map((s) => ({ grup: s.grup, label: s.label, ...hitung([s.grup]) })) : undefined };
  });
  return {
    total,
    total_sc: totalSc,
    angka_sc_pct: pct(totalSc, total),
    tidak_terklasifikasi: rows.length - total,
    grup,
  };
}

/** Parse "YYYY-MM-DD HH:mm[:ss]" (waktu lokal RS) → epoch ms; null bila kosong/tidak valid. */
const ms = (w) => {
  if (!w) return null;
  const t = Date.parse(String(w).replace(' ', 'T'));
  return Number.isNaN(t) ? null : t;
};

/** Interval keputusan → insisi (menit, dibulatkan ke bawah); null bila data tidak lengkap atau insisi < keputusan. */
export function menitDdi(keputusanAt, insisiAt) {
  const a = ms(keputusanAt);
  const b = ms(insisiAt);
  if (a === null || b === null || b < a) return null;
  return Math.floor((b - a) / 60_000);
}

const median = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Kepatuhan decision-to-incision per kategori SC.
 * @param {{ sc_kategori: number|null, sc_keputusan_at: string|null, sc_insisi_at: string|null }[]} rows baris SC saja
 * @param {Record<number, number>} [target]
 */
export function rekapDdi(rows = [], target = TARGET_DDI_MENIT) {
  return [1, 2, 3, 4].map((kat) => {
    const g = rows.filter((r) => Number(r.sc_kategori) === kat);
    const menit = g.map((r) => menitDdi(r.sc_keputusan_at, r.sc_insisi_at)).filter((x) => x !== null);
    const t = target[kat] ?? null;
    const patuh = t === null ? null : menit.filter((x) => x <= t).length;
    return {
      kategori: kat,
      label: KATEGORI_SC[kat],
      n: g.length,
      n_lengkap: menit.length,
      median_menit: median(menit),
      maks_menit: menit.length ? Math.max(...menit) : null,
      target_menit: t,
      patuh,
      kepatuhan_pct: t === null ? null : pct(patuh, menit.length),
    };
  });
}

/** Durasi kala persalinan (menit) dari stempel waktu; null bila salah satu ujung kosong. */
export function durasiKala(d = {}) {
  const sel = (a, b) => {
    const x = ms(a);
    const y = ms(b);
    return x === null || y === null || y < x ? null : Math.round((y - x) / 60_000);
  };
  return {
    kala1_menit: sel(d.mulai_kala1_at, d.pembukaan_lengkap_at),
    kala2_menit: sel(d.pembukaan_lengkap_at, d.lahir_bayi_at),
    kala3_menit: sel(d.lahir_bayi_at, d.lahir_plasenta_at),
    kala4_menit: sel(d.lahir_plasenta_at, d.akhir_kala4_at),
  };
}

/** Urutan stempel waktu kala yang wajib naik (dipakai validasi). */
export const URUTAN_KALA = [
  ['mulai_kala1_at', 'Mulai kala I'],
  ['pembukaan_lengkap_at', 'Pembukaan lengkap'],
  ['lahir_bayi_at', 'Bayi lahir'],
  ['lahir_plasenta_at', 'Plasenta lahir'],
  ['akhir_kala4_at', 'Akhir kala IV'],
];

/** Pesan galat urutan waktu kala (field → pesan); kosong bila urut. */
export function cekUrutanKala(d = {}) {
  const galat = {};
  let prev = null;
  for (const [k, label] of URUTAN_KALA) {
    const t = ms(d[k]);
    if (t === null) continue;
    if (prev && t < prev.t) galat[k] = `${label} tidak boleh sebelum ${prev.label.toLowerCase()}`;
    else prev = { t, label };
  }
  return galat;
}
