"use client";

/**
 * Editor satu field formulir: tipe, label, kunci, wajib, lebar, opsi (+skor),
 * batas angka, satuan, placeholder, bantuan, dan kondisi tampil (showIf).
 */
import { ArrowDown, ArrowUp, ChevronDown, Copy, Plus, Trash2 } from "lucide-react";
import type { FormField, FormOption } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import { FIELD_TYPES, toKey } from "./schema-utils";
import { AngkaInput } from "@/components/ui/standar-input";

/** Angka opsional dari AngkaInput: kosong / teks tidak valid → undefined (tidak disimpan ke template). */
const opsional = (v: number | "") => (v === "" || Number.isNaN(v) ? undefined : v);

type Opt = { value: string; label: string; score?: number };
const normOpts = (opts?: FormOption[]): Opt[] => (opts ?? []).map((o) => (typeof o === "string" ? { value: o, label: o } : o));

function OptionsEditor({ options, onChange, withScore }: { options: Opt[]; onChange: (o: Opt[]) => void; withScore: boolean }) {
  const update = (i: number, patch: Partial<Opt>) => onChange(options.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  return (
    <div className="space-y-2">
      {options.map((o, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            value={o.label}
            onChange={(e) => {
              const label = e.target.value;
              // Nilai tersimpan ikut label kecuali sudah diubah manual.
              update(i, o.value === o.label ? { label, value: label } : { label });
            }}
            placeholder={`Opsi ${i + 1}`}
            className="h-9"
          />
          <Input value={o.value} onChange={(e) => update(i, { value: e.target.value })} placeholder="nilai" className="h-9 w-32 font-mono text-xs" title="Nilai yang disimpan" />
          {withScore && (
            <AngkaInput value={o.score ?? ""} onChange={(v) => update(i, { score: opsional(v) })} placeholder="skor" className="h-9 w-20" aria-label={`Skor opsi ${i + 1}`} />
          )}
          <Button variant="danger-ghost" size="icon-sm" onClick={() => onChange(options.filter((_, j) => j !== i))} aria-label="Hapus opsi">
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button size="xs" variant="outline" icon={<Plus />} onClick={() => onChange([...options, { value: `Opsi ${options.length + 1}`, label: `Opsi ${options.length + 1}` }])}>
        Tambah opsi
      </Button>
    </div>
  );
}

export function FieldEditor({
  field,
  onChange,
  onRemove,
  onMove,
  onDuplicate,
  expanded,
  onToggle,
  otherFields,
  sectionHasScore,
  first,
  last,
}: {
  field: FormField;
  onChange: (f: FormField) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  expanded: boolean;
  onToggle: () => void;
  otherFields: FormField[];
  sectionHasScore: boolean;
  first: boolean;
  last: boolean;
}) {
  const meta = FIELD_TYPES.find((t) => t.value === field.type);
  const set = (patch: Partial<FormField>) => onChange({ ...field, ...patch });
  const opts = normOpts(field.options);
  const cond = field.showIf;
  const condMode = !cond ? "" : cond.notEmpty ? "notEmpty" : cond.in ? "in" : "equals";
  const target = otherFields.find((f) => f.key === cond?.field);
  const targetOpts = normOpts(target?.options);

  return (
    <div className={cn("rounded-xl border bg-surface", expanded ? "border-primary-300 shadow-soft" : "border-border")}>
      <div className="flex items-center gap-2 px-3 py-2">
        <button type="button" onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <ChevronDown className={cn("size-4 shrink-0 text-subtle transition-transform", !expanded && "-rotate-90")} />
          <span className="truncate text-sm font-semibold">{field.label || <i className="text-subtle">(tanpa label)</i>}</span>
          <Badge>{meta?.label ?? field.type}</Badge>
          {field.required && <Badge tone="danger">Wajib</Badge>}
          {field.showIf && <Badge tone="info">Kondisional</Badge>}
        </button>
        <div className="flex shrink-0 gap-0.5">
          <Button variant="ghost" size="icon-sm" onClick={() => onMove(-1)} disabled={first} aria-label="Naik">
            <ArrowUp />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => onMove(1)} disabled={last} aria-label="Turun">
            <ArrowDown />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={onDuplicate} aria-label="Duplikat">
            <Copy />
          </Button>
          <Button variant="danger-ghost" size="icon-sm" onClick={onRemove} aria-label="Hapus field">
            <Trash2 />
          </Button>
        </div>
      </div>

      {expanded && (
        <div className="space-y-4 border-t border-border p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Label / pertanyaan">
              <Input value={field.label ?? ""} onChange={(e) => set({ label: e.target.value })} />
            </Field>
            <Field label="Tipe">
              <Select
                value={field.type}
                onChange={(e) => {
                  const type = e.target.value as FormField["type"];
                  // Tipe pilihan tanpa opsi tidak bisa disimpan — isi dua opsi awal agar langsung bisa diedit.
                  const butuhOpsi = FIELD_TYPES.find((t) => t.value === type)?.hasOptions && !field.options?.length;
                  set(butuhOpsi ? { type, options: [{ value: "Opsi 1", label: "Opsi 1" }, { value: "Opsi 2", label: "Opsi 2" }] } : { type });
                }}
                options={FIELD_TYPES.map((t) => ({ value: t.value, label: t.label }))}
              />
            </Field>
            <Field label="Kunci data" hint="Nama penyimpanan. Jangan diubah jika template sudah dipakai.">
              {/* Sanitasi ringan saat mengetik (garis bawah di akhir tetap boleh); dirapikan saat blur. */}
              <Input
                value={field.key}
                onChange={(e) => set({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 50) })}
                onBlur={() => set({ key: toKey(field.key || field.label || "field") })}
                className="font-mono text-xs"
              />
            </Field>
            <Field label="Lebar">
              <Select value={String(field.span ?? 1)} onChange={(e) => set({ span: Number(e.target.value) as 1 | 2 | 3 })} options={[{ value: "1", label: "1 kolom" }, { value: "2", label: "2 kolom" }, { value: "3", label: "Penuh (3 kolom)" }]} />
            </Field>
          </div>

          {field.type !== "info" && (
            <div className="flex flex-wrap gap-4">
              <Checkbox label="Wajib diisi" checked={Boolean(field.required)} onChange={(e) => set({ required: e.target.checked })} />
            </div>
          )}

          {meta?.hasOptions && (
            <Field label={`Opsi${sectionHasScore ? " (dengan skor)" : ""}`}>
              <OptionsEditor options={opts} onChange={(o) => set({ options: o.map((x) => (x.score === undefined && x.value === x.label ? x.value : x)) })} withScore={sectionHasScore} />
            </Field>
          )}

          {(meta?.numeric || field.type === "text") && (
            <div className="grid gap-3 sm:grid-cols-3">
              {meta?.numeric && (
                <>
                  <Field label="Minimal">
                    <AngkaInput value={field.min ?? ""} onChange={(v) => set({ min: opsional(v) })} />
                  </Field>
                  <Field label="Maksimal" error={field.min != null && field.max != null && field.max < field.min ? "Maksimal harus ≥ minimal" : undefined}>
                    <AngkaInput value={field.max ?? ""} onChange={(v) => set({ max: opsional(v) })} invalid={field.min != null && field.max != null && field.max < field.min} />
                  </Field>
                </>
              )}
              <Field label="Satuan">
                <Input value={field.unit ?? ""} onChange={(e) => set({ unit: e.target.value || undefined })} placeholder="kg, mmHg" />
              </Field>
            </div>
          )}

          {["text", "textarea", "number"].includes(field.type) && (
            <Field label="Placeholder">
              <Input value={field.placeholder ?? ""} onChange={(e) => set({ placeholder: e.target.value || undefined })} />
            </Field>
          )}
          {field.type !== "info" && (
            <Field label="Teks bantuan">
              <Input value={field.help ?? ""} onChange={(e) => set({ help: e.target.value || undefined })} />
            </Field>
          )}

          {/* Kondisi tampil */}
          <div className="rounded-lg bg-surface-2 p-3">
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-subtle">Tampilkan hanya jika…</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <Select
                value={cond?.field ?? ""}
                onChange={(e) => set({ showIf: e.target.value ? { field: e.target.value, equals: "" } : undefined })}
                placeholder="Selalu tampil"
                options={otherFields.filter((f) => f.type !== "info").map((f) => ({ value: f.key, label: f.label || f.key }))}
              />
              {cond && (
                <>
                  <Select
                    value={condMode}
                    onChange={(e) => {
                      const m = e.target.value;
                      set({ showIf: m === "notEmpty" ? { field: cond.field, notEmpty: true } : m === "in" ? { field: cond.field, in: [] } : { field: cond.field, equals: "" } });
                    }}
                    options={[{ value: "equals", label: "bernilai" }, { value: "in", label: "salah satu dari" }, { value: "notEmpty", label: "sudah diisi" }]}
                  />
                  {condMode === "equals" &&
                    (targetOpts.length ? (
                      <Select value={cond.equals ?? ""} onChange={(e) => set({ showIf: { field: cond.field, equals: e.target.value } })} placeholder="— nilai —" options={targetOpts.map((o) => ({ value: o.value, label: o.label }))} />
                    ) : (
                      <Input value={cond.equals ?? ""} onChange={(e) => set({ showIf: { field: cond.field, equals: e.target.value } })} placeholder="nilai" />
                    ))}
                  {condMode === "in" && (
                    <div className="flex flex-wrap gap-1.5">
                      {targetOpts.map((o) => {
                        const on = cond.in?.includes(o.value);
                        return (
                          <button
                            type="button"
                            key={o.value}
                            onClick={() => set({ showIf: { field: cond.field, in: on ? cond.in!.filter((x) => x !== o.value) : [...(cond.in ?? []), o.value] } })}
                            className={cn("rounded-md border px-2 py-0.5 text-xs", on ? "border-primary-600 bg-primary-soft" : "border-border-strong")}
                          >
                            {o.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
