/**
 * EKSPOR KE EXCEL (.xlsx) langsung di browser — exceljs (MIT), dimuat saat dipakai.
 *
 *   await exportExcel({
 *     filename: "laporan-kunjungan-nov-2026",
 *     kode: "laporan-kunjungan",            // opsional — bila kosong dikenali dari awalan nama berkas
 *     sheets: [{
 *       name: "Kunjungan",
 *       title: "Laporan Kunjungan Pasien", subtitle: "1–30 November 2026",
 *       columns: [
 *         { header: "Tanggal", key: "tanggal", width: 14, format: "date" },
 *         { header: "Pendapatan", key: "total", width: 16, format: "rupiah" },
 *       ],
 *       rows,
 *     }],
 *   });
 *
 * Hasil: baris judul, header berwarna brand RS, baris header dibekukan, filter otomatis,
 * format angka Indonesia (Rp, tanggal dd-mm-yyyy, persen), dan baris total untuk kolom angka.
 *
 * FORMAT per RS (Pengaturan → Format Dokumen & Ekspor; lib/format-dokumen.ts): pola nama berkas,
 * judul & nama sheet, baris identitas RS / dicetak oleh / baris tambahan, susunan & judul kolom,
 * format tanggal/angka/rupiah, bekukan header, lebar kolom otomatis, filter, & baris total.
 */
import { muatExcelJS } from "./exceljs";
import { saveBlob } from "./download";
import { FORMAT_RUPIAH_EXCEL, FORMAT_TANGGAL_EXCEL, ambilFormatEkspor, barisKepala, ingatKolomEkspor, namaBerkas, terapkanKolom, type EksporEfektif } from "./format-dokumen";

export type ExcelColumn = { header: string; key: string; width?: number; format?: "text" | "number" | "rupiah" | "date" | "percent" };
export type ExcelSheet = {
  name: string;
  title?: string;
  subtitle?: string;
  columns: ExcelColumn[];
  rows: Record<string, unknown>[];
  /** Jangan tambahkan baris TOTAL otomatis (mis. laporan RL yang sudah punya baris total/induk sendiri). */
  tanpaTotal?: boolean;
};


/** Ambil warna brand dari CSS variable (diatur di Branding) → ARGB Excel. */
function brandArgb() {
  if (typeof window === "undefined") return "FF0E7C86";
  const hex = getComputedStyle(document.documentElement).getPropertyValue("--brand").trim();
  return /^#[0-9a-f]{6}$/i.test(hex) ? `FF${hex.slice(1).toUpperCase()}` : "FF0E7C86";
}

const NUM_FMT: Record<string, string> = {
  rupiah: '"Rp"#,##0;[Red]-"Rp"#,##0',
  number: "#,##0.##",
  date: "dd-mm-yyyy",
  percent: "0.0%",
};

/** Kode format sel sesuai Format Ekspor RS. */
function formatSel(fx: EksporEfektif | null): Record<string, string> {
  if (!fx) return NUM_FMT;
  const e = fx.efektif;
  return { ...NUM_FMT, rupiah: FORMAT_RUPIAH_EXCEL[e.format_rupiah] ?? NUM_FMT.rupiah, number: e.format_angka || NUM_FMT.number, date: FORMAT_TANGGAL_EXCEL[e.format_tanggal] ?? NUM_FMT.date };
}

/** Ubah nilai mentah menjadi tipe yang benar untuk Excel. */
function toCell(v: unknown, format?: ExcelColumn["format"]) {
  if (v === null || v === undefined || v === "") return null;
  if (format === "date") {
    if (v instanceof Date) return v;
    const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0))) : String(v);
  }
  if (format === "rupiah" || format === "number" || format === "percent") {
    // Angka mesin ("37.5", "1605000.00") dibaca apa adanya; hanya teks berformat Indonesia
    // ("Rp 1.605.000", "37,5") yang titik ribuannya dibuang (dulu "12.50" → 1250).
    const t = String(v).trim();
    const n = typeof v === "number" ? v : /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : Number(t.replace(/[^\d.,-]/g, "").replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) ? n : String(v);
  }
  // Cegah "formula injection": teks yang diawali = + - @ dianggap rumus oleh Excel.
  const s = String(v);
  return /^[=+\-@]/.test(s) ? `'${s}` : s;
}

/** Nama sheet Excel: maks 31 karakter, tanpa []:*?/\ */
const sheetName = (n: string) => n.replace(/[[\]:*?/\\]/g, " ").slice(0, 31) || "Sheet1";

/** Lebar kolom otomatis dari judul + 300 baris pertama. */
function lebarOtomatis(col: ExcelColumn, rows: Record<string, unknown>[]) {
  let maks = col.header.length + 2;
  for (const r of rows.slice(0, 300)) {
    const v = r[col.key];
    if (v === null || v === undefined) continue;
    const n = col.format === "date" ? 12 : col.format === "rupiah" ? String(Math.round(Number(v) || 0)).length * 1.35 + 5 : String(v).length + 1;
    if (n > maks) maks = n;
  }
  return Math.min(60, Math.max(8, Math.ceil(maks)));
}

