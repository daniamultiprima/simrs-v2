"use client";

/**
 * CETAK LAPORAN KEUANGAN — memakai PrintDocument (kop surat dinamis RS).
 * /cetak/akuntansi/<jenis>?dari=&sampai=&per=&banding=&tahun=&akun_id=&format=
 */
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, errorMessage } from "@/lib/api";
import { tanggal } from "@/lib/format";
import { PrintDocument, Signature, useAllSettings } from "@/components/print/print-layout";
import { arusKasRows, labaRugiRows, OPINI, posisiRows, type ArusKas, type LabaRugi, type NeracaSaldo, type PerubahanEkuitas, type Posisi } from "./laporan-data";
import { rupiahAkt, type StatementRow } from "./components";

const fmt = (n: number) => (n < 0 ? `(${rupiahAkt(-n)})` : rupiahAkt(n));

function Tabel({ rows, banding, labelKini, labelBanding }: { rows: StatementRow[]; banding?: boolean; labelKini?: string; labelBanding?: string }) {
  return (
    <table className="w-full border-collapse text-[9.5pt]">
      <thead>
        <tr className="border-y border-black">
          <th className="py-1 text-left">Uraian</th>
          <th className="w-36 py-1 text-right">{labelKini ?? "Jumlah"}</th>
          {banding && <th className="w-36 py-1 text-right">{labelBanding}</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className={r.subtotal ? "border-t border-black/50 font-bold" : r.is_header ? "font-semibold" : ""}>
            <td className="py-0.5" style={{ paddingLeft: (r.depth ?? 0) * 12 }}>{r.kode ? `${r.kode}  ` : ""}{r.nama}</td>
            <td className="text-right tabular">{r.is_header && !r.subtotal && r.nilai === 0 ? "" : fmt(r.nilai)}</td>
            {banding && <td className="text-right tabular">{r.is_header && !r.subtotal && !r.banding ? "" : fmt(r.banding ?? 0)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TandaTangan() {
  const { data } = useAllSettings();
  return <Signature role="Direktur" name={data?.rumah_sakit.direktur} nip={data?.rumah_sakit.no_induk_direktur || undefined} city={data?.dokumen.kota_ttd} />;
}

export function CetakLaporan({ jenis }: { jenis: string }) {
  const sp = useSearchParams();
  const p = Object.fromEntries(sp.entries());
  const path: Record<string, string> = {
    "posisi-keuangan": "/laporan/posisi-keuangan",
    "laba-rugi": "/laporan/laba-rugi",
    "perubahan-ekuitas": "/laporan/perubahan-ekuitas",
    "arus-kas": "/laporan/arus-kas",
    "neraca-saldo": "/laporan/neraca-saldo",
    "buku-besar": "/laporan/buku-besar",
    "paket-tahunan": `/laporan/paket-tahunan/${p.tahun}`,
  };
  const { data, isLoading, error } = useQuery({
    queryKey: ["cetak-akuntansi", jenis, p],
    queryFn: () => api.get<Record<string, unknown>>(`/akuntansi${path[jenis]}`, p),
    enabled: Boolean(path[jenis]),
  });
  const periode = p.dari && p.sampai ? `${tanggal(p.dari)} – ${tanggal(p.sampai)}` : p.per ? `Per ${tanggal(p.per)}` : "";
  const judul: Record<string, string> = {
    "posisi-keuangan": "Laporan Posisi Keuangan",
    "laba-rugi": "Laporan Laba Rugi dan Penghasilan Komprehensif Lain",
    "perubahan-ekuitas": "Laporan Perubahan Ekuitas",
    "arus-kas": "Laporan Arus Kas",
    "neraca-saldo": "Neraca Saldo",
    "buku-besar": "Buku Besar",
    "paket-tahunan": `Laporan Keuangan Tahun ${p.tahun}`,
  };
  const err = !path[jenis] ? "Jenis laporan tidak dikenal" : error ? errorMessage(error) : null;

  let isi: React.ReactNode = null;
  if (data) {
    if (jenis === "posisi-keuangan") {
      const d = data as unknown as { kini: Posisi; banding: Posisi };
      isi = <Tabel rows={posisiRows(d.kini, d.banding)} banding labelKini={tanggal(d.kini.per)} labelBanding={tanggal(d.banding.per)} />;
    } else if (jenis === "laba-rugi") {
      const d = data as unknown as { kini: LabaRugi; banding: LabaRugi | null };
      isi = <Tabel rows={labaRugiRows(d.kini, d.banding)} banding={Boolean(d.banding)} labelKini="Periode ini" labelBanding="Pembanding" />;
    } else if (jenis === "arus-kas") isi = <Tabel rows={arusKasRows(data as unknown as ArusKas)} />;
    else if (jenis === "perubahan-ekuitas") {
      const d = data as unknown as PerubahanEkuitas;
      isi = (
        <table className="w-full text-[9.5pt]">
          <thead><tr className="border-y border-black"><th className="py-1 text-left">Uraian</th><th className="text-right">Modal</th><th className="text-right">Saldo laba</th><th className="text-right">PKL</th><th className="text-right">Total</th></tr></thead>
          <tbody>{d.baris.map((b) => <tr key={b.uraian} className={b.akhir ? "border-t border-black font-bold" : ""}><td className="py-0.5">{b.uraian}</td><td className="text-right">{fmt(b.modal)}</td><td className="text-right">{fmt(b.saldo_laba)}</td><td className="text-right">{fmt(b.pkl)}</td><td className="text-right">{fmt(b.total)}</td></tr>)}</tbody>
        </table>
      );
    } else if (jenis === "neraca-saldo") {
      const d = data as unknown as NeracaSaldo;
      isi = (
        <table className="w-full text-[8.5pt]">
          <thead><tr className="border-y border-black"><th className="py-1 text-left">Akun</th><th className="text-right">Saldo awal D</th><th className="text-right">K</th><th className="text-right">Mutasi D</th><th className="text-right">K</th><th className="text-right">Saldo akhir D</th><th className="text-right">K</th></tr></thead>
          <tbody>{d.rows.map((r) => <tr key={r.akun_id}><td className="py-0.5">{r.kode} {r.nama}</td>{(["awal_debit", "awal_kredit", "mutasi_debit", "mutasi_kredit", "akhir_debit", "akhir_kredit"] as const).map((k) => <td key={k} className="text-right">{r[k] ? fmt(r[k]) : ""}</td>)}</tr>)}</tbody>
          <tfoot><tr className="border-t border-black font-bold"><td className="py-1">Total</td>{(["awal_debit", "awal_kredit", "mutasi_debit", "mutasi_kredit", "akhir_debit", "akhir_kredit"] as const).map((k) => <td key={k} className="text-right">{fmt(d.total[k])}</td>)}</tr></tfoot>
        </table>
      );
    } else if (jenis === "buku-besar") {
      const d = data as unknown as { akun: { kode: string; nama: string }; saldo_awal: number; saldo_akhir: number; baris: { no_jurnal: string; tanggal: string; jurnal_ket: string; keterangan: string | null; debit: number; kredit: number; saldo: number }[] };
      isi = (
        <>
          <p className="mb-2 font-semibold">{d.akun.kode} — {d.akun.nama}</p>
          <table className="w-full text-[8.5pt]">
            <thead><tr className="border-y border-black"><th className="py-1 text-left">Tanggal</th><th className="text-left">No.</th><th className="text-left">Keterangan</th><th className="text-right">Debit</th><th className="text-right">Kredit</th><th className="text-right">Saldo</th></tr></thead>
            <tbody>
              <tr><td colSpan={5} className="py-0.5 font-semibold">Saldo awal</td><td className="text-right">{fmt(d.saldo_awal)}</td></tr>
              {d.baris.map((b, i) => <tr key={i}><td className="py-0.5">{b.tanggal}</td><td>{b.no_jurnal}</td><td>{b.keterangan || b.jurnal_ket}</td><td className="text-right">{b.debit ? fmt(b.debit) : ""}</td><td className="text-right">{b.kredit ? fmt(b.kredit) : ""}</td><td className="text-right">{fmt(b.saldo)}</td></tr>)}
              <tr className="border-t border-black font-bold"><td colSpan={5} className="py-1">Saldo akhir</td><td className="text-right">{fmt(d.saldo_akhir)}</td></tr>
            </tbody>
          </table>
        </>
      );
    } else if (jenis === "paket-tahunan") {
      const d = data as unknown as { tahun: number; auditor: Record<string, string>; posisi: Posisi; posisi_lalu: Posisi; laba_rugi: LabaRugi; laba_rugi_lalu: LabaRugi; arus_kas: ArusKas };
      isi = (
        <div className="space-y-6">
          <table className="text-[9.5pt]"><tbody>
            <tr><td className="pr-4">Kantor Akuntan Publik</td><td>: {d.auditor.nama_kap || "-"}</td></tr>
            <tr><td className="pr-4">Akuntan publik</td><td>: {d.auditor.akuntan_publik || "-"}</td></tr>
            <tr><td className="pr-4">Opini</td><td>: {OPINI[d.auditor.opini ?? "BELUM_DIAUDIT"]}</td></tr>
            <tr><td className="pr-4">No. / tgl laporan audit</td><td>: {d.auditor.no_laporan_audit || "-"} {d.auditor.tanggal_laporan_audit ? `/ ${tanggal(d.auditor.tanggal_laporan_audit)}` : ""}</td></tr>
          </tbody></table>
          <section className="avoid-break"><h2 className="mb-1 font-bold">I. Laporan Posisi Keuangan per 31 Desember {d.tahun}</h2><Tabel rows={posisiRows(d.posisi, d.posisi_lalu)} banding labelKini={String(d.tahun)} labelBanding={String(d.tahun - 1)} /></section>
          <section className="avoid-break"><h2 className="mb-1 font-bold">II. Laporan Laba Rugi & Penghasilan Komprehensif Lain</h2><Tabel rows={labaRugiRows(d.laba_rugi, d.laba_rugi_lalu)} banding labelKini={String(d.tahun)} labelBanding={String(d.tahun - 1)} /></section>
          <section className="avoid-break"><h2 className="mb-1 font-bold">III. Laporan Arus Kas</h2><Tabel rows={arusKasRows(d.arus_kas)} /></section>
        </div>
      );
    }
  }

  return (
    <PrintDocument title={judul[jenis] ?? "Laporan"} subtitle={periode} loading={isLoading} error={err}>
      {isi}
      {data && jenis !== "buku-besar" && <TandaTangan />}
    </PrintDocument>
  );
}
