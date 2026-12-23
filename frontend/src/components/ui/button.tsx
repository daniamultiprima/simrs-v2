"use client";

/**
 * Tombol standar.
 *   <Button>Simpan</Button>
 *   <Button variant="outline" size="sm" icon={<Plus />}>Tambah</Button>
 *   <Button loading>Menyimpan...</Button>   ← otomatis disabled + spinner
 *
 * Anti klik ganda: bila `onClick` mengembalikan Promise (handler async), klik berikutnya
 * diabaikan sampai Promise selesai. Klik ganda cepat terjadi SEBELUM React sempat
 * merender `loading`/`disabled`, sehingga tanpa penjaga ini satu klik ganda bisa
 * mengirim dua request (mis. resep / prosedur tercatat dua kali).
 */
import { forwardRef, useRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/cn";

const VARIANTS = {
  primary: "bg-primary-600 text-white shadow-soft hover:bg-primary-700 active:bg-primary-800",
  secondary: "bg-primary-soft text-primary-700 hover:bg-primary-100 dark:text-primary-300 dark:hover:bg-primary-900/40",
  outline: "border border-border-strong bg-surface text-fg hover:bg-surface-2",
  ghost: "text-muted hover:bg-surface-2 hover:text-fg",
  danger: "bg-danger text-white shadow-soft hover:brightness-95",
  "danger-ghost": "text-danger hover:bg-danger-soft",
  success: "bg-success text-white shadow-soft hover:brightness-95",
} as const;

const SIZES = {
  xs: "h-7 gap-1 px-2 text-xs rounded-md",
  sm: "h-8 gap-1.5 px-3 text-[13px] rounded-md",
  md: "h-10 gap-2 px-4 text-sm rounded-lg",
  lg: "h-12 gap-2 px-6 text-base rounded-xl",
  icon: "h-9 w-9 rounded-lg",
  "icon-sm": "h-8 w-8 rounded-md",
} as const;

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
  loading?: boolean;
  icon?: ReactNode;
  iconRight?: ReactNode;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading, icon, iconRight, className, children, disabled, type = "button", onClick, ...props },
  ref,
) {
  const sibuk = useRef(false);
  const handleClick = onClick
    ? (e: MouseEvent<HTMLButtonElement>) => {
        if (sibuk.current) {
          e.preventDefault();
          return;
        }
        const hasil: unknown = onClick(e);
        if (hasil && typeof (hasil as PromiseLike<unknown>).then === "function") {
          sibuk.current = true;
          const lepas = () => {
            sibuk.current = false;
          };
          (hasil as PromiseLike<unknown>).then(lepas, lepas);
        }
      }
    : undefined;
  return (
    <button
      ref={ref}
      type={type}
      onClick={handleClick}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap font-semibold transition-all",
        "disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
      {...props}
    >
      {loading ? <Loader2 className="animate-spin" /> : icon}
      {children}
      {!loading && iconRight}
    </button>
  );
});
