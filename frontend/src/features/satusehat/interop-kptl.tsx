"use client";

/**
 * MAPPING KPTL — kode Klasifikasi Prosedur & Tindakan Layanan Kemkes (http://terminology.kemkes.go.id/CodeSystem/kptl)
 * per layanan, dipakai ChargeItem.code & Invoice.lineItem (Klaim BPJS via SATUSEHAT). Obat/BMHP memakai kode KFA
 * dari mapping SATUSEHAT → Mapping → Obat.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Save } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox, Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { EmptyState } from "@/components/ui/feedback";
import { useInteropMutation, useMappingKptl, type KptlRow } from "./interop-api";

const KPTL_RE = /^[0-9A-Za-z.-]{2,20}$/;

function SelKode({ row, boleh }: { row: KptlRow; boleh: boolean }) {
  const [v, setV] = useState(row.kptl_kode ?? "");
  const [galat, setGalat] = useState<string | null>(null);
  const simpan = useInteropMutation((kode: string | null) => api.put(`/satusehat-interop/mapping-kptl/${row.id}`, { kode }));
  if (!boleh) return <span className="font-mono text-xs">{row.kptl_kode ?? "-"}</span>;
  const ubah = v.trim() !== (row.kptl_kode ?? "");
  return (
    <div className="flex items-start gap-1.5">
      <div>
        <Input value={v} onChange={(e) => setV(e.target.value)} maxLength={20} className="h-8 w-32 font-mono text-xs" invalid={Boolean(galat)} aria-label={`Kode KPTL ${row.nama}`} />
        {galat && <p className="mt-0.5 text-xs text-danger">{galat}</p>}
      </div>
      <Button
        size="xs"
        variant="outline"
        icon={<Save />}
        disabled={!ubah}
        loading={simpan.isPending}
        aria-label="Simpan"
        onClick={async () => {
          const kode = v.trim() || null;
          if (kode && !KPTL_RE.test(kode)) return setGalat("Format tidak valid");
          setGalat(null);
          try {
            await simpan.mutateAsync(kode);
            toast.success(`KPTL ${row.nama} tersimpan`);
          } catch (e) {
            toastGagal(e);
          }
        }}
      />
    </div>
  );
}

export function KptlPanel() {
  const { can } = useAuth();
  const [q, setQ] = useState("");
  const [belum, setBelum] = useState(false);
  const [page, setPage] = useState(1);
  const { data, isLoading, error, refetch } = useMappingKptl({ q: q || undefined, belum, page });
  const boleh = can("satusehat_interop.kirim", "satusehat_interop.klaim", "master.kelola");
  const columns: Column<KptlRow>[] = [
    { key: "nama", header: "Layanan", cell: (r) => (<div><p className="font-semibold">{r.nama}</p><p className="text-xs text-muted">{r.kode} · {r.kategori}{r.icd9_kode ? ` · ICD-9-CM ${r.icd9_kode}` : ""}</p></div>) },
    { key: "kptl", header: "Kode KPTL", cell: (r) => <SelKode key={`${r.id}-${r.kptl_kode ?? ""}`} row={r} boleh={boleh} /> },
  ];
  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
        <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="Nama/kode layanan atau KPTL" />
        <Checkbox label="Hanya yang belum berkode" checked={belum} onChange={(e) => { setBelum(e.target.checked); setPage(1); }} />
      </div>
      <DataTable columns={columns} rows={data?.data} rowKey={(r) => r.id} loading={isLoading} error={error ? errorMessage(error) : null} onRetry={refetch} empty={<EmptyState title="Tidak ada layanan" />} />
      <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border" />
    </Card>
  );
}
