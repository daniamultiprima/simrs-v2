"use client";

/**
 * Matriks grading risiko 5×5 (dampak × probabilitas). Bisa dipakai sebagai pemilih
 * (klik sel) atau heatmap (jumlah per sel). Warna status selalu disertai teks.
 */
import { cn } from "@/lib/cn";
import { DAMPAK, GRADING_CLS, PROBABILITAS, type Grading } from "./api";

type Baris = { probabilitas: number; sel: { dampak: number; grading: Grading; jumlah?: number }[] };

export function MatriksGrading({ matriks, dampak, probabilitas, onPilih, heatmap }: { matriks?: Baris[]; dampak?: number; probabilitas?: number; onPilih?: (d: number, p: number) => void; heatmap?: boolean }) {
  if (!matriks) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[460px] border-separate border-spacing-1 text-xs">
        <thead>
          <tr>
            <th className="w-28 text-left text-subtle">Probabilitas ↓ / Dampak →</th>
            {DAMPAK.map((d, i) => (
              <th key={d} className="font-semibold text-muted">
                {i + 1}. {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matriks.map((b) => (
            <tr key={b.probabilitas}>
              <th className="text-left font-semibold text-muted">
                {b.probabilitas}. {PROBABILITAS[b.probabilitas - 1]}
              </th>
              {b.sel.map((s) => {
                const aktif = s.dampak === dampak && b.probabilitas === probabilitas;
                return (
                  <td key={s.dampak}>
                    <button
                      type="button"
                      disabled={!onPilih}
                      onClick={() => onPilih?.(s.dampak, b.probabilitas)}
                      aria-pressed={aktif}
                      aria-label={`Dampak ${s.dampak}, probabilitas ${b.probabilitas}: ${s.grading}`}
                      className={cn("h-11 w-full rounded-lg text-[11px] font-bold transition disabled:cursor-default", GRADING_CLS[s.grading], aktif ? "ring-4 ring-fg/60" : onPilih && "opacity-70 hover:opacity-100", heatmap && !s.jumlah && "opacity-30")}
                    >
                      {heatmap ? (s.jumlah ? s.jumlah : "·") : s.grading}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
