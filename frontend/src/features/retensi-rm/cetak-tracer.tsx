"use client";

/** Cetak TRACER / bon pinjam berkas rekam medis (diletakkan di rak sebagai pengganti berkas). */
import { errorMessage } from "@/lib/api";
import { tanggal, tanggalJam } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { LABEL_KEPERLUAN, usePeminjaman } from "./api";

export function CetakTracer({ id }: { id: number }) {
  const { data: p, isLoading, error } = usePeminjaman(id);
  const rows: [string, string][] = p
    ? [
        ["No. RM", p.no_rm],
        ["Nama pasien", p.nama],
        ["Berkas", `Volume ${p.volume}${p.lokasi ? ` · ${p.lokasi}` : ""}`],
        ["Peminjam", p.peminjam_nama],
        ["Unit", p.unit_nama ?? "-"],
        ["Keperluan", LABEL_KEPERLUAN[p.keperluan] ?? p.keperluan],
        ["Dipinjam", tanggalJam(p.waktu_pinjam)],
        ["Jatuh tempo", tanggal(p.jatuh_tempo)],
        ["Petugas", p.petugas_nama ?? "-"],
      ]
    : [];
  return (
    <PrintDocument title="TRACER BERKAS REKAM MEDIS" nomor={p?.no_pinjam} width="105mm" loading={isLoading} error={error ? errorMessage(error) : null}>
      {p && (
        <>
          {/* A6 (105 × 148 mm): huruf 9 pt & baris rapat agar muat SATU lembar (sebelumnya
              tanda tangan meluber ke halaman ke-2). */}
          <table className="w-full text-[9pt] leading-snug">
            <tbody>
              {rows.map(([k, v]) => (
                <tr key={k} className="align-top">
                  <td className="w-[22mm] py-px">{k}</td>
                  <td className="w-2 py-px">:</td>
                  <td className="py-px font-semibold">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {p.keterangan && <p className="mt-1.5 line-clamp-3 text-[8pt] leading-snug">Ket.: {p.keterangan}</p>}
          <div className="avoid-break mt-3 grid grid-cols-2 gap-3 text-center text-[8pt] leading-tight">
            <div>
              <p>Peminjam</p>
              <div className="h-10" />
              <p className="line-clamp-2 font-semibold underline">{p.peminjam_nama}</p>
            </div>
            <div>
              <p>Petugas RM</p>
              <div className="h-10" />
              <p className="font-semibold underline">{p.petugas_nama ?? "(........................)"}</p>
            </div>
          </div>
        </>
      )}
    </PrintDocument>
  );
}
