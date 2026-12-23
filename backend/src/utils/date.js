/**
 * Utilitas tanggal. Semua mengikuti zona waktu server (TZ=Asia/Jakarta).
 */

const pad2 = (n) => String(n).padStart(2, '0');

/** 2026-11-03 */
export function formatDate(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 20261103 */
export function formatDateCompact(d = new Date()) {
  return formatDate(d).replaceAll('-', '');
}

/** 2026-11-03 14:05:09 (format DATETIME MySQL) */
export function formatDateTime(d = new Date()) {
  return `${formatDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** Angka 1–12 → Romawi (I … XII). */
export function romawi(n) {
  const map = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  return map[n - 1] ?? String(n);
}

/**
 * Hitung umur detail dari tanggal lahir (string YYYY-MM-DD).
 * @returns {{ tahun:number, bulan:number, hari:number, teks:string }}
 */
export function hitungUmur(tanggalLahir, pada = new Date()) {
  const lahir = new Date(`${tanggalLahir}T00:00:00`);
  let tahun = pada.getFullYear() - lahir.getFullYear();
  let bulan = pada.getMonth() - lahir.getMonth();
  let hari = pada.getDate() - lahir.getDate();
  if (hari < 0) {
    bulan -= 1;
    hari += new Date(pada.getFullYear(), pada.getMonth(), 0).getDate();
  }
  if (bulan < 0) {
    tahun -= 1;
    bulan += 12;
  }
  const teks = tahun > 0 ? `${tahun} th ${bulan} bl` : bulan > 0 ? `${bulan} bl ${hari} hr` : `${hari} hr`;
  return { tahun, bulan, hari, teks };
}

/** Hari ISO: Senin=1 … Minggu=7 */
export function hariIso(d = new Date()) {
  const day = d.getDay();
  return day === 0 ? 7 : day;
}

/** Validasi string YYYY-MM-DD. */
export function isDateString(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
}
