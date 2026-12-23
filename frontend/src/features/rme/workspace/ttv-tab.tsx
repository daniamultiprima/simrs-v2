"use client";

/**
 * Tab TANDA VITAL — input cepat (Tab/Enter antar kolom), tabel riwayat,
 * dan grafik tren. Skor NEWS2 dihitung server & tampil langsung.
 */
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Activity, Plus, Trash2 } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { angka, jam, tanggalJam, toInputDateTime } from "@/lib/format";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { DataTable } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { useConfirm } from "@/components/ui/confirm";
import { useTtv, useTtvMutations, type TtvInput } from "../api";
import { News2Badge, useNow } from "../components";
import { PenandaAlatBantu } from "@/components/samd/penanda-alat-bantu";
import type { Ttv } from "../types";
import { TTV, cekTtv } from "@/lib/standar";

/** Nilai ukur = number dari AngkaInput ("37,5" → 37.5; NaN bila teks tidak valid), teks lain = string. */
type Form = Record<string, string | number>;
const EMPTY: Form = { waktu: "", sistolik: "", diastolik: "", nadi: "", respirasi: "", suhu: "", spo2: "", kesadaran: "ALERT", oksigen_tambahan: "0", gcs_e: "", gcs_v: "", gcs_m: "", skala_nyeri: "", berat_badan: "", tinggi_badan: "", gula_darah: "", catatan: "" };

/**
 * Batas fisiologis, satuan & presisi dari kamus standar TTV (lib/standar/klinis: LOINC + UCUM) —
 * sumber yang sama dengan validasi backend (rme/ttv.js).
 */
const FIELDS: { key: string; label: string; unit?: string; step?: string; min: number; max: number; int?: boolean }[] = (
  ["sistolik", "diastolik", "nadi", "respirasi", "suhu", "spo2", "skala_nyeri", "berat_badan", "tinggi_badan"] as const
).map((key) => {
  const d = TTV[key];
  return {
    key,
    label: key === "skala_nyeri" ? "Nyeri (NRS 0–10)" : d.label,
    unit: key === "skala_nyeri" ? undefined : d.satuan,
    step: d.desimal ? String(1 / 10 ** d.desimal) : "1",
    min: d.min,
    max: d.maks,
    int: d.desimal === 0,
  };
});
const GCS_MAX = { gcs_e: 4, gcs_v: 5, gcs_m: 6 } as const;
const EDIT_HOURS = 24;

/** Validasi di sisi klien agar pesan muncul per kolom sebelum dikirim. */
function validasi(form: Form): Record<string, string> {
  const e: Record<string, string> = {};
  for (const f of FIELDS) {
    const v = form[f.key];
    if (v === "") continue;
    const n = Number(v);
    if (Number.isNaN(n)) e[f.key] = "Harus berupa angka";
    else if (f.int && !Number.isInteger(n)) e[f.key] = `${f.label} harus bilangan bulat`;
    else if (n < f.min || n > f.max) e[f.key] = `Rentang ${f.min}–${f.max}`;
  }
  for (const [k, max] of Object.entries(GCS_MAX)) {
    const v = form[k];
    if (v !== "" && (!Number.isInteger(Number(v)) || Number(v) < 1 || Number(v) > max)) e[k] = `GCS ${k.slice(-1).toUpperCase()} 1–${max}`;
  }
  if (!e.sistolik && !e.diastolik && form.sistolik && form.diastolik && Number(form.diastolik) >= Number(form.sistolik)) e.diastolik = "Diastolik harus lebih kecil dari sistolik";
  const ukur = Object.entries(form).some(([k, v]) => v !== "" && !["waktu", "kesadaran", "oksigen_tambahan", "catatan"].includes(k));
  if (!ukur) e._ = "Isi minimal satu tanda vital";
  if (form.waktu && String(form.waktu) > toInputDateTime()) e.waktu = "Waktu tidak boleh melebihi sekarang";
  return e;
}

