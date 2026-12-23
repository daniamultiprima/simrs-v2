"use client";

/**
 * DAFTAR PASIEN — pencarian satu kotak (No. RM / NIK / BPJS / nama / tgl lahir).
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Plus, UserRound } from "lucide-react";
import { useUrlState } from "@/hooks/use-url-state";
import { ExportMenu } from "@/components/shared/export-menu";
import { useAuth } from "@/hooks/use-auth";
import { errorMessage } from "@/lib/api";
import { jenisKelamin, relatif, tanggalSingkat } from "@/lib/format";
import type { Pasien } from "@/lib/types";
import { PageHeader, Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/feedback";
import { Badge } from "@/components/ui/badge";
import { usePasienList } from "./api";
import { PasienForm } from "./pasien-form";

export function PasienListPage() {
  const router = useRouter();
  const { can } = useAuth();
  const [state, setState] = useUrlState({ q: "", page: "1", jk: "" });
  const [formOpen, setFormOpen] = useState(false);
  const { data, isLoading, error, refetch } = usePasienList({ q: state.q, page: Number(state.page), jenis_kelamin: state.jk || undefined });

  const columns: Column<Pasien>[] = [
    { key: "no_rm", header: "No. RM", className: "tabular w-28 font-bold text-primary-700 dark:text-primary-300" },
    {
      key: "nama",
      header: "Pasien",
      cell: (p) => (
        <div className="flex items-center gap-3">
          <div className={`grid size-9 shrink-0 place-items-center rounded-full text-xs font-bold ${p.jenis_kelamin === "L" ? "bg-info-soft text-info" : "bg-pink-100 text-pink-600 dark:bg-pink-950 dark:text-pink-300"}`}>
            <UserRound className="size-4" />
          </div>
          <div className="min-w-0">
            <p className="flex items-center gap-2 truncate font-semibold">
              {p.nama}
              {p.alergi && (
                <span title={`Alergi: ${p.alergi}`}>
                  <AlertTriangle className="size-3.5 text-danger" />
                </span>
              )}
              {p.is_meninggal ? <Badge tone="neutral">Meninggal</Badge> : null}
            </p>
            <p className="text-xs text-muted">
              {jenisKelamin(p.jenis_kelamin)} · {p.umur.teks}
            </p>
          </div>
        </div>
      ),
    },
    { key: "nik", header: "NIK", className: "tabular text-muted", hideOnMobile: true, cell: (p) => p.nik ?? "-" },
    { key: "tanggal_lahir", header: "Tgl. Lahir", hideOnMobile: true, cell: (p) => tanggalSingkat(p.tanggal_lahir) },
    { key: "alamat", header: "Alamat", hideOnMobile: true, cell: (p) => <span className="line-clamp-1 max-w-64 text-muted">{p.alamat ?? "-"}</span> },
    { key: "kunjungan", header: "Kunjungan terakhir", hideOnMobile: true, cell: (p) => <span className="text-muted">{p.kunjungan_terakhir ? relatif(p.kunjungan_terakhir) : "Belum pernah"}</span> },
  ];

  return (
    <>
      <PageHeader
        title="Data Pasien"
        description="Master Pasien Index — satu pasien, satu No. Rekam Medis seumur hidup."
        actions={
          <>
            <ExportMenu dataset="pasien" params={{ q: state.q, jenis_kelamin: state.jk }} size="md" />
            {can("pasien.tambah") && (
              <Button icon={<Plus />} onClick={() => setFormOpen(true)}>
                Pasien Baru
              </Button>
            )}
          </>
        }
      />

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={state.q} onChange={(q) => setState({ q, page: "1" })} placeholder="No. RM, NIK, No. BPJS, No. HP, nama, atau tgl lahir (dd-mm-yyyy)" className="sm:w-[420px]" autoFocus />
          <Select value={state.jk} onChange={(e) => setState({ jk: e.target.value, page: "1" })} className="w-40" options={[{ value: "", label: "Semua JK" }, { value: "L", label: "Laki-laki" }, { value: "P", label: "Perempuan" }]} />
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(p) => p.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          onRowClick={(p) => router.push(`/pasien/${p.id}`)}
          onRowIntent={(p) => router.prefetch(`/pasien/${p.id}`)}
          empty={
            <EmptyState
              title={state.q ? "Pasien tidak ditemukan" : "Belum ada data pasien"}
              description={state.q ? "Periksa kembali kata kunci, atau daftarkan sebagai pasien baru." : undefined}
              action={can("pasien.tambah") && <Button icon={<Plus />} onClick={() => setFormOpen(true)}>Daftarkan Pasien Baru</Button>}
            />
          }
        />
        <Pagination meta={data?.meta} onPageChange={(p) => setState({ page: String(p) })} className="border-t border-border" />
      </Card>

      <PasienForm
        open={formOpen}
        onOpenChange={setFormOpen}
        onSaved={(p, { lanjutDaftar }) => router.push(lanjutDaftar ? `/pendaftaran/baru?pasien=${p.id}` : `/pasien/${p.id}`)}
      />
    </>
  );
}
