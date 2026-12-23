/**
 * Klasifikasi kata kunci pencarian pasien (Data Pasien, wizard pendaftaran, daftar kunjungan, picker).
 *
 * Petugas mengetik/menempel nomor apa adanya dari KTP/kartu/HP: "3201-0101-…", "0001 2345 67890",
 * "0812-3456-7890", "+62 812…". Sebelumnya hanya digit murni yang dikenali, sehingga nomor berpemisah
 * jatuh ke pencarian NAMA → "pasien tidak ditemukan" → petugas membuat pasien baru → No. RM ganda.
 *
 * Aturan (setelah spasi . - ( ) dibuang):
 *  - 16 digit            → NIK
 *  - 13 digit            → No. kartu BPJS (juga dicocokkan ke No. HP bila berbentuk nomor seluler 08…)
 *  - nomor seluler       → No. HP (08…, 628…, +628…; 10–14 digit dengan awalan 0) — juga akhiran No. RM bila ≤ 10 digit
 *  - 1–10 digit          → No. RM (akhiran, tanpa nol di depan)
 */
import { cekTelepon } from '../../core/standar/index.js';

/** Buang pemisah umum yang ikut tertempel dari kartu/KTP/HP. */
export const tanpaPemisah = (s) => String(s ?? '').trim().replace(/[\s.\-()]/g, '');

/**
 * Bentuk-bentuk No. HP yang mungkin tersimpan untuk satu nomor seluler (E.164 baku + data lama 0812…/62812…).
 * @returns {string[]|null} null bila bukan nomor seluler Indonesia
 */
export function variasiHp(input) {
  const d = tanpaPemisah(input);
  if (!/^(\+?62|0)8\d{7,12}$/.test(d)) return null;
  const h = cekTelepon(d);
  if (!h.ok || h.jenis !== 'SELULER') return null;
  const nsn = h.e164.slice(3);
  return [h.e164, `0${nsn}`, `62${nsn}`];
}

/**
 * @param {string} s kata kunci (sudah di-trim)
 * @returns {{ jenis: 'NIK'|'BPJS'|'HP'|'RM'|null, angka: string|null, hp: string[]|null }}
 */
export function klasifikasiCari(s) {
  // Tanggal lahir "dd-mm-yyyy" bukan nomor (tanpa pemisah akan terbaca 8 digit No. RM).
  if (/^\d{2}[-/.]\d{2}[-/.]\d{4}$/.test(String(s ?? '').trim())) return { jenis: null, angka: null, hp: null };
  const d = tanpaPemisah(s);
  const angka = /^\d+$/.test(d) ? d : null;
  const hp = variasiHp(d);
  if (angka?.length === 16) return { jenis: 'NIK', angka, hp: null };
  if (angka?.length === 13) return { jenis: 'BPJS', angka, hp };
  if (hp) return { jenis: 'HP', angka, hp };
  if (angka && angka.length <= 10) return { jenis: 'RM', angka, hp: null };
  return { jenis: null, angka, hp: null };
}
