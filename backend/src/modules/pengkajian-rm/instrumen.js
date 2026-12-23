/**
 * INSTRUMEN PENGKAJIAN REKAM MEDIS (fungsi & data murni — diuji di tests/pengkajian-rm.test.js).
 *
 * Kuantitatif (kelengkapan): tiap butir dinilai YA / TIDAK / NA (tidak berlaku).
 *   Skor kelengkapan = YA / (YA + TIDAK) × 100. RM "lengkap" bila tidak ada TIDAK.
 *   Butir `auto` disarankan otomatis dari data RME (pengkaji tetap memutuskan).
 * Kualitatif (mutu isi): skor 1–4 (1 buruk · 2 kurang · 3 baik · 4 sangat baik) atau NA.
 *   Skor mutu isi = Σ skor / (4 × butir dinilai) × 100.
 *
 * Dasar butir: Permenkes 24/2022 (isi minimal RM RJ/IGD/RI, autentikasi), STARKES
 * KMK 1596/2024 MRMIK 12 (kelengkapan, keterbacaan, ketepatan waktu, akurasi),
 * Permenkes 290/2008 (persetujuan tindakan), aturan koding WHO ICD-10/ICD-9-CM.
 */

export const KUANTITATIF = [
  { kode: 'IDENTITAS', label: 'Identitas pasien lengkap (nama, No. RM, tanggal lahir, jenis kelamin, NIK/identitas lain)', berlaku: ['RJ', 'IGD', 'RI'] },
  { kode: 'ASESMEN_AWAL', label: 'Asesmen awal medis/keperawatan terisi', berlaku: ['RJ', 'IGD', 'RI'] },
  { kode: 'TTV', label: 'Tanda-tanda vital tercatat', berlaku: ['RJ', 'IGD', 'RI'] },
  { kode: 'TRIASE', label: 'Triase gawat darurat tercatat', berlaku: ['IGD'] },
  { kode: 'CPPT', label: 'Catatan perkembangan (CPPT) terisi', berlaku: ['RJ', 'IGD', 'RI'] },
  { kode: 'DIAGNOSIS', label: 'Diagnosis utama berkode ICD-10', berlaku: ['RJ', 'IGD', 'RI'] },
  { kode: 'PROSEDUR', label: 'Tindakan/prosedur berkode ICD-9-CM (bila ada tindakan)', berlaku: ['RJ', 'IGD', 'RI'] },
  { kode: 'CONSENT', label: 'Persetujuan umum (general consent) ditandatangani', berlaku: ['RJ', 'IGD', 'RI'] },
  { kode: 'RESUME', label: 'Resume medis / ringkasan pulang (cara & keadaan pulang, diagnosis akhir)', berlaku: ['RJ', 'IGD', 'RI'] },
  { kode: 'TTD_DPJP', label: 'Autentikasi DPJP (nama & tanda tangan / verifikasi CPPT / TTE resume)', berlaku: ['RJ', 'IGD', 'RI'] },
  { kode: 'WAKTU_ENTRI', label: 'Setiap entri bertanggal, berjam & bernama penulis', berlaku: ['RJ', 'IGD', 'RI'] },
];

export const KUALITATIF = [
  { kode: 'KETERBACAAN', label: 'Keterbacaan (teks jelas, singkatan baku, tanpa coretan/tip-ex)' },
  { kode: 'KONSISTENSI', label: 'Konsistensi antar-catatan (asesmen, CPPT, diagnosis, terapi & resume selaras)' },
  { kode: 'KETEPATAN_WAKTU', label: 'Ketepatan waktu (asesmen awal RI ≤ 24 jam, resume dilengkapi segera setelah pulang)' },
  { kode: 'AKURASI_KODING', label: 'Akurasi diagnosis & koding (sesuai aturan ICD-10/ICD-9-CM, diagnosis utama tepat)' },
  { kode: 'RASIONAL_KLINIS', label: 'Rasional klinis tercatat (alasan perawatan, rencana, respons terapi, edukasi)' },
  { kode: 'PEMBETULAN', label: 'Pembetulan sesuai kaidah (koreksi tercatat & dapat ditelusuri, tidak dihapus)' },
];

export const NILAI_KUANTITATIF = ['YA', 'TIDAK', 'NA'];
export const SKOR_MAKS = 4;

