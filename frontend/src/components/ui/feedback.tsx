/**
 * Komponen umpan balik: Skeleton (loading), Spinner, EmptyState, ErrorState, Alert.
 */
import type { ReactNode } from "react";
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Inbox, Loader2, Lock } from "lucide-react";
import { cn } from "@/lib/cn";
import { ApiError } from "@/lib/api";

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-surface-3", className)} />;
}

export function Spinner({ className, label }: { className?: string; label?: string }) {
  return (
    <div className={cn("flex items-center justify-center gap-2 py-10 text-sm text-muted", className)} role="status">
      <Loader2 className="size-5 animate-spin text-primary-600" />
      {label ?? "Memuat..."}
    </div>
  );
}

export function EmptyState({ title = "Belum ada data", description, icon, action, className }: { title?: string; description?: ReactNode; icon?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-14 text-center", className)}>
      <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-surface-2 text-subtle [&_svg]:size-7">{icon ?? <Inbox />}</div>
      <p className="font-semibold text-fg">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** `error` (opsional): galat asli — 403 dikenali dari status, bukan hanya dari teks pesan. */
export function ErrorState({ message, onRetry, error }: { message: string; onRetry?: () => void; error?: unknown }) {
  const terlarang = error instanceof ApiError && error.status === 403;
  // 403 (halaman dibuka lewat URL/bookmark tanpa izin): bukan "gagal memuat" — mencoba lagi
  // tidak akan berhasil. Tampilkan status akses yang jelas tanpa tombol coba lagi.
  if (terlarang || /tidak memiliki (akses|izin)/i.test(message)) {
    return (
      <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
        <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-surface-2 text-subtle">
          <Lock className="size-6" />
        </div>
        <p className="font-semibold text-fg">Anda tidak memiliki akses</p>
        <p className="mt-1 max-w-sm text-sm text-muted">{terlarang && !/tidak memiliki (akses|izin)/i.test(message) ? message : "Akun Anda tidak memiliki izin untuk data ini. Hubungi admin bila Anda memerlukannya."}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-danger-soft text-danger">
        <AlertCircle className="size-6" />
      </div>
      <p className="font-semibold text-fg">Gagal memuat data</p>
      <p className="mt-1 max-w-sm text-sm text-muted">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="mt-4 text-sm font-semibold text-primary-600 hover:underline">
          Coba lagi
        </button>
      )}
    </div>
  );
}

const ALERT = {
  info: { cls: "bg-info-soft text-info border-info/20", icon: Info },
  success: { cls: "bg-success-soft text-success border-success/20", icon: CheckCircle2 },
  warning: { cls: "bg-warning-soft text-warning border-warning/25", icon: AlertTriangle },
  danger: { cls: "bg-danger-soft text-danger border-danger/20", icon: AlertCircle },
};

/** Kotak pemberitahuan, mis. peringatan alergi pasien. */
export function Alert({ tone = "info", title, children, className }: { tone?: keyof typeof ALERT; title?: ReactNode; children?: ReactNode; className?: string }) {
  const { cls, icon: Icon } = ALERT[tone];
  return (
    <div className={cn("flex gap-3 rounded-xl border px-4 py-3 text-sm", cls, className)} role={tone === "danger" ? "alert" : "status"}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="text-fg/80">{children}</div>}
      </div>
    </div>
  );
}
