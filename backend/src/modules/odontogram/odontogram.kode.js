/**
 * ODONTOGRAM — kode kondisi, aturan permukaan, & perhitungan DMF-T / def-t.
 * Seluruh fungsi di sini MURNI (tanpa database) sehingga mudah diuji.
 *
 * Notasi gigi FDI (dua digit):
 *   Kuadran 1–4 = gigi tetap (1 kanan atas, 2 kiri atas, 3 kiri bawah, 4 kanan bawah), nomor 1–8
 *   Kuadran 5–8 = gigi sulung (5 kanan atas, 6 kiri atas, 7 kiri bawah, 8 kanan bawah), nomor 1–5
 *
 * Permukaan (standar odontogram Indonesia):
 *   M mesial · D distal · O oklusal (gigi posterior) · I insisal (gigi anterior)
 *   B bukal (posterior) · V vestibular/labial (anterior)
 *   P palatal (rahang atas) · L lingual (rahang bawah)
 */

/**
 * Kode kondisi standar odontogram (PMK 269/2008 & pedoman pengisian odontogram PDGI).
 * lingkup: PERMUKAAN = dicatat per permukaan; GIGI = seluruh gigi.
 * dmf: kategori untuk perhitungan DMF-T/def-t — D (karies), F (tumpatan/mahkota),
 *      M (hilang/diganti), X (sisa akar), null (tidak dihitung).
 */
export const KONDISI = {
  // ---- per permukaan ----
  car: { label: 'Karies', lingkup: 'PERMUKAAN', dmf: 'D', warna: '#dc2626' },
  amf: { label: 'Tumpatan amalgam', lingkup: 'PERMUKAAN', dmf: 'F', warna: '#374151' },
  gif: { label: 'Tumpatan glass ionomer', lingkup: 'PERMUKAAN', dmf: 'F', warna: '#0d9488' },
  cof: { label: 'Tumpatan komposit', lingkup: 'PERMUKAAN', dmf: 'F', warna: '#2563eb' },
  fis: { label: 'Pit & fissure sealant', lingkup: 'PERMUKAAN', dmf: null, warna: '#16a34a' },
  inl: { label: 'Inlay', lingkup: 'PERMUKAAN', dmf: 'F', warna: '#7c3aed' },
  onl: { label: 'Onlay', lingkup: 'PERMUKAAN', dmf: 'F', warna: '#9333ea' },
  // ---- seluruh gigi ----
  non: { label: 'Tidak diketahui / tidak ada keterangan', lingkup: 'GIGI', dmf: null },
  une: { label: 'Belum erupsi (un-erupted)', lingkup: 'GIGI', dmf: null },
  pre: { label: 'Erupsi sebagian (partial erupt)', lingkup: 'GIGI', dmf: null },
  ano: { label: 'Anomali', lingkup: 'GIGI', dmf: null },
  cfr: { label: 'Fraktur mahkota', lingkup: 'GIGI', dmf: null },
  nvt: { label: 'Gigi non-vital', lingkup: 'GIGI', dmf: null },
  rrx: { label: 'Sisa akar', lingkup: 'GIGI', dmf: 'X' },
  mis: { label: 'Gigi hilang', lingkup: 'GIGI', dmf: 'M' },
  rct: { label: 'Perawatan saluran akar', lingkup: 'GIGI', dmf: null },
  fmc: { label: 'Mahkota logam penuh (full metal crown)', lingkup: 'GIGI', dmf: 'F' },
  poc: { label: 'Mahkota porselen', lingkup: 'GIGI', dmf: 'F' },
  mpc: { label: 'Mahkota metal-porselen', lingkup: 'GIGI', dmf: 'F' },
  gmc: { label: 'Mahkota emas (gold metal crown)', lingkup: 'GIGI', dmf: 'F' },
  ipx: { label: 'Implan', lingkup: 'GIGI', dmf: 'M' },
  meb: { label: 'Jembatan logam (metal bridge)', lingkup: 'GIGI', dmf: 'F' },
  pob: { label: 'Jembatan porselen (porcelain bridge)', lingkup: 'GIGI', dmf: 'F' },
  pon: { label: 'Pontik (gigi tiruan pengganti pada jembatan)', lingkup: 'GIGI', dmf: 'M' },
  abu: { label: 'Abutmen (gigi penyangga)', lingkup: 'GIGI', dmf: 'F' },
  prd: { label: 'Gigi tiruan sebagian lepasan', lingkup: 'GIGI', dmf: 'M' },
  fld: { label: 'Gigi tiruan penuh lepasan', lingkup: 'GIGI', dmf: 'M' },
  acr: { label: 'Gigi tiruan akrilik', lingkup: 'GIGI', dmf: 'M' },
  mig: { label: 'Migrasi', lingkup: 'GIGI', dmf: null },
  rot: { label: 'Rotasi', lingkup: 'GIGI', dmf: null },
};

