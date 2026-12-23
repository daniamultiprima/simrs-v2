"use client";

/**
 * Editor satu bagian (section): judul, deskripsi, jumlah kolom, skor otomatis
 * (label + rentang interpretasi), dan daftar field.
 */
import { useState } from "react";
import { ArrowDown, ArrowUp, Calculator, Plus, Trash2 } from "lucide-react";
import type { FormField, FormSection } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { FieldEditor } from "./field-editor";
import { AngkaInput } from "@/components/ui/standar-input";
import { uniqueKey } from "./schema-utils";

type Range = NonNullable<FormSection["score"]>["ranges"][number];

export function SectionEditor({
  section,
  onChange,
  onRemove,
  onMove,
  first,
  last,
  usedKeys,
  allFields,
}: {
  section: FormSection;
  onChange: (s: FormSection) => void;
  onRemove: () => void;
  onMove: (dir: -1 | 1) => void;
  first: boolean;
  last: boolean;
  usedKeys: Set<string>;
  allFields: FormField[];
}) {
  const [open, setOpen] = useState<number | null>(null);
  const set = (patch: Partial<FormSection>) => onChange({ ...section, ...patch });
  const setFields = (fields: FormField[]) => set({ fields });

  const addField = () => {
    const key = uniqueKey("pertanyaan_baru", usedKeys);
    setFields([...section.fields, { key, label: "Pertanyaan baru", type: "text" }]);
    setOpen(section.fields.length);
  };
  const moveField = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= section.fields.length) return;
    const next = [...section.fields];
    [next[i], next[j]] = [next[j], next[i]];
    setFields(next);
    setOpen(j);
  };

  const score = section.score;
  const setRange = (i: number, patch: Partial<Range>) => set({ score: score && { ...score, ranges: score.ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)) } });

  return (
    <section className="rounded-2xl border border-border bg-surface-2/50 p-4">
      <div className="mb-3 flex items-start gap-2">
        <div className="grid flex-1 gap-2 sm:grid-cols-[1fr_140px]">
          <Input value={section.title} onChange={(e) => set({ title: e.target.value })} placeholder="Judul bagian" className="font-bold" />
          <Select value={String(section.columns ?? 2)} onChange={(e) => set({ columns: Number(e.target.value) as 1 | 2 | 3 })} options={[{ value: "1", label: "1 kolom" }, { value: "2", label: "2 kolom" }, { value: "3", label: "3 kolom" }]} />
          <Input value={section.description ?? ""} onChange={(e) => set({ description: e.target.value })} placeholder="Deskripsi (opsional)" className="sm:col-span-2" />
        </div>
        <div className="flex shrink-0 flex-col gap-0.5">
          <Button variant="ghost" size="icon-sm" onClick={() => onMove(-1)} disabled={first} aria-label="Bagian naik">
            <ArrowUp />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => onMove(1)} disabled={last} aria-label="Bagian turun">
            <ArrowDown />
          </Button>
          <Button variant="danger-ghost" size="icon-sm" onClick={onRemove} aria-label="Hapus bagian">
            <Trash2 />
          </Button>
        </div>
      </div>

      <div className="mb-3 rounded-xl border border-border bg-surface p-3">
        <Switch
          checked={Boolean(score)}
          onChange={(on) => set({ score: on ? { label: "Total skor", ranges: [{ min: 0, max: 0, label: "Rendah", tone: "success" }] } : undefined })}
          label={
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Calculator className="size-4" /> Hitung skor otomatis dari opsi
            </span>
          }
        />
        {score && (
          <div className="mt-3 space-y-2">
            <Field label="Label skor">
              <Input value={score.label} onChange={(e) => set({ score: { ...score, label: e.target.value } })} className="h-9" />
            </Field>
            <p className="text-xs font-semibold text-muted">Interpretasi skor</p>
            {score.ranges.map((r, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                {/* Kosong → 0; teks tidak valid → nilai terakhir yang sah dipertahankan. */}
                <AngkaInput value={r.min} onChange={(v) => setRange(i, { min: v === "" ? 0 : Number.isNaN(v) ? r.min : v })} className="h-9 w-20" aria-label="Skor min" />
                <span className="text-xs text-muted">s/d</span>
                <AngkaInput value={r.max} onChange={(v) => setRange(i, { max: v === "" ? 0 : Number.isNaN(v) ? r.max : v })} invalid={r.max < r.min} className="h-9 w-20" aria-label="Skor maks" />
                <Input value={r.label} onChange={(e) => setRange(i, { label: e.target.value })} className="h-9 min-w-40 flex-1" placeholder="Interpretasi" />
                <Select value={r.tone} onChange={(e) => setRange(i, { tone: e.target.value as Range["tone"] })} className="h-9 w-32" options={[{ value: "success", label: "Hijau" }, { value: "warning", label: "Kuning" }, { value: "danger", label: "Merah" }]} />
                <Button variant="danger-ghost" size="icon-sm" onClick={() => set({ score: { ...score, ranges: score.ranges.filter((_, j) => j !== i) } })} aria-label="Hapus rentang">
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button size="xs" variant="outline" icon={<Plus />} onClick={() => set({ score: { ...score, ranges: [...score.ranges, { min: 0, max: 0, label: "", tone: "warning" }] } })}>
              Tambah rentang
            </Button>
          </div>
        )}
      </div>

      <div className="space-y-2">
        {section.fields.map((f, i) => (
          <FieldEditor
            key={`${section.id}-${i}`}
            field={f}
            expanded={open === i}
            onToggle={() => setOpen(open === i ? null : i)}
            onChange={(nf) => setFields(section.fields.map((x, j) => (j === i ? nf : x)))}
            onRemove={() => setFields(section.fields.filter((_, j) => j !== i))}
            onMove={(d) => moveField(i, d)}
            onDuplicate={() => {
              const copy = { ...f, key: uniqueKey(f.key, usedKeys), label: `${f.label ?? ""} (salinan)` };
              setFields([...section.fields.slice(0, i + 1), copy, ...section.fields.slice(i + 1)]);
            }}
            otherFields={allFields.filter((x) => x.key !== f.key)}
            sectionHasScore={Boolean(score)}
            first={i === 0}
            last={i === section.fields.length - 1}
          />
        ))}
      </div>
      <Button size="sm" variant="secondary" icon={<Plus />} onClick={addField} className="mt-3">
        Tambah field
      </Button>
    </section>
  );
}
