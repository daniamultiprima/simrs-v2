"use client";

/**
 * CETAK BUKTI PEMBAYARAN UTANG PEMASOK — A5 lanskap: no. utang/faktur, pemasok, rekening sumber, nominal +
 * terbilang, sisa utang setelah pembayaran ini, baris jurnal, tanda tangan dibuat · disetujui · penerima.
 * Satu voucher (jurnal) bisa melunasi beberapa utang (bayar kolektif / pakai uang muka / pencairan giro) →
 * rincian utang dicetak dan nominal = total voucher.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { rupiah, tanggal, tanggalJam, terbilang } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { useBagianFn } from "@/components/print/format-dokumen";
import { TtdKolom } from "@/features/dokumen/ttd";

type BayarHutang = {
  id: number;
  tanggal: string;
  jumlah: number;
  referensi: string | null;
  no_hutang: string;
  pemasok: string;
  no_faktur: string | null;
  tanggal_hutang: string;
  nominal_hutang: number;
  sisa: number;
  keterangan_hutang: string | null;
  rekening_nama: string | null;
  no_kolektif: string | null;
  keterangan_kolektif: string | null;
  no_uang_muka: string | null;
  giro_no_warkat: string | null;
  giro_jenis: string | null;
  giro_bank: string | null;
  batal: number;
  alasan_batal: string | null;
  total_voucher: number;
  rincian: { id: number; no_hutang: string; no_faktur: string | null; tanggal_hutang: string; jatuh_tempo: string; nominal_hutang: number; sisa: number; jumlah: number }[];
  nama_bank: string | null;
  no_rekening: string | null;
  no_jurnal: string | null;
  jurnal_status: string | null;
  dibuat_nama: string | null;
  created_at: string;
  baris: { akun_kode: string; akun_nama: string; debit: number; kredit: number }[];
  persetujuan: { no_pengajuan: string; disetujui_nama: string | null } | null;
};

export function CetakBayarHutang({ id }: { id: number }) {
  const { data: d, isLoading, error } = useQuery({ queryKey: ["akuntansi", "bayar-hutang", id], queryFn: () => api.get<BayarHutang>(`/akuntansi/hutang/pembayaran/${id}`) });
  const bagian = useBagianFn();
  return (
    <PrintDocument title="BUKTI PEMBAYARAN UTANG" nomor={d ? d.no_kolektif ?? d.no_jurnal ?? undefined : undefined} loading={isLoading} error={error ? errorMessage(error) : null}>
      {d && (() => {
        const banyak = d.rincian.length > 1;
        const total = banyak ? d.total_voucher : d.jumlah;
        const sumber = d.no_uang_muka
          ? `Uang muka ${d.no_uang_muka} (tanpa kas keluar)`
          : [d.rekening_nama, [d.nama_bank, d.no_rekening].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
        return (
        <div className="space-y-3 text-[10pt]">
          {d.jurnal_status === "DIBATALKAN" && <p className="rounded border-2 border-red-600 py-1 text-center font-extrabold text-red-600">DIBATALKAN — jurnal {d.no_jurnal} sudah dibalik{d.alasan_batal ? ` (${d.alasan_batal})` : ""}</p>}
          <table className="w-full">
            <tbody>
              {(
                [
                  ["Tanggal bayar", tanggal(d.tanggal)],
                  ["Dibayarkan kepada", d.pemasok],
                  ...(banyak ? [] : [["Untuk utang", `${d.no_hutang}${d.no_faktur ? ` · faktur ${d.no_faktur}` : ""} · ${tanggal(d.tanggal_hutang)} · ${rupiah(d.nominal_hutang)}`]]),
                  [d.no_uang_muka ? "Dibayar dengan" : "Dari rekening", sumber],
                  ...(d.giro_no_warkat ? [["Warkat", `${d.giro_jenis === "CEK" ? "Cek" : "Bilyet giro"} ${d.giro_no_warkat}${d.giro_bank ? ` · ${d.giro_bank}` : ""}`]] : []),
                  ...(d.no_kolektif && d.keterangan_kolektif ? [["Keterangan", d.keterangan_kolektif]] : []),
                  ...(d.referensi ? [["No. referensi", d.referensi]] : []),
                  ...(!banyak && d.keterangan_hutang ? [["Keterangan", d.keterangan_hutang]] : []),
                  ...(d.persetujuan ? [["Persetujuan", d.persetujuan.no_pengajuan]] : []),
                ] as [string, string][]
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
              <p className="font-semibold capitalize italic">{terbilang(total)}</p>
            </div>
            <div className="flex items-center border-y-2 border-black px-4 text-[14pt] font-extrabold tabular">{rupiah(total)}</div>
          </div>
          {banyak ? (
            <table className="w-full border-collapse text-[8.5pt]">
              <thead>
                <tr className="border-y border-black">
                  <th className="py-0.5 text-left font-semibold">No. utang</th>
                  <th className="py-0.5 text-left font-semibold">Faktur</th>
                  <th className="py-0.5 text-left font-semibold">Jatuh tempo</th>
                  <th className="w-28 py-0.5 text-right font-semibold">Nilai utang</th>
                  <th className="w-28 py-0.5 text-right font-semibold">Dibayar</th>
                  <th className="w-28 py-0.5 text-right font-semibold">Sisa kini</th>
                </tr>
              </thead>
              <tbody>
                {d.rincian.map((r) => (
                  <tr key={r.id}>
                    <td className="py-0.5">{r.no_hutang}</td>
                    <td className="py-0.5">{r.no_faktur ?? "-"}</td>
                    <td className="py-0.5">{tanggal(r.jatuh_tempo)}</td>
                    <td className="py-0.5 text-right tabular">{rupiah(r.nominal_hutang)}</td>
                    <td className="py-0.5 text-right tabular">{rupiah(r.jumlah)}</td>
                    <td className="py-0.5 text-right tabular">{rupiah(r.sisa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-[8.5pt]">Sisa utang {d.no_hutang} saat ini: <b>{rupiah(d.sisa)}</b></p>
          )}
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
                    <td className="py-0.5">{b.akun_kode} {b.akun_nama}</td>
                    <td className="py-0.5 text-right tabular">{Number(b.debit) ? rupiah(b.debit) : ""}</td>
                    <td className="py-0.5 text-right tabular">{Number(b.kredit) ? rupiah(b.kredit) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="grid grid-cols-3 gap-2 pt-1">
            <TtdKolom role="Dibuat oleh" name={d.dibuat_nama} date={d.tanggal} />
            <TtdKolom role="Disetujui" name={d.persetujuan?.disetujui_nama ?? null} />
            <TtdKolom role="Penerima (pemasok)" name={d.pemasok} />
          </div>
          <p className="text-right text-[7.5pt] text-black/60">Dicatat {tanggalJam(d.created_at)} · dicetak {tanggalJam(new Date())}</p>
        </div>
        );
      })()}
    </PrintDocument>
  );
}
