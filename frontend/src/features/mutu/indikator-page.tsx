"use client";

/**
 * Halaman INM (13 indikator mutu nasional) & indikator RS/unit (+ kelola definisi).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Settings2 } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { Field, FormGrid } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { AngkaInput } from "@/components/ui/standar-input";
import { formatTarget, useMutuMutation, type Indikator } from "./api";
import { CapaianView } from "./capaian-view";
import { FormError } from "@/components/ui/form-error";

export function InmPage() {
  return (
    <>
      <PageHeader title="Indikator Mutu Nasional" description="13 INM rumah sakit — capaian bulanan per RS / unit, sebagian dihitung otomatis dari data pelayanan (Permenkes 6/2026 Ps. 68)." />
      <CapaianView kategori="INM" />
    </>
  );
}

const KOSONG = { kode: "", nama: "", kategori: "RS" as "RS" | "UNIT" | "INM", unit_id: "", definisi: "", numerator: "", denominator: "", satuan: "PERSEN", arah: "NAIK", target: "" as number | "" };

export function IndikatorRsPage() {
  const { can } = useAuth();
  const [kat, setKat] = useState<"RS" | "UNIT">("RS");
  const [kelola, setKelola] = useState(false);
  const [edit, setEdit] = useState<Indikator | "baru" | null>(null);
  const [f, setF] = useState(KOSONG);
  const [err, setErr] = useState<string | null>(null);
  const list = useQuery({ queryKey: ["mutu", "indikator", "semua"], queryFn: () => api.get<Indikator[]>("/mutu/indikator"), enabled: kelola });
  const units = useQuery({ queryKey: ["unit", "options", "all"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options"), staleTime: 10 * 60_000 });
  const simpan = useMutuMutation((b: Record<string, unknown>) => (edit && edit !== "baru" ? api.patch(`/mutu/indikator/${edit.id}`, b) : api.post("/mutu/indikator", b)));

  const buka = (i: Indikator | "baru") => {
    setErr(null);
    setEdit(i);
    setF(i === "baru" ? KOSONG : { kode: i.kode, nama: i.nama, kategori: i.kategori, unit_id: i.unit_id ? String(i.unit_id) : "", definisi: i.definisi ?? "", numerator: i.numerator, denominator: i.denominator, satuan: i.satuan, arah: i.arah, target: i.target == null ? "" : Number(i.target) });
  };
  const submit = () => {
    setErr(null);
    if (f.target === "" || Number.isNaN(f.target)) return setErr("Target wajib diisi (angka, mis. 85 atau 12,5)");
    const isInm = edit !== "baru" && edit?.kategori === "INM";
    const body: Record<string, unknown> = { nama: f.nama, definisi: f.definisi || null, numerator: f.numerator, denominator: f.denominator, satuan: f.satuan, arah: f.arah, target: f.target };
    if (!isInm) Object.assign(body, { kode: f.kode, kategori: f.kategori, unit_id: f.kategori === "UNIT" && f.unit_id ? Number(f.unit_id) : null });
    return simpan
      .mutateAsync(body)
      .then(() => {
        toast.success("Indikator disimpan");
        setEdit(null);
      })
      .catch((e) => {
        setErr(e instanceof ApiError && e.fields ? Object.values(e.fields).join(" · ") : errorMessage(e));
        toastGagal(e);
      });
  };

  return (
    <>
      <PageHeader
        title="Indikator Mutu RS & Unit"
        description="Indikator prioritas rumah sakit dan indikator mutu unit."
        actions={
          can("mutu.kelola") && (
            <Button variant="outline" icon={<Settings2 />} onClick={() => setKelola((k) => !k)}>
              {kelola ? "Lihat capaian" : "Kelola indikator"}
            </Button>
          )
        }
      />
      {kelola ? (
        <Card padded={false}>
          <div className="flex items-center justify-between border-b border-border p-4">
            <p className="text-sm text-muted">Target INM dapat disesuaikan bila regulasi berubah; kode & kategori INM dikunci.</p>
            <Button size="sm" icon={<Plus />} onClick={() => buka("baru")}>
              Indikator baru
            </Button>
          </div>
          <DataTable<Indikator>
            rows={list.data}
            loading={list.isLoading}
            error={list.error ? errorMessage(list.error) : null}
            onRetry={() => list.refetch()}
            rowKey={(i) => i.id}
            onRowClick={(i) => buka(i)}
            columns={[
              { key: "kode", header: "Kode", className: "font-bold w-24" },
              { key: "nama", header: "Indikator" },
              { key: "kategori", header: "Kategori", cell: (i) => <Badge tone={i.kategori === "INM" ? "primary" : "neutral"}>{i.kategori}{i.unit_nama ? ` · ${i.unit_nama}` : ""}</Badge> },
              { key: "target", header: "Target", cell: (i) => <span className="whitespace-nowrap">{formatTarget(i)}</span> },
              { key: "sumber", header: "Sumber", cell: (i) => i.sumber_data },
            ]}
          />
        </Card>
      ) : (
        <>
          <div className="mb-4 inline-flex rounded-xl bg-surface-2 p-1">
            {(["RS", "UNIT"] as const).map((k) => (
              <button key={k} onClick={() => setKat(k)} className={`rounded-lg px-4 py-1.5 text-sm font-semibold ${kat === k ? "bg-surface shadow-soft" : "text-muted"}`}>
                {k === "RS" ? "Indikator prioritas RS" : "Indikator unit"}
              </button>
            ))}
          </div>
          <CapaianView key={kat} kategori={kat} />
        </>
      )}

      <Modal
        open={Boolean(edit)}
        onOpenChange={(o) => !o && setEdit(null)}
        size="lg"
        title={edit === "baru" ? "Indikator baru" : `Ubah ${edit?.kode ?? ""}`}
        onSubmit={submit}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEdit(null)}>
              Batal
            </Button>
            <Button type="submit" loading={simpan.isPending}>
              Simpan
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {err && <FormError>{err}</FormError>}
          <FormGrid cols={3}>
            <Field label="Kode" required>
              <Input value={f.kode} disabled={edit !== "baru" && f.kategori === "INM"} onChange={(e) => setF((p) => ({ ...p, kode: e.target.value.toUpperCase() }))} placeholder="RS-01" />
            </Field>
            <Field label="Kategori">
              <Select value={f.kategori} disabled={edit !== "baru" && f.kategori === "INM"} onChange={(e) => setF((p) => ({ ...p, kategori: e.target.value as typeof p.kategori }))} options={[{ value: "RS", label: "Prioritas RS" }, { value: "UNIT", label: "Unit" }, ...(f.kategori === "INM" ? [{ value: "INM", label: "INM" }] : [])]} />
            </Field>
            {f.kategori === "UNIT" && (
              <Field label="Unit" required>
                <Select value={f.unit_id} onChange={(e) => setF((p) => ({ ...p, unit_id: e.target.value }))} placeholder="— Pilih —" options={units.data ?? []} />
              </Field>
            )}
          </FormGrid>
          <Field label="Nama indikator" required>
            <Input value={f.nama} onChange={(e) => setF((p) => ({ ...p, nama: e.target.value }))} />
          </Field>
          <Field label="Definisi operasional">
            <Textarea rows={2} value={f.definisi} onChange={(e) => setF((p) => ({ ...p, definisi: e.target.value }))} />
          </Field>
          <FormGrid cols={2}>
            <Field label="Numerator" required>
              <Textarea rows={2} value={f.numerator} onChange={(e) => setF((p) => ({ ...p, numerator: e.target.value }))} />
            </Field>
            <Field label="Denominator" required>
              <Textarea rows={2} value={f.denominator} onChange={(e) => setF((p) => ({ ...p, denominator: e.target.value }))} />
            </Field>
          </FormGrid>
          <FormGrid cols={3}>
            <Field label="Satuan">
              <Select value={f.satuan} onChange={(e) => setF((p) => ({ ...p, satuan: e.target.value }))} options={[{ value: "PERSEN", label: "Persen (%)" }, { value: "MENIT", label: "Menit" }, { value: "RASIO", label: "Rasio" }, { value: "SKOR", label: "Skor" }]} />
            </Field>
            <Field label="Arah capaian">
              <Select value={f.arah} onChange={(e) => setF((p) => ({ ...p, arah: e.target.value }))} options={[{ value: "NAIK", label: "Makin tinggi makin baik (≥)" }, { value: "TURUN", label: "Makin rendah makin baik (≤)" }]} />
            </Field>
            <Field label="Target" required error={f.target !== "" && Number.isNaN(f.target) ? "Isi angka yang valid, mis. 85 atau 12,5" : undefined}>
              <AngkaInput value={f.target} onChange={(v) => setF((p) => ({ ...p, target: v }))} invalid={f.target !== "" && Number.isNaN(f.target)} />
            </Field>
          </FormGrid>
        </div>
      </Modal>
    </>
  );
}