export function TtvTab({ kunjunganId, writable, userId }: { kunjunganId: number; writable: boolean; userId?: number }) {
  const { data, isLoading } = useTtv(kunjunganId);
  const { create, remove } = useTtvMutations(kunjunganId);
  const confirm = useConfirm();
  const [form, setForm] = useState<Form>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: string, v: string | number) => setForm((f) => ({ ...f, [k]: v }));
  // Di luar rentang normal dewasa → peringatan kuning (tetap boleh disimpan).
  const peringatan = useMemo(() => cekTtv(form).peringatan, [form]);
  const now = useNow(60_000);
  const bolehHapus = (t: Ttv) => writable && t.created_by === userId && now - new Date(t.created_at.replace(" ", "T")).getTime() <= EDIT_HOURS * 3_600_000;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (create.isPending) return;
    const errs = validasi(form);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    const payload: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(form)) {
      if (k === "oksigen_tambahan") payload[k] = v === "1";
      else if (k === "waktu") {
        if (v) payload.waktu = String(v).replace("T", " ");
      } else if (v !== "") payload[k] = ["kesadaran", "gula_darah", "catatan"].includes(k) ? String(v).trim() : Number(v);
    }
    try {
      const r = await create.mutateAsync(payload as TtvInput);
      toast.success(`TTV tersimpan · NEWS2 ${r.news2.skor ?? "-"}`);
      if (r.news2.risiko === "TINGGI") toast.warning("NEWS2 TINGGI — segera lapor DPJP / tim reaksi cepat.", { duration: 10_000 });
      setForm(EMPTY);
    } catch (err) {
      toastGagal(err, { setFields: setErrors });
    }
  };

  const onDelete = async (t: Ttv) => {
    const r = await confirm({ title: "Hapus data TTV?", tone: "danger", reason: true, confirmText: "Hapus" });
    if (!r || r === true) return;
    try {
      await remove.mutateAsync({ id: t.id, alasan: r.reason });
      toast.success("Data TTV dihapus");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  // Data grafik: urut waktu menaik, maksimal 30 titik terakhir.
  const chart = useMemo(
    () =>
      [...(data ?? [])]
        .reverse()
        .slice(-30)
        .map((t) => ({ waktu: jam(t.waktu), Sistolik: t.sistolik, Diastolik: t.diastolik, Nadi: t.nadi, Suhu: t.suhu, SpO2: t.spo2 })),
    [data],
  );

  return (
    <div className="space-y-5">
      {writable && (
        <Card>
          <CardHeader title="Input tanda vital" description="Kosongkan yang tidak diukur. Skor NEWS2 dihitung otomatis." icon={<Activity />} />
          <PenandaAlatBantu fitur="EWS" className="mb-3" />
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {FIELDS.map((f) => (
                <Field key={f.key} label={f.label} error={errors[f.key]} hint={peringatan[f.key] ? <span className="text-warning">Di luar normal dewasa</span> : undefined}>
                  {/* Format Indonesia: suhu "37,5" (input type=number di Chromium menolak koma). */}
                  <AngkaInput bulat={f.int} value={form[f.key]} onChange={(v) => set(f.key, v)} trailing={f.unit} invalid={!!errors[f.key]} placeholder={`${f.min}–${f.max}`} />
                </Field>
              ))}
              <Field label="Kesadaran (AVPU)">
                <Select
                  value={form.kesadaran}
                  onChange={(e) => set("kesadaran", e.target.value)}
                  options={[
                    { value: "ALERT", label: "Alert" },
                    { value: "CONFUSION", label: "Confusion (baru)" },
                    { value: "VERBAL", label: "Verbal" },
                    { value: "PAIN", label: "Pain" },
                    { value: "UNRESPONSIVE", label: "Unresponsive" },
                  ]}
                />
              </Field>
              <Field label="Oksigen tambahan">
                <Select value={form.oksigen_tambahan} onChange={(e) => set("oksigen_tambahan", e.target.value)} options={[{ value: "0", label: "Tidak (udara ruang)" }, { value: "1", label: "Ya" }]} />
              </Field>
              <Field label="GCS E / V / M" error={errors.gcs_e || errors.gcs_v || errors.gcs_m}>
                <div className="flex gap-1.5">
                  {(["gcs_e", "gcs_v", "gcs_m"] as const).map((g) => (
                    <AngkaInput key={g} bulat value={form[g]} onChange={(v) => set(g, v)} aria-label={`GCS ${g.slice(-1).toUpperCase()} (1–${GCS_MAX[g]})`} placeholder={g.slice(-1).toUpperCase()} invalid={!!errors[g]} />
                  ))}
                </div>
              </Field>
              <Field label="Gula darah (GDS)">
                <Input value={form.gula_darah} onChange={(e) => set("gula_darah", e.target.value)} trailing="mg/dL" maxLength={20} placeholder="mis. 110 / HI" />
              </Field>
              <Field label="Waktu pengukuran" hint="Kosongkan bila diukur sekarang" error={errors.waktu}>
                <Input type="datetime-local" value={form.waktu} max={toInputDateTime()} onChange={(e) => set("waktu", e.target.value)} invalid={!!errors.waktu} />
              </Field>
              <Field label="Catatan" className="sm:col-span-2">
                <Input value={form.catatan} onChange={(e) => set("catatan", e.target.value)} maxLength={255} />
              </Field>
            </div>
            {errors._ && <p className="text-sm font-medium text-danger">{errors._}</p>}
            <div className="flex justify-end">
              <Button type="submit" icon={<Plus />} loading={create.isPending}>
                Simpan TTV
              </Button>
            </div>
          </form>
        </Card>
      )}

      {chart.length >= 2 && (
        <Card>
          <CardHeader title="Tren tanda vital" />
          <div className="h-64" role="img" aria-label="Grafik tren tanda vital">
            <ResponsiveContainer>
              <LineChart data={chart} margin={{ top: 5, right: 10, left: -15, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                <XAxis dataKey="waktu" tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                <YAxis tick={{ fontSize: 11, fill: "var(--text-muted)" }} />
                <Tooltip contentStyle={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="Sistolik" stroke="var(--brand)" strokeWidth={2} dot={false} connectNulls />
                <Line type="monotone" dataKey="Diastolik" stroke="color-mix(in oklab, var(--brand) 50%, white)" strokeWidth={2} dot={false} connectNulls />
                <Line type="monotone" dataKey="Nadi" stroke="var(--danger)" strokeWidth={2} dot={false} connectNulls />
                <Line type="monotone" dataKey="SpO2" stroke="var(--info)" strokeWidth={2} dot={false} connectNulls />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      <Card padded={false}>
        <DataTable<Ttv>
          rows={data}
          loading={isLoading}
          rowKey={(t) => t.id}
          empty={<EmptyState icon={<Activity />} title="Belum ada data tanda vital" />}
          columns={[
            { key: "waktu", header: "Waktu", cell: (t) => <span className="whitespace-nowrap">{tanggalJam(t.waktu)}</span> },
            { key: "td", header: "TD", cell: (t) => (t.sistolik ? `${t.sistolik}/${t.diastolik ?? "-"}` : "-"), className: "tabular" },
            { key: "nadi", header: "Nadi", cell: (t) => t.nadi ?? "-", className: "tabular" },
            { key: "rr", header: "RR", cell: (t) => t.respirasi ?? "-", className: "tabular" },
            { key: "suhu", header: "Suhu", cell: (t) => (t.suhu == null ? "-" : angka(t.suhu, 1)), className: "tabular" },
            { key: "spo2", header: "SpO₂", cell: (t) => (t.spo2 ? `${t.spo2}%${t.oksigen_tambahan ? " (O₂)" : ""}` : "-"), className: "tabular" },
            { key: "gcs", header: "GCS", cell: (t) => t.gcs_total ?? "-", hideOnMobile: true },
            { key: "news", header: "NEWS2", cell: (t) => <News2Badge skor={t.news2.skor} risiko={t.news2.risiko} compact /> },
            { key: "petugas", header: "Petugas", cell: (t) => <span className="text-muted">{t.petugas_nama ?? "-"}</span>, hideOnMobile: true },
            {
              key: "aksi",
              header: "",
              align: "right",
              cell: (t) =>
                bolehHapus(t) ? (
                  <Button variant="danger-ghost" size="icon-sm" onClick={() => onDelete(t)} aria-label="Hapus">
                    <Trash2 />
                  </Button>
                ) : null,
            },
          ]}
        />
      </Card>
    </div>
  );
}
