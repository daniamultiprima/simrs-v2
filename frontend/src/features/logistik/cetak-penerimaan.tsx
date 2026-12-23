"use client";

/**
 * CETAK BUKTI PENERIMAAN BARANG (GRN / BAPB) — A4: PO, pemasok, surat jalan & faktur, rincian barang dengan
 * batch & kedaluwarsa, nilai (bagian "harga" bisa disembunyikan untuk salinan gudang), tanda tangan
 * pengirim · penerima gudang · mengetahui.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah, tanggal, tanggalJam } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { useBagianFn } from "@/components/print/format-dokumen";
import { TtdKolom } from "@/features/dokumen/ttd";

type Penerimaan = {
  id: number;
  no_penerimaan: string;
  tanggal: string;
  no_surat_jalan: string | null;
  catatan: string | null;
  subtotal: number;
  ppn: number;
  total: number;
  pemasok_nama: string;
  gudang_nama: string;
  no_po: string;
  no_faktur: string | null;
  tanggal_faktur: string | null;
  jatuh_tempo: string | null;
  penerima_nama: string | null;
  created_at: string;
  items: { id: number; kode: string; nama: string; satuan: string; qty: number; qty_retur: number; no_batch: string | null; expired_at: string | null; harga_net: number; subtotal: number }[];
  retur: { id: number; no_retur: string; tanggal: string; total: number }[];
};

const sel = "border border-black/50 px-2 py-1";

export function CetakPenerimaanBarang({ id }: { id: number }) {
  const { data: g, isLoading, error } = useQuery({ queryKey: ["logistik", "cetak-penerimaan", id], queryFn: () => api.get<Penerimaan>(`/logistik/penerimaan/${id}`) });
  const bagian = useBagianFn();
  const harga = bagian("harga");
  return (
    <PrintDocument title="BUKTI PENERIMAAN BARANG" nomor={g?.no_penerimaan} loading={isLoading} error={error ? errorMessage(error) : null}>
      {g && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-6 text-[10pt]">
            <table>
              <tbody>
                <tr><td className="pr-3">Pemasok</td><td>: <b>{g.pemasok_nama}</b></td></tr>
                <tr><td className="pr-3">No. PO</td><td>: {g.no_po}</td></tr>
                <tr><td className="pr-3">No. surat jalan</td><td>: {g.no_surat_jalan || "-"}</td></tr>
                {g.no_faktur && <tr><td className="pr-3">No. faktur</td><td>: {g.no_faktur}{g.tanggal_faktur ? ` · ${tanggal(g.tanggal_faktur)}` : ""}</td></tr>}
              </tbody>
            </table>
            <table className="ml-auto">
              <tbody>
                <tr><td className="pr-3">Tanggal terima</td><td>: {tanggal(g.tanggal)}</td></tr>
                <tr><td className="pr-3">Gudang</td><td>: {g.gudang_nama}</td></tr>
                {g.jatuh_tempo && <tr><td className="pr-3">Jatuh tempo</td><td>: {tanggal(g.jatuh_tempo)}</td></tr>}
              </tbody>
            </table>
          </div>
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="bg-black/5">
                {["No", "Kode", "Nama barang", "No. batch", "Kedaluwarsa", "Jumlah", "Satuan", ...(harga ? ["Harga net", "Subtotal"] : [])].map((h) => <th key={h} className={`${sel} text-left`}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {g.items.map((i, n) => (
                <tr key={i.id}>
                  <td className={sel}>{n + 1}</td>
                  <td className={sel}>{i.kode}</td>
                  <td className={sel}>{i.nama}{Number(i.qty_retur) > 0 && <span className="block text-[8pt] text-black/70">diretur {angka(i.qty_retur, 2)}</span>}</td>
                  <td className={sel}>{i.no_batch || "-"}</td>
                  <td className={sel}>{i.expired_at ? tanggal(i.expired_at) : "-"}</td>
                  <td className={`${sel} text-right`}>{angka(i.qty, 2)}</td>
                  <td className={sel}>{i.satuan}</td>
                  {harga && <td className={`${sel} text-right`}>{rupiah(i.harga_net)}</td>}
                  {harga && <td className={`${sel} text-right`}>{rupiah(i.subtotal)}</td>}
                </tr>
              ))}
              {harga && (
                <>
                  <tr><td colSpan={8} className={`${sel} text-right`}>DPP</td><td className={`${sel} text-right`}>{rupiah(g.subtotal)}</td></tr>
                  <tr><td colSpan={8} className={`${sel} text-right`}>PPN</td><td className={`${sel} text-right`}>{rupiah(g.ppn)}</td></tr>
                  <tr className="font-bold"><td colSpan={8} className={`${sel} text-right`}>TOTAL</td><td className={`${sel} text-right`}>{rupiah(g.total)}</td></tr>
                </>
              )}
            </tbody>
          </table>
          {g.retur.length > 0 && <p className="mt-2 text-[9pt]">Retur: {g.retur.map((r) => `${r.no_retur} (${tanggal(r.tanggal)}${harga ? `, ${rupiah(r.total)}` : ""})`).join("; ")}</p>}
          {g.catatan && <p className="mt-2 text-[9pt]">Catatan: {g.catatan}</p>}
          <p className="mt-2 text-[8.5pt]">Barang di atas telah diterima dan diperiksa jumlah, nomor batch, dan tanggal kedaluwarsanya sesuai surat jalan.</p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <TtdKolom role="Pengirim (pemasok)" />
            <TtdKolom role="Penerima / petugas gudang" name={g.penerima_nama} date={g.tanggal} />
            <TtdKolom role="Mengetahui" />
          </div>
          <p className="mt-2 text-right text-[7.5pt] text-black/60">Dicatat {tanggalJam(g.created_at)} · dicetak {tanggalJam(new Date())}</p>
        </>
      )}
    </PrintDocument>
  );
}
