/**
 * PSEUDONIMISASI TEKS KLINIS SEBELUM DIKIRIM KE PENYEDIA AI (fungsi murni — diuji tanpa DB).
 *
 * Dasar: UU 27/2022 Ps. 16 (prinsip pemrosesan terbatas & spesifik), PP 33/2026 (minimisasi &
 * pseudonimisasi data pribadi spesifik). Prinsip berlapis:
 *  1. Prompt DIBANGUN hanya dari kolom klinis (umur, jenis kelamin, keluhan, S/O/A/P, diagnosis,
 *     tindakan, hasil penunjang, obat) — kolom identitas (nama, NIK, No. RM, No. BPJS, alamat, telepon,
 *     email, tanggal lahir) tidak pernah dimasukkan.
 *  2. Teks bebas (CPPT/transkrip bisa memuat nama/NIK yang diucapkan/ditulis) DISAMARKAN: nilai identitas
 *     pasien yang diketahui (persis) + nama nakes kunjungan + pola umum (16 digit NIK, 13 digit kartu,
 *     telepon, email, No. RM) diganti penanda [PASIEN], [NIK], dst.
 *  3. Sebelum dikirim, cekBocor() memastikan tidak ada lagi nilai identitas yang tersisa; bila ada,
 *     panggilan DIBATALKAN (gagal aman).
 */

const GELAR = new Set(['tn', 'ny', 'nn', 'an', 'by', 'bayi', 'ibu', 'bapak', 'sdr', 'sdri', 'bin', 'binti', 'dr', 'drg', 'ns', 'apt', 'spa', 'sp', 'mr', 'mrs', 'ms', 'nyonya', 'tuan', 'nona']);

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hanyaDigit = (v) => String(v ?? '').replace(/\D/g, '');

