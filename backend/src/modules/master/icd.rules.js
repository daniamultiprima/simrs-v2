/**
 * ATURAN KODING ICD (fungsi murni, tanpa database — diuji di tests/icd-import.test.js).
 *
 *  - normalisasi kode ICD-10 / ICD-9-CM dari berbagai format berkas
 *  - hitung flag dari kode bila berkas impor tidak menyediakannya
 *  - cek koding satu kunjungan → daftar temuan (error / peringatan)
 *
 * Rujukan aturan:
 *  [WHO-V2]  ICD-10 Volume 2 (Instruction manual), WHO 2010/2016 — §3.1.3 sistem dagger (†) &
 *            asterisk (*): kode dagger = etiologi (kode utama), kode asterisk = manifestasi (kode tambahan);
 *            §4.4 pemilihan kondisi utama morbiditas: rule MB3 (gejala yang dijelaskan diagnosis lain →
 *            pilih diagnosis tersebut); Bab XX (V01–Y98) dipakai sebagai kode tambahan penyebab luar,
 *            "dianjurkan" menyertai cedera S00–T98.
 *  [WHO-V1]  ICD-10 Volume 1 — catatan pembatasan jenis kelamin di Tabular List (mis. N40–N51 organ
 *            genital laki-laki, N70–N98 & O00–O99 perempuan) dan Bab XVI P00–P96 (kondisi periode perinatal).
 *  [INACBG]  Permenkes 76/2016 & 26/2021 (Pedoman INA-CBG): koding mengikuti ICD-10 & ICD-9-CM WHO;
 *            E-Klaim/iDRG (tabel idr_codes) memberi flag validcode, accpdx (acceptable as primary),
 *            asterisk & im. Flag dari berkas E-Klaim SELALU diutamakan di atas hasil hitung di sini.
 *
 * Hasil hitung di sini adalah perkiraan konservatif → kecuali penyebab luar sebagai diagnosis utama
 * (wajib, [WHO-V2]), semua temuan berupa PERINGATAN, bukan blokir.
 */

// ---- Normalisasi kode --------------------------------------------------------

/** Tanda dagger/asterisk pada teks kode (mis. "A17.0†", "G01*", "A17.0+"). */
export function tandaDariKode(raw) {
  const s = String(raw ?? '');
  return { asterisk: s.includes('*'), dagger: /[†+]/.test(s) };
}

/**
 * Normalisasi kode ICD-10: huruf besar, buang spasi & tanda †/*\/+/!, sisipkan titik setelah 3 karakter
 * ("A000" → "A00.0", "M5493" → "M54.93"), buang akhiran "-" / "." ("A00.-" → "A00").
 * @returns {string|null} null bila bukan kode ICD-10
 */
export function normalisasiKode10(raw) {
  let s = String(raw ?? '').toUpperCase().replace(/[\s†*+!†]/g, '');
  s = s.replace(/[-.]+$/, '');
  if (/^[A-Z]\d[0-9A-Z][0-9A-Z]{1,4}$/.test(s)) s = `${s.slice(0, 3)}.${s.slice(3)}`;
  return /^[A-Z]\d[0-9A-Z](\.[0-9A-Z]{1,4})?$/.test(s) ? s : null;
}

/**
 * Normalisasi kode ICD-9-CM prosedur (Volume 3): format CMS tanpa titik → titik setelah 2 digit
 * ("8952" → "89.52", "391" → "39.1", "0001" → "00.01"). Kode kategori 2 digit ("89") tetap.
 * @returns {string|null}
 */
export function normalisasiKode9(raw) {
  let s = String(raw ?? '').replace(/[\s†*+]/g, '').replace(/[-.]+$/, '');
  if (/^\d{3,4}$/.test(s)) s = `${s.slice(0, 2)}.${s.slice(2)}`;
  return /^\d{2}(\.\d{1,2})?$/.test(s) ? s : null;
}

export const normalisasiKode = (jenis, raw) => (jenis === 'icd9cm' ? normalisasiKode9(raw) : normalisasiKode10(raw));

