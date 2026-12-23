"use client";

/**
 * TOMBOL EKSPOR SERAGAM — Excel (.xlsx), CSV, & Cetak/PDF untuk halaman daftar/laporan.
 *
 * 1) Ekspor SERVER (data besar, seluruh hasil filter — bukan hanya halaman yang tampil):
 *      <ExportMenu dataset="pasien" params={{ q, jenis_kelamin }} />
 *    → GET /api/v1/ekspor/pasien?format=xlsx|csv&... (izin, penyamaran data pribadi,
 *      & jejak audit diperiksa di server). Nama berkas: pasien-2026-11-04.xlsx
 *
 * 2) Ekspor DATA LAYAR (laporan yang sudah dihitung di browser):
 *      <ExportMenu modul="rekap-kasir" sheets={() => [{ name, title, columns, rows }]} />
 *    + menu "PDF / Cetak tabel" (halaman /cetak/tabel ber-kop, format dokumen "tabel").
 *
 * 3) Opsional `onPrint` → menu "Cetak / PDF" (mis. membuka halaman /cetak/...).
 *
 * Format berkas (nama berkas, judul, kolom, format angka/tanggal, pemisah CSV bawaan) diatur
 * per RS di Pengaturan → Format Dokumen & Ekspor; `kode` opsional (bawaan: dikenali dari
 * dataset / awalan nama berkas).
 */
import { useState } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { toast } from "sonner";
import { ChevronDown, FileDown, FileSpreadsheet, FileText, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { downloadFromApi, hariIni } from "@/lib/download";
import { exportExcel, type ExcelSheet } from "@/lib/export-excel";
import { exportCsv } from "@/lib/export-csv";
import { ambilFormatEkspor } from "@/lib/format-dokumen";
import { bukaCetakTabel } from "@/components/print/cetak-tabel";

type Params = Record<string, string | number | boolean | null | undefined>;
type Pemisah = "," | ";";

export function ExportMenu({
  dataset,
  params,
  modul,
  kode,
  filename: namaBerkas,
  sheets,
  onPrint,
  label = "Ekspor",
  size = "sm",
  disabled,
}: {
  dataset?: string;
  params?: Params;
  /** Awalan nama berkas untuk ekspor data layar: <modul>-<YYYY-MM-DD>. */
  modul?: string;
  /** Kode Format Ekspor (opsional; bawaan dikenali dari dataset/awalan nama berkas). */
  kode?: string;
  /** Nama berkas lengkap (tanpa ekstensi) — menimpa pola <modul>-<tanggal>. */
  filename?: string;
  sheets?: () => ExcelSheet[] | Promise<ExcelSheet[]>;
  onPrint?: () => void;
  label?: string;
  size?: "xs" | "sm" | "md";
  disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [bawaan, setBawaan] = useState<Pemisah | null>(null);
  const item = "flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2 text-sm outline-none data-[highlighted]:bg-surface-2 data-[disabled]:opacity-50";
  const filename = namaBerkas ?? `${dataset ?? modul ?? "data"}-${hariIni()}`;

  const run = async (format: "xlsx" | "csv" | "pdf", pemisah?: Pemisah) => {
    setBusy(true);
    try {
      if (dataset) {
        const clean: Params = {};
        for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== null && v !== "" && k !== "page" && k !== "limit") clean[k] = v;
        const p = pemisah === ";" ? "titikkoma" : pemisah === "," ? "koma" : undefined;
        const name = await downloadFromApi(`/ekspor/${dataset}`, { ...clean, format: format === "xlsx" ? "xlsx" : "csv", pemisah: p }, `${dataset}-${hariIni()}.${format === "xlsx" ? "xlsx" : "csv"}`);
        toast.success(`Berkas ${name} diunduh`);
      } else if (sheets) {
        const sh = await sheets();
        if (format === "xlsx") await exportExcel({ filename, sheets: sh, kode });
        else if (format === "pdf") await bukaCetakTabel({ filename, sheets: sh, kode });
        else for (const [i, s] of sh.entries()) await exportCsv({ filename: sh.length > 1 ? `${filename}-${i + 1}` : filename, sheet: s, separator: pemisah, kode });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Ekspor gagal");
    } finally {
      setBusy(false);
    }
  };

  // Pemisah CSV bawaan RS (untuk label menu) — dimuat saat menu dibuka.
  const muatBawaan = (open: boolean) => {
    if (!open || bawaan) return;
    void ambilFormatEkspor({ kode: kode ?? dataset, berkas: filename }).then((fx) => setBawaan(fx?.efektif.pemisah_csv ?? ","));
  };
  const lain: Pemisah = bawaan === ";" ? "," : ";";
  const namaPemisah = (p: Pemisah) => (p === ";" ? "titik koma — Excel Indonesia" : "koma");

  return (
    <Dropdown.Root onOpenChange={muatBawaan}>
      <Dropdown.Trigger asChild>
        <Button variant="outline" size={size} icon={<FileDown />} iconRight={<ChevronDown className="size-3.5" />} loading={busy} disabled={disabled || busy}>
          {label}
        </Button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <Dropdown.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-xl border border-border bg-surface p-1 shadow-pop">
          <Dropdown.Item className={item} onSelect={() => void run("xlsx")}>
            <FileSpreadsheet className="size-4 text-success" /> Excel (.xlsx)
          </Dropdown.Item>
          <Dropdown.Item className={item} onSelect={() => void run("csv")}>
            <FileText className="size-4" /> CSV (pemisah {namaPemisah(bawaan ?? ",")})
          </Dropdown.Item>
          <Dropdown.Item className={item} onSelect={() => void run("csv", lain)}>
            <FileText className="size-4" /> CSV (pemisah {namaPemisah(lain)})
          </Dropdown.Item>
          {(onPrint || sheets) && <Dropdown.Separator className="my-1 h-px bg-border" />}
          {onPrint ? (
            <Dropdown.Item className={item} onSelect={onPrint}>
              <Printer className="size-4" /> Cetak / simpan PDF
            </Dropdown.Item>
          ) : (
            sheets && (
              <Dropdown.Item className={item} onSelect={() => void run("pdf")}>
                <Printer className="size-4" /> PDF / Cetak tabel
              </Dropdown.Item>
            )
          )}
          {dataset && <p className="px-2.5 pb-1.5 pt-1 text-[11px] leading-snug text-subtle">Seluruh hasil filter (bukan hanya halaman ini). Data pribadi disamarkan sesuai hak akses.</p>}
        </Dropdown.Content>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
