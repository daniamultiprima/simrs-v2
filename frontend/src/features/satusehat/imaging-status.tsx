"use client";

/**
 * STATUS IMAGING SATUSEHAT per item order radiologi (N1-04) — ditampilkan di drawer order penunjang:
 * ACSN, ServiceRequest (dikirim sebelum pemeriksaan), Modality Worklist (HL7 ORM), ImagingStudy
 * (dibuat DICOM Router). Tombol kirim ulang / cek sekarang sesuai izin backend.
 */
import { toast } from "sonner";
import { RefreshCw, ScanLine, Send } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { toastGagal } from "@/lib/umpan-balik";
import { tanggalJam } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorState, Skeleton } from "@/components/ui/feedback";
import { IS_STATUS, MWL_STATUS, SR_STATUS, useImagingOrder, type PantauRow } from "./b1-api";
import { useSsMutation } from "./api";

export function AksiImaging({ r }: { r: PantauRow }) {
  const { can } = useAuth();
  const kirim = useSsMutation((id: number) => api.post<PantauRow>(`/satusehat/imaging/${id}/kirim`));
  const cek = useSsMutation((id: number) => api.post<PantauRow>(`/satusehat/imaging/${id}/cek`));
  if (!can("satusehat.kirim", "radiologi.proses", "radiologi.validasi")) return null;
  const sibuk = kirim.isPending || cek.isPending;
  return (
    <div className="flex flex-wrap gap-1.5">
      {["PENDING", "GAGAL", "DILEWATI"].includes(r.sr_status) && (
        <Button
          size="xs"
          variant="outline"
          icon={<Send />}
          loading={kirim.isPending}
          disabled={sibuk}
          onClick={async () => {
            try {
              const x = await kirim.mutateAsync(r.id);
              if (x.sr_status === "TERKIRIM") toast.success("ServiceRequest terkirim ke SATUSEHAT");
              else toast.warning(`ServiceRequest ${SR_STATUS[x.sr_status].label.toLowerCase()}${x.sr_error ? `: ${x.sr_error}` : ""}`);
            } catch (e) {
              toastGagal(e);
            }
          }}
        >
          Kirim ServiceRequest
        </Button>
      )}
      {r.sr_status === "TERKIRIM" && r.is_status === "MENUNGGU" && (
        <Button
          size="xs"
          variant="outline"
          icon={<RefreshCw />}
          loading={cek.isPending}
          disabled={sibuk}
          onClick={async () => {
            try {
              const x = await cek.mutateAsync(r.id);
              if (x.is_status === "DITERIMA") toast.success("ImagingStudy ditemukan");
              else toast.info("ImagingStudy belum tersedia — DICOM Router belum mengirim citra");
            } catch (e) {
              toastGagal(e);
            }
          }}
        >
          Cek ImagingStudy
        </Button>
      )}
    </div>
  );
}

export function KeteranganImaging({ r }: { r: PantauRow }) {
  return (
    <div className="space-y-0.5 text-xs">
      {r.sr_error && r.sr_status !== "TERKIRIM" && <p className="text-danger">ServiceRequest: {r.sr_error}</p>}
      {r.sr_error && r.sr_status === "TERKIRIM" && <p className="text-warning">{r.sr_error}</p>}
      {r.mwl_error && <p className="text-danger">Worklist: {r.mwl_error}</p>}
      {r.is_error && <p className="text-warning">ImagingStudy: {r.is_error}</p>}
      {r.sr_terkirim_at && <p className="text-muted">SR terkirim {tanggalJam(r.sr_terkirim_at)}</p>}
      {r.is_status === "MENUNGGU" && r.sr_status === "TERKIRIM" && (
        <p className="text-muted">
          Dicek {r.jumlah_cek}×{r.cek_berikut_at ? ` · berikutnya ${tanggalJam(r.cek_berikut_at)}` : r.jumlah_cek ? " · berhenti (14 hari)" : ""}
        </p>
      )}
      {r.is_ringkas && (
        <p className="text-muted">
          {r.is_ringkas.modalitas.join(", ") || "-"} · {r.is_ringkas.jumlah_series} seri · {r.is_ringkas.jumlah_instance} gambar
        </p>
      )}
    </div>
  );
}

/** Panel ringkas di drawer order radiologi. */
export function ImagingStatusPanel({ orderId }: { orderId: number }) {
  const { data, isLoading, error, refetch } = useImagingOrder(orderId);
  if (isLoading) return <Skeleton className="h-16 w-full rounded-xl" />;
  if (error) return <ErrorState message={errorMessage(error)} onRetry={() => void refetch()} />;
  if (!data?.length) return null;
  return (
    <section className="space-y-2 rounded-xl border border-border bg-surface-2/40 p-3">
      <p className="flex items-center gap-2 text-sm font-bold">
        <ScanLine className="size-4 text-muted" aria-hidden /> SATUSEHAT ImagingStudy
      </p>
      <ul className="divide-y divide-border">
        {data.map((r) => (
          <li key={r.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold">
                {r.layanan_nama} <code className="ml-1 rounded bg-surface-2 px-1.5 py-0.5 text-xs">ACSN {r.acsn}</code>
                {r.modalitas && <span className="ml-1 text-xs text-muted">{r.modalitas}</span>}
              </p>
              <div className="flex flex-wrap gap-1">
                <Badge tone={SR_STATUS[r.sr_status].tone} dot>
                  ServiceRequest: {SR_STATUS[r.sr_status].label}
                </Badge>
                <Badge tone={MWL_STATUS[r.mwl_status].tone} dot>
                  Worklist: {MWL_STATUS[r.mwl_status].label}
                </Badge>
                <Badge tone={IS_STATUS[r.is_status].tone} dot>
                  ImagingStudy: {IS_STATUS[r.is_status].label}
                </Badge>
              </div>
              <KeteranganImaging r={r} />
            </div>
            <AksiImaging r={r} />
          </li>
        ))}
      </ul>
    </section>
  );
}
