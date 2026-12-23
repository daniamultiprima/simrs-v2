/**
 * MESIN Z-SKOR ANTROPOMETRI WHO (fungsi murni; tabel LMS dibaca sekali dari data/who-lms.json).
 *
 * Metode = implementasi resmi WHO di paket R `anthro` (0–< 60 bulan, WHO Child Growth Standards 2006)
 * dan `anthroplus` (60–228 bulan, WHO Growth Reference 2007) — lihat data/konversi-lms.mjs untuk sumber:
 *   z = ((y / M)^L − 1) / (L · S)                                  (rumus LMS, WHO 2006 Bab 7)
 *   Indikator berbasis BERAT (BB/U, BB/PB-TB, IMT/U, LiLA/U) memakai penyesuaian WHO bila |z| > 3:
 *     z > 3  → 3 + (y − SD3pos) / (SD3pos − SD2pos)
 *     z < −3 → −3 + (y − SD3neg) / (SD2neg − SD3neg)          dengan SDk = M (1 + L·S·k)^(1/L)
 *   PB-TB/U dan LK/U TIDAK disesuaikan (distribusi normal, L = 1).
 *   Umur dalam hari (bulat). Bulan = hari / 30,4375. Hasil dibulatkan 2 desimal.
 *   Koreksi cara ukur (Permenkes 2/2020; anthro adjust_lenhei): umur < 731 hari diukur BERDIRI → +0,7 cm;
 *     umur ≥ 731 hari diukur TERLENTANG → −0,7 cm. Anak < 9 bulan diukur berdiri dianggap tidak wajar
 *     (anthro: c9mo_flag) → tidak dikoreksi + peringatan.
 *   BB/PB (umur < 731 hari, 45–110 cm) atau BB/TB (≥ 731 hari, 65–120 cm): LMS diinterpolasi linear per 0,1 cm.
 *   WHO 2007 (≥ 60 bulan): LMS diinterpolasi linear antar bulan; BB/U hanya s.d. < 121 bulan, TB/U & IMT/U < 229 bulan.
 *   Edema bilateral → z-skor indikator berbasis berat TIDAK dihitung (BB/U, BB/PB-TB, IMT/U), seperti WHO Anthro.
 */
import fs from 'node:fs';
import { BATAS_FLAG, kategori } from './kategori.js';

export const HARI_PER_BULAN = 30.4375;
export const INDIKATOR = ['bb_u', 'tb_u', 'bb_tb', 'imt_u', 'lk_u', 'lila_u'];
/** Batas umur hitung (bulan, eksklusif): WHO 2007 TB/U & IMT/U s.d. < 229 bulan. */
export const UMUR_MAKS_BULAN = 229;
/** Ambang LiLA gizi buruk (cm, umur 6–59 bulan) — sama dengan modul gizi (Kemenkes 2019). */
export const BATAS_LILA_CM = 11.5;

let LMS = null;
/** Tabel LMS (lazy). */
export function tabelLms() {
  if (!LMS) LMS = JSON.parse(fs.readFileSync(new URL('./data/who-lms.json', import.meta.url), 'utf8')).tabel;
  return LMS;
}

const sexKode = (jk) => (jk === 'L' || jk === 1 || jk === '1' ? '1' : jk === 'P' || jk === 2 || jk === '2' ? '2' : null);
const angka = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const bulat2 = (x) => (x === null || !Number.isFinite(x) ? null : Math.round((x + Number.EPSILON * Math.sign(x)) * 100) / 100 + 0); // + 0: −0 → 0

/** z LMS tanpa penyesuaian. */
export function zLms(y, [l, m, s]) {
  return l === 0 ? Math.log(y / m) / s : ((y / m) ** l - 1) / (s * l);
}

/** Nilai ukur pada z tertentu (kurva SD). */
export function nilaiPadaZ([l, m, s], z) {
  return l === 0 ? m * Math.exp(s * z) : m * (1 + l * s * z) ** (1 / l);
}

/** z dengan penyesuaian WHO untuk |z| > 3 (indikator berbasis berat). */
export function zLmsDisesuaikan(y, lms) {
  const z = zLms(y, lms);
  if (z > 3) {
    const sd3 = nilaiPadaZ(lms, 3);
    return 3 + (y - sd3) / (sd3 - nilaiPadaZ(lms, 2));
  }
  if (z < -3) {
    const sd3 = nilaiPadaZ(lms, -3);
    return -3 + (y - sd3) / (nilaiPadaZ(lms, -2) - sd3);
  }
  return z;
}

/** Baris LMS pada x persis (indeks tabel) atau null. */
function baris(tabel, sex, x) {
  const idx = Math.round((x - tabel.mulai) / tabel.langkah);
  return idx >= 0 ? (tabel.lms[sex][idx] ?? null) : null;
}

