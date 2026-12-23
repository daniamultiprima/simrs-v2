/**
 * ATURAN MURNI FARMASI KLINIS (tanpa DB) — diuji di tests/farmasi-klinis.test.js.
 *
 *  - hitungDdd        : jumlah DDD dari jumlah obat diserahkan (WHO ATC/DDD methodology)
 *  - dddPer100        : DDD per 100 hari rawat (patient-days)
 *  - skorNaranjo      : kausalitas ESO (Naranjo CA dkk., Clin Pharmacol Ther 1981;30:239-245)
 *  - GYSSENS / PCNE   : kategori evaluasi kualitatif antibiotik & masalah terkait obat (DRP)
 *  - dosisUdd         : jumlah satuan per dosis UDD dari teks dosis eMAR
 *  - tallmanCocok     : nama tall-man hanya beda kapitalisasi dari nama obat (boleh bagian awal nama)
 *
 * Rujukan DDD: WHO Collaborating Centre for Drug Statistics Methodology, "Guidelines for ATC
 * classification and DDD assignment" & ATC/DDD Index (https://atcddd.fhi.no/atc_ddd_index/).
 * Konsumsi rawat inap = DDD per 100 hari rawat (bed-days/patient-days; sensus tengah malam).
 */
import { kekuatanMg } from '../cdss/cdss.service.js';

const FAKTOR_DARI_MG = { g: 1 / 1000, mg: 1, mcg: 1000 };

/**
 * Jumlah DDD dari satu penyerahan.
 * @param {{ qty:number, kandungan_ddd?:number|null, kekuatan?:string|null, ddd_nilai?:number|null, ddd_satuan?:string|null }} p
 * @returns {number|null} null bila data tidak cukup (DDD/kandungan tidak diketahui)
 */
export function hitungDdd({ qty, kandungan_ddd, kekuatan, ddd_nilai, ddd_satuan }) {
  const ddd = Number(ddd_nilai);
  if (!ddd || ddd <= 0 || !ddd_satuan) return null;
  let isi = kandungan_ddd != null && kandungan_ddd !== '' ? Number(kandungan_ddd) : null;
  if (isi == null) {
    const mg = kekuatanMg(kekuatan);
    const f = FAKTOR_DARI_MG[ddd_satuan];
    if (mg == null || f == null) return null;
    isi = mg * f;
  }
  if (!Number.isFinite(isi) || isi <= 0) return null;
  return Math.round(((Number(qty) * isi) / ddd) * 10_000) / 10_000;
}

/** DDD per 100 hari rawat. */
export const dddPer100 = (totalDdd, hariRawat) => (hariRawat > 0 ? Math.round((totalDdd / hariRawat) * 100 * 100) / 100 : null);

/** 10 pertanyaan Naranjo: [teks, skor YA, skor TIDAK] (TIDAK_TAHU = 0). */
export const NARANJO = [
  ['Apakah ada laporan sebelumnya yang meyakinkan tentang reaksi ini?', 1, 0],
  ['Apakah ESO muncul setelah obat yang dicurigai diberikan?', 2, -1],
  ['Apakah ESO membaik setelah obat dihentikan atau diberi antagonis spesifik?', 1, 0],
  ['Apakah ESO muncul kembali saat obat diberikan ulang?', 2, -1],
  ['Apakah ada penyebab lain (selain obat) yang dapat menimbulkan reaksi ini?', -1, 2],
  ['Apakah reaksi muncul kembali saat diberi plasebo?', -1, 1],
  ['Apakah obat terdeteksi dalam darah/cairan tubuh pada kadar toksik?', 1, 0],
  ['Apakah reaksi makin berat saat dosis dinaikkan atau berkurang saat dosis diturunkan?', 1, 0],
  ['Apakah pasien pernah mengalami reaksi serupa terhadap obat yang sama/serupa?', 1, 0],
  ['Apakah ESO dikonfirmasi dengan bukti objektif?', 1, 0],
];

