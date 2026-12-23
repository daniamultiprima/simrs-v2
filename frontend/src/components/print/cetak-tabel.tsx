"use client";

/**
 * CETAK TABEL / PDF dari ekspor data layar (menu Ekspor → "PDF / Cetak tabel").
 *
 * bukaCetakTabel() menitipkan lembar data ke localStorage (kunci acak, dihapus setelah 1 jam)
 * lalu membuka /cetak/tabel?k=<kunci> di tab baru. Halaman itu memakai <PrintDocument kode="tabel">
 * → kop, kertas (bawaan A4 lanskap), margin, judul, tanda tangan, dll. diatur di
 * Format Dokumen ("Cetak Tabel / PDF dari Ekspor"); kolom & format tanggal/angka mengikuti
 * Format Ekspor laporan asalnya.
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { ExcelSheet } from "@/lib/export-excel";
import { terapkanFormatSheet } from "@/lib/export-excel";
import { ambilFormatEkspor, teksTanggal, type EksporEfektif } from "@/lib/format-dokumen";
import { PrintDocument } from "./print-layout";

const AWALAN = "simrs:cetak-tabel:";
const MAKS_BARIS = 5000;
type Titipan = { t: number; filename: string; kode?: string; sheets: ExcelSheet[] };

export async function bukaCetakTabel({ filename, sheets, kode }: { filename: string; sheets: ExcelSheet[]; kode?: string }) {
  if (sheets.some((s) => s.rows.length > MAKS_BARIS)) throw new Error(`Cetak tabel dibatasi ${MAKS_BARIS.toLocaleString("id-ID")} baris — gunakan ekspor Excel untuk data sebesar ini.`);
  const k = Math.random().toString(36).slice(2, 10);
  try {
    // Bersihkan titipan lama.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith(AWALAN) && Date.now() - (JSON.parse(localStorage.getItem(key) ?? "{}") as Titipan).t > 3600_000) localStorage.removeItem(key);
    }
    localStorage.setItem(AWALAN + k, JSON.stringify({ t: Date.now(), filename, kode, sheets } satisfies Titipan));
  } catch {
    throw new Error("Data terlalu besar untuk dicetak dari browser — gunakan ekspor Excel.");
  }
  window.open(`/cetak/tabel?k=${k}`, "_blank");
}

function nilai(v: unknown, format: string | undefined, fx: EksporEfektif | null): string {
  if (v === null || v === undefined || v === "") return "";
  if (format === "date") return teksTanggal(v, fx?.efektif.format_tanggal ?? "dd-mm-yyyy");
  if (format === "rupiah" || format === "number" || format === "percent") {
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return String(v);
    if (format === "percent") return `${(n * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;
    const desimal = format === "rupiah" ? (fx?.efektif.format_rupiah.includes(".00") ? 2 : 0) : fx?.efektif.format_angka === "#,##0" ? 0 : fx?.efektif.format_angka === "#,##0.00" ? 2 : undefined;
    const s = n.toLocaleString("id-ID", { minimumFractionDigits: desimal ?? 0, maximumFractionDigits: desimal ?? 2 });
    return format === "rupiah" && !fx?.efektif.format_rupiah.startsWith("#") ? `Rp${s}` : s;
  }
  return String(v);
}

export function CetakTabel() {
  const sp = useSearchParams();
  const k = sp.get("k") ?? "";
  const [data, setData] = useState<Titipan | null | undefined>(undefined);
  const [fx, setFx] = useState<EksporEfektif | null | undefined>(undefined);
  useEffect(() => {
    let d: Titipan | null = null;
    try {
      d = JSON.parse(localStorage.getItem(AWALAN + k) ?? "null") as Titipan | null;
    } catch {
      d = null;
    }
    setData(d);
    if (d) void ambilFormatEkspor({ kode: d.kode, berkas: d.filename }).then(setFx);
    else setFx(null);
  }, [k]);

  const sheets = data && fx !== undefined ? terapkanFormatSheet(data.sheets, fx) : [];
  const judul = sheets[0]?.title || sheets[0]?.name || "TABEL DATA";
  return (
    <PrintDocument kode="tabel" title={judul} loading={data === undefined || fx === undefined} error={data === null ? "Data cetak tidak ditemukan atau sudah kedaluwarsa. Ulangi dari menu Ekspor." : null}>
      {sheets.map((sh, si) => (
        <section key={si} className={si > 0 ? "mt-6 break-before-page" : ""}>
          {si > 0 && <h2 className="mb-1 text-[11pt] font-bold uppercase">{sh.title || sh.name}</h2>}
          {sh.kepala.length > 0 && (
            <div className="mb-2 text-[9pt] text-black/70">
              {sh.kepala.map((t, i) => (
                <p key={i}>{t}</p>
              ))}
            </div>
          )}
          <table className="w-full border-collapse text-[8.5pt]">
            <thead className="table-header-group">
              <tr className="bg-black/5">
                {sh.columns.map((c) => (
                  <th key={c.key} className={`border border-black/40 px-1.5 py-1 ${c.format === "rupiah" || c.format === "number" || c.format === "percent" ? "text-right" : "text-left"}`}>
                    {c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sh.rows.map((r, ri) => (
                <tr key={ri} className="break-inside-avoid">
                  {sh.columns.map((c) => (
                    <td key={c.key} className={`border border-black/30 px-1.5 py-0.5 align-top ${c.format === "rupiah" || c.format === "number" || c.format === "percent" ? "text-right tabular-nums" : ""}`}>
                      {nilai(r[c.key], c.format, fx ?? null)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-[8pt] text-black/60">{sh.rows.length.toLocaleString("id-ID")} baris</p>
        </section>
      ))}
    </PrintDocument>
  );
}
