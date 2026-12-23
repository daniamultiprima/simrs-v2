/**
 * Variasi No. RM untuk pencarian dari input pasien/petugas.
 *
 * No. RM disimpan dengan nol di depan sepanjang `pengaturan.sistem.panjang_no_rm` (6–10 digit, bisa
 * diubah RS — RM lama bisa punya panjang berbeda). Pasien sering mengetik tanpa nol di depan
 * ("1234") atau dengan pemisah ("00-00-12-34"). Fungsi ini mengembalikan semua bentuk yang mungkin
 * agar dicocokkan dengan `no_rm IN (?)`. Input non-angka (RM impor lama berhuruf) dikembalikan apa adanya.
 *
 * @param {unknown} input
 * @returns {string[]}
 */
export function variasiNoRm(input) {
  const asli = String(input ?? '').trim();
  const s = asli.replace(/[\s.\-]/g, '');
  if (!/^\d{1,10}$/.test(s)) return asli ? [asli] : [];
  const panjang = [6, 7, 8, 9, 10].filter((n) => n >= s.length);
  return [...new Set([s, ...panjang.map((n) => s.padStart(n, '0'))])];
}
