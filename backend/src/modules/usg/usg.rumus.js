/**
 * RUMUS USG — fungsi MURNI (tanpa DB), diuji di tests/usg-rumus.test.js. Cermin frontend: features/usg/rumus.ts.
 *
 * Satuan masukan: biometri janin dalam MILIMETER (tampilan mesin USG modern & tabel INTERGROWTH-21st);
 * rumus Hadlock memakai sentimeter (dikonversi di sini). Usia kehamilan (UK) dalam HARI.
 *
 * Referensi yang diimplementasikan PERSIS dengan koefisien terbitannya:
 *  - UK dari CRL: Robinson HP, Fleming JE. Br J Obstet Gynaecol 1975;82:702–10 — UK(hari) = 8,052·√CRL(mm) + 23,73
 *    (rumus yang direkomendasikan ISUOG untuk penanggalan TM1; CRL > 84 mm → pakai HC).
 *  - UK dari BPD/HC/AC/FL & komposit: Hadlock FP dkk. Radiology 1984;152:497–501 (cm → minggu)
 *      BPD: 9,54 + 1,482·BPD + 0,1676·BPD²      HC: 8,96 + 0,540·HC + 0,0003·HC³
 *      AC : 8,14 + 0,753·AC + 0,0036·AC²        FL: 10,35 + 2,460·FL + 0,170·FL²
 *      Komposit (BPD, HC, AC, FL): 10,85 + 0,060·HC·FL + 0,6700·BPD + 0,1680·AC
 *  - Taksiran berat janin (TBJ/EFW): Hadlock FP dkk. Am J Obstet Gynecol 1985;151:333–7 (log10 gram, cm)
 *      IV  (BPD,HC,AC,FL): 1,3596 − 0,00386·AC·FL + 0,0064·HC + 0,00061·BPD·AC + 0,0424·AC + 0,174·FL
 *      III (HC,AC,FL)    : 1,326 − 0,00326·AC·FL + 0,0107·HC + 0,0438·AC + 0,158·FL
 *          (BPD,AC,FL)   : 1,335 − 0,0034·AC·FL + 0,0316·BPD + 0,0457·AC + 0,1623·FL
 *          (AC,FL)       : 1,304 + 0,05281·AC + 0,1938·FL − 0,004·AC·FL
 *  - Persentil TBJ: Hadlock FP, Harrist RB, Martinez-Poyer J. Radiology 1991;181:129–33 —
 *      ln(TBJ rerata) = 0,578 + 0,332·UK − 0,00354·UK² (UK minggu, 10–40), SD = 12,7 % rerata.
 *  - Z-skor/persentil biometri (HC, BPD luar-dalam, AC, FL): INTERGROWTH-21st Fetal Growth Standards,
 *      Papageorghiou AT dkk. Lancet 2014;384:869–79 (persamaan polinomial pecahan rerata & SD, mm, 14–40 mg;
 *      koefisien sama dengan paket R ki-tools/growthstandards standard_igfet.R).
 *  - Koreksi HPL: ACOG Committee Opinion 700 (2017, reaffirmed) — ambang selisih UK USG vs HPHT.
 *  - Cairan ketuban: SMFM Consult Series #46 (2018) — polihidramnion AFI ≥ 24 cm / SDP ≥ 8 cm;
 *      oligohidramnion SDP < 2 cm / AFI ≤ 5 cm.
 *  - Lain: kehamilan gagal (SRU 2013, Doubilet NEJM 2013: CRL ≥ 7 mm tanpa aktivitas jantung, MSD ≥ 25 mm tanpa
 *    embrio); NT ≥ 3,5 mm (ISUOG 11–14 mg 2023); serviks < 25 mm pada 16–24 mg; plasenta previa / letak rendah
 *    < 20 mm dari OUI (RCOG GTG 27a 2018); diskordansi TBJ kembar ≥ 25 % (ISUOG kembar 2016);
 *    FGR TBJ/AC < p3 (konsensus Delphi Gordijn 2016); O-RADS US v2022 (ACR).
 */

const ada = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const n = (v) => (ada(v) ? Number(v) : null);
const bulat = (v, d = 0) => (v === null || v === undefined ? null : Math.round(v * 10 ** d) / 10 ** d);

