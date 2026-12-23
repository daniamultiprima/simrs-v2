"use client";

/**
 * FORM DINAMIS — merender formulir asesmen dari template JSON (form_template.skema).
 *
 * Ini yang membuat formulir bisa disesuaikan per rumah sakit TANPA mengubah kode:
 * cukup ubah template di menu Pengaturan → Formulir Asesmen.
 *
 *   const [data, setData] = useState({});
 *   <DynamicForm schema={template.skema} value={data} onChange={setData} errors={errors} />
 *   const errors = validateDynamicForm(template.skema, data);   // { field: pesan }
 *
 * Fitur: 12 tipe field, kolom responsif, field kondisional (showIf), skor
 * otomatis per bagian (mis. skrining gizi MST, risiko jatuh), mode baca saja.
 */
import { tanggal, tanggalJam, toInputDate, toInputDateTime } from "@/lib/format";
import { parseRupiah } from "@/lib/standar";
import { cn } from "@/lib/cn";
import type { FormField, FormOption, FormSection } from "@/lib/types";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";

export type FormData = Record<string, unknown>;

/** "YYYY-MM-DD" / "YYYY-MM-DDTHH:mm" waktu lokal sekarang (untuk batas notFuture). */
const nowLocal = (withTime: boolean) => {
  const d = new Date();
  return withTime ? toInputDateTime(d) : toInputDate(d);
};

const optValue = (o: FormOption) => (typeof o === "string" ? o : o.value);
const optLabel = (o: FormOption) => (typeof o === "string" ? o : o.label);
const optScore = (o: FormOption) => (typeof o === "string" ? undefined : o.score);

/** Apakah field harus tampil berdasarkan kondisi showIf? */
export function isVisible(field: FormField, data: FormData) {
  const cond = field.showIf;
  if (!cond) return true;
  const v = data[cond.field];
  if (cond.equals !== undefined) return v === cond.equals;
  if (cond.in) return Array.isArray(v) ? v.some((x) => cond.in!.includes(String(x))) : cond.in.includes(String(v ?? ""));
  if (cond.notEmpty) return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== "";
  return true;
}

/** Hitung total skor sebuah bagian dari opsi yang dipilih. */
export function sectionScore(section: FormSection, data: FormData) {
  let total = 0;
  for (const f of section.fields) {
    if (!f.options || !isVisible(f, data)) continue;
    const v = data[f.key];
    const values = Array.isArray(v) ? v : v === undefined ? [] : [v];
    for (const val of values) {
      const s = optScore(f.options.find((o) => optValue(o) === val) ?? "");
      if (typeof s === "number") total += s;
    }
  }
  const range = section.score?.ranges.find((r) => total >= r.min && total <= r.max);
  return { total, range };
}

/** Validasi isian wajib & batas angka. Kembalikan { key: pesan } (kosong = valid). */
export function validateDynamicForm(schema: { sections: FormSection[] }, data: FormData) {
  const errors: Record<string, string> = {};
  for (const section of schema.sections) {
    for (const f of section.fields) {
      if (f.type === "info" || !isVisible(f, data)) continue;
      const v = data[f.key];
      const empty = v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
      if (f.required && empty) errors[f.key] = `${f.label ?? f.key} wajib diisi`;
      if (!empty && (f.type === "number" || f.type === "scale")) {
        const n = typeof v === "number" ? v : (parseRupiah(String(v)) ?? NaN);
        if (!Number.isFinite(n)) errors[f.key] = "Harus berupa angka";
        else if (f.min !== undefined && n < f.min) errors[f.key] = `Minimal ${f.min}`;
        else if (f.max !== undefined && n > f.max) errors[f.key] = `Maksimal ${f.max}`;
      }
      if (!empty && f.pattern && (f.type === "text" || f.type === "textarea")) {
        try {
          if (!new RegExp(f.pattern).test(String(v))) errors[f.key] = f.patternMessage ?? "Format tidak valid";
        } catch {
          /* pola template tidak valid — abaikan */
        }
      }
      if (!empty && f.notFuture && (f.type === "date" || f.type === "datetime") && String(v).replace(" ", "T").slice(0, f.type === "date" ? 10 : 16) > nowLocal(f.type === "datetime")) {
        errors[f.key] = f.type === "date" ? "Tanggal tidak boleh melebihi hari ini" : "Waktu tidak boleh melebihi sekarang";
      }
    }
  }
  return errors;
}

