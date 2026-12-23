/**
 * Utilitas skema formulir dinamis (lihat docs/FORM-DINAMIS.md & components/forms/dynamic-form.tsx).
 */
import type { FormField, FormSection } from "@/lib/types";

export type Skema = { sections: FormSection[] };

export const FIELD_TYPES: { value: FormField["type"]; label: string; hasOptions?: boolean; numeric?: boolean }[] = [
  { value: "text", label: "Teks singkat" },
  { value: "textarea", label: "Teks panjang" },
  { value: "number", label: "Angka", numeric: true },
  { value: "date", label: "Tanggal" },
  { value: "time", label: "Jam" },
  { value: "datetime", label: "Tanggal & jam" },
  { value: "select", label: "Pilihan (dropdown)", hasOptions: true },
  { value: "radio", label: "Pilihan tunggal (tombol)", hasOptions: true },
  { value: "checkbox", label: "Pilihan ganda", hasOptions: true },
  { value: "scale", label: "Skala angka (mis. nyeri 0–10)", numeric: true },
  { value: "toggle", label: "Ya / Tidak" },
  { value: "info", label: "Teks informasi (bukan isian)" },
];

export const KATEGORI_FORM = ["ASESMEN_MEDIS", "ASESMEN_KEPERAWATAN", "GIZI", "KEBIDANAN", "MONITORING", "EDUKASI", "PERSETUJUAN", "LAINNYA"];

/** "Keluhan Utama" → "keluhan_utama" (kunci field yang aman). */
export const toKey = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^(\d)/, "f_$1")
    .slice(0, 50) || "field";

/** Buat kunci unik dalam template. */
export function uniqueKey(base: string, used: Set<string>) {
  let k = toKey(base);
  for (let i = 2; used.has(k); i++) k = `${toKey(base).slice(0, 46)}_${i}`;
  return k;
}

export const allKeys = (s: Skema) => new Set(s.sections.flatMap((sec) => sec.fields.map((f) => f.key)));

/**
 * Periksa struktur skema sebelum disimpan. Kembalikan daftar masalah (kosong = valid).
 * Aturan: id bagian & kunci field unik, kunci aman, opsi wajib untuk tipe pilihan,
 * showIf merujuk field yang ada, rentang skor valid.
 */
export function validateSkema(s: unknown): string[] {
  const errs: string[] = [];
  if (!s || typeof s !== "object" || !Array.isArray((s as Skema).sections)) return ["Skema harus berbentuk { \"sections\": [...] }"];
  const sk = s as Skema;
  if (!sk.sections.length) errs.push("Minimal satu bagian (section)");
  const ids = new Set<string>();
  const keys = new Set<string>();
  sk.sections.forEach((sec, si) => {
    const where = `Bagian ${si + 1}`;
    if (!sec.id || !/^[a-z][a-z0-9_]*$/.test(sec.id)) errs.push(`${where}: id harus huruf kecil/angka/garis bawah`);
    else if (ids.has(sec.id)) errs.push(`${where}: id "${sec.id}" ganda`);
    ids.add(sec.id);
    if (!sec.title?.trim()) errs.push(`${where}: judul wajib diisi`);
    if (!Array.isArray(sec.fields)) {
      errs.push(`${where}: fields harus array`);
      return;
    }
    if (sec.score) {
      if (!sec.score.label?.trim()) errs.push(`${where}: label skor wajib diisi`);
      (sec.score.ranges ?? []).forEach((r, ri) => {
        if (!(Number.isFinite(r.min) && Number.isFinite(r.max)) || r.min > r.max) errs.push(`${where}: rentang skor ${ri + 1} tidak valid`);
      });
    }
    sec.fields.forEach((f, fi) => {
      const fw = `${where}, field ${fi + 1}`;
      if (!FIELD_TYPES.some((t) => t.value === f.type)) errs.push(`${fw}: tipe "${f.type}" tidak dikenal`);
      if (!f.key || !/^[a-z][a-z0-9_]*$/.test(f.key)) errs.push(`${fw}: kunci harus huruf kecil/angka/garis bawah`);
      else if (keys.has(f.key)) errs.push(`${fw}: kunci "${f.key}" ganda`);
      keys.add(f.key);
      if (f.type !== "info" && !f.label?.trim()) errs.push(`${fw}: label wajib diisi`);
      if (FIELD_TYPES.find((t) => t.value === f.type)?.hasOptions && !(f.options?.length)) errs.push(`${fw} (${f.label ?? f.key}): minimal satu opsi`);
      if (f.min !== undefined && f.max !== undefined && f.min > f.max) errs.push(`${fw}: min lebih besar dari maks`);
    });
  });
  // showIf merujuk field yang ada
  sk.sections.forEach((sec) =>
    sec.fields?.forEach((f) => {
      if (f.showIf && !keys.has(f.showIf.field)) errs.push(`Field "${f.key}": kondisi tampil merujuk field "${f.showIf.field}" yang tidak ada`);
    }),
  );
  return errs;
}

/** Bersihkan properti kosong agar JSON tersimpan rapi. */
export function cleanSkema(s: Skema): Skema {
  return {
    ...s,
    sections: s.sections.map((sec) => ({
      ...sec,
      description: sec.description?.trim() || undefined,
      fields: sec.fields.map((f) => {
        const out: Record<string, unknown> = { ...f };
        for (const [k, v] of Object.entries(out)) if (v === undefined || v === "" || (k === "required" && v === false)) delete out[k];
        if (!FIELD_TYPES.find((t) => t.value === f.type)?.hasOptions) delete out.options;
        return out as FormField;
      }),
    })),
  };
}