// -----------------------------------------------------------------------------
// Tanggal (UTC murni, tanpa zona)
// -----------------------------------------------------------------------------
const RE_TGL = /^(\d{4})-(\d{2})-(\d{2})/;
const keUtc = (t) => {
  const m = RE_TGL.exec(String(t ?? ''));
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
};
export function tambahHari(tgl, hari) {
  const ms = keUtc(tgl);
  return Number.isNaN(ms) || !Number.isFinite(hari) ? null : new Date(ms + hari * 86_400_000).toISOString().slice(0, 10);
}
export function selisihHari(a, b) {
  const x = keUtc(a);
  const y = keUtc(b);
  return Number.isNaN(x) || Number.isNaN(y) ? null : Math.round((y - x) / 86_400_000);
}
/** "20+3" (minggu+hari) dari jumlah hari. */
export const teksUk = (hari) => (ada(hari) ? `${Math.floor(Number(hari) / 7)}+${Number(hari) % 7}` : '-');
export const trimesterDariHari = (hari) => (!ada(hari) ? null : hari / 7 < 13 ? 1 : hari / 7 < 25 ? 2 : 3);

// -----------------------------------------------------------------------------
// Distribusi normal
// -----------------------------------------------------------------------------
/** Φ(z) — Abramowitz & Stegun 26.2.17 (galat < 7,5e-8). */
export function normalCdf(z) {
  if (!Number.isFinite(z)) return null;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z > 0 ? 1 - p : p;
}
/** z untuk persentil umum (garis kurva). */
export const Z_PERSENTIL = { 3: -1.880794, 5: -1.644854, 10: -1.281552, 50: 0, 90: 1.281552, 95: 1.644854, 97: 1.880794 };
const persentil = (z) => (z === null ? null : bulat(normalCdf(z) * 100, 1));

// -----------------------------------------------------------------------------
// Usia kehamilan dari biometri
// -----------------------------------------------------------------------------
export const BATAS_CRL_MM = [2, 84];

/** UK (hari) dari CRL (mm) — Robinson & Fleming 1975. */
export function ukDariCrl(crlMm) {
  const c = n(crlMm);
  if (c === null || c < BATAS_CRL_MM[0] || c > BATAS_CRL_MM[1]) return null;
  return Math.round(8.052 * Math.sqrt(c) + 23.73);
}

/** Rumus Hadlock 1984 (cm → minggu) + batas ukuran masuk akal. */
const HADLOCK_UK = {
  bpd: { min: 1, maks: 11, f: (x) => 9.54 + 1.482 * x + 0.1676 * x * x },
  hc: { min: 5, maks: 40, f: (x) => 8.96 + 0.54 * x + 0.0003 * x ** 3 },
  ac: { min: 4, maks: 45, f: (x) => 8.14 + 0.753 * x + 0.0036 * x * x },
  fl: { min: 0.8, maks: 8.5, f: (x) => 10.35 + 2.46 * x + 0.17 * x * x },
};
/** UK (hari) dari satu parameter biometri (mm) — Hadlock 1984. null bila di luar jangkauan 12–43 minggu. */
export function ukHadlock(param, mm) {
  const r = HADLOCK_UK[param];
  const v = n(mm);
  if (!r || v === null) return null;
  const cm = v / 10;
  if (cm < r.min || cm > r.maks) return null;
  const mg = r.f(cm);
  return mg < 12 || mg > 43 ? null : Math.round(mg * 7);
}

/** UK komposit (hari): Hadlock 1984 4-parameter bila lengkap, selain itu rerata parameter yang ada. */
export function ukKomposit({ bpd_mm, hc_mm, ac_mm, fl_mm } = {}) {
  const per = { bpd: ukHadlock('bpd', bpd_mm), hc: ukHadlock('hc', hc_mm), ac: ukHadlock('ac', ac_mm), fl: ukHadlock('fl', fl_mm) };
  const isi = Object.values(per).filter((v) => v !== null);
  if (!isi.length) return { per, hari: null, metode: null };
  if (isi.length === 4) {
    const [bpd, hc, ac, fl] = [bpd_mm, hc_mm, ac_mm, fl_mm].map((v) => Number(v) / 10);
    const mg = 10.85 + 0.06 * hc * fl + 0.67 * bpd + 0.168 * ac;
    if (mg >= 12 && mg <= 43) return { per, hari: Math.round(mg * 7), metode: 'Hadlock 1984 (BPD-HC-AC-FL)' };
  }
  return { per, hari: Math.round(isi.reduce((a, b) => a + b, 0) / isi.length), metode: `Rerata Hadlock 1984 (${Object.entries(per).filter(([, v]) => v !== null).map(([k]) => k.toUpperCase()).join('-')})` };
}