/**
 * Bentuk kode baku (bertitik, huruf besar) dari ketikan pengguna — dengan/tanpa titik, huruf kecil/besar:
 *   ICD-10 : "o342" / "O34.2" / "o34,2" → "O34.2";  "o34" → "O34";  "O34." → "O34"
 *   ICD-9  : "8952" / "89.52" → "89.52";  "89" → "89"
 * Kode di master selalu disimpan bertitik (icd.rules.js normalisasiKode) → prefiks bertitik tetap memakai indeks PK.
 * @returns {string|null} null bila ketikan bukan (awal) kode
 */
export function prefiksKodeIcd(table, q) {
  const s = String(q ?? '').toUpperCase().replace(/[\s.,]/g, '');
  if (table === 'icd9cm') {
    if (!/^\d{1,4}$/.test(s)) return null;
    return s.length > 2 ? `${s.slice(0, 2)}.${s.slice(2)}` : s;
  }
  if (!/^[A-Z]\d{0,2}[0-9A-Z]{0,4}$/.test(s) || !/^[A-Z]\d/.test(s)) return null;
  return s.length > 3 ? `${s.slice(0, 3)}.${s.slice(3)}` : s;
}

// ---- Tabel aturan ICD-10 -----------------------------------------------------

/**
 * Kategori asterisk (*) ICD-10 WHO 2010 — seluruh kategori 3 karakter berikut adalah kode manifestasi
 * (daftar "Asterisk categories" di awal tiap bab Volume 1).
 */
export const KATEGORI_ASTERISK = new Set(
  ('D63 D77 E35 E90 F00 F02 G01 G02 G05 G07 G13 G22 G26 G32 G46 G53 G55 G59 G63 G73 G94 G99 ' +
    'H03 H06 H13 H19 H22 H28 H32 H36 H42 H45 H48 H58 H62 H67 H75 H82 H94 I32 I39 I41 I43 I52 I68 I79 I98 ' +
    'J17 J91 J99 K23 K67 K77 K87 K93 L14 L45 L54 L62 L86 L99 M01 M03 M07 M09 M14 M36 M49 M63 M68 M73 M82 M90 ' +
    'N08 N16 N22 N29 N33 N37 N51 N74 N77 P75').split(' '),
);

/** Kode khusus laki-laki [WHO-V1]. Rentang "A-B" dibandingkan sepanjang batasnya. */
export const KHUSUS_LAKI = ['B26.0', 'C60-C63', 'D07.4-D07.6', 'D17.6', 'D29', 'D40', 'E29', 'E89.5', 'F52.4', 'I86.1', 'L29.1', 'N40-N51', 'Q53-Q55', 'Q98', 'R86', 'S31.2-S31.3', 'Z12.5'];
/** Kode khusus perempuan [WHO-V1]. */
export const KHUSUS_PEREMPUAN = [
  'A34', 'B37.3', 'C51-C58', 'C79.6', 'D06', 'D07.0-D07.3', 'D25-D28', 'D39', 'E28', 'E89.4', 'F52.5', 'F53', 'I86.3', 'L29.2', 'L70.5',
  'M80.0-M80.1', 'M81.0-M81.1', 'M83.0', 'N70-N98', 'N99.2-N99.3', 'O00-O99', 'P54.6', 'Q50-Q52', 'Q96', 'Q97', 'R87', 'S31.4', 'S37.4-S37.6',
  'T19.2-T19.3', 'T83.3', 'Z01.4', 'Z12.4', 'Z30.1', 'Z30.3', 'Z30.5', 'Z31.1', 'Z32-Z36', 'Z39', 'Z43.7', 'Z87.5', 'Z97.5',
];
/**
 * Batas umur (tahun penuh, inklusif):
 *  - P00–P96 kondisi periode perinatal → bayi (< 1 tahun) [WHO-V1 Bab XVI; boleh dipakai lebih lambat
 *    bila asalnya perinatal, karena itu hanya peringatan]
 *  - Z38 bayi lahir hidup → < 1 tahun
 *  - O00–O99 kehamilan/persalinan/nifas → usia subur 10–55 tahun
 */
export const BATAS_UMUR = [
  { rentang: 'P00-P96', min: null, maks: 0 },
  { rentang: 'Z38', min: null, maks: 0 },
  { rentang: 'O00-O99', min: 10, maks: 55 },
];

