"use client";

/**
 * DAFTAR TEMPLATE FORMULIR ASESMEN — tambah, ubah, duplikat, aktif/nonaktif.
 */
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Pencil, Plus } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import type { FormTemplate } from "@/lib/types";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/input";
import { DataTable } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { relatif } from "@/lib/format";

type Row = FormTemplate & { updated_at: string; urutan: number };

export function TemplateList() {
  const router = useRouter();
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["master", "form-template", "list"], queryFn: () => api.get<Row[]>("/master/form-template", { limit: 100 }) });

  const toggle = async (t: Row, aktif: boolean) => {
    try {
      await api.patch(`/master/form-template/${t.id}`, { aktif });
      toast.success(`${t.nama} ${aktif ? "diaktifkan" : "dinonaktifkan"}`);
      qc.invalidateQueries({ queryKey: ["master", "form-template"] });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const duplicate = async (t: Row) => {
    const existing = new Set((data ?? []).map((x) => x.kode));
    let kode = `${t.kode}_SALINAN`.slice(0, 60);
    for (let i = 2; existing.has(kode); i++) kode = `${t.kode}_SALINAN_${i}`.slice(0, 60);
    try {
      const res = await api.post<FormTemplate>("/master/form-template", { kode, nama: `${t.nama} (salinan)`, kategori: t.kategori, berlaku_untuk: t.berlaku_untuk, skema: t.skema, versi: 1, aktif: false, urutan: t.urutan });
      toast.success("Template diduplikat (nonaktif)");
      qc.invalidateQueries({ queryKey: ["master", "form-template"] });
      router.push(`/pengaturan/formulir/${res.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <>
      <PageHeader
        title="Formulir Asesmen"
        description="Template formulir yang dipakai di rekam medis elektronik. Ubah isi formulir tanpa mengubah kode program."
        actions={
          <Button icon={<Plus />} onClick={() => router.push("/pengaturan/formulir/baru")}>
            Template baru
          </Button>
        }
      />
      <Card padded={false}>
        <DataTable<Row>
          rows={data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          onRowClick={(r) => router.push(`/pengaturan/formulir/${r.id}`)}
          rowClassName={(r) => (r.aktif ? undefined : "opacity-60")}
          columns={[
            { key: "nama", header: "Formulir", cell: (r) => (<div><p className="font-semibold">{r.nama}</p><p className="font-mono text-xs text-subtle">{r.kode}</p></div>) },
            { key: "kategori", header: "Kategori", cell: (r) => <Badge>{r.kategori.replaceAll("_", " ")}</Badge> },
            { key: "berlaku", header: "Berlaku", cell: (r) => <div className="flex gap-1">{r.berlaku_untuk.map((j) => <Badge key={j} tone="primary">{j}</Badge>)}</div> },
            { key: "isi", header: "Isi", hideOnMobile: true, cell: (r) => `${r.skema.sections.length} bagian · ${r.skema.sections.reduce((n, s) => n + s.fields.length, 0)} field` },
            { key: "versi", header: "Versi", cell: (r) => `v${r.versi}` },
            { key: "updated", header: "Diubah", hideOnMobile: true, cell: (r) => relatif(r.updated_at) },
            { key: "aktif", header: "Aktif", cell: (r) => <span onClick={(e) => e.stopPropagation()}><Switch checked={Boolean(r.aktif)} onChange={(v) => toggle(r, v)} /></span> },
            {
              key: "_aksi",
              header: "",
              align: "right",
              cell: (r) => (
                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button variant="ghost" size="icon-sm" onClick={() => router.push(`/pengaturan/formulir/${r.id}`)} aria-label="Ubah">
                    <Pencil />
                  </Button>
                  <Button variant="ghost" size="icon-sm" onClick={() => duplicate(r)} aria-label="Duplikat">
                    <Copy />
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </Card>
    </>
  );
}
