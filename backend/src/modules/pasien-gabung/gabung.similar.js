/**
 * KEMIRIPAN DATA PASIEN — fungsi MURNI (tanpa database) untuk mendeteksi pasien ganda.
 *
 *  - normalNama(): huruf kapital, tanpa gelar/sapaan (TN, NY, AN, BY, DR, H, HJ, ...)
 *    dan tanda baca, spasi tunggal.
 *  - jaroWinkler(): kemiripan 0..1 (tahan salah ketik & huruf tertukar).
 *  - kemiripanNama(): maksimum dari Jaro-Winkler nama utuh dan nama dengan token diurutkan
 *    ("SITI AMINAH" ≈ "AMINAH SITI").
 *  - skorPasangan(): skor 0..100 + alasan, dipakai mengurutkan kandidat.
 */

const GELAR = new Set([
  'TN', 'TUAN', 'NY', 'NYONYA', 'NN', 'NONA', 'AN', 'ANAK', 'BY', 'BAYI', 'SDR', 'SDRI', 'BPK', 'BAPAK', 'IBU', 'IB',
  'DR', 'DRG', 'DRS', 'DRA', 'H', 'HJ', 'HAJI', 'HAJJAH', 'IR', 'PROF', 'SH', 'SE', 'SPD', 'SKOM', 'SKED', 'AMD', 'MM', 'MH', 'ST', 'SSI',
]);

/** "Ny. Siti  Aminah, S.Pd" → "SITI AMINAH" */
export function normalNama(nama) {
  return String(nama ?? '')
    .toUpperCase()
    .split(',')[0] // gelar di belakang koma ("…, S.Pd")
    .replace(/\./g, '') // "S.KOM" → "SKOM", "NY." → "NY"
    .replace(/['`"()\-_/\\]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !GELAR.has(t))
    .join(' ');
}

/** Jaro-Winkler similarity 0..1. */
export function jaroWinkler(a, b) {
  const s1 = String(a ?? '');
  const s2 = String(b ?? '');
  if (!s1.length && !s2.length) return 1;
  if (!s1.length || !s2.length) return 0;
  if (s1 === s2) return 1;
  const range = Math.max(0, Math.floor(Math.max(s1.length, s2.length) / 2) - 1);
  const m1 = new Array(s1.length).fill(false);
  const m2 = new Array(s2.length).fill(false);
  let matches = 0;
  for (let i = 0; i < s1.length; i++) {
    const lo = Math.max(0, i - range);
    const hi = Math.min(i + range + 1, s2.length);
    for (let j = lo; j < hi; j++) {
      if (m2[j] || s1[i] !== s2[j]) continue;
      m1[i] = true;
      m2[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!m1[i]) continue;
    while (!m2[k]) k++;
    if (s1[i] !== s2[k]) t++;
    k++;
  }
  const jaro = (matches / s1.length + matches / s2.length + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < s1.length && prefix < s2.length && s1[prefix] === s2[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/** Kemiripan nama 0..1 (setelah dinormalisasi). */
export function kemiripanNama(a, b) {
  const x = normalNama(a);
  const y = normalNama(b);
  if (!x || !y) return 0;
  const urut = (s) => s.split(' ').sort().join(' ');
  return Math.max(jaroWinkler(x, y), jaroWinkler(urut(x), urut(y)));
}

const digit = (v) => (v == null ? '' : String(v).replace(/\D/g, ''));

/**
 * Skor kemungkinan dua pasien adalah orang yang sama.
 * @returns {{ skor:number, alasan:string[], kemiripan_nama:number }}
 */
export function skorPasangan(a, b) {
  const alasan = [];
  let skor = 0;
  const sim = kemiripanNama(a.nama, b.nama);
  const tglSama = Boolean(a.tanggal_lahir) && String(a.tanggal_lahir).slice(0, 10) === String(b.tanggal_lahir ?? '').slice(0, 10);
  const jkSama = a.jenis_kelamin === b.jenis_kelamin;

  if (a.nik && b.nik && a.nik === b.nik) {
    skor = Math.max(skor, 100);
    alasan.push('NIK sama');
  }
  if (a.no_bpjs && b.no_bpjs && digit(a.no_bpjs) === digit(b.no_bpjs)) {
    skor = Math.max(skor, 95);
    alasan.push('No. BPJS sama');
  }
  if (a.no_identitas_lain && b.no_identitas_lain && a.no_identitas_lain === b.no_identitas_lain) {
    skor = Math.max(skor, 90);
    alasan.push('No. paspor/KITAS sama');
  }
  if (tglSama && sim >= 0.85) {
    skor = Math.max(skor, Math.round((jkSama ? 60 : 45) + sim * (jkSama ? 35 : 25)));
    alasan.push(`Nama mirip (${Math.round(sim * 100)}%) & tanggal lahir sama${jkSama ? ' & JK sama' : ' (JK berbeda)'}`);
  } else if (sim >= 0.93 && a.nama_ibu && b.nama_ibu && kemiripanNama(a.nama_ibu, b.nama_ibu) >= 0.9) {
    skor = Math.max(skor, 70);
    alasan.push('Nama & nama ibu kandung mirip (tanggal lahir berbeda)');
  }
  if (skor > 0 && a.no_hp && b.no_hp && digit(a.no_hp) === digit(b.no_hp)) {
    skor = Math.min(100, skor + 3);
    alasan.push('No. HP sama');
  }
  return { skor, alasan, kemiripan_nama: Math.round(sim * 100) / 100 };
}

/** Batas skor minimal agar pasangan ditampilkan sebagai kandidat. */
export const SKOR_MINIMAL = 60;