/** Apakah kode masuk rentang "C60-C63" / "D07.4-D07.6" / "B26.0" / "D29". */
export function dalamRentang(kode, spec) {
  const [a, b = a] = spec.split('-');
  const k = String(kode).slice(0, a.length);
  return k.length === a.length && k >= a && k <= b;
}

export const isPenyebabLuar = (kode) => dalamRentang(kode, 'V01-Y98');
export const isGejala = (kode) => /^R/.test(String(kode));
export const isCedera = (kode) => dalamRentang(kode, 'S00-T98');

/**
 * Hitung flag ICD-10 dari kode saja (dipakai bila berkas impor tidak memuat kolomnya).
 * @param {string} kode kode ternormalisasi
 * @param {{asterisk?:boolean, dagger?:boolean}} [tanda] tanda dari teks kode asli
 */
export function hitungFlagIcd10(kode, tanda = {}) {
  const k3 = String(kode).slice(0, 3);
  const penyebabLuar = isPenyebabLuar(kode);
  const asterisk = Boolean(tanda.asterisk) || KATEGORI_ASTERISK.has(k3);
  const jk = KHUSUS_LAKI.some((r) => dalamRentang(kode, r)) ? 'L' : KHUSUS_PEREMPUAN.some((r) => dalamRentang(kode, r)) ? 'P' : null;
  const umur = BATAS_UMUR.find((b) => dalamRentang(kode, b.rentang));
  return {
    bab: kode[0],
    penyebab_luar: penyebabLuar ? 1 : 0,
    asterisk: asterisk ? 1 : 0,
    dagger: tanda.dagger ? 1 : null,
    jenis_kelamin: jk,
    umur_min_tahun: umur?.min ?? null,
    umur_maks_tahun: umur?.maks ?? null,
    accpdx: penyebabLuar || asterisk ? 'N' : 'Y',
  };
}

/**
 * Tandai kode yang "valid" (leaf) dalam satu himpunan kode: valid bila tidak ada kode lain yang
 * merupakan turunannya (A00 punya A00.0 → A00 tidak valid). Untuk berkas lengkap tanpa kolom validcode.
 * @param {string[]} kodes
 * @returns {Map<string, 0|1>}
 */
export function hitungValidCode(kodes) {
  const set = new Set(kodes);
  const punyaAnak = new Set();
  for (const k of set) {
    const polos = k.replace('.', '');
    // Semua awalan yang lebih pendek (min 3 karakter) adalah induk.
    for (let n = polos.length - 1; n >= 3; n--) {
      const induk = n === 3 ? polos.slice(0, 3) : `${polos.slice(0, 3)}.${polos.slice(3, n)}`;
      if (set.has(induk)) punyaAnak.add(induk);
    }
    // ICD-9-CM: "89" induk dari "89.5"
    if (/^\d{2}\./.test(k) && set.has(k.slice(0, 2))) punyaAnak.add(k.slice(0, 2));
    if (/^\d{2}\.\d{2}$/.test(k) && set.has(k.slice(0, 4))) punyaAnak.add(k.slice(0, 4));
  }
  return new Map([...set].map((k) => [k, punyaAnak.has(k) ? 0 : 1]));
}

/** Gabungkan flag tersimpan (bila tidak NULL) di atas flag hasil hitung. */
export function flagEfektif(row) {
  const hitung = hitungFlagIcd10(row.kode);
  const out = { ...hitung };
  for (const k of ['validcode', 'accpdx', 'asterisk', 'dagger', 'im', 'jenis_kelamin', 'umur_min_tahun', 'umur_maks_tahun', 'penyebab_luar']) {
    if (row[k] !== null && row[k] !== undefined) out[k] = row[k];
  }
  out.validcode = row.validcode ?? null;
  return out;
}

/** Umur dalam tahun penuh pada tanggal tertentu. */
export function umurTahun(tglLahir, pada = new Date()) {
  if (!tglLahir) return null;
  const l = new Date(String(tglLahir).slice(0, 10) + 'T00:00:00');
  const p = new Date(pada);
  if (Number.isNaN(l.getTime()) || Number.isNaN(p.getTime())) return null;
  let u = p.getFullYear() - l.getFullYear();
  if (p.getMonth() < l.getMonth() || (p.getMonth() === l.getMonth() && p.getDate() < l.getDate())) u -= 1;
  return Math.max(0, u);
}

