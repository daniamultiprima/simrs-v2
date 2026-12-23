"use client";

/**
 * LABEL KANTONG ASI PERAH — stiker 60 × 40 mm (Format Dokumen: label-asi). Barcode Code128 + QR berisi
 * No. label yang dipindai bersama gelang bayi saat pemberian. Kedaluwarsa tercetak mengikuti kondisi
 * simpan saat dicetak — cetak ulang label setelah ASI dipindah ke freezer / dicairkan.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { tanggalJam } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { QrCode } from "@/components/media/qr-code";
import { Barcode } from "@/features/antrean/barcode";
import { LABEL_KONDISI, type DetailKantongAsi } from "./api";

export function CetakLabelAsi({ id }: { id: number }) {
  const { data: a, isLoading, error } = useQuery({ queryKey: ["asi-perah", "label", id], queryFn: () => api.get<DetailKantongAsi>(`/kia/asi/kantong/${id}`), enabled: id > 0 });
  const { data: settings } = useAllSettings();
  return (
    <PrintDocument title="LABEL ASI PERAH" nomor={a?.no_label} loading={isLoading} error={!(id > 0) ? "Kantong tidak valid" : error ? errorMessage(error) : null} width="60mm" autoPrint>
      {a && (
        <div className="avoid-break flex gap-1.5 text-[7pt] leading-tight">
          <div className="flex flex-col items-center gap-0.5">
            <QrCode value={a.no_label} size={52} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[6pt] font-semibold uppercase">{settings?.rumah_sakit.nama_singkat || settings?.rumah_sakit.nama} · ASI PERAH</p>
            <p className="truncate text-[8.5pt] font-extrabold">{a.bayi_nama}</p>
            <p>RM bayi {a.bayi_no_rm}</p>
            <p className="truncate">Ibu: {a.ibu_nama} (RM {a.ibu_no_rm})</p>
            <p>Perah: {tanggalJam(a.waktu_perah)} · {a.volume_ml} mL</p>
            <p>{LABEL_KONDISI[a.kondisi]}{a.lokasi_simpan ? ` · ${a.lokasi_simpan}` : ""}</p>
            <p className="font-bold">ED: {tanggalJam(a.kedaluwarsa_at)}</p>
          </div>
        </div>
      )}
      {a && (
        <div className="mt-0.5">
          <Barcode value={a.no_label} height={18} moduleWidth={0.9} showText />
        </div>
      )}
    </PrintDocument>
  );
}
