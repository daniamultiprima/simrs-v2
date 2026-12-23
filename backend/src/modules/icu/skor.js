/**
 * SKOR KEPARAHAN PASIEN INTENSIF — fungsi MURNI (diuji di tests/klinis-kritis.test.js).
 *
 * SOFA  — Vincent JL, Moreno R, Takala J, dkk. "The SOFA (Sepsis-related Organ Failure Assessment)
 *         score to describe organ dysfunction/failure." Intensive Care Med 1996;22:707–710. (Tabel 1)
 * APACHE II — Knaus WA, Draper EA, Wagner DP, Zimmerman JE. "APACHE II: a severity of disease
 *         classification system." Crit Care Med 1985;13:818–829. (Gambar 1 = APS, poin umur &
 *         penyakit kronis; Tabel 2 = bobot kategori diagnosis untuk persamaan risiko kematian)
 * qSOFA — Singer M, Deutschman CS, Seymour CW, dkk. "The Third International Consensus Definitions
 *         for Sepsis and Septic Shock (Sepsis-3)." JAMA 2016;315:801–810.
 *
 * Konvensi:
 *  - Semua nilai memakai satuan konvensional tabel asli: bilirubin & kreatinin mg/dL, trombosit &
 *    leukosit 10³/µL, PaO2/PaCO2 mmHg, FiO2 fraksi (0,21–1; nilai > 1 dianggap persen), suhu °C
 *    (APACHE II: suhu REKTAL/inti), MAP mmHg, dosis vasoaktif µg/kg/menit.
 *  - Nilai TERBURUK dalam 24 jam yang dimasukkan (prefill server memilih nilai terburuk).
 *  - Komponen tanpa data: SOFA → tidak dihitung (skor parsial, `lengkap=false`); APACHE II → 0 poin
 *    (konvensi Knaus: variabel tidak diukur dianggap normal) dan dicatat di `hilang`.
 *  - Skor adalah alat bantu; keputusan klinis tetap pada DPJP/intensivis.
 */

const ada = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const num = (v) => (ada(v) ? Number(v) : null);

/** FiO2 sebagai fraksi: 40 → 0,40; 0,4 → 0,4. */
export function fraksiFiO2(v) {
  const n = num(v);
  if (n === null) return null;
  const f = n > 1 ? n / 100 : n;
  return f >= 0.21 && f <= 1 ? f : null;
}

/** MAP dari TD (sistolik + 2×diastolik)/3, dibulatkan. */
export function hitungMap(sistolik, diastolik) {
  if (!ada(sistolik) || !ada(diastolik)) return null;
  return Math.round((Number(sistolik) + 2 * Number(diastolik)) / 3);
}

// =============================================================================
// SOFA
// =============================================================================

/**
 * @param {object} v
 *   pao2, fio2, dukungan_napas (bool: ventilasi mekanik / NIV), trombosit, bilirubin, map,
 *   dopamin, dobutamin, epinefrin, norepinefrin (µg/kg/menit; dobutamin cukup > 0),
 *   gcs (3–15), kreatinin, urin_ml_24j
 */
