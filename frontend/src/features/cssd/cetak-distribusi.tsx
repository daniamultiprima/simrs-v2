"use client";

/** BUKTI DISTRIBUSI PAKET STERIL — serah terima CSSD → unit (dasar penelusuran bila terjadi recall). */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { tanggalJam, tanggalSingkat } from "@/lib/format";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";
import type { Distribusi } from "./api";

export function CetakDistribusiCssd({ id }: { id: number }) {
  const { data: d, isLoading, error } = useQuery({ queryKey: ["cssd", "distribusi-cetak", id], queryFn: () => api.get<Distribusi>(`/cssd/distribusi/${id}`) });
  return (
    <PrintDocument title="BUKTI DISTRIBUSI ALAT STERIL" nomor={d?.no_distribusi} loading={isLoading} error={error ? errorMessage(error) : null}>
      {d && (
        <>
          <PatientBox rows={[["Unit tujuan", d.unit_nama], ["Waktu", tanggalJam(d.waktu)], ["Petugas CSSD", d.petugas_nama], ["Penerima", d.penerima_nama], ["Jumlah paket", String(d.paket?.length ?? 0)], ["Catatan", d.catatan]]} />
          <table className="w-full border-collapse text-[9.5pt]">
            <thead>
              <tr className="bg-black/5">
                {["No", "No. paket", "Set / instrumen", "No. load (lot)", "Tgl steril", "Kedaluwarsa"].map((h) => (
                  <th key={h} className="border border-black/50 px-2 py-1 text-left">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.paket?.map((p, i) => (
                // Kode & tanggal tidak terlipat (dulu "CS-20261106-/0006", "6 November/2026").
                <tr key={p.id} className="break-inside-avoid">
                  <td className="border border-black/50 px-2 py-1">{i + 1}</td>
                  <td className="whitespace-nowrap border border-black/50 px-2 py-1 font-mono text-[8.5pt]">{p.no_paket}</td>
                  <td className="border border-black/50 px-2 py-1">{p.set_nama}</td>
                  <td className="whitespace-nowrap border border-black/50 px-2 py-1 text-[8.5pt]">{p.no_load ?? "-"}</td>
                  <td className="whitespace-nowrap border border-black/50 px-2 py-1">{tanggalSingkat(p.tgl_steril)}</td>
                  <td className="whitespace-nowrap border border-black/50 px-2 py-1">{tanggalSingkat(p.kedaluwarsa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {/* Dua kolom tanda tangan sejajar; kota & tanggal sekali (kolom kanan). */}
          <div className="avoid-break mt-6 grid grid-cols-2 gap-8 [break-before:avoid]">
            <TtdKolom role="Petugas CSSD" name={d.petugas_nama} />
            <TtdKolom role="Penerima (unit)" name={d.penerima_nama} date={d.waktu} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
