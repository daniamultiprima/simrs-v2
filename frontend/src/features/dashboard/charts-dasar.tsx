"use client";

/**
 * BAGIAN RINGAN KOMPONEN GRAFIK — palet seri, legenda & meter (tanpa recharts).
 *
 * PERFORMA: dipisah dari charts.tsx supaya halaman yang hanya butuh warna seri /
 * meter (mis. dashboard sebelum grafik tampil) tidak ikut memuat recharts (±100 KB
 * gzip). Grafik recharts dimuat lazy lewat charts-lazy.tsx.
 */
import type { ReactNode } from "react";
import { useTheme } from "@/components/providers/theme";
import { cn } from "@/lib/cn";

const PALETTE = {
  light: ["#2a78d6", "#eb6834", "#1baf7a"],
  dark: ["#3987e5", "#d95926", "#199e70"],
};

export function useSeriesColors() {
  const { isDark } = useTheme();
  return isDark ? PALETTE.dark : PALETTE.light;
}

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-4 text-xs text-muted">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full" style={{ background: i.color }} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** Meter tipis (mis. keterisian tempat tidur). */
export function Meter({ value, max, label, tone = "primary", children }: { value: number; max: number; label?: string; tone?: "primary" | "warning" | "danger"; children?: ReactNode }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  const fill = { primary: "bg-primary-600", warning: "bg-warning", danger: "bg-danger" }[tone];
  return (
    <div>
      {label && (
        <div className="mb-1.5 flex justify-between text-sm">
          <span className="text-muted">{label}</span>
          <span className="tabular font-bold">{pct}%</span>
        </div>
      )}
      <div className="h-2 overflow-hidden rounded-full bg-surface-3" role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} aria-label={label}>
        <div className={cn("h-full rounded-full transition-[width]", fill)} style={{ width: `${pct}%` }} />
      </div>
      {children}
    </div>
  );
}
