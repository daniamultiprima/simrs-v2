/**
 * KLASIFIKASI KETERGANTUNGAN PASIEN & KEBUTUHAN TENAGA PERAWAT (DOUGLAS) — fungsi MURNI (diuji).
 *
 * Instrumen: kriteria tingkat ketergantungan Douglas (1984) yang disusun menurut tingkat perawatan
 * diri (self-care) Orem — tiga sistem keperawatan:
 *   MINIMAL  ≈ supportive-educative  (pasien mampu merawat diri, perawat mengawasi/mengedukasi)
 *   PARSIAL  ≈ partly compensatory   (sebagian kebutuhan perawatan diri dibantu perawat)
 *   TOTAL    ≈ wholly compensatory   (seluruh kebutuhan perawatan diri dipenuhi perawat)
 * Butir kriteria mengikuti uraian yang lazim dipakai pada pedoman ketenagaan keperawatan RS di
 * Indonesia (minimal care 1–2 jam/24 jam, partial care 3–4 jam/24 jam, total care 5–6 jam/24 jam).
 *
 * ATURAN PENETAPAN KATEGORI (tertulis agar dapat diaudit):
 *   1. Perawat mencentang setiap kriteria yang terpenuhi pada shift itu (minimal satu).
 *   2. Kategori = kelompok dengan JUMLAH kriteria terpenuhi terbanyak.
 *   3. Bila seri, dipilih kategori dengan ketergantungan LEBIH TINGGI (prinsip keselamatan —
 *      kebutuhan tenaga tidak diperkirakan terlalu rendah).
 *
 * KEBUTUHAN PERAWAT per ruang per shift (Douglas) = ⌈ Σ koefisien kategori pasien pada periode itu ⌉.
 * Koefisien: MINIMAL 0,17/0,14/0,07 · PARSIAL 0,27/0,15/0,10 · TOTAL 0,36/0,30/0,20 (pagi/siang/malam).
 * Rumus ini adalah kebutuhan perawat pelaksana yang HADIR pada shift itu (belum termasuk kepala
 * ruangan & cadangan libur/cuti yang dihitung pada perencanaan tahunan).
 */

export const KATEGORI = Object.freeze(['MINIMAL', 'PARSIAL', 'TOTAL']);
export const PERIODE = Object.freeze(['PAGI', 'SIANG', 'MALAM']);

export const LABEL_KATEGORI = Object.freeze({
  MINIMAL: 'Minimal care (perawatan mandiri)',
  PARSIAL: 'Partial care (perawatan sebagian)',
  TOTAL: 'Total care (perawatan total)',
});

/** Koefisien Douglas (jam perawat ekuivalen per pasien per shift, dinyatakan dalam rasio perawat). */
export const KOEFISIEN_DOUGLAS = Object.freeze({
  MINIMAL: Object.freeze({ PAGI: 0.17, SIANG: 0.14, MALAM: 0.07 }),
  PARSIAL: Object.freeze({ PAGI: 0.27, SIANG: 0.15, MALAM: 0.1 }),
  TOTAL: Object.freeze({ PAGI: 0.36, SIANG: 0.3, MALAM: 0.2 }),
});

/** Kriteria instrumen (kode stabil — disimpan di ketergantungan_pasien.kriteria). */
export const KRITERIA = Object.freeze([
  { kode: 'M1', kategori: 'MINIMAL', teks: 'Kebersihan diri, mandi, dan ganti pakaian dilakukan sendiri' },
  { kode: 'M2', kategori: 'MINIMAL', teks: 'Makan dan minum dilakukan sendiri' },
  { kode: 'M3', kategori: 'MINIMAL', teks: 'Ambulasi (berjalan/berpindah) mandiri atau dengan pengawasan' },
  { kode: 'M4', kategori: 'MINIMAL', teks: 'Observasi tanda vital cukup sekali tiap shift' },
  { kode: 'M5', kategori: 'MINIMAL', teks: 'Pengobatan minimal dan status psikologis stabil' },
  { kode: 'M6', kategori: 'MINIMAL', teks: 'Persiapan prosedur/pengobatan sederhana (edukasi & pengawasan)' },
  { kode: 'P1', kategori: 'PARSIAL', teks: 'Kebersihan diri serta makan dan minum perlu dibantu' },
  { kode: 'P2', kategori: 'PARSIAL', teks: 'Observasi tanda vital tiap 4 jam' },
  { kode: 'P3', kategori: 'PARSIAL', teks: 'Ambulasi dibantu; pengobatan lebih dari satu kali per shift' },
  { kode: 'P4', kategori: 'PARSIAL', teks: 'Terpasang kateter urine; asupan & keluaran cairan dicatat' },
  { kode: 'P5', kategori: 'PARSIAL', teks: 'Terpasang infus; persiapan pengobatan memerlukan prosedur' },
  { kode: 'T1', kategori: 'TOTAL', teks: 'Seluruh kebutuhan perawatan diri dibantu perawat' },
  { kode: 'T2', kategori: 'TOTAL', teks: 'Perubahan posisi (alih baring) tiap 2 jam' },
  { kode: 'T3', kategori: 'TOTAL', teks: 'Observasi tanda vital tiap 2 jam atau lebih sering' },
  { kode: 'T4', kategori: 'TOTAL', teks: 'Makan melalui selang (NGT/OGT/gastrostomi)' },
  { kode: 'T5', kategori: 'TOTAL', teks: 'Terapi intravena kontinu / pompa infus / obat titrasi' },
  { kode: 'T6', kategori: 'TOTAL', teks: 'Memerlukan pengisapan lendir (suction) / jalan napas buatan' },
  { kode: 'T7', kategori: 'TOTAL', teks: 'Gelisah, disorientasi, atau penurunan kesadaran' },
]);