/** @param {Array<'YA'|'TIDAK'|'TIDAK_TAHU'|null>} jawaban 10 jawaban */
export function skorNaranjo(jawaban) {
  let skor = 0;
  NARANJO.forEach(([, ya, tidak], i) => {
    const j = jawaban?.[i];
    if (j === 'YA') skor += ya;
    else if (j === 'TIDAK') skor += tidak;
  });
  const kategori = skor >= 9 ? 'PASTI' : skor >= 5 ? 'KEMUNGKINAN_BESAR' : skor >= 1 ? 'MUNGKIN' : 'MERAGUKAN';
  return { skor, kategori };
}

/** Kategori Gyssens (alur evaluasi kualitatif antibiotik; Permenkes 28/2021). */
export const GYSSENS = {
  0: 'Penggunaan antibiotik tepat/rasional',
  I: 'Waktu pemberian tidak tepat',
  IIA: 'Dosis tidak tepat',
  IIB: 'Interval pemberian tidak tepat',
  IIC: 'Rute pemberian tidak tepat',
  IIIA: 'Pemberian terlalu lama',
  IIIB: 'Pemberian terlalu singkat',
  IVA: 'Ada antibiotik lain yang lebih efektif',
  IVB: 'Ada antibiotik lain yang kurang toksik / lebih aman',
  IVC: 'Ada antibiotik lain yang lebih murah',
  IVD: 'Ada antibiotik lain dengan spektrum lebih sempit',
  V: 'Tidak ada indikasi penggunaan antibiotik',
  VI: 'Data rekam medis tidak lengkap / tidak dapat dievaluasi',
};

/** Masalah terkait obat (PCNE Classification V9.1 — domain masalah P & penyebab C). */
export const PCNE_MASALAH = {
  'P1.1': 'Tidak ada efek terapi obat',
  'P1.2': 'Efek terapi tidak optimal',
  'P1.3': 'Gejala/indikasi tidak diobati',
  'P2.1': 'Kejadian obat yang tidak diinginkan (mungkin) terjadi',
  'P3.1': 'Masalah biaya terapi',
  'P3.2': 'Pengobatan tidak perlu',
  'P3.3': 'Masalah tidak jelas, perlu klarifikasi',
};
export const PCNE_PENYEBAB = {
  C1: 'Pemilihan obat (termasuk interaksi, duplikasi, kontraindikasi)',
  C2: 'Pemilihan bentuk sediaan',
  C3: 'Pemilihan dosis',
  C4: 'Durasi terapi',
  C5: 'Dispensing',
  C6: 'Proses penggunaan obat',
  C7: 'Terkait pasien (kepatuhan, cara pakai)',
  C8: 'Transfer pasien',
  C9: 'Lainnya',
};

/**
 * Jumlah satuan per dosis dari teks dosis eMAR ("1 tablet", "½ tab", "2", "0,5 vial").
 * Dosis dalam satuan massa/volume ("500 mg", "5 ml") → null (pakai signa resep); tak terbaca → 1.
 */
export function dosisUdd(teks) {
  const s = String(teks ?? '').trim().replace(',', '.');
  if (/\d\s*(mg|g|gram|mcg|µg|iu|ui|unit|ml|cc)\b/i.test(s)) return null;
  if (/^½/.test(s)) return 0.5;
  if (/^¼/.test(s)) return 0.25;
  const m = s.match(/^(\d+(?:\.\d+)?)(?:\s*\/\s*(\d+))?/);
  if (!m) return 1;
  const n = m[2] ? Number(m[1]) / Number(m[2]) : Number(m[1]);
  return Number.isFinite(n) && n > 0 && n <= 100 ? Math.round(n * 100) / 100 : 1;
}

/**
 * Nama tall-man sah bila — mengabaikan kapitalisasi & spasi ganda — sama dengan nama obat, atau sama dengan
 * BAGIAN AWAL nama yang berakhir di batas kata (mis. "hidrOKSIzin" untuk "Hidroksizin HCl 25 mg").
 * Potongan di tengah kata ("paraC" untuk "Paracetamol") ditolak agar nama tampilan tidak terpotong.
 */
export function tallmanCocok(tallman, nama) {
  const norm = (v) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const t = norm(tallman);
  const n = norm(nama);
  if (!t) return false;
  if (t === n) return true;
  return n.startsWith(t) && !/[\p{L}\p{N}]/u.test(n.charAt(t.length));
}