export function hitungSofa(v = {}) {
  const r = {};
  // Respirasi — PaO2/FiO2 (mmHg). Skor 3–4 hanya bila dengan dukungan napas.
  const fio2 = fraksiFiO2(v.fio2);
  if (ada(v.pao2) && fio2) {
    const rasio = Number(v.pao2) / fio2;
    const dukung = v.dukungan_napas === true || v.dukungan_napas === 1 || v.dukungan_napas === 'true';
    let s = 0;
    if (rasio < 400) s = 1;
    if (rasio < 300) s = 2;
    if (rasio < 200 && dukung) s = 3;
    if (rasio < 100 && dukung) s = 4;
    r.respirasi = { skor: s, nilai: Math.round(rasio) };
  }
  // Koagulasi — trombosit 10³/µL.
  if (ada(v.trombosit)) {
    const t = Number(v.trombosit);
    r.koagulasi = { skor: t < 20 ? 4 : t < 50 ? 3 : t < 100 ? 2 : t < 150 ? 1 : 0, nilai: t };
  }
  // Hati — bilirubin mg/dL.
  if (ada(v.bilirubin)) {
    const b = Number(v.bilirubin);
    r.hati = { skor: b >= 12 ? 4 : b >= 6 ? 3 : b >= 2 ? 2 : b >= 1.2 ? 1 : 0, nilai: b };
  }
  // Kardiovaskular — hipotensi / vasoaktif (µg/kg/menit, diberikan ≥ 1 jam).
  const dopa = num(v.dopamin) ?? 0;
  const dobu = num(v.dobutamin) ?? 0;
  const epi = num(v.epinefrin) ?? 0;
  const nore = num(v.norepinefrin) ?? 0;
  const adaVaso = dopa > 0 || dobu > 0 || epi > 0 || nore > 0;
  if (adaVaso || ada(v.map)) {
    let s = 0;
    if (ada(v.map) && Number(v.map) < 70) s = 1;
    if ((dopa > 0 && dopa <= 5) || dobu > 0) s = 2;
    if (dopa > 5 || (epi > 0 && epi <= 0.1) || (nore > 0 && nore <= 0.1)) s = 3;
    if (dopa > 15 || epi > 0.1 || nore > 0.1) s = 4;
    r.kardiovaskular = { skor: s, nilai: adaVaso ? `vasoaktif` : Number(v.map) };
  }
  // SSP — GCS.
  if (ada(v.gcs)) {
    const g = Number(v.gcs);
    r.ssp = { skor: g >= 15 ? 0 : g >= 13 ? 1 : g >= 10 ? 2 : g >= 6 ? 3 : 4, nilai: g };
  }
  // Ginjal — kreatinin mg/dL ATAU produksi urin mL/hari (ambil yang terburuk).
  if (ada(v.kreatinin) || ada(v.urin_ml_24j)) {
    let s = 0;
    if (ada(v.kreatinin)) {
      const c = Number(v.kreatinin);
      s = c >= 5 ? 4 : c >= 3.5 ? 3 : c >= 2 ? 2 : c >= 1.2 ? 1 : 0;
    }
    if (ada(v.urin_ml_24j)) {
      const u = Number(v.urin_ml_24j);
      s = Math.max(s, u < 200 ? 4 : u < 500 ? 3 : 0);
    }
    r.ginjal = { skor: s, nilai: ada(v.kreatinin) ? Number(v.kreatinin) : Number(v.urin_ml_24j) };
  }
  const SISTEM = ['respirasi', 'koagulasi', 'hati', 'kardiovaskular', 'ssp', 'ginjal'];
  const hilang = SISTEM.filter((k) => !r[k]);
  const skor = SISTEM.reduce((a, k) => a + (r[k]?.skor ?? 0), 0);
  return { skor, rincian: r, hilang, lengkap: hilang.length === 0 };
}

// =============================================================================
// APACHE II
// =============================================================================

/** Poin berdasarkan ambang menurun: [[batas, poin], ...] → poin pertama dengan nilai ≥ batas. */
function ambangTinggi(x, tabel, bawaan) {
  for (const [b, p] of tabel) if (x >= b) return p;
  return bawaan;
}
/** Poin berdasarkan ambang menaik (nilai ≤ batas). */
function ambangRendah(x, tabel) {
  for (const [b, p] of tabel) if (x <= b) return p;
  return 0;
}