/** Terapkan Format Ekspor RS ke lembar-lembar (kolom, judul, baris kepala). */
export function terapkanFormatSheet(sheets: ExcelSheet[], fx: EksporEfektif | null): (ExcelSheet & { kepala: string[] })[] {
  return sheets.map((sh) => {
    const e = fx?.efektif;
    const title = e?.judul || sh.title;
    return {
      ...sh,
      name: e?.judul_sheet && sheets.length === 1 ? e.judul_sheet : sh.name,
      title,
      columns: terapkanKolom(sh.columns, e),
      kepala: barisKepala(fx, { judul: title, subtitle: sh.subtitle }),
      tanpaTotal: sh.tanpaTotal || e?.baris_total === false,
    };
  });
}

export async function exportExcel({ filename, sheets, kode }: { filename: string; sheets: ExcelSheet[]; kode?: string }): Promise<void> {
  const [ExcelJS, fx] = await Promise.all([muatExcelJS(), ambilFormatEkspor({ kode, berkas: filename })]);
  const wb = new ExcelJS.Workbook();
  wb.creator = "SIMRS";
  wb.created = new Date();
  const brand = brandArgb();
  const fmt = formatSel(fx);
  const e = fx?.efektif;
  if (fx && sheets[0]) ingatKolomEkspor(fx.kode, sheets[0].columns);

  for (const sh of terapkanFormatSheet(sheets, fx)) {
    const ws = wb.addWorksheet(sheetName(sh.name), { views: [], pageSetup: { orientation: e?.orientasi_cetak === "potret" ? "portrait" : "landscape", paperSize: 9 } });
    let headerRow = 1;
    const lastCol = Math.max(1, sh.columns.length);

    // Baris judul & baris kepala (digabung selebar tabel).
    if (sh.title) {
      ws.mergeCells(headerRow, 1, headerRow, lastCol);
      const c = ws.getCell(headerRow, 1);
      c.value = sh.title;
      c.font = { bold: true, size: 14 };
      headerRow++;
    }
    for (const teks of sh.kepala) {
      ws.mergeCells(headerRow, 1, headerRow, lastCol);
      const c = ws.getCell(headerRow, 1);
      c.value = teks;
      c.font = { italic: true, size: 10, color: { argb: "FF555555" } };
      headerRow++;
    }
    if (sh.title || sh.kepala.length) headerRow++; // satu baris kosong

    // Header kolom.
    const hr = ws.getRow(headerRow);
    sh.columns.forEach((col, i) => {
      const cell = hr.getCell(i + 1);
      cell.value = col.header;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: brand } };
      cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      cell.border = { bottom: { style: "thin", color: { argb: "FF999999" } } };
      ws.getColumn(i + 1).width = e?.lebar_otomatis ? lebarOtomatis(col, sh.rows) : (col.width ?? Math.min(40, Math.max(10, col.header.length + 4)));
    });
    hr.height = 22;

    // Data.
    sh.rows.forEach((row, r) => {
      const xr = ws.getRow(headerRow + 1 + r);
      sh.columns.forEach((col, i) => {
        const cell = xr.getCell(i + 1);
        cell.value = toCell(row[col.key], col.format) as never;
        if (col.format && fmt[col.format]) cell.numFmt = fmt[col.format];
        if (r % 2 === 1) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5F7FA" } };
      });
    });

    // Baris total untuk kolom rupiah/angka.
    const numericCols = sh.columns.map((c, i) => ({ c, i })).filter(({ c }) => c.format === "rupiah" || c.format === "number");
    if (sh.rows.length && numericCols.length && !sh.tanpaTotal) {
      const tr = ws.getRow(headerRow + sh.rows.length + 1);
      tr.getCell(1).value = "TOTAL";
      tr.getCell(1).font = { bold: true };
      for (const { c, i } of numericCols) {
        if (i === 0) continue;
        const colLetter = ws.getColumn(i + 1).letter;
        const cell = tr.getCell(i + 1);
        cell.value = { formula: `SUM(${colLetter}${headerRow + 1}:${colLetter}${headerRow + sh.rows.length})` };
        cell.numFmt = fmt[c.format!];
        cell.font = { bold: true };
        cell.border = { top: { style: "thin" } };
      }
    }

    ws.views = e?.bekukan_header === false ? [] : [{ state: "frozen", ySplit: headerRow }];
    if (e?.filter_otomatis !== false) ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow + Math.max(sh.rows.length, 1), column: lastCol } };
  }

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const nama = fx ? namaBerkas(e!.nama_berkas, { berkas: filename, modul: fx.kode, judul: e!.judul || sheets[0]?.title, kode_rs: fx.rs.kode_rs, rs: fx.rs.nama_singkat || fx.rs.nama, pengguna: fx.pengguna.username }) : filename;
  saveBlob(blob, `${nama.replace(/[^\w.-]+/g, "_")}.xlsx`);
}