// -----------------------------------------------------------------------------
// Taksiran berat janin
// -----------------------------------------------------------------------------
/** TBJ (gram) Hadlock 1985 — model terlengkap sesuai parameter yang tersedia. */
export function taksiranBeratJanin({ bpd_mm, hc_mm, ac_mm, fl_mm } = {}) {
  const cm = (v) => (ada(v) && Number(v) > 0 ? Number(v) / 10 : null);
  const [bpd, hc, ac, fl] = [cm(bpd_mm), cm(hc_mm), cm(ac_mm), cm(fl_mm)];
  if (ac === null || fl === null || ac < 10 || ac > 45 || fl < 1.5 || fl > 8.5) return null;
  let log;
  let metode;
  if (bpd !== null && hc !== null) {
    log = 1.3596 - 0.00386 * ac * fl + 0.0064 * hc + 0.00061 * bpd * ac + 0.0424 * ac + 0.174 * fl;
    metode = 'Hadlock 1985 (BPD-HC-AC-FL)';
  } else if (hc !== null) {
    log = 1.326 - 0.00326 * ac * fl + 0.0107 * hc + 0.0438 * ac + 0.158 * fl;
    metode = 'Hadlock 1985 (HC-AC-FL)';
  } else if (bpd !== null) {
    log = 1.335 - 0.0034 * ac * fl + 0.0316 * bpd + 0.0457 * ac + 0.1623 * fl;
    metode = 'Hadlock 1985 (BPD-AC-FL)';
  } else {
    log = 1.304 + 0.05281 * ac + 0.1938 * fl - 0.004 * ac * fl;
    metode = 'Hadlock 1985 (AC-FL)';
  }
  return { gram: Math.round(10 ** log), metode };
}

/** Rerata TBJ (gram) Hadlock 1991 pada UK (minggu, 10–40). */
export function tbjRerataHadlock(ukMinggu) {
  const g = n(ukMinggu);
  if (g === null || g < 10 || g > 40) return null;
  return Math.exp(0.578 + 0.332 * g - 0.00354 * g * g);
}
export const SD_RELATIF_TBJ = 0.127;

/** Z & persentil TBJ terhadap standar Hadlock 1991. */
export function persentilTbj(gram, ukHari) {
  const m = tbjRerataHadlock(ada(ukHari) ? Number(ukHari) / 7 : null);
  if (m === null || !ada(gram)) return null;
  const z = (Number(gram) - m) / (SD_RELATIF_TBJ * m);
  return { z: bulat(z, 2), p: persentil(z), rerata: Math.round(m) };
}

/** Nilai TBJ pada persentil tertentu (kurva grafik). */
export function tbjPadaPersentil(ukMinggu, p) {
  const m = tbjRerataHadlock(ukMinggu);
  return m === null ? null : Math.round(m * (1 + Z_PERSENTIL[p] * SD_RELATIF_TBJ));
}

// -----------------------------------------------------------------------------
// INTERGROWTH-21st (Papageorghiou 2014) — mm, UK minggu 14–40
// -----------------------------------------------------------------------------
export const IG21_BATAS_MINGGU = [14, 40];
export function ig21Parameter(param, ukMinggu) {
  const g = n(ukMinggu);
  if (g === null || g < IG21_BATAS_MINGGU[0] || g > IG21_BATAS_MINGGU[1]) return null;
  const L = Math.log(g);
  switch (param) {
    case 'hc':
      return { rerata: -28.2849 + 1.69267 * g ** 2 - 0.397485 * g ** 2 * L, sd: 1.98735 + 0.0136772 * g ** 3 - 0.00726264 * g ** 3 * L + 0.000976253 * g ** 3 * L ** 2 };
    case 'bpd':
      return { rerata: 5.60878 + 0.158369 * g ** 2 - 0.00256379 * g ** 3, sd: Math.exp(0.101252 + 0.00150557 * g ** 3 - 0.000771535 * g ** 3 * L + 0.0000999638 * g ** 3 * L ** 2) };
    case 'ac':
      return { rerata: -81.3243 + 11.6772 * g - 0.000561865 * g ** 3, sd: -4.36302 + 0.121445 * g ** 2 - 0.0130256 * g ** 3 + 0.00282143 * g ** 3 * L };
    case 'fl':
      return { rerata: -39.9616 + 4.32298 * g - 0.0380156 * g ** 2, sd: Math.exp(0.605843 - 42.0014 * g ** -2 + 0.00000917972 * g ** 3) };
    default:
      return null;
  }
}
/** Z & persentil biometri (mm) pada UK (hari). */
export function persentilBiometri(param, mm, ukHari) {
  const p = ig21Parameter(param, ada(ukHari) ? Number(ukHari) / 7 : null);
  if (!p || !ada(mm)) return null;
  const z = (Number(mm) - p.rerata) / p.sd;
  return { z: bulat(z, 2), p: persentil(z) };
}
/** Nilai biometri (mm) pada persentil tertentu (kurva grafik). */
export function biometriPadaPersentil(param, ukMinggu, p) {
  const r = ig21Parameter(param, ukMinggu);
  return r ? bulat(r.rerata + Z_PERSENTIL[p] * r.sd, 1) : null;
}