const APS = {
  // Suhu rektal °C: ≥41 +4 · 39–40,9 +3 · 38,5–38,9 +1 · 36–38,4 0 · 34–35,9 +1 · 32–33,9 +2 · 30–31,9 +3 · ≤29,9 +4
  suhu: (t) => (t >= 36 ? ambangTinggi(t, [[41, 4], [39, 3], [38.5, 1]], 0) : ambangRendah(t, [[29.9, 4], [31.9, 3], [33.9, 2], [35.9, 1]])),
  // MAP: ≥160 +4 · 130–159 +3 · 110–129 +2 · 70–109 0 · 50–69 +2 · ≤49 +4
  map: (m) => (m >= 70 ? ambangTinggi(m, [[160, 4], [130, 3], [110, 2]], 0) : ambangRendah(m, [[49, 4], [69, 2]])),
  // Nadi: ≥180 +4 · 140–179 +3 · 110–139 +2 · 70–109 0 · 55–69 +2 · 40–54 +3 · ≤39 +4
  nadi: (n) => (n >= 70 ? ambangTinggi(n, [[180, 4], [140, 3], [110, 2]], 0) : ambangRendah(n, [[39, 4], [54, 3], [69, 2]])),
  // RR: ≥50 +4 · 35–49 +3 · 25–34 +1 · 12–24 0 · 10–11 +1 · 6–9 +2 · ≤5 +4
  respirasi: (r) => (r >= 12 ? ambangTinggi(r, [[50, 4], [35, 3], [25, 1]], 0) : ambangRendah(r, [[5, 4], [9, 2], [11, 1]])),
  // pH arteri: ≥7,7 +4 · 7,6–7,69 +3 · 7,5–7,59 +1 · 7,33–7,49 0 · 7,25–7,32 +2 · 7,15–7,24 +3 · <7,15 +4
  ph: (p) => (p >= 7.33 ? ambangTinggi(p, [[7.7, 4], [7.6, 3], [7.5, 1]], 0) : p < 7.15 ? 4 : p < 7.25 ? 3 : 2),
  // HCO3 serum (bila tanpa AGD): ≥52 +4 · 41–51,9 +3 · 32–40,9 +1 · 22–31,9 0 · 18–21,9 +2 · 15–17,9 +3 · <15 +4
  hco3: (h) => (h >= 22 ? ambangTinggi(h, [[52, 4], [41, 3], [32, 1]], 0) : h < 15 ? 4 : h < 18 ? 3 : 2),
  // Natrium: ≥180 +4 · 160–179 +3 · 155–159 +2 · 150–154 +1 · 130–149 0 · 120–129 +2 · 111–119 +3 · ≤110 +4
  natrium: (na) => (na >= 130 ? ambangTinggi(na, [[180, 4], [160, 3], [155, 2], [150, 1]], 0) : ambangRendah(na, [[110, 4], [119, 3], [129, 2]])),
  // Kalium: ≥7 +4 · 6–6,9 +3 · 5,5–5,9 +1 · 3,5–5,4 0 · 3–3,4 +1 · 2,5–2,9 +2 · <2,5 +4
  kalium: (k) => (k >= 3.5 ? ambangTinggi(k, [[7, 4], [6, 3], [5.5, 1]], 0) : k < 2.5 ? 4 : k < 3 ? 2 : 1),
  // Kreatinin mg/dL: ≥3,5 +4 · 2–3,4 +3 · 1,5–1,9 +2 · 0,6–1,4 0 · <0,6 +2 (×2 bila gagal ginjal akut)
  kreatinin: (c) => (c >= 0.6 ? ambangTinggi(c, [[3.5, 4], [2, 3], [1.5, 2]], 0) : 2),
  // Hematokrit %: ≥60 +4 · 50–59,9 +2 · 46–49,9 +1 · 30–45,9 0 · 20–29,9 +2 · <20 +4
  hematokrit: (h) => (h >= 30 ? ambangTinggi(h, [[60, 4], [50, 2], [46, 1]], 0) : h < 20 ? 4 : 2),
  // Leukosit 10³/µL: ≥40 +4 · 20–39,9 +2 · 15–19,9 +1 · 3–14,9 0 · 1–2,9 +2 · <1 +4
  leukosit: (w) => (w >= 3 ? ambangTinggi(w, [[40, 4], [20, 2], [15, 1]], 0) : w < 1 ? 4 : 2),
};

/** A-aDO2 (mmHg) di permukaan laut: FiO2×(760−47) − PaCO2/0,8 − PaO2. */
export function hitungAaDo2(fio2, pao2, paco2) {
  const f = fraksiFiO2(fio2);
  if (!f || !ada(pao2) || !ada(paco2)) return null;
  return Math.round(f * 713 - Number(paco2) / 0.8 - Number(pao2));
}

/** Poin oksigenasi: FiO2 ≥ 0,5 → A-aDO2; FiO2 < 0,5 → PaO2. */
function poinOksigenasi(v) {
  const f = fraksiFiO2(v.fio2) ?? (ada(v.pao2) ? 0.21 : null);
  if (f === null) return null;
  if (f >= 0.5) {
    const a = ada(v.aado2) ? Number(v.aado2) : hitungAaDo2(f, v.pao2, v.paco2);
    if (a === null) return null;
    return { skor: a >= 500 ? 4 : a >= 350 ? 3 : a >= 200 ? 2 : 0, nilai: `A-aDO2 ${a}` };
  }
  if (!ada(v.pao2)) return null;
  const p = Number(v.pao2);
  return { skor: p > 70 ? 0 : p >= 61 ? 1 : p >= 55 ? 3 : 4, nilai: `PaO2 ${p}` };
}