const PETA = new Map(KRITERIA.map((k) => [k.kode, k]));
const URUT = { MINIMAL: 1, PARSIAL: 2, TOTAL: 3 };

/**
 * Tetapkan kategori dari daftar kode kriteria yang terpenuhi.
 * @param {string[]} kode
 * @returns {{ kategori:'MINIMAL'|'PARSIAL'|'TOTAL', jumlah:{MINIMAL:number,PARSIAL:number,TOTAL:number}, kriteria:string[] }}
 * @throws {Error} bila kosong atau ada kode tidak dikenal (pesan Bahasa Indonesia; pemanggil → 422)
 */
export function klasifikasi(kode) {
  const unik = [...new Set((kode ?? []).map((k) => String(k).trim().toUpperCase()))];
  if (!unik.length) throw new Error('Centang minimal satu kriteria');
  const asing = unik.filter((k) => !PETA.has(k));
  if (asing.length) throw new Error(`Kriteria tidak dikenal: ${asing.join(', ')}`);
  const jumlah = { MINIMAL: 0, PARSIAL: 0, TOTAL: 0 };
  for (const k of unik) jumlah[PETA.get(k).kategori] += 1;
  let kategori = 'MINIMAL';
  for (const kat of KATEGORI) {
    if (jumlah[kat] > jumlah[kategori] || (jumlah[kat] === jumlah[kategori] && URUT[kat] > URUT[kategori])) kategori = kat;
  }
  // Kategori terpilih harus punya minimal satu kriteria (mis. hanya kriteria PARSIAL dicentang → PARSIAL).
  if (jumlah[kategori] === 0) kategori = KATEGORI.find((k) => jumlah[k] > 0);
  return { kategori, jumlah, kriteria: unik.sort((a, b) => KRITERIA.findIndex((x) => x.kode === a) - KRITERIA.findIndex((x) => x.kode === b)) };
}

const bulat2 = (n) => Math.round(n * 100) / 100;

/**
 * Kebutuhan perawat satu ruang untuk satu periode.
 * @param {{ MINIMAL?:number, PARSIAL?:number, TOTAL?:number }} jumlahPasien jumlah pasien per kategori
 * @param {'PAGI'|'SIANG'|'MALAM'} periode
 * @returns {{ jam_perawat:number, kebutuhan:number }} jam_perawat = Σ koefisien (2 desimal), kebutuhan = dibulatkan ke atas
 */
export function kebutuhanDouglas(jumlahPasien, periode) {
  if (!PERIODE.includes(periode)) throw new Error(`Periode tidak dikenal: ${periode}`);
  let total = 0;
  for (const kat of KATEGORI) {
    const n = Number(jumlahPasien?.[kat] ?? 0);
    if (!Number.isFinite(n) || n < 0) throw new Error('Jumlah pasien tidak valid');
    total += n * KOEFISIEN_DOUGLAS[kat][periode];
  }
  const jam = bulat2(total);
  // Pembulatan ke atas dilakukan pada nilai yang sudah dibulatkan 2 desimal agar derau float
  // (mis. 3 × 0,17 + … = 1,0000000002) tidak menambah satu perawat.
  return { jam_perawat: jam, kebutuhan: Math.max(0, Math.ceil(jam - 1e-9)) };
}

/**
 * Bandingkan kebutuhan dengan jumlah perawat terjadwal.
 * @returns {{ selisih:number, status:'KURANG'|'SESUAI'|'LEBIH' }} selisih = terjadwal − kebutuhan (pemanggil dapat menandai BELUM_LENGKAP bila ada pasien belum dinilai)
 */
export function bandingkanJadwal(kebutuhan, terjadwal) {
  const selisih = Number(terjadwal) - Number(kebutuhan);
  return { selisih, status: selisih < 0 ? 'KURANG' : selisih > 0 ? 'LEBIH' : 'SESUAI' };
}
