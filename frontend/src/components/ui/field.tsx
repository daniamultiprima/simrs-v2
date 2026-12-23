"use client";

/**
 * Pembungkus label + input + pesan bantuan/error.
 *   <Field label="NIK" required error={errors.nik?.message} hint="16 digit">
 *     <Input {...register("nik")} />
 *   </Field>
 *
 * Aksesibilitas otomatis (lihat field-context.ts): label → for=id kontrol, pesan error/bantuan →
 * aria-describedby, error → aria-invalid, wajib → aria-required. Kontrol ber-`id` sendiri tetap
 * ditautkan (label diarahkan ke id itu); grup radio/checkbox diberi role="group" + aria-labelledby.
 */
import { useId, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { FieldContext } from "./field-context";

/** Kontrol yang bisa diberi label (tanpa radio/checkbox — keduanya punya label sendiri). */
const KONTROL = 'input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not([aria-hidden="true"]), select, textarea, button[aria-haspopup], [role="combobox"]';

export function Field({
  label,
  required,
  error,
  hint,
  children,
  className,
  htmlFor,
}: {
  label?: ReactNode;
  required?: boolean;
  error?: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  const auto = useId();
  const id = htmlFor ?? `f${auto.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const labelId = `${id}-label`;
  const pesanId = `${id}-pesan`;
  const adaPesan = Boolean(error || hint);
  const ctx = useMemo(() => ({ id, describedBy: adaPesan ? pesanId : undefined, invalid: Boolean(error), required: Boolean(required) }), [id, adaPesan, pesanId, error, required]);
  const wrap = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLLabelElement>(null);

  // Perbaiki tautan setelah render: (1) kontrol memakai id sendiri → arahkan label ke id itu;
  // (2) satu Field berisi beberapa kontrol → id hanya dipakai kontrol pertama (id harus unik);
  // (3) isinya grup radio/checkbox → role="group" + aria-labelledby.
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const sama = Array.from(el.querySelectorAll(`[id="${id}"]`));
    sama.slice(1).forEach((x) => x.removeAttribute("id"));
    const lbl = labelRef.current;
    if (!lbl) return;
    let target: Element | null = sama[0] ?? null;
    if (!target) {
      target = el.querySelector(KONTROL);
      if (target && !target.id) target.id = id;
    }
    if (target) {
      lbl.htmlFor = target.id;
      el.removeAttribute("role");
      el.removeAttribute("aria-labelledby");
    } else if (el.querySelector('input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"], [role="switch"]')) {
      lbl.removeAttribute("for");
      el.setAttribute("role", "group");
      el.setAttribute("aria-labelledby", labelId);
    }
  });

  return (
    <FieldContext.Provider value={ctx}>
      <div ref={wrap} className={cn("flex flex-col gap-1.5", className)}>
        {label && (
          <label ref={labelRef} id={labelId} htmlFor={id} className="text-[13px] font-semibold text-fg">
            {label}
            {required && (
              <span className="ml-0.5 text-danger" aria-hidden>
                *
              </span>
            )}
          </label>
        )}
        {children}
        {error ? (
          <p id={pesanId} className="text-xs font-medium text-danger">
            {error}
          </p>
        ) : hint ? (
          <p id={pesanId} className="text-xs text-subtle">
            {hint}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}

/** Grid responsif untuk form: 1 kolom di HP, 2–3 kolom di layar lebar. */
export function FormGrid({ cols = 2, children, className }: { cols?: 1 | 2 | 3 | 4; children: ReactNode; className?: string }) {
  const map = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" };
  return <div className={cn("grid grid-cols-1 gap-4", map[cols], className)}>{children}</div>;
}

/** Judul bagian di dalam form panjang. */
export function FormSection({ title, description, children, className }: { title: string; description?: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("space-y-4", className)}>
      <div>
        <h3 className="text-sm font-bold text-fg">{title}</h3>
        {description && <p className="text-xs text-muted">{description}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * Bagian form yang bisa dilipat — untuk data pelengkap (opsional) agar form
 * pendaftaran tetap ringkas. Memakai <details> bawaan browser: aksesibel
 * (keyboard & pembaca layar) tanpa JavaScript tambahan.
 */
export function CollapsibleSection({
  title,
  description,
  badge,
  defaultOpen = false,
  children,
  className,
}: {
  title: string;
  description?: string;
  badge?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details open={defaultOpen} className={cn("group rounded-xl border border-border bg-surface", className)}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 transition-colors hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2 text-sm font-bold text-fg">
            {title}
            {badge}
          </span>
          {description && <span className="mt-0.5 block text-xs text-muted">{description}</span>}
        </span>
        <svg viewBox="0 0 24 24" aria-hidden className="size-4 shrink-0 text-subtle transition-transform duration-200 group-open:rotate-180" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="space-y-4 border-t border-border px-4 pb-4 pt-4">{children}</div>
    </details>
  );
}
