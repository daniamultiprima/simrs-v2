"use client";

/**
 * VIEWER DICOMweb (N2-39) — studi radiologi per ACSN item order lewat PROXY BERIZIN backend
 * (GET /penunjang/order/:id/dicom…). Browser tidak pernah menerima URL/kredensial PACS; gambar
 * ditampilkan sebagai JPEG hasil WADO-RS "rendered" (untuk diagnostik penuh tetap gunakan workstation
 * PACS/OHIF di jaringan radiologi).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Images, ScanLine } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/feedback";

type Studi = { study_uid: string; tanggal: string | null; deskripsi: string | null; modalitas: string[]; jumlah_series: number | null; jumlah_instance: number | null };
type ItemStudi = { order_item_id: number; layanan_nama: string; acsn: string | null; studi: Studi[] };
type Seri = { series_uid: string; modalitas: string | null; nomor: number | null; deskripsi: string | null; jumlah_instance: number | null };
type Instance = { instance_uid: string; nomor: number | null; jumlah_frame: number };

const tglDicom = (s: string | null) => (s && /^\d{8}$/.test(s) ? `${s.slice(6, 8)}/${s.slice(4, 6)}/${s.slice(0, 4)}` : "-");

function PenampilStudi({ orderId, itemId, study }: { orderId: number; itemId: number; study: string }) {
  const [seriesUid, setSeriesUid] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const seri = useQuery({ queryKey: ["dicom", orderId, itemId, study, "series"], queryFn: () => api.get<Seri[]>(`/penunjang/order/${orderId}/dicom/${itemId}/series`, { study }) });
  const aktif = seriesUid ?? seri.data?.[0]?.series_uid ?? null;
  const inst = useQuery({
    queryKey: ["dicom", orderId, itemId, study, aktif, "instances"],
    queryFn: () => api.get<Instance[]>(`/penunjang/order/${orderId}/dicom/${itemId}/instances`, { study, series: aktif! }),
    enabled: Boolean(aktif),
  });
  if (seri.isLoading) return <Spinner />;
  if (seri.error) return <ErrorState message={errorMessage(seri.error)} onRetry={() => void seri.refetch()} />;
  if (!seri.data?.length) return <EmptyState icon={<Images />} title="Studi tanpa seri" className="py-6" />;
  const list = inst.data ?? [];
  const cur = list[Math.min(idx, Math.max(0, list.length - 1))];
  const src = cur
    ? `/api/v1/penunjang/order/${orderId}/dicom/${itemId}/rendered?${new URLSearchParams({ study, series: aktif!, instance: cur.instance_uid }).toString()}`
    : null;
  return (
    <div className="grid gap-4 md:grid-cols-[14rem_minmax(0,1fr)]">
      <ul className="max-h-[60vh] space-y-1 overflow-y-auto">
        {seri.data.map((s) => (
          <li key={s.series_uid}>
            <button
              type="button"
              onClick={() => {
                setSeriesUid(s.series_uid);
                setIdx(0);
              }}
              className={`w-full rounded-lg border px-3 py-2 text-left text-sm ${s.series_uid === aktif ? "border-primary-500 bg-primary-50/50" : "border-border hover:bg-surface-2"}`}
            >
              <p className="font-semibold">
                Seri {s.nomor ?? "-"} {s.modalitas ? <Badge tone="neutral">{s.modalitas}</Badge> : null}
              </p>
              <p className="truncate text-xs text-muted">{s.deskripsi ?? "Tanpa deskripsi"}{s.jumlah_instance != null ? ` · ${s.jumlah_instance} gambar` : ""}</p>
            </button>
          </li>
        ))}
      </ul>
      <div className="min-w-0">
        {inst.isLoading ? (
          <Spinner />
        ) : inst.error ? (
          <ErrorState message={errorMessage(inst.error)} onRetry={() => void inst.refetch()} />
        ) : !src ? (
          <EmptyState icon={<Images />} title="Seri tanpa gambar" className="py-6" />
        ) : (
          <div className="space-y-2">
            <div className="grid min-h-[50vh] place-items-center overflow-hidden rounded-xl bg-black">
              {/* eslint-disable-next-line @next/next/no-img-element -- gambar sesi berizin dari proxy, bukan aset statis */}
              <img src={src} alt={`Gambar ${idx + 1} dari ${list.length}`} className="max-h-[60vh] w-auto object-contain" />
            </div>
            <div className="flex items-center justify-between gap-2 text-sm">
              <Button size="sm" variant="outline" icon={<ChevronLeft />} disabled={idx <= 0} onClick={() => setIdx((i) => Math.max(0, i - 1))}>
                Sebelumnya
              </Button>
              <span className="tabular text-muted">
                {Math.min(idx + 1, list.length)} / {list.length}
                {cur && cur.jumlah_frame > 1 ? ` · ${cur.jumlah_frame} frame (frame 1)` : ""}
              </span>
              <Button size="sm" variant="outline" icon={<ChevronRight />} disabled={idx >= list.length - 1} onClick={() => setIdx((i) => Math.min(list.length - 1, i + 1))}>
                Berikutnya
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function DicomViewerButton({ orderId, size }: { orderId: number; size?: "xs" | "sm" }) {
  const [open, setOpen] = useState(false);
  const [pilih, setPilih] = useState<{ itemId: number; study: string } | null>(null);
  const q = useQuery({ queryKey: ["dicom", orderId, "studi"], queryFn: () => api.get<ItemStudi[]>(`/penunjang/order/${orderId}/dicom`), enabled: open, retry: false });
  return (
    <>
      <Button variant="outline" size={size} icon={<Images />} onClick={() => setOpen(true)}>
        Lihat citra
      </Button>
      <Modal
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setPilih(null);
        }}
        size="xl"
        dismissable
        title="Citra radiologi (DICOMweb)"
        description="Diambil dari PACS lewat SIMRS berdasarkan ACSN pemeriksaan — pratinjau JPEG, bukan untuk diagnostik utama."
      >
        {q.isLoading ? (
          <Spinner />
        ) : q.error ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />
        ) : pilih ? (
          <div className="space-y-3">
            <Button size="sm" variant="ghost" icon={<ChevronLeft />} onClick={() => setPilih(null)}>
              Daftar studi
            </Button>
            <PenampilStudi orderId={orderId} itemId={pilih.itemId} study={pilih.study} />
          </div>
        ) : (
          <ul className="space-y-3">
            {(q.data ?? []).map((it) => (
              <li key={it.order_item_id} className="rounded-xl border border-border p-3">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  <ScanLine className="size-4 text-muted" aria-hidden /> {it.layanan_nama}
                  {it.acsn && <code className="rounded bg-surface-2 px-1.5 py-0.5 text-xs">ACSN {it.acsn}</code>}
                </p>
                {!it.acsn ? (
                  <p className="mt-1 text-xs text-muted">Pemeriksaan ini belum memiliki ACSN.</p>
                ) : !it.studi.length ? (
                  <p className="mt-1 text-xs text-muted">Belum ada citra di PACS untuk ACSN ini.</p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {it.studi.map((s) => (
                      <Button key={s.study_uid} size="sm" variant="secondary" onClick={() => setPilih({ itemId: it.order_item_id, study: s.study_uid })}>
                        {tglDicom(s.tanggal)} · {s.modalitas.join(", ") || "-"}
                        {s.jumlah_instance != null ? ` · ${s.jumlah_instance} gambar` : ""}
                      </Button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Modal>
    </>
  );
}
