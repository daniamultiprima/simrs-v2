/**
 * BERKAS ACCURATE — tulis (ekspor) & baca (impor) Excel/CSV di browser.
 *
 * Ekspor sengaja TIDAK memakai lib/export-excel (yang menambah judul, identitas RS & baris total): templat impor
 * Accurate mewajibkan judul kolom di BARIS 1 dan data mulai baris 2, tanpa baris lain. Tanggal ditulis sebagai TEKS
 * (format dari pengaturan) agar tidak bergeser oleh lokal Excel; nilai uang sebagai angka.
 */
import { saveBlob } from "@/lib/download";
import { muatExcelJS } from "@/lib/exceljs";

export type Sel = string | number | null;

/** Tulis satu berkas .xlsx: baris 1 = judul kolom. */
export async function tulisXlsx(kolom: string[], baris: Sel[][], nama: string) {
  const ExcelJS = await muatExcelJS();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Jurnal Umum");
  ws.addRow(kolom);
  ws.getRow(1).font = { bold: true };
  for (const b of baris) {
    const r = ws.addRow(b.map((v) => (v === null || v === undefined ? null : v)));
    // Sel teks dipaksa bertipe teks (No. bukti / No. akun berawalan nol tidak hilang, tanggal tidak dikonversi).
    r.eachCell((c, i) => {
      if (typeof b[i - 1] === "string") c.numFmt = "@";
    });
  }
  ws.columns.forEach((c, i) => {
    const panjang = Math.max(kolom[i]?.length ?? 8, ...baris.slice(0, 200).map((b) => String(b[i] ?? "").length));
    c.width = Math.min(60, Math.max(10, panjang + 2));
  });
  const buf = await wb.xlsx.writeBuffer();
  saveBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), nama.endsWith(".xlsx") ? nama : `${nama}.xlsx`);
}

/** Tulis CSV (UTF-8 BOM agar Excel membaca huruf dengan benar). */
export function tulisCsv(kolom: string[], baris: Sel[][], nama: string, pemisah: "," | ";" = ";", desimal: "." | "," = ",") {
  const sel = (v: Sel) => {
    if (v === null || v === undefined) return "";
    if (typeof v === "number") {
      const t = String(v);
      return desimal === "," ? t.replace(".", ",") : t;
    }
    // Cegah teks dibaca sebagai rumus saat CSV dibuka di Excel (= + @); minus dibiarkan (nilai/keterangan sah).
    const s = /^[=+@]/.test(v) ? `'${v}` : v;
    return /["\n\r]/.test(s) || s.includes(pemisah) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const isi = [kolom, ...baris].map((b) => b.map(sel).join(pemisah)).join("\r\n");
  saveBlob(new Blob([`﻿${isi}`], { type: "text/csv;charset=utf-8" }), nama.endsWith(".csv") ? nama : `${nama}.csv`);
}

// ---------------------------------------------------------------------------
// Baca berkas
// ---------------------------------------------------------------------------
export type NilaiSel = string | number | Date | null;

/** Nilai sel exceljs → primitif (rumus → hasilnya, teks kaya → teks, tautan → teks). */
function primitif(v: unknown): NilaiSel {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" || typeof v === "number" || v instanceof Date) return v;
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("result" in o) return primitif(o.result);
    if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join("");
    if ("text" in o) return primitif(o.text);
    if ("error" in o) return null;
  }
  return String(v);
}

/** Parser CSV (RFC 4180) dengan deteksi pemisah , ; atau tab. */
export function parseCsv(teks: string): string[][] {
  const t = teks.replace(/^﻿/, "");
  const baris1 = t.split(/\r?\n/, 1)[0] ?? "";
  const hitung = (c: string) => baris1.split(c).length;
  const pemisah = [";", ",", "\t"].sort((a, b) => hitung(b) - hitung(a))[0];
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let kutip = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (kutip) {
      if (c === '"') {
        if (t[i + 1] === '"') { cell += '"'; i++; } else kutip = false;
      } else cell += c;
    } else if (c === '"') kutip = true;
    else if (c === pemisah) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && t[i + 1] === "\n") i++;
      row.push(cell); out.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); out.push(row); }
  return out;
}

