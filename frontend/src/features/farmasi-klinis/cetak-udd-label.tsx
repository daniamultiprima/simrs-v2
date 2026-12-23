"use client";

/**
 * LABEL UNIT DOSE (UDD) — lembar stiker A4 (3 kolom), satu label per dosis yang DISIAPKAN/DIKIRIM pada
 * ruangan & tanggal. Memuat identitas pasien (2 identitas: nama + No. RM/tgl lahir), bed, obat (tall-man),
 * jumlah per dosis, rute, jam jadwal, penanda HIGH-ALERT/LASA & alergi. QR = No. RM | ID jadwal eMAR.
 *   /cetak/udd-label?unit_id=17&tanggal=2026-11-18
 */
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { api, errorMessage } from "@/lib/api";
import { angka, jam, tanggal as fmtTanggal } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { QrCode } from "@/components/media/qr-code";
import type { LabelUdd } from "./api";

export function CetakLabelUdd() {
  const sp = useSearchParams();
  const unitId = sp.get("unit_id") ?? "";
  const tgl = sp.get("tanggal") ?? undefined;
  const { data, isLoading, error } = useQuery({
    queryKey: ["farmasi-klinis", "udd", "label", unitId, tgl],
    queryFn: () => api.get<LabelUdd>("/farmasi-klinis/udd/label", { unit_id: unitId, tanggal: tgl }),
    enabled: Boolean(unitId),
  });
  const { data: settings } = useAllSettings();
  const rs = settings?.rumah_sakit.nama_singkat || settings?.rumah_sakit.nama;
  const pesanGalat = !unitId ? "Pilih ruangan terlebih dahulu" : error ? errorMessage(error) : data && !data.items.length ? "Tidak ada dosis disiapkan/dikirim untuk tanggal ini" : null;

  return (
    <PrintDocument title="LABEL UNIT DOSE" subtitle={data ? `${data.unit ?? ""} · ${fmtTanggal(data.tanggal)}` : undefined} loading={Boolean(unitId) && isLoading} error={pesanGalat}>
      <div className="grid grid-cols-3 gap-3">
        {data?.items.map((d) => {
          const ha = Boolean(d.is_high_alert);
          const lasa = Boolean(d.lasa);
          return (
            <div key={d.udd_id ?? d.emar_id} className={`avoid-break flex gap-2 rounded-md border p-2 ${ha ? "border-2 border-black" : "border-black/60"}`}>
              <QrCode value={`${d.no_rm}|${d.emar_id}`} size={60} />
              <div className="min-w-0 text-[7.5pt] leading-tight">
                <p className="truncate text-[6.5pt] font-semibold uppercase">{rs} · Farmasi UDD</p>
                <p className="truncate text-[9pt] font-extrabold">{d.pasien_nama}</p>
                <p>
                  RM {d.no_rm}
                  {d.tanggal_lahir ? ` · Lahir ${fmtTanggal(d.tanggal_lahir)}` : ""}
                </p>
                <p className="truncate">Bed: {d.bed_nama ?? "-"}</p>
                <p className="line-clamp-2 text-[8.5pt] font-bold">{d.nama_tallman || d.nama_obat}</p>
                <p>
                  {d.udd_qty != null ? `${angka(d.udd_qty, 2)} ${d.satuan}` : d.dosis}
                  {d.rute ? ` · ${d.rute}` : ""}
                </p>
                <p className="font-bold">
                  Jam {jam(d.waktu_jadwal)} · {fmtTanggal(d.waktu_jadwal)}
                </p>
                {(ha || lasa) && <p className="font-black uppercase">{[ha && "HIGH-ALERT — cek ganda", lasa && "LASA"].filter(Boolean).join(" · ")}</p>}
                {d.alergi && <p className="truncate font-semibold">Alergi: {d.alergi}</p>}
              </div>
            </div>
          );
        })}
      </div>
      {!!data?.items.length && <p className="mt-4 text-[8pt]">Cocokkan identitas pasien (nama & No. RM / tanggal lahir) dan jadwal sebelum memberikan. Catat pemberian di eMAR; dosis yang tidak diberikan dikembalikan ke farmasi.</p>}
    </PrintDocument>
  );
}
