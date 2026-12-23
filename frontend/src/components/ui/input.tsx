"use client";

/**
 * Input dasar: Input, Textarea, Select (native), Checkbox, Radio, Switch.
 * Semua mendukung prop `invalid` untuk tampilan error (border merah).
 *
 * Untuk input lengkap dengan label + pesan error, bungkus dengan <Field> — id, aria-invalid,
 * aria-describedby & aria-required diambil otomatis dari Field (lihat field-context.ts).
 */
import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/cn";
import { useFieldControl } from "./field-context";

export const inputBase =
  "w-full rounded-lg border border-border-strong bg-surface px-3 text-sm text-fg shadow-soft transition-colors " +
  "placeholder:text-subtle hover:border-primary-300 focus:border-primary-500 focus:outline-none focus:ring-4 focus:ring-primary-600/15 " +
  "disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-muted read-only:bg-surface-2";
export const invalidCls = "border-danger hover:border-danger focus:border-danger focus:ring-danger/15";

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  invalid?: boolean;
  /** Ikon/teks di kiri, mis. <Search /> atau "Rp" */
  leading?: ReactNode;
  /** Ikon/teks di kanan, mis. "kg" */
  trailing?: ReactNode;
};

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ className, invalid: invalidProp, leading, trailing, ...rest }, ref) {
  const { invalid, ...a11y } = useFieldControl({ ...rest, invalid: invalidProp });
  const props = { ...rest, ...a11y };
  if (!leading && !trailing) {
    return <input ref={ref} className={cn(inputBase, "h-10", invalid && invalidCls, className)} {...props} />;
  }
  return (
    <div className="relative">
      {leading && <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-subtle [&_svg]:size-4">{leading}</span>}
      <input
        ref={ref}
        className={cn(inputBase, "h-10", leading && "pl-9", trailing && "pr-12", invalid && invalidCls, className)}
        {...props}
      />
      {trailing && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-subtle">{trailing}</span>}
    </div>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea(
  { className, invalid: invalidProp, rows = 3, ...rest },
  ref,
) {
  const { invalid, ...a11y } = useFieldControl({ ...rest, invalid: invalidProp });
  const props = { ...rest, ...a11y };
  return <textarea ref={ref} rows={rows} className={cn(inputBase, "min-h-20 py-2 leading-relaxed", invalid && invalidCls, className)} {...props} />;
});

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  invalid?: boolean;
  options?: { value: string | number; label: string }[];
  placeholder?: string;
};

/** Select native (ringan & cepat, cocok untuk pilihan < 30 item). Untuk data besar pakai <Combobox>. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ className, invalid: invalidProp, options, placeholder, children, ...rest }, ref) {
  const { invalid, ...a11y } = useFieldControl({ ...rest, invalid: invalidProp });
  const props = { ...rest, ...a11y };
  return (
    <div className="relative">
      <select ref={ref} className={cn(inputBase, "h-10 cursor-pointer appearance-none pr-9", invalid && invalidCls, className)} {...props}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options?.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-subtle" />
    </div>
  );
});

export const Checkbox = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label?: ReactNode }>(function Checkbox(
  { label, className, ...props },
  ref,
) {
  return (
    <label className={cn("inline-flex cursor-pointer items-center gap-2 text-sm", props.disabled && "cursor-not-allowed opacity-60", className)}>
      <input ref={ref} type="checkbox" className="size-4 cursor-pointer rounded border-border-strong accent-[var(--brand)]" {...props} />
      {label && <span>{label}</span>}
    </label>
  );
});

export const Radio = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label?: ReactNode }>(function Radio({ label, className, ...props }, ref) {
  return (
    <label className={cn("inline-flex cursor-pointer items-center gap-2 text-sm", className)}>
      <input ref={ref} type="radio" className="size-4 cursor-pointer accent-[var(--brand)]" {...props} />
      {label && <span>{label}</span>}
    </label>
  );
});

/** Saklar on/off (mis. status aktif). `relative`: label `sr-only` di dalam tabel bergulir tidak meluberkan halaman (HP). */
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <label className={cn("relative inline-flex cursor-pointer items-center gap-3 text-sm", disabled && "cursor-not-allowed opacity-60")}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors", checked ? "bg-primary-600" : "bg-surface-3")}
      >
        <span className={cn("absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow transition-transform", checked && "translate-x-5")} />
      </button>
      {label && <span>{label}</span>}
    </label>
  );
}