/** Tambahkan hasil skor ke data sebelum disimpan (agar laporan/cetak tidak perlu menghitung ulang). */
export function withScores(schema: { sections: FormSection[] }, data: FormData): FormData {
  const out: FormData = { ...data };
  for (const s of schema.sections) {
    if (!s.score) continue;
    const { total, range } = sectionScore(s, data);
    out[`_skor_${s.id}`] = { total, kategori: range?.label ?? null };
  }
  return out;
}

const SPAN = { 1: "", 2: "sm:col-span-2", 3: "sm:col-span-2 lg:col-span-3" };
const COLS = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3" };
const TONE_BADGE = { success: "success", warning: "warning", danger: "danger" } as const;

function FieldInput({ field, value, onChange, readOnly, invalid }: { field: FormField; value: unknown; onChange: (v: unknown) => void; readOnly?: boolean; invalid?: boolean }) {
  const str = value === undefined || value === null ? "" : String(value);
  switch (field.type) {
    case "textarea":
      return <Textarea value={str} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} readOnly={readOnly} invalid={invalid} rows={3} />;
    case "number":
      // Format Indonesia ("1.500", "37,5") — <input type="number"> membaca "1.500" sebagai 1,5.
      return (
        <AngkaInput
          value={typeof value === "number" || typeof value === "string" ? value : null}
          onChange={(v) => onChange(v)}
          placeholder={field.placeholder ?? (field.min !== undefined && field.max !== undefined ? `${field.min}–${field.max}` : undefined)}
          readOnly={readOnly}
          invalid={invalid}
          trailing={field.unit}
        />
      );
    case "date":
    case "time":
      return <Input type={field.type} value={str} max={field.type === "date" && field.notFuture ? nowLocal(false) : undefined} onChange={(e) => onChange(e.target.value)} readOnly={readOnly} invalid={invalid} />;
    case "datetime":
      return <Input type="datetime-local" value={str} max={field.notFuture ? nowLocal(true) : undefined} onChange={(e) => onChange(e.target.value)} readOnly={readOnly} invalid={invalid} />;
    case "select":
      return (
        <Select value={str} onChange={(e) => onChange(e.target.value)} disabled={readOnly} invalid={invalid} placeholder="— Pilih —">
          {field.options?.map((o) => (
            <option key={optValue(o)} value={optValue(o)}>
              {optLabel(o)}
            </option>
          ))}
        </Select>
      );
    case "radio":
      return (
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {field.options?.map((o) => {
            const v = optValue(o);
            const active = value === v;
            return (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={readOnly}
                onClick={() => onChange(active ? "" : v)}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-default",
                  active ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong hover:bg-surface-2",
                )}
              >
                {optLabel(o)}
                {optScore(o) !== undefined && <span className="ml-1.5 text-xs text-subtle">({optScore(o)})</span>}
              </button>
            );
          })}
        </div>
      );
    case "checkbox": {
      const arr = Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-wrap gap-2">
          {field.options?.map((o) => {
            const v = optValue(o);
            const checked = arr.includes(v);
            return (
              <button
                key={v}
                type="button"
                role="checkbox"
                aria-checked={checked}
                disabled={readOnly}
                onClick={() => onChange(checked ? arr.filter((x) => x !== v) : [...arr, v])}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-default",
                  checked ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong hover:bg-surface-2",
                )}
              >
                {checked ? "✓ " : ""}
                {optLabel(o)}
              </button>
            );
          })}
        </div>
      );
    }
    case "scale": {
      const min = field.min ?? 0;
      const max = field.max ?? 10;
      return (
        <div className="flex flex-wrap gap-1">
          {Array.from({ length: max - min + 1 }, (_, i) => min + i).map((n) => {
            const active = Number(value) === n && str !== "";
            const tone = n <= (max - min) * 0.3 + min ? "bg-success" : n <= (max - min) * 0.6 + min ? "bg-warning" : "bg-danger";
            return (
              <button
                key={n}
                type="button"
                disabled={readOnly}
                onClick={() => onChange(n)}
                className={cn("tabular size-9 rounded-lg border text-sm font-bold transition-colors", active ? `${tone} border-transparent text-white` : "border-border-strong hover:bg-surface-2")}
              >
                {n}
              </button>
            );
          })}
        </div>
      );
    }
    case "toggle":
      return (
        <div className="flex gap-2">
          {[
            { v: true, l: "Ya" },
            { v: false, l: "Tidak" },
          ].map((o) => (
            <button
              key={o.l}
              type="button"
              disabled={readOnly}
              onClick={() => onChange(value === o.v ? undefined : o.v)}
              className={cn("rounded-lg border px-4 py-1.5 text-sm font-medium", value === o.v ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong")}
            >
              {o.l}
            </button>
          ))}
        </div>
      );
    case "info":
      return null;
    default:
      return <Input value={str} onChange={(e) => onChange(e.target.value)} placeholder={field.placeholder} readOnly={readOnly} invalid={invalid} trailing={field.unit} />;
  }
}