export function poinUmur(umur) {
  const u = Number(umur);
  return u <= 44 ? 0 : u <= 54 ? 2 : u <= 64 ? 3 : u <= 74 ? 5 : 6;
}

/**
 * Bobot kategori diagnosis (Knaus 1985, Tabel 2) untuk persamaan risiko kematian di RS:
 *   ln(R/(1−R)) = −3,517 + (APACHE II × 0,146) + 0,603 [bila pasca-bedah darurat] + bobot kategori
 * Kategori dipilih dari diagnosis yang menyebabkan masuk ICU.
 */
export const KATEGORI_DIAGNOSIS = {
  // ---- Non-operatif ----
  NO_GAGAL_NAPAS_ASMA: { label: 'Non-operatif · Gagal napas: asma/alergi', bobot: -2.108 },
  NO_GAGAL_NAPAS_PPOK: { label: 'Non-operatif · Gagal napas: PPOK', bobot: -0.367 },
  NO_EDEMA_PARU_NONKARDIO: { label: 'Non-operatif · Edema paru non-kardiogenik', bobot: -0.251 },
  NO_PASCA_HENTI_NAPAS: { label: 'Non-operatif · Pasca henti napas', bobot: -0.168 },
  NO_ASPIRASI_KERACUNAN: { label: 'Non-operatif · Aspirasi / keracunan / toksik', bobot: -0.142 },
  NO_EMBOLI_PARU: { label: 'Non-operatif · Emboli paru', bobot: -0.128 },
  NO_INFEKSI_PARU: { label: 'Non-operatif · Infeksi (pernapasan)', bobot: 0 },
  NO_NEOPLASMA_PARU: { label: 'Non-operatif · Neoplasma (pernapasan)', bobot: 0.891 },
  NO_HIPERTENSI: { label: 'Non-operatif · Kardiovaskular: hipertensi', bobot: -1.798 },
  NO_ARITMIA: { label: 'Non-operatif · Gangguan irama', bobot: -1.368 },
  NO_GAGAL_JANTUNG: { label: 'Non-operatif · Gagal jantung kongestif', bobot: -0.424 },
  NO_SYOK_HEMORAGIK: { label: 'Non-operatif · Syok hemoragik / hipovolemia', bobot: 0.493 },
  NO_PJK: { label: 'Non-operatif · Penyakit jantung koroner', bobot: -0.191 },
  NO_SEPSIS: { label: 'Non-operatif · Sepsis', bobot: 0.113 },
  NO_PASCA_HENTI_JANTUNG: { label: 'Non-operatif · Pasca henti jantung', bobot: 0.393 },
  NO_SYOK_KARDIOGENIK: { label: 'Non-operatif · Syok kardiogenik', bobot: -0.259 },
  NO_ANEURISMA_DISEKSI: { label: 'Non-operatif · Diseksi aneurisma torakal/abdominal', bobot: 0.731 },
  NO_TRAUMA_MULTIPEL: { label: 'Non-operatif · Trauma multipel', bobot: -1.228 },
  NO_TRAUMA_KEPALA: { label: 'Non-operatif · Trauma kepala', bobot: -0.517 },
  NO_KEJANG: { label: 'Non-operatif · Gangguan kejang', bobot: -0.584 },
  NO_PERDARAHAN_INTRAKRANIAL: { label: 'Non-operatif · Perdarahan intrakranial (ICH/SDH/SAH)', bobot: 0.723 },
  NO_OVERDOSIS_OBAT: { label: 'Non-operatif · Overdosis obat', bobot: -3.353 },
  NO_KAD: { label: 'Non-operatif · Ketoasidosis diabetik', bobot: -1.507 },
  NO_PERDARAHAN_GI: { label: 'Non-operatif · Perdarahan saluran cerna', bobot: 0.334 },
  NO_LAIN_METABOLIK_GINJAL: { label: 'Non-operatif · Lainnya: metabolik/ginjal', bobot: -0.885 },
  NO_LAIN_RESPIRASI: { label: 'Non-operatif · Lainnya: pernapasan', bobot: -0.89 },
  NO_LAIN_NEUROLOGI: { label: 'Non-operatif · Lainnya: neurologis', bobot: -0.759 },
  NO_LAIN_KARDIOVASKULAR: { label: 'Non-operatif · Lainnya: kardiovaskular', bobot: 0.47 },
  NO_LAIN_GASTROINTESTINAL: { label: 'Non-operatif · Lainnya: gastrointestinal', bobot: 0.501 },
  // ---- Pasca-operatif ----
  OP_TRAUMA_MULTIPEL: { label: 'Pasca-operatif · Trauma multipel', bobot: -1.684 },
  OP_KARDIOVASKULAR_KRONIS: { label: 'Pasca-operatif · Penyakit kardiovaskular kronis', bobot: -1.376 },
  OP_VASKULAR_PERIFER: { label: 'Pasca-operatif · Bedah vaskular perifer', bobot: -1.315 },
  OP_KATUP_JANTUNG: { label: 'Pasca-operatif · Bedah katup jantung', bobot: -1.261 },
  OP_KRANIOTOMI_NEOPLASMA: { label: 'Pasca-operatif · Kraniotomi neoplasma', bobot: -1.245 },
  OP_GINJAL_NEOPLASMA: { label: 'Pasca-operatif · Bedah ginjal neoplasma', bobot: -1.204 },
  OP_TRANSPLANTASI_GINJAL: { label: 'Pasca-operatif · Transplantasi ginjal', bobot: -1.042 },
  OP_TRAUMA_KEPALA: { label: 'Pasca-operatif · Trauma kepala', bobot: -0.955 },
  OP_TORAKS_NEOPLASMA: { label: 'Pasca-operatif · Bedah toraks neoplasma', bobot: -0.802 },
  OP_KRANIOTOMI_PERDARAHAN: { label: 'Pasca-operatif · Kraniotomi ICH/SDH/SAH', bobot: -0.788 },
  OP_LAMINEKTOMI: { label: 'Pasca-operatif · Laminektomi / bedah medula spinalis', bobot: -0.699 },
  OP_SYOK_HEMORAGIK: { label: 'Pasca-operatif · Syok hemoragik', bobot: -0.682 },
  OP_PERDARAHAN_GI: { label: 'Pasca-operatif · Perdarahan saluran cerna', bobot: -0.617 },
  OP_GI_NEOPLASMA: { label: 'Pasca-operatif · Bedah GI neoplasma', bobot: -0.248 },
  OP_GAGAL_NAPAS: { label: 'Pasca-operatif · Insufisiensi napas pasca bedah', bobot: -0.14 },
  OP_PERFORASI_OBSTRUKSI_GI: { label: 'Pasca-operatif · Perforasi / obstruksi GI', bobot: 0.06 },
  OP_LAIN_NEUROLOGI: { label: 'Pasca-operatif · Lainnya: neurologis', bobot: -1.15 },
  OP_LAIN_KARDIOVASKULAR: { label: 'Pasca-operatif · Lainnya: kardiovaskular', bobot: -0.797 },
  OP_LAIN_RESPIRASI: { label: 'Pasca-operatif · Lainnya: pernapasan', bobot: -0.61 },
  OP_LAIN_GASTROINTESTINAL: { label: 'Pasca-operatif · Lainnya: gastrointestinal', bobot: -0.613 },
  OP_LAIN_METABOLIK_GINJAL: { label: 'Pasca-operatif · Lainnya: metabolik/ginjal', bobot: -0.196 },
};

