"use client";

/**
 * CETAK BUKTI KAS — BKM (kas masuk) · BKK (kas keluar) · TRF (transfer antar rekening, termasuk setoran
 * shift kasir ke bank). A5 lanskap: nomor, tanggal, pihak, uraian, nominal + terbilang, baris jurnal,
 * empat kolom tanda tangan (dibuat · diperiksa · disetujui · penerima/penyetor).
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { rupiah, tanggal, tanggalJam, terbilang } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { useBagianFn } from "@/components/print/format-dokumen";
import { TtdKolom } from "@/features/dokumen/ttd";

type BuktiKas = {
  id: number;
  no_bukti: string;
  tanggal: string;
  jenis: "MASUK" | "KELUAR" | "TRANSFER";
  jumlah: number;
  keterangan: string;
  pihak: string | null;
  referensi: string | null;
  rekening_nama: string;
  rekening_jenis: "KAS" | "BANK";
  nama_bank: string | null;
  no_rekening: string | null;
  rekening_tujuan_nama: string | null;
  tujuan_nama_bank: string | null;
  tujuan_no_rekening: string | null;
  akun_lawan_kode: string | null;
  akun_lawan_nama: string | null;
  unit_nama: string | null;
  no_jurnal: string | null;
  jurnal_status: string | null;
  dibuat_nama: string | null;
  created_at: string;
  no_shift: string | null;
  baris: { akun_kode: string; akun_nama: string; debit: number; kredit: number; keterangan: string | null }[];
};

const JUDUL = { MASUK: "BUKTI KAS MASUK", KELUAR: "BUKTI KAS KELUAR", TRANSFER: "BUKTI TRANSFER KAS" } as const;
const rek = (nama: string | null, bank: string | null, no: string | null) => [nama, [bank, no].filter(Boolean).join(" ")].filter(Boolean).join(" · ");

export function CetakBuktiKas({ id }: { id: number }) {
  const { data: d, isLoading, error } = useQuery({ queryKey: ["akuntansi", "bukti-kas", id], queryFn: () => api.get<BuktiKas>(`/akuntansi/kas/${id}`) });
  const bagian = useBagianFn();
  const pihakLabel = d?.jenis === "MASUK" ? "Diterima dari" : d?.jenis === "KELUAR" ? "Dibayarkan kepada" : "Disetor oleh";
  return (
    <PrintDocument title={d ? JUDUL[d.jenis] : "BUKTI KAS"} nomor={d?.no_bukti} loading={isLoading} error={error ? errorMessage(error) : null}>
      {d && (
        <div className="space-y-3 text-[10pt]">
          {d.jurnal_status === "DIBATALKAN" && <p className="rounded border-2 border-red-600 py-1 text-center font-extrabold text-red-600">DIBATALKAN — jurnal {d.no_jurnal} sudah dibalik</p>}
          <table className="w-full">
            <tbody>
              {(
                [
                  ["Tanggal", tanggal(d.tanggal)],
                  [d.jenis === "TRANSFER" ? "Dari rekening" : d.jenis === "MASUK" ? "Masuk ke" : "Keluar dari", rek(d.rekening_nama, d.nama_bank, d.no_rekening)],
                  ...(d.jenis === "TRANSFER" ? [["Ke rekening", rek(d.rekening_tujuan_nama, d.tujuan_nama_bank, d.tujuan_no_rekening)]] : [["Akun", `${d.akun_lawan_kode ?? ""} ${d.akun_lawan_nama ?? ""}`.trim()]]),
                  [pihakLabel, d.pihak],
                  ["Uraian", d.keterangan],
                  ...(d.referensi ? [["No. referensi", d.referensi]] : []),
                  ...(d.unit_nama ? [["Unit", d.unit_nama]] : []),
                  ...(d.no_shift ? [["Shift kasir", d.no_shift]] : []),
                ] as [string, string | null][]
              ).map(([k, v]) => (
                <tr key={k} className="align-top">
                  <td className="w-36 py-0.5">{k}</td>
                  <td className="w-3 py-0.5">:</td>
                  <td className="py-0.5 font-semibold">{v || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-stretch gap-4">
            <div className="flex-1 rounded border border-black/60 px-3 py-1.5">
              <p className="text-[8pt]">Terbilang:</p>
              <p className="font-semibold capitalize italic">{terbilang(d.jumlah)}</p>
            </div>
            <div className="flex items-center border-y-2 border-black px-4 text-[14pt] font-extrabold tabular">{rupiah(d.jumlah)}</div>
          </div>
          {bagian("jurnal") && d.baris.length > 0 && (
            <table className="w-full border-collapse text-[8.5pt]">
              <thead>
                <tr className="border-y border-black">
                  <th className="py-0.5 text-left font-semibold">Akun</th>
                  <th className="w-32 py-0.5 text-right font-semibold">Debit</th>
                  <th className="w-32 py-0.5 text-right font-semibold">Kredit</th>
                </tr>
              </thead>
              <tbody>
                {d.baris.map((b, i) => (
                  <tr key={i}>
                    <td className="py-0.5">
                      {b.akun_kode} {b.akun_nama}
                    </td>
                    <td className="py-0.5 text-right tabular">{b.debit ? rupiah(b.debit) : ""}</td>
                    <td className="py-0.5 text-right tabular">{b.kredit ? rupiah(b.kredit) : ""}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-black text-[8pt] text-black/70">
                  <td className="py-0.5">No. jurnal {d.no_jurnal ?? "-"}</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          )}
          <div className="grid grid-cols-4 gap-2 pt-1">
            <TtdKolom role="Dibuat oleh" name={d.dibuat_nama} date={d.tanggal} />
            <TtdKolom role="Diperiksa" />
            <TtdKolom role="Disetujui" />
            <TtdKolom role="Penerima / Penyetor" name={d.pihak} />
          </div>
          <p className="text-right text-[7.5pt] text-black/60">Dicatat {tanggalJam(d.created_at)} · dicetak {tanggalJam(new Date())}</p>
        </div>
      )}
    </PrintDocument>
  );
}