// -----------------------------------------------------------------------------
// Koreksi HPL (ACOG CO 700)
// -----------------------------------------------------------------------------
/** Ambang selisih (hari) UK USG vs HPHT yang membenarkan koreksi HPL, menurut UK USG. */
export function ambangKoreksiHari(ukUsgHari) {
  const h = n(ukUsgHari);
  if (h === null) return null;
  if (h <= 8 * 7 + 6) return 5;
  if (h <= 15 * 7 + 6) return 7;
  if (h <= 21 * 7 + 6) return 10;
  if (h <= 27 * 7 + 6) return 14;
  return 21;
}

// -----------------------------------------------------------------------------
// Volume ellipsoid (uterus, ovarium, prostat)
// -----------------------------------------------------------------------------
/** Volume (mL) = 0,523 × P × L × T (mm → cm³). */
export function volumeEllipsoid(p, l, t) {
  if (![p, l, t].every((v) => ada(v) && Number(v) > 0)) return null;
  return bulat((0.523 * Number(p) * Number(l) * Number(t)) / 1000, 1);
}

// -----------------------------------------------------------------------------
// Hitungan & temuan per jenis
// -----------------------------------------------------------------------------
const flag = (kode, tingkat, pesan, janin = null) => ({ kode, tingkat, pesan, ...(janin ? { janin } : {}) });

/**
 * Hitung pemeriksaan OBSTETRI.
 * @param {object} d  detail (lihat skema modul)
 * @param {{ tanggal: string, hpht?: string|null, hplAcuan?: string|null, hplDasar?: 'HPHT'|'USG'|null }} ctx
 *   hplAcuan = HPL episode kehamilan saat ini (bisa sudah koreksi USG) → dasar UK acuan untuk persentil.
 */
