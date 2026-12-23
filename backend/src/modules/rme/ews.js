/**
 * EARLY WARNING SCORE — NEWS2 (National Early Warning Score 2, Royal College of Physicians).
 *
 * Dihitung di SERVER dari tanda vital agar hasilnya konsisten di semua layar
 * & dokumen cetak (v1 menghitung manual di form → sering salah/tidak terisi).
 *
 * Parameter & skor:
 *   Respirasi     ≤8:3 · 9–11:1 · 12–20:0 · 21–24:2 · ≥25:3
 *   SpO2 (skala1) ≤91:3 · 92–93:2 · 94–95:1 · ≥96:0
 *   Oksigen tambahan  ya:2 · tidak:0
 *   Sistolik      ≤90:3 · 91–100:2 · 101–110:1 · 111–219:0 · ≥220:3
 *   Nadi          ≤40:3 · 41–50:1 · 51–90:0 · 91–110:1 · 111–130:2 · ≥131:3
 *   Kesadaran     Alert:0 · Confusion/Verbal/Pain/Unresponsive:3
 *   Suhu          ≤35.0:3 · 35.1–36.0:1 · 36.1–38.0:0 · 38.1–39.0:1 · ≥39.1:2
 *
 * Risiko klinis:
 *   0–4 rendah · skor 3 pada satu parameter = rendah-sedang (respons segera)
 *   5–6 sedang · ≥7 tinggi
 */

const isNum = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));

function scoreRR(rr) {
  if (rr <= 8) return 3;
  if (rr <= 11) return 1;
  if (rr <= 20) return 0;
  if (rr <= 24) return 2;
  return 3;
}
function scoreSpO2(s) {
  if (s <= 91) return 3;
  if (s <= 93) return 2;
  if (s <= 95) return 1;
  return 0;
}
function scoreSistolik(s) {
  if (s <= 90) return 3;
  if (s <= 100) return 2;
  if (s <= 110) return 1;
  if (s <= 219) return 0;
  return 3;
}
function scoreNadi(n) {
  if (n <= 40) return 3;
  if (n <= 50) return 1;
  if (n <= 90) return 0;
  if (n <= 110) return 1;
  if (n <= 130) return 2;
  return 3;
}
function scoreSuhu(t) {
  if (t <= 35.0) return 3;
  if (t <= 36.0) return 1;
  if (t <= 38.0) return 0;
  if (t <= 39.0) return 1;
  return 2;
}

/**
 * Hitung NEWS2.
 * @param {{ respirasi?:number, spo2?:number, oksigen_tambahan?:boolean|number, sistolik?:number, nadi?:number,
 *           kesadaran?:string, suhu?:number }} v
 * @returns {{ skor:number|null, rincian:Record<string,number>, lengkap:boolean, risiko:string|null, ada_skor_3:boolean }}
 *   skor null jika tidak ada satu pun parameter yang terisi.
 */
export function hitungNews2(v) {
  const rincian = {};
  if (isNum(v.respirasi)) rincian.respirasi = scoreRR(Number(v.respirasi));
  if (isNum(v.spo2)) rincian.spo2 = scoreSpO2(Number(v.spo2));
  rincian.oksigen = v.oksigen_tambahan === true || v.oksigen_tambahan === 1 ? 2 : 0;
  if (isNum(v.sistolik)) rincian.sistolik = scoreSistolik(Number(v.sistolik));
  if (isNum(v.nadi)) rincian.nadi = scoreNadi(Number(v.nadi));
  if (v.kesadaran) rincian.kesadaran = v.kesadaran === 'ALERT' ? 0 : 3;
  if (isNum(v.suhu)) rincian.suhu = scoreSuhu(Number(v.suhu));

  const terisi = ['respirasi', 'spo2', 'sistolik', 'nadi', 'kesadaran', 'suhu'].filter((k) => k in rincian);
  if (terisi.length === 0) return { skor: null, rincian, lengkap: false, risiko: null, ada_skor_3: false };

  const skor = Object.values(rincian).reduce((a, b) => a + b, 0);
  const ada_skor_3 = Object.entries(rincian).some(([k, s]) => k !== 'oksigen' && s === 3);
  return { skor, rincian, lengkap: terisi.length === 6, risiko: risikoNews2(skor, ada_skor_3), ada_skor_3 };
}

/** Kategori risiko dari total skor. */
export function risikoNews2(skor, adaSkor3 = false) {
  if (skor === null || skor === undefined) return null;
  if (skor >= 7) return 'TINGGI';
  if (skor >= 5) return 'SEDANG';
  if (adaSkor3) return 'RENDAH_SEDANG';
  return 'RENDAH';
}
