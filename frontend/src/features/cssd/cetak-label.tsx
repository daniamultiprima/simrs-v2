"use client";

/**
 * LABEL KEMASAN STERIL — lembar stiker A4 (3 kolom). QR berisi No. paket untuk dipindai
 * saat distribusi / pemakaian. Memuat No. load (lot), tanggal steril & kedaluwarsa.
 */
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { api, errorMessage } from "@/lib/api";
import { tanggal } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { QrCode } from "@/components/media/qr-code";

type Label = { id: number; no_paket: string; status: string; tgl_steril: string | null; kedaluwarsa: string | null; set_kode: string; set_nama: string; no_load: string | null; metode: string | null; kemasan_nama: string | null; unit_asal_nama: string | null };

export function CetakLabelCssd() {
  const ids = useSearchParams().get("ids") ?? "";
  const { data, isLoading, error } = useQuery({ queryKey: ["cssd", "label", ids], queryFn: () => api.get<Label[]>("/cssd/label", { ids }), enabled: Boolean(ids) });
  const { data: settings } = useAllSettings();
  return (
    <PrintDocument title="LABEL STERIL CSSD" loading={isLoading} error={!ids ? "Pilih paket terlebih dahulu" : error ? errorMessage(error) : null}>
      <div className="grid grid-cols-3 gap-3">
        {data?.map((p) => (
          <div key={p.id} className="avoid-break flex gap-2 rounded-md border border-black/60 p-2">
            <QrCode value={p.no_paket} size={68} />
            <div className="min-w-0 text-[7.5pt] leading-tight">
              <p className="truncate text-[6.5pt] font-semibold uppercase">{settings?.rumah_sakit.nama_singkat || settings?.rumah_sakit.nama} · CSSD</p>
              <p className="line-clamp-2 text-[9pt] font-extrabold">{p.set_nama}</p>
              <p className="font-mono">{p.no_paket}</p>
              <p>Lot: {p.no_load ?? "………"}</p>
              <p>Steril: {p.tgl_steril ? tanggal(p.tgl_steril) : "………"}</p>
              <p className="font-bold">ED: {p.kedaluwarsa ? tanggal(p.kedaluwarsa) : "………"}</p>
              <p className="truncate">{[p.kemasan_nama, p.unit_asal_nama].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-4 text-[8pt]">Jangan gunakan bila kemasan rusak/basah, indikator eksternal tidak berubah warna, atau melewati tanggal kedaluwarsa (ED).</p>
    </PrintDocument>
  );
}