/**
 * Cek koding satu kunjungan.
 * @param {{ diagnosa: Array<{kode:string, tipe?:string, flag?:object}>, pasien?: {jenis_kelamin?:string, tanggal_lahir?:string}, tanggal?: string|Date }} p
 *        `flag` = hasil flagEfektif(baris icd10); bila kosong dihitung dari kode.
 * @returns {Array<{ kode:string, aturan:string, severity:'error'|'peringatan', pesan:string }>}
 */
export function cekKoding({ diagnosa = [], pasien = null, tanggal = new Date() }) {
  const temuan = [];
  const add = (kode, aturan, severity, pesan) => temuan.push({ kode, aturan, severity, pesan });
  const umur = umurTahun(pasien?.tanggal_lahir, tanggal);
  const dx = diagnosa.map((d) => ({ ...d, flag: d.flag ?? hitungFlagIcd10(d.kode) }));
  const primer = dx.find((d) => d.tipe === 'PRIMER');

  for (const d of dx) {
    const f = d.flag;
    const utama = d === primer;
    if (utama && Number(f.penyebab_luar)) add(d.kode, 'PENYEBAB_LUAR_UTAMA', 'error', `${d.kode}: kode penyebab luar (V01–Y98) tidak boleh menjadi diagnosis utama`);
    else if (utama && Number(f.asterisk)) add(d.kode, 'ASTERISK_UTAMA', 'peringatan', `${d.kode}: kode asterisk (*) manifestasi — diagnosis utama sebaiknya kode dagger (†) etiologinya`);
    else if (utama && f.accpdx === 'N') add(d.kode, 'ACCPDX', 'peringatan', `${d.kode}: tidak dapat diterima sebagai diagnosis utama oleh grouper INA-CBG/iDRG (accpdx = N)`);
    if (Number(f.validcode) === 0 && f.validcode !== null) add(d.kode, 'KODE_TIDAK_VALID', 'peringatan', `${d.kode}: kode kategori — gunakan subkode yang lebih rinci`);
    if (f.jenis_kelamin && pasien?.jenis_kelamin && f.jenis_kelamin !== pasien.jenis_kelamin) {
      add(d.kode, 'JENIS_KELAMIN', 'peringatan', `${d.kode}: hanya untuk pasien ${f.jenis_kelamin === 'L' ? 'laki-laki' : 'perempuan'}`);
    }
    if (umur !== null && ((f.umur_min_tahun !== null && f.umur_min_tahun !== undefined && umur < f.umur_min_tahun) || (f.umur_maks_tahun !== null && f.umur_maks_tahun !== undefined && umur > f.umur_maks_tahun))) {
      const batas = f.umur_min_tahun != null && f.umur_maks_tahun != null ? `${f.umur_min_tahun}–${f.umur_maks_tahun} tahun` : f.umur_maks_tahun != null ? (Number(f.umur_maks_tahun) === 0 ? '< 1 tahun' : `≤ ${f.umur_maks_tahun} tahun`) : `≥ ${f.umur_min_tahun} tahun`;
      add(d.kode, 'UMUR', 'peringatan', `${d.kode}: tidak sesuai umur pasien (${umur} tahun; lazim ${batas})`);
    }
  }

  // MB3: gejala (Bab XVIII, R00–R99) sebagai diagnosis utama padahal ada diagnosis pasti.
  if (primer && isGejala(primer.kode) && dx.some((d) => d !== primer && !isGejala(d.kode) && !isPenyebabLuar(d.kode) && !/^Z/.test(d.kode))) {
    add(primer.kode, 'GEJALA_UTAMA', 'peringatan', `${primer.kode}: kode gejala sebagai diagnosis utama padahal ada diagnosis pasti — pertimbangkan diagnosis tersebut (rule MB3)`);
  }
  // Cedera tanpa kode penyebab luar.
  const cedera = dx.filter((d) => isCedera(d.kode));
  if (cedera.length && !dx.some((d) => isPenyebabLuar(d.kode))) {
    add(cedera[0].kode, 'PENYEBAB_LUAR_KURANG', 'peringatan', `Cedera/keracunan (${cedera.map((d) => d.kode).join(', ')}) tanpa kode penyebab luar (V01–Y98)`);
  }
  return temuan;
}
