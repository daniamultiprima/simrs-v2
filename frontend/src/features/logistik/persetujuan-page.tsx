"use client";

/**
 * KOTAK PERSETUJUAN — PR & permintaan barang unit yang menunggu keputusan SAYA.
 * Hanya menampilkan pengajuan yang memang boleh diputuskan pengguna ini
 * (atasan pemohon / pejabat berwenang) — aturan yang sama dicek ulang di server.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCheck, Inbox } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { relatif, rupiah, tanggalSingkat } from "@/lib/format";
import { PageHeader, Card } from "@/components/ui/card";
import { DataTable } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/feedback";
import type { Persetujuan } from "./api";
import { PrDrawer } from "./pr-page";
import { PermintaanUnitDrawer } from "./permintaan-unit-page";

export function PersetujuanPage() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["logistik", "persetujuan"], queryFn: () => api.get<Persetujuan[]>("/logistik/persetujuan"), refetchInterval: 60_000 });
  const [open, setOpen] = useState<{ tipe: "PR" | "PERMINTAAN_UNIT"; id: number } | null>(null);

  return (
    <>
      <PageHeader title="Persetujuan" description="Permintaan pembelian & permintaan barang unit yang menunggu keputusan Anda." />
      <Card padded={false}>
        <DataTable<Persetujuan>
          rows={data}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          rowKey={(r) => `${r.tipe}-${r.id}`}
          onRowClick={(r) => setOpen({ tipe: r.tipe, id: r.id })}
          empty={<EmptyState icon={<CheckCheck />} title="Tidak ada yang menunggu" description="Semua pengajuan sudah diputuskan." />}
          columns={[
            { key: "tipe", header: "Jenis", cell: (r) => <Badge tone={r.tipe === "PR" ? "info" : "primary"}>{r.tipe === "PR" ? "Pembelian" : "Barang unit"}</Badge> },
            { key: "nomor", header: "Nomor", cell: (r) => <span className="font-semibold">{r.nomor}</span> },
            { key: "unit", header: "Unit / pemohon", cell: (r) => (<div><p className="font-medium">{r.unit_nama}</p><p className="text-xs text-muted">{r.pemohon_nama}</p></div>) },
            { key: "ket", header: "Keterangan", hideOnMobile: true, cell: (r) => <span className="line-clamp-2 text-muted">{r.keterangan ?? "-"}</span> },
            { key: "nilai", header: "Estimasi", align: "right", hideOnMobile: true, cell: (r) => (r.nilai != null ? <span className="tabular">{rupiah(r.nilai)}</span> : "-") },
            { key: "waktu", header: "Diajukan", cell: (r) => <span className="text-muted" title={tanggalSingkat(r.diajukan_at)}>{relatif(r.diajukan_at)}</span> },
          ]}
        />
      </Card>
      {!isLoading && !data?.length && !error && <p className="mt-3 flex items-center gap-2 text-xs text-subtle"><Inbox className="size-3.5" /> Diperbarui otomatis setiap menit.</p>}
      <PrDrawer id={open?.tipe === "PR" ? open.id : null} onClose={() => { setOpen(null); refetch(); }} />
      <PermintaanUnitDrawer id={open?.tipe === "PERMINTAAN_UNIT" ? open.id : null} onClose={() => { setOpen(null); refetch(); }} />
    </>
  );
}
