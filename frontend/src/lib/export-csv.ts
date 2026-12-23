/**
 * EKSPOR CSV di browser (data yang sudah tampil / sudah difilter di layar).
 * Pasangan exportExcel (lib/export-excel.ts) — memakai definisi kolom yang sama.
 *
 *   await exportCsv({ filename: "kasir-2026-11-04", sheet: { name, columns, rows } });
 *
 * - UTF-8 dengan BOM → huruf é/ü/– terbaca benar saat dibuka di Excel.
 * - Pemisah: argumen `separator`, atau bawaan RS (Format Dokumen & Ekspor → pemisah CSV).
 * - Kolom, format tanggal, desimal koma, & baris identitas mengikuti Format Ekspor RS.
 * - Teks yang diawali = + - @ diberi apostrof (cegah CSV/formula injection).
 */
import { toInputDateTime } from "./format";
import type { ExcelColumn, ExcelSheet } from "./export-excel";
import { saveBlob } from "./download";
import { ambilFormatEkspor, barisKepala, namaBerkas, teksTanggal, terapkanKolom, type FormatEkspor } from "./format-dokumen";

function cell(v: unknown, col: ExcelColumn, sep: string, fx?: FormatEkspor | null): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return !Number.isFinite(v) ? "" : fx?.desimal_csv === "koma" ? String(v).replace(".", ",") : String(v);
  // Date → waktu LOKAL (toISOString = UTC: 00.00–06.59 WIB tercatat "kemarin").
  let s = v instanceof Date ? toInputDateTime(v).replace("T", " ") : String(v);
  if (col.format === "date") s = fx ? teksTanggal(s, fx.format_tanggal) : s.slice(0, 10);
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+([.,]\d+)?$/.test(s)) s = `'${s}`;
  return /["\r\n]/.test(s) || s.includes(sep) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvString(sheet: Pick<ExcelSheet, "columns" | "rows">, sep = ",", fx?: FormatEkspor | null, kepala: string[] = []): string {
  const kosong = { header: "", key: "" };
  const lines = kepala.map((k) => cell(k, kosong, sep));
  if (kepala.length) lines.push("");
  lines.push(sheet.columns.map((c) => cell(c.header, kosong, sep)).join(sep));
  for (const row of sheet.rows) lines.push(sheet.columns.map((c) => cell(row[c.key], c, sep, fx)).join(sep));
  return lines.join("\r\n") + "\r\n";
}

export async function exportCsv({ filename, sheet, separator, kode }: { filename: string; sheet: Pick<ExcelSheet, "columns" | "rows"> & Partial<Pick<ExcelSheet, "title" | "subtitle">>; separator?: "," | ";"; kode?: string }) {
  const fx = await ambilFormatEkspor({ kode, berkas: filename });
  const e = fx?.efektif ?? null;
  const sep = separator ?? e?.pemisah_csv ?? ",";
  const columns = terapkanKolom(sheet.columns, e);
  const judul = e?.judul || sheet.title;
  const kepala = e?.identitas_di_csv ? [judul ?? "", ...barisKepala(fx, { judul, subtitle: sheet.subtitle })].filter(Boolean) : [];
  const blob = new Blob(["﻿", csvString({ columns, rows: sheet.rows }, sep, e, kepala)], { type: "text/csv;charset=utf-8" });
  const nama = fx ? namaBerkas(fx.efektif.nama_berkas, { berkas: filename, modul: fx.kode, judul, kode_rs: fx.rs.kode_rs, rs: fx.rs.nama_singkat || fx.rs.nama, pengguna: fx.pengguna.username }) : filename;
  saveBlob(blob, `${nama.replace(/[^\w.-]+/g, "_")}.csv`);
}