/** LMS terinterpolasi linear antara x_bawah dan x_atas (pecahan `frac` 0..1). */
function interpolasi(a, b, frac) {
  if (!(frac > 0)) return a;
  if (!b) return null;
  return [0, 1, 2].map((i) => a[i] + frac * (b[i] - a[i]));
}

/** Umur dalam hari antara dua tanggal "YYYY-MM-DD" (null bila tidak valid / sebelum lahir). */
export function umurHari(tanggalLahir, tanggalUkur) {
  const p = (t) => String(t ?? '').slice(0, 10).split('-').map(Number);
  const [ly, lm, ld] = p(tanggalLahir);
  const [uy, um, ud] = p(tanggalUkur);
  if (![ly, lm, ld, uy, um, ud].every(Number.isFinite)) return null;
  const h = Math.round((Date.UTC(uy, um - 1, ud) - Date.UTC(ly, lm - 1, ld)) / 86_400_000);
  return h < 0 ? null : h;
}

/** Umur bulan penuh (kalender) pada tanggal ukur — untuk tampilan & pengelompokan (sama dengan gizi.umurBulan). */
export function umurBulanPenuh(tanggalLahir, tanggalUkur) {
  const [ly, lm, ld] = String(tanggalLahir).slice(0, 10).split('-').map(Number);
  const [uy, um, ud] = String(tanggalUkur).slice(0, 10).split('-').map(Number);
  if (![ly, lm, ld, uy, um, ud].every(Number.isFinite)) return null;
  let b = (uy - ly) * 12 + (um - lm);
  if (ud < ld) b -= 1;
  return b < 0 ? null : b;
}

/** Kelompok standar menurut umur hari: BALITA (WHO 2006, < 60 bln) / ANAK (WHO 2007, 60–< 229 bln) / null. */
export function kelompokUmur(hari) {
  if (hari === null || hari === undefined || hari < 0) return null;
  const bln = hari / HARI_PER_BULAN;
  if (bln < 60) return 'BALITA';
  if (bln < UMUR_MAKS_BULAN) return 'ANAK';
  return null;
}

/** z WHO 2006 berbasis umur hari (tabel per hari). */
function zUmur2006(kode, sex, hari, y, disesuaikan, { hariMin = 0 } = {}) {
  if (y === null || y <= 0 || hari < hariMin) return null;
  const t = tabelLms()[kode];
  const lms = baris(t, sex, hari);
  if (!lms) return null;
  return bulat2(disesuaikan ? zLmsDisesuaikan(y, lms) : zLms(y, lms));
}

/** z WHO 2007 berbasis umur bulan (interpolasi antar bulan, seperti anthroplus). */
function zUmur2007(kode, sex, bulan, y, disesuaikan, batasAtas) {
  if (y === null || y <= 0 || !(bulan >= 60 && bulan < batasAtas)) return null;
  const t = tabelLms()[kode];
  const bawah = Math.trunc(bulan);
  const lms = interpolasi(baris(t, sex, bawah), baris(t, sex, bawah + 1), bulan - bawah);
  if (!lms) return null;
  return bulat2(disesuaikan ? zLmsDisesuaikan(y, lms) : zLms(y, lms));
}

/** z BB/PB (pakaiPb) atau BB/TB — interpolasi per 0,1 cm. */
function zBbTinggi(sex, tinggi, bb, pakaiPb) {
  if (bb === null || bb <= 0 || tinggi === null) return null;
  const t = tabelLms()[pakaiPb ? 'bb_pb' : 'bb_tb'];
  if (tinggi < t.mulai || tinggi > t.akhir) return null;
  const k = Math.floor(tinggi * 10 + 1e-9);
  const bawah = k / 10;
  const frac = Math.max(0, (tinggi - bawah) / 0.1);
  const lms = interpolasi(baris(t, sex, bawah), baris(t, sex, (k + 1) / 10), frac < 1e-9 ? 0 : frac);
  if (!lms) return null;
  return bulat2(zLmsDisesuaikan(bb, lms));
}

/**
 * Hitung semua z-skor & kategori satu pengukuran.
 * @param {{ jenis_kelamin: 'L'|'P', umur_hari: number, bb_kg?: number|null, pb_tb_cm?: number|null,
 *   cara_ukur?: 'TERLENTANG'|'BERDIRI'|null, lk_cm?: number|null, lila_cm?: number|null, edema?: boolean }} m
 */