/** Token nama yang cukup khas untuk disamarkan (≥ 3 huruf, bukan gelar/sapaan). */
export function tokenNama(nama) {
  return [...new Set(String(nama ?? '')
    .normalize('NFKC')
    .split(/[^\p{L}']+/u)
    .map((t) => t.replace(/'/g, '').trim())
    .filter((t) => t.length >= 3 && !GELAR.has(t.toLowerCase())))];
}

/** Variasi penulisan tanggal (YYYY-MM-DD → DD-MM-YYYY, DD/MM/YYYY). */
function variasiTanggal(tgl) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(tgl ?? ''));
  if (!m) return [];
  const [, y, mo, d] = m;
  return [`${y}-${mo}-${d}`, `${d}-${mo}-${y}`, `${d}/${mo}/${y}`, `${d}.${mo}.${y}`];
}

/**
 * @typedef {{ nama?:string|null, nik?:string|null, no_rm?:string|null, no_bpjs?:string|null, no_hp?:string|null,
 *   email?:string|null, alamat?:string|null, tanggal_lahir?:string|null, nama_lain?:Array<string|null> }} Identitas
 *   nama_lain = nama orang lain yang perlu disamarkan (nakes kunjungan, keluarga, penanggung jawab).
 */

/**
 * Samarkan teks bebas.
 * @param {string} teks
 * @param {Identitas} identitas
 */
export function samarkanTeks(teks, identitas = {}) {
  let s = String(teks ?? '');
  if (!s) return s;
  const ganti = (re, label) => {
    s = s.replace(re, label);
  };
  // 1) Nilai identitas persis (angka dicocokkan juga bila ditulis dengan spasi/titik/strip di antaranya).
  const angkaPersis = [
    [identitas.nik, '[NIK]'],
    [identitas.no_bpjs, '[NO_KARTU]'],
    [identitas.no_rm, '[NO_RM]'],
    [identitas.no_hp, '[TELEPON]'],
  ];
  for (const [nilai, label] of angkaPersis) {
    const d = hanyaDigit(nilai);
    if (d.length >= 4) ganti(new RegExp(`(?<!\\d)${d.split('').join('[\\s.\\-]?')}(?!\\d)`, 'g'), label);
  }
  // No. RM / No. kartu yang memuat huruf (format lokal RS) — dicocokkan persis.
  for (const [nilai, label] of [[identitas.no_rm, '[NO_RM]'], [identitas.no_bpjs, '[NO_KARTU]']]) {
    const v = String(nilai ?? '').trim();
    if (v.length >= 4 && /\D/.test(v)) ganti(new RegExp(`(?<![\\p{L}\\d])${escapeRe(v)}(?![\\p{L}\\d])`, 'giu'), label);
  }
  if (identitas.email && String(identitas.email).includes('@')) ganti(new RegExp(escapeRe(String(identitas.email)), 'gi'), '[EMAIL]');
  for (const t of variasiTanggal(identitas.tanggal_lahir)) ganti(new RegExp(escapeRe(t), 'g'), '[TGL_LAHIR]');
  const alamat = String(identitas.alamat ?? '').trim();
  if (alamat.length >= 6) ganti(new RegExp(escapeRe(alamat), 'gi'), '[ALAMAT]');

  // 2) Nama pasien (utuh lalu per token) & nama orang lain yang diketahui.
  const namaPasien = String(identitas.nama ?? '').trim();
  if (namaPasien.length >= 3) ganti(new RegExp(escapeRe(namaPasien), 'gi'), '[PASIEN]');
  for (const t of tokenNama(namaPasien)) ganti(new RegExp(`(?<![\\p{L}])${escapeRe(t)}(?![\\p{L}])`, 'giu'), '[PASIEN]');
  for (const lain of identitas.nama_lain ?? []) {
    const n = String(lain ?? '').trim();
    if (n.length >= 3) ganti(new RegExp(escapeRe(n), 'gi'), '[NAKES]');
    for (const t of tokenNama(n)) ganti(new RegExp(`(?<![\\p{L}])${escapeRe(t)}(?![\\p{L}])`, 'giu'), '[NAKES]');
  }

  // 3) Pola umum (identitas pihak lain yang tidak diketahui sebelumnya).
  ganti(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[EMAIL]');
  ganti(/(?<!\d)\d{16}(?!\d)/g, '[NIK]');
  ganti(/(?<!\d)\d{13}(?!\d)/g, '[NO_KARTU]');
  ganti(/(?<![\d+])(\+62|62|0)8\d{1,2}[\s.-]?\d{3,4}[\s.-]?\d{3,5}(?!\d)/g, '[TELEPON]');
  ganti(/\b(no\.?\s*(rm|rekam medis|mr)\s*[:.]?\s*)\d{3,12}\b/gi, '$1[NO_RM]');
  ganti(/\b(nik|ktp)\s*[:.]?\s*\d{6,16}\b/gi, '$1 [NIK]');
  ganti(/(?<!\d)\d{10,}(?!\d)/g, '[NOMOR]');
  return s;
}

/**
 * Periksa apakah nilai identitas masih ada di teks (gagal aman sebelum dikirim).
 * @returns {string[]} daftar jenis identitas yang bocor
 */
export function cekBocor(teks, identitas = {}) {
  const s = String(teks ?? '');
  const sDigit = s.replace(/[\s.-]/g, '');
  const bocor = [];
  for (const [k, label] of [['nik', 'NIK'], ['no_bpjs', 'No. kartu'], ['no_rm', 'No. RM'], ['no_hp', 'Telepon']]) {
    const d = hanyaDigit(identitas[k]);
    if (d.length >= 4 && new RegExp(`(?<!\\d)${d}(?!\\d)`).test(sDigit)) bocor.push(label);
  }
  for (const k of ['no_rm', 'no_bpjs']) {
    const v = String(identitas[k] ?? '').trim();
    if (v.length >= 4 && /\D/.test(v) && s.toLowerCase().includes(v.toLowerCase())) bocor.push(k === 'no_rm' ? 'No. RM' : 'No. kartu');
  }
  for (const t of tokenNama(identitas.nama)) if (new RegExp(`(?<![\\p{L}])${escapeRe(t)}(?![\\p{L}])`, 'iu').test(s)) bocor.push('Nama');
  if (identitas.email && s.toLowerCase().includes(String(identitas.email).toLowerCase())) bocor.push('Email');
  const alamat = String(identitas.alamat ?? '').trim();
  if (alamat.length >= 6 && s.toLowerCase().includes(alamat.toLowerCase())) bocor.push('Alamat');
  return [...new Set(bocor)];
}

/** Umur ringkas untuk prompt (tanpa tanggal lahir). */
export function umurRingkas(umur) {
  if (!umur) return 'tidak diketahui';
  if (Number(umur.tahun) >= 1) return `${umur.tahun} tahun`;
  if (Number(umur.bulan) >= 1) return `${umur.bulan} bulan`;
  return `${Number(umur.hari) || 0} hari`;
}

/**
 * Ambil objek JSON pertama dari keluaran model (boleh dibungkus ```json … ``` atau teks lain).
 * @returns {object|null}
 */
export function parseJsonLonggar(teks) {
  const s = String(teks ?? '').trim();
  const kandidat = [];
  const pagar = /```(?:json)?\s*([\s\S]*?)```/i.exec(s);
  if (pagar) kandidat.push(pagar[1]);
  kandidat.push(s);
  const awal = s.indexOf('{');
  const akhir = s.lastIndexOf('}');
  if (awal >= 0 && akhir > awal) kandidat.push(s.slice(awal, akhir + 1));
  for (const k of kandidat) {
    try {
      const v = JSON.parse(k);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch {
      // coba kandidat berikutnya
    }
  }
  return null;
}
