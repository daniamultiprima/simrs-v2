"use client";

/**
 * Daftar batang horizontal satu seri (mis. jumlah pegawai per unit).
 * Mengikuti panduan dataviz: satu hue (warna brand), ujung batang membulat,
 * label & nilai memakai warna teks (bukan warna seri), tooltip saat hover,
 * dan tetap terbaca sebagai daftar oleh pembaca layar.
 */
import { angka } from "@/lib/format";

export function BarList({ data, satuan = "", kosong = "Belum ada data" }: { data: { label: string; n: number }[]; satuan?: string; kosong?: string }) {
  const max = Math.max(1, ...data.map((d) => d.n));
  if (!data.length) return <p className="py-6 text-center text-sm text-muted">{kosong}</p>;
  return (
    <ul className="space-y-2.5" aria-label="Diagram batang">
      {data.map((d) => (
        <li key={d.label} className="group" title={`${d.label}: ${angka(d.n)}${satuan ? ` ${satuan}` : ""}`}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-[13px]">
            <span className="truncate text-fg">{d.label}</span>
            <span className="tabular shrink-0 font-semibold text-fg">{angka(d.n)}</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-primary-600 transition-[filter] group-hover:brightness-110"
              style={{ width: `${Math.max(2, (d.n / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
