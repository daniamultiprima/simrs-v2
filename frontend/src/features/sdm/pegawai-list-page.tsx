"use client";

/**
 * DAFTAR PEGAWAI — cari nama / NIP / NIK, filter unit & status.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Plus } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { api, errorMessage } from "@/lib/api";
import { tanggalSingkat } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/input";
import { Combobox } from "@/components/ui/combobox";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import { useSdmList, type Pegawai } from "./api";
import { STATUS_KEPEGAWAIAN } from "./labels";
import { PegawaiForm } from "./pegawai-form";

export function PegawaiListPage() {
  const router = useRouter();
  const { can } = useAuth();
  const [s, setS] = useUrlState({ q: "", page: "1", unit_id: "", status: "", aktif: "true" });
  const [open, setOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const query = { q: s.q, page: Number(s.page), unit_id: s.unit_id || undefined, status_kepegawaian: s.status || undefined, aktif: s.aktif === "semua" ? "semua" : s.aktif };
  const { data, isLoading, error, refetch } = useSdmList<Pegawai>("/sdm/pegawai", query);

  const ekspor = async () => {
    setExporting(true);
    try {
      // Ambil semua halaman (maks 100 baris per request sesuai batas API).
      const rows: Pegawai[] = [];
      for (let page = 1; page <= 50; page++) {
        const r = await api.list<Pegawai>("/sdm/pegawai", { ...query, page, limit: 100 });
        rows.push(...r.data);
        if (page >= r.meta.totalPages) break;
      }
      const all = { data: rows };
      await exportExcel({
        filename: "data-pegawai",
        sheets: [{
          name: "Pegawai",
          title: "Data Pegawai",
          columns: [
            { header: "NIP", key: "nip", width: 14, format: "text" },
            { header: "Nama", key: "nama_lengkap", width: 32 },
            { header: "Unit", key: "unit_nama", width: 24 },
            { header: "Jabatan", key: "jabatan_nama", width: 22 },
            { header: "Status", key: "status", width: 14 },
            { header: "Tanggal masuk", key: "tanggal_masuk", width: 14, format: "date" },
            { header: "PTKP", key: "ptkp", width: 8 },
          ],
          rows: all.data.map((p) => ({ ...p, status: STATUS_KEPEGAWAIAN[p.status_kepegawaian] ?? p.status_kepegawaian })),
        }],
      });
    } finally {
      setExporting(false);
    }
  };

  const columns: Column<Pegawai>[] = [
    { key: "nip", header: "NIP", className: "tabular w-28 font-semibold text-primary-700 dark:text-primary-300" },
    {
      key: "nama",
      header: "Pegawai",
      cell: (p) => (
        <div className="min-w-0">
          <p className="truncate font-semibold">{p.nama_lengkap}</p>
          <p className="text-xs text-muted">{p.jabatan_nama ?? "—"}</p>
        </div>
      ),
    },
    { key: "unit", header: "Unit", cell: (p) => p.unit_nama ?? "-", hideOnMobile: true },
    { key: "status", header: "Status", cell: (p) => <Badge tone={p.status_kepegawaian === "TETAP" ? "primary" : "neutral"}>{STATUS_KEPEGAWAIAN[p.status_kepegawaian]}</Badge> },
    { key: "masuk", header: "Masuk", cell: (p) => tanggalSingkat(p.tanggal_masuk), hideOnMobile: true },
    { key: "akun", header: "Akun", cell: (p) => (p.pengguna_username ? <Badge tone="success">@{p.pengguna_username}</Badge> : <span className="text-xs text-subtle">—</span>), hideOnMobile: true },
    { key: "aktif", header: "", cell: (p) => (!p.aktif ? <Badge tone="danger">Nonaktif</Badge> : null) },
  ];

  return (
    <>
      <PageHeader
        title="Data Pegawai"
        description="Biodata, kepegawaian, pajak & BPJS, kredensial, dan riwayat seluruh pegawai."
        actions={
          <>
            <Button variant="outline" icon={<Download />} loading={exporting} onClick={ekspor}>Excel</Button>
            {can("sdm.kelola") && <Button icon={<Plus />} onClick={() => setOpen(true)}>Tambah Pegawai</Button>}
          </>
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="Nama, NIP, atau NIK" />
          <div className="w-56"><Combobox endpoint="/master/unit/options" value={s.unit_id ? Number(s.unit_id) : null} onChange={(x) => setS({ unit_id: x ? String(x) : "", page: "1" })} placeholder="Semua unit" /></div>
          <Select className="w-44" value={s.status} onChange={(e) => setS({ status: e.target.value, page: "1" })} options={[{ value: "", label: "Semua status" }, ...Object.entries(STATUS_KEPEGAWAIAN).map(([value, label]) => ({ value, label }))]} />
          <Select className="w-36" value={s.aktif} onChange={(e) => setS({ aktif: e.target.value, page: "1" })} options={[{ value: "true", label: "Aktif" }, { value: "false", label: "Nonaktif" }, { value: "semua", label: "Semua" }]} />
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(p) => p.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          onRowClick={(p) => router.push(`/sdm/pegawai/${p.id}`)}
          empty={<EmptyState title="Belum ada pegawai" action={can("sdm.kelola") && <Button icon={<Plus />} onClick={() => setOpen(true)}>Tambah Pegawai</Button>} />}
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="border-t border-border" />
      </Card>
      <PegawaiForm open={open} onOpenChange={setOpen} onSaved={(p) => router.push(`/sdm/pegawai/${p.id}`)} />
    </>
  );
}
