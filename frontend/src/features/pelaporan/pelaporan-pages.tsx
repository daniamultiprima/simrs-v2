"use client";

/**
 * PELAPORAN RL (SIRS Online) — katalog & halaman laporan.
 * Data disusun otomatis dari pelayanan; petugas memilih periode lalu
 * mengekspor Excel untuk diunggah/diinput ke SIRS Kemenkes.
 */
import Link from "next/link";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { toast } from "sonner";
import { ArrowLeft, Download, FileSpreadsheet, Info, Printer } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka } from "@/lib/format";
import { useAuth } from "@/hooks/use-auth";
import { useUrlState } from "@/hooks/use-url-state";
import { exportExcel } from "@/lib/export-excel";
import { downloadFromApi } from "@/lib/download";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Field } from "@/components/ui/field";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Alert, ErrorState, Spinner } from "@/components/ui/feedback";
import { GayaKertas } from "@/components/print/format-dokumen";

type Col = { key: string; label: string; type: "text" | "number" | "percent" };
type Tabel = { judul: string; columns: Col[]; rows: Record<string, unknown>[] };
type Laporan = { kode: string; judul: string; periode: { dari: string; sampai: string; hari: number; label: string }; tables: Tabel[]; catatan: string[] };
type Katalog = { kode: string; judul: string; kelompok: string };

const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

