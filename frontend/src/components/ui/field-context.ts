"use client";

/**
 * KONTEKS <Field> — menautkan label, pesan error/bantuan, dan kontrol input secara otomatis
 * (WCAG 1.3.1 / 3.3.1 / 4.1.2): pembaca layar membacakan "NIK, wajib, edit teks, NIK harus 16 digit".
 *
 * <Field> membuat id unik (useId) → Input/Textarea/Select/Combobox/input berstandar di dalamnya
 * memakai id itu bila pemanggil tidak memberi `id` sendiri, plus aria-describedby (pesan),
 * aria-invalid (ada error) dan aria-required (wajib). Pemanggil lama tidak perlu diubah.
 */
import { createContext, useContext } from "react";

export type FieldCtx = { id: string; describedBy?: string; invalid: boolean; required: boolean };

export const FieldContext = createContext<FieldCtx | null>(null);

type Milik = { id?: string; invalid?: boolean; "aria-describedby"?: string; "aria-invalid"?: boolean | "true" | "false" | "grammar" | "spelling"; "aria-required"?: boolean | "true" | "false" };

/** Gabungkan atribut a11y dari <Field> terdekat dengan milik kontrol (milik kontrol diutamakan). */
export function useFieldControl(p: Milik) {
  const ctx = useContext(FieldContext);
  const invalid = Boolean(p.invalid ?? ctx?.invalid);
  const describedBy = [p["aria-describedby"], ctx?.describedBy].filter(Boolean).join(" ") || undefined;
  return {
    id: p.id ?? ctx?.id,
    invalid,
    "aria-describedby": describedBy,
    "aria-invalid": p["aria-invalid"] ?? (invalid || undefined),
    "aria-required": p["aria-required"] ?? (ctx?.required || undefined),
  };
}