export function hitungObstetri(d = {}, ctx = {}) {
  const tanggal = ctx.tanggal;
  const ukHpht = ctx.hpht ? selisihHari(ctx.hpht, tanggal) : null;
  const ukDariHpl = ctx.hplAcuan ? 280 - (selisihHari(tanggal, ctx.hplAcuan) ?? NaN) : null;
  let ukAcuan = Number.isFinite(ukDariHpl) && ukDariHpl >= 0 ? ukDariHpl : null;
  let sumberAcuan = ukAcuan !== null ? (ctx.hplDasar === 'USG' ? 'HPL koreksi USG' : 'HPHT (episode kehamilan)') : null;
  if (ukAcuan === null && ukHpht !== null && ukHpht >= 0) {
    ukAcuan = ukHpht;
    sumberAcuan = 'HPHT';
  }
  const flags = [];
  const janin = (d.janin ?? []).map((j, i) => {
    const label = j.label ?? String.fromCharCode(65 + i);
    const crl = ukDariCrl(j.crl_mm);
    const komp = ukKomposit(j);
    // CRL dipakai sampai 84 mm (≤ ~14 minggu); sesudahnya biometri (ISUOG 2019).
    const ukUsg = crl ?? komp.hari;
    const metodeUk = crl !== null ? 'CRL (Robinson 1975)' : komp.metode;
    const tbj = taksiranBeratJanin(j);
    const ukRef = ukAcuan ?? null;
    const centil = {
      bpd: persentilBiometri('bpd', j.bpd_mm, ukRef),
      hc: persentilBiometri('hc', j.hc_mm, ukRef),
      ac: persentilBiometri('ac', j.ac_mm, ukRef),
      fl: persentilBiometri('fl', j.fl_mm, ukRef),
      tbj: tbj ? persentilTbj(tbj.gram, ukRef) : null,
    };
    const f = [];
    const ukMg = (ukRef ?? ukUsg ?? 0) / 7;
    if (j.aktivitas_jantung === 'TIDAK_ADA') {
      f.push(ada(j.crl_mm) && Number(j.crl_mm) >= 7
        ? flag('JANTUNG_TIDAK_ADA', 'danger', `Janin ${label}: CRL ${j.crl_mm} mm tanpa aktivitas jantung — memenuhi kriteria kehamilan gagal (SRU 2013)`, label)
        : flag('JANTUNG_TIDAK_ADA', 'danger', `Janin ${label}: aktivitas jantung tidak tampak — konfirmasi ulang (USG ulang 7–14 hari bila CRL < 7 mm)`, label));
    } else if (ada(j.djj) && ukMg >= 14 && (Number(j.djj) < 110 || Number(j.djj) > 160)) {
      f.push(flag(Number(j.djj) < 110 ? 'BRADIKARDIA' : 'TAKIKARDIA', 'warning', `Janin ${label}: DJJ ${j.djj}/menit di luar 110–160 (${Number(j.djj) < 110 ? 'bradikardia' : 'takikardia'})`, label));
    }
    if (ada(j.msd_mm) && Number(j.msd_mm) >= 25 && !ada(j.crl_mm)) f.push(flag('MSD_TANPA_EMBRIO', 'danger', `MSD ${j.msd_mm} mm tanpa embrio — memenuhi kriteria kehamilan gagal (SRU 2013)`, label));
    if (ada(j.nt_mm) && Number(j.nt_mm) >= 3.5) f.push(flag('NT_TEBAL', 'warning', `Janin ${label}: NT ${j.nt_mm} mm (≥ 3,5 mm) — konseling & pemeriksaan lanjut (ISUOG 2023)`, label));
    if (centil.tbj) {
      if (centil.tbj.p < 3) f.push(flag('TBJ_P3', 'danger', `Janin ${label}: TBJ ${tbj.gram} g < persentil 3 — curiga pertumbuhan janin terhambat (FGR)`, label));
      else if (centil.tbj.p < 10) f.push(flag('KMK', 'warning', `Janin ${label}: TBJ ${tbj.gram} g < persentil 10 (kecil masa kehamilan/SGA)`, label));
      else if (centil.tbj.p > 90) f.push(flag('BMK', 'warning', `Janin ${label}: TBJ ${tbj.gram} g > persentil 90 (besar masa kehamilan/LGA)`, label));
    }
    if (centil.ac && centil.ac.p < 3 && !(centil.tbj && centil.tbj.p < 3)) f.push(flag('AC_P3', 'danger', `Janin ${label}: lingkar perut < persentil 3 — curiga FGR`, label));
    if (centil.hc && (centil.hc.z < -3 || centil.hc.z > 3)) f.push(flag(centil.hc.z < -3 ? 'HC_KECIL' : 'HC_BESAR', 'warning', `Janin ${label}: lingkar kepala z ${centil.hc.z} (${centil.hc.z < -3 ? 'curiga mikrosefali' : 'curiga makrosefali/hidrosefalus'})`, label));
    if (j.ua_edf === 'ABSEN' || j.ua_edf === 'TERBALIK') f.push(flag('UA_EDF', 'danger', `Janin ${label}: aliran akhir diastolik arteri umbilikalis ${j.ua_edf === 'ABSEN' ? 'absen' : 'terbalik'} — rujuk/tatalaksana segera`, label));
    if (ada(j.sdp_cm) && (d.janin?.length ?? 0) > 1) {
      if (Number(j.sdp_cm) < 2) f.push(flag('OLIGO', 'warning', `Janin ${label}: SDP ${j.sdp_cm} cm < 2 cm (oligohidramnion)`, label));
      else if (Number(j.sdp_cm) >= 8) f.push(flag('POLI', 'warning', `Janin ${label}: SDP ${j.sdp_cm} cm ≥ 8 cm (polihidramnion)`, label));
    }
    const kelainan = Object.entries(j.anatomi ?? {}).filter(([, v]) => v === 'KELAINAN').map(([k]) => k);
    if (kelainan.length) f.push(flag('ANOMALI', 'danger', `Janin ${label}: kelainan anatomi — ${kelainan.map((k) => LABEL_ANATOMI[k] ?? k).join(', ')}`, label));
    flags.push(...f);
    return {
      label,
      uk_crl_hari: crl,
      uk_biometri: komp.per,
      uk_komposit_hari: komp.hari,
      metode_komposit: komp.metode,
      uk_usg_hari: ukUsg,
      metode_uk: metodeUk,
      tbj,
      centil,
    };
  });

  // UK USG kehamilan: janin terbesar (ISUOG kembar: penanggalan dari CRL terbesar).
  const ukUsg = janin.reduce((m, j) => (j.uk_usg_hari !== null && (m === null || j.uk_usg_hari > m) ? j.uk_usg_hari : m), null);
  const sumberUk = janin.find((j) => j.uk_usg_hari === ukUsg)?.metode_uk ?? null;
  const hplUsg = ukUsg !== null ? tambahHari(tanggal, 280 - ukUsg) : null;

  // Cairan ketuban (janin tunggal: AFI / SDP pada level pemeriksaan).
  const c = d.cairan ?? {};
  const q = [c.afi_q1, c.afi_q2, c.afi_q3, c.afi_q4];
  const afi = q.every(ada) ? bulat(q.reduce((a, b) => a + Number(b), 0), 1) : null;
  const tunggal = (d.janin?.length ?? 1) <= 1;
  if (tunggal) {
    if ((afi !== null && afi <= 5) || (ada(c.sdp_cm) && Number(c.sdp_cm) < 2)) flags.push(flag('OLIGO', 'warning', `Oligohidramnion (${afi !== null ? `AFI ${afi} cm` : `SDP ${c.sdp_cm} cm`}) — evaluasi kesejahteraan janin`));
    else if ((afi !== null && afi >= 24) || (ada(c.sdp_cm) && Number(c.sdp_cm) >= 8)) flags.push(flag('POLI', 'warning', `Polihidramnion (${afi !== null && afi >= 24 ? `AFI ${afi} cm` : `SDP ${c.sdp_cm} cm`}) — skrining diabetes & anomali`));
  }

  const ukMgKini = (ukAcuan ?? ukUsg ?? 0) / 7;
  const pl = d.plasenta ?? {};
  if (pl.menutupi_ostium) flags.push(flag('PREVIA', ukMgKini >= 20 ? 'danger' : 'warning', `Plasenta menutupi ostium uteri internum (plasenta previa)${ukMgKini < 20 ? ' — konfirmasi ulang UK 32 minggu' : ''}`));
  else if (ada(pl.jarak_ostium_mm) && Number(pl.jarak_ostium_mm) < 20 && ukMgKini >= 16) flags.push(flag('LETAK_RENDAH', 'warning', `Plasenta letak rendah (${pl.jarak_ostium_mm} mm dari OUI < 20 mm) — USG ulang UK 32 minggu`));
  if (ada(d.serviks?.panjang_mm) && Number(d.serviks.panjang_mm) < 25 && ukMgKini >= 16 && ukMgKini < 24 + 6 / 7) flags.push(flag('SERVIKS_PENDEK', 'warning', `Serviks pendek ${d.serviks.panjang_mm} mm (< 25 mm) — risiko persalinan prematur`));
  if (d.lokasi === 'EKTOPIK') flags.push(flag('EKTOPIK', 'danger', 'Kehamilan ektopik — tatalaksana kegawatan segera'));

  // Diskordansi kembar.
  let diskordansi = null;
  const berat = janin.map((j) => j.tbj?.gram).filter(ada);
  if (berat.length >= 2) {
    const besar = Math.max(...berat);
    diskordansi = bulat(((besar - Math.min(...berat)) / besar) * 100, 1);
    if (diskordansi >= 25) flags.push(flag('DISKORDANSI', 'danger', `Diskordansi TBJ ${diskordansi}% (≥ 25%) — rujuk pemantauan kehamilan kembar`));
    else if (diskordansi >= 20) flags.push(flag('DISKORDANSI', 'warning', `Diskordansi TBJ ${diskordansi}% (20–25%) — pantau ketat`));
  }
  if ((d.janin?.length ?? 0) > 1 && d.korionisitas && d.korionisitas !== 'DCDA') flags.push(flag('MONOKORION', 'warning', 'Kembar monokorionik — USG tiap 2 minggu sejak 16 minggu (skrining TTTS/sIUGR, ISUOG 2016)'));

  // Koreksi HPL (ACOG CO 700): hanya bila dasar HPL masih HPHT.
  const ambang = ambangKoreksiHari(ukUsg);
  const selisih = ukUsg !== null && ukHpht !== null ? ukUsg - ukHpht : null;
  let koreksi = null;
  if (ukUsg !== null) {
    if (ctx.hplDasar === 'USG') koreksi = { saran: false, alasan: 'HPL sudah ditetapkan dari USG sebelumnya — penanggalan tidak diubah lagi (ISUOG); gunakan persentil untuk menilai pertumbuhan' };
    else if (ukHpht === null) koreksi = { saran: true, alasan: 'HPHT tidak diketahui — HPL ditetapkan dari USG', hpl: hplUsg };
    else if (Math.abs(selisih) > ambang) koreksi = { saran: true, alasan: `Selisih UK USG vs HPHT ${selisih > 0 ? '+' : ''}${selisih} hari melebihi ambang ${ambang} hari (ACOG CO 700)`, hpl: hplUsg };
    else koreksi = { saran: false, alasan: `Selisih ${selisih > 0 ? '+' : ''}${selisih} hari dalam ambang ${ambang} hari — HPL berdasarkan HPHT dipertahankan` };
    if (koreksi.saran && ukUsg >= 22 * 7) koreksi.catatan = 'Penanggalan dari USG ≥ 22 minggu kurang akurat (ACOG CO 700) — pertimbangkan pemantauan pertumbuhan';
  }

  return {
    uk_hpht_hari: ukHpht !== null && ukHpht >= 0 ? ukHpht : null,
    uk_acuan_hari: ukAcuan,
    sumber_acuan: sumberAcuan,
    uk_usg_hari: ukUsg,
    sumber_uk_usg: sumberUk,
    hpl_usg: hplUsg,
    selisih_hari: selisih,
    ambang_hari: ambang,
    koreksi,
    trimester: trimesterDariHari(ukAcuan ?? ukUsg),
    afi_cm: afi,
    diskordansi_persen: diskordansi,
    janin,
    flags,
  };
}