export function DynamicForm({
  schema,
  value,
  onChange,
  errors = {},
  readOnly,
}: {
  schema: { sections: FormSection[] };
  value: FormData;
  onChange: (next: FormData) => void;
  errors?: Record<string, string>;
  readOnly?: boolean;
}) {
  const set = (key: string, v: unknown) => onChange({ ...value, [key]: v });

  return (
    <div className="space-y-6">
      {schema.sections.map((section) => {
        const score = section.score ? sectionScore(section, value) : null;
        return (
          <section key={section.id} className="rounded-2xl border border-border bg-surface p-5">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-fg">{section.title}</h3>
                {section.description && <p className="text-[13px] text-muted">{section.description}</p>}
              </div>
              {score && section.score && (
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-muted">{section.score.label}:</span>
                  <span className="tabular text-lg font-extrabold">{score.total}</span>
                  {score.range && <Badge tone={TONE_BADGE[score.range.tone]}>{score.range.label}</Badge>}
                </div>
              )}
            </div>
            <div className={cn("grid grid-cols-1 gap-4", COLS[section.columns ?? 2])}>
              {section.fields.map((f) =>
                !isVisible(f, value) ? null : f.type === "info" ? (
                  <p key={f.key} className={cn("rounded-lg bg-info-soft px-3 py-2 text-sm text-info", SPAN[f.span ?? 1])}>
                    {f.label}
                  </p>
                ) : (
                  <Field key={f.key} label={f.label} required={f.required} error={errors[f.key]} hint={f.help} className={SPAN[f.span ?? 1]}>
                    <FieldInput field={f} value={value[f.key]} onChange={(v) => set(f.key, v)} readOnly={readOnly} invalid={Boolean(errors[f.key])} />
                  </Field>
                ),
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** Tampilan ringkas (baca saja) untuk cetak / riwayat: hanya field yang terisi. */
export function DynamicFormSummary({ schema, value }: { schema: { sections: FormSection[] }; value: FormData }) {
  return (
    <div className="space-y-4 text-sm">
      {schema.sections.map((s) => {
        const rows = s.fields.filter((f) => f.type !== "info" && isVisible(f, value) && value[f.key] !== undefined && value[f.key] !== "" && !(Array.isArray(value[f.key]) && (value[f.key] as unknown[]).length === 0));
        const score = s.score ? sectionScore(s, value) : null;
        if (!rows.length && !score) return null;
        return (
          // Bagian panjang TIDAK dipaksa satu halaman (dulu "avoid-break" → seluruh bagian loncat
          // ke halaman berikutnya & menyisakan ruang kosong besar). Cukup judul tidak yatim &
          // baris tidak terbelah.
          <div key={s.id}>
            <p className="mb-1 font-bold [break-after:avoid]">{s.title}</p>
            <table className="w-full">
              <tbody>
                {rows.map((f) => {
                  const v = value[f.key];
                  const label = (x: unknown) => optLabel(f.options?.find((o) => optValue(o) === x) ?? String(x));
                  const text = Array.isArray(v)
                    ? v.map(label).join(", ")
                    : typeof v === "boolean"
                      ? v ? "Ya" : "Tidak"
                      : f.options
                        ? label(v)
                        : f.type === "date"
                          ? tanggal(String(v), String(v))
                          : f.type === "datetime"
                            ? tanggalJam(String(v), String(v))
                            : `${String(v)}${f.unit ? ` ${f.unit}` : ""}`;
                  return (
                    <tr key={f.key} className="break-inside-avoid align-top">
                      <td className="w-1/3 py-0.5 pr-3 text-muted print:text-black/70">{f.label}</td>
                      <td className="whitespace-pre-wrap py-0.5">{text}</td>
                    </tr>
                  );
                })}
                {score && s.score && (
                  <tr>
                    <td className="py-0.5 pr-3 text-muted print:text-black/70">{s.score.label}</td>
                    <td className="py-0.5 font-semibold">
                      {score.total} {score.range ? `— ${score.range.label}` : ""}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
