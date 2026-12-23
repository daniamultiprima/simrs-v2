"use client";

/**
 * CETAK INVOICE PENJAMIN (A4) — daftar tagihan pasien yang ditagihkan ke penjamin.
 */
import { errorMessage } from "@/lib/api";
import { rupiah, tanggal, tanggalSingkat, terbilang } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { useInvoice } from "./api";
import { MeteraiDokumen } from "@/features/emeterai/meterai-kuitansi";

export function CetakInvoice({ id }: { id: number }) {
  const { data: inv, isLoading, error } = useInvoice(id);
  const { data: settings } = useAllSettings();

  return (
    <PrintDocument title="INVOICE" nomor={inv?.no_invoice} loading={isLoading} error={error ? errorMessage(error) : null}>
      {inv && settings && (
        <div className="space-y-4 text-[10pt]">
          {inv.status === "BATAL" && <p className="rounded border-2 border-red-600 py-1 text-center font-extrabold text-red-600">DIBATALKAN</p>}
          <table className="w-full">
            <tbody>
              {[
                ["Kepada", inv.penjamin_nama],
                ["Kontrak", inv.kontrak_nama ? `${inv.kontrak_nama} (${inv.no_kontrak})` : "-"],
                ["Periode pelayanan", `${tanggal(inv.periode_dari)} s.d. ${tanggal(inv.periode_sampai)}`],
                ["Jatuh tempo", inv.jatuh_tempo ? tanggal(inv.jatuh_tempo) : "-"],
              ].map(([k, v]) => (
                <tr key={k} className="align-top">
                  <td className="w-40 py-0.5">{k}</td>
                  <td className="w-3 py-0.5">:</td>
                  <td className="py-0.5 font-semibold">{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="border-y border-black text-left">
                <th className="py-1 pr-2">No</th>
                <th className="py-1 pr-2">Tanggal</th>
                <th className="py-1 pr-2">No. Registrasi</th>
                <th className="py-1 pr-2">Pasien / No. RM</th>
                <th className="py-1 pr-2">No. Peserta</th>
                <th className="py-1 text-right">Nominal</th>
              </tr>
            </thead>
            <tbody>
              {inv.items.map((it, i) => (
                <tr key={it.id} className="border-b border-black/20 align-top">
                  <td className="py-1 pr-2">{i + 1}</td>
                  <td className="py-1 pr-2">{tanggalSingkat(it.waktu_daftar)}</td>
                  <td className="py-1 pr-2">{it.no_registrasi}</td>
                  <td className="py-1 pr-2">{it.pasien_nama} / {it.no_rm}</td>
                  <td className="py-1 pr-2">{it.no_peserta ?? "-"}</td>
                  <td className="tabular py-1 text-right">{rupiah(it.nominal)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-black font-bold">
                <td colSpan={5} className="py-1 text-right">TOTAL</td>
                <td className="tabular py-1 text-right">{rupiah(inv.total)}</td>
              </tr>
            </tfoot>
          </table>
          <p className="italic">Terbilang: <span className="capitalize">{terbilang(inv.total)}</span></p>
          {/* Bea meterai (N3-08, UU 10/2020) — invoice di atas ambang. */}
          {inv.status !== "BATAL" && inv.status !== "DRAFT" && <MeteraiDokumen jenis="INVOICE_PENJAMIN" refId={id} />}
          <div className="ml-auto w-60 text-center">
            <p>{settings.dokumen.kota_ttd ? `${settings.dokumen.kota_ttd}, ` : ""}{tanggal(new Date())}</p>
            <p>Bagian Keuangan</p>
            <div className="h-16" />
            <p className="font-bold">( ................................ )</p>
          </div>
        </div>
      )}
    </PrintDocument>
  );
}
