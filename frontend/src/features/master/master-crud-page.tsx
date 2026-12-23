"use client";

/**
 * HALAMAN MASTER GENERIK — /master/<kunci>
 * Tabel + cari + filter + paginasi + tambah/ubah/hapus + toggle aktif,
 * seluruhnya dibangkitkan dari definisi di config/master-resources.ts.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah, tanggalSingkat } from "@/lib/format";
import type { MasterColumn, MasterResource } from "@/config/master-resources";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Select, Switch } from "@/components/ui/input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { Tabs } from "@/components/ui/tabs";
import { useConfirm } from "@/components/ui/confirm";
import { useQueryClient } from "@tanstack/react-query";
import { masterKeys, useMasterDelete, useMasterList, type Row } from "./api";
import { MasterForm } from "./master-form";
import { ExportMenu } from "@/components/shared/export-menu";

const BED_STATUS_TONE = {
  KOSONG: { label: "Kosong", tone: "success" as const },
  TERISI: { label: "Terisi", tone: "primary" as const },
  DIBERSIHKAN: { label: "Dibersihkan", tone: "warning" as const },
  DIPESAN: { label: "Dipesan", tone: "info" as const },
  RUSAK: { label: "Rusak", tone: "danger" as const },
};

export function MasterCrudPage({ resource }: { resource: MasterResource }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const canEdit = can("master.kelola");

  // State filter disimpan di URL (tombol Back tetap ingat filter).
  const defaults = useMemo(() => {
    const d: Record<string, string> = { q: "", page: "1", aktif: "" };
    for (const f of resource.filters ?? []) d[f.key] = "";
    if (resource.tabFilter) d[resource.tabFilter.key] = String(resource.tabFilter.options[0]?.value ?? "");
    return d;
  }, [resource]);
  const [state, setState] = useUrlState(defaults);

  const params = useMemo(() => {
    const p: Record<string, string | number | undefined> = { q: state.q || undefined, page: Number(state.page) || 1, limit: 20 };
    for (const f of resource.filters ?? []) p[f.key] = state[f.key] || undefined;
    if (resource.tabFilter) p[resource.tabFilter.key] = state[resource.tabFilter.key] || undefined;
    if (state.aktif) p.aktif = state.aktif;
    return p;
  }, [state, resource]);

  const { data, isLoading, error, refetch } = useMasterList(resource.key, params);
  const del = useMasterDelete(resource.key);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (row: Row) => {
    if (!canEdit) return;
    setEditing(row);
    setFormOpen(true);
  };

  const onDelete = async (row: Row) => {
    const label = String(row.nama_lengkap ?? row.nama ?? row.kode ?? row.layanan_nama ?? `#${row.id}`);
    if (!(await confirm({ title: `Hapus ${resource.singular}?`, description: <>Data <b>{label}</b> akan dihapus. Data yang masih dipakai tidak bisa dihapus — nonaktifkan saja.</>, tone: "danger", confirmText: "Hapus" }))) return;
    try {
      await del.mutateAsync(row.id);
      toast.success("Data dihapus");
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const toggleAktif = async (row: Row, aktif: boolean) => {
    setTogglingId(row.id);
    try {
      await api.patch(`/master/${resource.key}/${row.id}`, { aktif });
      await qc.invalidateQueries({ queryKey: masterKeys.all(resource.key) });
      qc.invalidateQueries({ queryKey: ["combobox"] });
      toast.success(aktif ? "Diaktifkan" : "Dinonaktifkan");
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setTogglingId(null);
    }
  };

  const renderCell = (c: MasterColumn, row: Row) => {
    if (c.compute) return c.compute(row);
    const v = row[c.key];
    if (c.type === "bool" && c.key === "aktif") {
      return (
        <span onClick={(e) => e.stopPropagation()}>
          <Switch checked={Boolean(Number(v))} onChange={(on) => toggleAktif(row, on)} disabled={!canEdit || togglingId === row.id} />
        </span>
      );
    }
    if (v === null || v === undefined || v === "") return <span className="text-subtle">-</span>;
    switch (c.type) {
      case "money":
        return <span className="tabular">{rupiah(Number(v))}</span>;
      case "number":
        return <span className="tabular">{angka(Number(v), 2)}</span>;
      case "date":
        return tanggalSingkat(String(v));
      case "bool":
        return Number(v) ? <Badge tone="success">Ya</Badge> : <Badge>Tidak</Badge>;
      case "status":
        return <StatusBadge status={String(v)} map={BED_STATUS_TONE} />;
      case "badge":
        return <Badge tone="primary">{c.labels?.[String(v)] ?? String(v).replaceAll("_", " ")}</Badge>;
      default:
        return c.labels?.[String(v)] ?? String(v);
    }
  };

  const columns: Column<Row>[] = [
    ...resource.columns.map((c) => ({
      key: c.key,
      header: c.header,
      className: c.className,
      hideOnMobile: c.hideOnMobile,
      align: c.type === "money" || c.type === "number" ? ("right" as const) : undefined,
      cell: (r: Row) => renderCell(c, r),
    })),
    ...(canEdit
      ? [
          {
            key: "_aksi",
            header: "",
            className: "w-24",
            align: "right" as const,
            cell: (r: Row) => (
              <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                <Button variant="ghost" size="icon-sm" onClick={() => openEdit(r)} aria-label="Ubah">
                  <Pencil />
                </Button>
                <Button variant="danger-ghost" size="icon-sm" onClick={() => onDelete(r)} aria-label="Hapus">
                  <Trash2 />
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  const tabKey = resource.tabFilter?.key;
  const tabValue = tabKey ? state[tabKey] : undefined;
  // useMemo: objek baru di setiap render akan me-reset isian form yang sedang terbuka.
  const preset = useMemo(() => (tabKey ? { [tabKey]: tabValue } : undefined), [tabKey, tabValue]);

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/master" className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft className="size-3.5" /> Master Data
          </Link>
        }
        title={resource.title}
        description={resource.description}
        actions={
          <>
            {/* Ekspor seluruh hasil filter (server) — master-<kunci>-<tanggal>.xlsx/.csv */}
            <ExportMenu
              dataset={`master-${resource.key}`}
              params={params}
              size="md"
              onPrint={resource.key === "barang" ? () => window.open(`/cetak/formularium?jenis=${["ALKES", "BMHP"].includes(state.jenis) ? state.jenis : "OBAT"}`, "_blank", "noopener") : undefined}
            />
            {canEdit && (
              <Button icon={<Plus />} onClick={openCreate}>
                Tambah {resource.singular}
              </Button>
            )}
          </>
        }
      />

      <Card padded={false}>
        {resource.tabFilter && tabKey && (
          <div className="border-b border-border px-4 pt-3">
            <Tabs
              value={state[tabKey]}
              onValueChange={(v) => setState({ [tabKey]: v, page: "1" })}
              items={resource.tabFilter.options.map((o) => ({ value: String(o.value), label: o.label }))}
            />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="Cari kode atau nama..." />
          {resource.filters?.map((f) => (
            <Select key={f.key} value={state[f.key]} onChange={(e) => setState({ [f.key]: e.target.value, page: "1" })} className="w-48" placeholder={f.label} options={f.options} />
          ))}
          {!resource.noAktif && resource.fields.some((f) => f.key === "aktif") && (
            <Select
              value={state.aktif}
              onChange={(e) => setState({ aktif: e.target.value, page: "1" })}
              className="w-40"
              options={[
                { value: "", label: "Semua status" },
                { value: "true", label: "Aktif" },
                { value: "false", label: "Nonaktif" },
              ]}
            />
          )}
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          onRowClick={canEdit ? openEdit : undefined}
          rowClassName={(r) => (r.aktif !== undefined && !Number(r.aktif) ? "opacity-60" : undefined)}
          empty={
            <EmptyState
              title={state.q ? "Tidak ditemukan" : `Belum ada data ${resource.singular}`}
              action={canEdit && <Button icon={<Plus />} onClick={openCreate}>Tambah {resource.singular}</Button>}
            />
          }
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>

      <MasterForm resource={resource} open={formOpen} onOpenChange={setFormOpen} row={editing} preset={preset} />
    </>
  );
}
