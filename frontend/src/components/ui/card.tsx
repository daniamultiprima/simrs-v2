/**
 * Kartu konten & header halaman.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { angka } from "@/lib/format";

export function Card({ children, className, padded = true }: { children: ReactNode; className?: string; padded?: boolean }) {
  // min-w-0: kartu di dalam grid/flex boleh menyusut sehingga tabel lebar bergulir DI DALAM kartu (tidak melebarkan halaman di HP).
  return <div className={cn("min-w-0 rounded-2xl border border-border bg-surface shadow-soft", padded && "p-5", className)}>{children}</div>;
}

export function CardHeader({ title, description, actions, icon, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; icon?: ReactNode; className?: string }) {
  return (
    <div className={cn("mb-4 flex flex-wrap items-start justify-between gap-3", className)}>
      <div className="flex min-w-0 items-start gap-3">
        {icon && <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-700 dark:text-primary-300 [&_svg]:size-[18px]">{icon}</div>}
        <div className="min-w-0">
          <h2 className="truncate text-base font-bold text-fg">{title}</h2>
          {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Header di bagian atas setiap halaman. */
export function PageHeader({ title, description, actions, breadcrumb }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; breadcrumb?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {breadcrumb && <div className="mb-1 text-xs font-medium text-subtle">{breadcrumb}</div>}
        <h1 className="text-2xl font-extrabold tracking-tight text-fg">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Kartu angka ringkas untuk dashboard. */
export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = "primary",
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
  tone?: "primary" | "success" | "warning" | "danger" | "info" | "accent";
}) {
  const toneCls = {
    primary: "bg-primary-soft text-primary-700 dark:text-primary-300",
    success: "bg-success-soft text-success",
    warning: "bg-warning-soft text-warning",
    danger: "bg-danger-soft text-danger",
    info: "bg-info-soft text-info",
    accent: "bg-accent-soft text-accent-500",
  }[tone];
  return (
    <Card className="flex items-start gap-4">
      {icon && <div className={cn("grid size-11 shrink-0 place-items-center rounded-xl [&_svg]:size-5", toneCls)}>{icon}</div>}
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-muted">{label}</p>
        <p className="tabular mt-0.5 text-2xl font-extrabold tracking-tight text-fg [overflow-wrap:anywhere]">{typeof value === "number" ? angka(value, 2) : value}</p>
        {hint && <p className="mt-0.5 text-xs text-subtle [overflow-wrap:anywhere]">{hint}</p>}
      </div>
    </Card>
  );
}

/** Baris label : nilai untuk tampilan detail. */
export function DescList({ items, cols = 2 }: { items: { label: string; value: ReactNode }[]; cols?: 1 | 2 | 3 }) {
  const map = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3" };
  return (
    <dl className={cn("grid grid-cols-1 gap-x-6 gap-y-3", map[cols])}>
      {items.map((it) => (
        <div key={it.label} className="min-w-0">
          <dt className="text-xs font-medium text-subtle">{it.label}</dt>
          <dd className="mt-0.5 break-words text-sm font-medium text-fg">{it.value || "-"}</dd>
        </div>
      ))}
    </dl>
  );
}
