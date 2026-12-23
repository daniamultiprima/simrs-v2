"use client";

/**
 * CETAK PURCHASE ORDER (A4) — kop RS dari pengaturan, data pemasok, rincian
 * barang, DPP/PPN/total, termin, dan tanda tangan pejabat pengadaan.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah, tanggal, terbilang } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import type { PO } from "./api";

export function CetakPo({ id }: { id: number }) {
  const { data: po, isLoading, error } = useQuery({ queryKey: ["logistik", "cetak-po", id], queryFn: () => api.get<PO>(`/logistik/po/${id}`) });
  const { data: settings } = useAllSettings();
  return (
    <PrintDocument title="PESANAN PEMBELIAN (PURCHASE ORDER)" nomor={po?.no_po} loading={isLoading} error={error ? errorMessage(error) : po?.status === "DRAFT" ? "PO masih draf — terbitkan terlebih dahulu sebelum dicetak." : null}>
      {po && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-6 text-[10pt]">
            <div>
              <p className="font-bold">Kepada:</p>
              <p className="font-semibold">{po.pemasok_nama}</p>
              {po.pemasok_alamat && <p>{po.pemasok_alamat}</p>}
              {po.pemasok_telepon && <p>Telp. {po.pemasok_telepon}</p>}
              {po.pemasok_npwp && <p>NPWP {po.pemasok_npwp}</p>}
            </div>
            <table className="ml-auto text-[10pt]">
              <tbody>
                <tr><td className="pr-3">Tanggal PO</td><td>: {tanggal(po.tanggal)}</td></tr>
                <tr><td className="pr-3">Kirim ke</td><td>: {po.gudang_nama}</td></tr>
                <tr><td className="pr-3">Jadwal kirim</td><td>: {tanggal(po.tanggal_kirim)}</td></tr>
                <tr><td className="pr-3">Termin bayar</td><td>: {po.termin_hari} hari</td></tr>
                {po.no_pr && <tr><td className="pr-3">Ref. PR</td><td>: {po.no_pr}</td></tr>}
              </tbody>
            </table>
          </div>
          <table className="w-full border-collapse text-[9.5pt]">
            <thead>
              <tr className="bg-black/5">
                {["No", "Kode", "Nama barang", "Jumlah", "Satuan", "Harga", "Disk", "Subtotal"].map((h) => <th key={h} className="border border-black/50 px-2 py-1 text-left">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {po.items?.map((i, n) => (
                <tr key={i.id}>
                  <td className="border border-black/50 px-2 py-1">{n + 1}</td>
                  <td className="border border-black/50 px-2 py-1">{i.kode}</td>
                  <td className="border border-black/50 px-2 py-1">{i.nama}</td>
                  <td className="border border-black/50 px-2 py-1 text-right">{angka(i.qty, 2)}</td>
                  <td className="border border-black/50 px-2 py-1">{i.satuan}</td>
                  <td className="border border-black/50 px-2 py-1 text-right">{rupiah(i.harga)}</td>
                  <td className="border border-black/50 px-2 py-1 text-right">{Number(i.diskon_persen) ? `${angka(i.diskon_persen, 2)}%` : "-"}</td>
                  <td className="border border-black/50 px-2 py-1 text-right">{rupiah(i.subtotal)}</td>
                </tr>
              ))}
              <tr><td colSpan={7} className="border border-black/50 px-2 py-1 text-right">DPP</td><td className="border border-black/50 px-2 py-1 text-right">{rupiah(po.subtotal)}</td></tr>
              <tr><td colSpan={7} className="border border-black/50 px-2 py-1 text-right">PPN {angka(po.ppn_persen, 2)}%</td><td className="border border-black/50 px-2 py-1 text-right">{rupiah(po.ppn)}</td></tr>
              <tr className="font-bold"><td colSpan={7} className="border border-black/50 px-2 py-1 text-right">TOTAL</td><td className="border border-black/50 px-2 py-1 text-right">{rupiah(po.total)}</td></tr>
            </tbody>
          </table>
          <p className="mt-2 text-[9.5pt] italic">Terbilang: <span className="capitalize">{terbilang(po.total)}</span></p>
          {po.catatan && <p className="mt-2 text-[9.5pt]">Catatan: {po.catatan}</p>}
          <ol className="mt-3 list-decimal pl-5 text-[8.5pt]">
            <li>Mohon cantumkan nomor PO pada surat jalan & faktur.</li>
            <li>Obat/BMHP wajib mencantumkan nomor batch & tanggal kedaluwarsa; sisa umur simpan minimal sesuai kesepakatan.</li>
            <li>Barang yang tidak sesuai spesifikasi akan dikembalikan (retur).</li>
          </ol>
          <Signature role="Pejabat Pengadaan" name={po.penerbit_nama} date={po.diterbitkan_at ?? po.tanggal} city={settings?.dokumen.kota_ttd} />
        </>
      )}
    </PrintDocument>
  );
}