/** Baca lembar pertama .xlsx atau .csv → matriks sel. */
export async function bacaBerkas(file: File): Promise<NilaiSel[][]> {
  if (/\.(csv|txt)$/i.test(file.name)) return parseCsv(await file.text());
  if (!/\.xlsx$/i.test(file.name)) throw new Error("Format berkas harus .xlsx atau .csv (simpan .xls lama sebagai .xlsx dulu)");
  const ExcelJS = await muatExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  if (!ws) throw new Error("Berkas tidak memiliki lembar kerja");
  const out: NilaiSel[][] = [];
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    const vals = (row.values as unknown[]).slice(1).map(primitif);
    out[n - 1] = vals;
  });
  return Array.from(out, (r) => r ?? []);
}

// ---------------------------------------------------------------------------
// Normalisasi baris impor
// ---------------------------------------------------------------------------
export type FormatTgl = "DD/MM/YYYY" | "MM/DD/YYYY" | "YYYY-MM-DD";
export type ModeNilai = "dk" | "bertanda" | "tipe";
export type PetaKolom = {
  no_bukti: number; tanggal: number; no_akun: number;
  debit: number; kredit: number; nilai: number; tipe: number;
  keterangan: number; catatan: number;
};
export type OpsiImpor = { barisJudul: number; peta: PetaKolom; mode: ModeNilai; formatTgl: FormatTgl; desimal: "," | "."; isiKeBawah: boolean };
export type BarisImpor = { no_bukti: string; tanggal: string; no_akun: string; debit: number; kredit: number; keterangan?: string | null; catatan?: string | null; baris_berkas: number };

const pad = (n: number) => String(n).padStart(2, "0");
const isoSah = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
};

/** Tanggal sel → "YYYY-MM-DD" (null bila tidak sah). Date dari exceljs berbasis UTC. Angka = serial Excel. */
export function tanggalSel(v: NilaiSel, fmt: FormatTgl): string | null {
  if (v === null || v === "") return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : isoSah(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  if (typeof v === "number") {
    if (v < 1 || v > 100000) return null;
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
    return isoSah(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = v.trim().split(/[ T]/)[0];
  const m = s.match(/^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})$/);
  if (!m) return null;
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (m[1].length === 4) return isoSah(a, b, c);
  if (m[3].length !== 4) return null;
  return fmt === "MM/DD/YYYY" ? isoSah(c, a, b) : isoSah(c, b, a);
}

/** Angka sel → number (null bila bukan angka). Teks memakai pemisah desimal pilihan; (1.000) = negatif. */
export function angkaSel(v: NilaiSel, desimal: "," | "."): number | null {
  if (v === null || v === "") return 0;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v instanceof Date) return null;
  let s = v.trim().replace(/\s|Rp/gi, "");
  if (!s || s === "-") return 0;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  s = desimal === "," ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return neg ? -n : n;
}

const teks = (v: NilaiSel) => (v === null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v)).trim();

/** Tebak baris judul & kolom dari nama judul yang lazim di Accurate. */
export function tebakPeta(data: NilaiSel[][]): { barisJudul: number; peta: PetaKolom; mode: ModeNilai } {
  let barisJudul = 0;
  for (let i = 0; i < Math.min(20, data.length); i++) {
    const t = (data[i] ?? []).map((c) => teks(c).toLowerCase()).join("|");
    if (/akun|account/.test(t) && /(bukti|nomor|no\.|number|voucher)/.test(t)) { barisJudul = i; break; }
  }
  const judul = (data[barisJudul] ?? []).map((c) => teks(c).toLowerCase());
  const cari = (...re: RegExp[]) => {
    for (const r of re) { const i = judul.findIndex((j) => r.test(j)); if (i >= 0) return i; }
    return -1;
  };
  const peta: PetaKolom = {
    no_bukti: cari(/bukti/, /^no(mor|\.)?\s*(jurnal|voucher|transaksi)/, /number/, /^nomor$/),
    tanggal: cari(/tanggal/, /^tgl/, /date/),
    no_akun: cari(/^no\.?\s*akun|nomor akun|kode akun|account no/, /akun/),
    debit: cari(/^debit|^debet/),
    kredit: cari(/^kredit|^credit/),
    nilai: cari(/^nilai|^jumlah|amount/),
    tipe: cari(/^tipe|^jenis|^d\/k|type/),
    keterangan: cari(/keterangan|deskripsi|description|uraian/),
    catatan: cari(/catatan|memo|note/),
  };
  if (peta.catatan === peta.keterangan) peta.catatan = -1;
  const mode: ModeNilai = peta.debit >= 0 && peta.kredit >= 0 ? "dk" : peta.tipe >= 0 ? "tipe" : "bertanda";
  return { barisJudul, peta, mode };
}