/** Risiko kematian di RS (%) dari skor APACHE II (Knaus 1985). null bila kategori tidak diisi. */
export function prediksiMortalitasApache(skor, kategori, jenisAdmisi) {
  const k = KATEGORI_DIAGNOSIS[kategori];
  if (!k || !ada(skor)) return null;
  const logit = -3.517 + Number(skor) * 0.146 + (jenisAdmisi === 'PASCA_BEDAH_DARURAT' ? 0.603 : 0) + k.bobot;
  return Math.round((100 * Math.exp(logit)) / (1 + Math.exp(logit)) * 10) / 10;
}

/**
 * @param {object} v
 *   suhu, map, nadi, respirasi, fio2, pao2, paco2, aado2?, ph, hco3?, natrium, kalium, kreatinin,
 *   gagal_ginjal_akut (bool), hematokrit, leukosit, gcs, umur,
 *   penyakit_kronis (bool: insufisiensi organ berat / imunokompromais — definisi Knaus),
 *   jenis_admisi ('NON_OPERATIF' | 'PASCA_BEDAH_DARURAT' | 'PASCA_BEDAH_ELEKTIF'),
 *   kategori_diagnosis (kunci KATEGORI_DIAGNOSIS, opsional untuk prediksi mortalitas)
 */
export function hitungApache2(v = {}) {
  const r = {};
  const hilang = [];
  const satu = (kunci, fn, nilai) => {
    if (!ada(nilai)) {
      hilang.push(kunci);
      return;
    }
    r[kunci] = { skor: fn(Number(nilai)), nilai: Number(nilai) };
  };
  satu('suhu', APS.suhu, v.suhu);
  satu('map', APS.map, v.map);
  satu('nadi', APS.nadi, v.nadi);
  satu('respirasi', APS.respirasi, v.respirasi);
  const oks = poinOksigenasi(v);
  if (oks) r.oksigenasi = oks;
  else hilang.push('oksigenasi');
  // pH arteri; bila tidak ada AGD, HCO3 serum (Knaus: "use if no ABGs").
  if (ada(v.ph)) r.asam_basa = { skor: APS.ph(Number(v.ph)), nilai: `pH ${Number(v.ph)}` };
  else if (ada(v.hco3)) r.asam_basa = { skor: APS.hco3(Number(v.hco3)), nilai: `HCO3 ${Number(v.hco3)}` };
  else hilang.push('asam_basa');
  satu('natrium', APS.natrium, v.natrium);
  satu('kalium', APS.kalium, v.kalium);
  if (ada(v.kreatinin)) {
    const dasar = APS.kreatinin(Number(v.kreatinin));
    const ggA = v.gagal_ginjal_akut === true || v.gagal_ginjal_akut === 1 || v.gagal_ginjal_akut === 'true';
    r.kreatinin = { skor: ggA ? dasar * 2 : dasar, nilai: Number(v.kreatinin) };
  } else hilang.push('kreatinin');
  satu('hematokrit', APS.hematokrit, v.hematokrit);
  satu('leukosit', APS.leukosit, v.leukosit);
  if (ada(v.gcs)) {
    const g = Math.min(15, Math.max(3, Number(v.gcs)));
    r.gcs = { skor: 15 - g, nilai: g };
  } else hilang.push('gcs');

  const aps = Object.values(r).reduce((a, x) => a + x.skor, 0);
  const pUmur = ada(v.umur) ? poinUmur(v.umur) : 0;
  if (!ada(v.umur)) hilang.push('umur');
  const kronis = v.penyakit_kronis === true || v.penyakit_kronis === 1 || v.penyakit_kronis === 'true';
  const pKronis = kronis ? (v.jenis_admisi === 'PASCA_BEDAH_ELEKTIF' ? 2 : 5) : 0;
  const skor = aps + pUmur + pKronis;
  return {
    skor,
    aps,
    poin_umur: pUmur,
    poin_kronis: pKronis,
    rincian: r,
    hilang,
    lengkap: hilang.length === 0,
    prediksi_mortalitas: prediksiMortalitasApache(skor, v.kategori_diagnosis, v.jenis_admisi),
  };
}

// =============================================================================
// qSOFA (skrining di luar ICU; ≥ 2 = risiko luaran buruk pada dugaan infeksi)
// =============================================================================
export function hitungQsofa(v = {}) {
  const r = {
    respirasi: ada(v.respirasi) ? { skor: Number(v.respirasi) >= 22 ? 1 : 0, nilai: Number(v.respirasi) } : null,
    mental: ada(v.gcs) ? { skor: Number(v.gcs) < 15 ? 1 : 0, nilai: Number(v.gcs) } : null,
    sistolik: ada(v.sistolik) ? { skor: Number(v.sistolik) <= 100 ? 1 : 0, nilai: Number(v.sistolik) } : null,
  };
  const hilang = Object.keys(r).filter((k) => !r[k]);
  const rincian = Object.fromEntries(Object.entries(r).filter(([, x]) => x));
  const skor = Object.values(rincian).reduce((a, x) => a + x.skor, 0);
  return { skor, rincian, hilang, lengkap: hilang.length === 0, positif: skor >= 2 };
}

export const HITUNG = { SOFA: hitungSofa, APACHE_II: hitungApache2, QSOFA: hitungQsofa };