export function PelaporanIndex() {
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["pelaporan", "katalog"], queryFn: () => api.get<Katalog[]>("/pelaporan/rl"), staleTime: Infinity });
  if (isLoading) return <Spinner />;
  if (error || !data) return <ErrorState message={errorMessage(error)} onRetry={refetch} />;
  const groups = [...new Set(data.map((d) => d.kelompok))];
  return (
    <>
      <PageHeader title="Pelaporan RL (SIRS)" description="Laporan rutin rumah sakit ke Kemenkes, disusun otomatis dari data pelayanan (Permenkes 6/2026 Ps. 74)." />
      <div className="space-y-6">
        {groups.map((g) => (
          <section key={g}>
            <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-subtle">{g}</h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {data
                .filter((d) => d.kelompok === g)
                .map((d) => (
                  <Link key={d.kode} href={`/pelaporan/${encodeURIComponent(d.kode)}`}>
                    <Card className="flex h-full items-start gap-3 transition-colors hover:border-primary-300">
                      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-700 dark:text-primary-300">
                        <FileSpreadsheet className="size-5" />
                      </div>
                      <div>
                        <p className="font-bold">{d.kode.replace("RL", "RL ")}</p>
                        <p className="text-sm text-muted">{d.judul.split("—")[1]?.trim() ?? d.judul}</p>
                      </div>
                    </Card>
                  </Link>
                ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}

function fmt(v: unknown, type: Col["type"]) {
  if (v === null || v === undefined || v === "") return "-";
  if (type === "number") return angka(Number(v), 2);
  if (type === "percent") return `${angka(Number(v), 2)}%`;
  return String(v);
}

export function PelaporanPage({ kode }: { kode: string }) {
  const { can } = useAuth();
  const now = new Date();
  const [s, set] = useUrlState({ tahun: String(now.getFullYear()), bulan: String(now.getMonth() + 1) });
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["pelaporan", kode, s.tahun, s.bulan],
    queryFn: () => api.get<Laporan>(`/pelaporan/rl/${encodeURIComponent(kode)}`, { tahun: s.tahun, bulan: s.bulan || undefined }),
    placeholderData: keepPreviousData,
  });
  const tahunOpts = Array.from({ length: 6 }, (_, i) => now.getFullYear() - i).map((t) => ({ value: String(t), label: String(t) }));

  const unduhExcel = async () => {
    if (!data) return;
    try {
      await exportExcel({
        filename: `${data.kode.replace(".", "_")}_${data.periode.label.replace(/\s+/g, "_")}`,
        sheets: data.tables.map((t, i) => ({
          name: `${i + 1}. ${t.judul}`.slice(0, 31),
          title: data.judul,
          subtitle: `${data.periode.label} — ${t.judul}`,
          columns: t.columns.map((c) => ({ header: c.label, key: c.key, width: c.type === "text" ? 28 : 12, format: c.type === "percent" ? "number" : c.type })),
          rows: t.rows,
          // Formulir RL sudah memuat baris TOTAL/induk sendiri → jangan dijumlah ulang.
          tanpaTotal: true,
        })),
      });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <>
      <GayaKertas kode="pelaporan-rl" />
      <div className="no-print">
        <Link href="/pelaporan" className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
          <ArrowLeft className="size-4" /> Pelaporan RL
        </Link>
      </div>
      <PageHeader
        title={data?.judul ?? kode}
        description={data ? `Periode ${data.periode.label} (${data.periode.hari} hari)` : undefined}
        actions={
          <div className="no-print flex flex-wrap items-end gap-2">
            <Field label="Tahun">
              <Select value={s.tahun} onChange={(e) => set({ tahun: e.target.value })} options={tahunOpts} className="w-28" />
            </Field>
            <Field label="Bulan">
              <Select value={s.bulan} onChange={(e) => set({ bulan: e.target.value })} className="w-40">
                <option value="">Setahun penuh</option>
                {BULAN.map((b, i) => (
                  <option key={b} value={String(i + 1)}>
                    {b}
                  </option>
                ))}
              </Select>
            </Field>
            <Button variant="outline" icon={<Printer />} onClick={() => window.print()} disabled={!data}>
              Cetak
            </Button>
            {can("pelaporan.ekspor") && (
              <>
                {/* Unduh lewat fetch (sesi diperbarui otomatis) — tautan biasa menyimpan JSON 401 bila token habis. */}
                <Button
                  variant="outline"
                  icon={<Download />}
                  disabled={!data}
                  onClick={() => downloadFromApi(`/pelaporan/rl/${encodeURIComponent(kode)}`, { tahun: s.tahun, bulan: s.bulan || undefined, format: "csv" }, `${kode}-${s.tahun}.csv`).catch((e) => toast.error(errorMessage(e)))}
                >
                  CSV
                </Button>
                <Button icon={<FileSpreadsheet />} onClick={unduhExcel} disabled={!data}>
                  Excel
                </Button>
              </>
            )}
          </div>
        }
      />
      {isLoading ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorState message={errorMessage(error)} onRetry={refetch} />
      ) : (
        <div className={isFetching ? "space-y-5 opacity-60" : "space-y-5"}>
          {data.tables.map((t) => {
            const columns: Column<Record<string, unknown>>[] = t.columns.map((c) => ({
              key: c.key,
              header: c.label,
              align: c.type === "text" ? "left" : "right",
              className: c.type === "text" ? undefined : "tabular whitespace-nowrap",
              cell: (r) => fmt(r[c.key], c.type),
            }));
            return (
              // Tabel pendek tidak terbelah; tabel RL panjang boleh berlanjut ke halaman berikutnya.
              <Card key={t.judul} padded={false} className={t.rows.length <= 15 ? "avoid-break" : undefined}>
                <p className="border-b border-border px-4 py-3 text-sm font-bold">{t.judul}</p>
                <DataTable
                  columns={columns}
                  rows={t.rows.map((r, i): Record<string, unknown> => ({ ...r, __i: i }))}
                  rowKey={(r) => r.__i as number}
                  // Baris TOTAL & baris induk/judul kelompok (RL 3.6, 3.7, 3.13, ...) ditebalkan.
                  rowClassName={(r) => (/\bTOTAL\b/.test(String(r[t.columns[0].key] ?? "")) || r.induk ? "font-bold bg-surface-2/60" : undefined)}
                />
              </Card>
            );
          })}
          {data.catatan.length > 0 && (
            <Alert tone="info" title="Catatan perhitungan">
              <ul className="list-disc space-y-0.5 pl-4">
                {data.catatan.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </Alert>
          )}
          <p className="flex items-center gap-1.5 text-xs text-subtle">
            <Info className="size-3.5" /> Periksa kembali angka sebelum dilaporkan; data mengikuti pencatatan di SIMRS.
          </p>
        </div>
      )}
    </>
  );
}