export const PERMUKAAN = ['M', 'D', 'O', 'I', 'B', 'V', 'P', 'L'];
export const LABEL_PERMUKAAN = { M: 'Mesial', D: 'Distal', O: 'Oklusal', I: 'Insisal', B: 'Bukal', V: 'Vestibular/labial', P: 'Palatal', L: 'Lingual' };

/** Daftar semua nomor gigi yang sah (FDI). */
export const GIGI_TETAP = [1, 2, 3, 4].flatMap((q) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => q * 10 + n));
export const GIGI_SULUNG = [5, 6, 7, 8].flatMap((q) => [1, 2, 3, 4, 5].map((n) => q * 10 + n));
const SEMUA_GIGI = new Set([...GIGI_TETAP, ...GIGI_SULUNG]);

export const isGigiValid = (g) => SEMUA_GIGI.has(Number(g));
export const isSulung = (g) => Math.floor(Number(g) / 10) >= 5;
export const isRahangAtas = (g) => [1, 2, 5, 6].includes(Math.floor(Number(g) / 10));
/** Anterior = insisivus & kaninus (nomor 1–3) pada gigi tetap maupun sulung. */
export const isAnterior = (g) => Number(g) % 10 <= 3;

/** Permukaan yang sah untuk satu gigi. */
export function permukaanGigi(g) {
  const out = ['M', 'D'];
  out.push(isAnterior(g) ? 'I' : 'O');
  out.push(isAnterior(g) ? 'V' : 'B');
  out.push(isRahangAtas(g) ? 'P' : 'L');
  return out;
}

/**
 * Validasi & normalisasi data satu gigi. Mengembalikan pesan galat (string) atau null.
 * @param {{ gigi:number, kondisi?:string|null, permukaan?:Record<string,string>|null }} item
 */
export function validasiGigi(item) {
  const g = Number(item?.gigi);
  if (!isGigiValid(g)) return `Nomor gigi ${item?.gigi} tidak sah (notasi FDI 11–48 / 51–85)`;
  const k = item.kondisi ?? null;
  if (k !== null && k !== 'sou') {
    if (!KONDISI[k]) return `Gigi ${g}: kode kondisi "${k}" tidak dikenal`;
    if (KONDISI[k].lingkup !== 'GIGI') return `Gigi ${g}: kode "${k}" dicatat per permukaan, bukan seluruh gigi`;
  }
  const sah = permukaanGigi(g);
  for (const [p, kode] of Object.entries(item.permukaan ?? {})) {
    if (!PERMUKAAN.includes(p)) return `Gigi ${g}: permukaan "${p}" tidak dikenal`;
    if (!sah.includes(p)) return `Gigi ${g}: permukaan ${LABEL_PERMUKAAN[p]} (${p}) tidak ada pada gigi ini — gunakan ${sah.join('/')}`;
    if (!KONDISI[kode] || KONDISI[kode].lingkup !== 'PERMUKAAN') return `Gigi ${g} permukaan ${p}: kode "${kode}" bukan kode permukaan`;
  }
  // Gigi hilang / belum erupsi tidak punya permukaan untuk dicatat.
  if (['mis', 'une', 'pon', 'ipx', 'prd', 'fld', 'acr'].includes(k) && Object.keys(item.permukaan ?? {}).length) {
    return `Gigi ${g}: kondisi "${k}" tidak boleh disertai catatan permukaan`;
  }
  return null;
}

/** Hapus gigi "sehat" (tanpa kondisi & tanpa permukaan) dan rapikan bentuk data. */
export function normalisasiGigi(list = []) {
  const map = new Map();
  for (const it of list) {
    const permukaan = Object.fromEntries(Object.entries(it.permukaan ?? {}).filter(([, v]) => v && v !== 'sou'));
    const kondisi = it.kondisi && it.kondisi !== 'sou' ? it.kondisi : null;
    const catatan = it.catatan?.trim() || null;
    if (!kondisi && !Object.keys(permukaan).length && !catatan) continue;
    map.set(Number(it.gigi), { gigi: Number(it.gigi), kondisi, permukaan: Object.keys(permukaan).length ? permukaan : null, catatan });
  }
  return [...map.values()].sort((a, b) => a.gigi - b.gigi);
}

