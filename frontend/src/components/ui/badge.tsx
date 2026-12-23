/**
 * Badge / label status kecil.
 *   <Badge tone="success">Lunas</Badge>
 *   <StatusBadge status="DILAYANI" />   ← warna otomatis sesuai status kunjungan
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

const TONES = {
  neutral: "bg-surface-2 text-muted ring-border",
  primary: "bg-primary-soft text-primary-700 ring-primary-200 dark:text-primary-300 dark:ring-primary-800",
  success: "bg-success-soft text-success ring-success/25",
  warning: "bg-warning-soft text-warning ring-warning/25",
  danger: "bg-danger-soft text-danger ring-danger/25",
  info: "bg-info-soft text-info ring-info/25",
  accent: "bg-accent-soft text-accent-500 ring-accent-500/25",
} as const;

export type Tone = keyof typeof TONES;

export function Badge({ tone = "neutral", dot, children, className }: { tone?: Tone; dot?: boolean; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset", TONES[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

/** Peta status kunjungan → label & warna. */
export const STATUS_KUNJUNGAN: Record<string, { label: string; tone: Tone }> = {
  TERDAFTAR: { label: "Terdaftar", tone: "neutral" },
  MENUNGGU: { label: "Menunggu", tone: "warning" },
  TRIASE: { label: "Sudah Triase", tone: "info" },
  DILAYANI: { label: "Dilayani", tone: "primary" },
  SELESAI: { label: "Selesai", tone: "success" },
  BATAL: { label: "Batal", tone: "danger" },
};

export function StatusBadge({ status, map = STATUS_KUNJUNGAN }: { status: string; map?: Record<string, { label: string; tone: Tone }> }) {
  const s = map[status] ?? { label: status, tone: "neutral" as Tone };
  return (
    <Badge tone={s.tone} dot>
      {s.label}
    </Badge>
  );
}

/** Warna level triase (ATS/ESI 1–5). */
export const TRIASE_LEVEL: Record<number, { label: string; cls: string }> = {
  1: { label: "Resusitasi", cls: "bg-red-600 text-white" },
  2: { label: "Emergensi", cls: "bg-orange-500 text-white" },
  3: { label: "Urgen", cls: "bg-yellow-400 text-yellow-950" },
  4: { label: "Semi-urgen", cls: "bg-green-600 text-white" },
  5: { label: "Tidak urgen", cls: "bg-slate-400 text-white" },
};

export function TriaseBadge({ level }: { level?: number | null }) {
  if (!level) return <Badge>Belum triase</Badge>;
  const t = TRIASE_LEVEL[level];
  return <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold", t?.cls)}>{`P${level} · ${t?.label ?? ""}`}</span>;
}
