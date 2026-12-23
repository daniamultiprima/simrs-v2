/**
 * Penanda keluaran AI — WAJIB tampil di setiap saran/draf AI (KMK 951/2026; docs/SAMD.md §4).
 * Komponen murni tanpa hook.
 */
import { Sparkles } from "lucide-react";
import { cn } from "@/lib/cn";
import { TEKS_SAMD } from "@/components/samd/penanda-alat-bantu";

export const TEKS_PENANDA_AI = "Saran AI — verifikasi sebelum digunakan";

export function PenandaAi({ className, varian = "baris" }: { className?: string; varian?: "baris" | "kotak" }) {
  if (varian === "kotak") {
    return (
      <div role="note" className={cn("flex items-start gap-2 rounded-lg border border-accent-500/30 bg-accent-soft px-3 py-2 text-xs text-fg", className)}>
        <Sparkles className="mt-0.5 size-3.5 shrink-0 text-accent-500" aria-hidden />
        <p>
          <span className="font-semibold">{TEKS_PENANDA_AI}.</span> {TEKS_SAMD} Keputusan & penyimpanan tetap oleh tenaga kesehatan/koder.
        </p>
      </div>
    );
  }
  return (
    <span role="note" title={`${TEKS_PENANDA_AI}. ${TEKS_SAMD}`} className={cn("inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-500 ring-1 ring-inset ring-accent-500/25", className)}>
      <Sparkles className="size-3 shrink-0" aria-hidden />
      {TEKS_PENANDA_AI}
    </span>
  );
}
