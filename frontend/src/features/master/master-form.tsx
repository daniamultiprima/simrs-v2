"use client";

/**
 * FORM MASTER OTOMATIS — field dibangun dari definisi di config/master-resources.ts.
 * Validasi utama tetap di backend (Zod); di sini hanya cek wajib isi agar
 * pengguna langsung tahu sebelum menyimpan. Error dari server ditampilkan
 * tepat di field yang bersangkutan.
 */
import { useEffect } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { toastGagal } from "@/lib/umpan-balik";
import type { MasterField, MasterResource } from "@/config/master-resources";
import { Drawer } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input, Select, Switch, Textarea } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { useMasterSave, type Row } from "./api";
import { TarifPanel } from "./tarif-panel";
import { MasterSatusehatPanel } from "@/features/satusehat/master-satusehat-panel";
import { cekNik, hanyaDigit } from "@/lib/standar/identitas";
import { cekTelepon, normalTelepon } from "@/lib/standar/telepon";
import { CEK_FORMAT } from "@/lib/standar/form";
import { AngkaInput, NikInput, NpwpInput, TanggalInput, TeleponInput, UangInput } from "@/components/ui/standar-input";

type Values = Record<string, unknown>;

/** Validasi satu field (selaras skema Zod backend). Kembalikan pesan galat atau null. */
function cekField(f: MasterField, v: unknown): string | null {
  const kosong = v === "" || v === null || v === undefined;
  if (kosong) return null;
  if (f.type === "number" || f.type === "money") {
    const n = Number(v);
    if (Number.isNaN(n)) return "Harus berupa angka";
    if (f.integer && !Number.isInteger(n)) return "Harus bilangan bulat";
    if (f.type === "money" && n < 0) return "Tidak boleh negatif";
    if (f.min !== undefined && n < f.min) return `Minimal ${f.min}`;
    if (f.max !== undefined && n > f.max) return `Maksimal ${f.max}`;
    return null;
  }
  const s = String(v).trim();
  // Panjang dihitung pada bentuk SIMPAN, bukan tampilan bermasker ("0812-3456-7890", "3201 0101 …"):
  // telepon → E.164 (server menormalkan), NIK/NPWP/kode pos → digit saja.
  const panjang =
    f.format === "telepon" ? (normalTelepon(s) ?? s.replace(/[^\d+]/g, "")).length : f.format === "nik" || f.format === "npwp" || f.format === "kodePos" ? hanyaDigit(s).length : s.length;
  if (f.maxLength && panjang > f.maxLength) return `Maksimal ${f.maxLength} karakter`;
  if (f.format === "nik") return cekNik(s);
  if (f.format === "telepon") {
    const r = cekTelepon(s);
    return r.ok ? null : r.pesan;
  }
  if (f.format && CEK_FORMAT[f.format]) return CEK_FORMAT[f.format](s);
  if (f.pattern) {
    try {
      if (!new RegExp(f.pattern).test(s)) return f.patternMessage ?? "Format tidak valid";
    } catch {
      /* pola tidak valid — abaikan */
    }
  }
  return null;
}

/** Nilai awal form dari baris data (mode ubah) atau default (mode tambah). */
function initialValues(fields: MasterField[], row?: Row | null, preset?: Values): Values {
  const v: Values = {};
  for (const f of fields) {
    const raw = row ? row[f.key] : (preset?.[f.key] ?? f.default);
    if (f.type === "bool") v[f.key] = raw === undefined || raw === null ? Boolean(f.default) : Boolean(Number(raw));
    else if (f.type === "time") v[f.key] = raw ? String(raw).slice(0, 5) : "";
    else if (f.type === "relation") v[f.key] = raw ?? null;
    // Angka dari API → number (numeric Postgres "1.500" = 1,5; sebagai teks akan dibaca AngkaInput sebagai 1.500).
    else if ((f.type === "number" || f.type === "money") && raw !== undefined && raw !== null && raw !== "" && Number.isFinite(Number(raw))) v[f.key] = Number(raw);
    else v[f.key] = raw === undefined || raw === null ? "" : String(raw);
  }
  return v;
}

