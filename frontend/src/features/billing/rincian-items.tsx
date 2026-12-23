"use client";

/**
 * Rincian item tagihan per kelompok (bisa dilipat) + ringkasan angka.
 * Dipakai di drawer kasir & panel tagihan di RME.
 */
import { useState } from "react";
import { ChevronDown, Trash2 } from "lucide-react";
import { cn } from "@/lib/cn";
import { angka, rupiah, tanggalJam } from "@/lib/format";
import { SUMBER_LABEL, type TagihanDetail, type TagihanItem } from "./api";

export function RincianItems({
  tagihan,
  defaultOpen = false,
  onHapusItem,
}: {
  tagihan: TagihanDetail;
  defaultOpen?: boolean;
  /** Bila diisi: tombol hapus untuk item MANUAL kasir (hanya saat tagihan TERBUKA). */
  onHapusItem?: (it: TagihanItem) => void;
}) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (!tagihan.groups.length) return <p className="rounded-xl bg-surface-2 px-4 py-6 text-center text-sm text-muted">Belum ada item tagihan.</p>;

  return (
    <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
      {tagihan.groups.map((g) => {
        const isOpen = open[g.sumber] ?? defaultOpen;
        return (
          <div key={g.sumber}>
            <button
              type="button"
              onClick={() => setOpen((o) => ({ ...o, [g.sumber]: !isOpen }))}
              aria-expanded={isOpen}
              className="flex w-full items-center gap-3 bg-surface px-4 py-3 text-left hover:bg-surface-2"
            >
              <ChevronDown className={cn("size-4 text-subtle transition-transform", !isOpen && "-rotate-90")} />
              <span className="flex-1 text-sm font-semibold">{SUMBER_LABEL[g.sumber] ?? g.sumber}</span>
              <span className="text-xs text-muted">{g.items.length} item</span>
              <span className="tabular w-32 text-right text-sm font-bold">{rupiah(g.subtotal)}</span>
            </button>
            {isOpen && (
              <table className="w-full bg-surface-2/40 text-[13px]">
                <tbody>
                  {g.items.map((it) => (
                    <tr key={it.id} className="border-t border-border/60">
                      <td className="py-2 pl-11 pr-2">
                        <p className="font-medium">
                          {it.deskripsi}
                          {it.ref_tipe === "kasir_manual" && (
                            <span className="ml-2 rounded bg-warning-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-warning">Manual kasir</span>
                          )}
                        </p>
                        <p className="text-xs text-subtle">
                          {tanggalJam(it.waktu)}
                          {it.unit_nama ? ` · ${it.unit_nama}` : ""}
                          {it.ref_tipe === "kasir_manual" && it.alasan_manual ? ` · ${it.dibuat_nama ?? "Kasir"}: ${it.alasan_manual}` : ""}
                        </p>
                      </td>
                      <td className="tabular px-2 py-2 text-right text-muted">
                        {angka(it.qty, 2)} × {rupiah(it.harga)}
                      </td>
                      <td className="tabular w-32 py-2 pr-4 text-right font-semibold">
                        <span className="inline-flex items-center justify-end gap-1">
                          {rupiah(it.subtotal)}
                          {onHapusItem && it.ref_tipe === "kasir_manual" && tagihan.status === "TERBUKA" && (
                            <button
                              type="button"
                              onClick={() => onHapusItem(it)}
                              aria-label={`Hapus item ${it.deskripsi}`}
                              className="grid size-7 place-items-center rounded-md text-danger hover:bg-danger-soft"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Ringkasan total → diskon → ditanggung → dibayar → sisa. */
export function RingkasanTagihan({ tagihan, className }: { tagihan: TagihanDetail; className?: string }) {
  const rows: [string, number, string?][] = [
    ["Total tagihan", tagihan.total],
    ["Diskon", -tagihan.diskon],
    ["Ditanggung penjamin", -tagihan.ditanggung],
    ["Sudah dibayar", -tagihan.dibayar],
  ];
  return (
    <div className={cn("rounded-xl border border-border bg-surface-2/50 p-4", className)}>
      <dl className="space-y-1.5 text-sm">
        {rows.map(([label, v]) =>
          label !== "Total tagihan" && v === 0 ? null : (
            <div key={label} className="flex justify-between gap-4">
              <dt className="text-muted">{label}</dt>
              <dd className="tabular font-semibold">{v < 0 ? `− ${rupiah(-v)}` : rupiah(v)}</dd>
            </div>
          ),
        )}
      </dl>
      <div className="mt-3 flex items-end justify-between gap-4 border-t border-border pt-3">
        <span className="text-sm font-semibold text-muted">Sisa tagihan</span>
        <span className={cn("tabular text-2xl font-extrabold tracking-tight", tagihan.sisa > 0 ? "text-fg" : "text-success")}>{rupiah(tagihan.sisa)}</span>
      </div>
    </div>
  );
}