export const LABEL_ANATOMI = {
  KEPALA: 'Kepala & otak', WAJAH: 'Wajah/bibir', LEHER: 'Leher', TULANG_BELAKANG: 'Tulang belakang', TORAKS: 'Toraks & paru',
  JANTUNG: 'Jantung (4 ruang & aliran keluar)', DINDING_PERUT: 'Dinding perut & insersi tali pusat', LAMBUNG: 'Lambung & usus',
  GINJAL: 'Ginjal', KANDUNG_KEMIH: 'Kandung kemih', EKSTREMITAS: 'Ekstremitas', TALI_PUSAT: 'Tali pusat (3 pembuluh)',
};

/** Hitung GINEKOLOGI: volume uterus/ovarium + temuan. */
export function hitungGinekologi(d = {}) {
  const u = d.uterus ?? {};
  const vu = volumeEllipsoid(u.panjang_mm, u.lebar_mm, u.ap_mm);
  const flags = [];
  const ov = {};
  for (const sisi of ['kanan', 'kiri']) {
    const o = d[`ovarium_${sisi}`] ?? {};
    const vol = volumeEllipsoid(o.panjang_mm, o.lebar_mm, o.ap_mm);
    ov[sisi] = vol;
    if ((vol !== null && vol >= 10 && (o.lesi ?? 'TIDAK_ADA') === 'TIDAK_ADA') || (ada(o.folikel) && Number(o.folikel) >= 20)) {
      flags.push(flag(`PCOM_${sisi.toUpperCase()}`, 'warning', `Ovarium ${sisi}: ${[vol !== null && vol >= 10 ? `volume ${vol} mL (≥ 10 mL)` : null, ada(o.folikel) && Number(o.folikel) >= 20 ? `${o.folikel} folikel (≥ 20)` : null].filter(Boolean).join(', ')} — gambaran ovarium polikistik (PCOM)`));
    }
    const orads = n(o.orads);
    if (orads === 0) flags.push(flag(`ORADS_${sisi.toUpperCase()}`, 'warning', `Ovarium ${sisi}: O-RADS 0 — evaluasi tidak lengkap, ulangi pemeriksaan`));
    else if (orads === 3) flags.push(flag(`ORADS_${sisi.toUpperCase()}`, 'warning', `Ovarium ${sisi}: O-RADS 3 (risiko rendah 1–<10%) — USG ahli/MRI atau konsultasi ginekologi`));
    else if (orads === 4) flags.push(flag(`ORADS_${sisi.toUpperCase()}`, 'danger', `Ovarium ${sisi}: O-RADS 4 (risiko menengah 10–<50%) — rujuk ginekolog / ginekolog-onkolog`));
    else if (orads === 5) flags.push(flag(`ORADS_${sisi.toUpperCase()}`, 'danger', `Ovarium ${sisi}: O-RADS 5 (risiko tinggi ≥ 50%) — rujuk ginekolog-onkolog`));
  }
  if (d.menopause && ada(u.endometrium_mm) && Number(u.endometrium_mm) > 4) {
    flags.push(flag('ENDOMETRIUM_TEBAL', d.perdarahan_pascamenopause ? 'danger' : 'warning', `Endometrium ${u.endometrium_mm} mm (> 4 mm) pascamenopause${d.perdarahan_pascamenopause ? ' dengan perdarahan — biopsi/evaluasi endometrium (ACOG CO 734)' : ' — evaluasi sesuai klinis'}`));
  }
  if (u.iud === 'MALPOSISI') flags.push(flag('IUD_MALPOSISI', 'warning', 'AKDR/IUD malposisi — evaluasi ulang / reposisi'));
  if (d.cairan_bebas === 'SEDANG' || d.cairan_bebas === 'BANYAK') flags.push(flag('CAIRAN_BEBAS', 'warning', `Cairan bebas ${d.cairan_bebas.toLowerCase()} di kavum Douglas/pelvis`));
  return { volume_uterus_ml: vu, volume_ovarium_ml: ov, flags };
}

