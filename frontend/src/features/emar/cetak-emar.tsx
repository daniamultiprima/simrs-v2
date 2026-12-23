"use client";

/**
 * Cetak MAR (Medication Administration Record) satu kunjungan.
 * ?tanggal=YYYY-MM-DD → hanya tanggal itu; tanpa parameter → seluruh rawatan.
 */
import { useSearchParams } from "next/navigation";
import { errorMessage } from "@/lib/api";
import { jam, tanggal as fmtTanggal, tanggalJam } from "@/lib/format";
import { PatientBox, PrintDocument } from "@/components/print/print-layout";
import { kelompokkanObat, STATUS_EMAR, useEmarKunjungan } from "./api";

export function CetakEmar({ kunjunganId }: { kunjunganId: number }) {
  const sp = useSearchParams();
  const tgl = sp.get("tanggal") ?? undefined;
  const { data, isLoading, error } = useEmarKunjungan(kunjunganId, tgl);
  const grup = kelompokkanObat(data?.items ?? []);
  return (
    <PrintDocument title="CATATAN PEMBERIAN OBAT (MAR)" subtitle={tgl ? `Tanggal ${fmtTanggal(tgl)}` : "Seluruh masa rawat"} loading={isLoading} error={error ? errorMessage(error) : null}>
      {data && (
        <>
          <PatientBox rows={[["Nama pasien", data.kunjungan.pasien_nama], ["No. RM", data.kunjungan.no_rm], ["Alergi", data.kunjungan.alergi || "Tidak ada"], ["Pelayanan", ({ RI: "Rawat Inap", IGD: "Gawat Darurat", RJ: "Rawat Jalan" } as Record<string, string>)[data.kunjungan.jenis] ?? data.kunjungan.jenis]]} />
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="bg-black/5">
                <th className="w-[34mm] border border-black/40 px-1.5 py-1 text-left">Jadwal</th>
                <th className="border border-black/40 px-1.5 py-1 text-left">Diberikan</th>
                <th className="border border-black/40 px-1.5 py-1 text-left">Status</th>
                <th className="border border-black/40 px-1.5 py-1 text-left">Petugas / cek ganda</th>
                <th className="border border-black/40 px-1.5 py-1 text-left">Keterangan</th>
              </tr>
            </thead>
            <tbody>
              {/* Nama obat sebagai baris judul kelompok (dulu sel rowSpan → kelompok panjang tidak bisa
                  terbelah & seluruh tabel loncat ke halaman 2, halaman 1 kosong). */}
              {grup.flatMap((g) => [
                <tr key={`g-${g.items[0]?.id ?? g.nama}`} className="break-inside-avoid bg-black/5 [break-after:avoid]" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }}>
                  <td colSpan={5} className="border border-black/40 px-1.5 py-1">
                    <b>{g.nama}</b>
                    {g.highAlert ? <b> [HIGH-ALERT]</b> : ""}
                    {g.prn ? " [PRN]" : ""}
                    <span className="ml-2">
                      {g.dosis}
                      {g.rute ? ` · ${g.rute}` : ""}
                      {g.signa ? ` · ${g.signa}` : ""}
                    </span>
                  </td>
                </tr>,
                ...g.items.map((it) => (
                  <tr key={it.id} className="break-inside-avoid align-top">
                    <td className="whitespace-nowrap border border-black/40 px-1.5 py-1">{it.waktu_jadwal ? tanggalJam(it.waktu_jadwal) : "PRN"}</td>
                    <td className="border border-black/40 px-1.5 py-1">{it.waktu_beri ? jam(it.waktu_beri) : ""}</td>
                    <td className="border border-black/40 px-1.5 py-1">
                      {STATUS_EMAR[it.status]?.label}{it.scan_pasien ? " · scan" : ""}
                      {it.scan_batch || it.scan_kedaluwarsa ? <span className="block text-[8pt]">Batch {it.scan_batch ?? "-"}{it.scan_kedaluwarsa ? ` · ED ${fmtTanggal(it.scan_kedaluwarsa)}` : ""}</span> : null}
                    </td>
                    <td className="border border-black/40 px-1.5 py-1">{it.petugas_nama ?? ""}{it.pemeriksa2_nama ? ` / ${it.pemeriksa2_nama}` : ""}</td>
                    <td className="border border-black/40 px-1.5 py-1">{[it.alasan, it.alasan_waktu, it.catatan].filter(Boolean).join(" · ")}</td>
                  </tr>
                )),
              ])}
              {!grup.length && (
                <tr><td colSpan={5} className="border border-black/40 px-2 py-4 text-center">Tidak ada data pemberian obat.</td></tr>
              )}
            </tbody>
          </table>
        </>
      )}
    </PrintDocument>
  );
}
