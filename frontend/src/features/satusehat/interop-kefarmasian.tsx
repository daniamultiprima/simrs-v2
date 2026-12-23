"use client";

/**
 * KEFARMASIAN SATUSEHAT (N2-15) — dokumen resep (DocumentReference LOINC 57833-6) + Nomor Resep
 * Nasional. Prasyarat: Encounter, Observation BB & TB, MedicationRequest terkirim, tautan kop resep.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Eye, RefreshCw, ScanLine, Send } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { SearchInput } from "@/components/ui/search-input";
import { DataTable, Pagination, type Column } from "@/components/ui/data-table";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { STATUS_ANTRIAN, useInteropMutation, useKefarmasian, useResepDetail, type ResepDokumenRow, type StatusAntrian } from "./interop-api";
import { LabelFase } from "./interop-page";

function DetailModal({ row, onClose }: { row: ResepDokumenRow; onClose: () => void }) {
  const { data, isLoading, error, refetch } = useResepDetail(row.resep_id);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} size="lg" title={`Dokumen resep ${row.no_resep}`} description={`${row.pasien_nama} · RM ${row.no_rm} · ${row.no_registrasi}`}>
      {isLoading ? (
        <Skeleton className="h-40" />
      ) : error || !data ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <div className="space-y-3 text-sm">
          {data.dokumen?.nomor_resep_nasional && (
            <Alert tone="success" title="Nomor Resep Nasional">
              <span className="font-mono">{data.dokumen.nomor_resep_nasional}</span>
            </Alert>
          )}
          {data.pratinjau.missing.length > 0 && (
            <Alert tone="warning" title="Prasyarat belum lengkap">
              <ul className="list-disc pl-5">
                {data.pratinjau.missing.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </Alert>
          )}
          {data.pratinjau.warnings.length > 0 && (
            <Alert tone="info" title="Catatan">
              <ul className="list-disc pl-5">
                {data.pratinjau.warnings.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </Alert>
          )}
          {data.dokumen?.last_error && <Alert tone="danger">{data.dokumen.last_error}</Alert>}
          {data.pratinjau.resource != null && (
            <details className="rounded-xl border border-border p-3">
              <summary className="cursor-pointer font-semibold">Pratinjau DocumentReference</summary>
              <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-surface-2 p-3 text-xs">{JSON.stringify(data.pratinjau.resource, null, 2)}</pre>
            </details>
          )}
          {data.dokumen?.last_response != null && (
            <details className="rounded-xl border border-border p-3">
              <summary className="cursor-pointer font-semibold">Balikan SATUSEHAT terakhir</summary>
              <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-surface-2 p-3 text-xs">{JSON.stringify(data.dokumen.last_response, null, 2)}</pre>
            </details>
          )}
        </div>
      )}
    </Modal>
  );
}

export function KefarmasianPanel() {
  const { can } = useAuth();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<ResepDokumenRow | null>(null);
  const { data, isLoading, error, refetch } = useKefarmasian({ status: status || undefined, q: q || undefined, page });
  const kirim = useInteropMutation((resepId: number) => api.post<ResepDokumenRow & { status_proses: string }>(`/satusehat-interop/kefarmasian/resep/${resepId}/kirim`));
  const pindai = useInteropMutation(() => api.post<{ baru: number }>("/satusehat-interop/kefarmasian/pindai"));
  const proses = useInteropMutation(() => api.post<Record<string, unknown>>("/satusehat-interop/worker"));
  const bisaKirim = can("satusehat_interop.kirim");

  const kirimSatu = async (r: ResepDokumenRow) => {
    try {
      const out = await kirim.mutateAsync(r.resep_id);
      if (out.status === "TERKIRIM") toast.success(`Terkirim — NRN ${out.nomor_resep_nasional ?? "-"}`);
      else toast.warning(out.prasyarat?.[0] ?? out.last_error ?? `Status: ${STATUS_ANTRIAN[out.status as StatusAntrian]?.label ?? out.status}`);
    } catch (e) {
      toastGagal(e);
    }
  };

  const columns: Column<ResepDokumenRow>[] = [
    { key: "resep", header: "Resep", cell: (r) => (<div><p className="font-semibold">{r.no_resep}</p><p className="text-xs text-muted">{tanggalJam(r.waktu_resep)}</p></div>) },
    { key: "pasien", header: "Pasien", cell: (r) => (<div><p>{r.pasien_nama}</p><p className="text-xs text-muted">RM {r.no_rm} · {r.no_registrasi}</p></div>) },
    {
      key: "status",
      header: "Status",
      cell: (r) => (
        <div className="max-w-sm space-y-1">
          <Badge tone={STATUS_ANTRIAN[r.status].tone} dot>{STATUS_ANTRIAN[r.status].label}</Badge>
          {r.prasyarat?.length ? <p className="text-xs text-warning">{r.prasyarat[0]}{r.prasyarat.length > 1 ? ` (+${r.prasyarat.length - 1})` : ""}</p> : null}
          {r.status === "GAGAL" && r.last_error && !r.prasyarat?.length && <p className="text-xs text-danger">{r.last_error}</p>}
        </div>
      ),
    },
    { key: "nrn", header: "Nomor Resep Nasional", hideOnMobile: true, cell: (r) => <span className="font-mono text-xs">{r.nomor_resep_nasional ?? "-"}</span> },
    {
      key: "aksi",
      header: "",
      align: "right",
      cell: (r) => (
        <div className="flex justify-end gap-1.5">
          <Button size="xs" variant="ghost" icon={<Eye />} onClick={() => setDetail(r)} aria-label="Detail" />
          {bisaKirim && r.status !== "PROSES" && !(r.status === "TERKIRIM" && r.nomor_resep_nasional) && (
            <Button size="xs" variant="outline" icon={<Send />} loading={kirim.isPending && kirim.variables === r.resep_id} onClick={() => kirimSatu(r)}>
              Kirim
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-semibold">Playbook Pelayanan Kefarmasian v1.3</span>
          <LabelFase kode="kefarmasian" />
        </div>
        {bisaKirim && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              icon={<ScanLine />}
              loading={pindai.isPending}
              onClick={async () => {
                try {
                  const r = await pindai.mutateAsync(undefined);
                  toast.success(`${r.baru} resep baru diantrekan`);
                } catch (e) {
                  toastGagal(e);
                }
              }}
            >
              Pindai resep terkirim
            </Button>
            <Button
              variant="outline"
              icon={<RefreshCw />}
              loading={proses.isPending}
              onClick={async () => {
                try {
                  await proses.mutateAsync(undefined);
                  toast.success("Antrean diproses");
                } catch (e) {
                  toastGagal(e);
                }
              }}
            >
              Proses antrean
            </Button>
          </div>
        )}
      </div>
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border p-4">
          <SearchInput value={q} onChange={(v) => { setQ(v); setPage(1); }} placeholder="No. resep, NRN, pasien" />
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-44">
            <option value="">Semua status</option>
            {Object.entries(STATUS_ANTRIAN).map(([k, v]) => (
              <option key={k} value={k}>{v.label}</option>
            ))}
          </Select>
        </div>
        <DataTable
          columns={columns}
          rows={data?.data}
          rowKey={(r) => r.id}
          loading={isLoading}
          error={error ? errorMessage(error) : null}
          onRetry={refetch}
          empty={<EmptyState title="Belum ada dokumen resep" description="Resep muncul di sini setelah MedicationRequest-nya terkirim (fase OBAT) dan diantrekan." />}
        />
        <Pagination meta={data?.meta} onPageChange={setPage} className="border-t border-border" />
      </Card>
      {detail && <DetailModal row={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}
