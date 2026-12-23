"use client";

/**
 * CETAK FORMULIR LAPORAN KTD ALAT KESEHATAN — Lampiran 3 Juknis Tata Cara Pelaporan KTD Alkes
 * (Ditjen Farmalkes 2020), bagian 1–6A (diisi fasyankes). Dipakai sebagai arsip & acuan input e-Watch Alkes.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { tanggalJam } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";

type Ewatch = { no_laporan: string; status: string; no_ewatch: string | null; batas_lapor_at: string; tenggat_label: string; bagian: { bagian: string; isian: [string, string | number][] }[] };

export function CetakKtdAlkes({ id }: { id: number }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["vigilans-alkes", "cetak", id], queryFn: () => api.get<Ewatch>(`/alat/vigilans/${id}/ewatch`) });
  return (
    <PrintDocument
      title="FORMULIR LAPORAN KEJADIAN TIDAK DIINGINKAN (KTD) ALAT KESEHATAN"
      nomor={data?.no_laporan}
      subtitle={data ? `${data.tenggat_label} · tenggat ${tanggalJam(data.batas_lapor_at)}${data.no_ewatch ? ` · No. e-Watch ${data.no_ewatch}` : ""}` : undefined}
      loading={isLoading}
      error={error ? errorMessage(error) : null}
    >
      {data && (
        <>
          {data.bagian.map((b) => (
            <div key={b.bagian} className="avoid-break mb-3">
              <p className="mb-1 font-bold">{b.bagian}</p>
              <table className="w-full border-collapse text-[9.5pt]">
                <tbody>
                  {b.isian.map(([k, v]) => (
                    <tr key={k}>
                      <td className="w-64 border border-black/50 px-2 py-1 align-top">{k}</td>
                      <td className="whitespace-pre-line border border-black/50 px-2 py-1">{v === "" || v == null ? "……………" : String(v)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
          <p className="text-[9pt]">Bagian 6B (investigasi pelaku usaha / CAPA / FSCA) diisi oleh pelaku usaha/pemilik izin edar di e-Watch Alkes.</p>
          <div className="avoid-break mt-6 grid grid-cols-2">
            <TtdKolom role="Pelapor" />
            <TtdKolom role="Kepala IPSRS / Komite Mutu" date={null} />
          </div>
        </>
      )}
    </PrintDocument>
  );
}