export function hitungAntropometri(m) {
  const sex = sexKode(m.jenis_kelamin);
  // Umur boleh pecahan (mis. dari umur bulan × 30,4375): tabel harian WHO 2006 memakai hari dibulatkan
  // (anthro round_up: ≥ 0,5 ke atas), WHO 2007 memakai bulan pecahan tanpa pembulatan (anthroplus).
  const hariInput = angka(m.umur_hari) === null || Number(m.umur_hari) < 0 ? null : Number(m.umur_hari);
  const hari = hariInput === null ? null : Math.floor(hariInput) + (hariInput - Math.floor(hariInput) >= 0.5 ? 1 : 0);
  const kelompok = sex && hari !== null ? kelompokUmur(hariInput) : null;
  const bb = angka(m.bb_kg);
  const pbTb = angka(m.pb_tb_cm);
  const lk = angka(m.lk_cm);
  const lila = angka(m.lila_cm);
  const edema = Boolean(m.edema);
  const peringatan = [];
  const bulan = hariInput === null ? null : hariInput / HARI_PER_BULAN;

  const hasil = {
    standar: kelompok === 'BALITA' ? 'WHO2006' : kelompok === 'ANAK' ? 'WHO2007' : null,
    kelompok,
    umur_hari: hari,
    umur_bulan: bulan === null ? null : bulat2(bulan),
    pb_tb_koreksi_cm: null,
    koreksi_cm: 0,
    imt: null,
    indikator: Object.fromEntries(INDIKATOR.map((k) => [k, null])),
    status: { stunting: false, wasting: false, underweight: false, gizi_buruk: false, gizi_lebih: false },
    peringatan,
  };
  if (!sex) {
    peringatan.push('Jenis kelamin pasien belum diisi — z-skor tidak dapat dihitung');
    return hasil;
  }
  if (hari === null) {
    peringatan.push('Umur tidak diketahui (tanggal lahir/tanggal ukur) — z-skor tidak dapat dihitung');
    return hasil;
  }
  if (!kelompok) {
    peringatan.push('Umur ≥ 19 tahun — di luar standar WHO 2006/2007 (z-skor tidak dihitung)');
    return hasil;
  }

  // Koreksi cara ukur (PB terlentang vs TB berdiri).
  let tinggi = pbTb;
  if (pbTb !== null && m.cara_ukur) {
    if (hari < 731 && m.cara_ukur === 'BERDIRI') {
      if (bulan < 9) peringatan.push('Bayi < 9 bulan tidak wajar diukur berdiri — ukur panjang badan terlentang (tidak dikoreksi)');
      else {
        tinggi = pbTb + 0.7;
        hasil.koreksi_cm = 0.7;
        peringatan.push('Anak < 24 bulan diukur berdiri — dikoreksi +0,7 cm (Permenkes 2/2020)');
      }
    } else if (hari >= 731 && m.cara_ukur === 'TERLENTANG') {
      tinggi = pbTb - 0.7;
      hasil.koreksi_cm = -0.7;
      peringatan.push('Anak ≥ 24 bulan diukur terlentang — dikoreksi −0,7 cm (Permenkes 2/2020)');
    }
  }
  if (tinggi !== null) hasil.pb_tb_koreksi_cm = bulat2(tinggi);
  const imt = bb !== null && tinggi !== null && tinggi > 0 ? bb / (tinggi / 100) ** 2 : null;
  hasil.imt = bulat2(imt);
  if (edema && bb !== null) peringatan.push('Edema bilateral — z-skor BB/U, BB/PB-TB, IMT/U tidak dihitung (WHO); status gizi buruk ditetapkan dari edema');

  const z = {};
  if (kelompok === 'BALITA') {
    z.bb_u = edema ? null : zUmur2006('bb_u', sex, hari, bb, true);
    z.tb_u = zUmur2006('tb_u', sex, hari, tinggi, false);
    z.bb_tb = edema ? null : zBbTinggi(sex, tinggi, bb, hari < 731);
    z.imt_u = edema ? null : zUmur2006('imt_u', sex, hari, imt, true);
    z.lk_u = zUmur2006('lk_u', sex, hari, lk, false);
    z.lila_u = zUmur2006('lila_u', sex, hari, lila, true, { hariMin: 91 });
    if (!edema && bb !== null && tinggi !== null && z.bb_tb === null) {
      peringatan.push(hari < 731 ? 'BB/PB hanya untuk PB 45–110 cm' : 'BB/TB hanya untuk TB 65–120 cm');
    }
    if (lila !== null && z.lila_u === null) peringatan.push('LiLA/U WHO hanya untuk umur 3–59 bulan');
  } else {
    z.bb_u = edema ? null : zUmur2007('bb_u_2007', sex, bulan, bb, true, 121);
    z.tb_u = zUmur2007('tb_u_2007', sex, bulan, tinggi, false, 229);
    z.imt_u = edema ? null : zUmur2007('imt_u_2007', sex, bulan, imt, true, 229);
    z.bb_tb = null;
    z.lk_u = null;
    z.lila_u = null;
    if (bb !== null && bulan >= 121 && !edema) peringatan.push('BB/U WHO 2007 hanya s.d. 10 tahun — gunakan IMT/U');
    if (lk !== null) peringatan.push('Standar LK/U WHO hanya s.d. 5 tahun (z-skor tidak dihitung)');
  }

  for (const k of INDIKATOR) {
    const nilai = z[k] ?? null;
    if (nilai === null) continue;
    const [lo, hi] = BATAS_FLAG[k];
    const flag = nilai < lo || nilai > hi;
    if (flag) peringatan.push(`Z-skor ${k.replace('_', '/').toUpperCase()} ${nilai} di luar rentang wajar WHO (${lo} s.d. +${hi}) — periksa ulang pengukuran`);
    hasil.indikator[k] = { z: nilai, flag, kategori: kategori(k, kelompok, nilai) };
  }

  const kat = (k) => hasil.indikator[k]?.kategori?.kode ?? null;
  const s = hasil.status;
  if (kelompok === 'BALITA') {
    s.stunting = ['PENDEK', 'SANGAT_PENDEK'].includes(kat('tb_u'));
    s.wasting = ['GIZI_KURANG', 'GIZI_BURUK'].includes(kat('bb_tb'));
    s.underweight = ['KURANG', 'SANGAT_KURANG'].includes(kat('bb_u'));
    s.gizi_lebih = ['GIZI_LEBIH', 'OBESITAS'].includes(kat('bb_tb'));
    s.gizi_buruk = kat('bb_tb') === 'GIZI_BURUK' || (lila !== null && bulan >= 6 && bulan < 60 && lila < BATAS_LILA_CM) || edema;
  } else {
    s.stunting = ['PENDEK', 'SANGAT_PENDEK'].includes(kat('tb_u'));
    s.wasting = ['GIZI_KURANG', 'GIZI_BURUK'].includes(kat('imt_u'));
    s.underweight = false; // tidak ada kategori BB/U > 5 tahun (Permenkes 2/2020)
    s.gizi_lebih = ['GIZI_LEBIH', 'OBESITAS'].includes(kat('imt_u'));
    s.gizi_buruk = kat('imt_u') === 'GIZI_BURUK' || edema;
  }
  if (s.gizi_buruk && edema) s.wasting = true;
  return hasil;
}

