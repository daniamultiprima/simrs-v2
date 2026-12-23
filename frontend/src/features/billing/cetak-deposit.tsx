"use client";

/**
 * CETAK BUKTI DEPOSIT / PENGEMBALIAN DEPOSIT (lebar 148 mm ≈ A5).
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { rupiah, tanggal, tanggalJam, terbilang } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import type { DepositTrx } from "./api";

export function CetakDeposit({ id }: { id: number }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["deposit", "cetak", id], queryFn: () => api.get<DepositTrx>(`/billing/deposit/${id}`) });
  const { data: settings } = useAllSettings();
  const rs = settings?.rumah_sakit;
  const refund = data?.jenis === "REFUND";

  return (
    <PrintDocument title={refund ? "BUKTI PENGEMBALIAN DEPOSIT" : "BUKTI DEPOSIT / UANG MUKA"} nomor={data?.no_transaksi} loading={isLoading} error={error ? errorMessage(error) : null} width="148mm">
      {data && rs && (
        <div className="space-y-4">
          <div className="-mt-2 mb-2 text-center text-[9pt]">
            <p className="font-bold uppercase" style={{ color: settings.dokumen.warna_kop }}>
              {rs.nama}
            </p>
            <p>{[rs.alamat, rs.kota].filter(Boolean).join(", ")}</p>
          </div>
          {data.status === "BATAL" && <p className="rounded border-2 border-red-600 py-1 text-center font-extrabold text-red-600">DIBATALKAN — {data.alasan_batal}</p>}
          {data.status === "MENUNGGU" && <p className="rounded border-2 border-amber-600 py-1 text-center font-extrabold text-amber-700">MENUNGGU PERSETUJUAN — BELUM DIBAYARKAN</p>}
          {data.status === "DITOLAK" && <p className="rounded border-2 border-red-600 py-1 text-center font-extrabold text-red-600">DITOLAK — {data.alasan_tolak}</p>}
          <table className="w-full text-[10pt]">
            <tbody>
              {[
                [refund ? "Dibayarkan kepada" : "Telah terima dari", data.pasien_nama],
                ["No. RM", [data.no_rm, data.no_registrasi].filter(Boolean).join(" / ")],
                ["Untuk", refund ? `Pengembalian sisa deposit${data.keterangan ? ` — ${data.keterangan}` : ""}` : `Deposit / uang muka pelayanan${data.keterangan ? ` — ${data.keterangan}` : ""}`],
                ["Metode", `${data.metode ?? "-"}${data.referensi ? ` · Ref ${data.referensi}` : ""}`],
                ...(refund && data.disetujui_nama ? [["Disetujui", `${data.disetujui_nama} · ${tanggalJam(data.disetujui_at)}`]] : []),
              ].map(([k, v]) => (
                <tr key={k as string} className="align-top">
                  <td className="w-36 py-1">{k}</td>
                  <td className="w-3 py-1">:</td>
                  <td className="py-1 font-semibold">{v || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="rounded border border-black/60 px-3 py-2">
            <p className="text-[9pt]">Terbilang:</p>
            <p className="font-semibold capitalize italic">{terbilang(data.jumlah)}</p>
          </div>
          <div className="flex items-end justify-between gap-6">
            <p className="text-[9pt]">Saldo deposit saat ini: {rupiah(data.saldo ?? 0)}</p>
            <div className="border-y-2 border-black px-4 py-1 text-[14pt] font-extrabold tabular">{rupiah(data.jumlah)}</div>
          </div>
          {/* Dua kolom tanda tangan sejajar (kota & tanggal di atas keduanya) — dulu kolom penyetor
              dan kasir berbeda tinggi & nama penyetor tidak bergaris bawah. */}
          <div className="avoid-break text-[9pt]">
            <p className="text-right">
              {settings.dokumen.kota_ttd ? `${settings.dokumen.kota_ttd}, ` : ""}
              {tanggal(data.waktu)}
            </p>
            <div className="mt-1 grid grid-cols-2 gap-6 text-center">
              <div>
                <p>{refund ? "Penerima" : "Penyetor"}</p>
                <div className="h-12" />
                <p className="font-bold underline">{data.pasien_nama}</p>
              </div>
              <div>
                <p>Kasir</p>
                <div className="h-12" />
                <p className="font-bold underline">{data.dibuat_nama}</p>
              </div>
            </div>
            <p className="mt-2 text-right text-[8pt] text-black/60">Dicetak {tanggalJam(new Date())}</p>
          </div>
        </div>
      )}
    </PrintDocument>
  );
}