export const ORGAN_ABDOMEN = {
  HEPAR: 'Hepar', KANDUNG_EMPEDU: 'Kandung empedu', SALURAN_EMPEDU: 'Saluran empedu (CBD)', PANKREAS: 'Pankreas', LIEN: 'Lien',
  GINJAL_KANAN: 'Ginjal kanan', GINJAL_KIRI: 'Ginjal kiri', VESIKA_URINARIA: 'Vesika urinaria', PROSTAT: 'Prostat', UTERUS_ADNEKSA: 'Uterus & adneksa',
  AORTA: 'Aorta abdominalis', CAIRAN_BEBAS: 'Cairan bebas (asites)',
};

/** Hitung ABDOMEN: volume prostat + temuan di luar batas lazim. */
export function hitungAbdomen(d = {}) {
  const o = d.organ ?? {};
  const flags = [];
  const f = (kode, pesan, tingkat = 'warning') => flags.push(flag(kode, tingkat, pesan));
  const v = (k, field) => n(o[k]?.[field]);
  if (v('HEPAR', 'ukuran_mm') !== null && v('HEPAR', 'ukuran_mm') > 160) f('HEPATOMEGALI', `Hepar ${v('HEPAR', 'ukuran_mm')} mm (> 160 mm, garis midklavikula) — hepatomegali`);
  if (v('KANDUNG_EMPEDU', 'dinding_mm') !== null && v('KANDUNG_EMPEDU', 'dinding_mm') > 3) f('DINDING_GB', `Dinding kandung empedu ${v('KANDUNG_EMPEDU', 'dinding_mm')} mm (> 3 mm) — menebal`);
  if (o.KANDUNG_EMPEDU?.batu) f('KOLELITIASIS', 'Batu kandung empedu (kolelitiasis)');
  if (v('SALURAN_EMPEDU', 'ukuran_mm') !== null && v('SALURAN_EMPEDU', 'ukuran_mm') > 6) f('CBD_LEBAR', `CBD ${v('SALURAN_EMPEDU', 'ukuran_mm')} mm (> 6 mm) — pelebaran saluran empedu`);
  if (v('LIEN', 'ukuran_mm') !== null && v('LIEN', 'ukuran_mm') > 130) f('SPLENOMEGALI', `Lien ${v('LIEN', 'ukuran_mm')} mm (> 130 mm) — splenomegali`);
  for (const k of ['GINJAL_KANAN', 'GINJAL_KIRI']) {
    const nama = ORGAN_ABDOMEN[k].toLowerCase();
    const p = v(k, 'ukuran_mm');
    if (p !== null && p < 90) f(`${k}_KECIL`, `${ORGAN_ABDOMEN[k]} ${p} mm (< 90 mm) — ukuran kecil, curiga penyakit ginjal kronik`);
    if (o[k]?.hidronefrosis && o[k].hidronefrosis !== 'TIDAK') f(`${k}_HN`, `Hidronefrosis ${String(o[k].hidronefrosis).toLowerCase()} ${nama}`, o[k].hidronefrosis === 'BERAT' ? 'danger' : 'warning');
    if (o[k]?.batu) f(`${k}_BATU`, `Batu ${nama} (nefrolitiasis)`);
  }
  if (v('VESIKA_URINARIA', 'residu_ml') !== null && v('VESIKA_URINARIA', 'residu_ml') > 100) f('RESIDU_URIN', `Residu urin ${v('VESIKA_URINARIA', 'residu_ml')} mL (> 100 mL)`);
  if (o.VESIKA_URINARIA?.batu) f('BATU_VU', 'Batu vesika urinaria');
  const volProstat = volumeEllipsoid(o.PROSTAT?.panjang_mm, o.PROSTAT?.lebar_mm, o.PROSTAT?.ap_mm);
  if (volProstat !== null && volProstat > 30) f('PROSTAT_BESAR', `Volume prostat ${volProstat} mL (> 30 mL) — pembesaran prostat`);
  if (v('AORTA', 'ukuran_mm') !== null && v('AORTA', 'ukuran_mm') >= 30) f('AAA', `Diameter aorta ${v('AORTA', 'ukuran_mm')} mm (≥ 30 mm) — aneurisma aorta abdominalis`, 'danger');
  if (o.CAIRAN_BEBAS?.status === 'ABNORMAL') f('ASITES', 'Cairan bebas intraabdomen (asites)');
  const abnormal = Object.entries(o).filter(([, x]) => x?.status === 'ABNORMAL').map(([k]) => ORGAN_ABDOMEN[k] ?? k);
  return { volume_prostat_ml: volProstat, organ_abnormal: abnormal, flags };
}

/** Pintu tunggal hitungan per jenis. */
export function hitungUsg(jenis, detail, ctx = {}) {
  if (jenis === 'OBSTETRI') return hitungObstetri(detail, ctx);
  if (jenis === 'GINEKOLOGI') return hitungGinekologi(detail);
  if (jenis === 'ABDOMEN') return hitungAbdomen(detail);
  return { flags: [] };
}
