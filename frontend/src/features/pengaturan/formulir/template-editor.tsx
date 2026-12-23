"use client";

/**
 * EDITOR TEMPLATE FORMULIR ASESMEN.
 *   Kiri  : pembangun terstruktur (bagian & field) — atau mode JSON lanjutan
 *   Kanan : pratinjau langsung memakai <DynamicForm> (persis seperti di RME)
 *
 * Versi template otomatis naik saat skema diubah. Isian asesmen lama tetap
 * menyimpan nomor versi saat diisi, jadi data lama tetap terbaca.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Braces, CheckCircle2, Eye, LayoutList, Plus, RotateCcw } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import type { FormTemplate, JenisKunjungan } from "@/lib/types";
import { DynamicForm, validateDynamicForm, type FormData } from "@/components/forms/dynamic-form";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";
import { allKeys, cleanSkema, KATEGORI_FORM, uniqueKey, validateSkema, type Skema } from "./schema-utils";
import { SectionEditor } from "./section-editor";

const JENIS: { value: JenisKunjungan; label: string }[] = [
  { value: "RJ", label: "Rawat Jalan" },
  { value: "IGD", label: "IGD" },
  { value: "RI", label: "Rawat Inap" },
];

type Meta = { kode: string; nama: string; kategori: string; berlaku_untuk: JenisKunjungan[]; aktif: boolean; urutan: number };

const EMPTY_SKEMA: Skema = { sections: [{ id: "bagian_1", title: "Bagian 1", columns: 2, fields: [{ key: "catatan", label: "Catatan", type: "textarea" }] }] };

export function TemplateEditor({ id }: { id: number | null }) {
  const router = useRouter();
  const qc = useQueryClient();
  const isNew = id === null;
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["master", "form-template", "detail", id],
    queryFn: () => api.get<FormTemplate & { urutan: number }>(`/master/form-template/${id}`),
    enabled: !isNew,
  });

  const [meta, setMeta] = useState<Meta>({ kode: "", nama: "", kategori: "ASESMEN_MEDIS", berlaku_untuk: ["RJ", "IGD", "RI"], aktif: true, urutan: 0 });
  const [skema, setSkema] = useState<Skema>(EMPTY_SKEMA);
  const [mode, setMode] = useState<"builder" | "json">("builder");
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [preview, setPreview] = useState<FormData>({});
  const [previewErrors, setPreviewErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [metaErrors, setMetaErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!data) return;
    setMeta({ kode: data.kode, nama: data.nama, kategori: data.kategori, berlaku_untuk: data.berlaku_untuk, aktif: Boolean(data.aktif), urutan: data.urutan ?? 0 });
    setSkema(data.skema);
  }, [data]);

  const problems = useMemo(() => validateSkema(skema), [skema]);
  const skemaChanged = !isNew && data ? JSON.stringify(cleanSkema(skema)) !== JSON.stringify(cleanSkema(data.skema)) : true;
  const used = useMemo(() => allKeys(skema), [skema]);
  const allFields = useMemo(() => skema.sections.flatMap((s) => s.fields), [skema]);

  const switchMode = (m: "builder" | "json") => {
    if (m === "json") {
      setJsonText(JSON.stringify(cleanSkema(skema), null, 2));
      setJsonError(null);
    } else if (mode === "json") {
      // Terapkan JSON dulu sebelum kembali ke builder.
      try {
        const parsed = JSON.parse(jsonText);
        const errs = validateSkema(parsed);
        if (errs.length) return setJsonError(errs.slice(0, 5).join(" · "));
        setSkema(parsed);
      } catch (e) {
        return setJsonError(`JSON tidak valid: ${(e as Error).message}`);
      }
    }
    setMode(m);
  };

  const addSection = () => {
    const ids = new Set(skema.sections.map((s) => s.id));
    let n = skema.sections.length + 1;
    while (ids.has(`bagian_${n}`)) n++;
    setSkema({ sections: [...skema.sections, { id: `bagian_${n}`, title: `Bagian ${n}`, columns: 2, fields: [{ key: uniqueKey("pertanyaan", used), label: "Pertanyaan", type: "text" }] }] });
  };
  const moveSection = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= skema.sections.length) return;
    const next = [...skema.sections];
    [next[i], next[j]] = [next[j], next[i]];
    setSkema({ sections: next });
  };

  const save = async () => {
    let current = skema;
    if (mode === "json") {
      try {
        current = JSON.parse(jsonText);
      } catch (e) {
        return setJsonError(`JSON tidak valid: ${(e as Error).message}`);
      }
    }
    const errs = validateSkema(current);
    const me: Record<string, string> = {};
    if (!/^[A-Z0-9_]{2,60}$/.test(meta.kode)) me.kode = "Huruf besar, angka, garis bawah (2–60)";
    if (!meta.nama.trim()) me.nama = "Nama wajib diisi";
    if (!meta.berlaku_untuk.length) me.berlaku_untuk = "Pilih minimal satu jenis kunjungan";
    setMetaErrors(me);
    if (errs.length || Object.keys(me).length) {
      toast.error(errs[0] ?? Object.values(me)[0]);
      return;
    }
    const cleaned = cleanSkema(current);
    const changed = isNew || JSON.stringify(cleaned) !== JSON.stringify(cleanSkema(data!.skema));
    const body = { ...meta, skema: cleaned, versi: isNew ? 1 : changed ? (data!.versi ?? 1) + 1 : data!.versi };
    setSaving(true);
    try {
      const res = isNew ? await api.post<FormTemplate>("/master/form-template", body) : await api.patch<FormTemplate>(`/master/form-template/${id}`, body);
      // Nomor versi ditentukan server (naik hanya bila skema benar-benar berubah; versi lama diarsip).
      toast.success(isNew ? "Template dibuat" : res.versi !== data!.versi ? `Template disimpan — versi ${res.versi}` : "Template disimpan");
      qc.invalidateQueries({ queryKey: ["master", "form-template"] });
      if (isNew) router.replace(`/pengaturan/formulir/${res.id}`);
      else refetch();
    } catch (e) {
      if (e instanceof ApiError && e.code === "DUPLICATE") toast.error("Kode template sudah dipakai");
      else toastGagal(e, { setFields: setMetaErrors });
    } finally {
      setSaving(false);
    }
  };

  if (!isNew && isLoading) return <Spinner />;
  if (!isNew && error) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/pengaturan/formulir" className="inline-flex items-center gap-1 text-xs font-medium text-subtle hover:text-fg">
            <ArrowLeft className="size-3.5" /> Formulir Asesmen
          </Link>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight">
            {isNew ? "Template Baru" : meta.nama || "Template"} {!isNew && <Badge tone="primary">v{data?.versi}</Badge>}{" "}
            {!isNew && skemaChanged && <Badge tone="warning">akan jadi v{(data?.versi ?? 1) + 1}</Badge>}
          </h1>
        </div>
        <div className="flex gap-2">
          <div className="flex rounded-lg bg-surface-2 p-1">
            <button type="button" onClick={() => switchMode("builder")} className={cn("inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold", mode === "builder" ? "bg-surface shadow-soft" : "text-muted")}>
              <LayoutList className="size-4" /> Builder
            </button>
            <button type="button" onClick={() => switchMode("json")} className={cn("inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-semibold", mode === "json" ? "bg-surface shadow-soft" : "text-muted")}>
              <Braces className="size-4" /> JSON
            </button>
          </div>
          <Button onClick={save} loading={saving}>
            Simpan
          </Button>
        </div>
      </div>

      <Card>
        <FormGrid cols={4}>
          <Field label="Kode" required error={metaErrors.kode}>
            <Input value={meta.kode} onChange={(e) => setMeta({ ...meta, kode: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "") })} disabled={!isNew} className="font-mono" invalid={!!metaErrors.kode} />
          </Field>
          <Field label="Nama formulir" required error={metaErrors.nama} className="lg:col-span-2">
            <Input value={meta.nama} onChange={(e) => setMeta({ ...meta, nama: e.target.value })} invalid={!!metaErrors.nama} />
          </Field>
          <Field label="Kategori">
            <Select value={meta.kategori} onChange={(e) => setMeta({ ...meta, kategori: e.target.value })} options={KATEGORI_FORM.map((k) => ({ value: k, label: k.replaceAll("_", " ") }))} />
          </Field>
          <Field label="Berlaku untuk" error={metaErrors.berlaku_untuk} className="lg:col-span-2">
            <div className="flex flex-wrap gap-2">
              {JENIS.map((j) => {
                const on = meta.berlaku_untuk.includes(j.value);
                return (
                  <button
                    type="button"
                    key={j.value}
                    onClick={() => setMeta({ ...meta, berlaku_untuk: on ? meta.berlaku_untuk.filter((x) => x !== j.value) : [...meta.berlaku_untuk, j.value] })}
                    className={cn("h-10 rounded-lg border px-4 text-sm font-semibold", on ? "border-primary-600 bg-primary-soft text-primary-700 dark:text-primary-300" : "border-border-strong")}
                  >
                    {j.label}
                  </button>
                );
              })}
            </div>
          </Field>
          <Field label="Urutan tampil">
            <AngkaInput bulat value={meta.urutan} onChange={(v) => setMeta({ ...meta, urutan: v === "" ? 0 : Number.isInteger(v) ? v : meta.urutan })} />
          </Field>
          <div className="flex items-end pb-2">
            <Switch checked={meta.aktif} onChange={(v) => setMeta({ ...meta, aktif: v })} label={meta.aktif ? "Aktif" : "Nonaktif"} />
          </div>
        </FormGrid>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* ---- Kiri: builder / JSON ---- */}
        <div className="space-y-4">
          {mode === "builder" ? (
            <>
              {skema.sections.map((s, i) => (
                <SectionEditor
                  key={i}
                  section={s}
                  onChange={(ns) => setSkema({ sections: skema.sections.map((x, j) => (j === i ? ns : x)) })}
                  onRemove={() => skema.sections.length > 1 && setSkema({ sections: skema.sections.filter((_, j) => j !== i) })}
                  onMove={(d) => moveSection(i, d)}
                  first={i === 0}
                  last={i === skema.sections.length - 1}
                  usedKeys={used}
                  allFields={allFields}
                />
              ))}
              <Button variant="outline" icon={<Plus />} onClick={addSection} className="w-full">
                Tambah bagian
              </Button>
            </>
          ) : (
            <Card>
              <Field label="Skema JSON" error={jsonError ?? undefined} hint="Format: { sections: [{ id, title, columns, score?, fields: [...] }] } — lihat docs/FORM-DINAMIS.md">
                <Textarea value={jsonText} onChange={(e) => setJsonText(e.target.value)} rows={28} className="font-mono text-xs" spellCheck={false} />
              </Field>
              <Button size="sm" variant="secondary" className="mt-3" onClick={() => switchMode("builder")}>
                Terapkan & kembali ke builder
              </Button>
            </Card>
          )}

          {problems.length > 0 && mode === "builder" && (
            <Alert tone="warning" title={`${problems.length} hal perlu diperbaiki sebelum menyimpan`}>
              <ul className="list-disc pl-4">
                {problems.slice(0, 8).map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Alert>
          )}
        </div>

        {/* ---- Kanan: pratinjau ---- */}
        <div className="xl:sticky xl:top-20 xl:self-start">
          <div className="mb-3 flex items-center justify-between">
            <p className="flex items-center gap-2 text-sm font-bold">
              <Eye className="size-4" /> Pratinjau (seperti di RME)
            </p>
            <div className="flex gap-2">
              <Button size="xs" variant="ghost" icon={<RotateCcw />} onClick={() => { setPreview({}); setPreviewErrors({}); }}>
                Kosongkan
              </Button>
              <Button
                size="xs"
                variant="outline"
                icon={<CheckCircle2 />}
                onClick={() => {
                  const e = validateDynamicForm(skema, preview);
                  setPreviewErrors(e);
                  if (!Object.keys(e).length) toast.success("Isian lolos validasi");
                }}
              >
                Uji validasi
              </Button>
            </div>
          </div>
          <div className="scrollbar-thin max-h-[calc(100vh-8rem)] overflow-y-auto pr-1">
            {problems.length === 0 ? (
              <DynamicForm schema={skema} value={preview} onChange={setPreview} errors={previewErrors} />
            ) : (
              <Card>
                <p className="text-sm text-muted">Pratinjau tampil setelah skema valid.</p>
              </Card>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
