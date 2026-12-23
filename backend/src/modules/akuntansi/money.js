/**
 * ARITMETIKA UANG — semua perhitungan dalam SEN (bilangan bulat) agar tidak
 * ada galat pembulatan float (0.1 + 0.2 ≠ 0.3). Database memakai DECIMAL(16,2).
 *
 *   const c = toSen(12500.5)          // 1250050
 *   fromSen(c)                         // 12500.5
 *   sumSen([1.1, 2.2])                 // 330  (sen)
 */

/** Rupiah (number/string) → sen (integer). Dibulatkan ke sen terdekat. */
export function toSen(v) {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) throw new Error(`Nilai uang tidak valid: ${v}`);
  return Math.round(n * 100);
}

/** Sen → rupiah (2 desimal). */
export const fromSen = (s) => s / 100;

/** Jumlahkan daftar nilai rupiah, hasil dalam sen. */
export const sumSen = (arr) => arr.reduce((a, v) => a + toSen(v), 0);

/** Bulatkan rupiah ke 2 desimal secara aman. */
export const r2 = (v) => fromSen(toSen(v));

/** Bandingkan dua nilai rupiah (toleransi 0 sen). */
export const sameMoney = (a, b) => toSen(a) === toSen(b);
