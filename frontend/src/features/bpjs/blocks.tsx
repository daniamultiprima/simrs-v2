"use client";

/**
 * Blok bangunan halaman BPJS agar seragam & ringkas:
 *  - LookupPanel     : form pencarian kecil → panggil endpoint GET → tampilkan hasil (DataView)
 *  - SimpleFormModal : form isian dari definisi field → kirim POST/PUT/DELETE
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Search } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { UangInput } from "@/components/ui/standar-input";
import { Field, FormGrid } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/feedback";
import { Combobox } from "@/components/ui/combobox";
import { BpjsErrorState, DataView, rincianGalat } from "./components";
import { hariIni } from "./api";

export type FieldDef = {
  key: string;
  label: string;
  /** `money` = rupiah (format Indonesia "1.500.000"); nilai dikirim ke submit sebagai teks angka biasa ("1500000"). */
  type?: "text" | "date" | "select" | "textarea" | "number" | "money" | "icd10" | "icd9";
  /** Tanggal maksimum (YYYY-MM-DD), mis. hari ini untuk tanggal bayar. */
  max?: string;
  options?: { value: string; label: string }[];
  required?: boolean;
  hint?: string;
  span?: boolean;
  default?: string | (() => string);
  upper?: boolean;
  /** Nomor berupa digit saja (mis. No. kartu JKN = 13): keyboard angka, spasi/tanda hubung dibuang, dipotong ke panjang ini. */
  digits?: number;
};

const initialValues = (fields: FieldDef[], initial?: Record<string, string>) =>
  Object.fromEntries(fields.map((f) => [f.key, initial?.[f.key] ?? (typeof f.default === "function" ? f.default() : f.default ?? (f.type === "date" ? hariIni() : ""))]));

function FieldInput({ f, value, onChange }: { f: FieldDef; value: string; onChange: (v: string) => void }) {
  if (f.type === "select") return <Select value={value} onChange={(e) => onChange(e.target.value)} options={f.options ?? []} />;
  if (f.type === "textarea") return <Textarea rows={2} value={value} onChange={(e) => onChange(e.target.value)} />;
  if (f.type === "icd10" || f.type === "icd9")
    return <Combobox endpoint={f.type === "icd10" ? "/lookup/icd10" : "/lookup/icd9"} minChars={2} value={value || null} initialLabel={value} onChange={(v) => onChange(String(v ?? ""))} placeholder="Cari kode / nama" />;
  // <input type="number"> membaca "200.000,50" sebagai 200,0005 (salah 1000×) → uang wajib UangInput.
  if (f.type === "money") return <UangInput value={value === "" ? "" : Number(value)} onChange={(n) => onChange(n === "" ? "" : String(n))} />;
  if (f.digits) return <Input inputMode="numeric" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, f.digits))} placeholder={`${f.digits} digit`} />;
  return <Input max={f.type === "date" ? f.max : undefined} type={f.type === "date" ? "date" : f.type === "number" ? "number" : "text"} value={value} onChange={(e) => onChange(f.upper ? e.target.value.toUpperCase() : e.target.value)} />;
}

/** Pesan spesifik saat `build` menolak isian: no. kartu BPJS 13 digit, NIK 16 digit, atau kolom pertama yang kosong. */
function alasanTidakValid(fields: FieldDef[], v: Record<string, string>) {
  for (const f of fields) {
    const x = (v[f.key] ?? "").trim();
    if (!x) continue;
    if ((f.key === "noka" || /no\.? ?kartu/i.test(f.label)) && !/^\d{13}$/.test(x)) return `${f.label} harus 13 digit angka`;
    if ((f.key === "nik" || /^NIK/.test(f.label)) && !/^\d{16}$/.test(x)) return `${f.label} harus 16 digit angka`;
  }
  const kosong = fields.find((f) => f.type !== "select" && !(v[f.key] ?? "").trim());
  return kosong ? `${kosong.label} wajib diisi` : "Lengkapi isian pencarian";
}

