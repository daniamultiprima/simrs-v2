"use client";

/**
 * CETAK SURAT PERNYATAAN JANJI BAYAR & JADWAL ANGSURAN — /cetak/cicilan/[id] (N3-10).
 * Format dokumen: kode `cicilan-piutang` (backend/src/config/dokumen/68-pajak-keuangan.js).
 */
import { errorMessage } from "@/lib/api";
import { rupiah, tanggal, terbilang } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { JAMINAN, STATUS_ANGSURAN, useDetailCicilan } from "./api";
import { formatTelepon } from "@/lib/standar";

export function CetakCicilan({ id }: { id: number }) {
  const { data: r, isLoading, error } = useDetailCicilan(id);
  const { data: settings } = useAllSettings();
  const rs = settings?.rumah_sakit;
  const belumSah = r && !["AKTIF", "LUNAS"].includes(r.status);
  return (
    <PrintDocument title="SURAT PERNYATAAN JANJI BAYAR" nomor={r?.no_rencana} loading={isLoading} error={error ? errorMessage(error) : null}>
      {r && rs && (
        <div className="space-y-4 text-[10pt]">
          {belumSah && <p className="rounded border-2 border-red-600 py-1 text-center font-extrabold text-red-600">{r.status === "DIAJUKAN" ? "DRAF — BELUM DISETUJUI" : r.status}</p>}
          <p>Yang bertanda tangan di bawah ini menyatakan bersedia melunasi sisa tagihan pelayanan di {rs.nama} dengan rincian:</p>
          <table className="w-full">
            <tbody>
              {[
                ["Nama pasien", `${r.pasien_nama ?? "-"}${r.no_rm ? ` (No. RM ${r.no_rm})` : ""}`],
                ["No. tagihan", r.no_tagihan],
                ["Sisa tagihan dijadwalkan", `${rupiah(r.total)} (${terbilang(r.total)})`],
                ["Penanggung", r.penanggung_nama ? `${r.penanggung_nama}${r.penanggung_hubungan ? ` (${r.penanggung_hubungan})` : ""}${r.penanggung_hp ? ` · ${formatTelepon(r.penanggung_hp) || r.penanggung_hp}` : ""}` : "-"],
                ["Jaminan", `${JAMINAN.find((j) => j.value === r.jaminan_jenis)?.label ?? r.jaminan_jenis}${r.jaminan_keterangan ? ` — ${r.jaminan_keterangan}` : ""}`],
              ].map(([k, v]) => (
                <tr key={k} className="align-top"><td className="w-48 py-0.5">{k}</td><td className="w-3">:</td><td className="font-semibold">{v}</td></tr>
              ))}
            </tbody>
          </table>
          <table className="w-full border-collapse">
            <thead><tr className="border-y border-black/60 text-left"><th className="py-1">Angsuran</th><th className="py-1">Jatuh tempo</th><th className="py-1 text-right">Nominal</th><th className="py-1 text-right">Terbayar</th><th className="py-1 text-right">Status</th></tr></thead>
            <tbody>{r.angsuran.map((a) => (
              <tr key={a.id} className="border-b border-black/20"><td className="py-0.5">Ke-{a.ke}</td><td>{tanggal(a.jatuh_tempo)}</td><td className="tabular text-right">{rupiah(a.nominal)}</td><td className="tabular text-right">{rupiah(a.terbayar)}</td><td className="text-right">{STATUS_ANGSURAN[a.status].label}</td></tr>
            ))}</tbody>
            <tfoot><tr className="border-t border-black/60 font-bold"><td className="py-1" colSpan={2}>Jumlah</td><td className="tabular text-right">{rupiah(r.total)}</td><td className="tabular text-right">{rupiah(r.terbayar)}</td><td /></tr></tfoot>
          </table>
          <p>Pembayaran angsuran dilakukan di kasir {rs.nama} dan dibuktikan dengan kuitansi resmi. Apabila angsuran tidak dibayar sesuai jadwal, rumah sakit berhak menagih sisa kewajiban sesuai ketentuan yang berlaku.</p>
          <div className="flex flex-wrap justify-between gap-6">
            <Signature role="Pasien / Penanggung" name={r.penanggung_nama ?? r.pasien_nama} />
            <Signature role="Petugas Kasir" name={r.diajukan_nama} date={r.diajukan_at} />
          </div>
        </div>
      )}
    </PrintDocument>
  );
}
