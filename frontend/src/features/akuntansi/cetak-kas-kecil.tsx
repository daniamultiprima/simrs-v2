"use client";

/**
 * CETAK REKAP PENGISIAN KEMBALI KAS KECIL (SPJ kas kecil) — daftar bon yang diganti, rekap per akun, jumlah
 * pengisian (dana tetap − saldo buku), selisih bila jumlah bon ≠ jumlah pengisian, tanda tangan pemegang · penyetuju.
 */
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { rupiah, tanggal, tanggalJam, terbilang } from "@/lib/format";
import { PrintDocument } from "@/components/print/print-layout";
import { TtdKolom } from "@/features/dokumen/ttd";

type Rekap = {
  id: number; no_pengisian: string; tanggal: string; status: string; kas_kecil_nama: string; rekening_nama: string; sumber_nama: string;
  sumber_bank: string | null; sumber_no_rekening: string | null; dana_tetap: number; saldo_buku: number; jumlah_bukti: number; total_bukti: number; jumlah_isi: number;
  catatan: string | null; catatan_review: string | null; diajukan_nama: string | null; diputus_nama: string | null; pemegang_nama: string | null;
  no_transfer: string | null; no_jurnal_transfer: string | null; jurnal_transfer_status: string | null; created_at: string;
  bon: { id: number; no_bukti: string; tanggal: string; jumlah: number; keterangan: string; pihak: string | null; referensi: string | null; akun_kode: string; akun_nama: string; unit_nama: string | null; jurnal_status: string | null }[];
  per_akun: { akun: string; jumlah: number }[];
};

export function CetakKasKecil({ id }: { id: number }) {
  const { data: d, isLoading, error } = useQuery({ queryKey: ["akuntansi", "kas-kecil-pengisian", id], queryFn: () => api.get<Rekap>(`/akuntansi/kas-kecil/pengisian/${id}`) });
  const selisih = d ? Math.round(Number(d.jumlah_isi) * 100) - Math.round(Number(d.total_bukti) * 100) : 0;
  return (
    <PrintDocument title="REKAP PENGISIAN KEMBALI KAS KECIL" nomor={d?.no_pengisian} loading={isLoading} error={error ? errorMessage(error) : null}>
      {d && (
        <div className="space-y-3 text-[9.5pt]">
          {d.status !== "DISETUJUI" && <p className="rounded border-2 border-black/70 py-1 text-center font-extrabold">STATUS: {d.status}{d.catatan_review ? ` — ${d.catatan_review}` : ""}</p>}
          <table className="w-full">
            <tbody>
              {(
                [
                  ["Kas kecil", `${d.kas_kecil_nama} (${d.rekening_nama})`],
                  ["Tanggal", tanggal(d.tanggal)],
                  ["Dana tetap", rupiah(d.dana_tetap)],
                  ["Saldo buku", rupiah(d.saldo_buku)],
                  ["Diisi dari", [d.sumber_nama, [d.sumber_bank, d.sumber_no_rekening].filter(Boolean).join(" ")].filter(Boolean).join(" · ")],
                  ...(d.no_transfer ? [["Bukti transfer", `${d.no_transfer}${d.no_jurnal_transfer ? ` · jurnal ${d.no_jurnal_transfer}` : ""}${d.jurnal_transfer_status === "DIBATALKAN" ? " (DIBATALKAN)" : ""}`]] : []),
                  ...(d.catatan ? [["Catatan", d.catatan]] : []),
                ] as [string, string][]
              ).map(([k, v]) => (
                <tr key={k}><td className="w-32 py-0.5">{k}</td><td className="w-3">:</td><td className="py-0.5 font-semibold">{v}</td></tr>
              ))}
            </tbody>
          </table>
          <table className="w-full border-collapse text-[8.5pt]">
            <thead>
              <tr className="border-y border-black">
                <th className="py-0.5 text-left font-semibold">No.</th><th className="text-left font-semibold">Bon</th><th className="text-left font-semibold">Tanggal</th>
                <th className="text-left font-semibold">Keperluan</th><th className="text-left font-semibold">Akun</th><th className="w-28 text-right font-semibold">Jumlah</th>
              </tr>
            </thead>
            <tbody>
              {d.bon.map((b, i) => (
                <tr key={b.id} className={b.jurnal_status !== "POSTED" ? "line-through" : ""}>
                  <td className="py-0.5">{i + 1}</td><td>{b.no_bukti}{b.referensi ? ` / ${b.referensi}` : ""}</td><td>{tanggal(b.tanggal)}</td>
                  <td>{b.keterangan}{b.pihak ? ` — ${b.pihak}` : ""}</td><td>{b.akun_kode}{b.unit_nama ? ` · ${b.unit_nama}` : ""}</td><td className="text-right tabular">{rupiah(b.jumlah)}</td>
                </tr>
              ))}
              {d.bon.length === 0 && <tr><td colSpan={6} className="py-1 text-center">Tidak ada bon (pengisian awal / koreksi saldo).</td></tr>}
            </tbody>
            <tfoot>
              <tr className="border-t border-black font-semibold"><td colSpan={5} className="py-0.5">Total {d.jumlah_bukti} bon</td><td className="text-right tabular">{rupiah(d.total_bukti)}</td></tr>
            </tfoot>
          </table>
          {d.per_akun.length > 0 && (
            <table className="w-2/3 border-collapse text-[8.5pt]">
              <thead><tr className="border-y border-black"><th className="py-0.5 text-left font-semibold">Rekap per akun</th><th className="w-28 text-right font-semibold">Jumlah</th></tr></thead>
              <tbody>{d.per_akun.map((a) => <tr key={a.akun}><td className="py-0.5">{a.akun}</td><td className="text-right tabular">{rupiah(a.jumlah)}</td></tr>)}</tbody>
            </table>
          )}
          <div className="flex items-stretch gap-4">
            <div className="flex-1 rounded border border-black/60 px-3 py-1.5"><p className="text-[8pt]">Jumlah pengisian (terbilang):</p><p className="font-semibold capitalize italic">{terbilang(Number(d.jumlah_isi))}</p></div>
            <div className="flex items-center border-y-2 border-black px-4 text-[13pt] font-extrabold tabular">{rupiah(d.jumlah_isi)}</div>
          </div>
          {selisih !== 0 && <p className="text-[8.5pt]">Catatan: jumlah pengisian berbeda {rupiah(selisih / 100)} dari total bon (selisih opname, kas masuk/keluar lain, atau pengisian awal).</p>}
          <div className="grid grid-cols-3 gap-2 pt-1">
            <TtdKolom role="Pemegang kas kecil" name={d.pemegang_nama ?? d.diajukan_nama} date={d.tanggal} />
            <TtdKolom role="Diajukan" name={d.diajukan_nama} />
            <TtdKolom role="Disetujui" name={d.status === "DISETUJUI" ? d.diputus_nama : null} />
          </div>
          <p className="text-right text-[7.5pt] text-black/60">Diajukan {tanggalJam(d.created_at)} · dicetak {tanggalJam(new Date())}</p>
        </div>
      )}
    </PrintDocument>
  );
}