/** Form pencarian + hasil. `path` dipanggil dengan nilai form; kembalikan null bila belum valid. */
export function LookupPanel({
  title,
  description,
  fields,
  build,
  render,
  autoRun,
  actions,
}: {
  title: string;
  description?: ReactNode;
  fields: FieldDef[];
  build: (v: Record<string, string>) => { path: string; query?: Record<string, string | number> } | null;
  render?: (data: unknown) => ReactNode;
  autoRun?: boolean;
  actions?: ReactNode;
}) {
  const [v, setV] = useState(() => initialValues(fields));
  const [req, setReq] = useState<{ path: string; query?: Record<string, string | number> } | null>(autoRun ? build(initialValues(fields)) : null);
  const { data, error, isFetching } = useQuery({
    queryKey: ["bpjs", "lookup", req],
    queryFn: ({ signal }) => api.get<unknown>(req!.path, req!.query, signal),
    enabled: Boolean(req),
    retry: false,
  });
  const run = () => {
    const r = build(v);
    if (!r) return toast.error(alasanTidakValid(fields, v));
    setReq({ ...r, query: { ...r.query, _t: Date.now() } });
  };
  return (
    <Card>
      <CardHeader title={title} description={description} actions={actions} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
        className="mb-4 flex flex-wrap items-end gap-3"
      >
        {fields.map((f) => (
          <Field key={f.key} label={f.label} className={f.span ? "min-w-64 flex-1" : "min-w-40"}>
            <FieldInput f={f} value={v[f.key] ?? ""} onChange={(x) => setV((o) => ({ ...o, [f.key]: x }))} />
          </Field>
        ))}
        <Button type="submit" icon={<Search />} loading={isFetching}>
          Cari
        </Button>
      </form>
      {error ? <BpjsErrorState error={error} /> : isFetching ? <Spinner /> : req && data !== undefined ? (render ? render(data) : <DataView data={data} />) : null}
    </Card>
  );
}

type SimpleFormProps = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: ReactNode;
  fields: FieldDef[];
  initial?: Record<string, string>;
  submitLabel?: string;
  submit: (v: Record<string, string>) => Promise<unknown>;
  children?: ReactNode;
};

/** Modal form generik. `submit` menerima nilai form (string semua). Isi form selalu baru setiap dibuka. */
export function SimpleFormModal(props: SimpleFormProps) {
  return props.open ? <SimpleFormInner {...props} /> : null;
}

function SimpleFormInner({
  open,
  onOpenChange,
  title,
  description,
  fields,
  initial,
  submitLabel = "Simpan",
  submit,
  children,
}: SimpleFormProps) {
  const [v, setV] = useState(() => initialValues(fields, initial));
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const go = async () => {
    const kosong = fields.filter((f) => f.required && !String(v[f.key] ?? "").trim());
    if (kosong.length) {
      setErrors(Object.fromEntries(kosong.map((f) => [f.key, `${f.label} wajib diisi`])));
      return;
    }
    setSaving(true);
    try {
      await submit(v);
      onOpenChange(false);
    } catch (e) {
      const fieldErr = e instanceof ApiError ? e.fields : undefined;
      if (fieldErr) setErrors(fieldErr);
      toast.error(errorMessage(e), { description: rincianGalat(fieldErr, fields.map((f) => f.key)) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button loading={saving} onClick={go}>{submitLabel}</Button>
        </>
      }
    >
      <FormGrid cols={2}>
        {fields.map((f) => (
          <Field key={f.key} label={f.label} required={f.required} hint={f.hint} error={errors[f.key]} className={f.span ? "sm:col-span-2" : undefined}>
            <FieldInput f={f} value={v[f.key] ?? ""} onChange={(x) => setV((o) => ({ ...o, [f.key]: x }))} />
          </Field>
        ))}
      </FormGrid>
      {children}
    </Modal>
  );
}

export const opsi = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
export const JNS_PELAYANAN = opsi({ "2": "Rawat jalan", "1": "Rawat inap" });
export const awalBulan = () => `${hariIni().slice(0, 8)}01`;
export const bulanIni = () => String(new Date().getMonth() + 1);
export const tahunIni = () => String(new Date().getFullYear());
export const BULAN = opsi(Object.fromEntries(["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"].map((n, i) => [String(i + 1), n])));
