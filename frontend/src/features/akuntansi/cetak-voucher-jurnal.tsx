"use client";

/**
 * CETAK VOUCHER JURNAL (bukti memorial) — A5 lanskap: nomor, tanggal, jenis/sumber, uraian, baris akun
 * debit/kredit + unit/penjamin, total seimbang, terbilang, tanda tangan dibuat · diperiksa · disetujui.
 * Jurnal DRAFT/DIAJUKAN/DITOLAK/DIBATALKAN diberi cap status agar tidak dipakai sebagai bukti final.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { rupiah, tanggal, tanggalJam, terbilang } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";

type Voucher = {
  id: number;
  no_jurnal: string;
  tanggal: string;
  jenis: string;
  sumber: string;
  keterangan: string;
  total: number;
  status: "DRAFT" | "DIAJUKAN" | "POSTED" | "DITOLAK" | "DIBATALKAN";
  dibuat_nama: string | null;
  disetujui_nama: string | null;
  disetujui_at: string | null;
  asal_no: string | null;
  alasan_batal: string | null;
  created_at: string;
  baris: { akun_kode: string; akun_nama: string; debit: number; kredit: number; keterangan: string | null; unit_nama: string | null; penjamin_nama: string | null }[];
};

const CAP: Partial<Record<Voucher["status"], string>> = {
  DRAFT: "DRAF — BELUM DIPOSTING",
  DIAJUKAN: "MENUNGGU PERSETUJUAN",
  DITOLAK: "DITOLAK",
  DIBATALKAN: "DIBATALKAN (sudah dibalik)",
};

export function CetakVoucherJurnal({ id }: { id: number }) {
  const { data: j, isLoading, error } = useQuery({ queryKey: ["akuntansi", "voucher-jurnal", id], queryFn: () => api.get<Voucher>(`/akuntansi/jurnal/${id}`) });
  const totalD = j?.baris.reduce((a, b) => a + Number(b.debit), 0) ?? 0;
  const totalK = j?.baris.reduce((a, b) => a + Number(b.kredit), 0) ?? 0;
  return (
    <PrintDocument title="VOUCHER JURNAL" nomor={j?.no_jurnal} loading={isLoading} error={error ? errorMessage(error) : null}>
      {j && (
        <div className="space-y-3 text-[10pt]">
          {CAP[j.status] && <p className="rounded border-2 border-red-600 py-1 text-center font-extrabold text-red-600">{CAP[j.status]}{j.alasan_batal ? ` — ${j.alasan_batal}` : ""}</p>}
          <table className="w-full">
            <tbody>
              {(
                [
                  ["Tanggal", tanggal(j.tanggal)],
                  ["Jenis / sumber", `${j.jenis} · ${j.sumber}`],
                  ["Uraian", j.keterangan],
                  ...(j.asal_no ? [["Membalik jurnal", j.asal_no]] : []),
                ] as [string, string][]
              ).map(([k, v]) => (
                <tr key={k} className="align-top">
                  <td className="w-32 py-0.5">{k}</td>
                  <td className="w-3 py-0.5">:</td>
                  <td className="py-0.5 font-semibold">{v || "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="w-full border-collapse text-[9pt]">
            <thead>
              <tr className="border-y border-black">
                <th className="w-24 py-0.5 text-left font-semibold">Kode</th>
                <th className="py-0.5 text-left font-semibold">Akun / keterangan</th>
                <th className="w-32 py-0.5 text-right font-semibold">Debit</th>
                <th className="w-32 py-0.5 text-right font-semibold">Kredit</th>
              </tr>
            </thead>
            <tbody>
              {j.baris.map((b, i) => (
                <tr key={i} className="align-top">
                  <td className="py-0.5 tabular">{b.akun_kode}</td>
                  <td className="py-0.5">
                    {b.akun_nama}
                    {(b.keterangan || b.unit_nama || b.penjamin_nama) && <span className="block text-[8pt] text-black/70">{[b.keterangan, b.unit_nama, b.penjamin_nama].filter(Boolean).join(" · ")}</span>}
                  </td>
                  <td className="py-0.5 text-right tabular">{Number(b.debit) ? rupiah(b.debit) : ""}</td>
                  <td className="py-0.5 text-right tabular">{Number(b.kredit) ? rupiah(b.kredit) : ""}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-y border-black font-bold">
                <td colSpan={2} className="py-0.5">JUMLAH</td>
                <td className="py-0.5 text-right tabular">{rupiah(totalD)}</td>
                <td className="py-0.5 text-right tabular">{rupiah(totalK)}</td>
              </tr>
            </tfoot>
          </table>
          <p className="text-[9pt] italic">Terbilang: <span className="capitalize">{terbilang(totalD)}</span></p>
          <div className="grid grid-cols-3 gap-2 pt-1">
            <TtdKolom role="Dibuat oleh" name={j.dibuat_nama} date={j.tanggal} />
            <TtdKolom role="Diperiksa" />
            <TtdKolom role="Disetujui" name={j.status === "POSTED" ? j.disetujui_nama : null} />
          </div>
          <p className="text-right text-[7.5pt] text-black/60">Dibuat {tanggalJam(j.created_at)}{j.disetujui_at ? ` · diposting ${tanggalJam(j.disetujui_at)}` : ""} · dicetak {tanggalJam(new Date())}</p>
        </div>
      )}
    </PrintDocument>
  );
}