/** Ubah nilai form menjadi payload API (tipe yang benar, string kosong → null). */
function toPayload(fields: MasterField[], values: Values, isEdit: boolean): Values {
  const out: Values = {};
  for (const f of fields) {
    if (isEdit && f.createOnly) continue;
    const v = values[f.key];
    if (f.type === "bool") out[f.key] = Boolean(v);
    else if (f.type === "number" || f.type === "money") {
      out[f.key] = v === "" || v === null || v === undefined ? (f.type === "money" ? 0 : (f.default ?? null)) : Number(v);
    } else if (f.type === "relation") out[f.key] = v === "" || v === undefined ? null : v;
    else {
      const s = String(v ?? "").trim();
      out[f.key] = s === "" ? null : f.upper ? s.toUpperCase() : s;
    }
  }
  return out;
}

export function MasterForm({
  resource,
  open,
  onOpenChange,
  row,
  preset,
}: {
  resource: MasterResource;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  row?: Row | null;
  /** Nilai awal tambahan saat tambah (mis. kategori referensi dari tab aktif). */
  preset?: Values;
}) {
  const isEdit = Boolean(row);
  const save = useMasterSave(resource.key);
  const { register, handleSubmit, control, reset, setError, formState, watch, setValue } = useForm<Values>();
  const errors = formState.errors;

  useEffect(() => {
    if (open) reset(initialValues(resource.fields, row, preset));
  }, [open, row, preset, resource.fields, reset]);

  const onSubmit = handleSubmit(async (values) => {
    // Cegah kirim ganda (mis. Enter ditekan berulang saat permintaan masih berjalan).
    if (save.isPending) return;
    // Cek wajib isi & format di sisi klien.
    let invalid = false;
    for (const f of resource.fields) {
      if ((isEdit && f.createOnly) || f.type === "bool") continue;
      const v = values[f.key];
      if (f.required && (v === "" || v === null || v === undefined)) {
        setError(f.key, { message: `${f.label} wajib diisi` });
        invalid = true;
        continue;
      }
      const pesan = cekField(f, v);
      if (pesan) {
        setError(f.key, { message: pesan });
        invalid = true;
      }
    }
    for (const [k, msg] of Object.entries(resource.validate?.(values) ?? {})) {
      setError(k, { message: msg });
      invalid = true;
    }
    if (invalid) return;

    try {
      await save.mutateAsync({ id: row?.id, data: toPayload(resource.fields, values, isEdit) });
      toast.success(isEdit ? `Data ${resource.singular} diperbarui` : `Data ${resource.singular} ditambahkan`);
      onOpenChange(false);
    } catch (e) {
      toastGagal(e, { setFields: (f) => Object.entries(f).forEach(([k, msg]) => setError(k, { message: msg })) });
    }
  });

  const renderInput = (f: MasterField) => {
    const err = errors[f.key]?.message as string | undefined;
    const disabled = isEdit && f.createOnly;
    // Input bermasker sesuai standar data (lib/standar): NIK, NPWP, telepon.
    const Masker = f.format === "nik" ? NikInput : f.format === "npwp" ? NpwpInput : f.format === "telepon" ? TeleponInput : null;
    if (Masker && (f.type === "text" || f.type === undefined)) {
      return (
        <Controller
          control={control}
          name={f.key}
          render={({ field }) => <Masker value={(field.value as string) ?? ""} onChange={field.onChange} onBlur={field.onBlur} placeholder={f.placeholder} invalid={!!err} disabled={disabled} />}
        />
      );
    }
    switch (f.type) {
      case "textarea":
        return <Textarea {...register(f.key)} maxLength={f.maxLength} placeholder={f.placeholder} invalid={!!err} disabled={disabled} />;
      case "select":
        return <Select {...register(f.key)} placeholder="— Pilih —" options={f.options} invalid={!!err} disabled={disabled} />;
      case "bool":
        return (
          <Controller
            control={control}
            name={f.key}
            render={({ field }) => <Switch checked={Boolean(field.value)} onChange={field.onChange} label={field.value ? "Ya" : "Tidak"} disabled={disabled} />}
          />
        );
      case "relation":
        return (
          <Controller
            control={control}
            name={f.key}
            render={({ field }) => (
              <Combobox<string | number>
                endpoint={f.endpoint}
                // params boleh berisi array (mis. jenis=RAWAT_INAP&jenis=ICU) — api client mendukungnya.
                params={f.params as Record<string, string>}
                value={(field.value as string | number | null) ?? null}
                onChange={(v) => field.onChange(v)}
                initialLabel={row && f.labelKey ? String(row[f.labelKey] ?? "") || undefined : f.stringValue && field.value ? String(field.value) : undefined}
                minChars={f.minChars}
                invalid={!!err}
                disabled={disabled}
                placeholder={f.placeholder ?? `Pilih ${f.label.toLowerCase()}`}
              />
            )}
          />
        );
      case "money":
        // Rupiah (ISO 4217 IDR) dengan pemisah ribuan; `desimal` untuk harga satuan.
        return (
          <Controller
            control={control}
            name={f.key}
            render={({ field }) => <UangInput value={field.value as string | number} onChange={field.onChange} onBlur={field.onBlur} desimal={f.desimal ?? 0} invalid={!!err} disabled={disabled} />}
          />
        );
      case "number":
        // Format Indonesia ("1.500", "12,5") — input type=number di Chromium membaca "1.500" sebagai 1,5.
        return (
          <Controller
            control={control}
            name={f.key}
            render={({ field }) => <AngkaInput value={field.value as number | string} onChange={field.onChange} onBlur={field.onBlur} bulat={f.integer} invalid={!!err} disabled={disabled} />}
          />
        );
      case "date":
        // DD/MM/YYYY seragam di semua browser; nilai tetap ISO 8601 "YYYY-MM-DD".
        return (
          <Controller
            control={control}
            name={f.key}
            render={({ field }) => <TanggalInput value={(field.value as string) ?? ""} onChange={field.onChange} onBlur={field.onBlur} invalid={!!err} disabled={disabled} />}
          />
        );
      case "time":
        return <Input type="time" {...register(f.key)} invalid={!!err} disabled={disabled} />;
      default:
        return (
          <Input
            {...register(f.key)}
            maxLength={f.maxLength}
            placeholder={f.placeholder}
            inputMode={f.format === "nik" ? "numeric" : f.format === "telepon" ? "tel" : undefined}
            className={f.upper ? "uppercase" : undefined}
            invalid={!!err}
            disabled={disabled}
          />
        );
    }
  };

  return (
    <Drawer
      open={open}
      onOpenChange={onOpenChange}
      dismissable={false}
      width="max-w-2xl"
      title={isEdit ? `Ubah ${resource.singular}` : `Tambah ${resource.singular}`}
      description={resource.title}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button onClick={onSubmit} loading={formState.isSubmitting || save.isPending}>
            Simpan
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => (formState.isSubmitting || save.isPending ? e.preventDefault() : onSubmit(e))} noValidate className="space-y-8">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {resource.fields.map((f) => (
            <Field key={f.key} label={f.label} required={f.required} error={errors[f.key]?.message as string | undefined} hint={f.hint} className={f.span === 2 ? "sm:col-span-2" : undefined}>
              {renderInput(f)}
            </Field>
          ))}
        </div>
        {/* tombol submit tersembunyi agar Enter di input tetap menyimpan */}
        <button type="submit" className="hidden" />
      </form>
      {resource.extraPanel === "tarif" && row && <TarifPanel layananId={row.id} />}
      {resource.satusehatPanel && (
        <MasterSatusehatPanel
          kind={resource.satusehatPanel}
          row={row ? (row as Record<string, unknown> & { id: number }) : null}
          values={watch()}
          setField={(key, value) => setValue(key, value, { shouldDirty: true })}
        />
      )}
    </Drawer>
  );
}
