"use client";

/**
 * DAFTAR ESTIMASI BIAYA (N2-27) — cari per nomor / pasien, saring status & jenis layanan.
 */
import { Suspense } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { tanggal } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { StatusBadge } from "@/components/ui/badge";
import { errorMessage } from "@/lib/api";
import { rentang } from "./hasil-view";
import { LABEL_JENIS, STATUS_ESTIMASI, useEstimasiList, type EstimasiBaris } from "./api";

function Isi() {
  const router = useRouter();
  const { can } = useAuth();
  const [s, setS] = useUrlState({ q: "", status: "", jenis_layanan: "", page: "1" });
  const list = useEstimasiList({ q: s.q || undefined, status: s.status || undefined, jenis_layanan: s.jenis_layanan || undefined, page: Number(s.page) || 1, limit: 20 });

  const columns: Column<EstimasiBaris>[] = [
    {
      key: "no",
      header: "No. estimasi",
      cell: (r) => (
        <div>
          <p className="font-semibold">{r.no_estimasi}</p>
          <p className="text-xs text-muted">{tanggal(r.created_at)}</p>
        </div>
      ),
    },
    {
      key: "pasien",
      header: "Pasien",
      cell: (r) => (
        <div>
          <p className="font-medium">{r.pasien_nama}</p>
          <p className="text-xs text-muted">RM {r.no_rm}</p>
        </div>
      ),
    },
    {
      key: "layanan",
      header: "Layanan",
      cell: (r) => (
        <div>
          <p>{LABEL_JENIS[r.jenis_layanan]}</p>
          <p className="text-xs text-muted">{[r.kelas_nama, r.penjamin_nama].filter(Boolean).join(" · ")}</p>
        </div>
      ),
    },
    { key: "total", header: "Perkiraan total", align: "right", cell: (r) => <span className="tabular">{rentang(r.total_min, r.total_maks)}</span> },
    { key: "pasien_bayar", header: "Dibayar pasien", align: "right", hideOnMobile: true, cell: (r) => <span className="tabular font-semibold">{rentang(r.pasien_min, r.pasien_maks)}</span> },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <div>
          <StatusBadge status={r.status_efektif} map={STATUS_ESTIMASI} />
          {r.no_registrasi && <p className="mt-0.5 text-xs text-muted">{r.no_registrasi}</p>}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Estimasi Biaya"
        description="Perkiraan biaya sebelum layanan (rawat inap, operasi, tindakan, paket) dari tarif & kontrak penjamin yang berlaku."
        actions={
          can("estimasi_biaya.buat") && (
            <Link href="/estimasi-biaya/baru">
              <Button icon={<Plus className="size-4" />}>Estimasi baru</Button>
            </Link>
          )
        }
      />
      <Card>
        <div className="mb-3 flex flex-col gap-2 sm:flex-row">
          <SearchInput value={s.q} onChange={(q) => setS({ q, page: "1" })} placeholder="No. estimasi / nama / No. RM" className="sm:max-w-xs" />
          <Select
            value={s.status}
            onChange={(e) => setS({ status: e.target.value, page: "1" })}
            placeholder="Semua status"
            options={Object.entries(STATUS_ESTIMASI).map(([value, v]) => ({ value, label: v.label }))}
            className="sm:max-w-[200px]"
          />
          <Select
            value={s.jenis_layanan}
            onChange={(e) => setS({ jenis_layanan: e.target.value, page: "1" })}
            placeholder="Semua jenis"
            options={Object.entries(LABEL_JENIS).map(([value, label]) => ({ value, label }))}
            className="sm:max-w-[200px]"
          />
        </div>
        <DataTable
          columns={columns}
          rows={list.data?.data ?? []}
          rowKey={(r) => r.id}
          loading={list.isLoading}
          error={list.error ? errorMessage(list.error) : undefined}
          onRetry={() => list.refetch()}
          onRowClick={(r) => router.push(`/estimasi-biaya/${r.id}`)}
          empty="Belum ada estimasi biaya"
        />
        <Pagination meta={list.data?.meta} onPageChange={(p) => setS({ page: String(p) })} className="mt-3" />
      </Card>
    </div>
  );
}

export function EstimasiPage() {
  return (
    <Suspense>
      <Isi />
    </Suspense>
  );
}
