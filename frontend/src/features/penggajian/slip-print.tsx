"use client";

/**
 * CETAK SLIP GAJI — satu slip (/cetak/slip-gaji/[id]) atau semua slip satu
 * periode (/cetak/slip-gaji-periode/[id], satu slip per halaman).
 * Bersifat rahasia: hanya petugas gaji atau pegawai pemilik slip yang bisa membuka.
 */
import { useQueries, useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah, tanggal, terbilang } from "@/lib/format";
import { PrintDocument, useAllSettings } from "@/components/print/print-layout";
import { NAMA_BULAN } from "../sdm/labels";

type Slip = {
  id: number; nama: string; nip: string; unit_nama: string | null; jabatan_nama: string | null; ptkp: string; kategori_ter: string;
  tahun: number; bulan: number; tanggal_bayar: string; total_pendapatan: number; total_potongan: number; neto: number;
  bpjs_kes_perusahaan: number; jht_perusahaan: number; jp_perusahaan: number; jkk: number; jkm: number; bruto_pajak: number; metode_pph: string; tarif_ter: number;
  bank_nama: string | null; bank_rekening: string | null;
  items: { id: number; nama: string; jenis: string; nominal: number; keterangan: string | null }[];
};

function IsiSlip({ s, rs }: { s: Slip; rs: string }) {
  const pend = s.items.filter((i) => i.jenis === "PENDAPATAN");
  const pot = s.items.filter((i) => i.jenis === "POTONGAN");
  const tabel = (rows: Slip["items"], total: number, judul: string) => (
    <table className="w-full text-[9.5pt]">
      <thead><tr><th className="border-b border-black/50 pb-1 text-left" colSpan={2}>{judul}</th></tr></thead>
      <tbody>
        {rows.map((i) => <tr key={i.id}><td className="py-0.5 pr-2">{i.nama}</td><td className="py-0.5 text-right tabular">{rupiah(i.nominal)}</td></tr>)}
        <tr className="font-bold"><td className="border-t border-black/50 pt-1">Jumlah</td><td className="border-t border-black/50 pt-1 text-right tabular">{rupiah(total)}</td></tr>
      </tbody>
    </table>
  );
  return (
    <div className="text-[10pt]">
      <table className="mb-4 w-full text-[9.5pt]">
        <tbody>
          {/* Titik dua di kolom sendiri → nilai panjang (jabatan/unit) terbungkus rata kiri. */}
          <tr className="align-top"><td className="w-28">Nama</td><td className="w-3">:</td><td><b>{s.nama}</b></td><td className="w-20">Periode</td><td className="w-3">:</td><td className="w-36">{NAMA_BULAN[s.bulan - 1]} {s.tahun}</td></tr>
          <tr className="align-top"><td>NIP</td><td>:</td><td>{s.nip}</td><td>Dibayar</td><td>:</td><td>{tanggal(s.tanggal_bayar)}</td></tr>
          <tr className="align-top"><td>Jabatan / Unit</td><td>:</td><td>{[s.jabatan_nama, s.unit_nama].filter(Boolean).join(" / ") || "-"}</td><td>PTKP</td><td>:</td><td>{s.ptkp} (TER {s.kategori_ter})</td></tr>
        </tbody>
      </table>
      {/* items-start: tanpa ini tabel potongan (baris lebih sedikit) meregang setinggi tabel
          pendapatan → jarak antarbaris melebar tidak wajar. */}
      <div className="grid grid-cols-2 items-start gap-6">
        {tabel(pend, s.total_pendapatan, "PENDAPATAN")}
        {tabel(pot, s.total_potongan, "POTONGAN")}
      </div>
      <div className="mt-4 rounded border border-black/60 px-3 py-2">
        <p className="flex justify-between text-[11pt] font-extrabold"><span>GAJI DITERIMA</span><span className="tabular">{rupiah(s.neto)}</span></p>
        <p className="text-[8.5pt] italic">Terbilang: <span className="capitalize">{terbilang(s.neto)}</span></p>
        {s.bank_nama && <p className="text-[8.5pt]">Ditransfer ke {s.bank_nama} {s.bank_rekening}</p>}
      </div>
      <p className="mt-3 text-[8pt] leading-snug">
        Iuran dibayar {rs} (tidak memotong gaji): BPJS Kesehatan {rupiah(s.bpjs_kes_perusahaan)}, JHT {rupiah(s.jht_perusahaan)}, JP {rupiah(s.jp_perusahaan)}, JKK {rupiah(s.jkk)}, JKM {rupiah(s.jkm)}.
        Dasar PPh 21: {rupiah(s.bruto_pajak)} — {s.metode_pph === "TER" ? `tarif efektif ${angka(s.tarif_ter, 2)}%` : "perhitungan setahun (Pasal 17)"}.
      </p>
      <p className="mt-2 text-[7.5pt] text-black/60">Dokumen ini dicetak oleh sistem dan bersifat rahasia.</p>
    </div>
  );
}

export function SlipPrint({ id }: { id: number }) {
  const settings = useAllSettings();
  const { data, isLoading, error } = useQuery({ queryKey: ["slip-print", id], queryFn: () => api.get<Slip>(`/penggajian/slip/${id}`) });
  return (
    <PrintDocument title="SLIP GAJI" subtitle={data ? `${NAMA_BULAN[data.bulan - 1]} ${data.tahun}` : undefined} loading={isLoading} error={error ? errorMessage(error) : null} width="210mm">
      {data && <IsiSlip s={data} rs={settings.data?.rumah_sakit.nama ?? "rumah sakit"} />}
    </PrintDocument>
  );
}

export function SlipPeriodePrint({ periodeId }: { periodeId: number }) {
  const settings = useAllSettings();
  const periode = useQuery({ queryKey: ["slip-periode", periodeId], queryFn: () => api.get<{ nama: string; slip: { id: number }[] }>(`/penggajian/periode/${periodeId}`) });
  const slips = useQueries({ queries: (periode.data?.slip ?? []).map((s) => ({ queryKey: ["slip-print", s.id], queryFn: () => api.get<Slip>(`/penggajian/slip/${s.id}`) })) });
  const loading = periode.isLoading || slips.some((q) => q.isLoading);
  return (
    <PrintDocument title="SLIP GAJI" subtitle={periode.data?.nama} loading={loading} error={periode.error ? errorMessage(periode.error) : null} width="210mm">
      {slips.map((q, i) =>
        q.data ? (
          <div key={q.data.id} style={{ breakAfter: i < slips.length - 1 ? "page" : undefined }} className={i > 0 ? "mt-10 border-t-2 border-dashed border-black/30 pt-8 print:mt-0 print:border-0 print:pt-0" : ""}>
            <IsiSlip s={q.data} rs={settings.data?.rumah_sakit.nama ?? "rumah sakit"} />
          </div>
        ) : null,
      )}
    </PrintDocument>
  );
}
