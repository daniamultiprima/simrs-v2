"use client";

/**
 * MANAJEMEN RISIKO — register risiko per unit + heatmap (inheren / residual).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { api, ApiError, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { PageHeader, Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Field, FormGrid } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { DataTable } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/feedback";
import { DAMPAK, GRADING_CLS, PROBABILITAS, useMutuMutation, type Risiko, type Grading } from "./api";
import { MatriksGrading } from "./matriks-grading";
import { FormError } from "@/components/ui/form-error";

const KATEGORI = ["KLINIS", "NON_KLINIS", "KEUANGAN", "SDM", "FASILITAS", "HUKUM", "REPUTASI", "TEKNOLOGI"];
const skala = (labels: string[]) => labels.map((l, i) => ({ value: i + 1, label: `${i + 1} — ${l}` }));
const KOSONG = { unit_id: "", kategori: "KLINIS", risiko: "", penyebab: "", akibat: "", dampak: "3", probabilitas: "3", pengendalian: "", dampak_residual: "", probabilitas_residual: "", pic_id: null as number | null, tenggat: "", status: "TERBUKA" };

export function RisikoPage() {
  const { can } = useAuth();
  const [unitId, setUnitId] = useState("");
  const [residual, setResidual] = useState(false);
  const [edit, setEdit] = useState<Risiko | "baru" | null>(null);
  const [f, setF] = useState(KOSONG);
  const [err, setErr] = useState<string | null>(null);
  const units = useQuery({ queryKey: ["unit", "options", "all"], queryFn: () => api.get<{ value: number; label: string }[]>("/master/unit/options"), staleTime: 10 * 60_000 });
  const list = useQuery({ queryKey: ["mutu", "risiko", unitId], queryFn: () => api.get<Risiko[]>("/mutu/risiko", { unit_id: unitId || undefined }) });
  const heat = useQuery({ queryKey: ["mutu", "risiko-heat", unitId, residual], queryFn: () => api.get<{ probabilitas: number; sel: { dampak: number; grading: Grading; jumlah: number }[] }[]>("/mutu/risiko/heatmap", { unit_id: unitId || undefined, residual: residual ? "true" : undefined }) });
  const simpan = useMutuMutation((b: Record<string, unknown>) => (edit && edit !== "baru" ? api.patch(`/mutu/risiko/${edit.id}`, b) : api.post("/mutu/risiko", b)));

  const buka = (r: Risiko | "baru") => {
    setErr(null);
    setEdit(r);
    setF(r === "baru" ? { ...KOSONG, unit_id: unitId } : { unit_id: String(r.unit_id), kategori: r.kategori, risiko: r.risiko, penyebab: r.penyebab ?? "", akibat: r.akibat ?? "", dampak: String(r.dampak), probabilitas: String(r.probabilitas), pengendalian: r.pengendalian ?? "", dampak_residual: r.dampak_residual ? String(r.dampak_residual) : "", probabilitas_residual: r.probabilitas_residual ? String(r.probabilitas_residual) : "", pic_id: r.pic_id, tenggat: r.tenggat ?? "", status: r.status });
  };
  const submit = () => {
    const num = (v: string) => (v ? Number(v) : null);
    if (!f.dampak_residual !== !f.probabilitas_residual) return setErr("Dampak & kemungkinan residual harus diisi keduanya (atau dikosongkan keduanya)");
    return simpan
      .mutateAsync({ ...f, unit_id: Number(f.unit_id) || undefined, dampak: Number(f.dampak), probabilitas: Number(f.probabilitas), dampak_residual: num(f.dampak_residual), probabilitas_residual: num(f.probabilitas_residual), tenggat: f.tenggat || null, penyebab: f.penyebab || null, akibat: f.akibat || null, pengendalian: f.pengendalian || null })
      .then(() => {
        toast.success("Risiko disimpan");
        setEdit(null);
      })
      .catch((e) => {
        setErr(e instanceof ApiError && e.fields ? Object.values(e.fields).join(" · ") : errorMessage(e));
        toastGagal(e);
      });
  };

  return (
    <>
      <PageHeader title="Manajemen Risiko" description="Register risiko klinis & non-klinis per unit, pengendalian, dan risiko residual." actions={can("risiko.kelola") && <Button icon={<Plus />} onClick={() => buka("baru")}>Risiko baru</Button>} />
      <div className="mb-5 grid gap-4 lg:grid-cols-[1fr_1.4fr]">
        <Card>
          <CardHeader
            title="Heatmap risiko aktif"
            description="Jumlah risiko per sel dampak × kemungkinan"
            actions={<Select value={residual ? "1" : "0"} onChange={(e) => setResidual(e.target.value === "1")} className="w-36" options={[{ value: "0", label: "Inheren" }, { value: "1", label: "Residual" }]} />}
          />
          <MatriksGrading matriks={heat.data} heatmap />
        </Card>
        <Card padded={false}>
          <div className="flex items-center gap-3 border-b border-border p-4">
            <Select value={unitId} onChange={(e) => setUnitId(e.target.value)} className="w-64" options={[{ value: "", label: "Semua unit" }, ...(units.data ?? [])]} />
          </div>
          <DataTable<Risiko>
            rows={list.data}
            loading={list.isLoading}
            error={list.error ? errorMessage(list.error) : null}
            onRetry={() => list.refetch()}
            rowKey={(r) => r.id}
            onRowClick={can("risiko.kelola") ? buka : undefined}
            empty={<EmptyState title="Belum ada risiko terdaftar" />}
            columns={[
              { key: "risiko", header: "Risiko", cell: (r) => (<div><p className="font-semibold">{r.risiko}</p><p className="text-xs text-muted">{r.unit_nama} · {r.kategori.replace("_", " ")}</p></div>) },
              { key: "inheren", header: "Inheren", cell: (r) => <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${GRADING_CLS[r.grading]}`}>{r.skor_inheren} · {r.grading}</span> },
              { key: "residual", header: "Residual", cell: (r) => (r.grading_residual ? <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${GRADING_CLS[r.grading_residual]}`}>{r.skor_residual} · {r.grading_residual}</span> : "—") },
              { key: "pic", header: "PIC / tenggat", hideOnMobile: true, cell: (r) => (<div className="text-xs"><p>{r.pic_nama ?? "-"}</p><p className="text-muted">{r.tenggat ? tanggal(r.tenggat) : ""}</p></div>) },
              { key: "status", header: "Status", cell: (r) => <Badge tone={r.status === "DITUTUP" ? "success" : r.status === "DIMITIGASI" ? "info" : "warning"}>{r.status}</Badge> },
            ]}
          />
        </Card>
      </div>

      <Modal
        open={Boolean(edit)}
        onOpenChange={(o) => !o && setEdit(null)}
        size="lg"
        title={edit === "baru" ? "Risiko baru" : "Ubah risiko"}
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
          <FormGrid cols={2}>
            <Field label="Unit" required>
              <Select value={f.unit_id} onChange={(e) => setF((p) => ({ ...p, unit_id: e.target.value }))} placeholder="— Pilih —" options={units.data ?? []} />
            </Field>
            <Field label="Kategori">
              <Select value={f.kategori} onChange={(e) => setF((p) => ({ ...p, kategori: e.target.value }))} options={KATEGORI.map((k) => ({ value: k, label: k.replace("_", " ") }))} />
            </Field>
          </FormGrid>
          <Field label="Pernyataan risiko" required>
            <Input value={f.risiko} onChange={(e) => setF((p) => ({ ...p, risiko: e.target.value }))} placeholder="mis. Pasien jatuh dari tempat tidur" />
          </Field>
          <FormGrid cols={2}>
            <Field label="Penyebab">
              <Textarea rows={2} value={f.penyebab} onChange={(e) => setF((p) => ({ ...p, penyebab: e.target.value }))} />
            </Field>
            <Field label="Akibat">
              <Textarea rows={2} value={f.akibat} onChange={(e) => setF((p) => ({ ...p, akibat: e.target.value }))} />
            </Field>
            <Field label="Dampak (inheren)">
              <Select value={f.dampak} onChange={(e) => setF((p) => ({ ...p, dampak: e.target.value }))} options={skala(DAMPAK)} />
            </Field>
            <Field label="Kemungkinan (inheren)">
              <Select value={f.probabilitas} onChange={(e) => setF((p) => ({ ...p, probabilitas: e.target.value }))} options={skala(PROBABILITAS)} />
            </Field>
          </FormGrid>
          <Field label="Pengendalian / mitigasi">
            <Textarea rows={2} value={f.pengendalian} onChange={(e) => setF((p) => ({ ...p, pengendalian: e.target.value }))} />
          </Field>
          <FormGrid cols={2}>
            <Field label="Dampak (residual)">
              <Select value={f.dampak_residual} onChange={(e) => setF((p) => ({ ...p, dampak_residual: e.target.value }))} placeholder="—" options={skala(DAMPAK)} />
            </Field>
            <Field label="Kemungkinan (residual)">
              <Select value={f.probabilitas_residual} onChange={(e) => setF((p) => ({ ...p, probabilitas_residual: e.target.value }))} placeholder="—" options={skala(PROBABILITAS)} />
            </Field>
            <Field label="PIC">
              <Combobox endpoint="/pengguna/options" value={f.pic_id} onChange={(v) => setF((p) => ({ ...p, pic_id: v as number | null }))} placeholder="Penanggung jawab" initialLabel={edit && edit !== "baru" ? edit.pic_nama ?? undefined : undefined} />
            </Field>
            <Field label="Tenggat">
              <Input type="date" value={f.tenggat} onChange={(e) => setF((p) => ({ ...p, tenggat: e.target.value }))} />
            </Field>
            <Field label="Status">
              <Select value={f.status} onChange={(e) => setF((p) => ({ ...p, status: e.target.value }))} options={["TERBUKA", "DIMITIGASI", "DITUTUP"].map((s) => ({ value: s, label: s }))} />
            </Field>
          </FormGrid>
        </div>
      </Modal>
    </>
  );
}
