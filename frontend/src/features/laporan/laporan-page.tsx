"use client";

/**
 * HALAMAN LAPORAN GENERIK — semua laporan backend berbentuk sama
 * ({ columns, rows, summary, chart }), jadi satu halaman ini melayani semuanya:
 * filter periode → grafik (jika ada) → ringkasan → tabel → Cetak / Ekspor CSV.
 */
import { exportExcel } from "@/lib/export-excel";
import { downloadFromApi } from "@/lib/download";
import { toast } from "sonner";
import Link from "next/link";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { ArrowLeft, Download, FileSpreadsheet, Printer } from "lucide-react";
import { api, errorMessage } from "@/lib/api";
import { angka, rupiah, tanggal, tanggalJam, toInputDate } from "@/lib/format";
import { useUrlState } from "@/hooks/use-url-state";
import { useAuth } from "@/hooks/use-auth";
import { useBranding } from "@/components/providers/branding";
import type { Option } from "@/lib/types";
import { Card, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { DataTable, type Column } from "@/components/ui/data-table";
import { EmptyState, ErrorState } from "@/components/ui/feedback";
import { HBarChart, TrendChart } from "@/features/dashboard/charts-lazy";
import { LAPORAN } from "./catalog";
import { GayaKertas } from "@/components/print/format-dokumen";

type Col = { key: string; label: string; type: "text" | "number" | "money" | "percent" | "date" };
type Report = {
  judul: string;
  periode: { dari: string; sampai: string; hari: number };
  columns: Col[];
  rows: Record<string, unknown>[];
  summary?: Record<string, unknown>;
  chart?: { type: "line" | "bar" | "hbar"; x: string; y: string };
  /** true = kolom rupiah dihapus server (pembaca tanpa izin laporan.keuangan). */
  nilai_disembunyikan?: boolean;
};

function fmt(v: unknown, type: Col["type"]) {
  if (v === null || v === undefined || v === "") return "-";
  if (type === "money") return rupiah(Number(v));
  if (type === "number") return angka(Number(v), 2);
  if (type === "percent") return `${angka(Number(v), 1)}%`;
  if (type === "date") return String(v).length > 10 ? tanggalJam(String(v)) : tanggal(String(v));
  return String(v);
}

const SUMMARY_LABEL: Record<string, string> = {
  total: "Total",
  baru: "Pasien baru",
  lama: "Pasien lama",
  laki: "Laki-laki",
  perempuan: "Perempuan",
  bruto: "Pendapatan bruto",
  kas_masuk: "Kas masuk",
  kurang_48_jam: "Meninggal < 48 jam",
  lebih_48_jam: "Meninggal ≥ 48 jam",
  tempat_tidur: "Tempat tidur",
  hari_periode: "Hari periode",
  hari_perawatan: "Hari perawatan",
  pasien_keluar: "Pasien keluar",
  lama_dirawat: "Total lama dirawat",
  mati: "Pasien mati",
  mati_48_jam: "Mati ≥ 48 jam",
  jenis_item: "Jenis item",
  total_nilai: "Total nilai",
  total_jasa: "Total jasa pelayanan",
  total_pemeriksaan: "Total pemeriksaan",
  jumlah: "Jumlah pasien",
  rata_los: "Rata-rata LOS (hari)",
  nomor_urut_rm: "Nomor urut RM terakhir",
  no_rm_terbesar: "No. RM terbesar",
  total_pasien: "Total pasien terdaftar",
};
const MONEY_KEYS = new Set(["bruto", "kas_masuk", "total_nilai", "total_jasa"]);
/** Ringkasan berbentuk objek { label: jumlah } yang ditampilkan sebagai rincian. */
const SUMMARY_RINCIAN: Record<string, string> = { per_cara_pulang: "Per cara pulang" };

export function LaporanPage({ nama }: { nama: string }) {
  const def = LAPORAN.find((l) => l.key === nama);
  const { can } = useAuth();
  const { rumah_sakit } = useBranding();
  const today = toInputDate();
  const firstOfMonth = `${today.slice(0, 8)}01`;
  const groupFilter = def?.filters.find((f) => f.type === "group");
  const unitFilter = def?.filters.find((f) => f.type === "unit");
  const [s, set] = useUrlState({ dari: firstOfMonth, sampai: today, group: groupFilter && groupFilter.type === "group" ? groupFilter.options[0].value : "", jenis: "", limit: "10", unit_id: "" });

  const params = {
    dari: s.dari,
    sampai: s.sampai,
    group: groupFilter ? s.group : undefined,
    jenis: def?.filters.some((f) => f.type === "jenis") ? s.jenis || undefined : undefined,
    limit: def?.filters.some((f) => f.type === "limit") ? s.limit : undefined,
    unit_id: unitFilter ? s.unit_id || undefined : undefined,
  };

  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["laporan", nama, params],
    queryFn: ({ signal }) => api.get<Report>(`/laporan/${nama}`, params, signal),
    enabled: Boolean(def),
    placeholderData: keepPreviousData,
  });

  const { data: units } = useQuery({
    queryKey: ["laporan-unit", unitFilter?.type === "unit" ? unitFilter.jenis : ""],
    queryFn: () => api.get<Option<number>[]>("/master/unit/options", { jenis: unitFilter?.type === "unit" ? unitFilter.jenis : undefined }),
    enabled: Boolean(unitFilter),
    staleTime: 5 * 60_000,
  });

  if (!def) return <EmptyState title="Laporan tidak ditemukan" action={<Link href="/laporan"><Button variant="outline">Kembali</Button></Link>} />;

  const columns: Column<Record<string, unknown>>[] = (data?.columns ?? []).map((c) => ({
    key: c.key,
    header: c.label,
    align: c.type === "text" || c.type === "date" ? "left" : "right",
    className: c.type === "text" || c.type === "date" ? "" : "tabular",
    cell: (r) => fmt(r[c.key], c.type),
  }));

  const chart = data?.chart && data.rows.length > 1 ? data.chart : null;
  const yIsMoney = data?.columns.find((c) => c.key === chart?.y)?.type === "money";
  const xIsDate = data?.columns.find((c) => c.key === chart?.x)?.type === "date";

  return (
    <div>
      {/* Format Dokumen "laporan": kertas/orientasi/margin saat halaman ini dicetak. */}
      <GayaKertas kode="laporan" />
      <Link href="/laporan" className="no-print mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
        <ArrowLeft className="size-4" /> Laporan
      </Link>

      {/* Kop sederhana hanya saat dicetak */}
      <div className="mb-4 hidden text-center print:block">
        <p className="text-lg font-extrabold uppercase">{rumah_sakit.nama}</p>
        <p className="text-sm">{data?.judul}</p>
        <p className="text-sm">
          Periode {tanggal(s.dari)} s.d. {tanggal(s.sampai)}
        </p>
      </div>

      <div className="print:hidden">
        <PageHeader
          title={data?.judul ?? def.nama}
          description={data?.nilai_disembunyikan ? `${def.deskripsi} Kolom nilai rupiah disembunyikan — memerlukan izin laporan keuangan.` : def.deskripsi}
          actions={
            <div className="flex gap-2">
              <Button variant="outline" icon={<Printer />} onClick={() => window.print()} disabled={!data}>
                Cetak
              </Button>
              {can("laporan.ekspor") && (
                <Button
                  variant="outline"
                  icon={<FileSpreadsheet />}
                  disabled={!data?.rows.length}
                  onClick={() =>
                    data &&
                    exportExcel({
                      filename: `${nama}-${s.dari}-sd-${s.sampai}`,
                      kode: `laporan-${nama}`,
                      sheets: [
                        {
                          name: def.nama,
                          title: `${rumah_sakit.nama} — ${data.judul ?? def.nama}`,
                          subtitle: `Periode ${tanggal(s.dari)} s.d. ${tanggal(s.sampai)}`,
                          columns: data.columns.map((c) => ({
                            header: c.label,
                            key: c.key,
                            // persen dari server sudah dalam satuan % (mis. 75.2) → simpan sebagai angka
                            format: c.type === "money" ? "rupiah" : c.type === "date" ? "date" : c.type === "text" ? "text" : "number",
                            width: c.type === "text" ? 28 : 16,
                          })),
                          rows: data.rows as Record<string, unknown>[],
                        },
                      ],
                    }).catch((e) => toast.error(errorMessage(e)))
                  }
                >
                  Excel
                </Button>
              )}
              {can("laporan.ekspor") && (
                // Unduh lewat fetch: sesi kedaluwarsa diperbarui otomatis & galat tampil sebagai toast.
                // Tautan <a download> biasa menyimpan JSON 401 sebagai "CSV" bila token habis.
                <Button icon={<Download />} disabled={!data} onClick={() => downloadFromApi(`/laporan/${nama}`, { ...params, format: "csv" }, `${nama}-${s.dari}-sd-${s.sampai}.csv`).catch((e) => toast.error(errorMessage(e)))}>
                  Ekspor CSV
                </Button>
              )}
            </div>
          }
        />
      </div>

      <Card className="no-print mb-6">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold text-muted">
            Dari
            <Input type="date" value={s.dari} max={s.sampai} onChange={(e) => set({ dari: e.target.value })} className="mt-1 w-44" />
          </label>
          <label className="text-xs font-semibold text-muted">
            Sampai
            <Input type="date" value={s.sampai} min={s.dari} onChange={(e) => set({ sampai: e.target.value })} className="mt-1 w-44" />
          </label>
          <div className="flex gap-1 pb-0.5">
            {[
              ["Hari ini", today, today],
              ["Bulan ini", firstOfMonth, today],
              ["Tahun ini", `${today.slice(0, 4)}-01-01`, today],
            ].map(([l, d1, d2]) => (
              <Button key={l} variant="ghost" size="sm" onClick={() => set({ dari: d1, sampai: d2 })}>
                {l}
              </Button>
            ))}
          </div>
          {groupFilter?.type === "group" && (
            <label className="text-xs font-semibold text-muted">
              Kelompokkan
              <Select value={s.group} onChange={(e) => set({ group: e.target.value })} className="mt-1 w-44" options={groupFilter.options} />
            </label>
          )}
          {def.filters.some((f) => f.type === "jenis") && (
            <label className="text-xs font-semibold text-muted">
              Jenis kunjungan
              <Select value={s.jenis} onChange={(e) => set({ jenis: e.target.value })} className="mt-1 w-40" options={[{ value: "", label: "Semua" }, { value: "RJ", label: "Rawat jalan" }, { value: "IGD", label: "IGD" }, { value: "RI", label: "Rawat inap" }]} />
            </label>
          )}
          {def.filters.some((f) => f.type === "limit") && (
            <label className="text-xs font-semibold text-muted">
              Jumlah
              <Select value={s.limit} onChange={(e) => set({ limit: e.target.value })} className="mt-1 w-28" options={["10", "20", "50"].map((n) => ({ value: n, label: `${n} besar` }))} />
            </label>
          )}
          {unitFilter && (
            <label className="text-xs font-semibold text-muted">
              Unit
              <Select value={s.unit_id} onChange={(e) => set({ unit_id: e.target.value })} className="mt-1 w-56" placeholder="Semua unit" options={(units ?? []).map((u) => ({ value: u.value, label: u.label }))} />
            </label>
          )}
          {isFetching && <span className="pb-2 text-xs text-subtle">Memuat...</span>}
        </div>
      </Card>

      {error ? (
        <Card>
          <ErrorState message={errorMessage(error)} onRetry={refetch} />
        </Card>
      ) : (
        <div className="space-y-6">
          {data?.summary && (
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(data.summary)
                .filter(([k, v]) => typeof v === "number" || (typeof v === "string" && k in SUMMARY_LABEL))
                .map(([k, v]) => (
                  <div key={k} className="avoid-break rounded-xl border border-border bg-surface px-4 py-3">
                    <p className="text-xs text-muted">{SUMMARY_LABEL[k] ?? k}</p>
                    <p className="tabular text-lg font-extrabold">{typeof v === "string" ? v : MONEY_KEYS.has(k) ? rupiah(v as number) : angka(v as number)}</p>
                  </div>
                ))}
            </div>
          )}

          {Object.entries(data?.summary ?? {})
            .filter(([k, v]) => k in SUMMARY_RINCIAN && v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0)
            .map(([k, v]) => (
              <Card key={k}>
                <p className="mb-2 text-sm font-bold">{SUMMARY_RINCIAN[k]}</p>
                <ul className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {Object.entries(v as Record<string, number>).map(([label, n]) => (
                    <li key={label} className="rounded-xl bg-surface-2 px-3 py-2 text-sm">
                      <p className="text-xs text-muted">{label}</p>
                      <p className="tabular font-bold">{angka(n)}</p>
                    </li>
                  ))}
                </ul>
              </Card>
            ))}

          {Array.isArray(data?.summary?.penerimaan_per_metode) && (data.summary.penerimaan_per_metode as unknown[]).length > 0 && (
            <Card>
              <p className="mb-2 text-sm font-bold">Penerimaan kas per metode</p>
              <ul className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {(data.summary.penerimaan_per_metode as { metode: string; transaksi: number; jumlah: number }[]).map((m) => (
                  <li key={m.metode} className="rounded-xl bg-surface-2 px-3 py-2 text-sm">
                    <p className="text-xs text-muted">
                      {m.metode} · {m.transaksi} trx
                    </p>
                    <p className="tabular font-bold">{rupiah(m.jumlah)}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {chart && data && (
            // Grafik Recharts berlebar piksel tetap (selebar layar) → terpotong di kertas; saat dicetak
            // cukup tabel angka di bawahnya.
            <Card className="avoid-break print:hidden">
              {chart.type === "line" ? (
                <TrendChart
                  data={data.rows}
                  x={chart.x}
                  series={[{ key: chart.y, label: data.columns.find((c) => c.key === chart.y)?.label ?? chart.y }]}
                  xFormat={xIsDate ? (v) => tanggal(v).replace(/ \d{4}$/, "") : undefined}
                  valueFormat={yIsMoney ? (n) => (n >= 1_000_000 ? `${angka(n / 1_000_000, 1)} jt` : angka(n)) : angka}
                />
              ) : (
                <HBarChart data={data.rows.slice(0, 20)} label={chart.x} value={chart.y} valueFormat={yIsMoney ? rupiah : angka} labelWidth={220} />
              )}
            </Card>
          )}

          <Card padded={false}>
            <DataTable
              columns={columns}
              // Kunci = indeks baris: 3 kolom pertama tidak unik (mis. obat yang sama di beberapa depo/batch).
              rows={data?.rows.map((r, i): Record<string, unknown> => ({ ...r, __i: i }))}
              loading={isLoading}
              rowKey={(r) => r.__i as number}
              empty={<EmptyState title="Tidak ada data pada periode ini" />}
            />
          </Card>
        </div>
      )}
    </div>
  );
}