/**
 * Hitung DMF-T (gigi tetap) & def-t (gigi sulung). Tiap gigi dihitung SATU kali
 * dengan prioritas D > F > M (gigi bertumpatan yang karies lagi = D).
 *   Gigi tetap : D = karies / sisa akar (kriteria WHO) · M = hilang/diganti · F = tumpatan/mahkota
 *   Gigi sulung: d = karies · e = indikasi ekstraksi (sisa akar) · f = tumpatan/mahkota
 *               Gigi sulung "hilang" TIDAK dihitung (bisa tanggal fisiologis).
 * Sealant (fis), PSA (rct) tanpa tumpatan, fraktur, non-vital tidak dihitung.
 */
export function hitungDmf(list = []) {
  const out = { d_tetap: 0, m_tetap: 0, f_tetap: 0, d_sulung: 0, e_sulung: 0, f_sulung: 0 };
  for (const it of list) {
    if (!isGigiValid(it.gigi)) continue;
    const kats = new Set();
    if (it.kondisi && KONDISI[it.kondisi]?.dmf) kats.add(KONDISI[it.kondisi].dmf);
    for (const kode of Object.values(it.permukaan ?? {})) if (KONDISI[kode]?.dmf) kats.add(KONDISI[kode].dmf);
    if (!kats.size) continue;
    if (isSulung(it.gigi)) {
      if (kats.has('D')) out.d_sulung++;
      else if (kats.has('X')) out.e_sulung++;
      else if (kats.has('F')) out.f_sulung++;
    } else if (kats.has('D') || kats.has('X')) out.d_tetap++;
    else if (kats.has('F')) out.f_tetap++;
    else if (kats.has('M')) out.m_tetap++;
  }
  return { ...out, dmft: out.d_tetap + out.m_tetap + out.f_tetap, deft: out.d_sulung + out.e_sulung + out.f_sulung };
}

/**
 * Saran koding per kondisi (ICD-10 bab K00–K14 / S02.5, ICD-9-CM bab 23–24).
 * Hanya SARAN — dokter gigi/koder tetap memilih kode final.
 */
export const SARAN_KODE = {
  car: [{ icd10: 'K02.1', nama: 'Karies dentin', icd9: '23.2', tindakan: 'Restorasi gigi dengan tumpatan' }, { icd10: 'K02.0', nama: 'Karies email', icd9: '23.2', tindakan: 'Restorasi gigi dengan tumpatan' }],
  nvt: [{ icd10: 'K04.1', nama: 'Nekrosis pulpa', icd9: '23.70', tindakan: 'Perawatan saluran akar' }],
  rrx: [{ icd10: 'K08.3', nama: 'Sisa akar gigi (retained dental root)', icd9: '23.09', tindakan: 'Ekstraksi gigi' }],
  mis: [{ icd10: 'K08.1', nama: 'Kehilangan gigi akibat kecelakaan, ekstraksi, atau penyakit periodontal lokal', icd9: '23.42', tindakan: 'Pemasangan gigi tiruan jembatan cekat (bila direncanakan)' }],
  une: [{ icd10: 'K01.0', nama: 'Gigi tertanam (embedded)', icd9: null, tindakan: null }],
  pre: [{ icd10: 'K00.6', nama: 'Gangguan erupsi gigi', icd9: null, tindakan: null }, { icd10: 'K01.1', nama: 'Gigi impaksi', icd9: '23.19', tindakan: 'Odontektomi / ekstraksi bedah' }],
  ano: [{ icd10: 'K00.2', nama: 'Kelainan ukuran & bentuk gigi', icd9: null, tindakan: null }],
  cfr: [{ icd10: 'S02.5', nama: 'Fraktur gigi', icd9: '23.2', tindakan: 'Restorasi gigi' }],
  rct: [{ icd10: 'K04.0', nama: 'Pulpitis', icd9: '23.70', tindakan: 'Perawatan saluran akar' }],
  fis: [{ icd10: 'Z29.8', nama: 'Tindakan pencegahan lain', icd9: null, tindakan: 'Pit & fissure sealant' }],
};
export const SARAN_SULUNG = { rrx: [{ icd10: 'K08.3', nama: 'Sisa akar gigi sulung', icd9: '23.01', tindakan: 'Ekstraksi gigi sulung' }] };

/** Saran kode untuk sebuah gigi & kondisi (memperhitungkan gigi sulung). */
export function saranKode(gigi, kondisi) {
  if (isSulung(gigi) && SARAN_SULUNG[kondisi]) return SARAN_SULUNG[kondisi];
  return SARAN_KODE[kondisi] ?? [];
}
