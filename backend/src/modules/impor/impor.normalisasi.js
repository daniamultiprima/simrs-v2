/**
 * Normalisasi nilai sel berkas impor (fungsi murni — diuji di tests/impor-ekspor.test.js).
 */
import { looksLikeFormula, serialToDate } from '../../core/spreadsheet.js';

/** Pesan baku kolom identitas yang terbaca sebagai angka Excel. */
export const pesanIdentitasAngka = (label) => `Format kolom ${label} sebagai Teks (Excel memotong angka >15 digit / nol di depan)`;

/**
 * Kolom IDENTITAS (NIK, No. KK, NIP, NPWP, No. BPJS, rekening, HP — `kolom.identitas`): nilainya kode, bukan
 * jumlah. Sel ANGKA Excel ('xlsx-angka') hanya presisi 15 digit & membuang nol di depan, sehingga:
 *  - ≥ 15 digit (NIK/No. KK 16 digit, NPWP, NIP ASN 18 digit) → digit terakhir bisa sudah berubah → TOLAK;
 *  - kolom `nolDepan` (No. BPJS 0001…, NPWP 0…, rekening) → nol di depan mungkin hilang → TOLAK;
 *  - notasi ilmiah ("3,20101E+15", dari CSV yang pernah dibuka Excel) → TOLAK.
 * Jumlah/tarif (tipe angka) TIDAK melewati fungsi ini.
 * @returns {string|null} pesan galat
 */
export function cekSelIdentitas(s, format, kolom = {}) {
  const label = kolom.label ?? kolom.key ?? 'identitas';
  if (/^\d+(?:[.,]\d+)?e[+-]?\d+$/i.test(s.replace(/\s/g, ''))) return pesanIdentitasAngka(label);
  if (format !== 'xlsx-angka') return null;
  const digit = s.replace(/^-/, '');
  if (!/^\d+$/.test(digit)) return pesanIdentitasAngka(label);
  if (digit.length >= 15 || kolom.nolDepan) return pesanIdentitasAngka(label);
  return null;
}

/**
 * Normalisasi nilai sel sesuai tipe kolom. Mengembalikan { v } atau { galat }.
 * @param {string} format 'csv' | 'xlsx' | 'xlsx-teks' (sel teks) | 'xlsx-angka' (sel angka)
 * @param {{ key?: string, label?: string, identitas?: boolean, nolDepan?: boolean }} [kolom] definisi kolom
 */
export function normalisasiSel(raw, tipe, format, kolom) {
  let s = String(raw ?? '').replace(/^﻿/, '').trim();
  if (s.startsWith("'")) s = s.slice(1); // penanda teks Excel
  if (s === '') return { v: undefined };
  if (kolom?.identitas) {
    // Templat CSV menulis identitas sebagai ="…" agar Excel menyimpannya teks → buka pembungkusnya.
    const m = /^="([^"]*)"$/.exec(s);
    if (m) s = m[1].trim();
    if (s === '') return { v: undefined };
    const galat = cekSelIdentitas(s, format, kolom);
    if (galat) return { galat };
  }
  if (looksLikeFormula(s)) return { galat: 'Nilai diawali karakter rumus (= + - @) — ditolak demi keamanan' };
  if (tipe === 'angka') {
    let t = s.replace(/^rp\.?\s*/i, '').replace(/\s/g, '');
    // 'xlsx-teks' = sel bertipe teks di .xlsx (templat berformat Teks) → diperlakukan seperti CSV.
    if (format === 'csv' || format === 'xlsx-teks' || /,/.test(t)) {
      // Format Indonesia: 1.250.000,50 → 1250000.50 ; "1.500" (ribuan) → 1500
      if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
      else if (/^-?\d+,\d+$/.test(t)) t = t.replace(',', '.');
      else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
    }
    if (!/^-?\d+(\.\d+)?$/.test(t)) return { galat: `"${s}" bukan angka` };
    return { v: t };
  }
  if (tipe === 'tanggal') {
    let m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?$/))) return { v: `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` };
    if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) return { v: `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` }; // DD/MM/YYYY
    if (/^\d{4,5}(\.\d+)?$/.test(s) && Number(s) > 1 && Number(s) < 80_000) return { v: serialToDate(Number(s)) }; // nomor seri Excel
    return { galat: `Tanggal "${s}" tidak dikenali (pakai YYYY-MM-DD atau DD/MM/YYYY)` };
  }
  if (tipe === 'bool') {
    const t = s.toLowerCase();
    if (['ya', 'y', 'yes', '1', 'true', 'aktif', 'benar'].includes(t)) return { v: 'true' };
    if (['tidak', 't', 'no', 'n', '0', 'false', 'nonaktif', 'salah'].includes(t)) return { v: 'false' };
    return { galat: `"${s}" harus Ya / Tidak` };
  }
  return { v: s };
}