/** Salinan instrumen yang disimpan bersama putaran pengkajian. */
export const instrumenSaatIni = () => ({ versi: 1, kuantitatif: KUANTITATIF, kualitatif: KUALITATIF, skor_maks: SKOR_MAKS });

/**
 * Hitung skor dari isian. `instrumen` = salinan instrumen putaran; `jenis` = jenis kunjungan
 * (butir yang tidak berlaku untuk jenis tsb diabaikan).
 */
export function hitungSkor(instrumen, jenis, kuantitatif = {}, kualitatif = {}) {
  let ya = 0;
  let tidak = 0;
  for (const b of instrumen.kuantitatif) {
    if (b.berlaku && !b.berlaku.includes(jenis)) continue;
    const v = kuantitatif?.[b.kode];
    if (v === 'YA') ya++;
    else if (v === 'TIDAK') tidak++;
  }
  let jumlah = 0;
  let dinilai = 0;
  const maks = instrumen.skor_maks ?? SKOR_MAKS;
  for (const b of instrumen.kualitatif) {
    const v = kualitatif?.[b.kode];
    if (v == null || v === '') continue;
    jumlah += Number(v);
    dinilai++;
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  return {
    skor_kuantitatif: ya + tidak ? r2((ya / (ya + tidak)) * 100) : null,
    skor_kualitatif: dinilai ? r2((jumlah / (maks * dinilai)) * 100) : null,
    lengkap: ya + tidak ? (tidak === 0 ? 1 : 0) : null,
  };
}

/** Butir kuantitatif yang berlaku untuk satu jenis kunjungan. */
export const butirBerlaku = (instrumen, jenis) => instrumen.kuantitatif.filter((b) => !b.berlaku || b.berlaku.includes(jenis));

// ---- Sampling ------------------------------------------------------------------

/** PRNG deterministik (mulberry32) — seed yang sama → urutan acak yang sama. */
export function pengacak(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates dengan PRNG ber-seed (tidak mengubah array asal). */
export function acak(arr, rnd) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Saran besar sampel rumus Slovin n = N / (1 + N·e²), e = galat (bawaan 10%). */
export function saranSlovin(N, e = 0.1) {
  if (!N) return 0;
  return Math.min(N, Math.ceil(N / (1 + N * e * e)));
}

/**
 * Ambil sampel. `populasi` = [{ id, strata }] urut stabil (mis. id kunjungan naik).
 *  - metode ACAK  : acak sederhana n dari N.
 *  - metode STRATA_*: alokasi proporsional per strata (sisa terbesar), minimal 1 per strata
 *    bila n ≥ jumlah strata; acak di dalam strata.
 * @returns {{ id:number, strata:string|null }[]}
 */
export function ambilSampel(populasi, n, metode, seed) {
  const rnd = pengacak(seed);
  const N = populasi.length;
  const target = Math.min(n, N);
  if (!target) return [];
  if (metode === 'ACAK') return acak(populasi, rnd).slice(0, target);

  const grup = new Map();
  for (const p of populasi) {
    const k = p.strata ?? '-';
    if (!grup.has(k)) grup.set(k, []);
    grup.get(k).push(p);
  }
  const strata = [...grup.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const alok = strata.map(([k, list]) => {
    const kuota = (list.length / N) * target;
    return { k, list, n: Math.floor(kuota), sisa: kuota - Math.floor(kuota) };
  });
  // Minimal 1 per strata bila sampel cukup (agar setiap unit/DPJP terwakili).
  if (target >= alok.length) for (const a of alok) if (a.n === 0) a.n = 1;
  let total = alok.reduce((s, a) => s + a.n, 0);
  // Sesuaikan ke target: tambah dari sisa terbesar, kurangi dari strata terbesar (tetap ≥ 1).
  const urutSisa = [...alok].sort((a, b) => b.sisa - a.sisa || a.k.localeCompare(b.k));
  for (let i = 0; total < target && i < urutSisa.length * 4; i++) {
    const a = urutSisa[i % urutSisa.length];
    if (a.n < a.list.length) {
      a.n++;
      total++;
    }
  }
  while (total > target) {
    const a = [...alok].filter((x) => x.n > 1).sort((x, y) => y.n - x.n || x.k.localeCompare(y.k))[0];
    if (!a) break;
    a.n--;
    total--;
  }
  return alok.flatMap((a) => acak(a.list, rnd).slice(0, Math.min(a.n, a.list.length)));
}
