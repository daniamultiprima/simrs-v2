/**
 * PARSER SIGNA (aturan pakai) → frekuensi & jam pemberian.
 *
 * Mendukung pola yang lazim ditulis dokter di Indonesia:
 *   "3x1", "3 x 1 tab", "2x1/2", "1x1 malam", "1x1 pagi", "tiap 8 jam", "q8h",
 *   "k/p", "bila perlu", "prn", "3x1 k/p", "2dd1", "1x sehari", "stat"
 *
 * Hasil:
 *   { prn, perHari, jumlahPerDosis, jam: ['06:00','14:00','22:00'], stat, dikenali }
 * `dikenali = false` → pola tidak terbaca; eMAR tidak membuat jadwal otomatis
 * dan perawat menjadwalkan manual (lebih aman daripada menebak).
 */

/** Jam standar pemberian per frekuensi harian (dapat disesuaikan SPO RS). */
export const JAM_STANDAR = {
  1: ['08:00'],
  2: ['08:00', '20:00'],
  3: ['06:00', '14:00', '22:00'],
  4: ['06:00', '12:00', '18:00', '24:00'],
  5: ['06:00', '10:00', '14:00', '18:00', '22:00'],
  6: ['02:00', '06:00', '10:00', '14:00', '18:00', '22:00'],
};

/** Ubah teks "1/2", "½", "1,5" menjadi angka. */
function angka(s) {
  if (s == null) return NaN;
  const t = String(s).trim().replace(',', '.').replace('½', '0.5').replace('¼', '0.25');
  if (/^\d+\/\d+$/.test(t)) {
    const [a, b] = t.split('/').map(Number);
    return b ? a / b : NaN;
  }
  return Number(t);
}

const pad = (n) => String(n).padStart(2, '0');

/** Parse kekuatan sediaan: "500 mg" → 500, "1 g" → 1000, "4 mg/2 mL" → 4 (per sediaan). */
export function kekuatanMg(teks) {
  const m = String(teks ?? '').toLowerCase().replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(mg|g|mcg|µg)\b/);
  if (!m) return null;
  const v = Number(m[1]);
  return m[2] === 'g' ? v * 1000 : m[2] === 'mcg' || m[2] === 'µg' ? v / 1000 : v;
}

/** Satuan takaran setelah angka dosis ("1x4 mg", "3x5 ml"). Satuan massa → mg; selain itu bukan jumlah sediaan. */
const SATUAN_MASSA_MG = { mg: 1, g: 1000, gr: 1000, gram: 1000, mcg: 0.001, ug: 0.001, 'µg': 0.001 };
const RE_SATUAN = '(mcg|µg|ug|mg|gram|gr|g|ml|cc|iu|ui|unit)';

/**
 * Jumlah SEDIAAN per dosis (tablet/ampul/...) untuk penjadwalan eMAR/UDD.
 * "3x1 tab" → 1; "1x8 mg" + kekuatan "4 mg/2 mL" → 2; takaran volume/IU tanpa padanan → null (jangan menebak).
 */
export function jumlahSediaanPerDosis(sg, kekuatanTeks) {
  if (sg?.jumlahPerDosis != null) return sg.jumlahPerDosis;
  const kek = kekuatanMg(kekuatanTeks);
  if (sg?.dosisMg && kek) return Math.round((sg.dosisMg / kek) * 100) / 100;
  return null;
}

/** Jam pemberian untuk interval tiap N jam, mulai pukul 06:00. */
function jamInterval(n) {
  const out = [];
  for (let h = 6; h < 30; h += n) out.push(`${pad(h > 24 ? h - 24 : h)}:00`);
  return out.slice(0, Math.max(1, Math.floor(24 / n)));
}

/**
 * @param {string} signa
 * @returns {{ prn:boolean, stat:boolean, perHari:number|null, jumlahPerDosis:number|null, dosisMg:number|null, satuanDosis:string|null, takaran:number|null, jam:string[], dikenali:boolean }}
 *   jumlahPerDosis = jumlah SEDIAAN ("3x1 tab" → 1); bila angka diikuti satuan takaran ("1x4 mg") → jumlahPerDosis
 *   null, dosisMg = 4 (satuan massa) / satuanDosis = "ml"/"iu" (tanpa konversi). Lihat jumlahSediaanPerDosis().
 */
export function parseSigna(signa) {
  const s = String(signa ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  const prn = /\b(k\/p|kp|prn|bila perlu|jika perlu|kalau perlu|sesuai kebutuhan)\b/.test(s) || /k\/p/.test(s);
  const stat = /\b(stat|cito|segera|sekali saja)\b/.test(s);

  let perHari = null;
  let jumlahPerDosis = null;
  let dosisMg = null;
  let satuanDosis = null;
  let takaran = null;
  let jam = [];

  // "tiap 8 jam" / "setiap 6 jam" / "q8h" / "per 12 jam"
  const interval = s.match(/(?:tiap|setiap|per|q)\s*(\d{1,2})\s*(?:jam|h)\b/);
  // "3x1", "3 x 1/2", "3x½", "2dd1", "1x4 mg" (angka kedua + satuan = TAKARAN, bukan jumlah sediaan)
  const kali = s.match(new RegExp(`(\\d{1,2})\\s*(?:x|×|dd)\\s*(\\d+(?:[.,]\\d+)?(?:\\/\\d+)?|½|¼)(?:\\s*${RE_SATUAN}(?![a-z]))?`));
  // "1x sehari", "2 kali sehari"
  const kaliSehari = s.match(/(\d{1,2})\s*(?:x|kali)\s*(?:sehari|per hari|\/hari)/);

  if (interval) {
    const n = Number(interval[1]);
    if (n >= 1 && n <= 24) {
      perHari = Math.round(24 / n);
      jam = jamInterval(n);
    }
  } else if (kali) {
    perHari = Number(kali[1]);
    if (kali[3]) {
      // "1x4 mg IV": 4 mg per kali, BUKAN 4 ampul (dulu dikalikan kekuatan → 16 mg, dosis palsu "melebihi maksimum").
      satuanDosis = kali[3];
      const faktor = SATUAN_MASSA_MG[kali[3]];
      const n = angka(kali[2]);
      if (n > 0) takaran = n;
      if (faktor && n > 0) dosisMg = n * faktor;
    } else {
      jumlahPerDosis = angka(kali[2]);
    }
  } else if (kaliSehari) {
    perHari = Number(kaliSehari[1]);
    jumlahPerDosis = 1;
  }

  if (perHari && !jam.length) {
    if (perHari === 1 && /\bmalam\b/.test(s)) jam = ['21:00'];
    else if (perHari === 1 && /\bsiang\b/.test(s)) jam = ['13:00'];
    else if (perHari === 1 && /\bpagi\b/.test(s)) jam = ['07:00'];
    else jam = JAM_STANDAR[perHari] ?? [];
  }
  if (jumlahPerDosis != null && !(jumlahPerDosis > 0)) jumlahPerDosis = null;
  if (perHari != null && !(perHari >= 1 && perHari <= 24)) {
    perHari = null;
    jam = [];
  }

  const dikenali = Boolean(perHari || prn || stat);
  return { prn, stat, perHari, jumlahPerDosis, dosisMg, satuanDosis, takaran, jam: prn && !perHari ? [] : jam, dikenali };
}
