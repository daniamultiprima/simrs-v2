"use client";

/**
 * LABEL QR ALAT — lembar stiker (A4, 3 kolom) untuk ditempel di alat.
 * QR berisi kode inventaris alat; dipindai (mis. dengan pemindai QR di aplikasi)
 * untuk membuka riwayat alat & melapor kerusakan.
 */
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { api, errorMessage } from "@/lib/api";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { QrCode } from "@/components/media/qr-code";

type Label = { id: number; kode: string; nama: string; merk: string | null; no_seri: string | null; unit_nama: string | null };

export function CetakLabelAlat() {
  const params = useSearchParams();
  const ids = params.get("ids") ?? "";
  const { data, isLoading, error } = useQuery({ queryKey: ["alat", "label", ids], queryFn: () => api.get<Label[]>("/alat/label", { ids }), enabled: Boolean(ids) });
  const { data: settings } = useAllSettings();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <PrintDocument title="LABEL INVENTARIS ALAT" loading={isLoading} error={!ids ? "Pilih alat terlebih dahulu" : error ? errorMessage(error) : null}>
      <div className="grid grid-cols-3 gap-3">
        {data?.map((a) => (
          <div key={a.id} className="avoid-break flex items-center gap-3 rounded-md border border-black/60 p-2">
            <QrCode value={`${origin}/alat?id=${a.id}`} size={72} />
            <div className="min-w-0 text-[8pt] leading-tight">
              <p className="truncate text-[7pt] font-semibold uppercase">{settings?.rumah_sakit.nama_singkat || settings?.rumah_sakit.nama}</p>
              <p className="text-[10pt] font-extrabold">{a.kode}</p>
              <p className="line-clamp-2">{a.nama}</p>
              <p className="truncate">{a.merk ?? ""}{a.no_seri ? ` · SN ${a.no_seri}` : ""}</p>
              <p className="truncate">{a.unit_nama ?? ""}</p>
            </div>
          </div>
        ))}
      </div>
    </PrintDocument>
  );
}
