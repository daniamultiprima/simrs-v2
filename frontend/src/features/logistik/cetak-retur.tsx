"use client";

/**
 * CETAK NOTA RETUR PEMBELIAN — A4: pemasok, referensi penerimaan/PO/faktur, alasan, barang & batch yang
 * dikembalikan, nilai (mengurangi utang faktur), tanda tangan dibuat · mengetahui · diterima pemasok.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah, tanggal, tanggalJam, terbilang } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";

type Retur = {
  id: number;
  no_retur: string;
  tanggal: string;
  alasan: string | null;
  subtotal: number;
  ppn: number;
  total: number;
  pemasok_nama: string;
  pemasok_alamat: string | null;
  no_penerimaan: string;
  tanggal_penerimaan: string;
  no_po: string;
  no_faktur: string | null;
  gudang_nama: string;
  dibuat_nama: string | null;
  created_at: string;
  items: { id: number; kode: string; nama: string; satuan: string; qty: number; no_batch: string | null; expired_at: string | null; harga_net: number }[];
};

const sel = "border border-black/50 px-2 py-1";

export function CetakReturPemasok({ id }: { id: number }) {
  const { data: r, isLoading, error } = useQuery({ queryKey: ["logistik", "cetak-retur", id], queryFn: () => api.get<Retur>(`/logistik/retur/${id}`) });
  return (
    <PrintDocument title="NOTA RETUR PEMBELIAN" nomor={r?.no_retur} loading={isLoading} error={error ? errorMessage(error) : null}>
      {r && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-6 text-[10pt]">
            <div>
              <p className="font-bold">Kepada:</p>
              <p className="font-semibold">{r.pemasok_nama}</p>
              {r.pemasok_alamat && <p>{r.pemasok_alamat}</p>}
            </div>
            <table className="ml-auto">
              <tbody>
                <tr><td className="pr-3">Tanggal retur</td><td>: {tanggal(r.tanggal)}</td></tr>
                <tr><td className="pr-3">Ref. penerimaan</td><td>: {r.no_penerimaan} · {tanggal(r.tanggal_penerimaan)}</td></tr>
                <tr><td className="pr-3">No. PO</td><td>: {r.no_po}</td></tr>
                {r.no_faktur && <tr><td className="pr-3">No. faktur</td><td>: {r.no_faktur}</td></tr>}
                <tr><td className="pr-3">Dari gudang</td><td>: {r.gudang_nama}</td></tr>
              </tbody>
            </table>
          </div>
          {r.alasan && <p className="mb-2 text-[10pt]">Alasan retur: <b>{r.alasan}</b></p>}
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="bg-black/5">
                {["No", "Kode", "Nama barang", "No. batch", "Kedaluwarsa", "Jumlah", "Satuan", "Harga net", "Nilai"].map((h) => <th key={h} className={`${sel} text-left`}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {r.items.map((i, n) => (
                <tr key={i.id}>
                  <td className={sel}>{n + 1}</td>
                  <td className={sel}>{i.kode}</td>
                  <td className={sel}>{i.nama}</td>
                  <td className={sel}>{i.no_batch || "-"}</td>
                  <td className={sel}>{i.expired_at ? tanggal(i.expired_at) : "-"}</td>
                  <td className={`${sel} text-right`}>{angka(i.qty, 2)}</td>
                  <td className={sel}>{i.satuan}</td>
                  <td className={`${sel} text-right`}>{rupiah(i.harga_net)}</td>
                  <td className={`${sel} text-right`}>{rupiah(Number(i.qty) * Number(i.harga_net))}</td>
                </tr>
              ))}
              <tr><td colSpan={8} className={`${sel} text-right`}>DPP</td><td className={`${sel} text-right`}>{rupiah(r.subtotal)}</td></tr>
              <tr><td colSpan={8} className={`${sel} text-right`}>PPN</td><td className={`${sel} text-right`}>{rupiah(r.ppn)}</td></tr>
              <tr className="font-bold"><td colSpan={8} className={`${sel} text-right`}>TOTAL RETUR</td><td className={`${sel} text-right`}>{rupiah(r.total)}</td></tr>
            </tbody>
          </table>
          <p className="mt-2 text-[9.5pt] italic">Terbilang: <span className="capitalize">{terbilang(r.total)}</span></p>
          <p className="mt-2 text-[8.5pt]">Nilai retur ini mengurangi tagihan/utang atas faktur terkait (nota kredit). Mohon diterbitkan nota kredit / faktur pengganti.</p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <TtdKolom role="Dibuat oleh" name={r.dibuat_nama} date={r.tanggal} />
            <TtdKolom role="Mengetahui" />
            <TtdKolom role="Diterima (pemasok)" />
          </div>
          <p className="mt-2 text-right text-[7.5pt] text-black/60">Dicatat {tanggalJam(r.created_at)} · dicetak {tanggalJam(new Date())}</p>
        </>
      )}
    </PrintDocument>
  );
}
