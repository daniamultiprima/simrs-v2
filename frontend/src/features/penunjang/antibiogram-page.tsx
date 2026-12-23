"use client";

/**
 * ANTIBIOGRAM KUMULATIF — persentase isolat sensitif (%S) per organisme × antibiotik.
 * Mengikuti prinsip CLSI M39: hanya isolat pertama per pasien per organisme dalam
 * periode; sel dengan n < 30 ditandai "terbatas" (interpretasi hati-hati).
 * Dipakai tim PPI/PPRA untuk menyusun panduan antibiotik empiris.
 */
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { toast } from "sonner";
import { ArrowLeft, Download, Info } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/cn";
import { angka, tanggal, toInputDate } from "@/lib/format";
import { exportExcel } from "@/lib/export-excel";
import { useUrlState } from "@/hooks/use-url-state";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";

type Sel = { n: number; s: number; i: number; r: number; persen_s: number | null; terbatas: boolean } | null;
type Antibiogram = {
  dari: string;
  sampai: string;
  antibiotik: { id: number; kode: string; nama: string }[];
  organisme: { organisme: string; jumlah_isolat: number; sel: Record<string, Sel> }[];
  total_isolat: number;
};

const SPESIMEN = ["Darah", "Urin", "Sputum", "Pus", "Swab luka", "Feses", "Cairan otak", "Cairan pleura", "Ujung kateter", "Lainnya"];

/** Warna sel: ≥90% hijau, 70–89% kuning, <70% merah (konvensi umum antibiogram). */
function warna(p: number | null) {
  if (p === null) return "";
  if (p >= 90) return "bg-success-soft text-success";
  if (p >= 70) return "bg-warning-soft text-warning";
  return "bg-danger-soft text-danger";
}

function awalTahun() {
  const d = new Date();
  return toInputDate(new Date(d.getFullYear(), 0, 1));
}

export function AntibiogramPage() {
  const [f, setF] = useUrlState({ dari: awalTahun(), sampai: toInputDate(), spesimen: "" });
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["antibiogram", f],
    queryFn: ({ signal }) => api.get<Antibiogram>("/penunjang/antibiogram", { dari: f.dari, sampai: f.sampai, spesimen: f.spesimen || undefined }, signal),
    enabled: Boolean(f.dari && f.sampai),
  });

  const unduh = async () => {
    if (!data) return;
    try {
      await exportExcel({
        filename: `antibiogram-${data.dari}-${data.sampai}`,
        sheets: [
          {
            name: "Antibiogram",
            title: "ANTIBIOGRAM KUMULATIF (% SENSITIF)",
            subtitle: `Periode ${tanggal(data.dari)} – ${tanggal(data.sampai)}${f.spesimen ? ` · Spesimen ${f.spesimen}` : ""} · Isolat pertama per pasien · * n < 30`,
            columns: [
              { header: "Organisme", key: "organisme", width: 30 },
              { header: "Jumlah isolat", key: "jumlah_isolat", width: 12, format: "number" },
              ...data.antibiotik.map((a) => ({ header: a.kode, key: a.kode, width: 8 })),
            ],
            rows: data.organisme.map((o) => ({
              organisme: o.organisme,
              jumlah_isolat: o.jumlah_isolat,
              ...Object.fromEntries(data.antibiotik.map((a) => {
                const c = o.sel[a.kode];
                return [a.kode, c && c.persen_s !== null ? `${c.persen_s}${c.terbatas ? "*" : ""}` : ""];
              })),
            })),
          },
        ],
      });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Antibiogram Kumulatif"
        description="Persentase isolat sensitif per organisme & antibiotik — dasar panduan terapi empiris (PPRA)."
        breadcrumb={
          <Link href="/mikrobiologi" className="inline-flex items-center gap-1 hover:text-fg">
            <ArrowLeft className="size-3.5" /> Mikrobiologi
          </Link>
        }
        actions={
          <Button variant="outline" icon={<Download />} onClick={unduh} disabled={!data?.organisme.length}>
            Unduh Excel
          </Button>
        }
      />

      <Card>
        <div className="flex flex-wrap items-end gap-4">
          <Field label="Dari" className="w-44">
            <Input type="date" value={f.dari} max={f.sampai} onChange={(e) => setF({ dari: e.target.value })} />
          </Field>
          <Field label="Sampai" className="w-44">
            <Input type="date" value={f.sampai} min={f.dari} onChange={(e) => setF({ sampai: e.target.value })} />
          </Field>
          <Field label="Spesimen" className="w-52">
            <Select value={f.spesimen} onChange={(e) => setF({ spesimen: e.target.value })} placeholder="Semua spesimen" options={SPESIMEN.map((s) => ({ value: s, label: s }))} />
          </Field>
          {data && (
            <p className="ml-auto pb-2 text-sm text-muted">
              <b className="text-fg">{angka(data.total_isolat)}</b> isolat · {data.organisme.length} organisme
            </p>
          )}
        </div>
      </Card>

      <Alert tone="info" title="Cara membaca">
        <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-1">
          <span><Info className="mr-1 inline size-3.5" />Angka = % isolat sensitif (S / (S+I+R)).</span>
          <span><span className="rounded bg-success-soft px-1.5 text-success">≥ 90%</span> baik</span>
          <span><span className="rounded bg-warning-soft px-1.5 text-warning">70–89%</span> hati-hati</span>
          <span><span className="rounded bg-danger-soft px-1.5 text-danger">&lt; 70%</span> hindari empiris</span>
          <span>* = n &lt; 30 isolat (data terbatas)</span>
        </span>
      </Alert>

      <Card padded={false}>
        {isLoading ? (
          <div className="space-y-2 p-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={errorMessage(error)} onRetry={() => refetch()} />
        ) : !data?.organisme.length ? (
          <EmptyState title="Belum ada isolat" description="Tidak ada hasil kultur tervalidasi dengan uji sensitivitas pada periode ini." className="py-16" />
        ) : (
          <div className="scrollbar-thin overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th className="sticky left-0 z-10 border-b border-border bg-surface-2 px-4 py-3 text-left text-xs font-semibold text-muted">Organisme</th>
                  <th className="border-b border-border bg-surface-2 px-3 py-3 text-right text-xs font-semibold text-muted">n</th>
                  {data.antibiotik.map((a) => (
                    <th key={a.id} title={a.nama} className="border-b border-border bg-surface-2 px-2 py-3 text-center text-xs font-semibold text-muted">
                      {a.kode}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.organisme.map((o) => (
                  <tr key={o.organisme} className="hover:bg-surface-2/50">
                    <td className="sticky left-0 border-b border-border bg-surface px-4 py-2 font-medium italic">{o.organisme}</td>
                    <td className="tabular border-b border-border px-3 py-2 text-right">{o.jumlah_isolat}</td>
                    {data.antibiotik.map((a) => {
                      const c = o.sel[a.kode];
                      return (
                        <td key={a.id} className="border-b border-border px-1 py-1 text-center">
                          {c && c.persen_s !== null ? (
                            <span
                              title={`${a.nama}: S ${c.s} · I ${c.i} · R ${c.r} (n=${c.n})`}
                              className={cn("tabular inline-block min-w-11 rounded-md px-1.5 py-1 text-xs font-semibold", warna(c.persen_s), c.terbatas && "opacity-70")}
                            >
                              {c.persen_s}
                              {c.terbatas && "*"}
                            </span>
                          ) : (
                            <span className="text-subtle">·</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
