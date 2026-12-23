"use client";

/** BUKU BESAR — mutasi per akun dengan saldo berjalan. */
import { useState } from "react";
import { BookOpen } from "lucide-react";
import { errorMessage } from "@/lib/api";
import { tanggalSingkat } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { EmptyState, ErrorState, Spinner, Alert } from "@/components/ui/feedback";
import { Field } from "@/components/ui/field";
import { useAkt } from "./api";
import { AkunCombobox, ExportPrint, LABEL_SUMBER, PeriodeFilter, presetPeriode, Rp, rupiahAkt } from "./components";
import { JurnalDetailDrawer } from "./jurnal-page";

type BukuBesar = {
  akun: { id: number; kode: string; nama: string; saldo_normal: "D" | "K" };
  saldo_awal: number;
  total_debit: number;
  total_kredit: number;
  saldo_akhir: number;
  terpotong: boolean;
  baris: { jurnal_id: number; no_jurnal: string; tanggal: string; sumber: string; jurnal_ket: string; keterangan: string | null; unit_nama: string | null; debit: number; kredit: number; saldo: number }[];
};

export function BukuBesarPage() {
  const awal = presetPeriode("bulan");
  const [s, setS] = useUrlState({ akun: "", dari: awal.dari, sampai: awal.sampai });
  const [detail, setDetail] = useState<number | null>(null);
  const akunId = Number(s.akun) || null;
  const { data, isLoading, error, refetch } = useAkt<BukuBesar>("/laporan/buku-besar", { akun_id: akunId, dari: s.dari, sampai: s.sampai }, { enabled: Boolean(akunId) });

  return (
    <>
      <PageHeader
        title="Buku Besar"
        description="Rincian mutasi & saldo berjalan per akun. Klik baris untuk melihat jurnalnya."
        actions={
          data && (
            <ExportPrint
              filename={`buku-besar-${data.akun.kode}-${s.dari}-${s.sampai}`}
              sheets={() => [{ name: data.akun.kode, title: `Buku Besar ${data.akun.kode} ${data.akun.nama}`, subtitle: `${s.dari} s.d. ${s.sampai} · saldo awal ${rupiahAkt(data.saldo_awal)}`, columns: [{ header: "Tanggal", key: "tanggal", format: "date" }, { header: "No. Jurnal", key: "no_jurnal" }, { header: "Keterangan", key: "jurnal_ket", width: 50 }, { header: "Debit", key: "debit", format: "rupiah" }, { header: "Kredit", key: "kredit", format: "rupiah" }, { header: "Saldo", key: "saldo", format: "rupiah" }], rows: data.baris }]}
              printHref={`/cetak/akuntansi/buku-besar?akun_id=${akunId}&dari=${s.dari}&sampai=${s.sampai}`}
            />
          )
        }
      />
      <Card padded={false}>
        <div className="flex flex-wrap items-end gap-3 border-b border-border p-4">
          <Field label="Akun" className="w-full sm:w-96">
            <AkunCombobox value={akunId} onChange={(v) => setS({ akun: v ? String(v) : "" })} />
          </Field>
          <PeriodeFilter dari={s.dari} sampai={s.sampai} onChange={(v) => setS(v)} />
        </div>
        {!akunId ? (
          <EmptyState icon={<BookOpen />} title="Pilih akun" description="Pilih akun untuk menampilkan buku besarnya." />
        ) : isLoading ? (
          <Spinner />
        ) : error || !data ? (
          <ErrorState message={errorMessage(error)} onRetry={refetch} />
        ) : (
          <div className="overflow-x-auto p-4">
            {data.terpotong && <Alert tone="warning" className="mb-3">Ditampilkan 5.000 baris pertama — persempit rentang tanggal.</Alert>}
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b border-border text-xs uppercase text-muted">
                <tr><th className="py-2 text-left">Tanggal</th><th className="text-left">No. jurnal</th><th className="text-left">Keterangan</th><th className="text-right">Debit</th><th className="text-right">Kredit</th><th className="text-right">Saldo</th></tr>
              </thead>
              <tbody>
                <tr className="border-b border-border bg-surface-2/60 font-semibold">
                  <td className="py-2" colSpan={5}>Saldo awal per {tanggalSingkat(s.dari)}</td>
                  <td className="text-right"><Rp v={data.saldo_awal} /></td>
                </tr>
                {data.baris.map((b, i) => (
                  <tr key={`${b.jurnal_id}-${i}`} className="cursor-pointer border-b border-border/60 hover:bg-primary-50/60 dark:hover:bg-primary-900/10" onClick={() => setDetail(b.jurnal_id)}>
                    <td className="py-1.5 whitespace-nowrap">{tanggalSingkat(b.tanggal)}</td>
                    <td className="tabular">{b.no_jurnal}</td>
                    <td><span className="line-clamp-1">{b.keterangan || b.jurnal_ket}</span><span className="text-xs text-muted">{LABEL_SUMBER[b.sumber] ?? b.sumber}{b.unit_nama ? ` · ${b.unit_nama}` : ""}</span></td>
                    <td className="text-right">{b.debit ? <Rp v={b.debit} /> : ""}</td>
                    <td className="text-right">{b.kredit ? <Rp v={b.kredit} /> : ""}</td>
                    <td className="text-right"><Rp v={b.saldo} /></td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t-2 border-border font-bold">
                <tr><td colSpan={3} className="py-2 text-right text-xs uppercase text-muted">Total mutasi / saldo akhir</td><td className="text-right"><Rp v={data.total_debit} /></td><td className="text-right"><Rp v={data.total_kredit} /></td><td className="text-right"><Rp v={data.saldo_akhir} /></td></tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
      <JurnalDetailDrawer id={detail} onOpenChange={(o) => !o && setDetail(null)} />
    </>
  );
}