/** Garis SD yang digambar pada grafik. */
export const GARIS_SD = [-3, -2, -1, 0, 1, 2, 3];

/**
 * Titik kurva WHO untuk grafik: [{ x, sd: { '-3': v, …, '3': v } }].
 *  - Indikator berbasis umur: x = umur BULAN (0–60 per bulan dari WHO 2006; 61–228 dari WHO 2007 bila tersedia).
 *  - bb_tb: x = PB/TB cm (ukur 'PB' 45–110 atau 'TB' 65–120), per 0,5 cm.
 * @param {'bb_u'|'tb_u'|'bb_tb'|'imt_u'|'lk_u'|'lila_u'} indikator
 * @param {'L'|'P'} jk
 * @param {{ ukur?: 'PB'|'TB', sampaiBulan?: number }} [opsi]
 */
export function kurva(indikator, jk, { ukur = 'PB', sampaiBulan = 60 } = {}) {
  const sex = sexKode(jk);
  if (!sex) return [];
  const T = tabelLms();
  const titik = (x, lms) => ({ x, sd: Object.fromEntries(GARIS_SD.map((z) => [String(z), Math.round(nilaiPadaZ(lms, z) * 100) / 100])) });
  const out = [];
  if (indikator === 'bb_tb') {
    const t = T[ukur === 'TB' ? 'bb_tb' : 'bb_pb'];
    for (let cm = t.mulai; cm <= t.akhir + 1e-9; cm = Math.round((cm + 0.5) * 10) / 10) out.push(titik(cm, baris(t, sex, cm)));
    return out;
  }
  const t06 = T[indikator];
  if (!t06) return [];
  const batas2007 = { bb_u: 120, tb_u: 228, imt_u: 228 }[indikator] ?? 60;
  const akhir = Math.min(sampaiBulan, batas2007);
  for (let b = 0; b <= Math.min(akhir, 60); b++) {
    const hari = Math.round(b * HARI_PER_BULAN);
    const lms = baris(t06, sex, Math.min(hari, t06.akhir));
    if (hari >= t06.mulai && lms) out.push(titik(b, lms));
  }
  const t07 = T[`${indikator}_2007`];
  if (t07) for (let b = 61; b <= akhir; b++) out.push(titik(b, baris(t07, sex, b)));
  return out;
}
