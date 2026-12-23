/**
 * Formatter tampilan (Bahasa Indonesia).
 * Tanggal dari backend berbentuk string "YYYY-MM-DD" atau "YYYY-MM-DD HH:mm:ss"
 * (zona waktu RS). Kita parse manual agar tidak bergeser zona waktu.
 */

import { formatTelepon } from "./standar/telepon";

const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const BULAN_SINGKAT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

/** Parse "YYYY-MM-DD[ HH:mm[:ss]]" sebagai waktu lokal. */
export function parseDate(value?: string | Date | null): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;
  // Stempel waktu ISO berzona ("…Z" / "…+07:00", mis. status backup & sinkron wilayah dari
  // toISOString()) → biarkan Date yang mengonversi. Tanpa ini jam UTC dibaca sebagai jam
  // lokal (tampil 7 jam lebih awal & "7 jam lalu" untuk kejadian barusan).
  if (/T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) {
    const z = new Date(value);
    if (!Number.isNaN(z.getTime())) return z;
  }
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 3 November 2026 */
export function tanggal(value?: string | Date | null, fallback = "-") {
  const d = parseDate(value);
  return d ? `${d.getDate()} ${BULAN[d.getMonth()]} ${d.getFullYear()}` : fallback;
}

/** 03 Nov 2026 */
export function tanggalSingkat(value?: string | Date | null, fallback = "-") {
  const d = parseDate(value);
  return d ? `${pad(d.getDate())} ${BULAN_SINGKAT[d.getMonth()]} ${d.getFullYear()}` : fallback;
}

/** Selasa, 3 November 2026 */
export function tanggalHari(value?: string | Date | null, fallback = "-") {
  const d = parseDate(value);
  return d ? `${HARI[d.getDay()]}, ${tanggal(d)}` : fallback;
}

/** 14:05 */
export function jam(value?: string | Date | null, fallback = "-") {
  const d = parseDate(value);
  return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : fallback;
}

/** 03 Nov 2026, 14:05 */
export function tanggalJam(value?: string | Date | null, fallback = "-") {
  const d = parseDate(value);
  return d ? `${tanggalSingkat(d)}, ${jam(d)}` : fallback;
}

/** "5 menit lalu", "2 jam lalu", dst. */
export function relatif(value?: string | Date | null) {
  const d = parseDate(value);
  if (!d) return "-";
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 60) return "baru saja";
  if (diff < 3600) return `${Math.floor(diff / 60)} menit lalu`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} jam lalu`;
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} hari lalu`;
  return tanggalSingkat(d);
}

/** Format untuk <input type="date">: YYYY-MM-DD */
export function toInputDate(d: Date = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Format untuk <input type="datetime-local">: YYYY-MM-DDTHH:mm */
export function toInputDateTime(d: Date = new Date()) {
  return `${toInputDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const rupiahFmt = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
const angkaFmt = new Intl.NumberFormat("id-ID");

/** Rp 150.000 */
export function rupiah(n?: number | string | null) {
  const v = Number(n ?? 0);
  return rupiahFmt.format(Number.isFinite(v) ? v : 0);
}

/** 1.250 */
export function angka(n?: number | string | null, digits = 0) {
  const v = Number(n ?? 0);
  return Number.isFinite(v) ? (digits ? v.toLocaleString("id-ID", { maximumFractionDigits: digits }) : angkaFmt.format(v)) : "0";
}

/** Umur dari tanggal lahir: "34 th 5 bl" */
export function umur(tanggalLahir?: string | null, pada = new Date()) {
  const lahir = parseDate(tanggalLahir);
  if (!lahir) return "-";
  let th = pada.getFullYear() - lahir.getFullYear();
  let bl = pada.getMonth() - lahir.getMonth();
  let hr = pada.getDate() - lahir.getDate();
  if (hr < 0) {
    bl -= 1;
    hr += new Date(pada.getFullYear(), pada.getMonth(), 0).getDate();
  }
  if (bl < 0) {
    th -= 1;
    bl += 12;
  }
  if (th > 0) return `${th} th ${bl} bl`;
  if (bl > 0) return `${bl} bl ${hr} hr`;
  return `${hr} hr`;
}

/** Telepon tampilan lokal: "+6281234567890" → "0812-3456-7890" (database menyimpan E.164 — lihat lib/standar). */
export function telepon(v?: string | null, fallback = "-") {
  return v ? formatTelepon(v) : fallback;
}

/** L → Laki-laki, P → Perempuan */
export const jenisKelamin = (jk?: string | null) => (jk === "L" ? "Laki-laki" : jk === "P" ? "Perempuan" : "-");

/** Inisial nama untuk avatar: "BUDI SANTOSO" → "BS" */
export function inisial(nama?: string | null) {
  if (!nama) return "?";
  const parts = nama.replace(/^(dr|drg|apt|ns|ny|tn|an|by)\.?\s+/i, "").trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

/** Terbilang (untuk kwitansi): 150000 → "seratus lima puluh ribu rupiah" */
export function terbilang(n: number): string {
  const satuan = ["", "satu", "dua", "tiga", "empat", "lima", "enam", "tujuh", "delapan", "sembilan", "sepuluh", "sebelas"];
  const f = (x: number): string => {
    if (x < 12) return satuan[x];
    if (x < 20) return `${f(x - 10)} belas`;
    if (x < 100) return `${f(Math.floor(x / 10))} puluh ${f(x % 10)}`;
    if (x < 200) return `seratus ${f(x - 100)}`;
    if (x < 1000) return `${f(Math.floor(x / 100))} ratus ${f(x % 100)}`;
    if (x < 2000) return `seribu ${f(x - 1000)}`;
    if (x < 1_000_000) return `${f(Math.floor(x / 1000))} ribu ${f(x % 1000)}`;
    if (x < 1_000_000_000) return `${f(Math.floor(x / 1_000_000))} juta ${f(x % 1_000_000)}`;
    if (x < 1_000_000_000_000) return `${f(Math.floor(x / 1_000_000_000))} miliar ${f(x % 1_000_000_000)}`;
    return `${f(Math.floor(x / 1_000_000_000_000))} triliun ${f(x % 1_000_000_000_000)}`;
  };
  const v = Math.floor(Math.abs(n));
  if (v === 0) return "nol rupiah";
  return `${f(v)} rupiah`.replace(/\s+/g, " ").trim();
}