/** Matriks berkas → baris impor ternormalisasi + galat per baris berkas. */
export function normalisasi(data: NilaiSel[][], o: OpsiImpor): { baris: BarisImpor[]; galat: string[]; dilewati: number } {
  const { peta } = o;
  const ambil = (r: NilaiSel[], i: number) => (i >= 0 ? r[i] ?? null : null);
  const out: BarisImpor[] = [];
  const galat: string[] = [];
  let dilewati = 0;
  let akhir = { no_bukti: "", tanggal: null as NilaiSel, keterangan: "" };
  for (let i = o.barisJudul + 1; i < data.length; i++) {
    const r = data[i] ?? [];
    const no = i + 1;
    const akun = teks(ambil(r, peta.no_akun));
    let nb = teks(ambil(r, peta.no_bukti));
    let tg: NilaiSel = ambil(r, peta.tanggal);
    let ket = teks(ambil(r, peta.keterangan));
    // Laporan Accurate sering hanya menulis No. bukti/tanggal/keterangan di baris pertama satu bukti.
    if (o.isiKeBawah && akhir.no_bukti && (!nb || nb === akhir.no_bukti)) {
      nb = akhir.no_bukti;
      if (tg === null || tg === "") tg = akhir.tanggal;
      if (!ket) ket = akhir.keterangan;
    }
    if (nb && nb !== akhir.no_bukti) akhir = { no_bukti: nb, tanggal: tg, keterangan: ket };
    else if (nb) { if (!(tg === null || tg === "")) akhir.tanggal = tg; if (ket) akhir.keterangan = ket; }
    if (!akun) { if (r.some((c) => teks(c))) dilewati++; continue; } // baris kosong / subtotal / judul kelompok
    if (!nb) { galat.push(`Baris ${no}: No. bukti kosong`); continue; }
    const tanggal = tanggalSel(tg, o.formatTgl);
    if (!tanggal) { galat.push(`Baris ${no}: tanggal "${teks(tg)}" tidak terbaca (format ${o.formatTgl})`); continue; }
    let debit = 0;
    let kredit = 0;
    if (o.mode === "dk") {
      const d = angkaSel(ambil(r, peta.debit), o.desimal);
      const k = angkaSel(ambil(r, peta.kredit), o.desimal);
      if (d === null || k === null) { galat.push(`Baris ${no}: debit/kredit bukan angka`); continue; }
      // Nilai negatif di kolom debit = kredit (dan sebaliknya).
      debit = (d > 0 ? d : 0) + (k < 0 ? -k : 0);
      kredit = (k > 0 ? k : 0) + (d < 0 ? -d : 0);
    } else if (o.mode === "bertanda") {
      const n = angkaSel(ambil(r, peta.nilai), o.desimal);
      if (n === null) { galat.push(`Baris ${no}: nilai bukan angka`); continue; }
      debit = n > 0 ? n : 0;
      kredit = n < 0 ? -n : 0;
    } else {
      const n = angkaSel(ambil(r, peta.nilai), o.desimal);
      const t = teks(ambil(r, peta.tipe)).toLowerCase();
      if (n === null) { galat.push(`Baris ${no}: nilai bukan angka`); continue; }
      const isD = /^(d|db|dr|debit|debet)$/.test(t);
      const isK = /^(k|c|cr|kr|kredit|credit)$/.test(t);
      if (!isD && !isK) { galat.push(`Baris ${no}: tipe "${t}" bukan Debit/Kredit`); continue; }
      const abs = Math.abs(n);
      const sisiD = isD === n >= 0;
      debit = sisiD ? abs : 0;
      kredit = sisiD ? 0 : abs;
    }
    const bulat = (x: number) => Math.round(x * 100) / 100;
    out.push({ no_bukti: nb.slice(0, 60), tanggal, no_akun: akun.slice(0, 30), debit: bulat(debit), kredit: bulat(kredit), keterangan: ket ? ket.slice(0, 255) : null, catatan: peta.catatan >= 0 ? teks(ambil(r, peta.catatan)).slice(0, 255) || null : null, baris_berkas: no });
  }
  return { baris: out, galat, dilewati };
}
